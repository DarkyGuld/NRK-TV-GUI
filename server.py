#!/usr/bin/env python3
"""NRK TV - GUI – lokal web-UI for å søke etter og laste ned NRK-innhold.

Bruker NRKs åpne psapi-endepunkter til søk/katalog og yt-dlp til selve
nedlastingen. Kun standardbiblioteket + yt-dlp kreves.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from collections import deque
import glob
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, unquote, urlencode, urlsplit
from urllib.request import Request, urlopen

try:
    import yt_dlp
    from yt_dlp.postprocessor import MetadataParserPP
except ImportError:  # pragma: no cover
    sys.exit("yt-dlp mangler. Installer med: pip install yt-dlp")

APP_VERSION = "1.0"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
DEFAULT_OUTDIR = os.path.abspath(os.path.expanduser(
    os.environ.get("NRK_WEB_OUTDIR") or os.path.join("~", "Downloads", "NRK")
))
STATIC_DIR = Path(__file__).resolve().parent / "static"

NRK_HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) nrk-tv-gui/1.0",
    "Accept": "application/json, text/plain, */*",
}

PSAPI_HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) nrk-tv-gui/1.0",
    "Accept": "application/vnd.nrk.psapi+json; version=9; player=tv-player; device=player-core",
}

PAGES_API = "https://pages.tv.api.nrk.no/v4.10"
PSAPI_BASE = "https://psapi.nrk.no"

QUALITY_FORMATS = {
    "best": "bv*+ba/b",
    "1080": "bv*[height<=1080]+ba/b[height<=1080]/b",
    "720": "bv*[height<=720]+ba/b[height<=720]/b",
    "540": "bv*[height<=540]+ba/b[height<=540]/b",
    "360": "bv*[height<=360]+ba/b[height<=360]/b",
    "audio": "ba/b",
}

TEMPLATES = {
    "episode": (
        "%(series)s/Sesong %(season_number)02d/"
        "%(series)s - S%(season_number)02dE%(episode_number)02d - %(episode)s.%(ext)s"
    ),
    "instalment": "%(series,title)s/%(episode,title)s.%(ext)s",
    "series": "%(series,title)s/%(title)s.%(ext)s",
    "movie": "%(title)s.%(ext)s",
}

VALID_KINDS = {"episode", "instalment", "movie", "series"}


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


# ---------------------------------------------------------------------------
# NRK API helpers
# ---------------------------------------------------------------------------


def http_json(url: str, timeout: float = 15.0, headers=None):
    req = Request(url, headers=headers or NRK_HEADERS)
    with urlopen(req, timeout=timeout) as resp:
        charset = resp.headers.get_content_charset() or "utf-8"
        return json.loads(resp.read().decode(charset, "replace"))


def http_text(url: str, timeout: float = 15.0, headers=None) -> str:
    req = Request(url, headers=headers or NRK_HEADERS)
    with urlopen(req, timeout=timeout) as resp:
        charset = resp.headers.get_content_charset() or "utf-8"
        return resp.read().decode(charset, "replace")


# Simple in-memory TTL cache for browse pages, plugs, categories and recommendations.
_BROWSE_CACHE = {}
_BROWSE_CACHE_LOCK = threading.RLock()


def _cache_get(key):
    with _BROWSE_CACHE_LOCK:
        entry = _BROWSE_CACHE.get(key)
        if entry and entry[0] > time.time():
            return entry[1]
    return None


def _cache_set(key, value, ttl: float):
    with _BROWSE_CACHE_LOCK:
        _BROWSE_CACHE[key] = (time.time() + ttl, value)
        if len(_BROWSE_CACHE) > 1500:
            now = time.time()
            expired = [k for k, v in _BROWSE_CACHE.items() if v[0] <= now]
            for k in expired:
                _BROWSE_CACHE.pop(k, None)
            while len(_BROWSE_CACHE) > 1200:
                _BROWSE_CACHE.pop(next(iter(_BROWSE_CACHE)))


def _pick_image_web(images, target_width: int):
    if not images:
        return None
    best = min(images, key=lambda i: abs((i.get("pixelWidth") or 0) - target_width))
    return best.get("imageUrl")


def _pick_image_generic(images, target_width: int):
    """Pick from [{url|uri|imageUrl, width|pixelWidth}] lists."""
    if not images:
        return None
    flat = []
    for img in images:
        if not isinstance(img, dict):
            continue
        url = img.get("imageUrl") or img.get("url") or img.get("uri")
        width = img.get("pixelWidth") or img.get("width") or 0
        if url:
            flat.append((url, width))
    if not flat:
        return None
    best = min(flat, key=lambda i: abs(i[1] - target_width))
    return best[0]


def _web_images(container):
    if not isinstance(container, dict):
        return []
    for key in ("webImages", "imageSources"):
        imgs = container.get(key)
        if isinstance(imgs, list) and imgs:
            return imgs
    return []


def _format_duration(seconds) -> str:
    try:
        total = int(round(float(seconds)))
    except (TypeError, ValueError):
        return ""
    hours, rest = divmod(total, 3600)
    minutes, secs = divmod(rest, 60)
    if hours:
        return f"{hours}:{minutes:02d}:{secs:02d}"
    return f"{minutes}:{secs:02d}"


def _duration_label(seconds) -> str:
    try:
        total = int(round(float(seconds)))
    except (TypeError, ValueError):
        return ""
    if total < 60:
        return f"{total} sek"
    minutes = total // 60
    if minutes < 60:
        return f"{minutes} min"
    hours, mins = divmod(minutes, 60)
    return f"{hours} t {mins} min" if mins else f"{hours} t"


def search_nrk(query: str):
    cache_key = ("search", query.lower())
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached
    url = "https://psapi.nrk.no/search?" + urlencode(
        {"q": query, "maxResultsPerPage": 50}
    )
    try:
        data = http_json(url)
    except HTTPError as exc:
        raise ApiError(502, f"NRK-søket svarte med HTTP {exc.code}")
    except (URLError, TimeoutError, OSError) as exc:
        raise ApiError(502, f"Fikk ikke kontakt med NRK-søket: {exc}")
    except ValueError:
        raise ApiError(502, "NRK-søket returnerte ugyldig JSON")

    results = []
    for item in data.get("hits") or []:
        typ = item.get("type")
        if typ not in ("serie", "program", "episode"):
            continue
        hit = item.get("hit") or {}
        rid = hit.get("id") or ""
        rel_url = (hit.get("url") or "").lstrip("/")
        if not rid and rel_url:
            rid = rel_url.rstrip("/").split("/")[-1]
        medium = hit.get("sourceMedium") or "tv"
        if medium != "tv":
            continue
        if typ == "serie":
            web_url = "https://tv.nrk.no/" + rel_url
        else:
            web_url = f"https://tv.nrk.no/program/{rid}"
        images = (hit.get("image") or {}).get("webImages") or []
        results.append(
            {
                "type": typ,
                "id": rid,
                "title": hit.get("title") or "",
                "description": hit.get("description") or "",
                "image": _pick_image_web(images, 600),
                "imageLarge": _pick_image_web(images, 1280),
                "url": web_url,
                "sourceMedium": medium,
            }
        )

    result = {"query": query, "total": len(results), "results": results}
    _cache_set(cache_key, result, 120)
    return result


def _normalize_episode(raw, kind: str, series_id: str):
    if not isinstance(raw, dict):
        return None
    avail = (raw.get("availability") or {}).get("status")
    if avail != "available":
        return None
    prf = raw.get("prfId")
    if not prf:
        return None
    titles = raw.get("titles") or {}
    title = titles.get("title") or raw.get("title") or ""
    subtitle = titles.get("subtitle") or ""
    duration = raw.get("durationDisplayValue") or _duration_label(raw.get("durationInSeconds"))
    return {
        "id": prf,
        "title": title,
        "subtitle": subtitle,
        "duration": duration,
        "url": f"https://tv.nrk.no/program/{prf}",
        "kind": kind,
    }


def fetch_series(series_id: str):
    cache_key = ("series", series_id)
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached
    url = f"https://psapi.nrk.no/tv/catalog/series/{quote(series_id, safe='')}"
    try:
        data = http_json(url)
    except HTTPError as exc:
        if exc.code == 404:
            raise ApiError(404, "Fant ikke serien")
        raise ApiError(502, f"NRK-katalogen svarte med HTTP {exc.code}")
    except (URLError, TimeoutError, OSError) as exc:
        raise ApiError(502, f"Fikk ikke kontakt med NRK-katalogen: {exc}")
    except ValueError:
        raise ApiError(502, "NRK-katalogen returnerte ugyldig JSON")

    # Catalog response lacks title/description; the series metadata endpoint has them.
    meta = {}
    try:
        fetched_meta = http_json(
            f"https://psapi.nrk.no/series/{quote(series_id, safe='')}"
        )
        if isinstance(fetched_meta, dict):
            meta = fetched_meta
    except (HTTPError, URLError, TimeoutError, OSError, ValueError):
        meta = {}

    emb = data.get("_embedded") or {}
    seasons = emb.get("seasons") or []
    groups = []
    sequential = False

    for season in sorted(
        seasons,
        key=lambda s: (s.get("sequenceNumber") is None, s.get("sequenceNumber") or 0),
    ):
        raw_eps = (season.get("_embedded") or {}).get("episodes") or []
        if not raw_eps:
            continue
        raw_eps = sorted(
            raw_eps,
            key=lambda e: (e.get("sequenceNumber") is None, e.get("sequenceNumber") or 0),
        )
        eps = []
        for raw_ep in raw_eps:
            ep = _normalize_episode(raw_ep, "episode", series_id)
            if ep:
                eps.append(ep)
        if not eps:
            continue
        sequential = True
        seq = season.get("sequenceNumber")
        label = (season.get("titles") or {}).get("title") or (
            f"Sesong {seq}" if seq is not None else "Episoder"
        )
        groups.append({"id": f"season-{seq}", "label": label, "episodes": eps})

    if sequential:
        kind = "sequential"
    else:
        kind = "instalments"
        raw_inst = (
            ((emb.get("instalments") or {}).get("_embedded") or {}).get("instalments") or []
        )
        eps = []
        for raw_ep in raw_inst:
            ep = _normalize_episode(raw_ep, "instalment", series_id)
            if ep:
                eps.append(ep)
        if eps:
            groups = [{"id": "episodes", "label": "Episoder", "episodes": eps}]

    # Series artwork: top-level image is often missing; look at seasons/instalments.
    image = image_large = None
    top_images = data.get("image")
    if isinstance(top_images, dict):
        top_images = top_images.get("webImages")
    if isinstance(top_images, list) and top_images:
        image = _pick_image_generic(top_images, 600)
        image_large = _pick_image_generic(top_images, 1280)
    if not image:
        for season in seasons:
            imgs = season.get("image")
            if imgs:
                image = image or _pick_image_generic(imgs, 600)
                image_large = image_large or _pick_image_generic(imgs, 1280)
                if image:
                    break
    if not image and groups:
        # Fallback: raw instalment episodes carry image lists
        raw_inst = (
            ((emb.get("instalments") or {}).get("_embedded") or {}).get("instalments") or []
        )
        for raw_ep in raw_inst[:5]:
            imgs = raw_ep.get("image")
            if imgs:
                if isinstance(imgs, dict):
                    imgs = imgs.get("webImages")
                image = _pick_image_generic(imgs, 600)
                image_large = _pick_image_generic(imgs, 1280)
                if image:
                    break

    title = meta.get("title") or data.get("title") or series_id
    description = meta.get("description") or data.get("description") or ""
    result = {
        "id": data.get("id") or series_id,
        "title": title,
        "description": description,
        "image": image,
        "imageLarge": image_large or image,
        "url": f"https://tv.nrk.no/serie/{data.get('id') or series_id}",
        "kind": kind,
        "groups": groups,
    }
    _cache_set(cache_key, result, 300)
    return result


# ---------------------------------------------------------------------------
# Browse pages, recommendations and playback (NRK TV front page / categories)
# ---------------------------------------------------------------------------

CATEGORY_FALLBACK = [
    ("drama-serier", "Serier"),
    ("dokumentar", "Dokumentar"),
    ("barn", "Barn"),
    ("dyr", "Dyr"),
    ("familie", "Familie"),
    ("film", "Film"),
    ("hjem-interior-og-design", "Hjem, interiør og design"),
    ("humor", "Humor"),
    ("klima-og-miljo", "Klima og miljø"),
    ("kropp-og-helse", "Kropp og helse"),
    ("kunst-og-scene", "Kunst og scene"),
    ("litteratur", "Litteratur"),
    ("mat", "Mat"),
    ("musikk", "Musikk"),
    ("natur", "Natur"),
    ("nrk-arkivet", "NRK-arkivet"),
    ("nrk-skole", "NRK Skole"),
    ("nyheter", "Nyheter"),
    ("konkurranser-og-reality-tv", "Reality og konkurranser"),
    ("reise", "Reise"),
    ("samisk", "Samisk"),
    ("show-og-underholdning", "Show og underholdning"),
    ("sport", "Sport"),
    ("teknologi-og-vitenskap", "Teknologi og vitenskap"),
    ("tegnspraak", "Tegnspråk"),
    ("synstolk", "Synstolk"),
]


def _card_from_plug(plug):
    """Normalize a pages.tv.api plug into our content-card shape."""
    if not isinstance(plug, dict):
        return None
    plug_type = plug.get("type")
    title = str(plug.get("title") or "").strip()
    description = str(plug.get("description") or "").strip()
    subtitle = str(plug.get("subtitle") or "").strip()
    series_id = None
    trailer_id = plug.get("trailerId") if isinstance(plug.get("trailerId"), str) else None

    if plug_type == "series":
        data = plug.get("series") or {}
        if not isinstance(data, dict):
            return None
        cid = data.get("seriesId") or data.get("id")
        ctype = "serie"
        url = f"https://tv.nrk.no/serie/{cid}" if cid else ""
    elif plug_type == "standaloneProgram":
        data = plug.get("standaloneProgram") or {}
        if not isinstance(data, dict):
            return None
        cid = data.get("programId") or data.get("id")
        ctype = "program"
        url = f"https://tv.nrk.no/program/{cid}" if cid else ""
    elif plug_type == "episode":
        data = plug.get("episode") or {}
        if not isinstance(data, dict):
            return None
        cid = data.get("programId") or data.get("id")
        series_id = data.get("seriesId") or None
        ctype = "episode"
        url = f"https://tv.nrk.no/program/{cid}" if cid else ""
    else:
        return None

    if not cid:
        return None
    cid = str(cid)

    titles = data.get("titles") or {}
    if not title:
        title = str(titles.get("title") or "").strip()
    if not title:
        return None
    if not description:
        description = str(titles.get("subtitle") or data.get("description") or "").strip()

    front = _web_images(plug.get("image"))
    back = _web_images(plug.get("backdropImage"))
    if not front and plug_type == "episode":
        front = _web_images(data.get("seriesLandscapeImage"))
    image = _pick_image_generic(front, 600) or _pick_image_generic(back, 600)
    image_large = (
        _pick_image_generic(front, 1600)
        or _pick_image_generic(back, 1600)
        or _pick_image_generic(front, 1280)
        or image
    )
    backdrop = (
        _pick_image_generic(back, 1600)
        or _pick_image_generic(back, 1280)
        or _pick_image_generic(front, 1920)
        or image_large
    )

    return {
        "key": f"{ctype}:{cid}",
        "type": ctype,
        "id": cid,
        "seriesId": str(series_id) if series_id else None,
        "title": title,
        "subtitle": subtitle,
        "description": description,
        "image": image,
        "imageLarge": image_large,
        "backdrop": backdrop,
        "url": url,
        "trailerId": trailer_id,
        "sourceMedium": "tv",
    }


def _fetch_plugs(refs):
    refs = [r for r in dict.fromkeys(refs) if isinstance(r, str) and r]
    result = {}
    missing = []
    for ref in refs:
        cached = _cache_get(("plug", ref))
        if cached is not None:
            result[ref] = cached
        else:
            missing.append(ref)
    if missing:
        def fetch_one(ref):
            try:
                return ref, http_json(
                    f"{PAGES_API}/plugs/{quote(ref, safe='')}", timeout=10
                )
            except Exception:
                return ref, None

        with ThreadPoolExecutor(max_workers=12) as pool:
            for ref, data in pool.map(fetch_one, missing):
                if data is not None:
                    _cache_set(("plug", ref), data, 900)
                result[ref] = data
    return result


def _build_page_view(page_id: str, max_shelves=10, max_items=14, hero_limit=5):
    view_key = ("pageview", page_id, max_shelves, max_items, hero_limit)
    cached = _cache_get(view_key)
    if cached is not None:
        return cached

    page = _cache_get(("pagejson", page_id))
    if page is None:
        try:
            page = http_json(
                f"{PAGES_API}/pages/{quote(page_id, safe='')}", timeout=12
            )
        except HTTPError as exc:
            if exc.code == 404:
                raise ApiError(404, "Fant ikke siden")
            raise ApiError(502, f"NRK-siden svarte med HTTP {exc.code}")
        except (URLError, TimeoutError, OSError, ValueError) as exc:
            raise ApiError(502, f"Fikk ikke kontakt med NRK-siden: {exc}")
        if not isinstance(page, dict):
            raise ApiError(502, "NRK-siden returnerte ugyldig JSON")
        _cache_set(("pagejson", page_id), page, 600)

    sections = page.get("sections") or []
    inc_sections = []
    for section in sections:
        if not isinstance(section, dict) or section.get("type") != "included":
            continue
        inc = section.get("included") or {}
        if not isinstance(inc, dict):
            continue
        refs = [
            r.get("ref")
            for r in (inc.get("plugRefs") or [])
            if isinstance(r, dict) and isinstance(r.get("ref"), str)
        ]
        if refs:
            inc_sections.append((inc, refs))

    hero_refs = []
    for inc, refs in inc_sections:
        contract = str(inc.get("displayContract") or "").lower()
        title = str(inc.get("title") or "").strip()
        if contract in ("hero", "cinematic") and not title:
            hero_refs.extend(refs[:1])
        elif contract == "multihero":
            hero_refs.extend(refs[:3])
        hero_refs = list(dict.fromkeys(hero_refs))
        if len(hero_refs) >= max(hero_limit + 3, 8):
            break

    shelf_specs = []
    seen_titles = set()
    for inc, refs in inc_sections:
        contract = str(inc.get("displayContract") or "").lower()
        title = str(inc.get("title") or "").strip()
        if contract in ("hero", "cinematic"):
            continue
        if not title or "logg deg på" in title.lower():
            continue
        if title in seen_titles:
            continue
        seen_titles.add(title)
        shelf_specs.append((title, contract, refs[:max_items]))
        if len(shelf_specs) >= max_shelves * 2:
            break

    wanted_refs = []
    for ref in hero_refs:
        if ref not in wanted_refs:
            wanted_refs.append(ref)
    for _, _, refs in shelf_specs:
        for ref in refs:
            if ref not in wanted_refs:
                wanted_refs.append(ref)
            if len(wanted_refs) >= 200:
                break
        if len(wanted_refs) >= 200:
            break

    plugs = _fetch_plugs(wanted_refs)

    hero = []
    seen_hero = set()
    for ref in list(hero_refs) + [r for _, _, refs in shelf_specs for r in refs]:
        card = _card_from_plug(plugs.get(ref))
        if not card or card["key"] in seen_hero:
            continue
        if not card.get("image") and not card.get("imageLarge"):
            continue
        seen_hero.add(card["key"])
        hero.append(card)
        if len(hero) >= hero_limit:
            break

    shelves = []
    for title, contract, refs in shelf_specs:
        items = []
        seen_items = set()
        for ref in refs:
            card = _card_from_plug(plugs.get(ref))
            if not card or card["key"] in seen_items:
                continue
            seen_items.add(card["key"])
            items.append(card)
        if len(items) < 2:
            continue
        shelves.append(
            {
                "id": f"sec-{len(shelves) + 1}",
                "title": title,
                "layout": "top" if contract == "toplist" else "shelf",
                "items": items,
            }
        )
        if len(shelves) >= max_shelves:
            break

    result = {
        "pageId": page_id,
        "title": str(page.get("title") or "").strip(),
        "description": str(page.get("description") or "").strip(),
        "hero": hero,
        "sections": shelves,
    }
    _cache_set(view_key, result, 600)
    return result


def get_categories():
    cached = _cache_get(("categories",))
    if cached is not None:
        return cached
    categories = []
    try:
        html = http_text("https://tv.nrk.no/programmer", timeout=10)
        match = re.search(
            r'<script id="pageData" type="application/json">(.*?)</script>',
            html,
            re.S,
        )
        if match:
            data = json.loads(match.group(1))
            raw_cats = (data.get("initialState") or {}).get("categories") or []
            for cat in raw_cats:
                if not isinstance(cat, dict):
                    continue
                cid = str(cat.get("id") or "").strip()
                title = str(cat.get("title") or "").strip()
                if not cid or not title:
                    continue
                images = cat.get("images") or {}
                landscape = images.get("landscape") if isinstance(images, dict) else None
                imgs = landscape.get("imageSources") if isinstance(landscape, dict) else None
                categories.append(
                    {
                        "id": cid,
                        "title": title,
                        "image": _pick_image_generic(imgs, 600),
                    }
                )
    except Exception:
        categories = []
    if not categories:
        categories = [
            {"id": cid, "title": title, "image": None}
            for cid, title in CATEGORY_FALLBACK
        ]
    _cache_set(("categories",), categories, 1800)
    return categories


def get_home():
    cached = _cache_get(("home",))
    if cached is not None:
        return cached
    view = _build_page_view("frontpage", max_shelves=10, max_items=14, hero_limit=5)
    result = {
        "hero": view.get("hero") or [],
        "sections": view.get("sections") or [],
        "categories": get_categories(),
    }
    _cache_set(("home",), result, 600)
    return result


def get_category(category_id: str):
    cache_key = ("category", category_id)
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached
    view = _build_page_view(category_id, max_shelves=8, max_items=14, hero_limit=4)
    if not view.get("sections") and not view.get("hero"):
        raise ApiError(404, "Fant ikke kategorien")
    result = {
        "id": category_id,
        "title": view.get("title") or category_id.replace("-", " ").title(),
        "description": view.get("description") or "",
        "hero": view.get("hero") or [],
        "sections": view.get("sections") or [],
    }
    _cache_set(cache_key, result, 600)
    return result


LIVE_CHANNELS_FALLBACK = [
    ("nrk1", "NRK1"),
    ("nrk2", "NRK2"),
    ("nrk3", "NRK3"),
    ("nrksuper", "NRK Super"),
    ("nrk_tegnspraak", "NRK Tegnspråk"),
]


def get_live_channels():
    cached = _cache_get(("live_channels",))
    if cached is not None:
        return cached
    channels = []
    try:
        html = http_text("https://tv.nrk.no/direkte/nrk1", timeout=10)
        match = re.search(
            r'<script id="pageData" type="application/json">(.*?)</script>',
            html,
            re.S,
        )
        if match:
            data = json.loads(match.group(1))
            state = data.get("initialState") or {}
            epg = state.get("epgEntriesByChannelId") or {}
            for raw in state.get("channels") or []:
                if not isinstance(raw, dict):
                    continue
                if raw.get("type") == "streamingChannel":
                    continue
                if raw.get("playable") is False:
                    continue
                cid = str(raw.get("id") or "").strip()
                if not cid:
                    continue
                title = str(raw.get("title") or cid).strip()
                channel_images = raw.get("images") or []
                entries = epg.get(cid) or []
                present = None
                future = []
                for entry in entries:
                    if not isinstance(entry, dict):
                        continue
                    if entry.get("timeline") == "present":
                        present = entry
                    elif entry.get("timeline") == "future":
                        future.append(entry)

                now = None
                if present:
                    entry_title = str(present.get("title") or "").strip()
                    if (
                        present.get("type") not in ("no-transmission", "unspecified-content")
                        and entry_title
                        and entry_title != "Ingen sending"
                    ):
                        program_images = present.get("images") or []
                        now = {
                            "title": entry_title,
                            "description": str(present.get("description") or "").strip(),
                            "category": str(
                                (present.get("category") or {}).get("displayValue") or ""
                            ).strip(),
                            "start": str(
                                present.get("plannedStart") or present.get("actualStart") or ""
                            ),
                            "end": str(
                                present.get("plannedEnd") or present.get("actualEnd") or ""
                            ),
                            "duration": str(
                                (present.get("duration") or {}).get("displayValue") or ""
                            ),
                            "image": _pick_image_generic(program_images, 960),
                            "prfId": str(present.get("prfId") or ""),
                        }

                next_item = None
                if future:
                    nxt = future[0]
                    next_item = {
                        "title": str(nxt.get("title") or "").strip(),
                        "start": str(nxt.get("plannedStart") or nxt.get("actualStart") or ""),
                        "end": str(nxt.get("plannedEnd") or nxt.get("actualEnd") or ""),
                    }

                program_image = (now or {}).get("image")
                image = (
                    program_image
                    or _pick_image_generic(channel_images, 600)
                    or _pick_image_generic(channel_images, 960)
                )
                image_large = (
                    _pick_image_generic(channel_images, 1280)
                    or _pick_image_generic(channel_images, 1920)
                    or image
                )
                backdrop = _pick_image_generic(channel_images, 1920) or image_large
                channels.append(
                    {
                        "type": "live",
                        "key": f"live:{cid}",
                        "id": cid,
                        "title": title,
                        "url": f"https://tv.nrk.no/direkte/{cid}",
                        "image": image,
                        "imageLarge": image_large,
                        "backdrop": backdrop,
                        "channelImage": _pick_image_generic(channel_images, 600),
                        "description": (now or {}).get("description")
                        or f"Direkte på {title}",
                        "now": now,
                        "next": next_item,
                        "playable": True,
                    }
                )
    except Exception:
        channels = []
    if not channels:
        channels = [
            {
                "type": "live",
                "key": f"live:{cid}",
                "id": cid,
                "title": title,
                "url": f"https://tv.nrk.no/direkte/{cid}",
                "image": None,
                "imageLarge": None,
                "backdrop": None,
                "channelImage": None,
                "description": f"Direkte på {title}",
                "now": None,
                "next": None,
                "playable": True,
            }
            for cid, title in LIVE_CHANNELS_FALLBACK
        ]
    result = {"channels": channels}
    _cache_set(("live_channels",), result, 60)
    return result


def _card_from_recommendation(rec):
    if not isinstance(rec, dict):
        return None
    rec_type = rec.get("type")
    data = rec.get(rec_type) if isinstance(rec.get(rec_type), dict) else None
    if not data:
        return None
    titles = data.get("titles") or {}
    title = str(titles.get("title") or data.get("title") or rec.get("title") or "").strip()
    description = str(
        titles.get("subtitle") or data.get("description") or rec.get("description") or ""
    ).strip()
    if not title:
        return None

    series_id = None
    if rec_type == "series":
        cid = data.get("id") or data.get("seriesId")
        ctype = "serie"
        url = f"https://tv.nrk.no/serie/{cid}" if cid else ""
    elif rec_type in ("program", "standaloneProgram", "episode"):
        cid = data.get("id") or data.get("programId") or data.get("prfId")
        series_id = data.get("seriesId") or None
        ctype = "episode" if rec_type == "episode" else "program"
        url = f"https://tv.nrk.no/program/{cid}" if cid else ""
    else:
        return None
    if not cid:
        return None
    cid = str(cid)

    imgs = _web_images(data.get("image")) or _web_images(rec.get("image"))
    image = _pick_image_generic(imgs, 600)
    image_large = _pick_image_generic(imgs, 1600) or _pick_image_generic(imgs, 1280) or image
    back_imgs = _web_images(data.get("backdropImage")) or _web_images(rec.get("backdropImage"))
    backdrop = (
        _pick_image_generic(back_imgs, 1600)
        or _pick_image_generic(back_imgs, 1280)
        or image_large
    )
    return {
        "key": f"{ctype}:{cid}",
        "type": ctype,
        "id": cid,
        "seriesId": str(series_id) if series_id else None,
        "title": title,
        "subtitle": str(rec.get("subtitle") or "").strip(),
        "description": description,
        "image": image,
        "imageLarge": image_large,
        "backdrop": backdrop,
        "url": url,
        "trailerId": rec.get("trailerId") if isinstance(rec.get("trailerId"), str) else None,
        "sourceMedium": "tv",
    }


def get_recommendations(item_id: str):
    cache_key = ("recs", item_id)
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached
    try:
        data = http_json(
            f"{PSAPI_BASE}/tv/recommendations/{quote(item_id, safe='')}",
            timeout=12,
            headers=PSAPI_HEADERS,
        )
    except HTTPError as exc:
        raise ApiError(502, f"NRK-anbefalinger svarte med HTTP {exc.code}")
    except (URLError, TimeoutError, OSError, ValueError) as exc:
        raise ApiError(502, f"Fikk ikke hentet anbefalinger: {exc}")
    items = []
    recs = (data.get("_embedded") or {}).get("recommendations") or []
    seen = set()
    for rec in recs:
        card = _card_from_recommendation(rec)
        if not card or card["key"] in seen:
            continue
        seen.add(card["key"])
        items.append(card)
    result = {"id": item_id, "items": items[:14]}
    _cache_set(cache_key, result, 600)
    return result


def get_playback(program_id: str):
    try:
        data = http_json(
            f"{PSAPI_BASE}/playback/manifest/program/{quote(program_id, safe='')}",
            timeout=12,
            headers=PSAPI_HEADERS,
        )
    except HTTPError as exc:
        if exc.code == 404:
            raise ApiError(404, "Fant ikke programmet")
        raise ApiError(502, f"NRK avspilling svarte med HTTP {exc.code}")
    except (URLError, TimeoutError, OSError, ValueError) as exc:
        raise ApiError(502, f"Fikk ikke kontakt med NRK avspilling: {exc}")

    playable = data.get("playable") if isinstance(data, dict) else None
    if data.get("playability") != "playable" or not isinstance(playable, dict):
        reason = data.get("nonPlayable")
        if isinstance(reason, dict):
            reason = (
                reason.get("message")
                or reason.get("reason")
                or reason.get("code")
                or "Innholdet er ikke tilgjengelig for avspilling."
            )
        if not reason:
            reason = "Innholdet er ikke tilgjengelig for avspilling akkurat nå."
        return {"playable": False, "programId": program_id, "reason": str(reason)}

    assets = playable.get("assets") or []
    stream_url = None
    for asset in assets:
        if (
            isinstance(asset, dict)
            and asset.get("url")
            and (
                str(asset.get("format") or "").upper() == "HLS"
                or "mpegurl" in str(asset.get("mimeType") or "").lower()
            )
        ):
            stream_url = asset["url"]
            break
    if not stream_url:
        return {
            "playable": False,
            "programId": program_id,
            "reason": "Fant ingen videostrøm for dette innholdet.",
        }

    subtitles = []
    for sub in playable.get("subtitles") or []:
        if not isinstance(sub, dict):
            continue
        subtitles.append(
            {
                "language": str(sub.get("language") or sub.get("type") or "und"),
                "label": str(sub.get("label") or sub.get("language") or "Undertekster"),
            }
        )
    return {
        "playable": True,
        "programId": program_id,
        "streamUrl": stream_url,
        "subtitles": subtitles,
        "duration": playable.get("duration"),
    }


def get_live_playback(channel_id: str):
    try:
        data = http_json(
            f"{PSAPI_BASE}/playback/manifest/channel/{quote(channel_id, safe='')}",
            timeout=12,
            headers=PSAPI_HEADERS,
        )
    except HTTPError as exc:
        if exc.code == 404:
            raise ApiError(404, "Fant ikke direktesendingen")
        raise ApiError(502, f"NRK-direkte svarte med HTTP {exc.code}")
    except (URLError, TimeoutError, OSError, ValueError) as exc:
        raise ApiError(502, f"Fikk ikke kontakt med NRK-direkte: {exc}")

    playable = data.get("playable") if isinstance(data, dict) else None
    if data.get("playability") != "playable" or not isinstance(playable, dict):
        reason = data.get("nonPlayable")
        if isinstance(reason, dict):
            reason = (
                reason.get("message")
                or reason.get("reason")
                or reason.get("code")
                or "Direktesendingen er ikke tilgjengelig akkurat nå."
            )
        if not reason:
            reason = "Direktesendingen er ikke tilgjengelig akkurat nå."
        return {
            "playable": False,
            "live": True,
            "channelId": channel_id,
            "reason": str(reason),
        }

    stream_url = None
    for asset in playable.get("assets") or []:
        if (
            isinstance(asset, dict)
            and asset.get("url")
            and (
                str(asset.get("format") or "").upper() == "HLS"
                or "mpegurl" in str(asset.get("mimeType") or "").lower()
            )
        ):
            stream_url = asset["url"]
            break
    if not stream_url:
        return {
            "playable": False,
            "live": True,
            "channelId": channel_id,
            "reason": "Fant ingen direktestrøm for denne kanalen.",
        }

    subtitles = []
    for sub in playable.get("subtitles") or []:
        if not isinstance(sub, dict):
            continue
        subtitles.append(
            {
                "language": str(sub.get("language") or sub.get("type") or "und"),
                "label": str(sub.get("label") or sub.get("language") or "Undertekster"),
            }
        )
    return {
        "playable": True,
        "live": True,
        "channelId": channel_id,
        "streamUrl": stream_url,
        "subtitles": subtitles,
        "duration": None,
    }


# ---------------------------------------------------------------------------
# yt-dlp probing
# ---------------------------------------------------------------------------


class NullLogger:
    def debug(self, msg):
        pass

    def warning(self, msg):
        pass

    def error(self, msg):
        pass


def get_program_meta(program_id: str):
    cache_key = ("program", program_id)
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached
    try:
        data = http_json(
            f"{PSAPI_BASE}/programs/{quote(program_id, safe='')}",
            timeout=10,
        )
    except HTTPError as exc:
        if exc.code == 404:
            raise ApiError(404, "Fant ikke programmet")
        raise ApiError(502, f"NRK-programmet svarte med HTTP {exc.code}")
    except (URLError, TimeoutError, OSError, ValueError) as exc:
        raise ApiError(502, f"Fikk ikke kontakt med NRK-programmet: {exc}")

    if not isinstance(data, dict):
        raise ApiError(502, "NRK-programmet returnerte ugyldig JSON")
    series_id = data.get("seriesId")
    result = {
        "programId": str(data.get("id") or program_id),
        "seriesId": str(series_id).strip() if series_id else None,
        "seriesTitle": str(data.get("seriesTitle") or "").strip(),
        "title": str(data.get("title") or "").strip(),
        "episodeTitle": str(data.get("episodeTitle") or "").strip(),
    }
    _cache_set(cache_key, result, 3600)
    return result


def probe_nrk(url: str):
    cache_key = ("probe", url)
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached
    opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": True,
        "no_color": True,
        "socket_timeout": 20,
        "logger": NullLogger(),
    }
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception as exc:  # yt-dlp raises DownloadError and friends
        msg = str(exc).strip() or exc.__class__.__name__
        if msg.startswith("ERROR: "):
            msg = msg[7:]
        raise ApiError(502, msg)

    if info.get("_type") == "playlist":
        entries = [e for e in (info.get("entries") or []) if e]
        if entries:
            info = entries[0]

    duration = info.get("duration")
    heights = sorted(
        {
            int(f["height"])
            for f in (info.get("formats") or [])
            if isinstance(f, dict) and f.get("height")
        }
    )
    subtitles = sorted((info.get("subtitles") or {}).keys())
    max_height = max(heights) if heights else None
    result = {
        "title": info.get("title") or "",
        "series": info.get("series") or None,
        "season": info.get("season_number"),
        "episode": info.get("episode_number"),
        "duration": duration,
        "durationText": _format_duration(duration) if duration else "",
        "description": info.get("description") or "",
        "thumbnail": info.get("thumbnail") or None,
        "subtitles": subtitles,
        "hasSubtitles": bool(subtitles),
        "heights": heights,
        "maxHeight": max_height,
        "webpageUrl": info.get("webpage_url") or url,
    }
    _cache_set(cache_key, result, 300)
    return result


# ---------------------------------------------------------------------------
# Job queue
# ---------------------------------------------------------------------------

JOBS = {}
JOBS_LOCK = threading.RLock()
CANCEL_EVENTS = {}
PENDING_JOBS = deque()
POOL_COND = threading.Condition()
ACTIVE_DOWNLOADS = 0
CONCURRENCY_SETTING = 1
MAX_CONCURRENCY_LIMIT = 3


def _settings_payload():
    with POOL_COND:
        concurrency = CONCURRENCY_SETTING
        active = ACTIVE_DOWNLOADS
        pending = len(PENDING_JOBS)
    return {
        "concurrency": concurrency,
        "maxConcurrency": MAX_CONCURRENCY_LIMIT,
        "activeDownloads": active,
        "pendingDownloads": pending,
    }


def update_settings(payload):
    if not isinstance(payload, dict):
        raise ApiError(400, "Forventet JSON-objekt")
    value = payload.get("concurrency")
    if isinstance(value, bool) or not isinstance(value, int):
        raise ApiError(400, "concurrency må være et heltall")
    if value < 1 or value > MAX_CONCURRENCY_LIMIT:
        raise ApiError(
            400, f"concurrency må være mellom 1 og {MAX_CONCURRENCY_LIMIT}"
        )
    global CONCURRENCY_SETTING
    with POOL_COND:
        CONCURRENCY_SETTING = value
        POOL_COND.notify_all()
        concurrency = CONCURRENCY_SETTING
        active = ACTIVE_DOWNLOADS
        pending = len(PENDING_JOBS)
    return {
        "concurrency": concurrency,
        "maxConcurrency": MAX_CONCURRENCY_LIMIT,
        "activeDownloads": active,
        "pendingDownloads": pending,
    }


class JobCancelled(Exception):
    pass


class JobLogger:
    def __init__(self, job_id: str):
        self.job_id = job_id

    def debug(self, msg):
        pass

    def warning(self, msg):
        self._append("warning", msg)

    def error(self, msg):
        self._append("error", msg)

    def _append(self, level: str, msg):
        text = str(msg or "").strip()
        if not text:
            return
        if len(text) > 600:
            text = text[:597] + "..."
        with JOBS_LOCK:
            job = JOBS.get(self.job_id)
            if not job:
                return
            logs = job.setdefault("logs", [])
            logs.append(f"[{level}] {text}")
            if len(logs) > 12:
                del logs[:-12]


def _resolve_outdir(value) -> str:
    text = str(value or "").strip() or DEFAULT_OUTDIR
    path = os.path.abspath(os.path.expanduser(text))
    try:
        os.makedirs(path, exist_ok=True)
    except OSError as exc:
        raise ApiError(400, f"Kan ikke opprette mappe {path}: {exc}")
    if not os.path.isdir(path):
        raise ApiError(400, f"Stien er ikke en mappe: {path}")
    if not os.access(path, os.W_OK):
        raise ApiError(400, f"Mappen er ikke skrivbar: {path}")
    return path


def _infer_kind(kind, url: str) -> str:
    if kind in VALID_KINDS:
        return kind
    if re.search(r"/episode(?:[-/]|$)", url):
        return "episode"
    if "/serie/" in url:
        return "series"
    return "movie"


def _job_snapshot(job: dict) -> dict:
    snap = dict(job)
    snap["files"] = list(job.get("files") or [])
    snap["logs"] = list(job.get("logs") or [])
    return snap


def _sorted_jobs():
    with JOBS_LOCK:
        snaps = [_job_snapshot(j) for j in JOBS.values()]
    snaps.sort(key=lambda j: ((j.get("createdAt") or 0), j.get("id") or ""), reverse=True)
    return snaps


def _jobs_payload():
    snaps = _sorted_jobs()
    active = sum(
        1 for j in snaps if j.get("status") in ("queued", "downloading", "processing")
    )
    return {"jobs": snaps, "active": active, "total": len(snaps)}


def _update_job(job_id: str, **fields):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job:
            return
        job.update(fields)


def _create_job(item: dict, quality: str, subs: bool, metadata: bool, outdir: str):
    job_id = uuid.uuid4().hex[:12]
    url = item["url"]
    kind = item["kind"]
    effective_subs = bool(subs) and quality != "audio"
    job = {
        "id": job_id,
        "url": url,
        "title": item.get("title") or url,
        "series": item.get("series") or None,
        "kind": kind,
        "quality": quality,
        "subs": effective_subs,
        "metadata": bool(metadata),
        "outdir": outdir,
        "status": "queued",
        "cancelRequested": False,
        "progress": 0.0,
        "speed": None,
        "eta": None,
        "downloadedBytes": 0,
        "totalBytes": None,
        "filename": None,
        "files": [],
        "error": None,
        "logs": [],
        "createdAt": time.time(),
        "startedAt": None,
        "finishedAt": None,
    }
    with JOBS_LOCK:
        JOBS[job_id] = job
        CANCEL_EVENTS[job_id] = threading.Event()
        snap = _job_snapshot(job)
    with POOL_COND:
        PENDING_JOBS.append(job_id)
        POOL_COND.notify_all()
    return snap


def create_jobs(payload: dict):
    if not isinstance(payload, dict):
        raise ApiError(400, "Forventet JSON-objekt")
    items = payload.get("items")
    if items is None and payload.get("url"):
        items = [payload]
    if not isinstance(items, list) or not items:
        raise ApiError(400, "Ingen elementer å laste ned")
    if len(items) > 2000:
        raise ApiError(400, "For mange elementer i én forespørsel")

    options = payload.get("options") or {}
    if not isinstance(options, dict):
        raise ApiError(400, "Ugyldige valg")
    quality = str(options.get("quality") or "best")
    if quality not in QUALITY_FORMATS:
        raise ApiError(400, f"Ukjent kvalitet: {quality}")
    subs = bool(options.get("subs"))
    metadata = bool(options.get("metadata"))
    outdir = _resolve_outdir(options.get("outdir"))

    parsed = []
    for raw in items:
        if not isinstance(raw, dict):
            raise ApiError(400, "Hvert element må være et objekt")
        url = str(raw.get("url") or "").strip()
        if not re.match(r"^https?://", url, re.IGNORECASE):
            raise ApiError(400, f"Ugyldig URL: {url!r}")
        kind = _infer_kind(str(raw.get("kind") or ""), url)
        title = str(raw.get("title") or "").strip()
        series = raw.get("series")
        series = str(series).strip() if series else None
        parsed.append({"url": url, "kind": kind, "title": title, "series": series})

    created = [
        _create_job(item, quality, subs, metadata, outdir) for item in parsed
    ]
    return {"created": created, "jobs": _sorted_jobs()}


def cancel_job(job_id: str):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise ApiError(404, "Fant ikke jobben")
        status = job.get("status")
        if status in ("done", "error", "canceled"):
            return _job_snapshot(job)
        job["cancelRequested"] = True
        if status == "queued":
            job["status"] = "canceled"
            job["finishedAt"] = time.time()
            job["speed"] = None
            job["eta"] = None
        event = CANCEL_EVENTS.get(job_id)
        if event:
            event.set()
        snap = _job_snapshot(job)
    if status == "queued":
        with POOL_COND:
            try:
                PENDING_JOBS.remove(job_id)
            except ValueError:
                pass
            POOL_COND.notify_all()
    return snap


def remove_job(job_id: str):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise ApiError(404, "Fant ikke jobben")
        if job.get("status") in ("queued", "downloading", "processing"):
            raise ApiError(409, "Kan ikke fjerne en aktiv jobb. Avbryt den først.")
        JOBS.pop(job_id, None)
        CANCEL_EVENTS.pop(job_id, None)
    return {"ok": True}


def clear_finished_jobs():
    removed = 0
    with JOBS_LOCK:
        for job_id in list(JOBS.keys()):
            if JOBS[job_id].get("status") in ("done", "error", "canceled"):
                JOBS.pop(job_id, None)
                CANCEL_EVENTS.pop(job_id, None)
                removed += 1
    return {"jobs": _sorted_jobs(), "removed": removed}


def open_job_folder(job_id: str):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise ApiError(404, "Fant ikke jobben")
        snap = _job_snapshot(job)

    candidates = []
    if snap.get("filename"):
        candidates.append(snap["filename"])
    candidates.extend(snap.get("files") or [])
    target = None
    for cand in candidates:
        if cand and os.path.exists(cand):
            target = cand
            break
    if target:
        folder = os.path.dirname(target) if os.path.isfile(target) else target
    else:
        folder = snap.get("outdir") or DEFAULT_OUTDIR
    if not os.path.isdir(folder):
        raise ApiError(400, f"Mappen finnes ikke: {folder}")

    try:
        if sys.platform == "darwin":
            subprocess.Popen(["open", folder], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        elif os.name == "nt":
            os.startfile(folder)  # type: ignore[attr-defined]
        else:
            opener = shutil.which("xdg-open")
            if opener:
                subprocess.Popen(
                    [opener, folder],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                )
            elif shutil.which("gio"):
                subprocess.Popen(
                    ["gio", "open", folder],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                )
            else:
                raise ApiError(500, "Fant ikke xdg-open eller gio for å åpne mappen")
    except ApiError:
        raise
    except OSError as exc:
        raise ApiError(500, f"Kunne ikke åpne mappen: {exc}")
    return {"ok": True}


def _cleanup_partials(seen_files, outdir=None):
    targets = set()
    dirs = set()
    for fn in list(seen_files or []):
        if not fn:
            continue
        for pattern in (fn, fn + ".part", fn + ".part*", fn + ".ytdl", fn + ".ytdl*", fn + ".temp*"):
            for match in glob.glob(pattern):
                targets.add(match)
        dirs.add(os.path.dirname(fn))
    for path in targets:
        try:
            if os.path.isfile(path):
                os.remove(path)
        except OSError:
            pass
    if outdir:
        root = os.path.abspath(outdir)
        for start in sorted(dirs, key=len, reverse=True):
            current = os.path.abspath(start)
            while current.startswith(root + os.sep) and current != root:
                try:
                    if os.path.isdir(current) and not os.listdir(current):
                        os.rmdir(current)
                    else:
                        break
                except OSError:
                    break
                current = os.path.dirname(current)


def _collect_outputs(info):
    videos = []
    subs = []

    def add(bucket, path):
        if path and os.path.exists(path) and path not in bucket:
            bucket.append(path)

    def visit(inf):
        if not isinstance(inf, dict):
            return
        for rd in inf.get("requested_downloads") or []:
            if isinstance(rd, dict):
                add(videos, rd.get("filepath") or rd.get("_filename"))
        for sub in (inf.get("requested_subtitles") or {}).values():
            if isinstance(sub, dict):
                add(subs, sub.get("filepath"))
        fp = inf.get("filepath")
        if fp:
            add(videos, fp)
        entries = inf.get("entries")
        if entries:
            for entry in entries:
                visit(entry)

    visit(info)

    # Extra safety: pick up sibling .srt files for each video.
    for video in list(videos):
        base = os.path.splitext(video)[0]
        for srt in sorted(glob.glob(base + ".*.srt")) + glob.glob(base + ".srt"):
            add(subs, srt)

    sub_exts = (".srt", ".vtt", ".ass", ".lrc")
    subs = [s for s in subs if s not in videos]
    videos = [v for v in videos if not v.lower().endswith(sub_exts)]
    return videos, subs


def _build_ydl_options(job: dict, logger, progress_hook, pp_hook):
    quality = job["quality"]
    kind = job["kind"]
    template = TEMPLATES.get(kind, TEMPLATES["movie"])
    fmt = QUALITY_FORMATS[quality]
    subs = bool(job.get("subs")) and quality != "audio"
    metadata = bool(job.get("metadata"))

    postprocessors = []
    if subs:
        postprocessors.append({"key": "FFmpegSubtitlesConvertor", "format": "srt"})
        postprocessors.append(
            {"key": "FFmpegEmbedSubtitle", "already_have_subtitle": True}
        )
    if kind in ("episode", "instalment", "series"):
        postprocessors.append(
            {
                "key": "MetadataParser",
                "when": "pre_process",
                "actions": [
                    (MetadataParserPP.Actions.REPLACE, "episode", r"\d+\.+\s", "")
                ],
            }
        )
    if metadata:
        postprocessors.append({"key": "FFmpegMetadata", "add_metadata": True})
    if quality == "audio":
        postprocessors.append(
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": "mp3",
                "preferredquality": "0",
            }
        )

    opts = {
        "format": fmt,
        "outtmpl": os.path.join(job["outdir"], template),
        "quiet": True,
        "no_warnings": True,
        "no_color": True,
        "noprogress": True,
        "consoletitle": False,
        "logger": logger,
        "progress_hooks": [progress_hook],
        "postprocessor_hooks": [pp_hook],
        "writesubtitles": subs,
        "subtitleslangs": ["all"] if subs else None,
        "postprocessors": postprocessors,
        "noplaylist": kind != "series",
        "ignoreerrors": False,
        "socket_timeout": 20,
        "retries": 3,
        "fragment_retries": 3,
    }
    return opts


def process_job(job_id: str):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if not job:
            return
        snap = _job_snapshot(job)
    if snap.get("status") in ("canceled", "done", "error"):
        return
    cancel_event = CANCEL_EVENTS.get(job_id) or threading.Event()

    _update_job(
        job_id,
        status="downloading",
        startedAt=time.time(),
        progress=0.0,
        speed=None,
        eta=None,
        downloadedBytes=0,
        totalBytes=None,
    )

    state = {"seen": set()}
    file_progress = {}

    def progress_hook(d):
        if cancel_event.is_set():
            raise JobCancelled()
        status = d.get("status")
        fn = d.get("filename")
        if status in ("downloading", "finished"):
            if fn:
                state["seen"].add(fn)
                if status == "finished":
                    total = (
                        d.get("total_bytes")
                        or d.get("total_bytes_estimate")
                        or d.get("downloaded_bytes")
                        or 0
                    )
                    done = d.get("downloaded_bytes") or total
                    file_progress[fn] = (float(done), float(total))
                else:
                    total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                    file_progress[fn] = (
                        float(d.get("downloaded_bytes") or 0),
                        float(total),
                    )
            dl_sum = sum(v[0] for v in file_progress.values())
            tot_sum = sum(v[1] for v in file_progress.values())
            pct = min(99.0, (dl_sum / tot_sum * 100.0)) if tot_sum > 0 else 0.0
            if status == "downloading":
                _update_job(
                    job_id,
                    status="downloading",
                    progress=round(pct, 1),
                    downloadedBytes=int(dl_sum),
                    totalBytes=int(tot_sum) if tot_sum > 0 else None,
                    speed=d.get("speed"),
                    eta=d.get("eta"),
                )
            else:
                _update_job(
                    job_id,
                    progress=round(pct, 1),
                    downloadedBytes=int(dl_sum),
                    totalBytes=int(tot_sum) if tot_sum > 0 else None,
                )

    def pp_hook(d):
        if cancel_event.is_set():
            raise JobCancelled()
        status = d.get("status")
        pp = d.get("postprocessor") or ""
        if status == "started" and pp != "MetadataParser":
            with JOBS_LOCK:
                current = JOBS.get(job_id)
                cur_progress = current.get("progress", 0.0) if current else 0.0
            _update_job(
                job_id,
                status="processing",
                progress=max(cur_progress, 99.0),
                speed=None,
                eta=None,
            )

    logger = JobLogger(job_id)
    opts = _build_ydl_options(snap, logger, progress_hook, pp_hook)

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(snap["url"], download=True)
        if cancel_event.is_set():
            raise JobCancelled()
    except JobCancelled:
        _cleanup_partials(state["seen"], snap.get("outdir"))
        _update_job(
            job_id,
            status="canceled",
            cancelRequested=True,
            speed=None,
            eta=None,
            finishedAt=time.time(),
            error=None,
        )
        return
    except Exception as exc:
        msg = str(exc).strip() or exc.__class__.__name__
        if msg.startswith("ERROR: "):
            msg = msg[7:]
        _cleanup_partials(state["seen"], snap.get("outdir"))
        _update_job(
            job_id,
            status="error",
            error=msg,
            speed=None,
            eta=None,
            finishedAt=time.time(),
        )
        return

    videos, subs = _collect_outputs(info or {})
    files = videos + subs
    primary = videos[0] if videos else (files[0] if files else None)

    title = snap.get("title") or ""
    if not title or title == snap.get("url") or title.startswith("http"):
        title = (info or {}).get("title") or title or snap["url"]
    series = snap.get("series") or (info or {}).get("series") or None

    _update_job(
        job_id,
        status="done",
        progress=100.0,
        speed=None,
        eta=None,
        filename=primary,
        files=files,
        title=title,
        series=series,
        error=None,
        finishedAt=time.time(),
    )


def job_worker(worker_index: int = 0):
    global ACTIVE_DOWNLOADS
    while True:
        with POOL_COND:
            while not (PENDING_JOBS and ACTIVE_DOWNLOADS < CONCURRENCY_SETTING):
                POOL_COND.wait()
            job_id = PENDING_JOBS.popleft()
            ACTIVE_DOWNLOADS += 1
        try:
            with JOBS_LOCK:
                job = JOBS.get(job_id)
                skip = False
                if not job:
                    skip = True
                elif job.get("status") in ("canceled", "done", "error"):
                    skip = True
                elif job.get("cancelRequested"):
                    job["status"] = "canceled"
                    job["finishedAt"] = time.time()
                    skip = True
            if not skip:
                process_job(job_id)
        except Exception:
            traceback.print_exc()
            with JOBS_LOCK:
                job = JOBS.get(job_id)
                if job and job.get("status") in ("queued", "downloading", "processing"):
                    job["status"] = "error"
                    job["error"] = "Intern feil i nedlastingsarbeideren"
                    job["finishedAt"] = time.time()
        finally:
            with POOL_COND:
                ACTIVE_DOWNLOADS = max(0, ACTIVE_DOWNLOADS - 1)
                POOL_COND.notify_all()


# ---------------------------------------------------------------------------
# HTTP server
# ---------------------------------------------------------------------------


class NRKHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "NRKWeb/" + APP_VERSION

    def log_message(self, fmt, *args):  # keep terminal quiet during polling
        pass

    # -- helpers ---------------------------------------------------------

    def _send_bytes(
        self,
        status: int,
        body: bytes,
        content_type: str,
        extra_headers=None,
        cache_control: str = "no-store",
    ):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache_control)
        self.send_header("X-Content-Type-Options", "nosniff")
        if extra_headers:
            for key, value in extra_headers.items():
                self.send_header(key, value)
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_json(self, status: int, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send_bytes(status, body, "application/json; charset=utf-8")

    def _read_json(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise ApiError(400, "Ugyldig Content-Length")
        if length > 2_000_000:
            raise ApiError(413, "Forespørselen er for stor")
        raw = self.rfile.read(length) if length else b""
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ApiError(400, "Ugyldig JSON i forespørselen")
        return data

    def _serve_static(self, path: str):
        if path == "/":
            rel = "index.html"
        elif path.startswith("/static/"):
            rel = unquote(path[len("/static/"):])
        elif path == "/favicon.ico":
            rel = "favicon.svg"
        else:
            raise ApiError(404, "Ikke funnet")
        static_root = STATIC_DIR.resolve()
        target = (STATIC_DIR / rel).resolve()
        if target != static_root and static_root not in target.parents:
            raise ApiError(403, "Forbudt")
        if not target.is_file():
            raise ApiError(404, "Fil ikke funnet")
        stat = target.stat()
        etag = f'"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
        is_vendor = path.startswith("/static/vendor/")
        cache_control = "public, max-age=86400" if is_vendor else "no-cache"
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_control)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        data = target.read_bytes()
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if target.suffix in (".html", ".css", ".js", ".svg", ".json"):
            ctype += "; charset=utf-8"
        self._send_bytes(
            200,
            data,
            ctype,
            extra_headers={"ETag": etag},
            cache_control=cache_control,
        )

    def _dispatch_get(self, path: str, query: str):
        if path == "/api/health":
            self._send_json(
                200,
                {
                    "ok": True,
                    "yt_dlp": yt_dlp.version.__version__,
                    "ffmpeg": bool(shutil.which("ffmpeg")),
                    "default_outdir": DEFAULT_OUTDIR,
                    "version": APP_VERSION,
                },
            )
            return

        if path == "/api/search":
            qs = parse_qs(query)
            q = (qs.get("q") or [""])[0].strip()
            if not q:
                self._send_json(200, {"query": "", "total": 0, "results": []})
                return
            if len(q) > 200:
                raise ApiError(400, "Søket er for langt")
            self._send_json(200, search_nrk(q))
            return

        if path.startswith("/api/series/"):
            series_id = unquote(path[len("/api/series/"):]).strip().strip("/")
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,120}", series_id):
                raise ApiError(400, "Ugyldig serie-id")
            self._send_json(200, fetch_series(series_id))
            return

        if path.startswith("/api/program/"):
            program_id = unquote(path[len("/api/program/"):]).strip().strip("/")
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,120}", program_id):
                raise ApiError(400, "Ugyldig program-id")
            self._send_json(200, get_program_meta(program_id))
            return

        if path == "/api/probe":
            qs = parse_qs(query)
            url = (qs.get("url") or [""])[0].strip()
            if not re.match(r"^https?://", url, re.IGNORECASE):
                raise ApiError(400, "Ugyldig eller manglende URL")
            if len(url) > 2000:
                raise ApiError(400, "URL-en er for lang")
            self._send_json(200, probe_nrk(url))
            return

        if path == "/api/settings":
            self._send_json(200, _settings_payload())
            return

        if path == "/api/home":
            self._send_json(200, get_home())
            return

        if path == "/api/live":
            self._send_json(200, get_live_channels())
            return

        if path.startswith("/api/live/playback/"):
            channel_id = unquote(path[len("/api/live/playback/"):]).strip().strip("/")
            if not re.fullmatch(r"[A-Za-z0-9_-]{2,40}", channel_id):
                raise ApiError(400, "Ugyldig kanal-id")
            self._send_json(200, get_live_playback(channel_id))
            return

        if path.startswith("/api/category/"):
            category_id = unquote(path[len("/api/category/"):]).strip().strip("/")
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", category_id):
                raise ApiError(400, "Ugyldig kategori-id")
            self._send_json(200, get_category(category_id))
            return

        if path.startswith("/api/recommendations/"):
            item_id = unquote(path[len("/api/recommendations/"):]).strip().strip("/")
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,120}", item_id):
                raise ApiError(400, "Ugyldig innholds-id")
            self._send_json(200, get_recommendations(item_id))
            return

        if path.startswith("/api/playback/"):
            program_id = unquote(path[len("/api/playback/"):]).strip().strip("/")
            if not re.fullmatch(r"[A-Za-z0-9_-]{2,40}", program_id):
                raise ApiError(400, "Ugyldig program-id")
            self._send_json(200, get_playback(program_id))
            return

        if path == "/api/jobs":
            self._send_json(200, _jobs_payload())
            return

        self._serve_static(path)

    def _dispatch_post(self, path: str):
        if path == "/api/settings":
            payload = self._read_json()
            self._send_json(200, update_settings(payload))
            return

        if path == "/api/jobs":
            payload = self._read_json()
            self._send_json(200, create_jobs(payload))
            return

        if path == "/api/jobs/clear":
            self._read_json()
            self._send_json(200, clear_finished_jobs())
            return

        m = re.fullmatch(r"/api/jobs/([A-Za-z0-9_-]+)/(cancel|open)", path)
        if m:
            job_id, action = m.group(1), m.group(2)
            self._read_json()
            if action == "cancel":
                self._send_json(200, {"job": cancel_job(job_id)})
            else:
                self._send_json(200, open_job_folder(job_id))
            return

        raise ApiError(404, "Ikke funnet")

    def _dispatch_delete(self, path: str):
        m = re.fullmatch(r"/api/jobs/([A-Za-z0-9_-]+)", path)
        if not m:
            raise ApiError(404, "Ikke funnet")
        self._send_json(200, remove_job(m.group(1)))

    def _handle(self, method: str):
        try:
            parts = urlsplit(self.path)
            path = parts.path
            if method == "GET":
                self._dispatch_get(path, parts.query)
            elif method == "POST":
                self._dispatch_post(path)
            elif method == "DELETE":
                self._dispatch_delete(path)
            else:
                raise ApiError(405, "Metode ikke støttet")
        except ApiError as exc:
            self._send_json(exc.status, {"error": exc.message})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:  # noqa: BLE001
            traceback.print_exc()
            try:
                self._send_json(500, {"error": f"Intern feil: {exc}"})
            except Exception:
                pass

    def do_GET(self):  # noqa: N802
        self._handle("GET")

    def do_POST(self):  # noqa: N802
        self._handle("POST")

    def do_DELETE(self):  # noqa: N802
        self._handle("DELETE")


class NRKHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def _warm_browse_cache():
    try:
        get_home()
    except Exception:
        pass
    try:
        get_live_channels()
    except Exception:
        pass


def main():
    parser = argparse.ArgumentParser(description="Lokal web-UI for NRK-nedlasting")
    parser.add_argument(
        "--host", default=os.environ.get("NRK_WEB_HOST", DEFAULT_HOST)
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("NRK_WEB_PORT", str(DEFAULT_PORT))),
    )
    parser.add_argument(
        "--no-open", action="store_true", help="Ikke åpne nettleseren automatisk"
    )
    args = parser.parse_args()

    try:
        os.makedirs(DEFAULT_OUTDIR, exist_ok=True)
    except OSError:
        pass

    for worker_index in range(MAX_CONCURRENCY_LIMIT):
        threading.Thread(
            target=job_worker,
            args=(worker_index,),
            name=f"nrk-download-worker-{worker_index + 1}",
            daemon=True,
        ).start()
    threading.Thread(
        target=_warm_browse_cache, name="nrk-browse-warm", daemon=True
    ).start()

    try:
        server = NRKHTTPServer((args.host, args.port), NRKHandler)
    except OSError as exc:
        print(f"Kunne ikke starte server på {args.host}:{args.port}: {exc}", file=sys.stderr)
        sys.exit(1)

    display_host = "127.0.0.1" if args.host in ("0.0.0.0", "::", "") else args.host
    url = f"http://{display_host}:{args.port}/"
    ffmpeg_ok = bool(shutil.which("ffmpeg"))
    print("NRK TV - GUI er klar")
    print(f"  URL:        {url}")
    print(f"  yt-dlp:     {yt_dlp.version.__version__}")
    print(f"  ffmpeg:     {'OK' if ffmpeg_ok else 'MANGLER (kreves for sammenslåing/tekst)'}")
    print(f"  Mappe:      {DEFAULT_OUTDIR}")
    print("  Avslutt med Ctrl+C")

    should_open = not args.no_open and not os.environ.get("NRK_WEB_NO_OPEN")
    if should_open:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        print("\nAvslutter...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
