/* ==========================================================================
   NRK TV - GUI – grensesnittlogikk
   Streaming-forside, kategorier, søk, detaljer, spiller, nedlastingsskuff og kø.
   Ingen rammeverk, ingen byggesteg. All tekst fra API-et settes med textContent
   eller som egne tekstnoder. innerHTML brukes kun til faste SVG-ikoner.

   Design tokens, komponentmønstre og interaksjoner (press-skala, fokusring,
   segmentkontroll, fremdriftslinje, statuspiller, skjelett-shimmer, hurtigtaster)
   er tilpasset fra HolyArrs (https://github.com/HolyArrs/HolyArrs), AGPL-3.0.
   Spilleren bruker Video.js v10 (Apache-2.0), selvhostet i /static/vendor/videojs/.
   ========================================================================== */

import { api } from './js/api.js';
import { svgIcon } from './js/icons.js';
import {
  initCast,
  getCastSnapshot,
  playPauseCast,
  seekCast,
  skipCast,
  setCastVolume,
  toggleCastMute,
  setCastRate,
  setCastTextTrack,
  stopCast,
  loadCastItem,
  requestCastSession,
} from './js/cast.js';
import {
  basename,
  clamp,
  foldText,
  inferKind,
  isPlainObject,
  isUrlLike,
  normalizeInputUrl,
  plural,
  prefersReducedMotion,
  safeHttpUrl,
  str,
  toFiniteNumber,
} from './js/util.js';
import {
  formatDuration,
  formatEta,
  formatIsoDuration,
  formatPercent,
  formatSpeed,
} from './js/format.js';

// ------------------------------------------------------------------------
// Konstanter
// ------------------------------------------------------------------------

const STORAGE_KEY = 'nrk-nedlaster.options.v1';
const ADVANCED_STORAGE_KEY = 'nrk-tv-gui.settings.advanced.v1';
const WATCH_PROGRESS_STORAGE_KEY = 'nrk-tv-gui.watch-progress.v1';
const WATCH_PROGRESS_LIMIT = 160;
const WATCH_SAVE_INTERVAL_MS = 3000;
const WATCH_MIN_SECONDS = 5;
const WATCH_COMPLETE_MARGIN_SECONDS = 5;
const CONTINUE_WATCHING_LIMIT = 14;
const FALLBACK_OUTDIR = '~/Downloads/NRK';
const SEARCH_DEBOUNCE_MS = 350;
const POLL_ACTIVE_MS = 800;
const POLL_RETRY_MS = 4000;
const SEARCH_BATCH = 12;
const DEFAULT_MAX_CONCURRENCY = 3;
const DEFAULT_GROUP_LIMIT = 30;
const TOAST_MS = 4200;
const HERO_INTERVAL = 8000;
const OVERLAY_ANIM_MS = 240;
const SUBTITLE_RETRY_LIMIT_MS = 7000;
const SUBTITLE_STABILIZE_MS = 450;
const SUBTITLE_FALLBACK_GRACE_MS = 1200;
const SUBTITLE_FALLBACK_LATEST_MS = 3500;

const PLAYER_ERROR_GEO = 'Dette innholdet kan ikke spilles av akkurat nå – det kan være geoblokkert eller ikke tilgjengelig ennå.';
const PLAYER_ERROR_GENERIC = 'Kunne ikke starte avspillingen akkurat nå. Prøv igjen, eller åpne innholdet på nrk.no.';
const LIVE_ERROR_UNAVAILABLE = 'Direktesendingen er ikke tilgjengelig akkurat nå.';
const LIVE_ERROR_GEO = 'Direktesendingen er ikke tilgjengelig fra din posisjon akkurat nå.';
const LIVE_ERROR_OFFLINE = 'Denne direktesendingen sender ikke akkurat nå.';
const LIVE_ERROR_GENERIC = 'Kunne ikke starte direktesendingen akkurat nå. Prøv igjen, eller åpne direktesendingen på nrk.no.';

const QUALITY_VALUES = new Set(['best', '1080', '720', '540', '360', 'audio']);
const ACTIVE_STATUSES = new Set(['queued', 'downloading', 'processing']);
const TERMINAL_STATUSES = new Set(['done', 'error', 'canceled']);

const STATUS_LABELS = {
  queued: 'Venter',
  downloading: 'Laster ned',
  processing: 'Behandler',
  done: 'Fullført',
  error: 'Feil',
  canceled: 'Avbrutt',
};

const QUALITY_SHORT = {
  best: 'Beste',
  1080: '1080p',
  720: '720p',
  540: '540p',
  360: '360p',
  audio: 'Kun lyd',
};

const TYPE_LABELS = { serie: 'Serie', program: 'Program', episode: 'Episode' };

const KIND_INFO = {
  series: { label: 'Serie', note: 'Hele serien lastes ned.' },
  episode: { label: 'Episode', note: 'Episoden lastes ned som én video.' },
  movie: { label: 'Program', note: 'Programmet lastes ned som én video.' },
};

const KIND_SHORT = { episode: 'Episode', instalment: 'Del', movie: 'Program', series: 'Serie' };

const SUBS_NOTE_DEFAULT = 'Lagrer .srt og brenner inn i video';
const SUBS_NOTE_AUDIO = 'Lagrer .srt og brenner inn i video – ikke mulig med kun lyd';
const OUTDIR_HELP_DEFAULT = '~ erstattes med hjemmemappen din.';
const OUTDIR_HELP_ERROR = 'Skriv inn en lagringsmappe før du legger noe i køen.';

const EXAMPLE_TERMS = ['Exit', 'Skam', 'Dagsrevyen', 'Side om side'];


// ------------------------------------------------------------------------
// DOM-referanser
// ------------------------------------------------------------------------

const appHeader = document.getElementById('appHeader');
const mainEl = document.getElementById('main');
const appFooter = document.getElementById('appFooter');
const viewEl = document.getElementById('view');
const brandHome = document.getElementById('brandHome');
const navHome = document.getElementById('navHome');
const navCategories = document.getElementById('navCategories');
const navLive = document.getElementById('navLive');
const downloadsBtn = document.getElementById('downloadsBtn');
const downloadsCount = document.getElementById('downloadsCount');

const searchForm = document.getElementById('searchForm');
const searchInput = document.getElementById('searchInput');
const searchSubmit = document.getElementById('searchSubmit');
const searchClear = document.getElementById('searchClear');
const searchKbd = document.getElementById('searchKbd');

const healthChip = document.getElementById('healthChip');
const healthText = document.getElementById('healthText');
const footerVersion = document.getElementById('footerVersion');

// Mini-dock for aktiv nedlasting.
const miniDock = document.getElementById('miniDock');
const dockStatusText = document.getElementById('dockStatusText');
const dockMoreText = document.getElementById('dockMoreText');
const dockTitle = document.getElementById('dockTitle');
const dockRate = document.getElementById('dockRate');
const dockPercent = document.getElementById('dockPercent');
const dockFill = document.getElementById('dockFill');

// Nedlastingsskuffen.
const drawerOverlay = document.getElementById('drawerOverlay');
const downloadDrawer = document.getElementById('downloadDrawer');
const drawerClose = document.getElementById('drawerClose');
const settingsBtn = document.getElementById('settingsBtn');
const settingsOverlay = document.getElementById('settingsOverlay');
const settingsDrawer = document.getElementById('settingsDrawer');
const settingsClose = document.getElementById('settingsClose');
const concurrencyAdvanced = document.getElementById('concurrencyAdvanced');
const queueSummaryEl = document.getElementById('queueSummary');
const clearDoneBtn = document.getElementById('clearDoneBtn');
const queueCard = document.getElementById('queueCard');
const queueOfflineEl = document.getElementById('queueOffline');
const queueOfflineText = document.getElementById('queueOfflineText');
const queueRetryBtn = document.getElementById('queueRetry');
const queueListEl = document.getElementById('queueList');
const queueHeadingEl = document.getElementById('queueHeading');
const queueCountEl = document.getElementById('queueCount');

const outdirInput = document.getElementById('outdirInput');
const outdirHelp = document.getElementById('outdirHelp');
const qualityInputs = Array.from(document.querySelectorAll('input[name="quality"]'));
const qualityGrid = document.getElementById('qualityGrid');
const qualityThumb = qualityGrid ? qualityGrid.querySelector('.quality-thumb') : null;
const playerModeGrid = document.getElementById('playerModeGrid');
const playerModeThumb = playerModeGrid ? playerModeGrid.querySelector('.quality-thumb') : null;
const playerModeInputs = Array.from(document.querySelectorAll('input[name="playerMode"]'));
const inlinePlayerHost = document.getElementById('inlinePlayerHost');
const inlinePlayerBack = document.getElementById('inlinePlayerBack');
const subsInput = document.getElementById('subsInput');
const subsRow = document.getElementById('subsRow');
const subsNote = document.getElementById('subsNote');
const metadataInput = document.getElementById('metadataInput');
const autoplayNextInput = document.getElementById('autoplayNextInput');
const resetOptionsBtn = document.getElementById('resetOptions');
const concurrencyGrid = document.getElementById('concurrencyGrid');
const concurrencyThumb = concurrencyGrid ? concurrencyGrid.querySelector('.quality-thumb') : null;
const concurrencyInputs = Array.from(document.querySelectorAll('input[name="concurrency"]'));

// Spillermodal.
const playerOverlay = document.getElementById('playerOverlay');
const playerDialog = document.getElementById('playerDialog');
const playerClose = document.getElementById('playerClose');
const playerKicker = document.getElementById('playerKicker');
const playerTitle = document.getElementById('playerTitle');
const playerStage = document.getElementById('playerStage');
const playerMount = document.getElementById('playerMount');
const playerLoading = document.getElementById('playerLoading');
const playerLoadingText = document.getElementById('playerLoadingText');
const playerMessage = document.getElementById('playerMessage');
const playerMessageTitle = document.getElementById('playerMessageTitle');
const playerMessageText = document.getElementById('playerMessageText');
const playerRetryBtn = document.getElementById('playerRetryBtn');
const playerErrorLink = document.getElementById('playerErrorLink');
const playerMeta = document.getElementById('playerMeta');
const playerNrkLink = document.getElementById('playerNrkLink');
const playerQueueBtn = document.getElementById('playerQueueBtn');
const playerCastNowBtn = document.getElementById('playerCastNowBtn');
const playerNextBtn = document.getElementById('playerNextBtn');
const playerMiniPlayBtn = document.getElementById('playerMiniPlayBtn');
const playerExpandBtn = document.getElementById('playerExpandBtn');

const toastsEl = document.getElementById('toasts');
const liveRegion = document.getElementById('liveRegion');

// Cast-kontrollbar og cast-kø.
const castBar = document.getElementById('castBar');
const castQueuePanel = document.getElementById('castQueuePanel');
const castQueueClose = document.getElementById('castQueueClose');
const castQueueList = document.getElementById('castQueueList');
const castPosterBtn = document.getElementById('castPosterBtn');
const castPosterImg = document.getElementById('castPosterImg');
const castDevice = document.getElementById('castDevice');
const castTitle = document.getElementById('castTitle');
const castStatus = document.getElementById('castStatus');
const castLiveChip = document.getElementById('castLiveChip');
const castBackBtn = document.getElementById('castBackBtn');
const castPlayBtn = document.getElementById('castPlayBtn');
const castForwardBtn = document.getElementById('castForwardBtn');
const castCaptionBtn = document.getElementById('castCaptionBtn');
const castCaptionLabel = document.getElementById('castCaptionLabel');
const castRateBtn = document.getElementById('castRateBtn');
const castRateLabel = document.getElementById('castRateLabel');
const castMuteBtn = document.getElementById('castMuteBtn');
const castVolume = document.getElementById('castVolume');
const castDownloadBtn = document.getElementById('castDownloadBtn');
const castQueueToggleBtn = document.getElementById('castQueueToggleBtn');
const castQueueCount = document.getElementById('castQueueCount');
const castStopBtn = document.getElementById('castStopBtn');
const castProgress = document.getElementById('castProgress');
const castCurrentTime = document.getElementById('castCurrentTime');
const castSeek = document.getElementById('castSeek');
const castDuration = document.getElementById('castDuration');

// ------------------------------------------------------------------------
// Tilstand
// ------------------------------------------------------------------------

const state = {
  health: { status: 'loading', data: null, error: null },
  settings: { outdir: null, quality: 'best', subs: true, metadata: true, concurrency: 1, playerMode: 'popup', autoplayNext: true },
  home: { status: 'idle', data: null, error: null },
  live: { status: 'idle', data: null, error: null },
  jobs: [],
  queueActive: 0,
  queueLoaded: false,
  queueError: null,
};

let mode = 'home'; // home | category | search | direct | series | item
let homeHeroIndex = 0;
let pendingHomeScroll = null; // 'top' | 'categories' | 'live' | null
let categoryState = null;
let searchState = { status: 'idle', query: '', results: [], total: 0, reveal: 0, error: null };
let directState = null;
let detailState = null;

// Nettleserhistorikk: hver visning er en egen oppføring med et lite, serialiserbart
// descriptor-objekt i history.state og et rikt minnesnapshot i historyEntries.
const historyEntries = new Map();
let historyEntrySeq = 0;
let currentEntryId = null;
let currentHistoryIndex = 0;
let pendingViewRestore = null;
let pendingSearchReveal = null;
let focusSearchOnRestore = false;

// Samtidige nedlastinger (styres av serveren via /api/settings).
let maxConcurrency = DEFAULT_MAX_CONCURRENCY;
let concurrencyPending = false;
let storedConcurrencyPresent = false;

let searchTimer = null;
let searchAbort = null;
let searchSeq = 0;
let shelfUid = 0;

let heroTimer = null;

let drawerOpen = false;
let drawerReturnFocus = null;
let drawerHideTimer = null;
let pendingSettingsFocusOutdir = false;

let settingsOpen = false;
let settingsReturnFocus = null;
let settingsHideTimer = null;

let playerOpen = false;
let playerInline = false;
let playerMini = false;
let playerReturnScrollY = 0;
let playerSession = null;
let playerSeq = 0;
let playerReturnFocus = null;
let watchProgress = {};

let queueEpoch = 0;
let pollTimer = null;
let pollBusy = false;
let pollAgain = false;
let queueClearPending = false;
let queuePointerDown = false;
let queueRenderQueued = false;
let queueDirty = true;
let lastQueueSignature = '';

const pendingCancel = new Set();
const awaitingCancel = new Set();
const pendingOpen = new Set();
const pendingRemove = new Set();

// Cast: aktiv økt, gjeldende innhold og cast-kø.
const castQueueState = {
  active: false,
  snapshot: null,
  current: null,
  queue: [],
  advancing: false,
  queueOpen: false,
  seekDragging: false,
  volumeDragging: false,
  lastMediaSessionId: null,
  statusOverride: null,
  pendingRate: null,
  downloadPending: false,
  downloadDone: false,
  downloadTimer: null,
  savedSignature: '',
  resolvingDetail: false,
};
let castBarObserver = null;
const CAST_RATES = [1, 1.25, 1.5, 0.75];
const CAST_STATE_STORAGE_KEY = 'nrk-nedlaster.cast-state.v1';

// ------------------------------------------------------------------------
// Små DOM-hjelpere
// ------------------------------------------------------------------------

function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (key === 'class') {
        node.className = value;
      } else if (key === 'text') {
        node.textContent = String(value);
      } else if (key === 'dataset') {
        for (const [dataKey, dataValue] of Object.entries(value)) {
          if (dataValue != null) node.dataset[dataKey] = String(dataValue);
        }
      } else if (key === 'attrs') {
        for (const [attrKey, attrValue] of Object.entries(value)) {
          if (attrValue === false || attrValue == null) continue;
          if (attrValue === true) node.setAttribute(attrKey, '');
          else node.setAttribute(attrKey, String(attrValue));
        }
      } else if (key === 'on') {
        for (const [eventName, handler] of Object.entries(value)) {
          if (typeof handler === 'function') node.addEventListener(eventName, handler);
        }
      } else if (key in node) {
        try {
          node[key] = value;
        } catch {
          node.setAttribute(key, String(value));
        }
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(node, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) appendChildren(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

function findFocusKey(root, key) {
  const nodes = root.querySelectorAll('[data-focus-key]');
  for (const node of nodes) {
    if (node.dataset.focusKey === key) return node;
  }
  return null;
}

function canRestoreFocus(node) {
  return !!(node && node.isConnected && !node.hidden && !node.disabled && node.getClientRects().length > 0);
}

function focusElement(node) {
  if (node && typeof node.focus === 'function') {
    try {
      node.focus({ preventScroll: true });
    } catch {
      node.focus();
    }
  }
}

function isValidCard(card) {
  return isPlainObject(card)
    && (card.type === 'serie' || card.type === 'program' || card.type === 'episode')
    && str(card.id).trim().length > 0;
}

function cardKeyOf(card) {
  return str(card.key).trim() || `${str(card.type)}:${str(card.id).trim()}`;
}

function cardTitleOf(card) {
  return str(card.title).trim() || 'Uten tittel';
}

function cardTypeLabel(card) {
  return TYPE_LABELS[card.type] || 'Innhold';
}

function cardHeroImage(card) {
  return safeHttpUrl(card.backdrop) || safeHttpUrl(card.imageLarge) || safeHttpUrl(card.image);
}

function cardWideImage(card) {
  return safeHttpUrl(card.image) || safeHttpUrl(card.imageLarge) || safeHttpUrl(card.backdrop);
}

function typeBadgeEl(type, label) {
  return el('span', { class: 'type-badge', dataset: { type }, text: label });
}

// ------------------------------------------------------------------------
// Varsler og skjermleseroppdateringer
// ------------------------------------------------------------------------

function announce(message) {
  if (!liveRegion) return;
  liveRegion.textContent = '';
  window.setTimeout(() => {
    liveRegion.textContent = str(message);
  }, 30);
}

function showToast(message, type = 'success') {
  const text = str(message).trim();
  if (!text) return;
  const kind = type === 'error' ? 'error' : type === 'success' ? 'success' : 'info';

  while (toastsEl.children.length >= 4) toastsEl.firstElementChild.remove();

  const toast = el('div', { class: `toast toast--${kind}` });
  const closeButton = el('button', {
    type: 'button',
    class: 'toast-close',
    attrs: { 'aria-label': 'Lukk varsel', title: 'Lukk' },
  }, svgIcon('x'));

  toast.append(
    el('span', { class: 'toast-icon', attrs: { 'aria-hidden': 'true' } }, svgIcon(kind === 'error' ? 'alert' : kind === 'success' ? 'check' : 'info')),
    el('span', { class: 'toast-msg', text }),
    closeButton
  );

  let removed = false;
  let timer = null;

  const remove = () => {
    if (removed) return;
    removed = true;
    if (timer) {
      window.clearTimeout(timer);
      timer = null;
    }
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 190);
  };
  const arm = (delay) => {
    if (removed) return;
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(remove, delay);
  };

  closeButton.addEventListener('click', remove);
  toast.addEventListener('mouseenter', () => {
    if (timer) {
      window.clearTimeout(timer);
      timer = null;
    }
  });
  toast.addEventListener('mouseleave', () => arm(1600));
  toast.addEventListener('focusin', () => {
    if (timer) {
      window.clearTimeout(timer);
      timer = null;
    }
  });
  toast.addEventListener('focusout', (event) => {
    if (!toast.contains(event.relatedTarget)) arm(1600);
  });

  toastsEl.append(toast);
  arm(TOAST_MS);
}

// ------------------------------------------------------------------------
// Helse
// ------------------------------------------------------------------------

function defaultOutdirFromHealth() {
  const health = state.health;
  if (health.status === 'ok' && isPlainObject(health.data)) {
    const value = str(health.data.default_outdir).trim();
    if (value) return value;
  }
  return FALLBACK_OUTDIR;
}

function renderHealth() {
  const health = state.health;
  healthChip.classList.remove('is-loading', 'is-ok', 'is-warn', 'is-error');
  healthText.replaceChildren();
  healthChip.removeAttribute('title');

  if (health.status === 'loading') {
    healthChip.classList.add('is-loading');
    healthText.append(el('span', { text: 'Sjekker tjenesten …' }));
    healthChip.setAttribute('aria-label', 'Sjekker tjenesten');
    return;
  }

  if (health.status === 'error') {
    healthChip.classList.add('is-error');
    healthText.append(el('span', { text: 'Tjenesten svarer ikke' }));
    const message = str(health.error).trim() || 'Får ikke kontakt med /api/health.';
    healthChip.title = message;
    healthChip.setAttribute('aria-label', `Tjenesten svarer ikke. ${message}`);
    return;
  }

  const data = isPlainObject(health.data) ? health.data : {};
  const version = str(data.yt_dlp).trim();
  const ffmpegOk = data.ffmpeg !== false;
  const ready = data.ok !== false;
  const warn = !version || !ffmpegOk || !ready;

  healthChip.classList.add(warn ? 'is-warn' : 'is-ok');

  const separator = (extraClass = '') => el('span', {
    class: 'chip-sep' + (extraClass ? ' ' + extraClass : ''),
    attrs: { 'aria-hidden': 'true' },
    text: '·',
  });

  healthText.append(el('span', { class: 'chip-local', text: 'Lokal' }));
  healthText.append(separator('chip-sep--local'));
  healthText.append(el('span', { text: version ? `yt-dlp ${version}` : 'yt-dlp mangler' }));
  if (!ffmpegOk) {
    healthText.append(separator());
    healthText.append(el('span', { text: 'ffmpeg mangler' }));
  }
  if (!ready) {
    healthText.append(separator());
    healthText.append(el('span', { text: 'ikke klar' }));
  }

  const spoken = [
    'Lokal tjeneste',
    version ? `yt-dlp ${version}` : 'yt-dlp mangler',
    ffmpegOk ? 'ffmpeg tilgjengelig' : 'ffmpeg mangler',
    ready ? '' : 'tjenesten er ikke klar',
  ].filter(Boolean).join('. ');
  healthChip.title = spoken;
  healthChip.setAttribute('aria-label', spoken);
}

async function refreshHealth() {
  state.health = { status: 'loading', data: null, error: null };
  renderHealth();

  try {
    const data = await api('/api/health');
    state.health = { status: 'ok', data, error: null };

    if (state.settings.outdir === null) {
      state.settings.outdir = defaultOutdirFromHealth();
      outdirInput.value = state.settings.outdir;
      outdirInput.placeholder = 'Skriv inn en lagringsmappe';
      persistSettings();
    }

    const version = str(data.version).trim();
    footerVersion.textContent = version
      ? `Kjører lokalt på denne maskinen · v${version}`
      : 'Kjører lokalt på denne maskinen';
  } catch (error) {
    state.health = { status: 'error', data: null, error: (error && error.message) || 'Ukjent feil' };

    if (state.settings.outdir === null) {
      state.settings.outdir = FALLBACK_OUTDIR;
      outdirInput.value = state.settings.outdir;
      outdirInput.placeholder = 'Skriv inn en lagringsmappe';
      persistSettings();
    }
  }

  renderHealth();
}

// ------------------------------------------------------------------------
// Innstillinger
// ------------------------------------------------------------------------

function loadStoredSettings() {
  const settings = { outdir: null, quality: 'best', subs: true, metadata: true, concurrency: 1, playerMode: 'popup', autoplayNext: true };
  storedConcurrencyPresent = false;
  let saved = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch {
    saved = null;
  }
  if (!isPlainObject(saved)) return settings;
  if (typeof saved.outdir === 'string') settings.outdir = saved.outdir;
  if (QUALITY_VALUES.has(saved.quality)) settings.quality = saved.quality;
  if (typeof saved.subs === 'boolean') settings.subs = saved.subs;
  if (typeof saved.metadata === 'boolean') settings.metadata = saved.metadata;
  if (saved.playerMode === 'page') settings.playerMode = 'page';
  if (typeof saved.autoplayNext === 'boolean') settings.autoplayNext = saved.autoplayNext;
  if (Number.isInteger(saved.concurrency) && saved.concurrency >= 1 && saved.concurrency <= DEFAULT_MAX_CONCURRENCY) {
    settings.concurrency = saved.concurrency;
    storedConcurrencyPresent = true;
  }
  return settings;
}

function persistSettings() {
  try {
    const { outdir, quality, subs, metadata, concurrency, playerMode, autoplayNext } = state.settings;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ outdir, quality, subs, metadata, concurrency, playerMode, autoplayNext }));
  } catch {
    // Privat modus eller full lagring: valgene fungerer fortsatt i denne økten.
  }
}

function loadAdvancedState() {
  try {
    return localStorage.getItem(ADVANCED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function persistAdvancedState(open) {
  try {
    if (open) localStorage.setItem(ADVANCED_STORAGE_KEY, '1');
    else localStorage.removeItem(ADVANCED_STORAGE_KEY);
  } catch {
    // Husk av «Avansert» er valgfritt.
  }
}

// ------------------------------------------------------------------------
// Fortsett å se og avspillingsposisjon (kun lokalt i nettleseren)
// ------------------------------------------------------------------------

function compactProgressDetail(target) {
  const normalized = normalizeCastDetailTarget(target);
  if (!normalized) return null;
  const card = isPlainObject(normalized.card) ? normalized.card : {};
  return {
    kind: normalized.kind,
    id: normalized.id,
    card: {
      key: str(card.key).trim(),
      type: str(card.type).trim() || (normalized.kind === 'series' ? 'serie' : 'program'),
      id: str(card.id).trim() || normalized.id,
      title: str(card.title).trim(),
      subtitle: str(card.subtitle).trim(),
      description: str(card.description).trim().slice(0, 600),
      url: safeHttpUrl(card.url) || null,
      image: safeHttpUrl(card.image) || null,
      imageLarge: safeHttpUrl(card.imageLarge) || null,
      backdrop: safeHttpUrl(card.backdrop) || null,
      trailerId: str(card.trailerId).trim() || undefined,
      seriesId: str(card.seriesId).trim() || undefined,
      seriesTitle: str(card.seriesTitle).trim() || undefined,
      sourceMedium: str(card.sourceMedium).trim() || undefined,
    },
  };
}

function normalizeProgressEntry(raw) {
  if (!isPlainObject(raw)) return null;
  const programId = str(raw.programId).trim();
  const duration = toFiniteNumber(raw.duration);
  const position = toFiniteNumber(raw.position);
  if (!programId || duration === null || duration <= 0 || position === null || position < 0) return null;
  const queueItem = isPlainObject(raw.queueItem)
    ? {
        url: str(raw.queueItem.url).trim(),
        title: str(raw.queueItem.title).trim(),
        series: str(raw.queueItem.series).trim() || null,
        kind: str(raw.queueItem.kind).trim() || 'movie',
      }
    : null;
  const detail = compactProgressDetail(raw.detail);
  const updatedAt = toFiniteNumber(raw.updatedAt) ?? 0;
  return {
    programId,
    title: str(raw.title).trim() || 'Avspilling',
    kicker: str(raw.kicker).trim() || 'Program',
    poster: safeHttpUrl(raw.poster) || null,
    fallbackUrl: safeHttpUrl(raw.fallbackUrl) || null,
    queueItem,
    detail,
    seriesId: str(raw.seriesId).trim() || null,
    seriesTitle: str(raw.seriesTitle).trim() || null,
    episodeTitle: str(raw.episodeTitle).trim() || null,
    position: clamp(position, 0, duration),
    duration,
    completed: raw.completed === true,
    updatedAt: Math.max(0, Math.round(updatedAt)),
  };
}

function loadWatchProgress() {
  const out = {};
  try {
    const raw = localStorage.getItem(WATCH_PROGRESS_STORAGE_KEY);
    if (!raw) return out;
    const parsed = JSON.parse(raw);
    const entries = parsed && isPlainObject(parsed.entries) ? parsed.entries : null;
    if (!entries) return out;
    for (const value of Object.values(entries)) {
      const entry = normalizeProgressEntry(value);
      if (entry) out[entry.programId] = entry;
    }
  } catch {
    // Ødelagt eller blokkert lagring: start med tom historikk.
  }
  return out;
}

function persistWatchProgress() {
  const entries = Object.values(watchProgress)
    .filter(isPlainObject)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (entries.length > WATCH_PROGRESS_LIMIT) {
    for (const old of entries.slice(WATCH_PROGRESS_LIMIT)) delete watchProgress[old.programId];
    entries.length = WATCH_PROGRESS_LIMIT;
  }
  try {
    localStorage.setItem(WATCH_PROGRESS_STORAGE_KEY, JSON.stringify({ version: 1, entries: watchProgress }));
  } catch {
    // Privat modus eller full lagring: fortsett uten å lagre.
  }
}

function watchEntryFor(programId) {
  const id = str(programId).trim();
  return id && Object.prototype.hasOwnProperty.call(watchProgress, id) ? watchProgress[id] : null;
}

function savedResumeSeconds(programId) {
  const entry = watchEntryFor(programId);
  if (!entry || entry.completed) return 0;
  if (!(entry.position >= WATCH_MIN_SECONDS)) return 0;
  if (entry.duration - entry.position < WATCH_COMPLETE_MARGIN_SECONDS) return 0;
  return entry.position;
}

function progressPercent(entry) {
  if (!entry || !(entry.duration > 0)) return 0;
  return clamp((entry.position / entry.duration) * 100, 0, 100);
}

function rememberSessionProgress(session, options = {}) {
  if (!session || session.live || !session.progressTracked) return false;
  const video = mediaTargetOf(session.mediaEl);
  if (!video) return false;
  const duration = toFiniteNumber(video.duration);
  const position = toFiniteNumber(video.currentTime);
  if (duration === null || duration <= 0 || position === null || position < 0) return false;
  const nearEnd = position >= duration - WATCH_COMPLETE_MARGIN_SECONDS || position >= duration * 0.95;
  const completed = options.completed === true || session.progressCompleted === true || nearEnd;
  if (!completed && position < WATCH_MIN_SECONDS) return false;
  const now = Date.now();
  const existing = watchEntryFor(session.programId);
  const queueItem = isPlainObject(session.queueItem)
    ? {
        url: str(session.queueItem.url).trim(),
        title: str(session.queueItem.title).trim(),
        series: str(session.queueItem.series).trim() || null,
        kind: str(session.queueItem.kind).trim() || 'movie',
      }
    : null;
  const entry = {
    programId: session.programId,
    title: str(session.title).trim() || 'Avspilling',
    kicker: str(session.kicker).trim() || 'Program',
    poster: safeHttpUrl(session.poster) || (existing && existing.poster) || null,
    fallbackUrl: safeHttpUrl(session.fallbackUrl) || (existing && existing.fallbackUrl) || null,
    queueItem: queueItem || (existing && existing.queueItem) || null,
    detail: compactProgressDetail(session.detail) || (existing && existing.detail) || null,
    seriesId: session.seriesId || (existing && existing.seriesId) || null,
    seriesTitle: session.seriesTitle || (existing && existing.seriesTitle) || null,
    episodeTitle: session.episodeTitle || (existing && existing.episodeTitle) || null,
    position: completed ? duration : clamp(position, 0, duration),
    duration,
    completed,
    updatedAt: now,
  };
  if (completed && options.completed === true) session.progressCompleted = true;
  watchProgress[entry.programId] = entry;
  session.lastProgressSaveAt = now;
  persistWatchProgress();
  return true;
}

function applyOptionsUI() {
  const settings = state.settings;
  if (document.activeElement !== outdirInput) {
    outdirInput.value = settings.outdir ?? '';
  }
  for (const input of qualityInputs) {
    input.checked = input.value === settings.quality;
  }
  const audioOnly = settings.quality === 'audio';
  subsInput.disabled = audioOnly;
  subsInput.checked = !audioOnly && settings.subs === true;
  subsRow.classList.toggle('is-disabled', audioOnly);
  subsNote.textContent = audioOnly ? SUBS_NOTE_AUDIO : SUBS_NOTE_DEFAULT;
  metadataInput.checked = settings.metadata === true;
  for (const input of concurrencyInputs) {
    const value = Number(input.value);
    const allowed = Number.isInteger(value) && value >= 1 && value <= maxConcurrency;
    input.disabled = !allowed;
    input.checked = allowed && value === settings.concurrency;
  }
  for (const input of playerModeInputs) {
    input.checked = input.value === settings.playerMode;
  }
  if (autoplayNextInput) autoplayNextInput.checked = settings.autoplayNext !== false;
  positionQualityThumb();
  positionPlayerModeThumb();
  positionConcurrencyThumb();
}

// Sliding thumb behind the picked segment (HolyArrs SegmentedControl pattern).
function positionSegmentThumb(grid, thumb, inputs) {
  if (!grid || !thumb) return;
  const selected = inputs.find((input) => input.checked);
  const tile = selected ? selected.closest('.q-tile') : null;
  if (!tile) {
    thumb.style.opacity = '0';
    return;
  }
  const gridRect = grid.getBoundingClientRect();
  if (!gridRect.width || !gridRect.height) return;
  const tileRect = tile.getBoundingClientRect();
  thumb.style.opacity = '1';
  thumb.style.width = `${tileRect.width}px`;
  thumb.style.height = `${tileRect.height}px`;
  thumb.style.transform = `translate(${tileRect.left - gridRect.left}px, ${tileRect.top - gridRect.top}px)`;
}

function positionQualityThumb() {
  positionSegmentThumb(qualityGrid, qualityThumb, qualityInputs);
}

function positionPlayerModeThumb() {
  positionSegmentThumb(playerModeGrid, playerModeThumb, playerModeInputs);
}

function positionConcurrencyThumb() {
  positionSegmentThumb(concurrencyGrid, concurrencyThumb, concurrencyInputs);
}

function maxConcurrencyFrom(response) {
  const raw = response ? toFiniteNumber(response.maxConcurrency) : null;
  if (raw === null) return maxConcurrency;
  const value = Math.round(raw);
  return value >= 1 && value <= 9 ? value : maxConcurrency;
}

function normalizeConcurrency(value, max = maxConcurrency) {
  const raw = toFiniteNumber(value);
  const rounded = raw === null ? 1 : Math.round(raw);
  const upper = Math.max(1, Math.min(DEFAULT_MAX_CONCURRENCY, max || DEFAULT_MAX_CONCURRENCY));
  return clamp(rounded, 1, upper);
}

// Henter serverens samtidighetsinnstilling. En lagret brukerpreferanse vinner
// og sendes til serveren hvis den avviker; ellers overtar vi serverens verdi.
async function syncConcurrencyOnInit() {
  let server = null;
  try {
    server = await api('/api/settings');
  } catch {
    applyOptionsUI();
    return;
  }
  maxConcurrency = maxConcurrencyFrom(server);
  const serverValue = normalizeConcurrency(server.concurrency, maxConcurrency);
  if (storedConcurrencyPresent) {
    state.settings.concurrency = Math.min(state.settings.concurrency, maxConcurrency);
    if (state.settings.concurrency !== serverValue) {
      const wanted = state.settings.concurrency;
      try {
        const response = await api('/api/settings', { method: 'POST', body: { concurrency: wanted } });
        maxConcurrency = maxConcurrencyFrom(response);
        state.settings.concurrency = normalizeConcurrency(
          toFiniteNumber(response.concurrency) ?? wanted,
          maxConcurrency
        );
        persistSettings();
        applyOptionsUI();
        return;
      } catch {
        // Serveren avviste ønsket (for eksempel over maks) – bruk serverens verdi.
      }
    }
  }
  state.settings.concurrency = serverValue;
  persistSettings();
  applyOptionsUI();
}

async function changeConcurrency(value) {
  const next = normalizeConcurrency(value, maxConcurrency);
  const previous = state.settings.concurrency;
  if (concurrencyPending || next === previous) {
    applyOptionsUI();
    return;
  }
  concurrencyPending = true;
  let response = null;
  try {
    response = await api('/api/settings', { method: 'POST', body: { concurrency: next } });
  } catch (error) {
    concurrencyPending = false;
    state.settings.concurrency = previous;
    persistSettings();
    applyOptionsUI();
    showToast((error && error.message) || 'Kunne ikke endre samtidige nedlastinger.', 'error');
    return;
  }
  concurrencyPending = false;
  maxConcurrency = maxConcurrencyFrom(response);
  state.settings.concurrency = normalizeConcurrency(
    toFiniteNumber(response.concurrency) ?? next,
    maxConcurrency
  );
  persistSettings();
  applyOptionsUI();
}

function clearOutdirInvalid() {
  if (outdirInput.getAttribute('aria-invalid') !== 'true') return;
  outdirInput.removeAttribute('aria-invalid');
  outdirHelp.textContent = OUTDIR_HELP_DEFAULT;
  outdirHelp.classList.remove('is-error');
}

function flagOutdirError() {
  outdirInput.setAttribute('aria-invalid', 'true');
  outdirHelp.textContent = OUTDIR_HELP_ERROR;
  outdirHelp.classList.add('is-error');
  showToast('Velg en lagringsmappe først.', 'error');

  if (playerIsModal()) {
    pendingSettingsFocusOutdir = true;
    return;
  }
  if (!settingsOpen) openSettings({ focusOutdir: true });
  else focusElement(outdirInput);
}

function buildOptions() {
  const outdir = outdirInput.value.trim();
  if (!outdir) {
    flagOutdirError();
    return null;
  }
  const quality = QUALITY_VALUES.has(state.settings.quality) ? state.settings.quality : 'best';
  return {
    quality,
    subs: quality !== 'audio' && state.settings.subs === true,
    metadata: state.settings.metadata === true,
    outdir,
  };
}

function onOutdirInput() {
  state.settings.outdir = outdirInput.value;
  clearOutdirInvalid();
  persistSettings();
}

function resetOptions() {
  const previousConcurrency = state.settings.concurrency;
  state.settings = {
    outdir: defaultOutdirFromHealth(),
    quality: 'best',
    subs: true,
    metadata: true,
    concurrency: previousConcurrency,
    playerMode: 'popup',
    autoplayNext: true,
  };
  clearOutdirInvalid();
  outdirInput.value = state.settings.outdir;
  outdirInput.placeholder = 'Skriv inn en lagringsmappe';
  applyOptionsUI();
  persistSettings();
  positionQualityThumb();
  positionConcurrencyThumb();
  showToast('Valgene er tilbakestilt.', 'info');
  if (previousConcurrency !== 1) changeConcurrency(1);
}

// ------------------------------------------------------------------------
// Små byggeklosser
// ------------------------------------------------------------------------

function backButton() {
  return el('button', {
    type: 'button',
    class: 'back-btn',
    on: { click: goBack },
  },
    svgIcon('arrowLeft'),
    el('span', { text: 'Tilbake' })
  );
}

function chipEl(iconName, text, extraClass = '') {
  return el('span', { class: 'meta-chip' + (extraClass ? ' ' + extraClass : '') },
    svgIcon(iconName),
    el('span', { text })
  );
}

function addThumbImage(wrap, url, large = false) {
  const safe = safeHttpUrl(url);
  if (!wrap || !safe) return;
  const previous = wrap.querySelector('img');
  if (previous) previous.remove();
  const image = new Image();
  image.alt = '';
  image.decoding = 'async';
  image.loading = large ? 'eager' : 'lazy';
  image.referrerPolicy = 'no-referrer';
  image.addEventListener('error', () => {
    image.remove();
    const fallbackUrl = wrap.dataset.fallbackThumb;
    if (fallbackUrl && fallbackUrl !== safe) {
      delete wrap.dataset.fallbackThumb;
      addThumbImage(wrap, fallbackUrl, large);
    }
  });
  image.src = safe;
  const fallback = wrap.querySelector('.thumb-fallback');
  if (fallback) fallback.insertAdjacentElement('afterend', image);
  else wrap.prepend(image);
}

function createThumb(url, options = {}) {
  const wrap = el('span', { class: 'thumb' + (options.className ? ' ' + options.className : '') });
  wrap.append(el('span', { class: 'thumb-fallback', attrs: { 'aria-hidden': 'true' } }, svgIcon('film')));
  if (!options.defer) addThumbImage(wrap, url, options.large === true);
  if (options.badge) {
    wrap.append(el('span', {
      class: 'type-badge',
      dataset: { type: options.badge.type },
      text: options.badge.label,
    }));
  }
  return wrap;
}

// ------------------------------------------------------------------------
// Hero-karusell (HolyArrs Billboard / tv.nrk.no-forside)
// ------------------------------------------------------------------------

let heroHoverPaused = false;
let heroFocusPaused = false;

function stopHeroTimer() {
  if (heroTimer) {
    window.clearTimeout(heroTimer);
    heroTimer = null;
  }
}

function heroIsPaused() {
  return heroHoverPaused || heroFocusPaused;
}

function playerIsModal() {
  return !!(playerOpen && !playerInline && !playerMini);
}

function overlayIsOpen() {
  return drawerOpen || settingsOpen || playerIsModal();
}

function scheduleHeroTimer(delay = HERO_INTERVAL) {
  stopHeroTimer();
  if (prefersReducedMotion() || document.hidden || overlayIsOpen() || heroIsPaused()) return;
  const root = viewEl.querySelector('[data-hero-root]');
  if (!root) return;
  if (root.querySelectorAll('[data-hero-slide]').length < 2) return;
  heroTimer = window.setTimeout(() => {
    heroTimer = null;
    if (mode !== 'home' && mode !== 'category') return;
    if (document.hidden || overlayIsOpen() || heroIsPaused()) {
      scheduleHeroTimer(1000);
      return;
    }
    const currentRoot = viewEl.querySelector('[data-hero-root]');
    if (!currentRoot) return;
    const count = currentRoot.querySelectorAll('[data-hero-slide]').length;
    if (count < 2) return;
    const current = Number(currentRoot.dataset.heroIndex || '0') || 0;
    setHeroIndex(currentRoot, (current + 1) % count);
  }, delay);
}

function updateHeroPause() {
  if (heroIsPaused()) stopHeroTimer();
  else scheduleHeroTimer();
}

function setHeroIndex(root, index, options = {}) {
  if (!root || !root.isConnected) return;
  const slides = Array.from(root.querySelectorAll('[data-hero-slide]'));
  if (!slides.length) return;
  const count = slides.length;
  const next = ((Math.trunc(index) % count) + count) % count;
  slides.forEach((slide, i) => {
    const active = i === next;
    slide.classList.toggle('is-active', active);
    slide.setAttribute('aria-hidden', active ? 'false' : 'true');
    slide.inert = !active;
  });
  root.querySelectorAll('[data-hero-dot]').forEach((dot, i) => {
    if (i === next) dot.setAttribute('aria-current', 'true');
    else dot.removeAttribute('aria-current');
  });
  root.dataset.heroIndex = String(next);
  loadHeroSlideImage(slides[next]);
  scheduleHeroPrefetch(root);
  if (mode === 'home' && root.dataset.heroKey === 'home') homeHeroIndex = next;
  if (mode === 'category' && categoryState && root.dataset.heroKey === `category:${categoryState.id}`) {
    categoryState.heroIndex = next;
  }
  if (options.timer !== false) scheduleHeroTimer();
}

function stepHero(root, delta) {
  if (!root) return;
  const count = root.querySelectorAll('[data-hero-slide]').length;
  if (count < 2) return;
  const current = Number(root.dataset.heroIndex || '0') || 0;
  setHeroIndex(root, current + delta);
}

function buildHeroActions(card, baseKey) {
  const actions = el('div', { class: 'hero-actions' });
  const title = cardTitleOf(card);

  if (card.type === 'program' || card.type === 'episode') {
    const resumeAt = savedResumeSeconds(card.id);
    actions.append(
      el('button', {
        type: 'button',
        class: 'btn btn-primary',
        dataset: { focusKey: `${baseKey}:play`, playerProgramId: str(card.id), playerTitle: title },
        attrs: { 'aria-label': `${resumeAt ? 'Fortsett' : 'Spill av'}: ${title}` },
        on: { click: () => { const opts = playbackOptionsForCard(card); if (opts) openPlayer(opts); } },
      }, svgIcon('play'), el('span', { text: resumeAt ? 'Fortsett' : 'Spill av' })),
      el('button', {
        type: 'button',
        class: 'btn btn-ghost cast-now-btn',
        dataset: { focusKey: `${baseKey}:cast-now` },
        attrs: { 'aria-label': `Cast nå: ${title}` },
        on: {
          click: (event) => {
            const opts = playbackOptionsForCard(card);
            castItemNow(opts ? castItemFromPlaybackOptions(opts) : null, event.currentTarget);
          },
        },
      }, svgIcon('cast'), el('span', { text: 'Cast nå' })),
      el('button', {
        type: 'button',
        class: 'btn btn-ghost',
        dataset: { focusKey: `${baseKey}:info` },
        attrs: { 'aria-label': `Mer info om ${title}` },
        on: { click: (event) => openCard(card, event.currentTarget) },
      }, svgIcon('info'), el('span', { text: 'Mer info' })),
      el('button', {
        type: 'button',
        class: 'btn btn-ghost hero-queue-btn',
        dataset: { focusKey: `${baseKey}:queue` },
        attrs: { 'aria-label': `Legg i kø: ${title}` },
        on: { click: (event) => enqueueHeroCard(card, event.currentTarget) },
      }, svgIcon('download'), el('span', { text: 'Legg i kø' })),
      el('button', {
        type: 'button',
        class: 'btn btn-ghost cast-queue-add',
        dataset: { focusKey: `${baseKey}:cast-queue` },
        attrs: { 'aria-label': `Legg i cast-kø: ${title}` },
        on: {
          click: () => {
            const opts = playbackOptionsForCard(card);
            if (opts) addToCastQueue(castItemFromPlaybackOptions(opts));
          },
        },
      }, svgIcon('listPlus'), el('span', { text: 'Legg i cast-kø' }))
    );
    return actions;
  }

  const trailerOptions = playbackOptionsForCard(card);
  if (trailerOptions) {
    actions.append(
      el('button', {
        type: 'button',
        class: 'btn btn-primary',
        dataset: { focusKey: `${baseKey}:trailer` },
        attrs: { 'aria-label': `Se trailer: ${title}` },
        on: { click: () => openPlayer(trailerOptions) },
      }, svgIcon('play'), el('span', { text: 'Se trailer' })),
      el('button', {
        type: 'button',
        class: 'btn btn-ghost',
        dataset: { focusKey: `${baseKey}:info` },
        attrs: { 'aria-label': `Mer info om ${title}` },
        on: { click: (event) => openCard(card, event.currentTarget) },
      }, svgIcon('info'), el('span', { text: 'Mer info' }))
    );
    return actions;
  }

  actions.append(
    el('button', {
      type: 'button',
      class: 'btn btn-primary',
      dataset: { focusKey: `${baseKey}:info` },
      attrs: { 'aria-label': `Mer info om ${title}` },
      on: { click: (event) => openCard(card, event.currentTarget) },
    }, svgIcon('info'), el('span', { text: 'Mer info' }))
  );
  return actions;
}

// Hero-bildene lastes late: aktivt lysbilde med én gang, neste etter idle.
function loadHeroSlideImage(slide) {
  if (!slide) return;
  const thumb = slide.querySelector('.hero-image');
  const url = slide.dataset.heroSrc || '';
  if (!thumb || !url || thumb.querySelector('img')) return;
  addThumbImage(thumb, url, true);
}

function prefetchHeroSlide(slide) {
  if (!slide) return;
  const url = slide.dataset.heroSrc || '';
  if (!url || slide.dataset.heroPrefetched === 'true') return;
  slide.dataset.heroPrefetched = 'true';
  const image = new Image();
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  image.src = url;
}

function scheduleHeroPrefetch(root) {
  if (!root) return;
  const run = () => {
    if (!root.isConnected) return;
    const slides = Array.from(root.querySelectorAll('[data-hero-slide]'));
    if (slides.length < 2) return;
    const current = Number(root.dataset.heroIndex || '0') || 0;
    prefetchHeroSlide(slides[(current + 1) % slides.length]);
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 1500 });
  } else {
    window.setTimeout(run, 450);
  }
}

function buildHero(cards, options = {}) {
  const valid = (Array.isArray(cards) ? cards : []).filter(isValidCard);
  if (!valid.length) return null;

  const heroKey = str(options.heroKey) || 'home';
  const initialRaw = toFiniteNumber(options.initialIndex);
  const initial = clamp(initialRaw === null ? 0 : Math.trunc(initialRaw), 0, valid.length - 1);
  const slidesWrap = el('div', { class: 'hero-slides' });
  const dotsWrap = el('div', { class: 'hero-dots', attrs: { role: 'group', 'aria-label': 'Velg lysbilde' } });

  valid.forEach((card, index) => {
    const title = cardTitleOf(card);
    const subtitle = str(card.subtitle).trim();
    const description = str(card.description).trim();
    const active = index === initial;
    const heroImageUrl = cardHeroImage(card);
    const slide = el('article', {
      class: 'hero-slide' + (active ? ' is-active' : ''),
      dataset: { heroSlide: String(index), heroSrc: heroImageUrl || '' },
      attrs: { 'aria-hidden': active ? 'false' : 'true' },
    },
      createThumb(heroImageUrl, { className: 'hero-image', large: active, defer: !active }),
      el('div', { class: 'hero-scrim', attrs: { 'aria-hidden': 'true' } }),
      el('div', { class: 'hero-content' },
        el('div', { class: 'hero-copy' },
          el('div', { class: 'hero-kicker' }, typeBadgeEl(card.type, cardTypeLabel(card))),
          el('h2', { class: 'hero-title', text: title }),
          subtitle ? el('p', { class: 'hero-sub', text: subtitle }) : null,
          description ? el('p', { class: 'hero-desc', text: description }) : null,
          buildHeroActions(card, `hero:${heroKey}:${index}:${cardKeyOf(card)}`)
        )
      )
    );
    if (!active) slide.inert = true;
    slidesWrap.append(slide);

    const dot = el('button', {
      type: 'button',
      class: 'hero-dot',
      dataset: { heroDot: String(index) },
      attrs: {
        'aria-label': `Vis lysbilde ${index + 1} av ${valid.length}: ${title}`,
        title: title,
      },
    });
    if (active) dot.setAttribute('aria-current', 'true');
    dotsWrap.append(dot);
  });

  const prevButton = el('button', {
    type: 'button',
    class: 'icon-btn hero-arrow',
    dataset: { heroPrev: '' },
    attrs: { 'aria-label': 'Forrige lysbilde', title: 'Forrige' },
  }, svgIcon('arrowLeft'));
  const nextButton = el('button', {
    type: 'button',
    class: 'icon-btn hero-arrow',
    dataset: { heroNext: '' },
    attrs: { 'aria-label': 'Neste lysbilde', title: 'Neste' },
  }, svgIcon('arrowRight'));

  const controls = el('div', { class: 'hero-controls' },
    dotsWrap,
    el('div', { class: 'hero-arrows' }, prevButton, nextButton)
  );

  const root = el('section', {
    class: 'hero-billboard',
    dataset: { heroRoot: '', heroKey, heroIndex: String(initial) },
    attrs: { 'aria-label': str(options.ariaLabel) || 'Utvalgte titler', 'aria-roledescription': 'karusell' },
  }, slidesWrap, controls);

  dotsWrap.addEventListener('click', (event) => {
    const dot = event.target instanceof Element ? event.target.closest('[data-hero-dot]') : null;
    if (!dot) return;
    setHeroIndex(root, Number(dot.dataset.heroDot) || 0);
  });
  prevButton.addEventListener('click', () => stepHero(root, -1));
  nextButton.addEventListener('click', () => stepHero(root, 1));

  root.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'touch') return;
    heroHoverPaused = true;
    updateHeroPause();
  });
  root.addEventListener('pointerleave', () => {
    if (!heroHoverPaused) return;
    heroHoverPaused = false;
    updateHeroPause();
  });
  root.addEventListener('focusin', () => {
    heroFocusPaused = true;
    updateHeroPause();
  });
  root.addEventListener('focusout', (event) => {
    if (root.contains(event.relatedTarget)) return;
    heroFocusPaused = false;
    updateHeroPause();
  });

  scheduleHeroPrefetch(root);
  return root;
}

// ------------------------------------------------------------------------
// Hyller, kort og kategorier
// ------------------------------------------------------------------------

function updateRailButtons(rail) {
  if (!rail) return;
  const section = rail.closest('.shelf');
  if (!section) return;
  const arrows = section.querySelectorAll('.rail-arrow');
  if (arrows.length < 2) return;
  const max = Math.max(0, rail.scrollWidth - rail.clientWidth);
  const scrollable = max > 4;
  const atStart = rail.scrollLeft <= 2;
  const atEnd = rail.scrollLeft >= max - 2;
  section.classList.toggle('is-scrollable', scrollable);
  rail.toggleAttribute('data-fade-left', scrollable && !atStart);
  rail.toggleAttribute('data-fade-right', scrollable && !atEnd);
  arrows[0].disabled = !scrollable || atStart;
  arrows[1].disabled = !scrollable || atEnd;
}

function refreshShelfArrows() {
  viewEl.querySelectorAll('.rail').forEach((rail) => updateRailButtons(rail));
}

// Rulleknappene oppdateres maks én gang per bildeframe under horisontal rulling.
function throttleRailScroll(rail) {
  let raf = null;
  rail.addEventListener('scroll', () => {
    if (raf) return;
    raf = window.requestAnimationFrame(() => {
      raf = null;
      updateRailButtons(rail);
    });
  }, { passive: true });
}

function buildShelfCard(card, options = {}) {
  const rank = options.rank == null ? null : options.rank;
  const focusKey = str(options.focusKey) || `card:${cardKeyOf(card)}`;
  const title = cardTitleOf(card);
  const subtitle = str(card.subtitle).trim();
  const typeLabel = cardTypeLabel(card);

  const hit = el('button', {
    type: 'button',
    class: 'shelf-hit',
    dataset: { focusKey },
    attrs: { 'aria-label': `${typeLabel}: ${title}. Mer info` },
    on: { click: (event) => openCard(card, event.currentTarget) },
  },
    createThumb(cardWideImage(card), { className: 'card-thumb' }),
    el('span', { class: 'shelf-scrim', attrs: { 'aria-hidden': 'true' } }),
    typeBadgeEl(card.type, typeLabel),
    el('span', { class: 'shelf-overlay' },
      el('span', { class: 'shelf-title-text', text: title }),
      subtitle ? el('span', { class: 'shelf-sub', text: subtitle }) : null
    )
  );

  const art = el('div', { class: 'shelf-art' }, hit);
  const playOptions = playbackOptionsForCard(card);
  if (playOptions) {
    const isTrailer = card.type === 'serie';
    art.append(el('button', {
      type: 'button',
      class: 'shelf-play',
      attrs: {
        'aria-label': isTrailer ? `Spill av trailer: ${title}` : `Spill av: ${title}`,
        title: isTrailer ? 'Spill av trailer' : 'Spill av',
      },
      on: { click: () => openPlayer(playOptions) },
    }, svgIcon('play')));
    if (card.type === 'program' || card.type === 'episode') {
      art.append(el('button', {
        type: 'button',
        class: 'shelf-cast-queue cast-queue-add',
        attrs: {
          'aria-label': `Legg i cast-kø: ${title}`,
          title: 'Legg i cast-kø',
        },
        on: { click: () => addToCastQueue(castItemFromPlaybackOptions(playOptions)) },
      }, svgIcon('listPlus')));
    }
  }

  const children = [];
  if (rank != null) children.push(el('span', { class: 'rank', attrs: { 'aria-hidden': 'true' }, text: String(rank) }));
  children.push(art);
  return el('article', { class: 'shelf-card' + (rank != null ? ' is-ranked' : '') }, children);
}

function buildShelfSection(options) {
  const title = str(options.title).trim() || 'Anbefalt';
  const cards = (Array.isArray(options.items) ? options.items : []).filter(isValidCard);
  if (!cards.length) return null;

  const headingId = `shelfTitle-${++shelfUid}`;
  const isTop = options.layout === 'top';
  const shelfKey = str(options.shelfKey) || headingId;
  const rail = el('ul', {
    class: 'rail' + (isTop ? ' rail--top' : ''),
    attrs: { tabindex: '0', 'aria-label': `${title} – bla vannrett` },
  });

  cards.forEach((card, index) => {
    rail.append(el('li', { class: 'rail-item' },
      buildShelfCard(card, {
        rank: isTop ? index + 1 : null,
        focusKey: `card:${shelfKey}:${index}`,
      })
    ));
  });

  const prevButton = el('button', {
    type: 'button',
    class: 'icon-btn rail-arrow',
    attrs: { 'aria-label': `Rull ${title} mot venstre`, title: 'Forrige' },
  }, svgIcon('arrowLeft'));
  const nextButton = el('button', {
    type: 'button',
    class: 'icon-btn rail-arrow',
    attrs: { 'aria-label': `Rull ${title} mot høyre`, title: 'Neste' },
  }, svgIcon('arrowRight'));
  prevButton.disabled = true;
  nextButton.disabled = true;

  const scrollRail = (direction) => {
    const amount = Math.max(240, Math.round(rail.clientWidth * 0.8));
    try {
      rail.scrollBy({ left: direction * amount, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    } catch {
      rail.scrollLeft += direction * amount;
    }
  };
  prevButton.addEventListener('click', () => scrollRail(-1));
  nextButton.addEventListener('click', () => scrollRail(1));
  throttleRailScroll(rail);

  const head = el('div', { class: 'shelf-head' },
    el('h2', { class: 'shelf-title', id: headingId, text: title }),
    el('div', { class: 'shelf-arrows' }, prevButton, nextButton)
  );

  return el('section', {
    class: 'shelf' + (options.variant ? ` shelf--${options.variant}` : ''),
    dataset: { shelfKey },
    attrs: { 'aria-labelledby': headingId },
  }, head, el('div', { class: 'rail-shell' }, rail));
}

function continueWatchingEntries() {
  const seen = new Set();
  const entries = [];
  Object.values(watchProgress)
    .filter((entry) => isPlainObject(entry)
      && !entry.completed
      && entry.programId
      && entry.title
      && entry.position >= WATCH_MIN_SECONDS
      && entry.duration > WATCH_MIN_SECONDS
      && entry.duration - entry.position >= WATCH_COMPLETE_MARGIN_SECONDS)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .forEach((entry) => {
      const key = entry.seriesId ? `series:${entry.seriesId}` : `program:${entry.programId}`;
      if (seen.has(key)) return;
      seen.add(key);
      entries.push(entry);
    });
  return entries.slice(0, CONTINUE_WATCHING_LIMIT);
}

function resumeWatchEntry(entry) {
  if (!isPlainObject(entry) || !str(entry.programId).trim()) return;
  openPlayer({
    programId: entry.programId,
    title: entry.title,
    kicker: entry.kicker,
    fallbackUrl: entry.fallbackUrl,
    poster: entry.poster,
    queueItem: entry.queueItem,
    detail: entry.detail,
    seriesId: entry.seriesId,
    seriesTitle: entry.seriesTitle,
    episodeTitle: entry.episodeTitle,
    episodeId: entry.programId,
    startAt: entry.position,
  });
}

function buildContinueWatchingSection() {
  const entries = continueWatchingEntries();
  if (!entries.length) return null;
  const headingId = `shelfTitle-${++shelfUid}`;
  const rail = el('ul', {
    class: 'rail',
    attrs: { tabindex: '0', 'aria-label': 'Fortsett å se – bla vannrett' },
  });

  entries.forEach((entry) => {
    const title = str(entry.title).trim() || 'Fortsett';
    const sub = str(entry.kicker).trim() || 'Avspilling';
    const remaining = formatDuration(Math.max(0, entry.duration - entry.position)) || '';
    const aria = `Fortsett å se: ${title}. ${sub}.${remaining ? ` ${remaining} igjen.` : ''}`;
    const percent = progressPercent(entry);
    const hit = el('button', {
      type: 'button',
      class: 'shelf-hit',
      dataset: { continueId: entry.programId, focusKey: `continue:${entry.programId}` },
      attrs: { 'aria-label': aria, title: `Fortsett fra ${formatDuration(entry.position) || 'lagret posisjon'}` },
      on: { click: () => resumeWatchEntry(entry) },
    },
      createThumb(entry.poster, { className: 'card-thumb' }),
      el('span', { class: 'shelf-scrim', attrs: { 'aria-hidden': 'true' } }),
      el('span', { class: 'type-badge continue-badge', text: 'Fortsett' }),
      el('span', { class: 'shelf-overlay' },
        el('span', { class: 'shelf-title-text', text: title }),
        el('span', { class: 'shelf-sub', text: sub })
      ),
      el('span', { class: 'continue-progress', attrs: { 'aria-hidden': 'true' } },
        el('span', { class: 'continue-progress-fill', attrs: { style: `width:${percent.toFixed(1)}%` } })
      )
    );
    const art = el('div', { class: 'shelf-art' }, hit,
      el('button', {
        type: 'button',
        class: 'shelf-play',
        attrs: { 'aria-label': `Fortsett å se: ${title}`, title: 'Fortsett' },
        on: { click: () => resumeWatchEntry(entry) },
      }, svgIcon('play'))
    );
    rail.append(el('li', { class: 'rail-item' }, el('article', { class: 'shelf-card continue-card' }, art)));
  });

  const prevButton = el('button', {
    type: 'button',
    class: 'icon-btn rail-arrow',
    attrs: { 'aria-label': 'Rull Fortsett å se mot venstre', title: 'Forrige' },
  }, svgIcon('arrowLeft'));
  const nextButton = el('button', {
    type: 'button',
    class: 'icon-btn rail-arrow',
    attrs: { 'aria-label': 'Rull Fortsett å se mot høyre', title: 'Neste' },
  }, svgIcon('arrowRight'));
  prevButton.disabled = true;
  nextButton.disabled = true;

  const scrollRail = (direction) => {
    const amount = Math.max(240, Math.round(rail.clientWidth * 0.8));
    try {
      rail.scrollBy({ left: direction * amount, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    } catch {
      rail.scrollLeft += direction * amount;
    }
  };
  prevButton.addEventListener('click', () => scrollRail(-1));
  nextButton.addEventListener('click', () => scrollRail(1));
  throttleRailScroll(rail);

  const section = el('section', {
    class: 'shelf continue-shelf',
    id: 'continueWatching',
    attrs: { 'aria-labelledby': headingId },
  },
    el('div', { class: 'shelf-head' },
      el('h2', { class: 'shelf-title', id: headingId, text: 'Fortsett å se' }),
      el('div', { class: 'shelf-arrows' }, prevButton, nextButton)
    ),
    el('div', { class: 'rail-shell' }, rail)
  );
  return section;
}

function refreshContinueWatchingShelf() {
  if (mode !== 'home' || state.home.status !== 'ready') return;
  const home = viewEl.querySelector('.home-view');
  if (!home) return;
  const existing = home.querySelector('#continueWatching');
  const fresh = buildContinueWatchingSection();
  if (existing && fresh) {
    existing.replaceWith(fresh);
  } else if (existing) {
    existing.remove();
  } else if (fresh) {
    const anchor = home.querySelector('.hero-billboard');
    if (anchor) anchor.insertAdjacentElement('afterend', fresh);
    else {
      const heading = home.querySelector('h1.sr-only');
      if (heading) heading.insertAdjacentElement('afterend', fresh);
      else home.prepend(fresh);
    }
  }
  window.requestAnimationFrame(() => refreshShelfArrows());
}

function buildCategoryTile(category, index) {
  const id = str(category.id).trim();
  const title = str(category.title).trim() || 'Kategori';
  const image = safeHttpUrl(category.image);
  const art = image
    ? createThumb(image, { className: 'category-thumb' })
    : el('span', {
        class: `category-fallback tone-${index % 6}`,
        dataset: { initial: (title.charAt(0) || '#').toUpperCase() },
        attrs: { 'aria-hidden': 'true' },
      });

  return el('button', {
    type: 'button',
    class: 'category-tile',
    dataset: { focusKey: `category:${id}` },
    attrs: { 'aria-label': `Utforsk kategorien ${title}` },
    on: { click: (event) => openCategory(category, event.currentTarget) },
  },
    art,
    el('span', { class: 'category-scrim', attrs: { 'aria-hidden': 'true' } }),
    el('span', { class: 'category-name', text: title })
  );
}

function buildCategoriesSection(categories) {
  const valid = (Array.isArray(categories) ? categories : [])
    .filter((category) => isPlainObject(category) && str(category.id).trim().length > 0);
  if (!valid.length) return null;

  const rail = el('ul', {
    class: 'rail rail--categories',
    attrs: { tabindex: '0', 'aria-label': 'Utforsk kategorier – bla vannrett' },
  });
  valid.forEach((category, index) => {
    rail.append(el('li', { class: 'rail-item' }, buildCategoryTile(category, index)));
  });

  const prevButton = el('button', {
    type: 'button',
    class: 'icon-btn rail-arrow',
    attrs: { 'aria-label': 'Rull kategorier mot venstre', title: 'Forrige' },
  }, svgIcon('arrowLeft'));
  const nextButton = el('button', {
    type: 'button',
    class: 'icon-btn rail-arrow',
    attrs: { 'aria-label': 'Rull kategorier mot høyre', title: 'Neste' },
  }, svgIcon('arrowRight'));
  prevButton.disabled = true;
  nextButton.disabled = true;
  const scrollRail = (direction) => {
    const amount = Math.max(240, Math.round(rail.clientWidth * 0.8));
    try {
      rail.scrollBy({ left: direction * amount, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    } catch {
      rail.scrollLeft += direction * amount;
    }
  };
  prevButton.addEventListener('click', () => scrollRail(-1));
  nextButton.addEventListener('click', () => scrollRail(1));
  throttleRailScroll(rail);

  return el('section', {
    class: 'shelf categories-section',
    id: 'categories',
    attrs: { 'aria-labelledby': 'categoriesTitle' },
  },
    el('div', { class: 'shelf-head' },
      el('h2', { class: 'shelf-title', id: 'categoriesTitle', text: 'Utforsk kategorier' }),
      el('div', { class: 'shelf-arrows' }, prevButton, nextButton)
    ),
    el('div', { class: 'rail-shell' }, rail)
  );
}

// ------------------------------------------------------------------------
// Direkte (live-kanaler)
// ------------------------------------------------------------------------

function isValidLiveCard(card) {
  return isPlainObject(card) && str(card.id).trim().length > 0 && str(card.title).trim().length > 0;
}

function normalizeLiveNow(raw) {
  if (!isPlainObject(raw)) return null;
  const title = str(raw.title).trim();
  if (!title) return null;
  return {
    title,
    description: str(raw.description).trim(),
    category: str(raw.category).trim(),
    duration: str(raw.duration).trim(),
  };
}

function normalizeLiveData(data) {
  const rawChannels = Array.isArray(data && data.channels) ? data.channels : [];
  const channels = rawChannels.filter(isValidLiveCard).map((raw) => {
    const id = str(raw.id).trim();
    return {
      id,
      key: str(raw.key).trim() || `live:${id}`,
      title: str(raw.title).trim(),
      url: safeHttpUrl(raw.url) || `https://tv.nrk.no/direkte/${encodeURIComponent(id)}`,
      image: safeHttpUrl(raw.image) || safeHttpUrl(raw.channelImage) || safeHttpUrl(raw.imageLarge),
      imageLarge: safeHttpUrl(raw.imageLarge),
      backdrop: safeHttpUrl(raw.backdrop),
      channelImage: safeHttpUrl(raw.channelImage),
      description: str(raw.description).trim(),
      now: normalizeLiveNow(raw.now),
      next: isPlainObject(raw.next) && str(raw.next.title).trim()
        ? { title: str(raw.next.title).trim() }
        : null,
    };
  });
  return { channels };
}

function livePosterOf(channel) {
  return safeHttpUrl(channel && channel.backdrop)
    || safeHttpUrl(channel && channel.imageLarge)
    || safeHttpUrl(channel && channel.image)
    || safeHttpUrl(channel && channel.channelImage);
}

function buildLiveCard(channel) {
  const title = channel.title;
  const now = channel.now;
  const nowLine = now ? `Sender nå: ${now.title}` : 'Direkte';
  const metaParts = [];
  if (now && now.category) metaParts.push(now.category);
  if (now && now.duration) metaParts.push(now.duration);
  const ariaLabel = now
    ? `Se direktesending: ${title}. Sender nå: ${now.title}.`
    : `Se direktesending: ${title}. Direkte.`;

  const hit = el('button', {
    type: 'button',
    class: 'shelf-hit live-hit',
    dataset: { liveId: channel.id, focusKey: `live:${channel.id}` },
    attrs: { 'aria-label': ariaLabel },
    on: { click: () => openLiveChannel(channel) },
  },
    createThumb(channel.image || channel.channelImage, { className: 'card-thumb' }),
    el('span', { class: 'shelf-scrim', attrs: { 'aria-hidden': 'true' } }),
    el('span', { class: 'live-badge' },
      el('span', { class: 'live-dot', attrs: { 'aria-hidden': 'true' } }),
      el('span', { text: 'DIREKTE' })
    ),
    el('span', { class: 'shelf-overlay live-overlay' },
      el('span', { class: 'shelf-title-text live-channel-title', text: title }),
      el('span', { class: 'shelf-sub live-now' + (now ? '' : ' is-muted'), text: nowLine }),
      metaParts.length ? el('span', { class: 'live-meta', text: metaParts.join(' · ') }) : null
    )
  );

  return el('article', { class: 'shelf-card live-card' },
    el('div', { class: 'shelf-art live-art' }, hit)
  );
}

function buildLiveShelfFrame(inner, arrows) {
  return el('section', {
    class: 'shelf live-shelf',
    id: 'live',
    dataset: { liveShelf: '' },
    attrs: { 'aria-labelledby': 'liveTitle' },
  },
    el('div', { class: 'shelf-head' },
      el('h2', { class: 'shelf-title live-title', id: 'liveTitle', attrs: { tabindex: '-1' } },
        el('span', { class: 'live-dot', attrs: { 'aria-hidden': 'true' } }),
        el('span', { text: 'Direkte' })
      ),
      arrows || null
    ),
    inner
  );
}

function buildLiveShelf(channels) {
  const valid = (Array.isArray(channels) ? channels : []).filter(isValidLiveCard);
  if (!valid.length) {
    return buildLiveShelfFrame(
      el('div', { class: 'inline-empty', attrs: { role: 'status' } },
        el('p', { text: 'Ingen direktesendinger akkurat nå.' })
      )
    );
  }

  const rail = el('ul', {
    class: 'rail rail--live',
    attrs: { tabindex: '0', 'aria-label': 'Direkte – bla vannrett' },
  });
  valid.forEach((channel) => {
    rail.append(el('li', { class: 'rail-item' }, buildLiveCard(channel)));
  });

  const prevButton = el('button', {
    type: 'button',
    class: 'icon-btn rail-arrow',
    attrs: { 'aria-label': 'Rull Direkte mot venstre', title: 'Forrige' },
  }, svgIcon('arrowLeft'));
  const nextButton = el('button', {
    type: 'button',
    class: 'icon-btn rail-arrow',
    attrs: { 'aria-label': 'Rull Direkte mot høyre', title: 'Neste' },
  }, svgIcon('arrowRight'));
  prevButton.disabled = true;
  nextButton.disabled = true;
  const scrollRail = (direction) => {
    const amount = Math.max(240, Math.round(rail.clientWidth * 0.8));
    try {
      rail.scrollBy({ left: direction * amount, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    } catch {
      rail.scrollLeft += direction * amount;
    }
  };
  prevButton.addEventListener('click', () => scrollRail(-1));
  nextButton.addEventListener('click', () => scrollRail(1));
  throttleRailScroll(rail);

  return buildLiveShelfFrame(
    el('div', { class: 'rail-shell' }, rail),
    el('div', { class: 'shelf-arrows' }, prevButton, nextButton)
  );
}

function buildLiveSkeleton() {
  return buildLiveShelfFrame(
    el('div', { class: 'rail-shell' },
      el('div', { class: 'skeleton-rail', attrs: { 'aria-hidden': 'true' } },
        Array.from({ length: 3 }, () => el('div', { class: 'sk sk-shelf-card' }))
      ),
      el('span', { class: 'sr-only', text: 'Laster direktesendinger …' })
    )
  );
}

function renderLiveShelf() {
  const live = state.live;
  if (live.status === 'ready' && live.data) return buildLiveShelf(live.data.channels);
  if (live.status === 'error') {
    return buildLiveShelfFrame(
      el('div', { class: 'inline-empty live-error', attrs: { role: 'status' } },
        el('p', { text: live.error || 'Kunne ikke hente direktesendinger akkurat nå.' }),
        el('button', {
          type: 'button',
          class: 'btn btn-ghost btn-sm',
          dataset: { focusKey: 'live-retry' },
          on: { click: retryLive },
        }, svgIcon('refresh'), el('span', { text: 'Prøv igjen' }))
      )
    );
  }
  return buildLiveSkeleton();
}

function reconcileLiveOnHome(preferLiveFocus = false) {
  if (mode !== 'home') return;
  const active = document.activeElement;
  const hadLiveFocus = preferLiveFocus || !!(active && active.id === 'liveTitle');
  renderView();
  applyPendingHomeScroll();
  if (hadLiveFocus && !pendingHomeScroll) {
    const heading = document.getElementById('liveTitle');
    if (heading) focusElement(heading);
  }
}

function loadLive(force = false) {
  if (state.live.status === 'loading') return;
  if (!force && state.live.status === 'ready') return;
  const active = document.activeElement;
  const keepLiveFocus = !!(mode === 'home' && active && (
    active.id === 'liveTitle' || (typeof active.closest === 'function' && active.closest('#live'))
  ));
  state.live = { status: 'loading', data: null, error: null };
  if (mode === 'home' && state.home.status === 'ready') renderView();
  api('/api/live').then((data) => {
    state.live = { status: 'ready', data: normalizeLiveData(isPlainObject(data) ? data : {}), error: null };
    reconcileLiveOnHome(keepLiveFocus);
  }).catch((error) => {
    state.live = { status: 'error', data: null, error: (error && error.message) || 'Kunne ikke hente direktesendinger.' };
    reconcileLiveOnHome(keepLiveFocus);
  });
}

function retryLive() {
  if (state.live.status === 'loading') return;
  loadLive(true);
}

function scrollToLiveShelf() {
  if (mode !== 'home') return false;
  const target = document.getElementById('live');
  if (!target) return false;
  target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  const heading = document.getElementById('liveTitle');
  if (heading) focusElement(heading);
  return true;
}

function minimizeInlinePlayerForNavigation() {
  if (playerOpen && playerInline) {
    minimizePlayer({ restoreFocus: false, restoreScroll: false });
  }
}

function goToLive() {
  minimizeInlinePlayerForNavigation();
  if (mode === 'home' && state.home.status === 'ready') {
    if (state.live.status === 'idle') loadLive();
    if (scrollToLiveShelf()) return;
    pendingHomeScroll = 'live';
    if (state.live.status === 'loading') return;
    loadLive(true);
    return;
  }
  goHome({ toLive: true });
}

function openLiveChannel(channel) {
  if (!isPlainObject(channel) || !str(channel.id).trim()) return;
  const id = str(channel.id).trim();
  const url = safeHttpUrl(channel.url) || `https://tv.nrk.no/direkte/${encodeURIComponent(id)}`;
  openPlayer({
    liveChannelId: id,
    title: str(channel.title).trim() || id,
    kicker: 'Direkte',
    liveNow: channel.now,
    poster: livePosterOf(channel),
    fallbackUrl: url,
    queueItem: null,
  });
}

// ------------------------------------------------------------------------
// Hjem og kategorier
// ------------------------------------------------------------------------

function normalizeSections(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter(isPlainObject)
    .map((section, index) => ({
      id: str(section.id).trim() || `sec-${index + 1}`,
      title: str(section.title).trim() || 'Anbefalt',
      layout: section.layout === 'top' ? 'top' : 'shelf',
      items: (Array.isArray(section.items) ? section.items : []).filter(isValidCard),
    }))
    .filter((section) => section.items.length > 0);
}

function normalizeHomeData(data) {
  return {
    hero: (Array.isArray(data.hero) ? data.hero : []).filter(isValidCard),
    sections: normalizeSections(data.sections),
    categories: (Array.isArray(data.categories) ? data.categories : [])
      .filter((category) => isPlainObject(category) && str(category.id).trim().length > 0),
  };
}

function skeletonShelfRow() {
  return el('div', { class: 'shelf-skeleton', attrs: { 'aria-hidden': 'true' } },
    el('div', { class: 'sk sk-line sk-w-20 sk-shelf-title' }),
    el('div', { class: 'skeleton-rail' },
      Array.from({ length: 6 }, () => el('div', { class: 'sk sk-shelf-card' }))
    )
  );
}

function skeletonCategoryRow() {
  return el('div', { class: 'shelf-skeleton', attrs: { 'aria-hidden': 'true' } },
    el('div', { class: 'sk sk-line sk-w-20 sk-shelf-title' }),
    el('div', { class: 'skeleton-rail' },
      Array.from({ length: 8 }, () => el('div', { class: 'sk sk-category-card' }))
    )
  );
}

function renderHomeSkeleton() {
  return el('div', { class: 'home-view' },
    el('span', { class: 'sr-only', text: 'Laster forsiden …' }),
    el('div', { class: 'sk hero-skeleton', attrs: { 'aria-hidden': 'true' } }),
    skeletonShelfRow(),
    skeletonShelfRow(),
    skeletonCategoryRow()
  );
}

function renderHomeView() {
  if (state.home.status === 'loading' || state.home.status === 'idle') return renderHomeSkeleton();
  if (state.home.status === 'error') {
    return el('div', { class: 'home-view' },
      el('h1', { class: 'sr-only', text: 'NRK TV - GUI – forsiden' }),
      el('section', { class: 'state-panel state-panel--error', attrs: { role: 'alert' } },
        el('div', { class: 'state-icon', attrs: { 'aria-hidden': 'true' } }, svgIcon('alert')),
        el('h2', { text: 'Kunne ikke hente forsiden' }),
        el('p', { text: state.home.error || 'Noe gikk galt under lasting av innhold.' }),
        el('div', { class: 'state-actions' },
          el('button', {
            type: 'button',
            class: 'btn btn-primary',
            on: { click: () => loadHome() },
          }, svgIcon('refresh'), el('span', { text: 'Prøv igjen' }))
        )
      )
    );
  }

  const data = state.home.data;
  if (!data) return renderHomeSkeleton();
  const parts = [];
  if (data.hero.length) {
    parts.push(buildHero(data.hero, { heroKey: 'home', initialIndex: homeHeroIndex, ariaLabel: 'Utvalgte titler' }));
  }
  const continueSection = buildContinueWatchingSection();
  if (continueSection) parts.push(continueSection);
  parts.push(renderLiveShelf());

  const firstSections = data.sections.slice(0, 2);
  const restSections = data.sections.slice(2);
  firstSections.forEach((section) => {
    parts.push(buildShelfSection({
      title: section.title,
      items: section.items,
      layout: section.layout,
      shelfKey: `home:${section.id}`,
    }));
  });
  parts.push(buildCategoriesSection(data.categories));
  restSections.forEach((section) => {
    parts.push(buildShelfSection({
      title: section.title,
      items: section.items,
      layout: section.layout,
      shelfKey: `home:${section.id}`,
    }));
  });

  const hasMainContent = parts.some((part) => part && part.id !== 'live');
  const hasLiveChannels = state.live.status === 'ready' && state.live.data && state.live.data.channels.length > 0;
  if (!hasMainContent && !hasLiveChannels) {
    return el('div', { class: 'home-view' },
      el('h1', { class: 'sr-only', text: 'NRK TV - GUI – forsiden' }),
      el('section', { class: 'state-panel', attrs: { role: 'status' } },
        el('div', { class: 'state-icon', attrs: { 'aria-hidden': 'true' } }, svgIcon('film')),
        el('h2', { text: 'Ingen innhold tilgjengelig akkurat nå' }),
        el('p', { text: 'Prøv igjen om litt, eller bruk søket for å finne noe du vil se eller laste ned.' })
      )
    );
  }

  return el('div', { class: 'home-view' },
    el('h1', { class: 'sr-only', text: 'NRK TV - GUI – forsiden' }),
    parts
  );
}

function loadHome() {
  if (state.home.status === 'loading') return;
  state.home = { status: 'loading', data: null, error: null };
  if (mode === 'home') renderView();
  loadLive();

  api('/api/home').then((data) => {
    const normalized = normalizeHomeData(isPlainObject(data) ? data : {});
    state.home = { status: 'ready', data: normalized, error: null };
    homeHeroIndex = clamp(homeHeroIndex, 0, Math.max(0, normalized.hero.length - 1));
    if (mode === 'home') {
      renderView();
      applyPendingHomeScroll();
      refreshCurrentHistoryState();
    }
  }).catch((error) => {
    state.home = { status: 'error', data: null, error: (error && error.message) || 'Kunne ikke hente forsiden.' };
    if (mode === 'home') {
      renderView();
      applyPendingHomeScroll();
    }
  });
}

// Hopp til toppen uten glidning (CSS har scroll-behavior: smooth for ankere).
function jumpToTop() {
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
}

function applyPendingHomeScroll() {
  if (mode !== 'home' || !pendingHomeScroll) return;
  const action = pendingHomeScroll;
  pendingHomeScroll = null;
  window.requestAnimationFrame(() => {
    if (mode !== 'home') return;
    if (action === 'live') {
      if (scrollToLiveShelf()) return;
      if (state.live.status === 'loading' || state.live.status === 'idle' || state.home.status === 'loading') {
        pendingHomeScroll = 'live';
        return;
      }
    }
    if (action === 'categories') {
      const target = document.getElementById('categories');
      if (target) {
        target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
        return;
      }
    }
    jumpToTop();
    refreshCurrentHistoryState();
  });
}

function goHome(options = {}) {
  minimizeInlinePlayerForNavigation();
  const toCategories = options.toCategories === true;
  const toLive = options.toLive === true;
  const focusSearch = options.focusSearch === true;
  const historyMode = options.history;
  const alreadyHome = mode === 'home';
  if (historyMode !== 'replace' && historyMode !== 'none' && !alreadyHome) {
    pushHistoryEntry();
  }
  pendingViewRestore = null;
  stopHeroTimer();
  cancelPendingSearch();
  pendingSearchReveal = null;
  mode = 'home';
  homeHeroIndex = 0;
  categoryState = null;
  detailState = null;
  directState = null;
  searchState = createIdleSearchState();
  searchInput.value = '';
  pendingHomeScroll = toLive ? 'live' : toCategories ? 'categories' : 'top';
  updateSearchAffordances();

  const entry = historyEntries.get(currentEntryId);
  if (entry) entry.snapshot = null;

  if (state.home.status === 'ready') {
    renderView();
    applyPendingHomeScroll();
  } else if (state.home.status === 'loading') {
    renderView();
  } else {
    loadHome();
  }
  refreshCurrentHistoryState();
  if (focusSearch) focusElement(searchInput);
}

function goToCategories() {
  minimizeInlinePlayerForNavigation();
  if (mode === 'home' && state.home.status === 'ready') {
    const target = document.getElementById('categories');
    if (target) {
      target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
      return;
    }
  }
  goHome({ toCategories: true });
}

function openCategory(category, trigger) {
  const id = str(category && category.id).trim();
  if (!id) return;
  pushHistoryEntry({ trigger });
  stopHeroTimer();
  mode = 'category';
  categoryState = {
    id,
    title: str(category.title).trim() || 'Kategori',
    description: '',
    status: 'loading',
    data: null,
    error: null,
    heroIndex: 0,
    abort: null,
  };
  renderView();
  jumpToTop();
  refreshCurrentHistoryState();
  focusElement(viewEl);
  loadCategory(categoryState);
}

function loadCategory(target) {
  if (!target) return;
  if (target.abort) {
    try {
      target.abort.abort();
    } catch {
      // ignorer
    }
  }
  const controller = new AbortController();
  target.abort = controller;
  const request = (target.request || 0) + 1;
  target.request = request;
  api('/api/category/' + encodeURIComponent(target.id), { signal: controller.signal }).then((data) => {
    if (target.request !== request) return;
    target.abort = null;
    const hero = (Array.isArray(data.hero) ? data.hero : []).filter(isValidCard);
    const sections = normalizeSections(data.sections);
    target.data = {
      id: str(data.id).trim() || target.id,
      title: str(data.title).trim() || target.title,
      description: str(data.description).trim(),
      hero,
      sections,
    };
    target.title = target.data.title;
    target.description = target.data.description;
    target.heroIndex = clamp(target.heroIndex || 0, 0, Math.max(0, hero.length - 1));
    target.status = 'ready';
    target.error = null;
    if (mode === 'category' && categoryState === target) {
      const activeBefore = document.activeElement;
      const shouldRefocus = !activeBefore || activeBefore === document.body || activeBefore === viewEl || viewEl.contains(activeBefore);
      renderView();
      if (shouldRefocus) focusElement(document.querySelector('.page-title') || viewEl);
      refreshCurrentHistoryState();
    }
  }).catch((error) => {
    if (target.request !== request) return;
    if (error && error.name === 'AbortError') return;
    target.abort = null;
    target.status = 'error';
    target.error = (error && error.message) || 'Kunne ikke hente kategorien.';
    if (mode === 'category' && categoryState === target) {
      const activeBefore = document.activeElement;
      const shouldRefocus = !activeBefore || activeBefore === document.body || activeBefore === viewEl || viewEl.contains(activeBefore);
      renderView();
      if (shouldRefocus) focusElement(document.querySelector('.page-title') || viewEl);
    }
  });
}

function retryCategory() {
  const target = categoryState;
  if (!target) return;
  target.status = 'loading';
  target.error = null;
  renderView();
  loadCategory(target);
}

function renderCategorySkeleton() {
  const fragment = document.createDocumentFragment();
  fragment.append(backButton());
  fragment.append(
    el('div', { class: 'category-view' },
      el('span', { class: 'sr-only', text: 'Laster kategori …' }),
      el('div', { class: 'sk sk-line sk-w-20 sk-page-title', attrs: { 'aria-hidden': 'true' } }),
      el('div', { class: 'sk hero-skeleton', attrs: { 'aria-hidden': 'true' } }),
      skeletonShelfRow(),
      skeletonShelfRow()
    )
  );
  return fragment;
}

function renderCategoryView() {
  const target = categoryState;
  if (!target) {
    return el('section', { class: 'state-panel', attrs: { role: 'status' } },
      el('div', { class: 'state-icon', attrs: { 'aria-hidden': 'true' } }, svgIcon('film')),
      el('h2', { text: 'Ingen kategori valgt' }),
      el('div', { class: 'state-actions' },
        el('button', { type: 'button', class: 'btn btn-primary', on: { click: () => goHome() } }, el('span', { text: 'Til forsiden' }))
      )
    );
  }
  if (target.status === 'loading') return renderCategorySkeleton();
  if (target.status === 'error') {
    const fragment = document.createDocumentFragment();
    fragment.append(backButton());
    fragment.append(
      el('section', { class: 'state-panel state-panel--error', attrs: { role: 'alert' } },
        el('div', { class: 'state-icon', attrs: { 'aria-hidden': 'true' } }, svgIcon('alert')),
        el('h2', { text: 'Kunne ikke hente kategorien' }),
        el('p', { text: target.error || 'Noe gikk galt.' }),
        el('div', { class: 'state-actions' },
          el('button', {
            type: 'button',
            class: 'btn btn-primary',
            on: { click: retryCategory },
          }, svgIcon('refresh'), el('span', { text: 'Prøv igjen' }))
        )
      )
    );
    return fragment;
  }

  const data = target.data;
  if (!data) return renderCategorySkeleton();

  const fragment = document.createDocumentFragment();
  fragment.append(backButton());
  const view = el('div', { class: 'category-view' });
  view.append(
    el('div', { class: 'page-head' },
      el('h1', { class: 'page-title', attrs: { tabindex: '-1' }, text: data.title }),
      data.description ? el('p', { class: 'page-desc', text: data.description }) : null
    )
  );
  if (data.hero.length) {
    view.append(buildHero(data.hero, {
      heroKey: `category:${target.id}`,
      initialIndex: target.heroIndex || 0,
      ariaLabel: `Utvalgte i ${data.title}`,
    }));
  }
  data.sections.forEach((section) => {
    view.append(buildShelfSection({
      title: section.title,
      items: section.items,
      layout: section.layout,
      shelfKey: `category:${target.id}:${section.id}`,
    }));
  });
  if (!data.hero.length && !data.sections.length) {
    view.append(el('div', { class: 'inline-empty', attrs: { role: 'status' } },
      el('p', { text: 'Ingen innhold i denne kategorien ennå.' })
    ));
  }
  fragment.append(view);
  return fragment;
}

// ------------------------------------------------------------------------
// Anbefalinger og kort-handlinger
// ------------------------------------------------------------------------

function buildQueueItemFromCard(card) {
  return {
    url: str(card.url).trim(),
    title: cardTitleOf(card),
    series: null,
    kind: card.type === 'episode' ? 'episode' : 'movie',
  };
}

function playbackOptionsForCard(card) {
  if (!isValidCard(card)) return null;
  if (card.type === 'serie') {
    const trailerId = str(card.trailerId).trim();
    if (!trailerId) return null;
    return {
      programId: trailerId,
      title: `${cardTitleOf(card)} – trailer`,
      kicker: 'Trailer',
      fallbackUrl: card.url,
      poster: cardHeroImage(card),
      queueItem: null,
      detail: castDetailTargetForCard(card),
    };
  }
  const id = str(card.id).trim();
  if (!id) return null;
  const isEpisode = card.type === 'episode';
  return {
    programId: id,
    title: cardTitleOf(card),
    kicker: cardTypeLabel(card),
    fallbackUrl: card.url,
    poster: cardHeroImage(card),
    queueItem: buildQueueItemFromCard(card),
    detail: castDetailTargetForCard(card),
    seriesId: isEpisode ? str(card.seriesId).trim() || null : null,
    seriesTitle: isEpisode ? str(card.seriesTitle).trim() || str(card.subtitle).trim() || null : null,
    episodeId: isEpisode ? id : null,
    episodeTitle: isEpisode ? cardTitleOf(card) : null,
  };
}

function openCard(card, trigger) {
  if (!isValidCard(card)) return;
  stopHeroTimer();
  if (card.type === 'serie') startSeriesDetail(card, { trigger });
  else startItemDetail(card, { trigger });
}

function recommendationsTitle(detail) {
  return detail && detail.type === 'series' ? 'Se også' : 'Anbefalt for deg';
}

function fillRecommendations(container, detail) {
  container.replaceChildren();
  const recs = detail.recommendations;
  if (!recs) return;

  if (recs.status === 'loading') {
    container.append(
      el('div', { class: 'shelf-head' },
        el('h2', { class: 'shelf-title', text: recommendationsTitle(detail) })
      ),
      el('div', { class: 'recs-skeleton', attrs: { 'aria-hidden': 'true' } },
        Array.from({ length: 5 }, () => el('div', { class: 'sk sk-shelf-card' }))
      ),
      el('span', { class: 'sr-only', text: 'Laster anbefalinger …' })
    );
    return;
  }

  if (recs.status === 'error') {
    container.append(
      el('div', { class: 'shelf-head' },
        el('h2', { class: 'shelf-title', text: recommendationsTitle(detail) })
      ),
      el('div', { class: 'recs-error' },
        el('span', { text: 'Kunne ikke hente anbefalinger.' }),
        el('button', {
          type: 'button',
          class: 'btn btn-ghost btn-sm',
          on: { click: () => retryRecommendations(detail) },
        }, el('span', { text: 'Prøv igjen' }))
      )
    );
    return;
  }

  if (recs.status === 'ready' && recs.items.length) {
    const shelf = buildShelfSection({
      title: recommendationsTitle(detail),
      items: recs.items,
      layout: 'shelf',
      shelfKey: `recs:${detail.recsId || 'x'}`,
      variant: 'recs',
    });
    if (shelf) container.append(shelf);
  }
}

function buildRecommendationsSection(detail) {
  const section = el('section', { class: 'recs-section', id: 'detailRecs', attrs: { 'aria-label': 'Anbefalinger' } });
  fillRecommendations(section, detail);
  return section;
}

function paintRecommendations(detail) {
  if (!detailState || detailState !== detail) return;
  const container = document.getElementById('detailRecs');
  if (!container) return;
  fillRecommendations(container, detail);
  refreshShelfArrows();
}

function loadRecommendations(detail, id) {
  if (!detail || !id) {
    if (detail) {
      detail.recommendations = { status: 'ready', items: [], error: null };
      if (detailState === detail) paintRecommendations(detail);
    }
    return;
  }
  const request = (detail.recsRequest || 0) + 1;
  detail.recsRequest = request;
  if (detail.recsAbort) {
    try {
      detail.recsAbort.abort();
    } catch {
      // ignorer
    }
  }
  const controller = new AbortController();
  detail.recsAbort = controller;
  detail.recsId = id;
  detail.recommendations = { status: 'loading', items: [], error: null };
  if (detailState === detail) paintRecommendations(detail);

  api('/api/recommendations/' + encodeURIComponent(id), { signal: controller.signal }).then((data) => {
    if (detail.recsRequest !== request) return;
    detail.recsAbort = null;
    const items = (Array.isArray(data.items) ? data.items : []).filter(isValidCard);
    detail.recommendations = { status: 'ready', items, error: null };
    if (detailState === detail) {
      paintRecommendations(detail);
      refreshCurrentHistoryState();
    }
  }).catch((error) => {
    if (detail.recsRequest !== request) return;
    if (error && error.name === 'AbortError') return;
    detail.recsAbort = null;
    detail.recommendations = { status: 'error', items: [], error: (error && error.message) || 'Kunne ikke hente anbefalinger.' };
    if (detailState === detail) paintRecommendations(detail);
  });
}

function retryRecommendations(detail) {
  if (!detail) return;
  const id = detail.recsId;
  if (!id) return;
  loadRecommendations(detail, id);
}

// ------------------------------------------------------------------------
// Program- og episodedetaljer
// ------------------------------------------------------------------------

function startItemDetail(card, options = {}) {
  if (options.history !== 'none') pushHistoryEntry({ trigger: options.trigger });
  mode = 'item';
  const isEpisode = isPlainObject(card) && card.type === 'episode';
  const initialSeriesId = isEpisode ? str(card.seriesId).trim() : '';
  detailState = {
    type: 'item',
    result: card,
    probe: { status: 'loading', data: null, error: null },
    probeRequest: 0,
    probeAbort: null,
    seriesInfo: initialSeriesId
      ? { seriesId: initialSeriesId, title: str(card.seriesTitle).trim() || str(card.subtitle).trim() || 'Serie' }
      : null,
    seriesStatus: isEpisode ? (initialSeriesId ? 'ready' : 'loading') : 'idle',
    seriesRequest: 0,
    seriesAbort: null,
    queueing: false,
    queued: false,
    queuedTimer: null,
    recsId: str(card.id).trim(),
    recsRequest: 0,
    recsAbort: null,
    recommendations: { status: 'loading', items: [], error: null },
    sourceInputValue: searchInput.value,
  };
  renderView();
  jumpToTop();
  focusElement(viewEl);

  const url = str(card.url).trim();
  if (url) loadProbe(detailState);
  else {
    detailState.probe = { status: 'error', data: null, error: 'Mangler lenke.' };
    paintItemProbe(detailState);
  }

  if (isEpisode && !initialSeriesId) loadItemSeriesInfo(detailState);

  if (detailState.recsId) loadRecommendations(detailState, detailState.recsId);
  else detailState.recommendations = { status: 'ready', items: [], error: null };
  if (options.history !== 'none') refreshCurrentHistoryState();
}

function fetchProgramSeriesInfo(programId) {
  const id = str(programId).trim();
  if (!id) return Promise.resolve(null);
  return api('/api/program/' + encodeURIComponent(id)).then((data) => {
    if (!isPlainObject(data)) return null;
    const seriesId = str(data.seriesId).trim();
    if (!seriesId) return null;
    return {
      seriesId,
      title: str(data.seriesTitle).trim() || 'Serie',
      episodeTitle: str(data.episodeTitle || data.title).trim(),
    };
  }).catch(() => null);
}

async function loadItemSeriesInfo(detail) {
  if (!detail || detail.type !== 'item' || !isPlainObject(detail.result) || detail.result.type !== 'episode') return;
  const existingId = str(detail.result.seriesId).trim();
  if (existingId) {
    detail.seriesStatus = 'ready';
    detail.seriesInfo = {
      seriesId: existingId,
      title: str(detail.result.seriesTitle).trim() || str(detail.result.subtitle).trim() || 'Serie',
    };
    if (detailState === detail && mode === 'item') paintItemSeriesSlot(detail);
    return;
  }
  const id = str(detail.result.id).trim();
  if (!id) {
    detail.seriesStatus = 'error';
    return;
  }
  const request = (detail.seriesRequest || 0) + 1;
  detail.seriesRequest = request;
  if (detail.seriesAbort) {
    try { detail.seriesAbort.abort(); } catch { /* ignorer */ }
  }
  const controller = new AbortController();
  detail.seriesAbort = controller;
  detail.seriesStatus = 'loading';
  try {
    const data = await api('/api/program/' + encodeURIComponent(id), { signal: controller.signal });
    if (detail.seriesRequest !== request) return;
    detail.seriesAbort = null;
    const seriesId = isPlainObject(data) ? str(data.seriesId).trim() : '';
    if (!seriesId) {
      detail.seriesStatus = 'error';
      detail.seriesInfo = null;
    } else {
      const title = str(data.seriesTitle).trim() || str(detail.result.subtitle).trim() || 'Serie';
      detail.seriesStatus = 'ready';
      detail.seriesInfo = { seriesId, title };
      detail.result.seriesId = seriesId;
      detail.result.seriesTitle = title;
      if (!str(detail.result.subtitle).trim()) detail.result.subtitle = title;
    }
  } catch (error) {
    if (detail.seriesRequest !== request) return;
    if (error && error.name === 'AbortError') return;
    detail.seriesAbort = null;
    detail.seriesStatus = 'error';
    detail.seriesInfo = null;
  }
  if (detailState === detail && mode === 'item') {
    paintItemSeriesSlot(detail);
    refreshCurrentHistoryState();
  }
}

function seriesCardFromItemDetail(detail) {
  if (!detail || detail.type !== 'item' || !isPlainObject(detail.seriesInfo)) return null;
  const seriesId = str(detail.seriesInfo.seriesId).trim();
  if (!seriesId) return null;
  const result = isPlainObject(detail.result) ? detail.result : {};
  return {
    key: `serie:${seriesId}`,
    type: 'serie',
    id: seriesId,
    title: str(detail.seriesInfo.title).trim() || str(result.subtitle).trim() || 'Serie',
    subtitle: '',
    description: '',
    image: safeHttpUrl(result.image),
    imageLarge: safeHttpUrl(result.imageLarge),
    backdrop: safeHttpUrl(result.backdrop),
    url: `https://tv.nrk.no/serie/${encodeURIComponent(seriesId)}`,
    sourceMedium: result.sourceMedium,
  };
}

function openSeriesFromItemDetail(detail) {
  const card = seriesCardFromItemDetail(detail);
  if (!card) return;
  startSeriesDetail(card);
}

function buildItemSeriesButton(detail) {
  const card = seriesCardFromItemDetail(detail);
  if (!card) return null;
  return el('button', {
    type: 'button',
    class: 'btn btn-ghost',
    id: 'itemSeriesBtn',
    dataset: { focusKey: 'item-series' },
    attrs: { 'aria-label': `Gå til serien ${card.title}` },
    on: { click: () => openSeriesFromItemDetail(detail) },
  }, svgIcon('layers'), el('span', { text: 'Gå til serien' }));
}

function paintItemSeriesSlot(detail) {
  if (!detail || detail.type !== 'item' || !detailState || detailState !== detail) return;
  const slot = viewEl.querySelector('#itemSeriesSlot');
  if (!slot) return;
  const button = buildItemSeriesButton(detail);
  slot.hidden = !button;
  if (button) slot.replaceChildren(button);
  else slot.replaceChildren();
}

function fillProbeBadges(row, detail) {
  row.replaceChildren();
  const probe = detail.probe;
  if (probe.status === 'loading') {
    row.append(el('span', { class: 'meta-chip meta-chip--muted meta-chip--loading' },
      el('span', { class: 'spinner spinner--sm' }),
      el('span', { text: 'Henter detaljer …' })
    ));
    return;
  }
  if (probe.status !== 'success' || !isPlainObject(probe.data)) return;

  const data = probe.data;
  const duration = str(data.durationText).trim() || formatDuration(data.duration);
  if (duration) row.append(chipEl('clock', duration));

  const maxHeight = toFiniteNumber(data.maxHeight);
  if (maxHeight !== null && maxHeight > 0) {
    row.append(chipEl('monitor', `Opptil ${Math.round(maxHeight)}p`, 'meta-chip--accent'));
  }

  const hasSubtitles = data.hasSubtitles === true || (Array.isArray(data.subtitles) && data.subtitles.length > 0);
  row.append(hasSubtitles
    ? chipEl('captions', 'Tekst tilgjengelig', 'meta-chip--ok')
    : chipEl('captions', 'Ingen tekst', 'meta-chip--muted'));
}

function paintItemProbe(detail) {
  if (!detailState || detailState !== detail || detail.type !== 'item') return;

  const row = viewEl.querySelector('[data-probe-badges]');
  if (row) fillProbeBadges(row, detail);

  const note = viewEl.querySelector('[data-probe-note]');
  const failed = detail.probe.status === 'error';
  if (note) {
    note.hidden = !failed;
    note.textContent = failed ? 'Kunne ikke hente flere detaljer for denne lenken. Du kan fortsatt spille av eller legge den i kø.' : '';
  }

  if (detail.probe.status === 'success' && isPlainObject(detail.probe.data)) {
    const data = detail.probe.data;
    const descriptionEl = viewEl.querySelector('[data-item-desc]');
    if (descriptionEl) {
      const current = str(detail.result && detail.result.description).trim();
      const next = str(data.description).trim();
      if (!current && next) {
        descriptionEl.textContent = next;
        descriptionEl.classList.remove('is-empty');
      }
    }

    const thumb = viewEl.querySelector('[data-item-thumb]');
    if (thumb) {
      const thumbnailUrl = safeHttpUrl(data.thumbnail);
      if (thumbnailUrl) {
        if (!thumb.querySelector('img')) addThumbImage(thumb, thumbnailUrl, true);
        else thumb.dataset.fallbackThumb = thumbnailUrl;
      }
    }
  }
}

async function loadProbe(detail) {
  if (!detail || detail.type !== 'item') return;
  const url = str(detail.result && detail.result.url).trim();
  if (!url) {
    detail.probe = { status: 'error', data: null, error: 'Mangler lenke.' };
    if (detailState === detail && mode === 'item') paintItemProbe(detail);
    refreshCurrentHistoryState();
    return;
  }
  if (detail.probeAbort) {
    try {
      detail.probeAbort.abort();
    } catch {
      // ignorer
    }
  }
  const request = (detail.probeRequest || 0) + 1;
  detail.probeRequest = request;
  const controller = new AbortController();
  detail.probeAbort = controller;
  if (!detail.probe || detail.probe.status !== 'loading') {
    detail.probe = { status: 'loading', data: null, error: null };
  }
  try {
    const data = await api('/api/probe?url=' + encodeURIComponent(url), { signal: controller.signal });
    if (detail.probeRequest !== request) return;
    detail.probeAbort = null;
    detail.probe = { status: 'success', data, error: null };
  } catch (error) {
    if (detail.probeRequest !== request) return;
    if (error && error.name === 'AbortError') return;
    detail.probeAbort = null;
    detail.probe = { status: 'error', data: null, error: (error && error.message) || 'Noe gikk galt.' };
  }
  if (detailState === detail && mode === 'item') {
    paintItemProbe(detail);
    refreshCurrentHistoryState();
  }
}

function paintItemQueueButton(button, detail) {
  if (!button || !detail) return;
  button.replaceChildren();
  button.classList.toggle('is-done', !!detail.queued && !detail.queueing);
  if (detail.queueing) {
    button.setAttribute('aria-disabled', 'true');
    button.append(el('span', { class: 'spinner' }), el('span', { text: 'Legger i kø …' }));
  } else if (detail.queued) {
    button.setAttribute('aria-disabled', 'true');
    button.append(svgIcon('check'), el('span', { text: 'Lagt i kø' }));
  } else {
    button.removeAttribute('aria-disabled');
    button.append(svgIcon('download'), el('span', { text: 'Legg i kø' }));
  }
}

function updateItemQueueButton() {
  if (!detailState || detailState.type !== 'item') return;
  const button = viewEl.querySelector('#itemQueueBtn');
  if (button) paintItemQueueButton(button, detailState);
}

function markItemQueued(detail) {
  if (!detail) return;
  detail.queueing = false;
  detail.queued = true;
  if (detail.queuedTimer) window.clearTimeout(detail.queuedTimer);
  if (detailState === detail && mode === 'item') updateItemQueueButton();
  detail.queuedTimer = window.setTimeout(() => {
    detail.queuedTimer = null;
    detail.queued = false;
    if (detailState === detail && mode === 'item') updateItemQueueButton();
  }, 2400);
}

function buildQueueItemFromItem(detail) {
  const result = isPlainObject(detail.result) ? detail.result : {};
  const probeData = detail.probe && detail.probe.status === 'success' && isPlainObject(detail.probe.data) ? detail.probe.data : {};
  const title = str(result.title).trim() || str(probeData.title).trim() || str(result.url).trim() || 'Nedlasting';
  return {
    url: str(result.url).trim(),
    title,
    series: str(probeData.series).trim() || null,
    kind: result.type === 'episode' ? 'episode' : 'movie',
  };
}

function castItemFromItemDetail(detail) {
  if (!detail || detail.type !== 'item') return null;
  const result = isPlainObject(detail.result) ? detail.result : {};
  const type = result.type === 'serie' || result.type === 'program' || result.type === 'episode' ? result.type : '';
  const seriesId = detail.seriesInfo && detail.seriesInfo.seriesId
    ? detail.seriesInfo.seriesId
    : str(result.seriesId).trim();
  const enrichedResult = seriesId
    ? {
        ...result,
        seriesId,
        seriesTitle: (detail.seriesInfo && detail.seriesInfo.title) || result.seriesTitle,
      }
    : result;
  return castItemFromPlaybackOptions({
    programId: str(result.id).trim(),
    title: buildQueueItemFromItem(detail).title,
    kicker: TYPE_LABELS[type] || 'Program',
    poster: safeHttpUrl(result.backdrop) || safeHttpUrl(result.imageLarge) || safeHttpUrl(result.image),
    fallbackUrl: result.url,
    queueItem: buildQueueItemFromItem(detail),
    detail: castDetailTargetForCard(enrichedResult),
  });
}

function renderItemView() {
  const detail = detailState;
  if (!detail || detail.type !== 'item') return renderHomeSkeleton();

  const result = isPlainObject(detail.result) ? detail.result : {};
  const type = result.type === 'serie' || result.type === 'program' || result.type === 'episode' ? result.type : '';
  const typeLabel = TYPE_LABELS[type] || 'Innhold';
  const title = str(result.title).trim() || 'Uten tittel';
  const description = str(result.description).trim();

  const fragment = document.createDocumentFragment();
  fragment.append(backButton());

  const thumb = createThumb(
    safeHttpUrl(result.backdrop) || safeHttpUrl(result.imageLarge) || safeHttpUrl(result.image),
    { className: 'hero-backdrop-thumb', large: true }
  );
  thumb.dataset.itemThumb = 'true';

  const badges = el('div', { class: 'hero-badges', dataset: { probeBadges: 'true' } });
  fillProbeBadges(badges, detail);

  const probeNote = el('p', {
    class: 'probe-note',
    dataset: { probeNote: 'true' },
    hidden: true,
  });

  const descriptionEl = el('p', {
    class: 'hero-desc' + (description ? '' : ' is-empty'),
    dataset: { itemDesc: 'true' },
    text: description || 'Ingen beskrivelse tilgjengelig.',
  });

  const resumeAt = savedResumeSeconds(str(result.id).trim());
  const playButton = el('button', {
    type: 'button',
    class: 'btn btn-primary',
    id: 'itemPlayBtn',
    dataset: { focusKey: 'item-play', playerProgramId: str(result.id).trim(), playerTitle: title },
    attrs: { 'aria-label': `${resumeAt ? 'Fortsett' : 'Spill av'}: ${title}` },
    on: { click: () => openItemPlayer(detail) },
  }, svgIcon('play'), el('span', { text: resumeAt ? 'Fortsett' : 'Spill av' }));

  const queueButton = el('button', {
    type: 'button',
    class: 'btn btn-ghost',
    id: 'itemQueueBtn',
    dataset: { focusKey: 'item-queue' },
    on: { click: queueItemDetail },
  });
  paintItemQueueButton(queueButton, detail);

  const seriesSlot = el('span', { class: 'item-series-slot', id: 'itemSeriesSlot' });
  const seriesButton = buildItemSeriesButton(detail);
  if (seriesButton) seriesSlot.append(seriesButton);
  else seriesSlot.hidden = true;

  const castNowButton = el('button', {
    type: 'button',
    class: 'btn btn-ghost cast-now-btn',
    id: 'itemCastNowBtn',
    dataset: { focusKey: 'item-cast-now' },
    attrs: { 'aria-label': `Cast nå: ${title}` },
    on: {
      click: (event) => {
        const currentDetail = detailState && detailState.type === 'item' ? detailState : detail;
        castItemNow(castItemFromItemDetail(currentDetail), event.currentTarget);
      },
    },
  }, svgIcon('cast'), el('span', { text: 'Cast nå' }));

  const castQueueButton = el('button', {
    type: 'button',
    class: 'btn btn-ghost cast-queue-add',
    dataset: { focusKey: 'item-cast-queue' },
    attrs: { 'aria-label': `Legg i cast-kø: ${title}` },
    on: {
      click: () => {
        const currentDetail = detailState && detailState.type === 'item' ? detailState : detail;
        addToCastQueue(castItemFromItemDetail(currentDetail));
      },
    },
  }, svgIcon('listPlus'), el('span', { text: 'Legg i cast-kø' }));

  const actions = el('div', { class: 'hero-actions' }, playButton, castNowButton, seriesSlot, queueButton, castQueueButton);
  const externalUrl = safeHttpUrl(result.url);
  if (externalUrl) {
    actions.append(el('a', {
      class: 'btn btn-ghost',
      href: externalUrl,
      target: '_blank',
      rel: 'noopener noreferrer',
      attrs: { 'aria-label': 'Åpne på nrk.no (åpnes i ny fane)' },
    }, svgIcon('external'), el('span', { text: 'Åpne på nrk.no' })));
  }

  fragment.append(
    el('section', { class: 'detail-hero', attrs: { 'aria-labelledby': 'itemTitle' } },
      thumb,
      el('div', { class: 'hero-scrim', attrs: { 'aria-hidden': 'true' } }),
      el('div', { class: 'hero-content' },
        el('div', { class: 'hero-kicker' }, typeBadgeEl(type || 'program', typeLabel)),
        el('h2', { class: 'hero-title', id: 'itemTitle', attrs: { tabindex: '-1' }, text: title }),
        badges,
        probeNote,
        descriptionEl,
        actions
      )
    ),
    buildRecommendationsSection(detail)
  );
  return fragment;
}

function openItemPlayer(detail) {
  if (!detail || detail.type !== 'item') return;
  const result = isPlainObject(detail.result) ? detail.result : {};
  const id = str(result.id).trim();
  if (!id) {
    showToast('Fant ikke avspillings-ID for dette innslaget.', 'error');
    return;
  }
  const item = buildQueueItemFromItem(detail);
  if (!item.url) {
    showToast('Fant ingen avspillingslenke for dette innslaget.', 'error');
    return;
  }
  const isEpisode = result.type === 'episode';
  const seriesInfo = isPlainObject(detail.seriesInfo) ? detail.seriesInfo : null;
  const seriesId = (seriesInfo && str(seriesInfo.seriesId).trim()) || str(result.seriesId).trim() || null;
  const seriesTitle = (seriesInfo && str(seriesInfo.title).trim()) || str(result.seriesTitle).trim() || str(result.subtitle).trim() || null;
  openPlayer({
    programId: id,
    title: item.title,
    kicker: TYPE_LABELS[result.type] || 'Program',
    fallbackUrl: result.url,
    poster: safeHttpUrl(result.backdrop) || safeHttpUrl(result.imageLarge) || safeHttpUrl(result.image),
    queueItem: item,
    detail: castDetailTargetForCard(result),
    seriesId: isEpisode ? seriesId : null,
    seriesTitle: isEpisode ? seriesTitle : null,
    episodeId: isEpisode ? id : null,
    episodeTitle: isEpisode ? item.title : null,
  });
}

async function queueItemDetail() {
  const detail = detailState;
  if (!detail || detail.type !== 'item' || detail.queueing || detail.queued) return;
  const options = buildOptions();
  if (!options) return;

  const item = buildQueueItemFromItem(detail);
  if (!item.url) {
    showToast('Fant ingen nedlastingslenke for dette innslaget.', 'error');
    return;
  }

  if (detail.queuedTimer) {
    window.clearTimeout(detail.queuedTimer);
    detail.queuedTimer = null;
  }
  detail.queueing = true;
  updateItemQueueButton();

  try {
    const response = await api('/api/jobs', { method: 'POST', body: { items: [item], options } });
    adoptJobsFromResponse(response);
    showToast('1 jobb lagt i kø', 'success');
    markItemQueued(detail);
  } catch (error) {
    showToast((error && error.message) || 'Kunne ikke legge i kø.', 'error');
    detail.queueing = false;
    if (detailState === detail && mode === 'item') updateItemQueueButton();
  }
}

// ------------------------------------------------------------------------
// Serie: datamodell, filter, valg og avspilling
// ------------------------------------------------------------------------

function startSeriesDetail(card, options = {}) {
  if (options.history !== 'none') pushHistoryEntry({ trigger: options.trigger });
  const id = str(card.id).trim();
  mode = 'series';
  detailState = {
    type: 'series',
    id,
    result: card,
    status: id ? 'loading' : 'error',
    error: id ? null : 'Fant ikke serie-ID-en.',
    data: null,
    seriesRequest: 0,
    seriesAbort: null,
    selected: new Set(),
    filter: '',
    limits: new Map(),
    totalEpisodes: 0,
    queueing: false,
    recsId: id,
    recsRequest: 0,
    recsAbort: null,
    recommendations: { status: 'loading', items: [], error: null },
    sourceInputValue: searchInput.value,
  };
  renderView();
  jumpToTop();
  focusElement(viewEl);

  if (id) {
    loadSeries(detailState);
    loadRecommendations(detailState, id);
  } else {
    detailState.recommendations = { status: 'ready', items: [], error: null };
  }
  if (options.history !== 'none') refreshCurrentHistoryState();
}

function normalizeSeriesData(data, fallback) {
  const rawGroups = Array.isArray(data.groups) ? data.groups : [];
  const groups = [];

  rawGroups.forEach((rawGroup, groupIndex) => {
    const group = isPlainObject(rawGroup) ? rawGroup : {};
    const rawEpisodes = Array.isArray(group.episodes) ? group.episodes : [];
    if (rawEpisodes.length === 0) return;

    const episodes = rawEpisodes.map((rawEpisode, episodeIndex) => {
      const episode = isPlainObject(rawEpisode) ? rawEpisode : {};
      return {
        key: `${groupIndex}:${episodeIndex}`,
        id: str(episode.id).trim(),
        title: str(episode.title).trim() || `Episode ${episodeIndex + 1}`,
        subtitle: str(episode.subtitle).trim(),
        duration: str(episode.duration).trim(),
        url: str(episode.url).trim(),
        kind: episode.kind === 'instalment' ? 'instalment' : 'episode',
      };
    });

    groups.push({
      id: str(group.id).trim() || `gruppe-${groupIndex + 1}`,
      label: str(group.label).trim() || `Del ${groupIndex + 1}`,
      episodes,
    });
  });

  const title = str(data.title).trim() || str(fallback && fallback.title).trim() || 'Uten tittel';
  const fallbackImage = safeHttpUrl(fallback && fallback.image);
  const fallbackImageLarge = safeHttpUrl(fallback && fallback.imageLarge);
  const image = safeHttpUrl(data.image) || fallbackImage;
  const imageLarge = safeHttpUrl(data.imageLarge) || safeHttpUrl(data.image) || fallbackImageLarge || fallbackImage;

  const rawKind = str(data.kind).trim().toLowerCase();
  return {
    kind: rawKind === 'instalments' ? 'instalments' : 'sequential',
    title,
    description: str(data.description).trim(),
    image,
    imageLarge,
    backdrop: safeHttpUrl(data.backdrop) || safeHttpUrl(fallback && fallback.backdrop) || imageLarge || image,
    url: safeHttpUrl(data.url) || safeHttpUrl(fallback && fallback.url),
    groups,
    totalEpisodes: groups.reduce((sum, group) => sum + group.episodes.length, 0),
  };
}

async function loadSeries(detail) {
  if (!detail || detail.type !== 'series') return;
  if (!detail.id) {
    detail.status = 'error';
    detail.error = 'Fant ikke serie-ID-en.';
    if (detailState === detail && mode === 'series') renderView();
    return;
  }
  const request = (detail.seriesRequest || 0) + 1;
  detail.seriesRequest = request;
  if (detail.seriesAbort) {
    try {
      detail.seriesAbort.abort();
    } catch {
      // ignorer
    }
  }
  const controller = new AbortController();
  detail.seriesAbort = controller;
  try {
    const data = await api('/api/series/' + encodeURIComponent(detail.id), { signal: controller.signal });
    if (detail.seriesRequest !== request) return;
    detail.seriesAbort = null;
    detail.data = normalizeSeriesData(data, detail.result);
    detail.status = 'ready';
    detail.error = null;
    detail.selected = new Set();
    detail.filter = '';
    detail.limits = new Map();
    detail.totalEpisodes = detail.data.totalEpisodes;
    if (detailState === detail && mode === 'series') {
      const active = document.activeElement;
      const shouldRefocus = !active || active === document.body || active === viewEl || viewEl.contains(active);
      renderView();
      if (shouldRefocus) focusElement(document.getElementById('seriesTitle') || viewEl);
      refreshCurrentHistoryState();
    }
  } catch (error) {
    if (detail.seriesRequest !== request) return;
    if (error && error.name === 'AbortError') return;
    detail.seriesAbort = null;
    detail.status = 'error';
    detail.error = (error && error.message) || 'Kunne ikke hente serien.';
    if (detailState === detail && mode === 'series') {
      const active = document.activeElement;
      const shouldRefocus = !active || active === document.body || active === viewEl || viewEl.contains(active);
      renderView();
      if (shouldRefocus) focusElement(viewEl);
    }
  }
}

function retrySeries() {
  const detail = detailState;
  if (!detail || detail.type !== 'series') return;
  detail.status = 'loading';
  detail.error = null;
  renderView();
  jumpToTop();
  focusElement(viewEl);
  loadSeries(detail);
}

function openSeriesTrailer(detail) {
  if (!detail) return;
  const trailerId = str(detail.result && detail.result.trailerId).trim();
  if (!trailerId) return;
  const seriesTitle = detail.data ? detail.data.title : str(detail.result && detail.result.title).trim() || 'Serie';
  const fallbackUrl = (detail.data && detail.data.url) || (detail.result && detail.result.url);
  const poster = detail.data
    ? (detail.data.backdrop || detail.data.imageLarge || detail.data.image)
    : (safeHttpUrl(detail.result && detail.result.backdrop) || safeHttpUrl(detail.result && detail.result.imageLarge) || safeHttpUrl(detail.result && detail.result.image));
  openPlayer({
    programId: trailerId,
    title: `${seriesTitle} – trailer`,
    kicker: 'Trailer',
    fallbackUrl,
    poster,
    queueItem: null,
    detail: castDetailTargetForSeriesDetail(detail),
  });
}

function flattenSeriesEpisodes(data) {
  const list = [];
  const groups = data && Array.isArray(data.groups) ? data.groups : [];
  groups.forEach((group) => {
    const episodes = group && Array.isArray(group.episodes) ? group.episodes : [];
    episodes.forEach((episode, episodeIndex) => {
      if (!episode || !str(episode.id).trim()) return;
      const display = splitEpisodeTitle(episode.title, episodeIndex);
      list.push({
        id: str(episode.id).trim(),
        title: str(episode.title).trim(),
        label: display.label,
        number: display.number,
        subtitle: str(episode.subtitle).trim(),
        duration: str(episode.duration).trim(),
        url: str(episode.url).trim(),
        kind: episode.kind === 'instalment' ? 'instalment' : 'episode',
        groupLabel: str(group.label).trim(),
      });
    });
  });
  return list;
}

function openEpisodePlayer(detail, group, episode, displayLabel, fallbackIndex) {
  const id = str(episode.id).trim();
  if (!id) {
    showToast('Fant ikke avspillings-ID for denne episoden.', 'error');
    return;
  }
  const seriesTitle = detail.data ? detail.data.title : 'Serie';
  const label = str(displayLabel).trim() || splitEpisodeTitle(episode.title, fallbackIndex || 0).label;
  const groupLabel = group && group.label ? ` · ${group.label}` : '';
  const episodeList = flattenSeriesEpisodes(detail.data);
  const episodeIndex = episodeList.findIndex((item) => item.id === id);
  const queueItem = {
    url: episode.url,
    title: `${seriesTitle} – ${episode.title}`,
    series: seriesTitle,
    kind: episode.kind || 'episode',
  };
  openPlayer({
    programId: id,
    title: label,
    kicker: `${seriesTitle}${groupLabel}`,
    fallbackUrl: episode.url,
    poster: detail.data ? (detail.data.backdrop || detail.data.imageLarge || detail.data.image) : null,
    queueItem,
    detail: castDetailTargetForSeriesDetail(detail),
    seriesId: str(detail.id).trim() || null,
    seriesTitle,
    episodeId: id,
    episodeTitle: episode.title,
    episodeList,
    episodeIndex,
  });
}

function splitEpisodeTitle(title, fallbackIndex) {
  const text = str(title).trim();
  const match = text.match(/^(\d{1,3})\s*[.):\-–]\s+(.+)$/);
  if (match && match[2].trim()) return { number: match[1], label: match[2].trim() };
  return { number: String(fallbackIndex + 1), label: text || `Episode ${fallbackIndex + 1}` };
}

function filterEpisodesForGroup(detail, group) {
  const folded = foldText(detail.filter.trim());
  if (!folded) return group.episodes;
  const tokens = folded.split(/\s+/).filter(Boolean);
  return group.episodes.filter((episode) => {
    const haystack = foldText(`${episode.title} ${episode.subtitle}`);
    return tokens.every((token) => haystack.includes(token));
  });
}

function syncFilterClear() {
  const input = viewEl.querySelector('#seriesFilter');
  const button = viewEl.querySelector('#seriesFilterClear');
  if (input && button) button.hidden = input.value.length === 0;
}

function clearSeriesFilter() {
  const detail = detailState;
  if (!detail || detail.type !== 'series') return;
  detail.filter = '';
  detail.limits = new Map();
  const input = viewEl.querySelector('#seriesFilter');
  if (input) input.value = '';
  syncFilterClear();
  refreshSeriesSelection();
  if (input) focusElement(input);
}

function onSeriesGroupsClick(event) {
  const detail = detailState;
  if (!detail || detail.type !== 'series') return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const moreButton = target.closest('[data-more]');
  if (moreButton) {
    const groupIndex = Number(moreButton.dataset.more);
    if (!Number.isInteger(groupIndex)) return;
    const current = detail.limits.get(groupIndex);
    detail.limits.set(groupIndex, current === Infinity ? DEFAULT_GROUP_LIMIT : Infinity);
    refreshSeriesSelection({ focusKey: `more:${groupIndex}`, scope: 'groups' });
    return;
  }

  if (target.closest('[data-clear-filter]')) clearSeriesFilter();
}

function onSeriesGroupsChange(event) {
  const detail = detailState;
  const input = event.target;
  if (!detail || detail.type !== 'series' || !(input instanceof HTMLInputElement)) return;

  if (input.classList.contains('episode-check')) {
    const key = input.dataset.epKey || '';
    if (!key) return;
    if (input.checked) detail.selected.add(key);
    else detail.selected.delete(key);
    refreshSeriesSelection();
    return;
  }

  if (input.classList.contains('select-all-input')) {
    const groupIndex = Number(input.dataset.groupIndex);
    const group = detail.data && detail.data.groups[groupIndex];
    if (!group) return;
    const episodes = filterEpisodesForGroup(detail, group);
    for (const episode of episodes) {
      if (input.checked) detail.selected.add(episode.key);
      else detail.selected.delete(episode.key);
    }
    refreshSeriesSelection();
  }
}

function paintEpisodeProgress(row, episodeId) {
  if (!row || !episodeId) return;
  const main = row.querySelector('.episode-main');
  const titleRow = row.querySelector('.episode-title-row');
  if (!main || !titleRow) return;
  main.querySelectorAll('.episode-progress').forEach((node) => node.remove());
  titleRow.querySelectorAll('.episode-seen').forEach((node) => node.remove());
  const entry = watchEntryFor(episodeId);
  if (!entry) return;
  if (entry.completed) {
    titleRow.append(el('span', { class: 'episode-seen' }, svgIcon('check'), el('span', { text: 'Sett' })));
    return;
  }
  if (entry.position < WATCH_MIN_SECONDS || !(entry.duration > 0)) return;
  const percent = progressPercent(entry);
  main.append(el('span', { class: 'episode-progress', attrs: { 'aria-hidden': 'true' } },
    el('span', { class: 'episode-progress-fill', attrs: { style: `width:${percent.toFixed(1)}%` } })
  ));
}

function refreshResumeButtons() {
  if (!viewEl) return;
  viewEl.querySelectorAll('[data-player-program-id]').forEach((button) => {
    const id = str(button.dataset.playerProgramId).trim();
    if (!id) return;
    const title = str(button.dataset.playerTitle).trim();
    const resumeAt = savedResumeSeconds(id);
    const label = button.querySelector('span:last-child');
    if (label) label.textContent = resumeAt ? 'Fortsett' : 'Spill av';
    button.setAttribute('aria-label', `${resumeAt ? 'Fortsett' : 'Spill av'}: ${title}`);
  });
}

function refreshEpisodeProgressMarkers() {
  viewEl.querySelectorAll('.episode-row[data-episode-id]').forEach((row) => {
    paintEpisodeProgress(row, row.dataset.episodeId);
  });
}

function fillSeriesGroups(container, detail) {
  container.replaceChildren();

  if (detail.totalEpisodes === 0) {
    container.append(el('div', { class: 'inline-empty' },
      el('p', { text: 'Ingen episoder tilgjengelig ennå' })
    ));
    return;
  }

  const filterActive = detail.filter.trim().length > 0;
  let shownGroups = 0;

  detail.data.groups.forEach((group, groupIndex) => {
    const filtered = filterEpisodesForGroup(detail, group);
    if (filtered.length === 0) return;
    shownGroups += 1;

    const limit = detail.limits.has(groupIndex) ? detail.limits.get(groupIndex) : DEFAULT_GROUP_LIMIT;
    const expanded = limit === Infinity;
    const visible = expanded ? filtered : filtered.slice(0, limit);
    const selectedCount = filtered.reduce((sum, episode) => sum + (detail.selected.has(episode.key) ? 1 : 0), 0);
    const allChecked = filtered.length > 0 && selectedCount === filtered.length;
    const someChecked = selectedCount > 0 && !allChecked;

    const countUnit = plural(group.episodes.length, 'episode', 'episoder');
    let countText = filterActive
      ? `${filtered.length} av ${group.episodes.length} ${countUnit}`
      : `${group.episodes.length} ${countUnit}`;
    if (selectedCount > 0) countText += ` · ${selectedCount} valgt`;

    const card = el('section', {
      class: 'group-card',
      attrs: { 'aria-labelledby': `groupTitle-${groupIndex}` },
    });

    const checkbox = el('input', {
      type: 'checkbox',
      class: 'select-all-input',
      dataset: { focusKey: `group:${groupIndex}`, groupIndex: String(groupIndex) },
      attrs: {
        'aria-label': `Velg alle episoder i ${group.label}${filterActive ? ' som passer filteret' : ''}`,
      },
    });
    checkbox.checked = allChecked;
    checkbox.indeterminate = someChecked;

    card.append(
      el('div', { class: 'group-head' },
        el('div', { class: 'group-title-row' },
          el('h4', { class: 'group-title', id: `groupTitle-${groupIndex}`, text: group.label }),
          el('span', { class: 'group-count', text: countText })
        ),
        el('label', { class: 'select-all' },
          checkbox,
          el('span', { class: 'checkbox-ui', attrs: { 'aria-hidden': 'true' } }),
          el('span', { text: 'Velg alle' })
        )
      )
    );

    for (const episode of visible) {
      const checked = detail.selected.has(episode.key);
      const originalIndex = group.episodes.indexOf(episode);
      const safeIndex = originalIndex < 0 ? 0 : originalIndex;
      const display = splitEpisodeTitle(episode.title, safeIndex);

      const episodeCheckbox = el('input', {
        type: 'checkbox',
        class: 'episode-check',
        dataset: { focusKey: `ep:${episode.key}`, epKey: episode.key, groupIndex: String(groupIndex) },
      });
      episodeCheckbox.checked = checked;
      episodeCheckbox.setAttribute('aria-label', `${episode.title}${episode.duration ? `, ${episode.duration}` : ''}`);

      const hit = el('label', { class: 'episode-hit' },
        episodeCheckbox,
        el('span', { class: 'checkbox-ui', attrs: { 'aria-hidden': 'true' } }),
        el('span', { class: 'episode-num', attrs: { 'aria-hidden': 'true' }, text: display.number }),
        el('span', { class: 'episode-main' },
          el('span', { class: 'episode-title-row' },
            el('span', { class: 'episode-title', text: display.label })
          ),
          episode.subtitle ? el('span', { class: 'episode-sub', text: episode.subtitle }) : null
        ),
        episode.duration ? el('span', { class: 'episode-duration', text: episode.duration }) : null
      );

      const row = el('div', {
        class: 'episode-row' + (checked ? ' is-selected' : ''),
        dataset: episode.id ? { episodeId: episode.id } : {},
      }, hit);
      if (episode.id) paintEpisodeProgress(row, episode.id);
      if (episode.id) {
        row.append(el('button', {
          type: 'button',
          class: 'icon-btn episode-play',
          attrs: { 'aria-label': `Spill av: ${episode.title}`, title: 'Spill av' },
          on: { click: () => openEpisodePlayer(detail, group, episode, display.label, safeIndex) },
        }, svgIcon('play')));

        const seriesTitle = detail.data && detail.data.title ? detail.data.title : 'Serie';
        const groupLabel = group && group.label ? ` · ${group.label}` : '';
        const castItem = castItemFromPlaybackOptions({
          programId: episode.id,
          title: `${seriesTitle} – ${episode.title}`,
          kicker: `${seriesTitle}${groupLabel}`,
          poster: safeHttpUrl(detail.data && (detail.data.backdrop || detail.data.imageLarge || detail.data.image)),
          fallbackUrl: episode.url,
          queueItem: {
            url: episode.url,
            title: `${seriesTitle} – ${episode.title}`,
            series: seriesTitle,
            kind: episode.kind || 'episode',
          },
          detail: castDetailTargetForSeriesDetail(detail),
        });
        row.append(el('button', {
          type: 'button',
          class: 'icon-btn episode-cast-now',
          attrs: { 'aria-label': `Cast nå: ${episode.title}`, title: 'Cast nå' },
          on: { click: (event) => castItemNow(castItem, event.currentTarget) },
        }, svgIcon('cast')));
        row.append(el('button', {
          type: 'button',
          class: 'icon-btn episode-cast-queue cast-queue-add',
          attrs: { 'aria-label': `Legg i cast-kø: ${episode.title}`, title: 'Legg i cast-kø' },
          on: { click: () => addToCastQueue(castItem) },
        }, svgIcon('listPlus')));
      }
      card.append(row);
    }

    const remaining = filtered.length - visible.length;
    if (remaining > 0) {
      card.append(el('div', { class: 'group-more' },
        el('button', {
          type: 'button',
          class: 'btn btn-ghost btn-sm',
          dataset: { more: String(groupIndex), focusKey: `more:${groupIndex}` },
        }, svgIcon('chevronDown'), el('span', { text: `Vis flere (${remaining} gjenstående)` }))
      ));
    } else if (expanded && filtered.length > DEFAULT_GROUP_LIMIT) {
      card.append(el('div', { class: 'group-more' },
        el('button', {
          type: 'button',
          class: 'btn btn-ghost btn-sm',
          dataset: { more: String(groupIndex), focusKey: `more:${groupIndex}` },
        }, svgIcon('chevronDown'), el('span', { text: 'Vis færre' }))
      ));
    }

    container.append(card);
  });

  if (shownGroups === 0) {
    container.append(el('div', { class: 'inline-empty' },
      el('p', { text: filterActive ? `Ingen episoder samsvarer med «${detail.filter.trim()}».` : 'Ingen episoder tilgjengelig ennå' }),
      filterActive
        ? el('button', {
            type: 'button',
            class: 'btn btn-ghost btn-sm',
            dataset: { clearFilter: 'true', focusKey: 'clear-filter' },
          }, el('span', { text: 'Tøm filteret' }))
        : null
    ));
  }
}

function fillSeriesActionBar(container, detail) {
  container.replaceChildren();
  const count = detail.selected.size;

  container.append(el('span', { class: 'selection-count' },
    el('strong', { text: String(count) }),
    ' valgt'
  ));

  if (count > 0) {
    const clearButton = el('button', {
      type: 'button',
      class: 'btn btn-ghost btn-sm selection-clear',
      dataset: { action: 'clear-selection' },
      attrs: { 'aria-label': 'Fjern alle valgte episoder' },
    }, el('span', { text: 'Fjern valg' }));
    if (detail.queueing) clearButton.disabled = true;
    container.append(clearButton);
  }

  const downloadButton = el('button', {
    type: 'button',
    class: 'btn btn-primary selection-download',
    dataset: { focusKey: 'download-selected' },
  });

  if (detail.queueing) {
    downloadButton.setAttribute('aria-disabled', 'true');
    downloadButton.append(el('span', { class: 'spinner' }), el('span', { text: 'Legger i kø …' }));
  } else if (count === 0) {
    downloadButton.disabled = true;
    downloadButton.append(svgIcon('download'), el('span', { text: 'Last ned valgte (0)' }));
  } else {
    downloadButton.append(svgIcon('download'), el('span', { text: `Last ned valgte (${count})` }));
  }
  container.append(downloadButton);
}

function refreshSeriesSelection(options = {}) {
  const detail = detailState;
  const groupsEl = viewEl.querySelector('#seriesGroups');
  const actionEl = viewEl.querySelector('#seriesActionBar');
  if (!detail || detail.type !== 'series' || !groupsEl || !actionEl) return;

  const active = document.activeElement;
  let restore = null;
  if (options.focusKey) {
    restore = { key: options.focusKey, scope: options.scope === 'action' ? 'action' : 'groups' };
  } else if (active && groupsEl.contains(active)) {
    restore = { key: active.dataset.focusKey || '', scope: 'groups' };
  } else if (active && actionEl.contains(active)) {
    restore = { key: active.dataset.focusKey || '', scope: 'action' };
  }

  fillSeriesGroups(groupsEl, detail);
  fillSeriesActionBar(actionEl, detail);

  if (options.focusHeading) {
    focusElement(document.getElementById('episodesHeading'));
    return;
  }
  if (!restore) return;

  const scopeEl = restore.scope === 'action' ? actionEl : groupsEl;
  const target = restore.key ? findFocusKey(scopeEl, restore.key) : null;
  if (canRestoreFocus(target)) {
    focusElement(target);
    return;
  }

  if (restore.scope === 'action') {
    const downloadButton = findFocusKey(actionEl, 'download-selected');
    if (canRestoreFocus(downloadButton)) {
      focusElement(downloadButton);
      return;
    }
  }
  if (restore.key) focusElement(document.getElementById('episodesHeading'));
}

function refreshSeriesActionBarOnly() {
  const detail = detailState;
  const actionEl = viewEl.querySelector('#seriesActionBar');
  if (!detail || detail.type !== 'series' || !actionEl) return;

  let key = null;
  const active = document.activeElement;
  if (active && actionEl.contains(active)) key = active.dataset.focusKey || null;

  fillSeriesActionBar(actionEl, detail);

  if (key) {
    const target = findFocusKey(actionEl, key);
    if (canRestoreFocus(target)) focusElement(target);
  }
}

function collectSelectedItems(detail) {
  const items = [];
  for (const group of detail.data.groups) {
    for (const episode of group.episodes) {
      if (!detail.selected.has(episode.key)) continue;
      items.push({
        url: episode.url,
        title: `${detail.data.title} – ${episode.title}`,
        series: detail.data.title,
        kind: episode.kind,
      });
    }
  }
  return items;
}

async function queueSelectedEpisodes() {
  const detail = detailState;
  if (!detail || detail.type !== 'series' || detail.status !== 'ready' || detail.queueing) return;

  const items = collectSelectedItems(detail);
  if (items.length === 0) return;

  const options = buildOptions();
  if (!options) return;

  detail.queueing = true;
  refreshSeriesActionBarOnly();

  try {
    const response = await api('/api/jobs', { method: 'POST', body: { items, options } });
    adoptJobsFromResponse(response);
    showToast(`${items.length} ${plural(items.length, 'jobb', 'jobber')} lagt i kø`, 'success');
    detail.queueing = false;
    detail.selected.clear();
    if (detailState === detail && mode === 'series') refreshSeriesSelection({ focusHeading: true });
  } catch (error) {
    showToast((error && error.message) || 'Kunne ikke legge i kø.', 'error');
    detail.queueing = false;
    if (detailState === detail && mode === 'series') refreshSeriesActionBarOnly();
  }
}

function onSeriesActionClick(event) {
  const detail = detailState;
  if (!detail || detail.type !== 'series' || detail.queueing) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  if (target.closest('.selection-download')) {
    queueSelectedEpisodes();
    return;
  }
  if (target.closest('[data-action="clear-selection"]')) {
    detail.selected.clear();
    refreshSeriesSelection({ focusHeading: true });
  }
}

function renderSeriesSkeleton() {
  const fragment = document.createDocumentFragment();
  fragment.append(backButton());

  const wrap = el('div', { class: 'skeleton-detail', attrs: { 'aria-hidden': 'true' } });
  wrap.append(
    el('div', { class: 'sk-detail-hero' },
      el('div', { class: 'sk-detail-hero-lines' },
        el('div', { class: 'sk sk-line sk-w-20' }),
        el('div', { class: 'sk sk-title sk-w-55' }),
        el('div', { class: 'sk sk-line sk-w-40' }),
        el('div', { class: 'sk sk-line sk-w-80' })
      )
    )
  );
  const group = el('div', { class: 'sk-group' },
    el('div', { class: 'sk-group-head' },
      el('div', { class: 'sk sk-line sk-w-30' }),
      el('div', { class: 'sk sk-line sk-w-15' })
    )
  );
  for (let i = 0; i < 4; i += 1) {
    group.append(el('div', { class: 'sk-row' },
      el('div', { class: 'sk sk-check' }),
      el('div', { class: 'sk-row-lines' },
        el('div', { class: 'sk sk-line sk-w-50' }),
        el('div', { class: 'sk sk-line sk-w-70' })
      )
    ));
  }
  wrap.append(group);
  fragment.append(wrap, el('span', { class: 'sr-only', text: 'Laster serie …' }));
  return fragment;
}

function renderSeriesView() {
  const detail = detailState;
  if (!detail || detail.type !== 'series') return renderHomeSkeleton();

  if (detail.status === 'loading') return renderSeriesSkeleton();

  if (detail.status === 'error') {
    const fragment = document.createDocumentFragment();
    fragment.append(
      backButton(),
      el('section', { class: 'state-panel state-panel--error', attrs: { role: 'alert' } },
        el('div', { class: 'state-icon', attrs: { 'aria-hidden': 'true' } }, svgIcon('alert')),
        el('h2', { text: 'Kunne ikke hente serien' }),
        el('p', { text: detail.error || 'Noe gikk galt.' }),
        el('div', { class: 'state-actions' },
          el('button', {
            type: 'button',
            class: 'btn btn-primary',
            on: { click: retrySeries },
          }, svgIcon('refresh'), el('span', { text: 'Prøv igjen' }))
        )
      )
    );
    return fragment;
  }

  if (!detail.data) return renderSeriesSkeleton();

  const data = detail.data;
  const fragment = document.createDocumentFragment();
  fragment.append(backButton());

  const isSequential = data.kind !== 'instalments';
  const seasonCount = data.groups.length;
  const heroBadges = el('div', { class: 'hero-badges' });
  if (isSequential && seasonCount > 0) {
    heroBadges.append(chipEl('layers', `${seasonCount} ${plural(seasonCount, 'sesong', 'sesonger')}`));
  }
  heroBadges.append(chipEl('film', `${data.totalEpisodes} ${plural(data.totalEpisodes, 'episode', 'episoder')}`));

  const heroActions = el('div', { class: 'hero-actions' });
  if (str(detail.result && detail.result.trailerId).trim()) {
    heroActions.append(el('button', {
      type: 'button',
      class: 'btn btn-primary',
      dataset: { focusKey: 'series-trailer' },
      attrs: { 'aria-label': `Se trailer: ${data.title}` },
      on: { click: () => openSeriesTrailer(detail) },
    }, svgIcon('play'), el('span', { text: 'Se trailer' })));
  }

  const hero = el('section', { class: 'detail-hero', attrs: { 'aria-labelledby': 'seriesTitle' } },
    createThumb(data.backdrop || data.imageLarge || data.image, { className: 'hero-backdrop-thumb', large: true }),
    el('div', { class: 'hero-scrim', attrs: { 'aria-hidden': 'true' } }),
    el('div', { class: 'hero-content' },
      el('div', { class: 'hero-kicker' }, typeBadgeEl('serie', 'Serie')),
      el('h2', { class: 'hero-title', id: 'seriesTitle', attrs: { tabindex: '-1' }, text: data.title }),
      heroBadges,
      data.description ? el('p', { class: 'hero-desc', text: data.description }) : null,
      heroActions.childNodes.length ? heroActions : null
    )
  );
  fragment.append(hero);

  const panel = el('section', { class: 'episodes-panel', attrs: { 'aria-labelledby': 'episodesHeading' } });
  const head = el('div', { class: 'episodes-head' },
    el('div', { class: 'episodes-head-copy' },
      el('h3', { class: 'episodes-title', id: 'episodesHeading', attrs: { tabindex: '-1' }, text: 'Episoder' }),
      el('p', {
        class: 'episodes-sub',
        text: isSequential
          ? `${data.totalEpisodes} ${plural(data.totalEpisodes, 'episode', 'episoder')} · ${seasonCount} ${plural(seasonCount, 'sesong', 'sesonger')}`
          : `${data.totalEpisodes} ${plural(data.totalEpisodes, 'episode', 'episoder')}`,
      })
    )
  );

  if (detail.totalEpisodes > 20) {
    const filterInput = el('input', {
      type: 'search',
      id: 'seriesFilter',
      placeholder: 'Filtrer episoder …',
      value: detail.filter,
      attrs: {
        'aria-label': 'Filtrer episoder',
        autocomplete: 'off',
        spellcheck: 'false',
        'aria-controls': 'seriesGroups',
      },
    });
    const filterClear = el('button', {
      type: 'button',
      class: 'filter-clear',
      id: 'seriesFilterClear',
      attrs: { 'aria-label': 'Tøm filteret', title: 'Tøm filteret' },
    }, svgIcon('x'));
    filterClear.hidden = detail.filter.length === 0;

    filterInput.addEventListener('input', () => {
      if (!detailState || detailState.type !== 'series') return;
      detailState.filter = filterInput.value;
      detailState.limits = new Map();
      syncFilterClear();
      refreshSeriesSelection();
    });
    filterClear.addEventListener('click', clearSeriesFilter);

    head.append(
      el('div', { class: 'filter-field' },
        el('span', { class: 'filter-icon', attrs: { 'aria-hidden': 'true' } }, svgIcon('search')),
        filterInput,
        filterClear
      )
    );
  }
  panel.append(head);

  const groupsEl = el('div', { class: 'series-groups', id: 'seriesGroups' });
  groupsEl.addEventListener('change', onSeriesGroupsChange);
  groupsEl.addEventListener('click', onSeriesGroupsClick);
  fillSeriesGroups(groupsEl, detail);

  const actionEl = el('div', { class: 'selection-bar', id: 'seriesActionBar' });
  actionEl.addEventListener('click', onSeriesActionClick);
  fillSeriesActionBar(actionEl, detail);

  panel.append(groupsEl, actionEl);
  fragment.append(panel);
  fragment.append(buildRecommendationsSection(detail));
  return fragment;
}

// ------------------------------------------------------------------------
// Søk og direkte nedlasting
// ------------------------------------------------------------------------

function updateSearchAffordances() {
  const raw = searchInput.value;
  const trimmed = raw.trim();
  const hasValue = raw.length > 0;

  searchClear.hidden = !hasValue;
  searchKbd.hidden = hasValue;

  let formMode = 'search';
  let iconName = 'search';
  let label = 'Søk';
  let inactive = false;

  if (isUrlLike(trimmed)) {
    if (directState && directState.pending) {
      formMode = 'busy';
      iconName = 'loader';
      label = 'Legger lenken i kø …';
      inactive = true;
    } else if (directState && directState.queued) {
      formMode = 'queued';
      iconName = 'check';
      label = 'Lenken er lagt i kø';
      inactive = true;
    } else {
      formMode = 'direct';
      iconName = 'download';
      label = 'Legg lenken i kø';
    }
  }

  searchForm.dataset.mode = formMode;
  searchSubmit.classList.toggle('is-spinning', formMode === 'busy');
  searchSubmit.replaceChildren(svgIcon(iconName) || svgIcon('search'));
  searchSubmit.setAttribute('aria-label', label);
  searchSubmit.title = label;
  if (inactive) searchSubmit.setAttribute('aria-disabled', 'true');
  else searchSubmit.removeAttribute('aria-disabled');
}

function cancelPendingSearch() {
  if (searchTimer) {
    window.clearTimeout(searchTimer);
    searchTimer = null;
  }
  if (searchAbort) {
    try {
      searchAbort.abort();
    } catch {
      // ignorer
    }
    searchAbort = null;
  }
  searchSeq += 1;
}

function ensureSearchSession() {
  if (mode === 'search' || mode === 'direct') return false;
  stopHeroTimer();
  pushHistoryEntry();
  return true;
}

function setLoadingSearch(query, forceRender = false) {
  pendingViewRestore = null;
  directState = null;
  const wasLoading = !forceRender && mode === 'search' && searchState.status === 'loading';
  mode = 'search';
  searchState = { status: 'loading', query, results: [], total: 0, reveal: SEARCH_BATCH, error: null };
  if (wasLoading) {
    const label = viewEl.querySelector('[data-search-loading-text]');
    if (label) label.textContent = `Søker etter «${query}»`;
    const sr = viewEl.querySelector('[data-search-loading-sr]');
    if (sr) sr.textContent = `Søker etter ${query}.`;
    viewEl.setAttribute('aria-busy', 'true');
    refreshCurrentHistoryState();
  } else {
    jumpToTop();
    renderView();
    refreshCurrentHistoryState();
  }
}

async function runSearch(query) {
  const q = str(query).trim();
  if (!q || isUrlLike(q)) return;

  cancelPendingSearch();
  const token = searchSeq;

  if (!(mode === 'search' && searchState.status === 'loading' && searchState.query === q)) {
    ensureSearchSession();
    setLoadingSearch(q, true);
  }

  const controller = new AbortController();
  searchAbort = controller;

  try {
    const data = await api('/api/search?q=' + encodeURIComponent(q), { signal: controller.signal });
    if (token !== searchSeq || mode !== 'search') return;
    searchAbort = null;

    // Defensiv TV-sjekk: søkekort bygges bare for serier, programmer og episoder med gyldig id.
    const results = Array.isArray(data.results) ? data.results.filter(isPlainObject).filter(isValidCard) : [];
    const rawTotal = toFiniteNumber(data.total);
    const reportedTotal = rawTotal !== null && rawTotal >= 0 ? Math.round(rawTotal) : results.length;
    const total = Math.max(reportedTotal, results.length);
    const usedQuery = str(data.query).trim() || q;
    const requestedReveal = pendingSearchReveal;
    pendingSearchReveal = null;
    const revealWanted = Math.max(SEARCH_BATCH, Math.trunc(toFiniteNumber(requestedReveal) ?? SEARCH_BATCH));

    searchState = {
      status: results.length > 0 ? 'success' : 'empty',
      query: usedQuery,
      results,
      total,
      reveal: Math.min(revealWanted, Math.max(results.length, SEARCH_BATCH)),
      error: null,
    };
    renderView();
    refreshCurrentHistoryState();
    announce(results.length > 0
      ? `${total} treff for «${usedQuery}».`
      : `Ingen treff for «${usedQuery}».`);
  } catch (error) {
    if (error && error.name === 'AbortError') return;
    if (token !== searchSeq || mode !== 'search') return;
    searchAbort = null;
    pendingSearchReveal = null;
    searchState = {
      status: 'error',
      query: q,
      results: [],
      total: 0,
      reveal: SEARCH_BATCH,
      error: (error && error.message) || 'Noe gikk galt.',
    };
    renderView();
    refreshCurrentHistoryState();
    announce('Søket feilet.');
  }
}

function startSearchNow(query) {
  const q = str(query).trim();
  if (!q || isUrlLike(q)) return;
  minimizeInlinePlayerForNavigation();
  ensureSearchSession();
  cancelPendingSearch();
  directState = null;
  setLoadingSearch(q, true);
  runSearch(q);
  updateSearchAffordances();
}

function clearSearchToHome(options = {}) {
  cancelPendingSearch();
  searchInput.value = '';
  directState = null;
  searchState = createIdleSearchState();
  const focus = options.focus !== false;

  // Hvis forrige historikkoppføring allerede er forsiden, gå tilbake dit i stedet for å stable nok en forside.
  if ((mode === 'search' || mode === 'direct')
    && history.state
    && history.state.nrkHistory === 1
    && Number.isInteger(history.state.idx)
    && history.state.idx > 0) {
    const previous = findHistoryEntryByIndex(history.state.idx - 1);
    if (previous && previous.descriptor && previous.descriptor.mode === 'home') {
      focusSearchOnRestore = focus;
      history.back();
      return;
    }
  }
  goHome({ focusSearch: focus, history: 'replace' });
}

function beginSearchFromTerm(term) {
  const value = str(term).trim();
  if (!value) return;
  searchInput.value = value;
  updateSearchAffordances();
  startSearchNow(value);
  focusElement(searchInput);
}

function handleSearchInput() {
  const raw = searchInput.value;
  const trimmed = raw.trim();

  if (isUrlLike(trimmed)) {
    cancelPendingSearch();
    const url = normalizeInputUrl(trimmed);
    if (mode === 'direct' && directState && directState.url === url) {
      updateSearchAffordances();
      return;
    }
    ensureSearchSession();
    pendingViewRestore = null;
    directState = { url, kind: inferKind(url), pending: false, queued: false };
    mode = 'direct';
    jumpToTop();
    renderView();
    refreshCurrentHistoryState();
    updateSearchAffordances();
    return;
  }

  directState = null;

  if (!trimmed) {
    if (mode === 'home') {
      updateSearchAffordances();
      return;
    }
    clearSearchToHome({ focus: false });
    return;
  }

  if (mode === 'search'
    && (searchState.status === 'success' || searchState.status === 'empty')
    && searchState.query === trimmed) {
    updateSearchAffordances();
    return;
  }

  ensureSearchSession();
  cancelPendingSearch();
  setLoadingSearch(trimmed);
  searchTimer = window.setTimeout(() => {
    searchTimer = null;
    runSearch(trimmed);
  }, SEARCH_DEBOUNCE_MS);
  updateSearchAffordances();
}

function handleSearchSubmit(event) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  const trimmed = searchInput.value.trim();
  if (isUrlLike(trimmed)) {
    minimizeInlinePlayerForNavigation();
    queueDirect();
    return;
  }
  if (!trimmed) {
    focusElement(searchInput);
    return;
  }
  startSearchNow(trimmed);
}

function skeletonSearchCard() {
  return el('div', { class: 'sk-card' },
    el('div', { class: 'sk sk-thumb' }),
    el('div', { class: 'sk-card-lines' },
      el('div', { class: 'sk sk-line sk-w-30' }),
      el('div', { class: 'sk sk-tall sk-w-60' }),
      el('div', { class: 'sk sk-line sk-w-90' }),
      el('div', { class: 'sk sk-line sk-w-50' })
    )
  );
}

function renderSearchLoading() {
  const fragment = document.createDocumentFragment();
  fragment.append(backButton());
  const holder = el('div', { class: 'skeleton-results', attrs: { 'aria-hidden': 'true' } });
  for (let i = 0; i < 4; i += 1) holder.append(skeletonSearchCard());
  fragment.append(
    el('div', { class: 'search-loading' },
      el('div', { class: 'view-head' },
        el('h2', {
          class: 'view-title view-loading-text',
          dataset: { searchLoadingText: 'true' },
          attrs: { 'aria-hidden': 'true' },
          text: `Søker etter «${searchState.query}»`,
        })
      ),
      holder,
      el('span', { class: 'sr-only', dataset: { searchLoadingSr: 'true' }, text: `Søker etter ${searchState.query}.` })
    )
  );
  return fragment;
}

function renderSearchEmpty() {
  const fragment = document.createDocumentFragment();
  fragment.append(backButton());
  fragment.append(
    el('section', { class: 'state-panel', attrs: { role: 'status' } },
      el('div', { class: 'state-icon', attrs: { 'aria-hidden': 'true' } }, svgIcon('search')),
      el('h2', { text: `Ingen treff på «${searchState.query}»` }),
      el('p', { text: 'Prøv et annet søk, en kortere skrivemåte eller et mer generelt ord.' }),
      el('div', { class: 'state-chips' },
        el('span', { class: 'state-chips-label', text: 'Prøv:' }),
        EXAMPLE_TERMS.map((term) => el('button', {
          type: 'button',
          class: 'chip-btn',
          text: term,
          on: { click: () => beginSearchFromTerm(term) },
        }))
      )
    )
  );
  return fragment;
}

function renderSearchError() {
  const fragment = document.createDocumentFragment();
  fragment.append(backButton());
  fragment.append(
    el('section', { class: 'state-panel state-panel--error', attrs: { role: 'alert' } },
      el('div', { class: 'state-icon', attrs: { 'aria-hidden': 'true' } }, svgIcon('alert')),
      el('h2', { text: 'Kunne ikke hente søkeresultater' }),
      el('p', { text: searchState.error || 'Noe gikk galt under søket.' }),
      el('div', { class: 'state-actions' },
        el('button', {
          type: 'button',
          class: 'btn btn-primary',
          on: { click: () => startSearchNow(searchState.query) },
        }, svgIcon('refresh'), el('span', { text: 'Prøv igjen' })),
        el('button', {
          type: 'button',
          class: 'btn btn-ghost',
          on: { click: () => clearSearchToHome() },
        }, el('span', { text: 'Til forsiden' }))
      )
    )
  );
  return fragment;
}

function buildResultCard(result, index) {
  const type = result.type === 'serie' || result.type === 'program' || result.type === 'episode' ? result.type : '';
  const typeLabel = TYPE_LABELS[type] || 'Innhold';
  const title = str(result.title).trim() || 'Uten tittel';
  const description = str(result.description).trim();
  const image = safeHttpUrl(result.image) || safeHttpUrl(result.imageLarge);
  const key = `${index}:${type}:${str(result.id)}`;
  const idPart = str(result.id).trim();
  const ariaTitle = idPart ? `${typeLabel}: ${title}` : `${typeLabel}: ${title}, nummer ${index + 1}`;

  const thumb = createThumb(image, { className: 'result-thumb' });
  const body = el('span', { class: 'result-body' },
    el('span', { class: 'result-title-row' },
      type ? typeBadgeEl(type, typeLabel) : null,
      el('span', { class: 'result-title', text: title })
    ),
    description
      ? el('span', { class: 'result-desc', text: description })
      : el('span', { class: 'result-desc is-empty', text: 'Ingen beskrivelse.' })
  );

  const card = el('button', {
    type: 'button',
    class: 'result-card',
    dataset: { resultKey: key, focusKey: `result:${key}` },
    attrs: { 'aria-label': ariaTitle },
    on: { click: (event) => openCard(result, event.currentTarget) },
  },
    thumb,
    body,
    el('span', { class: 'result-arrow', attrs: { 'aria-hidden': 'true' } }, svgIcon('arrowRight'))
  );

  card.style.setProperty('--i', String(Math.min(index, 9)));
  return el('li', { class: 'result-item' }, card);
}

function searchRevealCount() {
  const total = searchState.results.length;
  const raw = toFiniteNumber(searchState.reveal);
  const reveal = raw === null ? SEARCH_BATCH : Math.trunc(raw);
  return clamp(reveal, SEARCH_BATCH, Math.max(SEARCH_BATCH, total));
}

function renderSearchResults() {
  const fragment = document.createDocumentFragment();
  fragment.append(backButton());
  const totalText = `${searchState.total} ${plural(searchState.total, 'treff', 'treff')}`;

  fragment.append(
    el('div', { class: 'view-head' },
      el('h2', { class: 'view-title' },
        'Treff for ',
        el('span', { class: 'query-mark', text: `«${searchState.query}»` })
      ),
      el('span', { class: 'result-count', text: totalText })
    )
  );

  const results = searchState.results;
  const reveal = searchRevealCount();
  const visible = results.slice(0, reveal);
  const remaining = results.length - visible.length;

  const list = el('ul', {
    class: 'results-list',
    id: 'searchResults',
    attrs: { 'aria-label': `Søkeresultater (${visible.length} av ${results.length} vist)` },
  });
  visible.forEach((result, index) => {
    list.append(buildResultCard(result, index));
  });
  fragment.append(list);

  if (remaining > 0) {
    const shownNext = Math.min(SEARCH_BATCH, remaining);
    fragment.append(el('div', { class: 'search-more' },
      el('button', {
        type: 'button',
        class: 'btn btn-ghost search-more-btn',
        dataset: { searchMore: 'true', focusKey: 'search-more' },
        attrs: {
          'aria-controls': 'searchResults',
          'aria-label': `Vis ${shownNext} flere treff. ${remaining} gjenstår.`,
        },
      }, svgIcon('chevronDown'), el('span', { text: `Vis flere treff (${remaining} igjen)` }))
    ));
  }
  return fragment;
}

function showMoreSearchResults() {
  if (mode !== 'search' || searchState.status !== 'success') return;
  const total = searchState.results.length;
  const current = searchRevealCount();
  const next = Math.min(total, current + SEARCH_BATCH);
  if (next <= current) return;
  searchState.reveal = next;
  renderView();
  refreshCurrentHistoryState();
  const remaining = total - next;
  announce(remaining > 0
    ? `Viser ${next} av ${total} treff. ${remaining} gjenstår.`
    : `Viser alle ${total} treffene.`);
  window.requestAnimationFrame(() => {
    const moreButton = viewEl.querySelector('[data-search-more]');
    let target = moreButton && canRestoreFocus(moreButton) ? moreButton : null;
    if (!target) {
      const cards = viewEl.querySelectorAll('.result-card');
      target = cards.length ? cards[cards.length - 1] : null;
    }
    if (!target) return;
    try {
      target.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    } catch {
      // ignorer
    }
    focusElement(target);
  });
}

function renderSearchView() {
  if (searchState.status === 'loading') return renderSearchLoading();
  if (searchState.status === 'error') return renderSearchError();
  if (searchState.status === 'empty') return renderSearchEmpty();
  if (searchState.status === 'success') return renderSearchResults();
  return renderSearchLoading();
}

function paintDirectButton(button, direct) {
  if (!button || !direct) return;
  button.replaceChildren();
  button.classList.toggle('is-done', !!direct.queued && !direct.pending);
  if (direct.pending) {
    button.setAttribute('aria-disabled', 'true');
    button.append(el('span', { class: 'spinner' }), el('span', { text: 'Legger i kø …' }));
  } else if (direct.queued) {
    button.setAttribute('aria-disabled', 'true');
    button.append(svgIcon('check'), el('span', { text: 'Lagt i kø' }));
  } else {
    button.removeAttribute('aria-disabled');
    button.append(svgIcon('download'), el('span', { text: 'Legg i kø' }));
  }
}

function updateDirectUI() {
  const button = document.getElementById('directQueueBtn');
  if (button && directState) paintDirectButton(button, directState);
}

function renderDirectView() {
  const direct = directState;
  if (!direct) return renderSearchView();
  const info = KIND_INFO[direct.kind] || KIND_INFO.movie;
  const queueButton = el('button', {
    type: 'button',
    class: 'btn btn-primary',
    id: 'directQueueBtn',
    on: { click: queueDirect },
  });
  paintDirectButton(queueButton, direct);

  const fragment = document.createDocumentFragment();
  fragment.append(backButton());
  fragment.append(
    el('section', { class: 'direct-card', attrs: { 'aria-labelledby': 'directTitle' } },
      el('div', { class: 'direct-icon', attrs: { 'aria-hidden': 'true' } }, svgIcon('link')),
      el('div', { class: 'direct-body' },
        el('h2', { class: 'direct-title', id: 'directTitle', text: 'Direkte nedlasting' }),
        el('p', { class: 'direct-url', text: direct.url }),
        el('div', { class: 'direct-meta' },
          chipEl('download', info.label, 'meta-chip--accent'),
          el('span', { class: 'direct-note', text: `${info.note} Nedlastingsvalgene dine brukes automatisk.` })
        )
      ),
      el('div', { class: 'direct-actions' },
        queueButton,
        el('button', {
          type: 'button',
          class: 'btn btn-ghost',
          dataset: { focusKey: 'direct-reset' },
          on: { click: () => clearSearchToHome() },
        }, el('span', { text: 'Nullstill' }))
      )
    )
  );
  return fragment;
}

async function queueDirect() {
  const direct = directState;
  if (!direct || direct.pending || direct.queued) return;
  const options = buildOptions();
  if (!options) return;

  const url = normalizeInputUrl(direct.url);
  direct.url = url;
  direct.kind = inferKind(url);

  // Leave the title empty so the backend can fill in the real program/series title when yt-dlp resolves it.
  const item = {
    url,
    title: '',
    series: null,
    kind: direct.kind,
  };

  direct.pending = true;
  updateDirectUI();
  updateSearchAffordances();

  try {
    const response = await api('/api/jobs', { method: 'POST', body: { items: [item], options } });
    adoptJobsFromResponse(response);
    showToast('1 jobb lagt i kø', 'success');
    direct.pending = false;
    direct.queued = true;
  } catch (error) {
    showToast((error && error.message) || 'Kunne ikke legge lenken i kø.', 'error');
    direct.pending = false;
  }

  if (directState === direct) {
    updateDirectUI();
    updateSearchAffordances();
  }
}

// ------------------------------------------------------------------------
// Navigasjon, historikk og gjengivelse
// ------------------------------------------------------------------------

function createIdleSearchState() {
  return { status: 'idle', query: '', results: [], total: 0, reveal: 0, error: null };
}

function currentHeroIndex() {
  const root = viewEl.querySelector('[data-hero-root]');
  return root ? Number(root.dataset.heroIndex || '0') || 0 : 0;
}

function currentFocusKey() {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.dataset && active.dataset.focusKey) return active.dataset.focusKey;
  return null;
}

// Kompakt, serialiserbar kortversjon for history.state (nok til å bygge visningen på nytt).
function compactCard(card) {
  if (!isPlainObject(card)) return null;
  const out = {};
  for (const key of ['type', 'id', 'key', 'title', 'subtitle', 'description', 'url', 'image', 'imageLarge', 'backdrop', 'trailerId']) {
    if (typeof card[key] === 'string') out[key] = card[key];
  }
  return out;
}

function descriptorForCurrentView() {
  const scrollY = window.scrollY || 0;
  const focusKey = currentFocusKey();
  const heroIndex = (mode === 'home' || mode === 'category') ? currentHeroIndex() : 0;
  if (mode === 'category' && categoryState) {
    return {
      mode: 'category',
      category: { id: categoryState.id, title: categoryState.title },
      heroIndex,
      scrollY,
      focusKey,
    };
  }
  if (mode === 'search') {
    return {
      mode: 'search',
      q: searchState.query || searchInput.value.trim(),
      reveal: searchState.reveal || 0,
      scrollY,
      focusKey,
    };
  }
  if (mode === 'direct' && directState) {
    return { mode: 'direct', url: directState.url, kind: directState.kind, scrollY, focusKey };
  }
  if ((mode === 'series' || mode === 'item') && detailState) {
    return { mode, card: compactCard(detailState.result), scrollY, focusKey };
  }
  return { mode: 'home', heroIndex, scrollY, focusKey };
}

function initialStateDescriptor() {
  return { mode: 'home', heroIndex: 0, scrollY: 0, focusKey: null };
}

function historyStateForEntry(entry) {
  return { nrkHistory: 1, id: entry.id, idx: entry.idx, descriptor: entry.descriptor || null };
}

function registerCurrentEntry(id, idx, descriptor) {
  historyEntries.set(id, { id, idx, snapshot: null, descriptor: descriptor || null });
  currentEntryId = id;
  currentHistoryIndex = idx;
}

function initHistory() {
  try {
    history.scrollRestoration = 'manual';
  } catch {
    // ignorer
  }
  const existing = history.state;
  if (isPlainObject(existing)
    && existing.nrkHistory === 1
    && Number.isInteger(existing.id)
    && Number.isInteger(existing.idx)
    && existing.idx >= 0
    && isPlainObject(existing.descriptor)) {
    registerCurrentEntry(existing.id, existing.idx, existing.descriptor);
    if (existing.id > historyEntrySeq) historyEntrySeq = existing.id;
    return existing.descriptor;
  }
  const id = ++historyEntrySeq;
  const descriptor = initialStateDescriptor();
  registerCurrentEntry(id, 0, descriptor);
  try {
    history.replaceState(historyStateForEntry(historyEntries.get(id)), '', location.href);
  } catch {
    // ignorer
  }
  return null;
}

function saveCurrentEntry(trigger) {
  const entry = historyEntries.get(currentEntryId);
  if (!entry) return;
  entry.snapshot = buildSnapshot(trigger);
  entry.descriptor = descriptorForCurrentView();
  const st = history.state;
  if (st && st.nrkHistory === 1 && st.id === entry.id) {
    try {
      history.replaceState(historyStateForEntry(entry), '', location.href);
    } catch {
      // ignorer
    }
  }
}

function refreshCurrentHistoryState() {
  const entry = historyEntries.get(currentEntryId);
  if (!entry) return;
  entry.descriptor = descriptorForCurrentView();
  const st = history.state;
  if (st && st.nrkHistory === 1 && st.id === entry.id) {
    try {
      history.replaceState(historyStateForEntry(entry), '', location.href);
    } catch {
      // ignorer
    }
  }
}

// Legger en ny visning på historikken. Forrige visning lagres med scroll og tilstand
// slik at nettleserens Tilbake/Frem kan gjenopprette den.
function pushHistoryEntry(options = {}) {
  saveCurrentEntry(options.trigger);
  pendingViewRestore = null;
  for (const [id, entry] of historyEntries) {
    if (entry.idx > currentHistoryIndex) historyEntries.delete(id);
  }
  const entry = { id: ++historyEntrySeq, idx: currentHistoryIndex + 1, snapshot: null, descriptor: null };
  historyEntries.set(entry.id, entry);
  currentEntryId = entry.id;
  currentHistoryIndex = entry.idx;
  try {
    history.pushState(historyStateForEntry(entry), '', location.href);
  } catch {
    // ignorer
  }
  return entry;
}

function findHistoryEntryByIndex(index) {
  for (const entry of historyEntries.values()) {
    if (entry.idx === index) return entry;
  }
  return null;
}

function rebuildFromDescriptor(source) {
  const descriptor = isPlainObject(source) ? source : initialStateDescriptor();
  stopHeroTimer();
  cancelPendingSearch();
  const scrollY = toFiniteNumber(descriptor.scrollY) ?? 0;
  const focusKey = typeof descriptor.focusKey === 'string' ? descriptor.focusKey : null;
  const heroIndex = Math.max(0, Math.trunc(toFiniteNumber(descriptor.heroIndex) ?? 0));

  if (descriptor.mode === 'category' && isPlainObject(descriptor.category) && str(descriptor.category.id).trim()) {
    const category = descriptor.category;
    mode = 'category';
    categoryState = {
      id: str(category.id).trim(),
      title: str(category.title).trim() || 'Kategori',
      description: '',
      status: 'loading',
      data: null,
      error: null,
      heroIndex,
    };
    searchInput.value = '';
    directState = null;
    detailState = null;
    searchState = createIdleSearchState();
    pendingHomeScroll = null;
    updateSearchAffordances();
    renderView();
    scheduleViewRestore({ scrollY, focusKey });
    loadCategory(categoryState);
    return;
  }

  if (descriptor.mode === 'search' && str(descriptor.q).trim()) {
    const q = str(descriptor.q).trim();
    mode = 'search';
    categoryState = null;
    detailState = null;
    directState = null;
    searchInput.value = q;
    pendingSearchReveal = Math.max(SEARCH_BATCH, Math.trunc(toFiniteNumber(descriptor.reveal) ?? SEARCH_BATCH));
    searchState = { status: 'loading', query: q, results: [], total: 0, reveal: SEARCH_BATCH, error: null };
    pendingHomeScroll = null;
    updateSearchAffordances();
    renderView();
    scheduleViewRestore({ scrollY, focusKey });
    runSearch(q);
    return;
  }

  if (descriptor.mode === 'direct') {
    const url = normalizeInputUrl(descriptor.url);
    if (url && isUrlLike(url)) {
      mode = 'direct';
      categoryState = null;
      detailState = null;
      searchState = createIdleSearchState();
      searchInput.value = url;
      directState = {
        url,
        kind: descriptor.kind === 'episode' || descriptor.kind === 'series' ? descriptor.kind : inferKind(url),
        pending: false,
        queued: false,
      };
      pendingHomeScroll = null;
      updateSearchAffordances();
      renderView();
      scheduleViewRestore({ scrollY, focusKey });
      return;
    }
  }

  if ((descriptor.mode === 'series' || descriptor.mode === 'item') && isValidCard(descriptor.card)) {
    categoryState = null;
    detailState = null;
    directState = null;
    searchState = createIdleSearchState();
    pendingHomeScroll = null;
    searchInput.value = '';
    updateSearchAffordances();
    const start = descriptor.mode === 'series' ? startSeriesDetail : startItemDetail;
    start(descriptor.card, { history: 'none' });
    scheduleViewRestore({ scrollY, focusKey });
    return;
  }

  // Forsiden (også standard når noe mangler).
  mode = 'home';
  homeHeroIndex = heroIndex;
  categoryState = null;
  detailState = null;
  directState = null;
  searchState = createIdleSearchState();
  pendingHomeScroll = null;
  searchInput.value = '';
  updateSearchAffordances();
  renderView();
  scheduleViewRestore({ scrollY, focusKey });
  if (state.home.status !== 'ready') loadHome();
}

function onPopState(event) {
  // Lagre visningen vi forlater før vi bytter, slik at Frem finner den igjen med scroll og tilstand.
  const leaving = historyEntries.get(currentEntryId);
  if (leaving) {
    leaving.snapshot = buildSnapshot();
    leaving.descriptor = descriptorForCurrentView();
  }

  if (playerOpen) {
    if (playerInline) minimizePlayer({ restoreFocus: false, restoreScroll: false });
    else if (playerIsModal()) closePlayer({ restoreFocus: false });
  }
  if (drawerOpen) closeDrawer({ restoreFocus: false, instant: true });
  if (settingsOpen) closeSettings({ restoreFocus: false, instant: true });

  const target = event.state;
  if (isPlainObject(target) && target.nrkHistory === 1 && Number.isInteger(target.id) && Number.isInteger(target.idx) && target.idx >= 0) {
    currentEntryId = target.id;
    currentHistoryIndex = target.idx;
    let entry = historyEntries.get(target.id);
    if (!entry) {
      entry = { id: target.id, idx: target.idx, snapshot: null, descriptor: isPlainObject(target.descriptor) ? target.descriptor : null };
      historyEntries.set(target.id, entry);
    } else if (!entry.descriptor && isPlainObject(target.descriptor)) {
      entry.descriptor = target.descriptor;
    }
    if (entry.snapshot) {
      restoreSnapshot(entry.snapshot);
      return;
    }
    if (isPlainObject(entry.descriptor)) {
      rebuildFromDescriptor(entry.descriptor);
      return;
    }
  }
  rebuildFromDescriptor(initialStateDescriptor());
}

function buildSnapshot(trigger) {
  let focusKey = trigger && trigger.dataset ? trigger.dataset.focusKey || null : null;
  if (!focusKey && document.activeElement instanceof HTMLElement) {
    focusKey = document.activeElement.dataset.focusKey || null;
  }
  // Ved søk fra en side skal siden huske søkefeltet slik det var før brukeren begynte å skrive.
  let inputValue = searchInput.value;
  if (mode === 'home' || mode === 'category') inputValue = '';
  else if (mode === 'search' && searchState.query) inputValue = searchState.query;
  else if (mode === 'direct' && directState) inputValue = directState.url;
  else if ((mode === 'series' || mode === 'item') && detailState && typeof detailState.sourceInputValue === 'string') {
    inputValue = detailState.sourceInputValue;
  }
  const snapshot = {
    mode,
    inputValue,
    scrollY: window.scrollY || 0,
    focusKey,
    heroIndex: currentHeroIndex(),
  };
  if (mode === 'category') snapshot.categoryState = categoryState;
  else if (mode === 'search') snapshot.searchState = searchState;
  else if (mode === 'direct') snapshot.directState = directState;
  else if (mode === 'series' || mode === 'item') snapshot.detailState = detailState;
  return snapshot;
}

function resumeDetailIfNeeded(detail) {
  if (!detail) return;
  if (detail.type === 'series') {
    if (detail.status === 'loading' && detail.id && !detail.seriesAbort) {
      loadSeries(detail);
    }
  } else if (detail.type === 'item') {
    if (detail.probe && detail.probe.status === 'loading' && !detail.probeAbort) {
      loadProbe(detail);
    }
  }
  if (detail.recommendations && detail.recommendations.status === 'loading' && !detail.recsAbort) {
    loadRecommendations(detail, detail.recsId);
  }
}

function revealInRail(target) {
  const rail = target && target.closest ? target.closest('.rail') : null;
  if (!rail) return;
  const targetRect = target.getBoundingClientRect();
  const railRect = rail.getBoundingClientRect();
  if (targetRect.left < railRect.left || targetRect.right > railRect.right) {
    rail.scrollLeft += (targetRect.left - railRect.left) - Math.max(0, (railRect.width - targetRect.width) / 2);
  }
}

function scheduleViewRestore(source) {
  pendingViewRestore = {
    scrollY: toFiniteNumber(source && source.scrollY) ?? 0,
    focusKey: source && typeof source.focusKey === 'string' ? source.focusKey : null,
    tries: 0,
  };
  tryRestoreViewFocus();
}

// Gjenoppretter scroll og fokus når innholdet er på plass. Venter mens visningen laster.
function tryRestoreViewFocus() {
  const target = pendingViewRestore;
  if (!target) return;
  window.requestAnimationFrame(() => {
    if (pendingViewRestore !== target) return;
    // Uten glidning: CSS har scroll-behavior: smooth, men gjenoppretting skal treffe umiddelbart.
    window.scrollTo({ top: target.scrollY, left: 0, behavior: 'instant' });
    refreshCurrentHistoryState();
    if (target.focusKey) {
      const node = findFocusKey(viewEl, target.focusKey);
      if (node && canRestoreFocus(node)) {
        revealInRail(node);
        focusElement(node);
        pendingViewRestore = null;
        return;
      }
    }
    const busy = viewEl.getAttribute('aria-busy') === 'true';
    if (!target.focusKey) {
      if (!busy) pendingViewRestore = null;
      return;
    }
    target.tries += 1;
    if (target.tries >= 3 && !busy) {
      focusElement(viewEl);
      pendingViewRestore = null;
    }
  });
}

function restoreSnapshot(snapshot) {
  stopHeroTimer();
  cancelPendingSearch();

  mode = snapshot.mode || 'home';
  searchInput.value = snapshot.inputValue || '';
  directState = snapshot.mode === 'direct' ? snapshot.directState || null : null;
  searchState = snapshot.mode === 'search' && snapshot.searchState
    ? snapshot.searchState
    : createIdleSearchState();
  categoryState = snapshot.mode === 'category' ? snapshot.categoryState || null : null;
  detailState = (snapshot.mode === 'series' || snapshot.mode === 'item') ? snapshot.detailState || null : null;

  if (mode === 'home') {
    homeHeroIndex = Number.isFinite(snapshot.heroIndex) ? snapshot.heroIndex : 0;
  }
  if (mode === 'category' && categoryState && Number.isFinite(snapshot.heroIndex)) {
    categoryState.heroIndex = snapshot.heroIndex;
  }

  updateSearchAffordances();
  renderView();

  const wantsSearchFocus = focusSearchOnRestore && mode === 'home';
  focusSearchOnRestore = false;
  if (wantsSearchFocus) {
    pendingViewRestore = null;
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: toFiniteNumber(snapshot.scrollY) ?? 0, left: 0, behavior: 'instant' });
      refreshCurrentHistoryState();
      focusElement(searchInput);
    });
  } else {
    scheduleViewRestore(snapshot);
  }

  if (mode === 'search' && searchState && searchState.status === 'loading' && searchState.query) {
    runSearch(searchState.query);
  }
  if (mode === 'category' && categoryState && categoryState.status === 'loading' && !categoryState.abort) {
    loadCategory(categoryState);
  }
  if (detailState) resumeDetailIfNeeded(detailState);
  if (mode === 'home' && state.home.status === 'idle') loadHome();
}

function goBack() {
  if (history.state
    && history.state.nrkHistory === 1
    && Number.isInteger(history.state.idx)
    && history.state.idx > 0) {
    history.back();
    return;
  }
  // Dyp lenke eller omlasting uten historikk: gå til forsiden i stedet.
  if (mode !== 'home') goHome({ history: 'replace' });
}

function updateDocumentTitle() {
  let title = 'NRK TV - GUI';
  if (mode === 'category' && categoryState) {
    title = `${categoryState.title} – NRK TV - GUI`;
  } else if (mode === 'search' || mode === 'direct') {
    title = 'Søk – NRK TV - GUI';
  } else if (mode === 'series' && detailState) {
    const seriesTitle = detailState.data ? detailState.data.title : str(detailState.result && detailState.result.title);
    if (seriesTitle) title = `${seriesTitle} – NRK TV - GUI`;
  } else if (mode === 'item' && detailState) {
    const itemTitle = str(detailState.result && detailState.result.title).trim();
    if (itemTitle) title = `${itemTitle} – NRK TV - GUI`;
  }
  document.title = title;
}

function updateNavState() {
  if (mode === 'home') navHome.setAttribute('aria-current', 'page');
  else navHome.removeAttribute('aria-current');
  if (mode === 'category') navCategories.setAttribute('aria-current', 'page');
  else navCategories.removeAttribute('aria-current');
}

function renderView() {
  stopHeroTimer();
  heroHoverPaused = false;
  heroFocusPaused = false;

  let content = null;
  let busy = false;

  if (mode === 'home') {
    content = renderHomeView();
    busy = state.home.status === 'loading' || state.home.status === 'idle';
  } else if (mode === 'category') {
    content = renderCategoryView();
    busy = !categoryState || categoryState.status === 'loading';
  } else if (mode === 'search') {
    content = renderSearchView();
    busy = searchState.status === 'loading';
  } else if (mode === 'direct') {
    content = renderDirectView();
  } else if (mode === 'series') {
    content = renderSeriesView();
    busy = !detailState || detailState.status === 'loading';
  } else if (mode === 'item') {
    content = renderItemView();
  } else {
    content = renderHomeView();
  }

  if (content) viewEl.replaceChildren(content);
  else viewEl.replaceChildren();
  viewEl.setAttribute('aria-busy', busy ? 'true' : 'false');
  updateDocumentTitle();
  updateNavState();
  window.requestAnimationFrame(() => {
    refreshShelfArrows();
    tryRestoreViewFocus();
    if (mode === 'home' || mode === 'category') scheduleHeroTimer();
  });
}

// ------------------------------------------------------------------------
// Overlegg, fokusfelle og bakgrunnslås
// ------------------------------------------------------------------------

function syncOverlayState() {
  const any = drawerOpen || settingsOpen || playerIsModal();
  document.documentElement.classList.toggle('no-scroll', any);
  document.body.classList.toggle('no-scroll', any);
  for (const node of [appHeader, mainEl, appFooter, castBar]) {
    if (!node) continue;
    if (any) node.setAttribute('inert', '');
    else node.removeAttribute('inert');
  }
  if (miniDock) {
    if (any) miniDock.setAttribute('inert', '');
    else miniDock.removeAttribute('inert');
  }
}

function getFocusable(container) {
  if (!container) return [];
  const selector = 'a[href], button:not([disabled]), summary, input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  return Array.from(container.querySelectorAll(selector)).filter((node) => {
    if (node.hidden) return false;
    if (node.closest('[hidden]')) return false;
    return node.getClientRects().length > 0;
  });
}

function trapFocus(event, container) {
  const focusables = getFocusable(container);
  if (!focusables.length) {
    event.preventDefault();
    focusElement(container);
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (!container.contains(active)) {
    event.preventDefault();
    focusElement(event.shiftKey ? last : first);
    return;
  }
  if (event.shiftKey && active === first) {
    event.preventDefault();
    focusElement(last);
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    focusElement(first);
  }
}

// ------------------------------------------------------------------------
// Nedlastingsskuff
// ------------------------------------------------------------------------

function openDrawer(options = {}) {
  if (playerIsModal()) return;
  if (settingsOpen) closeSettings({ restoreFocus: false, instant: true });
  if (drawerOpen) return;
  const active = document.activeElement;
  drawerReturnFocus = active instanceof HTMLElement && active !== document.body && !drawerOverlay.contains(active)
    ? (active === miniDock ? downloadsBtn : active)
    : null;
  drawerOpen = true;
  stopHeroTimer();
  if (drawerHideTimer) {
    window.clearTimeout(drawerHideTimer);
    drawerHideTimer = null;
  }
  drawerOverlay.hidden = false;
  void drawerOverlay.offsetWidth;
  drawerOverlay.classList.add('is-open');
  downloadsBtn.setAttribute('aria-expanded', 'true');
  syncOverlayState();
  renderMiniDock();
  renderQueueNow({ force: true });
  requestPollSoon();

  window.requestAnimationFrame(() => {
    if (!drawerOpen) return;
    focusElement(drawerClose);
  });
}

function closeDrawer(options = {}) {
  if (!drawerOpen) return;
  drawerOpen = false;
  const returnFocus = options.restoreFocus !== false ? drawerReturnFocus : null;
  drawerReturnFocus = null;
  downloadsBtn.setAttribute('aria-expanded', 'false');
  drawerOverlay.classList.remove('is-open');

  if (options.instant) {
    if (drawerHideTimer) {
      window.clearTimeout(drawerHideTimer);
      drawerHideTimer = null;
    }
    drawerOverlay.hidden = true;
  } else {
    if (drawerHideTimer) window.clearTimeout(drawerHideTimer);
    drawerHideTimer = window.setTimeout(() => {
      drawerHideTimer = null;
      if (!drawerOpen) drawerOverlay.hidden = true;
    }, prefersReducedMotion() ? 20 : OVERLAY_ANIM_MS);
  }

  syncOverlayState();
  renderMiniDock();
  if (returnFocus && returnFocus.isConnected && !playerIsModal()) focusElement(returnFocus);
  scheduleHeroTimer();
}

// ------------------------------------------------------------------------
// Innstillingsskuff
// ------------------------------------------------------------------------

function openSettings(options = {}) {
  if (playerIsModal()) return;
  if (drawerOpen) closeDrawer({ restoreFocus: false, instant: true });
  if (settingsOpen) {
    if (options.focusOutdir) focusElement(outdirInput);
    return;
  }
  const active = document.activeElement;
  settingsReturnFocus = active instanceof HTMLElement && active !== document.body && !settingsOverlay.contains(active)
    ? active
    : settingsBtn;
  settingsOpen = true;
  stopHeroTimer();
  if (settingsHideTimer) {
    window.clearTimeout(settingsHideTimer);
    settingsHideTimer = null;
  }
  settingsOverlay.hidden = false;
  void settingsOverlay.offsetWidth;
  settingsOverlay.classList.add('is-open');
  settingsBtn.setAttribute('aria-expanded', 'true');
  syncOverlayState();
  renderMiniDock();
  requestPollSoon();

  window.requestAnimationFrame(() => {
    if (!settingsOpen) return;
    positionQualityThumb();
    positionPlayerModeThumb();
    positionConcurrencyThumb();
    if (options.focusOutdir) focusElement(outdirInput);
    else focusElement(settingsClose);
  });
}

function closeSettings(options = {}) {
  if (!settingsOpen) return;
  settingsOpen = false;
  const returnFocus = options.restoreFocus !== false ? settingsReturnFocus : null;
  settingsReturnFocus = null;
  settingsBtn.setAttribute('aria-expanded', 'false');
  settingsOverlay.classList.remove('is-open');

  if (options.instant) {
    if (settingsHideTimer) {
      window.clearTimeout(settingsHideTimer);
      settingsHideTimer = null;
    }
    settingsOverlay.hidden = true;
  } else {
    if (settingsHideTimer) window.clearTimeout(settingsHideTimer);
    settingsHideTimer = window.setTimeout(() => {
      settingsHideTimer = null;
      if (!settingsOpen) settingsOverlay.hidden = true;
    }, prefersReducedMotion() ? 20 : OVERLAY_ANIM_MS);
  }

  syncOverlayState();
  renderMiniDock();
  if (returnFocus && returnFocus.isConnected && !playerIsModal()) focusElement(returnFocus);
  scheduleHeroTimer();
}

// ------------------------------------------------------------------------
// Spiller-modal med hls.js / native HLS
// ------------------------------------------------------------------------

// Stock Video.js v10 default skin; only structural sizing is set here.
const VIDEOJS_SKIN_STYLE = 'display:block;width:100%;aspect-ratio:16/9';

function cleanupPlayerElement(session) {
  const target = session || playerSession;
  let owned = false;
  if (target) {
    if (target.watchdog) {
      window.clearTimeout(target.watchdog);
      target.watchdog = null;
    }
    if (target.autoNextTimer) {
      window.clearTimeout(target.autoNextTimer);
      target.autoNextTimer = null;
    }
    if (target.progressCleanup) {
      try {
        target.progressCleanup();
      } catch {
        // ignorer
      }
    }
    target.progressCleanup = null;
    target.videoBound = false;
    target.videoEl = null;
    if (target.skinEl) {
      try { target.skinEl.classList.remove('is-mini'); } catch { /* ignorer */ }
    }
    stopSubtitleSelection(target);
    stopCaptionOverlay(target);
    if (typeof target.castButtonCleanup === 'function') {
      try {
        target.castButtonCleanup();
      } catch {
        // ignorer
      }
    }
    target.castButtonCleanup = null;
    target.streamUrl = null;
    target.castSwitching = false;
    const mediaEl = target.mediaEl;
    const playerEl = target.playerEl;
    target.mediaEl = null;
    target.skinEl = null;
    target.castEl = null;
    target.playerEl = null;
    if (mediaEl) {
      try {
        mediaEl.pause();
      } catch {
        // ignorer
      }
    }
    if (playerEl) {
      owned = !!(playerMount && playerMount.contains(playerEl));
      try {
        if (typeof playerEl.destroy === 'function') playerEl.destroy();
      } catch {
        // ignorer
      }
      try {
        playerEl.remove();
      } catch {
        // ignorer
      }
    }
  }
  if (playerMount && (owned || !playerMount.firstElementChild)) {
    playerMount.replaceChildren();
  }
}

function resetPlayerElements() {
  playerLoading.hidden = true;
  playerMessage.hidden = true;
  playerStage.classList.remove('has-message');
  playerMeta.replaceChildren();
  playerQueueBtn.hidden = true;
  playerQueueBtn.replaceChildren();
  playerQueueBtn.removeAttribute('aria-disabled');
  playerQueueBtn.classList.remove('is-done');
  if (playerCastNowBtn) {
    playerCastNowBtn.hidden = true;
    playerCastNowBtn.replaceChildren();
    playerCastNowBtn.disabled = false;
    playerCastNowBtn.classList.remove('is-busy');
    playerCastNowBtn.removeAttribute('aria-busy');
    playerCastNowBtn.removeAttribute('aria-label');
  }
  playerNrkLink.hidden = true;
  playerNrkLink.removeAttribute('href');
  playerErrorLink.hidden = true;
  playerErrorLink.removeAttribute('href');
  playerRetryBtn.hidden = false;
  if (playerNextBtn) {
    playerNextBtn.hidden = true;
    playerNextBtn.replaceChildren();
    playerNextBtn.removeAttribute('aria-label');
    playerNextBtn.removeAttribute('title');
  }
}

function updatePlayerLinks(session) {
  const url = session ? session.fallbackUrl : null;
  for (const link of [playerNrkLink, playerErrorLink]) {
    if (url) {
      link.href = url;
      link.hidden = false;
    } else {
      link.removeAttribute('href');
      link.hidden = true;
    }
  }
}

function playerGenericError(session) {
  return session && session.live ? LIVE_ERROR_GENERIC : PLAYER_ERROR_GENERIC;
}

function paintPlayerMeta() {
  const session = playerSession;
  playerMeta.replaceChildren();
  if (!session) return;

  let note = '';
  if (session.live) {
    playerMeta.append(el('span', { class: 'meta-chip meta-chip--live' },
      el('span', { class: 'live-dot', attrs: { 'aria-hidden': 'true' } }),
      el('span', { text: 'DIREKTE' })
    ));
    const nowTitle = session.liveNow && str(session.liveNow.title).trim();
    if (nowTitle) {
      const nowText = `Sender nå: ${nowTitle}`;
      playerMeta.append(el('span', { class: 'meta-chip meta-chip--now', attrs: { title: nowText } },
        el('span', { class: 'meta-chip-text', text: nowText })
      ));
    }
    if (session.phase === 'loading') {
      note = 'Kobler til direktesending …';
    } else if (session.phase === 'error') {
      note = 'Direktesendingen er ikke tilgjengelig.';
    } else if (session.subtitleLabels.length) {
      const [first, ...rest] = session.subtitleLabels;
      const label = rest.length ? `Tekst: ${first} +${rest.length}` : `Tekst: ${first}`;
      playerMeta.append(chipEl('captions', label, 'meta-chip--ok'));
    }
    if (note) playerMeta.append(el('span', { class: 'player-note', text: note }));
    return;
  }

  if (session.phase === 'loading') note = 'Henter avspilling …';
  else if (session.phase === 'error') note = 'Avspilling er ikke tilgjengelig.';
  else {
    if (session.durationText) playerMeta.append(chipEl('clock', session.durationText));
    if (session.subtitleLabels.length) {
      const [first, ...rest] = session.subtitleLabels;
      const label = rest.length ? `Tekst: ${first} +${rest.length}` : `Tekst: ${first}`;
      playerMeta.append(chipEl('captions', label, 'meta-chip--ok'));
    } else {
      playerMeta.append(chipEl('captions', 'Ingen undertekster', 'meta-chip--muted'));
    }
  }
  if (note) playerMeta.append(el('span', { class: 'player-note', text: note }));
}

function updatePlayerQueueButton(session) {
  const target = session || playerSession;
  if (!target || target.live || !isPlainObject(target.queueItem)) {
    playerQueueBtn.hidden = true;
    playerQueueBtn.replaceChildren();
    return;
  }
  playerQueueBtn.hidden = false;
  playerQueueBtn.replaceChildren();
  playerQueueBtn.classList.toggle('is-done', !!target.queued && !target.queueing);
  if (target.queueing) {
    playerQueueBtn.setAttribute('aria-disabled', 'true');
    playerQueueBtn.append(el('span', { class: 'spinner' }), el('span', { text: 'Legger i kø …' }));
  } else if (target.queued) {
    playerQueueBtn.setAttribute('aria-disabled', 'true');
    playerQueueBtn.append(svgIcon('check'), el('span', { text: 'Lagt i kø' }));
  } else {
    playerQueueBtn.removeAttribute('aria-disabled');
    playerQueueBtn.append(svgIcon('download'), el('span', { text: 'Legg i kø' }));
  }
}

function paintPlayerCastNowButton(session) {
  if (!playerCastNowBtn) return;
  const target = session || playerSession;
  const canCast = !!(target && target.streamUrl);
  playerCastNowBtn.hidden = !canCast;
  playerCastNowBtn.replaceChildren();
  if (!canCast) {
    playerCastNowBtn.disabled = false;
    playerCastNowBtn.classList.remove('is-busy');
    playerCastNowBtn.removeAttribute('aria-busy');
    return;
  }
  const busy = !!target.castSwitching;
  playerCastNowBtn.disabled = busy;
  playerCastNowBtn.classList.toggle('is-busy', busy);
  if (busy) playerCastNowBtn.setAttribute('aria-busy', 'true');
  else playerCastNowBtn.removeAttribute('aria-busy');
  playerCastNowBtn.append(svgIcon(busy ? 'loader' : 'cast'), el('span', { text: busy ? 'Caster …' : 'Cast nå' }));
  playerCastNowBtn.setAttribute('aria-label', `Cast nå: ${target.title}`);
}

function markPlayerReady(session) {
  if (!session || playerSession !== session || !playerOpen || session.phase === 'error') return;
  session.ready = true;
  if (session.watchdog) {
    window.clearTimeout(session.watchdog);
    session.watchdog = null;
  }
  playerLoading.hidden = true;
  if (session.phase !== 'ready') {
    session.phase = 'ready';
    paintPlayerMeta();
  }
}

function handlePlayerFatal(session) {
  if (!session || playerSession !== session || !playerOpen || session.phase === 'error') return;
  showPlayerMessage(session, playerGenericError(session), true);
}

function showPlayerMessage(session, message, retryable = true) {
  if (session) {
    session.phase = 'error';
    cleanupPlayerElement(session);
  } else {
    cleanupPlayerElement(playerSession);
  }
  playerLoading.hidden = true;
  playerMessage.hidden = false;
  playerStage.classList.add('has-message');
  playerMessageTitle.textContent = 'Kan ikke spille av';
  playerMessageText.textContent = str(message) || PLAYER_ERROR_GENERIC;
  playerRetryBtn.hidden = retryable === false;
  updatePlayerLinks(session || playerSession);
  paintPlayerMeta();
}

function waitForVideoJsElements() {
  return new Promise((resolve, reject) => {
    if (typeof window.customElements === 'undefined' || typeof customElements.whenDefined !== 'function') {
      reject(new Error('unsupported'));
      return;
    }
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('timeout'));
    }, 10000);
    const core = Promise.all(['video-player', 'video-skin', 'hlsjs-video'].map((name) => customElements.whenDefined(name)));
    // Google Cast-utvidelsen er valgfri: spilleren skal fortsatt virke hvis den ikke er definert.
    const castWait = customElements.get('google-cast')
      ? Promise.resolve()
      : Promise.race([
          customElements.whenDefined('google-cast').catch(() => {}),
          new Promise((done) => window.setTimeout(done, 1200)),
        ]);
    Promise.all([core, castWait])
      .then(() => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve();
      })
      .catch((error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(error);
      });
  });
}

function mediaTargetOf(mediaEl) {
  if (!mediaEl) return null;
  try {
    if (mediaEl.target) return mediaEl.target;
    if (typeof mediaEl.querySelector === 'function') return mediaEl.querySelector('video');
  } catch {
    // ignorer
  }
  return null;
}

function subtitleTrackInfo(mediaEl) {
  const target = mediaTargetOf(mediaEl);
  const list = target && target.textTracks ? target.textTracks : null;
  if (!list) return { list: null, tracks: [] };
  const tracks = [];
  for (let index = 0; index < list.length; index += 1) {
    const track = list[index];
    if (!track) continue;
    const kind = str(track.kind).toLowerCase();
    if (kind === 'subtitles' || kind === 'captions') tracks.push(track);
  }
  return { list, tracks };
}

function normalizeTrackLabel(track) {
  return str(track && track.label).trim().toLowerCase();
}

function isSparseNorwegianTrack(track) {
  const label = normalizeTrackLabel(track);
  return label.includes('annet språk') || label.includes('annet sprak') || label.includes('kun ved');
}

function findFullNorwegianTrack(tracks) {
  const usable = (Array.isArray(tracks) ? tracks : []).filter(Boolean);
  const exact = usable.find((track) => normalizeTrackLabel(track) === 'norsk' && !isSparseNorwegianTrack(track));
  if (exact) return exact;
  return usable.find((track) => normalizeTrackLabel(track).startsWith('norsk') && !isSparseNorwegianTrack(track)) || null;
}

function pickPreferredSubtitleTrack(tracks) {
  const usable = (Array.isArray(tracks) ? tracks : []).filter(Boolean);
  if (!usable.length) return null;
  const fullNorsk = findFullNorwegianTrack(usable);
  if (fullNorsk) return fullNorsk;
  const norwegianLanguage = usable.find((track) => {
    const language = str(track.language).trim().toLowerCase();
    return language.startsWith('nb') || language.startsWith('no');
  });
  if (norwegianLanguage) return norwegianLanguage;
  return usable[0] || null;
}

function stopSubtitleSelection(session) {
  if (!session) return;
  if (session.subsTimer) {
    window.clearTimeout(session.subsTimer);
    session.subsTimer = null;
  }
  if (session.subsTracks && session.subsOnAdd) {
    try {
      session.subsTracks.removeEventListener('addtrack', session.subsOnAdd);
    } catch {
      // ignorer
    }
  }
  session.subsTracks = null;
  session.subsOnAdd = null;
  session.subsEnded = true;
}

function attachSubtitleTrackListener(session, list) {
  if (!session || !list || session.subsTracks === list || typeof list.addEventListener !== 'function') return;
  if (session.subsTracks && session.subsOnAdd) {
    try {
      session.subsTracks.removeEventListener('addtrack', session.subsOnAdd);
    } catch {
      // ignorer
    }
  }
  session.subsTracks = list;
  session.subsOnAdd = () => {
    if (playerSession !== session || !playerOpen || session.subsApplied || session.subsEnded) return;
    tryApplyDefaultSubtitleTrack(session);
  };
  try {
    list.addEventListener('addtrack', session.subsOnAdd);
  } catch {
    // ignorer
  }
}

function applySubtitleTrackChoice(session, tracks, chosen) {
  if (!session || !chosen) return false;
  for (const track of tracks) {
    try {
      track.mode = track === chosen ? 'showing' : 'disabled';
    } catch {
      // ignorer
    }
  }
  session.subsApplied = true;
  session.subsChosenLabel = str(chosen.label).trim();
  stopSubtitleSelection(session);
  return true;
}

function tryApplyDefaultSubtitleTrack(session, options = {}) {
  if (!session || session !== playerSession || !playerOpen || session.subsApplied || session.subsEnded) return false;
  const info = subtitleTrackInfo(session.mediaEl);
  if (info.list) attachSubtitleTrackListener(session, info.list);
  if (!info.tracks.length) return false;

  const now = Date.now();
  if (!session.subsFirstTrackAt) session.subsFirstTrackAt = now;
  const elapsedSinceFirstTrack = now - session.subsFirstTrackAt;
  // hls.js legger til tekstsporene asynkront og i flere omganger. Vent litt så alle
  // sporene (både «Norsk» og «Norsk – kun ved annet språk») er på plass før valget låses.
  if (elapsedSinceFirstTrack < SUBTITLE_STABILIZE_MS && options.final !== true) return false;
  const fullNorsk = findFullNorwegianTrack(info.tracks);
  const waitedLongEnough = elapsedSinceFirstTrack >= SUBTITLE_FALLBACK_GRACE_MS
    || (now - session.subsStartedAt) >= SUBTITLE_FALLBACK_LATEST_MS;
  if (!fullNorsk && !waitedLongEnough && options.final !== true) return false;
  const chosen = fullNorsk || pickPreferredSubtitleTrack(info.tracks);
  return applySubtitleTrackChoice(session, info.tracks, chosen);
}

// Velger fullt norsk tekstspor én gang per avspilling. Etterpå respekteres brukerens valg i Video.js-menyen.
function setupSubtitleSelection(session, mediaEl) {
  stopSubtitleSelection(session);
  session.mediaEl = mediaEl;
  session.subsApplied = false;
  session.subsChosenLabel = null;
  session.subsStartedAt = Date.now();
  session.subsFirstTrackAt = 0;
  session.subsEnded = false;

  const tick = () => {
    session.subsTimer = null;
    if (playerSession !== session || !playerOpen || session.subsApplied || session.subsEnded) return;
    if (tryApplyDefaultSubtitleTrack(session)) return;
    if (session.subsEnded) return;
    if (Date.now() - session.subsStartedAt >= SUBTITLE_RETRY_LIMIT_MS) {
      tryApplyDefaultSubtitleTrack(session, { final: true });
      if (!session.subsApplied) stopSubtitleSelection(session);
      return;
    }
    session.subsTimer = window.setTimeout(tick, 250);
  };
  tick();
}

const CAPTION_OVERLAY_CSS = `
.nrk-caption-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: max(18px, 4.5%);
  z-index: 35;
  display: none;
  justify-content: center;
  box-sizing: border-box;
  padding: 0 16px env(safe-area-inset-bottom, 0px);
  pointer-events: none;
  text-align: center;
  font-family: var(--media-font-family, "Inter Variable", Inter, ui-sans-serif, system-ui, sans-serif);
  font-size: 16px;
  font-size: clamp(15px, 2.4cqw, 26px);
  font-weight: 500;
  line-height: 1.35;
  color: #fff;
}
.nrk-caption-overlay.is-visible {
  display: flex;
}
.nrk-caption-overlay .nrk-caption-text {
  display: inline-block;
  max-width: min(92%, 920px);
  padding: 5px 12px 6px;
  border-radius: 8px;
  background: rgba(8, 8, 10, 0.72);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.media-container[data-controls-visible] .nrk-caption-overlay {
  bottom: calc(52px + env(safe-area-inset-bottom, 0px));
}
@container media-root (min-width: 641px) {
  .media-container[data-controls-visible] .nrk-caption-overlay {
    bottom: calc(82px + env(safe-area-inset-bottom, 0px));
  }
}
:host(.is-mini) media-controls,
:host(.is-mini) media-title {
  display: none !important;
}
`;

function stopCaptionOverlay(session) {
  if (!session) return;
  if (session.captionRaf) {
    try {
      window.cancelAnimationFrame(session.captionRaf);
    } catch {
      // ignorer
    }
    session.captionRaf = null;
  }
  for (const key of ['captionOverlay', 'captionStyle', 'captionHideStyle']) {
    const node = session[key];
    if (node && node.isConnected) {
      try {
        node.remove();
      } catch {
        // ignorer
      }
    }
    session[key] = null;
  }
  session.captionTextEl = null;
}

function captionOverlayTextFor(mediaEl) {
  const target = mediaTargetOf(mediaEl);
  if (!target || !target.textTracks) return '';
  const parts = [];
  for (let index = 0; index < target.textTracks.length; index += 1) {
    const track = target.textTracks[index];
    if (!track) continue;
    const kind = str(track.kind).toLowerCase();
    if (kind !== 'subtitles' && kind !== 'captions') continue;
    if (track.mode !== 'showing') continue;
    const cues = track.activeCues;
    if (!cues || !cues.length) continue;
    for (let cueIndex = 0; cueIndex < cues.length; cueIndex += 1) {
      const text = str(cues[cueIndex] && cues[cueIndex].text).trim();
      if (text) parts.push(text);
    }
  }
  return parts.join('\n');
}

function updateCaptionOverlay(session) {
  const overlay = session && session.captionOverlay;
  const textEl = session && session.captionTextEl;
  if (!overlay || !textEl) return;
  const text = captionOverlayTextFor(session.mediaEl);
  if (textEl.textContent !== text) textEl.textContent = text;
  overlay.classList.toggle('is-visible', text.length > 0);
}

// Egen tekstoverlegg inne i mediebeholderen (følger med i fullskjerm), over Video.js-kontrollene.
// Den natives tekstrendringen skjules i hlsjs-video sin shadow root for å unngå duplikater.
function setupCaptionOverlay(session, mediaEl) {
  stopCaptionOverlay(session);
  const skin = session.skinEl;
  const shadow = skin && skin.shadowRoot ? skin.shadowRoot : null;
  const container = shadow ? shadow.querySelector('media-container') : null;
  if (!container) return;

  const style = document.createElement('style');
  style.setAttribute('data-nrk-captions', 'overlay');
  style.textContent = CAPTION_OVERLAY_CSS;
  shadow.appendChild(style);

  const overlay = document.createElement('div');
  overlay.className = 'nrk-caption-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  const textEl = document.createElement('span');
  textEl.className = 'nrk-caption-text';
  overlay.appendChild(textEl);
  container.appendChild(overlay);

  session.captionOverlay = overlay;
  session.captionTextEl = textEl;
  session.captionStyle = style;

  const mediaShadow = mediaEl && mediaEl.shadowRoot ? mediaEl.shadowRoot : null;
  if (mediaShadow) {
    const hideStyle = document.createElement('style');
    hideStyle.setAttribute('data-nrk-captions', 'native-hide');
    // Chromium skjuler den innebygde teksten i ::-webkit-media-text-track-container.
    // Firefox har ikke den pseudo-elementet, så der skjules selve cue-tegningen med ::cue.
    hideStyle.textContent = `
      video::-webkit-media-text-track-container { display: none !important; opacity: 0 !important; }
      video::cue {
        color: transparent !important;
        background: transparent !important;
        text-shadow: none !important;
        opacity: 0 !important;
      }
    `;
    mediaShadow.appendChild(hideStyle);
    session.captionHideStyle = hideStyle;
  }

  updateCaptionOverlay(session);
  const loop = () => {
    session.captionRaf = null;
    if (playerSession !== session || !playerOpen) return;
    updateCaptionOverlay(session);
    session.captionRaf = window.requestAnimationFrame(loop);
  };
  session.captionRaf = window.requestAnimationFrame(loop);
}

function applyCastElement(castEl, session, streamUrl) {
  if (!castEl || !session) return;
  const isLive = session.live === true;
  const contentTitle = isLive ? `${session.title} · Direkte` : session.title;
  castEl.setAttribute('content-title', contentTitle);
  if (session.poster) castEl.setAttribute('poster', session.poster);
  castEl.setAttribute('src', streamUrl);
  castEl.setAttribute('content-type', 'application/x-mpegURL');
  if (isLive) castEl.setAttribute('stream-type', 'live');
  else castEl.removeAttribute('stream-type');

  // Speil også til JS-egenskapene når utvidelsen er registrert (eksplisitt Cast-URL, ikke blob/currentSrc).
  if (typeof customElements !== 'undefined' && customElements.get('google-cast')) {
    try {
      castEl.src = streamUrl;
      castEl.contentType = 'application/x-mpegURL';
      castEl.contentTitle = contentTitle;
      if (session.poster) castEl.poster = session.poster;
      if (isLive) castEl.streamType = 'live';
    } catch {
      // attributtene over er nok hvis egenskapene ikke finnes
    }
  }
}

async function mountVideoJsPlayer(session, streamUrl) {
  if (playerSession !== session || !playerOpen) return;
  try {
    await waitForVideoJsElements();
  } catch {
    if (playerSession === session && playerOpen) showPlayerMessage(session, playerGenericError(session), true);
    return;
  }
  if (playerSession !== session || !playerOpen || session.phase === 'error') return;

  // Video.js v10 custom elements. Subtitles come from the HLS manifest; no manual <track> elements.
  const playerEl = document.createElement('video-player');
  if (session.poster) playerEl.setAttribute('poster', session.poster);
  const skinEl = document.createElement('video-skin');
  skinEl.setAttribute('style', VIDEOJS_SKIN_STYLE);
  const mediaEl = document.createElement('hlsjs-video');
  mediaEl.setAttribute('src', streamUrl);
  mediaEl.setAttribute('playsinline', '');
  mediaEl.setAttribute('autoplay', '');
  if (session.live) mediaEl.setAttribute('stream-type', 'live');
  skinEl.appendChild(mediaEl);

  session.playerEl = playerEl;
  session.skinEl = skinEl;
  session.mediaEl = mediaEl;
  session.errorHandled = false;

  const onReady = () => {
    markPlayerReady(session);
    if (playerSession === session && playerOpen) tryApplyDefaultSubtitleTrack(session);
  };
  for (const eventName of ['loadedmetadata', 'canplay', 'playing']) {
    mediaEl.addEventListener(eventName, onReady);
  }

  const onFatal = (event) => {
    if (session.errorHandled || playerSession !== session || !playerOpen) return;
    session.errorHandled = true;
    let detail = '';
    try {
      detail = (mediaEl.error && mediaEl.error.message)
        || (playerEl.error && playerEl.error.message)
        || (event && event.detail && event.detail.message)
        || '';
    } catch {
      detail = '';
    }
    session.playerError = detail;
    handlePlayerFatal(session);
  };
  mediaEl.addEventListener('error', onFatal);
  playerEl.addEventListener('error', onFatal);

  // Google Cast-utvidelsen: eksplisitt ekstern HLS-URL slik at Cast-enheten kan hente strømmen direkte.
  const castEl = document.createElement('google-cast');
  session.castEl = castEl;
  applyCastElement(castEl, session, streamUrl);
  playerEl.append(skinEl, castEl);
  skinEl.classList.toggle('is-mini', playerMini);

  playerMount.replaceChildren(playerEl);
  setupSubtitleSelection(session, mediaEl);
  setupCaptionOverlay(session, mediaEl);
  setupCastButtonIntercept(session, skinEl);
  bindPlayerVideoEvents(session, mediaEl);
  session.phase = 'loading';
  playerLoading.hidden = false;
  playerLoadingText.textContent = session.live ? 'Kobler til direktesending …' : 'Laster avspilling …';
  playerMessage.hidden = true;
  playerStage.classList.remove('has-message');

  session.watchdog = window.setTimeout(() => {
    session.watchdog = null;
    if (playerSession !== session || !playerOpen || session.phase === 'error') return;
    if (session.ready || playerLoading.hidden) return;
    try {
      const storeError = playerEl.store && playerEl.store.state && playerEl.store.state.error;
      if (storeError && (storeError.message || storeError.name)) session.playerError = storeError.message || storeError.name;
    } catch {
      // ignorer
    }
    handlePlayerFatal(session);
  }, 30000);

  // Autoplay unmuted after a user gesture. If the browser blocks it, the Video.js skin shows its own play button.
  const markReadyIfBlocked = () => {
    if (playerSession !== session || !playerOpen || session.phase === 'error') return;
    session.ready = true;
    playerLoading.hidden = true;
    if (session.phase !== 'ready') {
      session.phase = 'ready';
      paintPlayerMeta();
    }
  };
  try {
    const playResult = mediaEl.play();
    if (playResult && typeof playResult.then === 'function') {
      playResult.then(() => markPlayerReady(session)).catch(() => markReadyIfBlocked());
    }
  } catch {
    markReadyIfBlocked();
  }
}

async function loadPlayback(session) {
  if (!session || playerSession !== session || !playerOpen) return;
  if (session.abort) {
    try {
      session.abort.abort();
    } catch {
      // ignorer
    }
  }
  cleanupPlayerElement(session);
  const controller = new AbortController();
  session.abort = controller;
  session.phase = 'loading';
  session.playback = null;
  session.subtitleLabels = [];
  session.durationText = null;
  session.streamUrl = null;
  session.castSwitching = false;
  session.errorHandled = false;
  session.ready = false;
  session.playerError = null;
  session.startApplied = false;
  session.videoBound = false;
  session.videoEl = null;
  session.lastProgressSaveAt = 0;

  playerMount.replaceChildren();
  playerLoading.hidden = false;
  playerLoadingText.textContent = session.live ? 'Kobler til direktesending …' : 'Laster avspilling …';
  playerMessage.hidden = true;
  playerStage.classList.remove('has-message');
  paintPlayerMeta();
  updatePlayerQueueButton(session);

  const endpoint = session.live
    ? '/api/live/playback/' + encodeURIComponent(session.liveChannelId)
    : '/api/playback/' + encodeURIComponent(session.programId);

  try {
    const data = await api(endpoint, { signal: controller.signal });
    if (playerSession !== session || !playerOpen) return;
    session.playback = data;

    if (data.playable === false) {
      if (session.live) {
        const reason = str(data.reason).toLowerCase();
        let message = LIVE_ERROR_UNAVAILABLE;
        if (/geo|region|block|vpn|utenfor|posisjon/.test(reason)) message = LIVE_ERROR_GEO;
        else if (/offline|not.?live|sender ikke|ended|slutt|ikke.?send/.test(reason)) message = LIVE_ERROR_OFFLINE;
        showPlayerMessage(session, message, true);
        return;
      }
      const reason = str(data.reason).toLowerCase();
      const geoLike = !reason || /block|vpn|geo|region|tilgjeng|unavailable|rights/.test(reason);
      showPlayerMessage(session, geoLike ? PLAYER_ERROR_GEO : 'Avspilling er ikke tilgjengelig for dette innholdet akkurat nå.', true);
      return;
    }

    const streamUrl = safeHttpUrl(data.streamUrl);
    if (!streamUrl) {
      showPlayerMessage(session, playerGenericError(session), true);
      return;
    }
    session.streamUrl = streamUrl;
    paintPlayerCastNowButton(session);

    const subtitles = Array.isArray(data.subtitles) ? data.subtitles : [];
    session.subtitleLabels = subtitles
      .filter(isPlainObject)
      .map((sub, index) => str(sub.label).trim() || str(sub.language).trim() || `Tekst ${index + 1}`)
      .filter(Boolean);
    session.durationText = session.live ? null : formatIsoDuration(data.duration);
    paintPlayerMeta();
    await mountVideoJsPlayer(session, streamUrl);
  } catch (error) {
    if (error && error.name === 'AbortError') return;
    if (playerSession !== session || !playerOpen) return;
    showPlayerMessage(session, playerGenericError(session), true);
  }
}

function sessionVideoEl(session) {
  return session && session.mediaEl ? mediaTargetOf(session.mediaEl) : null;
}

function updateMiniPlayerControls(session) {
  if (!playerMiniPlayBtn) return;
  const active = session && session === playerSession ? session : null;
  const video = active ? sessionVideoEl(active) : null;
  const paused = !video || video.paused || video.ended;
  playerMiniPlayBtn.replaceChildren(svgIcon(paused ? 'play' : 'pause'));
  playerMiniPlayBtn.setAttribute('aria-label', paused ? 'Spill av i minispilleren' : 'Pause minispilleren');
  playerMiniPlayBtn.title = paused ? 'Spill av' : 'Pause';
}

function toggleMiniPlayerPlayback() {
  const session = playerSession;
  if (!playerOpen || !session) return;
  const video = sessionVideoEl(session);
  if (!video) return;
  if (video.paused || video.ended) {
    try {
      const result = video.play();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // ignorer
    }
  } else {
    try { video.pause(); } catch { /* ignorer */ }
  }
  updateMiniPlayerControls(session);
}

function nextEpisodeForSession(session) {
  if (!session || session.live || !session.isEpisode || !Array.isArray(session.episodeList)) return null;
  const index = Number.isInteger(session.episodeIndex) && session.episodeIndex >= 0
    ? session.episodeIndex
    : session.episodeList.findIndex((item) => str(item && item.id).trim() === session.programId);
  if (index < 0 || index >= session.episodeList.length - 1) return null;
  const next = session.episodeList[index + 1];
  if (!next || !str(next.id).trim()) return null;
  return { ...next, index: index + 1 };
}

function updatePlayerNextButton(session) {
  if (!playerNextBtn) return;
  const next = session && playerSession === session ? nextEpisodeForSession(session) : null;
  playerNextBtn.hidden = !next;
  playerNextBtn.replaceChildren();
  if (!next) {
    playerNextBtn.removeAttribute('aria-label');
    playerNextBtn.removeAttribute('title');
    return;
  }
  const label = str(next.label).trim() || str(next.title).trim() || 'Neste episode';
  playerNextBtn.append(svgIcon('arrowRight'), el('span', { text: 'Neste episode' }));
  playerNextBtn.setAttribute('aria-label', `Neste episode: ${label}`);
  playerNextBtn.title = `Neste episode: ${label}`;
}

function applySessionStartPosition(session) {
  if (!session || session.live || session.startApplied) return;
  const video = sessionVideoEl(session);
  if (!video) return;
  const start = toFiniteNumber(session.startAt) ?? 0;
  if (start <= 1) {
    session.startApplied = true;
    return;
  }
  const duration = toFiniteNumber(video.duration);
  if (duration === null || duration <= 0) return;
  if (start >= duration - 1) {
    session.startApplied = true;
    return;
  }
  if (video.readyState < 1) return;
  try {
    video.currentTime = start;
    session.startApplied = true;
    session.lastProgressSaveAt = Date.now();
    if (video.paused) {
      const result = video.play();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    }
    showToast(`Fortsetter fra ${formatDuration(start) || 'lagret posisjon'}`, 'info');
  } catch {
    // Prøv igjen ved neste metadata-hendelse.
  }
}

function bindPlayerVideoEvents(session, mediaEl) {
  if (!session || session.videoBound) return;
  const video = mediaTargetOf(mediaEl);
  if (!video) return;
  session.videoBound = true;
  session.videoEl = video;
  const onTime = () => {
    if (playerSession !== session) return;
    const now = Date.now();
    if (now - (session.lastProgressSaveAt || 0) < WATCH_SAVE_INTERVAL_MS) return;
    rememberSessionProgress(session);
  };
  const onPause = () => {
    if (playerSession !== session) return;
    rememberSessionProgress(session);
    updateMiniPlayerControls(session);
  };
  const onPlay = () => updateMiniPlayerControls(session);
  const onEnded = () => {
    updateMiniPlayerControls(session);
    handleSessionEnded(session);
  };
  const onSeeked = () => {
    if (playerSession !== session) return;
    rememberSessionProgress(session);
  };
  const onReady = () => {
    applySessionStartPosition(session);
    updateMiniPlayerControls(session);
  };
  video.addEventListener('timeupdate', onTime);
  video.addEventListener('pause', onPause);
  video.addEventListener('play', onPlay);
  video.addEventListener('playing', onPlay);
  video.addEventListener('ended', onEnded);
  video.addEventListener('seeked', onSeeked);
  video.addEventListener('loadedmetadata', onReady);
  video.addEventListener('canplay', onReady);
  video.addEventListener('durationchange', onReady);
  session.progressCleanup = () => {
    video.removeEventListener('timeupdate', onTime);
    video.removeEventListener('pause', onPause);
    video.removeEventListener('play', onPlay);
    video.removeEventListener('playing', onPlay);
    video.removeEventListener('ended', onEnded);
    video.removeEventListener('seeked', onSeeked);
    video.removeEventListener('loadedmetadata', onReady);
    video.removeEventListener('canplay', onReady);
    video.removeEventListener('durationchange', onReady);
  };
  applySessionStartPosition(session);
  updateMiniPlayerControls(session);
}

function handleSessionEnded(session) {
  if (!session || session !== playerSession || !playerOpen) return;
  session.progressCompleted = true;
  rememberSessionProgress(session, { completed: true });
  refreshContinueWatchingShelf();
  refreshEpisodeProgressMarkers();
  refreshResumeButtons();
  updatePlayerNextButton(session);
  announce('Avspillingen er ferdig.');
  const next = nextEpisodeForSession(session);
  if (next && state.settings.autoplayNext !== false) {
    if (session.autoNextTimer) window.clearTimeout(session.autoNextTimer);
    session.autoNextTimer = window.setTimeout(() => {
      session.autoNextTimer = null;
      if (playerSession !== session || !playerOpen) return;
      playNextEpisode(session, { auto: true });
    }, 700);
  }
}

function playNextEpisode(session, options = {}) {
  if (!session || session !== playerSession || !playerOpen) return false;
  const next = nextEpisodeForSession(session);
  if (!next) return false;
  if (session.autoNextTimer) {
    window.clearTimeout(session.autoNextTimer);
    session.autoNextTimer = null;
  }
  rememberSessionProgress(session, { completed: options.completed === true || options.auto === true });
  const seriesTitle = str(session.seriesTitle).trim()
    || (session.detail && session.detail.card && str(session.detail.card.title).trim())
    || 'Serie';
  const groupLabel = next.groupLabel ? ` · ${next.groupLabel}` : '';
  const queueItem = {
    url: str(next.url).trim(),
    title: `${seriesTitle} – ${next.title}`,
    series: seriesTitle,
    kind: next.kind || 'episode',
  };
  openPlayer({
    programId: next.id,
    title: str(next.label).trim() || next.title,
    kicker: `${seriesTitle}${groupLabel}`,
    fallbackUrl: next.url,
    poster: session.poster,
    queueItem,
    detail: session.detail,
    seriesId: session.seriesId,
    seriesTitle,
    episodeId: next.id,
    episodeTitle: next.title,
    episodeList: session.episodeList,
    episodeIndex: next.index,
    presentation: playerMini ? 'mini' : undefined,
  });
  if (options.auto) announce(`Starter neste episode: ${next.label || next.title}`);
  else showToast(`Neste episode: ${next.label || next.title}`, 'info');
  return true;
}

async function loadPlayerSeriesContext(session) {
  if (!session || session.live || !session.isEpisode || session.seriesLoading || Array.isArray(session.episodeList)) return;
  session.seriesLoading = true;
  try {
    let seriesId = str(session.seriesId).trim();
    let seriesTitle = str(session.seriesTitle).trim();
    if (!seriesId) {
      const info = await fetchProgramSeriesInfo(session.programId);
      if (playerSession !== session || !playerOpen) return;
      if (info) {
        seriesId = str(info.seriesId).trim();
        seriesTitle = seriesTitle || str(info.title).trim();
        session.seriesId = seriesId || null;
        session.seriesTitle = seriesTitle || null;
      }
    }
    if (!seriesId) return;
    const data = await api('/api/series/' + encodeURIComponent(seriesId));
    if (playerSession !== session || !playerOpen) return;
    const normalized = normalizeSeriesData(data, { title: seriesTitle, image: session.poster });
    const list = flattenSeriesEpisodes(normalized);
    session.episodeList = list;
    session.episodeIndex = list.findIndex((item) => str(item.id).trim() === session.programId);
    if (!session.seriesTitle && normalized.title) session.seriesTitle = normalized.title;
    updatePlayerNextButton(session);
  } catch (error) {
    if (error && error.name === 'AbortError') return;
  } finally {
    session.seriesLoading = false;
  }
}

function setPlayerPresentation(mode) {
  const target = mode === 'page' ? 'page' : mode === 'mini' ? 'mini' : 'popup';
  playerInline = target === 'page';
  playerMini = target === 'mini';
  document.body.classList.toggle('has-mini-player', playerMini);
  if (playerSession && playerSession.skinEl) {
    playerSession.skinEl.classList.toggle('is-mini', playerMini);
  }
  if (inlinePlayerBack) inlinePlayerBack.hidden = target !== 'page';
  if (target === 'popup') {
    if (viewEl) viewEl.hidden = false;
    if (inlinePlayerHost) {
      inlinePlayerHost.hidden = true;
      inlinePlayerHost.classList.remove('is-mini-mode');
    }
    if (playerDialog.parentElement !== playerOverlay) playerOverlay.appendChild(playerDialog);
    playerDialog.classList.remove('is-inline', 'is-mini');
    playerDialog.setAttribute('role', 'dialog');
    playerDialog.setAttribute('aria-modal', 'true');
    playerOverlay.hidden = false;
    void playerOverlay.offsetWidth;
    playerOverlay.classList.add('is-open');
    updateMiniPlayerControls(playerSession);
    return;
  }
  playerOverlay.classList.remove('is-open');
  playerOverlay.hidden = true;
  if (inlinePlayerHost && playerDialog.parentElement !== inlinePlayerHost) {
    inlinePlayerHost.appendChild(playerDialog);
  }
  if (inlinePlayerHost) {
    inlinePlayerHost.hidden = false;
    inlinePlayerHost.classList.toggle('is-mini-mode', target === 'mini');
  }
  if (target === 'page') {
    if (viewEl) viewEl.hidden = true;
    playerDialog.classList.add('is-inline');
    playerDialog.classList.remove('is-mini');
  } else {
    if (viewEl) viewEl.hidden = false;
    playerDialog.classList.remove('is-inline');
    playerDialog.classList.add('is-mini');
  }
  playerDialog.setAttribute('role', 'region');
  playerDialog.removeAttribute('aria-modal');
  updateMiniPlayerControls(playerSession);
}

function minimizePlayer(options = {}) {
  if (!playerOpen || !playerInline) return false;
  rememberSessionProgress(playerSession, { force: true });
  setPlayerPresentation('mini');
  syncOverlayState();
  if (viewEl) viewEl.hidden = false;
  if (options.restoreScroll !== false && window.scrollY !== playerReturnScrollY) {
    window.scrollTo(0, playerReturnScrollY);
  }
  refreshContinueWatchingShelf();
  refreshEpisodeProgressMarkers();
  refreshResumeButtons();
  scheduleHeroTimer();
  updateMiniPlayerControls(playerSession);
  if (options.restoreFocus !== false) {
    const focusTarget = playerReturnFocus && playerReturnFocus.isConnected ? playerReturnFocus : null;
    if (focusTarget) focusElement(focusTarget);
    else focusElement(playerMiniPlayBtn || playerDialog);
  }
  return true;
}

function expandPlayerFromMini() {
  if (!playerOpen || !playerMini) return;
  const targetMode = state.settings.playerMode === 'popup' ? 'popup' : 'page';
  setPlayerPresentation(targetMode);
  syncOverlayState();
  if (targetMode === 'page') {
    stopHeroTimer();
    if (viewEl) viewEl.hidden = true;
    window.requestAnimationFrame(() => {
      if (playerOpen && playerInline) window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    });
    focusElement(playerDialog);
  } else {
    focusElement(playerClose);
  }
}

function openPlayer(options) {
  const opts = isPlainObject(options) ? options : {};
  const liveChannelId = str(opts.liveChannelId).trim();
  const live = liveChannelId.length > 0;
  const id = live ? liveChannelId : str(opts.programId).trim();
  if (!id) {
    showToast(live ? 'Fant ikke direktesendingen.' : 'Fant ikke avspillings-ID for dette innholdet.', 'error');
    return;
  }
  if (drawerOpen) closeDrawer({ restoreFocus: false, instant: true });
  if (settingsOpen) closeSettings({ restoreFocus: false, instant: true });

  if (playerSession) {
    rememberSessionProgress(playerSession, { force: true });
    if (playerSession.abort) {
      try {
        playerSession.abort.abort();
      } catch {
        // ignorer
      }
    }
    cleanupPlayerElement(playerSession);
  }

  if (!playerOpen) {
    const active = document.activeElement;
    playerReturnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
    playerReturnScrollY = window.scrollY || window.pageYOffset || 0;
    stopHeroTimer();
    playerOpen = true;
  }

  const title = str(opts.title).trim() || (live ? 'Direktesending' : 'Avspilling');
  const kicker = str(opts.kicker).trim() || (live ? 'Direkte' : 'Avspilling');
  const isTrailer = !live && (/^trailer$/i.test(kicker) || /(?:^|\s)[–-]\s*trailer$/i.test(title));
  const queueItem = live ? null : (isPlainObject(opts.queueItem) ? opts.queueItem : null);
  const detailTarget = live ? null : normalizeCastDetailTarget(opts.detail);
  let seriesId = !live && !isTrailer ? str(opts.seriesId).trim() : '';
  let seriesTitle = !live && !isTrailer ? str(opts.seriesTitle).trim() : '';
  if (!seriesId && !live && !isTrailer && detailTarget && detailTarget.kind === 'series') {
    seriesId = str(detailTarget.id).trim();
    if (!seriesTitle) seriesTitle = str(detailTarget.card && detailTarget.card.title).trim();
  }
  const queueKind = str(queueItem && queueItem.kind).trim().toLowerCase();
  const isEpisode = !live && !isTrailer && !!(
    opts.episodeId
    || queueKind === 'episode'
    || queueKind === 'instalment'
    || /episode/i.test(kicker)
    || (seriesId && (opts.episodeTitle || opts.episodeId))
  );
  let episodeList = null;
  if (isEpisode && Array.isArray(opts.episodeList)) {
    episodeList = opts.episodeList
      .filter((item) => isPlainObject(item) && str(item.id).trim())
      .map((item) => ({
        id: str(item.id).trim(),
        title: str(item.title).trim(),
        label: str(item.label).trim(),
        number: str(item.number).trim(),
        subtitle: str(item.subtitle).trim(),
        duration: str(item.duration).trim(),
        url: str(item.url).trim(),
        kind: item.kind === 'instalment' ? 'instalment' : 'episode',
        groupLabel: str(item.groupLabel).trim(),
      }));
    if (!episodeList.length) episodeList = null;
  }
  let episodeIndex = Number.isInteger(opts.episodeIndex) ? opts.episodeIndex : -1;
  if (episodeList && episodeIndex < 0) episodeIndex = episodeList.findIndex((item) => item.id === id);
  const startOption = toFiniteNumber(opts.startAt);
  const startAt = live || isTrailer
    ? 0
    : (startOption !== null ? Math.max(0, startOption) : savedResumeSeconds(id));

  playerSeq += 1;
  const session = {
    token: playerSeq,
    live,
    liveChannelId: live ? liveChannelId : null,
    liveNow: live ? normalizeLiveNow(opts.liveNow) : null,
    programId: id,
    title,
    kicker,
    fallbackUrl: safeHttpUrl(opts.fallbackUrl),
    poster: safeHttpUrl(opts.poster),
    queueItem,
    detail: detailTarget,
    isTrailer,
    isEpisode,
    seriesId: isEpisode ? (seriesId || null) : null,
    seriesTitle: isEpisode ? (seriesTitle || null) : null,
    episodeId: isEpisode ? id : null,
    episodeTitle: isEpisode ? (str(opts.episodeTitle).trim() || title) : null,
    episodeList,
    episodeIndex,
    seriesLoading: false,
    startAt,
    startApplied: false,
    progressTracked: !live && !isTrailer && !!queueItem,
    progressCompleted: false,
    lastProgressSaveAt: 0,
    videoBound: false,
    videoEl: null,
    progressCleanup: null,
    autoNextTimer: null,
    queued: false,
    queueing: false,
    abort: null,
    phase: 'loading',
    subtitleLabels: [],
    durationText: null,
    playback: null,
    playerEl: null,
    skinEl: null,
    mediaEl: null,
    castEl: null,
    streamUrl: null,
    castSwitching: false,
    castButtonCleanup: null,
    subsTimer: null,
    subsTracks: null,
    subsOnAdd: null,
    subsApplied: false,
    subsStartedAt: 0,
    subsFirstTrackAt: 0,
    subsEnded: false,
    subsChosenLabel: null,
    captionOverlay: null,
    captionTextEl: null,
    captionStyle: null,
    captionHideStyle: null,
    captionRaf: null,
    watchdog: null,
    errorHandled: false,
    ready: false,
    playerError: null,
  };
  playerSession = session;

  playerMount.replaceChildren();
  resetPlayerElements();
  playerKicker.textContent = session.kicker;
  playerTitle.textContent = session.title;
  updatePlayerLinks(session);
  paintPlayerMeta();
  updatePlayerQueueButton(session);
  updatePlayerNextButton(session);
  const requestedPresentation = opts.presentation === 'mini'
    ? 'mini'
    : (state.settings.playerMode === 'page' ? 'page' : 'popup');
  setPlayerPresentation(requestedPresentation);
  if (playerInline && inlinePlayerHost) {
    window.requestAnimationFrame(() => {
      if (!playerOpen || !playerInline) return;
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    });
  }
  syncOverlayState();
  focusElement(playerInline ? playerDialog : playerClose);
  loadPlayback(session);
  if (session.isEpisode && !session.episodeList) loadPlayerSeriesContext(session);
}

function closePlayer(options = {}) {
  if (!playerOpen) return;
  const session = playerSession;
  if (session) rememberSessionProgress(session, { force: true });
  playerOpen = false;
  playerSeq += 1;
  playerSession = null;

  if (session) {
    if (session.abort) {
      try {
        session.abort.abort();
      } catch {
        // ignorer
      }
    }
    cleanupPlayerElement(session);
  }
  const wasInline = playerInline;
  const wasMini = playerMini;
  playerInline = false;
  playerMini = false;
  document.body.classList.remove('has-mini-player');
  if (inlinePlayerHost) {
    inlinePlayerHost.hidden = true;
    inlinePlayerHost.classList.remove('is-mini-mode');
  }
  if (inlinePlayerBack) inlinePlayerBack.hidden = false;
  if (viewEl) viewEl.hidden = false;
  if (playerMount) playerMount.replaceChildren();

  if (wasInline || wasMini) {
    if (playerDialog.parentElement !== playerOverlay) playerOverlay.appendChild(playerDialog);
    playerDialog.classList.remove('is-inline', 'is-mini');
    playerDialog.setAttribute('role', 'dialog');
    playerDialog.setAttribute('aria-modal', 'true');
    resetPlayerElements();
    if (wasInline && options.restoreFocus !== false && window.scrollY !== playerReturnScrollY) {
      window.scrollTo(0, playerReturnScrollY);
    }
  } else {
    playerOverlay.classList.remove('is-open');
    window.setTimeout(() => {
      if (!playerOpen) {
        playerOverlay.hidden = true;
        if (playerMount) playerMount.replaceChildren();
        resetPlayerElements();
      }
    }, prefersReducedMotion() ? 20 : OVERLAY_ANIM_MS);
  }

  syncOverlayState();
  refreshContinueWatchingShelf();
  refreshEpisodeProgressMarkers();
  refreshResumeButtons();

  const returnFocus = options.restoreFocus !== false ? playerReturnFocus : null;
  playerReturnFocus = null;
  if (returnFocus && returnFocus.isConnected) focusElement(returnFocus);

  if (pendingSettingsFocusOutdir) {
    pendingSettingsFocusOutdir = false;
    openSettings({ focusOutdir: true });
  }
  scheduleHeroTimer();
}

async function queuePlayerItem() {
  const session = playerSession;
  if (!session || session.live || !isPlainObject(session.queueItem) || session.queueing || session.queued) return;
  const options = buildOptions();
  if (!options) return;

  const item = session.queueItem;
  session.queueing = true;
  updatePlayerQueueButton(session);

  try {
    const response = await api('/api/jobs', { method: 'POST', body: { items: [item], options } });
    adoptJobsFromResponse(response);
    showToast('1 jobb lagt i kø', 'success');
    if (playerSession === session) {
      session.queueing = false;
      session.queued = true;
      updatePlayerQueueButton(session);
    }
    if (detailState && detailState.type === 'item'
      && str(detailState.result && detailState.result.url).trim() === item.url) {
      markItemQueued(detailState);
    }
  } catch (error) {
    showToast((error && error.message) || 'Kunne ikke legge i kø.', 'error');
    if (playerSession === session) {
      session.queueing = false;
      updatePlayerQueueButton(session);
    }
  }
}

// ------------------------------------------------------------------------
// Hero-kø og queue-hjelpere
// ------------------------------------------------------------------------

function paintHeroQueueButton(button, stateName) {
  if (!button) return;
  button.replaceChildren();
  button.classList.toggle('is-done', stateName === 'done');
  if (stateName === 'busy') {
    button.setAttribute('aria-disabled', 'true');
    button.append(el('span', { class: 'spinner' }), el('span', { text: 'Legger i kø …' }));
  } else if (stateName === 'done') {
    button.setAttribute('aria-disabled', 'true');
    button.append(svgIcon('check'), el('span', { text: 'Lagt i kø' }));
  } else {
    button.removeAttribute('aria-disabled');
    button.append(svgIcon('download'), el('span', { text: 'Legg i kø' }));
  }
}

async function enqueueHeroCard(card, button) {
  if (!button || button.getAttribute('aria-disabled') === 'true') return;
  if (!isValidCard(card) || (card.type !== 'program' && card.type !== 'episode')) return;
  const options = buildOptions();
  if (!options) return;
  const item = buildQueueItemFromCard(card);
  if (!item.url) {
    showToast('Fant ingen nedlastingslenke for dette innslaget.', 'error');
    return;
  }

  paintHeroQueueButton(button, 'busy');
  try {
    const response = await api('/api/jobs', { method: 'POST', body: { items: [item], options } });
    adoptJobsFromResponse(response);
    showToast('1 jobb lagt i kø', 'success');
    if (button.isConnected) {
      paintHeroQueueButton(button, 'done');
      window.setTimeout(() => {
        if (button.isConnected) paintHeroQueueButton(button, 'idle');
      }, 2400);
    }
  } catch (error) {
    showToast((error && error.message) || 'Kunne ikke legge i kø.', 'error');
    if (button.isConnected) paintHeroQueueButton(button, 'idle');
  }
}

// ------------------------------------------------------------------------
// Kø: polling og tilstand
// ------------------------------------------------------------------------

function isJobActive(job) {
  return !!job && ACTIVE_STATUSES.has(job.status);
}

function jobIdOf(job) {
  return job && job.id != null ? String(job.id) : '';
}

function countActiveJobs(jobs) {
  return jobs.reduce((sum, job) => sum + (isJobActive(job) ? 1 : 0), 0);
}

function cleanupTracking() {
  for (const id of Array.from(awaitingCancel)) {
    const job = state.jobs.find((candidate) => jobIdOf(candidate) === id);
    if (!job || !isJobActive(job) || job.cancelRequested === true) awaitingCancel.delete(id);
  }
  for (const id of Array.from(pendingOpen)) {
    const job = state.jobs.find((candidate) => jobIdOf(candidate) === id);
    if (!job || job.status !== 'done') pendingOpen.delete(id);
  }
  for (const id of Array.from(pendingRemove)) {
    if (!state.jobs.some((candidate) => jobIdOf(candidate) === id)) pendingRemove.delete(id);
  }
}

function scheduleNextPoll() {
  if (pollTimer) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (document.hidden || pollBusy) return;
  if (state.queueError) {
    pollTimer = window.setTimeout(() => {
      pollTimer = null;
      pollJobs();
    }, POLL_RETRY_MS);
    return;
  }
  const active = state.queueActive > 0 || state.jobs.some(isJobActive);
  // Ingen aktive jobber: stopp polling helt. Nye avlesninger skjer når skuffen åpnes,
  // vinduet får fokus, fanen blir synlig, eller etter brukerhandlinger.
  if (!state.queueLoaded || !active) return;
  pollTimer = window.setTimeout(() => {
    pollTimer = null;
    pollJobs();
  }, POLL_ACTIVE_MS);
}

function requestPollSoon() {
  if (document.hidden) return;
  if (pollBusy) {
    pollAgain = true;
    return;
  }
  if (pollTimer) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
  pollTimer = window.setTimeout(() => {
    pollTimer = null;
    pollJobs();
  }, 0);
}

function afterQueueChange() {
  if (pollBusy) pollAgain = true;
  else scheduleNextPoll();
}

async function pollJobs(options = {}) {
  const force = options.force === true;
  if (document.hidden && !force) return;
  if (pollBusy) {
    pollAgain = true;
    return;
  }
  if (pollTimer) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }

  pollBusy = true;
  const epochAtStart = queueEpoch;

  try {
    const data = await api('/api/jobs');
    if (epochAtStart !== queueEpoch) {
      pollAgain = true;
    } else {
      state.jobs = Array.isArray(data.jobs) ? data.jobs.filter(isPlainObject) : [];
      const active = toFiniteNumber(data.active);
      state.queueActive = active !== null ? Math.max(0, Math.round(active)) : countActiveJobs(state.jobs);
      state.queueLoaded = true;
      state.queueError = null;
      cleanupTracking();
      renderQueue();
    }
  } catch (error) {
    if (epochAtStart === queueEpoch) {
      state.queueLoaded = true;
      state.queueError = (error && error.message) || 'Får ikke kontakt med tjenesten.';
      cleanupTracking();
      renderQueue();
    } else {
      pollAgain = true;
    }
  } finally {
    pollBusy = false;
    if (pollAgain) {
      pollAgain = false;
      if (!document.hidden || force) {
        if (pollTimer) window.clearTimeout(pollTimer);
        pollTimer = window.setTimeout(() => {
          pollTimer = null;
          pollJobs();
        }, 0);
      } else {
        scheduleNextPoll();
      }
    } else {
      scheduleNextPoll();
    }
  }
}

function adoptJobsFromResponse(response) {
  if (response && Array.isArray(response.jobs)) {
    adoptJobs(response.jobs, response.active);
  } else {
    queueEpoch += 1;
    requestPollSoon();
  }
}

function adoptJobs(jobs, activeCount) {
  queueEpoch += 1;
  state.jobs = Array.isArray(jobs) ? jobs.filter(isPlainObject) : [];
  const parsedActive = toFiniteNumber(activeCount);
  state.queueActive = parsedActive !== null ? Math.max(0, Math.round(parsedActive)) : countActiveJobs(state.jobs);
  state.queueLoaded = true;
  state.queueError = null;
  cleanupTracking();
  renderQueue();
  afterQueueChange();
}

function replaceJobLocal(job) {
  const id = jobIdOf(job);
  const index = state.jobs.findIndex((candidate) => jobIdOf(candidate) === id);
  if (index >= 0) {
    const next = state.jobs.slice();
    next[index] = job;
    state.jobs = next;
  } else {
    state.jobs = [job, ...state.jobs];
  }
  state.queueActive = countActiveJobs(state.jobs);
  state.queueLoaded = true;
  cleanupTracking();
}

// ------------------------------------------------------------------------
// Kø: handlinger
// ------------------------------------------------------------------------

async function cancelJob(id) {
  if (!id || pendingCancel.has(id) || awaitingCancel.has(id)) return;
  const current = state.jobs.find((job) => jobIdOf(job) === id);
  if (!current || !isJobActive(current)) return;

  pendingCancel.add(id);
  renderQueueNow();

  let response = null;
  let failure = null;
  try {
    response = await api(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
  } catch (error) {
    failure = error;
  }
  pendingCancel.delete(id);

  if (failure) {
    awaitingCancel.delete(id);
    queueEpoch += 1;
    showToast((failure && failure.message) || 'Kunne ikke avbryte jobben.', 'error');
    renderQueueNow();
    requestPollSoon();
    return;
  }

  queueEpoch += 1;
  const updatedJob = response && isPlainObject(response.job) ? response.job : null;

  if (updatedJob && jobIdOf(updatedJob) === id) {
    if (ACTIVE_STATUSES.has(updatedJob.status) && updatedJob.cancelRequested !== true) awaitingCancel.add(id);
    replaceJobLocal(updatedJob);
    state.queueError = null;
    renderQueueNow();
    afterQueueChange();

    const latest = state.jobs.find((job) => jobIdOf(job) === id);
    if (latest && latest.status === 'canceled') showToast('Nedlastingen er avbrutt.', 'info');
    else if (latest && latest.status === 'done') showToast('Nedlastingen ble fullført før den kunne avbrytes.', 'info');
    else showToast('Avbryter nedlastingen …', 'info');
  } else {
    awaitingCancel.add(id);
    renderQueueNow();
    requestPollSoon();
  }
}

async function openJob(id) {
  if (!id || pendingOpen.has(id)) return;
  pendingOpen.add(id);
  renderQueueNow();

  let failure = null;
  try {
    await api(`/api/jobs/${encodeURIComponent(id)}/open`, { method: 'POST' });
  } catch (error) {
    failure = error;
  }
  pendingOpen.delete(id);

  if (failure) showToast((failure && failure.message) || 'Kunne ikke åpne mappen.', 'error');
  else showToast('Åpnet lagringsmappen.', 'success');

  renderQueueNow();
}

async function removeJob(id) {
  if (!id || pendingRemove.has(id)) return;
  const current = state.jobs.find((job) => jobIdOf(job) === id);
  if (!current || isJobActive(current)) return;

  pendingRemove.add(id);
  renderQueueNow();

  let failure = null;
  try {
    await api(`/api/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch (error) {
    failure = error;
  }
  pendingRemove.delete(id);
  queueEpoch += 1;

  if (failure) {
    showToast((failure && failure.message) || 'Kunne ikke fjerne jobben.', 'error');
    renderQueueNow();
    requestPollSoon();
    return;
  }

  state.jobs = state.jobs.filter((job) => jobIdOf(job) !== id);
  state.queueActive = countActiveJobs(state.jobs);
  state.queueLoaded = true;
  cleanupTracking();
  renderQueueNow();
  afterQueueChange();
  showToast('Jobben er fjernet.', 'success');
}

async function clearFinishedJobs() {
  if (queueClearPending) return;
  queueClearPending = true;
  renderQueueNow();

  let response = null;
  let failure = null;
  try {
    response = await api('/api/jobs/clear', { method: 'POST' });
  } catch (error) {
    failure = error;
  }
  queueEpoch += 1;
  queueClearPending = false;

  if (failure) {
    showToast((failure && failure.message) || 'Kunne ikke fjerne avsluttede jobber.', 'error');
    renderQueueNow();
    requestPollSoon();
    return;
  }

  state.jobs = response && Array.isArray(response.jobs)
    ? response.jobs.filter(isPlainObject)
    : state.jobs.filter((job) => !TERMINAL_STATUSES.has(job.status));
  state.queueActive = countActiveJobs(state.jobs);
  state.queueLoaded = true;
  state.queueError = null;
  cleanupTracking();

  const removed = response ? toFiniteNumber(response.removed) : null;
  if (removed !== null && removed > 0) {
    showToast(`${removed} ${plural(removed, 'jobb', 'jobber')} fjernet`, 'success');
  } else {
    showToast('Ingen avsluttede jobber å fjerne.', 'info');
  }

  renderQueueNow();
  afterQueueChange();
}

function onQueueListClick(event) {
  const target = event.target instanceof Element ? event.target.closest('button[data-action]') : null;
  if (!target || !queueListEl.contains(target) || target.disabled) return;
  const action = target.dataset.action;
  const id = target.dataset.jobId || '';
  if (action === 'cancel') cancelJob(id);
  else if (action === 'open') openJob(id);
  else if (action === 'remove') removeJob(id);
}

// ------------------------------------------------------------------------
// Kø: visning, sammendrag og mini-dock
// ------------------------------------------------------------------------

function endQueuePointer() {
  if (!queuePointerDown) return;
  queuePointerDown = false;
  if (!queueRenderQueued) return;
  window.setTimeout(() => {
    if (queuePointerDown) return;
    if (queueRenderQueued) {
      queueRenderQueued = false;
      renderQueueNow();
    }
  }, 0);
}

function flushDeferredQueueRender() {
  queuePointerDown = false;
  if (queueRenderQueued) {
    queueRenderQueued = false;
    renderQueueNow();
  }
}

function renderQueue() {
  if (queuePointerDown) {
    queueRenderQueued = true;
    return;
  }
  renderQueueNow();
}

function buildQueueSummary(active, done, error, canceled) {
  if (active + done + error + canceled === 0) return 'Ingen aktive jobber';
  const parts = [`${active} ${plural(active, 'aktiv', 'aktive')}`];
  if (done > 0) parts.push(`${done} fullført${done === 1 ? '' : 'e'}`);
  if (error > 0) parts.push(`${error} feil`);
  if (canceled > 0) parts.push(`${canceled} avbrutt${canceled === 1 ? '' : 'e'}`);
  return parts.join(' · ');
}

function buildJobCard(job) {
  const id = jobIdOf(job);
  const status = typeof job.status === 'string' && STATUS_LABELS[job.status] ? job.status : 'queued';
  const active = ACTIVE_STATUSES.has(status);
  const terminal = TERMINAL_STATUSES.has(status);
  const url = str(job.url).trim();
  const title = str(job.title).trim() || url || 'Nedlasting';

  const card = el('article', {
    class: `job-card is-${status}`,
    dataset: { jobId: id },
    attrs: { tabindex: '-1' },
  });

  card.append(
    el('div', { class: 'job-top' },
      el('h3', { class: 'job-title', text: title, attrs: { title } }),
      el('span', { class: `job-status status-${status}`, text: STATUS_LABELS[status] || status })
    )
  );

  const badges = [];
  const quality = str(job.quality);
  if (QUALITY_SHORT[quality]) badges.push(el('span', { class: 'mini-badge', text: QUALITY_SHORT[quality] }));
  if (job.subs === true) {
    badges.push(el('span', { class: 'mini-badge mini-badge--subs' },
      svgIcon('captions'),
      el('span', { text: 'Undertekster' })
    ));
  }
  if (badges.length) {
    const kindLabel = KIND_SHORT[str(job.kind)] || '';
    card.append(el('div', { class: 'job-badges' },
      kindLabel ? el('span', { class: 'job-kind', text: kindLabel }) : null,
      badges
    ));
  }

  if (status === 'downloading') {
    const progress = clamp(toFiniteNumber(job.progress) ?? 0, 0, 100);
    const percentText = formatPercent(progress, true);
    const speedText = formatSpeed(job.speed);
    const etaText = formatEta(job.eta);
    const rateParts = [];
    if (speedText) rateParts.push(speedText);
    if (etaText) rateParts.push(`${etaText} igjen`);
    const rateText = rateParts.length ? rateParts.join(' · ') : 'Laster ned …';

    const track = el('div', {
      class: 'progress-track',
      attrs: {
        role: 'progressbar',
        'aria-label': `Framdrift for ${title}`,
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'aria-valuenow': String(Math.min(99, Math.round(progress))),
        'aria-valuetext': `${percentText}${rateText ? `, ${rateText}` : ''}`,
      },
    });
    const fill = el('div', { class: 'progress-fill' });
    fill.style.transform = `translateX(${progress - 100}%)`;
    track.append(fill);

    card.append(
      el('div', { class: 'job-progress' },
        el('div', { class: 'job-progress-head' },
          el('span', { class: 'job-rate', text: rateText }),
          el('span', { class: 'job-percent', text: percentText })
        ),
        track
      )
    );
  } else if (status === 'processing') {
    const track = el('div', {
      class: 'progress-track',
      attrs: {
        role: 'progressbar',
        'aria-label': `Behandler ${title}`,
        'aria-valuetext': 'Behandler',
      },
    });
    track.append(el('div', { class: 'progress-fill is-indeterminate' }));
    card.append(el('div', { class: 'job-progress' }, track));
  } else if (status === 'done') {
    const doneTrack = el('div', {
      class: 'progress-track',
      attrs: {
        role: 'progressbar',
        'aria-label': `Fullført: ${title}`,
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'aria-valuenow': '100',
        'aria-valuetext': 'Fullført',
      },
    });
    doneTrack.append(el('div', { class: 'progress-fill is-complete' }));
    card.append(el('div', { class: 'job-progress job-progress--done' }, doneTrack));

    let filePath = str(job.filename).trim();
    if (!filePath && Array.isArray(job.files)) {
      const first = job.files.find((file) => typeof file === 'string' && file.trim());
      filePath = first ? first.trim() : '';
    }
    if (filePath) {
      card.append(el('p', { class: 'job-file' },
        svgIcon('check'),
        el('span', { text: basename(filePath), attrs: { title: filePath } })
      ));
    }
  } else if (status === 'error') {
    const errorText = str(job.error).trim() || 'Noe gikk galt under nedlastingen.';
    card.append(el('div', { class: 'job-error', text: errorText }));
    if (/vpn|tilgjengelig|geoblock/i.test(errorText)) {
      card.append(el('div', { class: 'job-hint' },
        svgIcon('info'),
        el('span', { text: 'NRK blokkerer nettverket – skru av VPN og prøv igjen.' })
      ));
    }
  }

  const actions = el('div', { class: 'job-actions' });

  if (active) {
    const cancelling = job.cancelRequested === true || pendingCancel.has(id) || awaitingCancel.has(id);
    const cancelButton = el('button', {
      type: 'button',
      class: 'btn btn-cancel btn-sm' + (cancelling ? ' is-pending' : ''),
      dataset: { action: 'cancel', jobId: id, focusKey: `cancel:${id}` },
    });
    cancelButton.disabled = cancelling;
    if (cancelling) {
      cancelButton.append(el('span', { class: 'spinner' }), el('span', { text: 'Avbryter…' }));
    } else {
      cancelButton.append(svgIcon('x'), el('span', { text: 'Avbryt' }));
    }
    actions.append(cancelButton);
  } else if (terminal) {
    if (status === 'done') {
      const opening = pendingOpen.has(id);
      const openButton = el('button', {
        type: 'button',
        class: 'btn btn-ghost btn-sm' + (opening ? ' is-pending' : ''),
        dataset: { action: 'open', jobId: id, focusKey: `open:${id}` },
      });
      if (opening) {
        openButton.setAttribute('aria-disabled', 'true');
        openButton.append(el('span', { class: 'spinner' }), el('span', { text: 'Åpner …' }));
      } else {
        openButton.append(svgIcon('folder'), el('span', { text: 'Åpne mappe' }));
      }
      actions.append(openButton);
    }

    const removing = pendingRemove.has(id);
    const removeButton = el('button', {
      type: 'button',
      class: 'icon-btn is-danger job-remove',
      dataset: { action: 'remove', jobId: id, focusKey: `remove:${id}` },
      attrs: { 'aria-label': `Fjern jobben «${title}»`, title: 'Fjern jobb' },
    });
    removeButton.disabled = removing;
    removeButton.append(removing ? el('span', { class: 'spinner' }) : svgIcon('trash'));
    actions.append(removeButton);
  }

  if (actions.childNodes.length) card.append(actions);
  return card;
}

function updateDownloadsBadge(activeCount) {
  const count = Math.max(0, activeCount);
  downloadsCount.textContent = String(count);
  downloadsCount.hidden = count === 0;
  downloadsBtn.setAttribute('aria-label', count > 0
    ? `Åpne nedlastinger (${count} ${plural(count, 'aktiv', 'aktive')})`
    : 'Åpne nedlastinger');
}

function renderMiniDock() {
  const activeJobs = state.jobs.filter(isJobActive);
  const activeCount = activeJobs.length;
  const show = activeCount > 0 && !drawerOpen && !settingsOpen;
  miniDock.hidden = !show;
  document.body.classList.toggle('has-dock', show);
  if (!show) return;

  const job = activeJobs.find((candidate) => candidate.status === 'downloading')
    || activeJobs.find((candidate) => candidate.status === 'processing')
    || activeJobs[0];
  const status = job.status;
  const title = str(job.title).trim() || str(job.url).trim() || 'Nedlasting';
  const percent = status === 'downloading' ? clamp(toFiniteNumber(job.progress) ?? 0, 0, 100) : status === 'processing' ? 100 : 0;
  const percentText = formatPercent(percent, status === 'downloading' || status === 'processing');

  let rateText = '';
  if (status === 'downloading') {
    const speedText = formatSpeed(job.speed);
    const etaText = formatEta(job.eta);
    const parts = [];
    if (speedText) parts.push(speedText);
    if (etaText) parts.push(`${etaText} igjen`);
    rateText = parts.length ? parts.join(' · ') : 'Laster ned …';
  } else if (status === 'processing') {
    rateText = 'Ferdigstiller filen …';
  } else {
    rateText = 'Venter på tur';
  }

  miniDock.dataset.status = status;
  dockStatusText.textContent = STATUS_LABELS[status] || status;
  dockMoreText.textContent = activeCount > 1 ? `+${activeCount - 1} til · Åpne` : 'Åpne';
  dockTitle.textContent = title;
  dockRate.textContent = rateText;
  dockPercent.textContent = percentText;
  dockFill.classList.toggle('is-indeterminate', status === 'processing');
  if (status === 'processing') {
    dockFill.style.transform = '';
  } else {
    dockFill.style.transform = `translateX(${percent - 100}%)`;
  }
  const moreNote = activeCount > 1 ? ` ${activeCount} aktive nedlastinger.` : '';
  miniDock.setAttribute('aria-label', `Åpne nedlastinger.${moreNote} ${title}. ${STATUS_LABELS[status] || status} ${percentText}. ${rateText}`);
}

function queueSnapshotSignature(activeCount) {
  return JSON.stringify({
    jobs: state.jobs,
    loaded: !!state.queueLoaded,
    error: state.queueError || '',
    active: activeCount,
    pendingCancel: Array.from(pendingCancel).sort(),
    awaitingCancel: Array.from(awaitingCancel).sort(),
    pendingOpen: Array.from(pendingOpen).sort(),
    pendingRemove: Array.from(pendingRemove).sort(),
    clear: queueClearPending,
  });
}

function renderQueueNow(options = {}) {
  queueRenderQueued = false;
  const force = options.force === true;
  const activeCount = countActiveJobs(state.jobs);

  // Badge og mini-dock oppdateres alltid, også når skuffen er lukket.
  updateDownloadsBadge(activeCount);
  renderMiniDock();

  if (!drawerOpen) {
    queueDirty = true;
    lastQueueSignature = '';
    return;
  }

  const signature = queueSnapshotSignature(activeCount);
  if (!force && !queueDirty && signature === lastQueueSignature) return;
  queueDirty = false;
  lastQueueSignature = signature;

  // Fokus bevares bare når det står på noe i kølisten eller på «Fjern avsluttede».
  // Kontroller i valgkortet (mappe, kvalitet, brytere, samtidighet) skal aldri miste fokus.
  let restore = null;
  const activeElement = document.activeElement;
  const onQueueList = !!(activeElement && queueListEl.contains(activeElement));
  const onClearButton = activeElement === clearDoneBtn;
  if (onQueueList || onClearButton) {
    const card = activeElement.closest ? activeElement.closest('[data-job-id]') : null;
    restore = {
      key: activeElement.dataset.focusKey || null,
      jobId: card ? card.dataset.jobId || null : null,
    };
  }

  const doneCount = state.jobs.filter((job) => job.status === 'done').length;
  const errorCount = state.jobs.filter((job) => job.status === 'error').length;
  const canceledCount = state.jobs.filter((job) => job.status === 'canceled').length;
  const terminalCount = doneCount + errorCount + canceledCount;

  queueCountEl.textContent = String(activeCount);
  queueCountEl.classList.toggle('is-active', activeCount > 0);
  queueCountEl.setAttribute('aria-label', `${activeCount} ${plural(activeCount, 'aktiv jobb', 'aktive jobber')}`);

  clearDoneBtn.hidden = terminalCount === 0;
  clearDoneBtn.disabled = queueClearPending;
  clearDoneBtn.textContent = queueClearPending ? 'Fjerner …' : 'Fjern avsluttede';

  queueOfflineEl.hidden = !state.queueError;
  queueOfflineEl.title = state.queueError || '';
  const offlineMessage = str(state.queueError).trim();
  queueOfflineText.textContent = offlineMessage || 'Får ikke kontakt med tjenesten. Prøver igjen automatisk.';

  if (!state.queueLoaded) {
    queueSummaryEl.textContent = 'Henter kø …';
  } else {
    queueSummaryEl.textContent = buildQueueSummary(activeCount, doneCount, errorCount, canceledCount);
  }

  queueListEl.setAttribute('aria-busy', state.queueLoaded ? 'false' : 'true');
  queueListEl.replaceChildren();

  if (!state.queueLoaded) {
    for (let index = 0; index < 2; index += 1) {
      queueListEl.append(el('div', { class: 'job-card job-skeleton', attrs: { 'aria-hidden': 'true' } },
        el('div', { class: 'sk sk-line sk-tall sk-w-70' }),
        el('div', { class: 'sk sk-line sk-w-50' }),
        el('div', { class: 'sk sk-line sk-w-100' })
      ));
    }
  } else if (state.jobs.length === 0) {
    queueListEl.append(el('div', { class: 'queue-empty' },
      el('div', { class: 'queue-empty-icon', attrs: { 'aria-hidden': 'true' } }, svgIcon('inbox')),
      el('strong', { text: 'Ingen nedlastinger i kø' }),
      el('span', { text: 'Velg en episode, et program eller en lenke, så dukker den opp her.' })
    ));
  } else {
    for (const job of state.jobs) queueListEl.append(buildJobCard(job));
  }

  if (restore) {
    const target = restore.key ? findFocusKey(downloadDrawer, restore.key) : null;
    if (canRestoreFocus(target)) {
      focusElement(target);
    } else if (restore.jobId) {
      const card = Array.from(queueListEl.querySelectorAll('[data-job-id]'))
        .find((node) => node.dataset.jobId === restore.jobId);
      if (card) focusElement(card);
      else if (canRestoreFocus(queueHeadingEl)) focusElement(queueHeadingEl);
    } else if (canRestoreFocus(queueHeadingEl)) {
      focusElement(queueHeadingEl);
    }
  }
}

// ------------------------------------------------------------------------
// Cast: kontrollbar, cast-kø og auto-neste
// ------------------------------------------------------------------------

function paintStaticCastIcons() {
  if (!castBar) return;
  const nodes = castBar.querySelectorAll('[data-cast-icon]');
  for (const node of nodes) {
    const name = node.dataset.castIcon;
    if (!name || node.childElementCount > 0) continue;
    node.replaceChildren(svgIcon(name));
  }
}

function setCastButtonIcon(button, iconName) {
  if (!button) return;
  const holder = button.querySelector('.cast-btn-icon');
  if (!holder) return;
  if (holder.dataset.castIcon === iconName && holder.firstElementChild) return;
  holder.dataset.castIcon = iconName;
  holder.replaceChildren(svgIcon(iconName));
}

function serializeCastItem(item) {
  if (!isPlainObject(item)) return null;
  const detail = normalizeCastDetailTarget(item.detail);
  return {
    programId: str(item.programId).trim(),
    title: str(item.title).trim(),
    kicker: str(item.kicker).trim(),
    poster: safeHttpUrl(item.poster) || null,
    fallbackUrl: safeHttpUrl(item.fallbackUrl) || null,
    queueItem: isPlainObject(item.queueItem) ? item.queueItem : null,
    detail,
    live: !!item.live,
  };
}

function readSavedCastState() {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(CAST_STATE_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!isPlainObject(data)) return null;
    const current = serializeCastItem(data.current);
    const queue = Array.isArray(data.queue)
      ? data.queue.map(serializeCastItem).filter((item) => item && !item.live && item.programId)
      : [];
    return {
      sessionId: data.sessionId != null ? String(data.sessionId) : null,
      title: str(data.title).trim(),
      current,
      queue,
    };
  } catch {
    return null;
  }
}

function persistCastState() {
  if (!castQueueState.active) return;
  const snap = castQueueState.snapshot;
  const current = serializeCastItem(castQueueState.current);
  const queue = castQueueState.queue
    .map(serializeCastItem)
    .filter((item) => item && !item.live && item.programId);
  if (!current && queue.length === 0) {
    const saved = readSavedCastState();
    if (saved && saved.current) return;
  }
  const payload = {
    sessionId: snap && snap.sessionId != null ? String(snap.sessionId) : null,
    title: str((current && current.title) || (snap && snap.title)).trim(),
    current,
    queue,
  };
  const signature = JSON.stringify(payload);
  if (signature === castQueueState.savedSignature) return;
  castQueueState.savedSignature = signature;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(CAST_STATE_STORAGE_KEY, signature);
    }
  } catch {
    // ignorer lagringsfeil
  }
}

function clearSavedCastState() {
  castQueueState.savedSignature = '';
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(CAST_STATE_STORAGE_KEY);
    }
  } catch {
    // ignorer
  }
}

function restoreSavedCastState(snap) {
  const saved = readSavedCastState();
  if (!saved || !saved.current) return false;
  const snapTitle = str(snap && snap.title).trim();
  const savedTitle = str(saved.title || saved.current.title).trim();
  const snapSession = snap && snap.sessionId != null ? String(snap.sessionId) : null;
  const titleMatches = !!snapTitle && !!savedTitle && foldText(snapTitle) === foldText(savedTitle);
  const sessionMatches = !!snapSession && !!saved.sessionId && snapSession === saved.sessionId;
  if (!titleMatches && !sessionMatches) return false;
  castQueueState.current = saved.current;
  if (saved.queue.length) castQueueState.queue = saved.queue;
  renderCastQueue();
  return true;
}

function castDetailTarget(kind, id, card) {
  const cleanId = str(id).trim();
  if (!cleanId || !isPlainObject(card)) return null;
  const cleanKind = kind === 'series' ? 'series' : 'item';
  const copy = { ...card };
  copy.id = cleanId;
  copy.type = cleanKind === 'series' ? 'serie' : (str(copy.type).trim() || 'program');
  if ('image' in copy) copy.image = safeHttpUrl(copy.image) || null;
  if ('imageLarge' in copy) copy.imageLarge = safeHttpUrl(copy.imageLarge) || null;
  if ('backdrop' in copy) copy.backdrop = safeHttpUrl(copy.backdrop) || null;
  if ('url' in copy) copy.url = safeHttpUrl(copy.url) || null;
  return { kind: cleanKind, id: cleanId, card: copy };
}

function castDetailTargetForCard(card) {
  if (!isValidCard(card)) return null;
  const id = str(card.id).trim();
  if (!id) return null;
  if (card.type === 'episode') {
    const seriesId = str(card.seriesId).trim();
    if (seriesId) {
      const seriesTitle = str(card.subtitle).trim()
        || str(card.seriesTitle).trim()
        || str(card.series).trim()
        || str(card.title).trim()
        || 'Serie';
      return castDetailTarget('series', seriesId, {
        key: `serie:${seriesId}`,
        type: 'serie',
        id: seriesId,
        title: seriesTitle,
        subtitle: '',
        description: '',
        image: safeHttpUrl(card.image),
        imageLarge: safeHttpUrl(card.imageLarge),
        backdrop: safeHttpUrl(card.backdrop),
        url: `https://tv.nrk.no/serie/${encodeURIComponent(seriesId)}`,
        sourceMedium: card.sourceMedium,
      });
    }
  }
  if (card.type === 'serie') return castDetailTarget('series', id, card);
  return castDetailTarget('item', id, card);
}

function castDetailTargetForSeriesDetail(detail) {
  if (!detail || detail.type !== 'series') return null;
  const id = str(detail.id).trim();
  if (!id) return null;
  const data = isPlainObject(detail.data) ? detail.data : {};
  const result = isPlainObject(detail.result) ? detail.result : {};
  const card = {
    key: `serie:${id}`,
    type: 'serie',
    id,
    title: str(data.title).trim() || str(result.title).trim() || 'Serie',
    subtitle: '',
    description: str(data.description).trim(),
    image: safeHttpUrl(data.image) || safeHttpUrl(result.image),
    imageLarge: safeHttpUrl(data.imageLarge) || safeHttpUrl(result.imageLarge),
    backdrop: safeHttpUrl(data.backdrop) || safeHttpUrl(result.backdrop),
    url: safeHttpUrl(data.url) || safeHttpUrl(result.url) || `https://tv.nrk.no/serie/${encodeURIComponent(id)}`,
    sourceMedium: str(result.sourceMedium).trim() || undefined,
  };
  return castDetailTarget('series', id, card);
}

function normalizeCastDetailTarget(raw) {
  if (!isPlainObject(raw) || !isPlainObject(raw.card)) return null;
  const kind = raw.kind === 'series' ? 'series' : 'item';
  return castDetailTarget(kind, raw.id != null ? raw.id : raw.card.id, raw.card);
}

async function refineCastDetailTarget(target) {
  const normalized = normalizeCastDetailTarget(target);
  if (!normalized) return null;
  if (normalized.kind === 'item' && normalized.card.type === 'episode' && !str(normalized.card.seriesId).trim()) {
    const info = await fetchProgramSeriesInfo(normalized.card.id);
    if (info) {
      const seriesCard = {
        ...normalized.card,
        key: `serie:${info.seriesId}`,
        type: 'serie',
        id: info.seriesId,
        seriesId: info.seriesId,
        seriesTitle: info.title,
        title: info.title,
        subtitle: '',
        url: `https://tv.nrk.no/serie/${encodeURIComponent(info.seriesId)}`,
      };
      return castDetailTarget('series', info.seriesId, seriesCard) || normalized;
    }
  }
  return normalized;
}

async function resolveCastDetailByTitle(title) {
  const query = str(title).trim().replace(/\s+[–-]\s+trailer$/i, '').trim();
  if (!query) return null;
  try {
    const data = await api('/api/search?q=' + encodeURIComponent(query));
    const results = (Array.isArray(data.results) ? data.results : [])
      .filter(isPlainObject)
      .filter(isValidCard);
    if (!results.length) return null;
    const needle = foldText(query);
    let match = results.find((item) => foldText(str(item.title).trim()) === needle);
    if (!match) {
      match = results.find((item) => {
        const itemTitle = foldText(str(item.title).trim());
        return !!itemTitle && (itemTitle.startsWith(needle) || needle.startsWith(itemTitle));
      });
    }
    if (!match) {
      match = results.find((item) => foldText(str(item.title).trim()).includes(needle));
    }
    if (!match) match = results.find((item) => item.type === 'program' || item.type === 'episode') || results[0];
    const rawTarget = match ? castDetailTargetForCard(match) : null;
    const target = rawTarget ? await refineCastDetailTarget(rawTarget) : null;
    return target ? { match, target } : null;
  } catch {
    return null;
  }
}

async function openCurrentCastDetail() {
  const current = castQueueState.current;
  let target = normalizeCastDetailTarget(current && current.detail);
  if (target && castQueueState.resolvingDetail) return;
  if (target && target.kind === 'item' && target.card.type === 'episode' && !str(target.card.seriesId).trim()) {
    castQueueState.resolvingDetail = true;
    renderCastBar();
    let refined = target;
    try {
      refined = (await refineCastDetailTarget(target)) || target;
    } finally {
      castQueueState.resolvingDetail = false;
    }
    if (!castQueueState.active) return;
    target = refined;
    if (castQueueState.current) castQueueState.current.detail = target;
    persistCastState();
    renderCastBar();
  }
  if (!target) {
    if (castQueueState.resolvingDetail) return;
    const snap = castQueueState.snapshot || getCastSnapshot();
    const live = !!((current && current.live) || snap.live);
    const title = str((current && current.title) || snap.title).trim();
    if (live) {
      if (!title || title === 'Caster …') return;
      if (castQueueState.queueOpen) {
        castQueueState.queueOpen = false;
        renderCastQueue();
        renderCastBar();
        updateCastBarHeight();
      }
      stopHeroTimer();
      goToLive();
      return;
    }
    if (!title || title === 'Caster …') return;
    castQueueState.resolvingDetail = true;
    renderCastBar();
    let resolved = null;
    try {
      resolved = await resolveCastDetailByTitle(title);
    } finally {
      castQueueState.resolvingDetail = false;
    }
    if (!castQueueState.active) return;
    if (!resolved || !resolved.target) {
      renderCastBar();
      showToast('Fant ikke detaljsiden for det som caster.', 'info');
      return;
    }
    const existing = isPlainObject(castQueueState.current) ? castQueueState.current : {};
    const match = resolved.match;
    castQueueState.current = {
      ...existing,
      programId: str(existing.programId).trim() || str(match.id).trim(),
      title: str(existing.title).trim() || str(match.title).trim() || title,
      kicker: str(existing.kicker).trim() || str(match.subtitle).trim() || TYPE_LABELS[match.type] || 'Program',
      poster: safeHttpUrl(existing.poster)
        || safeHttpUrl(match.backdrop)
        || safeHttpUrl(match.imageLarge)
        || safeHttpUrl(match.image)
        || safeHttpUrl(snap.poster)
        || null,
      fallbackUrl: safeHttpUrl(existing.fallbackUrl) || safeHttpUrl(match.url) || null,
      queueItem: isPlainObject(existing.queueItem) ? existing.queueItem : null,
      detail: resolved.target,
      live: false,
    };
    target = normalizeCastDetailTarget(resolved.target);
    persistCastState();
    renderCastBar();
  }
  if (!target) return;
  if (castQueueState.queueOpen) {
    castQueueState.queueOpen = false;
    renderCastQueue();
    renderCastBar();
    updateCastBarHeight();
  }
  stopHeroTimer();
  if (target.kind === 'series') startSeriesDetail(target.card);
  else startItemDetail(target.card);
}

function setupCastButtonIntercept(session, skinEl) {
  if (!session || !skinEl) return;
  const root = skinEl.shadowRoot;
  if (!root || typeof root.addEventListener !== 'function') return;
  if (typeof session.castButtonCleanup === 'function') {
    try {
      session.castButtonCleanup();
    } catch {
      // ignorer
    }
    session.castButtonCleanup = null;
  }
  const onClick = (event) => {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    let castButton = null;
    for (const node of path) {
      if (node instanceof Element && String(node.tagName || '').toLowerCase() === 'media-cast-button') {
        castButton = node;
        break;
      }
    }
    if (!castButton && event.target instanceof Element) {
      castButton = event.target.closest('media-cast-button');
    }
    if (!castButton) return;
    if (!castQueueState.active) return;
    if (!playerOpen || playerSession !== session) return;
    if (!safeHttpUrl(session.streamUrl)) return;
    if (castButton.disabled || castButton.getAttribute('aria-disabled') === 'true') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    switchCastToPlayerSession(session);
  };
  root.addEventListener('click', onClick, true);
  session.castButtonCleanup = () => {
    try {
      root.removeEventListener('click', onClick, true);
    } catch {
      // ignorer
    }
  };
}

let castNowBusy = false;

function waitForCastActive(timeoutMs = 3000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      if (castQueueState.active) {
        resolve(true);
        return;
      }
      const snap = getCastSnapshot();
      if (snap && snap.active === true) {
        handleCastChange(snap);
        if (castQueueState.active) {
          resolve(true);
          return;
        }
      }
      if (Date.now() - startedAt >= timeoutMs) {
        reject(new Error('Ingen Cast-enhet ble tilkoblet.'));
        return;
      }
      window.setTimeout(check, 50);
    };
    check();
  });
}

function isCastCancel(error) {
  if (!error) return false;
  if (error.name === 'CastCancelledError') return true;
  const code = error.code != null ? error.code : error.message;
  return error === 'cancel' || String(code || '').toLowerCase() === 'cancel';
}

async function castItemNow(item, button) {
  if (!isPlainObject(item) || !str(item.programId).trim()) {
    showToast('Fant ikke avspillings-ID for dette innholdet.', 'error');
    return;
  }
  if (castNowBusy) return;
  castNowBusy = true;
  if (button) {
    button.disabled = true;
    button.classList.add('is-busy');
    button.setAttribute('aria-busy', 'true');
  }
  try {
    if (!castQueueState.active) {
      await requestCastSession();
      await waitForCastActive();
    }
    const data = await api('/api/playback/' + encodeURIComponent(item.programId));
    if (!isPlainObject(data) || data.playable === false) {
      const reason = isPlainObject(data) ? str(data.reason).trim() : '';
      throw new Error(reason || 'Innholdet kan ikke spilles av akkurat nå.');
    }
    const streamUrl = safeHttpUrl(data.streamUrl);
    if (!streamUrl) throw new Error('Fant ingen avspillingslenke for dette innholdet.');
    await loadCastItem({
      streamUrl,
      title: item.title,
      poster: item.poster,
      live: false,
    });
    castQueueState.current = { ...item, live: false };
    castQueueState.statusOverride = null;
    castQueueState.pendingRate = null;
    if (!castQueueState.active) {
      const snap = getCastSnapshot();
      if (snap && snap.active === true) handleCastChange(snap);
    }
    if (castQueueState.active) {
      renderCastBar();
      updateCastBarHeight();
    }
    persistCastState();
    showToast(`Caster nå: ${item.title}`, 'success');
    announce(`Caster nå ${item.title}`);
  } catch (error) {
    if (!isCastCancel(error)) {
      const message = typeof error === 'string'
        ? error
        : (error && (error.message || error.description)) || 'Kunne ikke caste akkurat nå.';
      showToast(message, 'error');
    }
  } finally {
    castNowBusy = false;
    if (button && button.isConnected) {
      button.disabled = false;
      button.classList.remove('is-busy');
      button.removeAttribute('aria-busy');
    }
  }
}

async function switchCastToPlayerSession(session) {
  if (!session || !playerOpen || playerSession !== session) return;
  if (session.castSwitching) return;
  const streamUrl = safeHttpUrl(session.streamUrl);
  if (!streamUrl) return;
  session.castSwitching = true;
  paintPlayerCastNowButton(session);
  const contentTitle = session.live ? `${session.title} · Direkte` : session.title;
  try {
    if (!castQueueState.active) {
      await requestCastSession();
      await waitForCastActive();
    }
    await loadCastItem({
      streamUrl,
      title: contentTitle,
      poster: session.poster,
      live: !!session.live,
    });
    const item = currentCastItemFromPlayerSession(session);
    if (item) {
      castQueueState.current = item;
      persistCastState();
    }
    castQueueState.statusOverride = null;
    castQueueState.pendingRate = null;
    if (session.mediaEl) {
      try {
        session.mediaEl.pause();
      } catch {
        // ignorer
      }
    }
    renderCastBar();
    updateCastBarHeight();
    showToast(`Caster nå: ${session.title}`, 'success');
    announce(`Caster nå ${session.title}`);
  } catch (error) {
    if (!isCastCancel(error)) {
      showToast((error && error.message) || 'Kunne ikke bytte til dette innholdet på TV-en.', 'error');
    }
  } finally {
    session.castSwitching = false;
    paintPlayerCastNowButton(session);
    renderCastBar();
  }
}

function formatCastRate(rate) {
  const value = toFiniteNumber(rate);
  const safe = value !== null && value > 0 ? value : 1;
  const rounded = Math.round(safe * 100) / 100;
  const text = Number.isInteger(rounded)
    ? String(rounded)
    : String(rounded).replace('.', ',');
  return `${text}×`;
}

function castItemFromPlaybackOptions(opts) {
  if (!isPlainObject(opts)) return null;
  if (opts.live || opts.liveChannelId) return null;
  const programId = str(opts.programId).trim();
  if (!programId) return null;
  const kicker = str(opts.kicker).trim();
  const title = str(opts.title).trim() || 'Uten tittel';
  if (/^trailer$/i.test(kicker)) return null;
  if (/^(?:.*\s)?[–-]\s*trailer$/i.test(title)) return null;
  if (/^serie$/i.test(kicker) && !isPlainObject(opts.queueItem)) return null;
  return {
    programId,
    title,
    kicker: kicker || 'Program',
    poster: safeHttpUrl(opts.poster) || null,
    fallbackUrl: safeHttpUrl(opts.fallbackUrl) || null,
    queueItem: isPlainObject(opts.queueItem) ? opts.queueItem : null,
    detail: normalizeCastDetailTarget(opts.detail),
    live: false,
  };
}

function currentCastItemFromPlayerSession(session) {
  if (!isPlainObject(session)) return null;
  return {
    programId: str(session.programId).trim(),
    title: str(session.title).trim() || 'Avspilling',
    kicker: str(session.kicker).trim() || (session.live ? 'Direkte' : 'Avspilling'),
    poster: safeHttpUrl(session.poster) || null,
    fallbackUrl: safeHttpUrl(session.fallbackUrl) || null,
    queueItem: session.live ? null : (isPlainObject(session.queueItem) ? session.queueItem : null),
    detail: session.live ? null : normalizeCastDetailTarget(session.detail),
    live: !!session.live,
  };
}

function updateCastBarHeight() {
  if (!castBar) return;
  if (!castQueueState.active || castBar.hidden) {
    if (!castQueueState.active) document.body.style.removeProperty('--cast-bar-height');
    return;
  }
  const rect = castBar.getBoundingClientRect();
  const height = Math.max(0, Math.ceil(rect.height || castBar.offsetHeight || 0));
  document.body.style.setProperty('--cast-bar-height', `${height}px`);
}

function updateCastQueueCount() {
  const count = castQueueState.queue.length;
  if (castQueueCount) {
    castQueueCount.textContent = String(count);
    castQueueCount.hidden = count === 0;
  }
  if (castQueueToggleBtn) {
    const open = !!(castQueueState.active && castQueueState.queueOpen);
    castQueueToggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    castQueueToggleBtn.setAttribute('aria-label', `Cast-kø (${count} ${plural(count, 'element', 'elementer')})`);
  }
}

function renderCastQueue() {
  persistCastState();
  if (castQueueToggleBtn) {
    const open = !!(castQueueState.active && castQueueState.queueOpen);
    castQueueToggleBtn.classList.toggle('is-open', open);
  }
  updateCastQueueCount();
  if (castQueuePanel) {
    const open = !!(castQueueState.active && castQueueState.queueOpen);
    castQueuePanel.hidden = !open;
  }
  if (!castQueueList) return;
  castQueueList.replaceChildren();

  if (castQueueState.queue.length === 0) {
    castQueueList.append(el('li', { class: 'cast-queue-empty' },
      el('span', { class: 'cast-queue-empty-icon', attrs: { 'aria-hidden': 'true' } }, svgIcon('cast')),
      el('span', { text: 'Bruk «Legg i cast-kø» på et program mens du caster.' })
    ));
    return;
  }

  castQueueState.queue.forEach((item, index) => {
    const title = str(item.title).trim() || 'Uten tittel';
    const kicker = str(item.kicker).trim() || 'Program';
    castQueueList.append(el('li', { class: 'cast-queue-row' },
      el('div', { class: 'cast-queue-row-copy' },
        el('span', { class: 'cast-queue-row-title', text: title, attrs: { title } }),
        el('span', { class: 'cast-queue-row-kicker', text: kicker })
      ),
      el('div', { class: 'cast-queue-row-actions' },
        el('button', {
          type: 'button',
          class: 'btn btn-ghost btn-sm cast-queue-play',
          dataset: { castAction: 'play', castIndex: String(index) },
          attrs: { 'aria-label': `Spill nå: ${title}` },
        }, svgIcon('play'), el('span', { text: 'Spill nå' })),
        el('button', {
          type: 'button',
          class: 'icon-btn is-danger cast-queue-remove',
          dataset: { castAction: 'remove', castIndex: String(index) },
          attrs: { 'aria-label': `Fjern fra cast-køen: ${title}`, title: 'Fjern' },
        }, svgIcon('x'))
      )
    ));
  });
}

function castStatusText(snap, current) {
  if (castQueueState.statusOverride) return castQueueState.statusOverride;
  if (castQueueState.advancing) return 'Starter neste …';
  const live = !!(snap.live || (current && current.live));
  const playerState = str(snap.playerState).toUpperCase();
  if (live) {
    if (playerState === 'BUFFERING') return 'Laster …';
    if (snap.isPaused) return 'Pause';
    return 'DIREKTE';
  }
  if (playerState === 'PLAYING') return 'Spiller';
  if (playerState === 'PAUSED') return 'Pause';
  if (playerState === 'BUFFERING') return 'Laster …';
  if (playerState === 'IDLE') return snap.isMediaLoaded ? 'Ferdig' : 'Ingen medie lastet';
  if (snap.isMediaLoaded) return snap.isPaused ? 'Pause' : 'Spiller';
  return 'Laster …';
}

function renderCastBar() {
  if (!castBar || !castQueueState.active) return;
  const snap = getCastSnapshot();
  castQueueState.snapshot = snap;
  const current = castQueueState.current;
  const live = !!(snap.live || (current && current.live));

  const posterUrl = safeHttpUrl(current && current.poster) || safeHttpUrl(snap.poster);
  if (castPosterImg) {
    if (posterUrl) {
      if (castPosterImg.getAttribute('src') !== posterUrl) castPosterImg.src = posterUrl;
      castPosterImg.hidden = false;
    } else {
      castPosterImg.removeAttribute('src');
      castPosterImg.hidden = true;
    }
    const fallback = castPosterImg.parentElement
      ? castPosterImg.parentElement.querySelector('.cast-poster-fallback')
      : null;
    if (fallback) fallback.hidden = !!posterUrl;
  }

  if (castDevice) {
    const deviceText = str(snap.deviceName).trim() || 'TV';
    if (castDevice.textContent !== deviceText) castDevice.textContent = deviceText;
  }
  const title = str(current && current.title).trim() || str(snap.title).trim() || 'Caster …';
  if (castTitle) {
    if (castTitle.textContent !== title) castTitle.textContent = title;
  }
  const detailTarget = normalizeCastDetailTarget(current && current.detail);
  const canLiveDetail = !detailTarget && live && !!title && title !== 'Caster …';
  const canResolveDetail = !detailTarget && !live && !!title && title !== 'Caster …';
  const canOpenDetail = !!detailTarget || canResolveDetail || canLiveDetail;
  const resolvingDetail = castQueueState.resolvingDetail === true;
  const detailLinkLabel = detailTarget
    ? `Gå til ${detailTarget.kind === 'series' ? 'serien' : 'programmet'}: ${title}`
    : canLiveDetail
      ? `Gå til direktesendingene: ${title}`
      : (canResolveDetail ? `Gå til innholdet: ${title}` : '');
  if (castTitle) {
    castTitle.disabled = !canOpenDetail || resolvingDetail;
    castTitle.classList.toggle('is-link', canOpenDetail && !resolvingDetail);
    if (canOpenDetail) {
      castTitle.setAttribute('aria-label', detailLinkLabel);
      castTitle.title = detailLinkLabel;
    } else {
      castTitle.removeAttribute('aria-label');
      castTitle.title = title;
    }
  }
  if (castPosterBtn) {
    castPosterBtn.disabled = !canOpenDetail || resolvingDetail;
    castPosterBtn.classList.toggle('is-link', canOpenDetail && !resolvingDetail);
    const posterLabel = canOpenDetail ? detailLinkLabel : `Caster: ${title}`;
    castPosterBtn.setAttribute('aria-label', posterLabel);
    castPosterBtn.title = posterLabel;
  }
  if (castStatus) {
    const statusText = castStatusText(snap, current);
    if (castStatus.textContent !== statusText) castStatus.textContent = statusText;
  }
  if (castLiveChip) castLiveChip.hidden = !live;
  castBar.classList.toggle('is-live', live);

  const durationRaw = toFiniteNumber(snap.duration);
  const durationValid = durationRaw !== null && durationRaw > 0 && Number.isFinite(durationRaw);
  const duration = durationValid ? durationRaw : null;
  const noMedia = snap.isMediaLoaded !== true;
  const transportDisabled = live || snap.canSeek !== true || !durationValid || noMedia;
  if (castBackBtn) castBackBtn.disabled = transportDisabled;
  if (castForwardBtn) castForwardBtn.disabled = transportDisabled;
  if (castSeek) castSeek.disabled = transportDisabled;
  if (castProgress) castProgress.classList.toggle('is-disabled', transportDisabled);

  const rateRaw = toFiniteNumber(snap.playbackRate);
  const effectiveRate = castQueueState.pendingRate != null ? castQueueState.pendingRate : (rateRaw ?? 1);
  if (castRateLabel) castRateLabel.textContent = formatCastRate(effectiveRate);
  if (castRateBtn) {
    castRateBtn.setAttribute('aria-label', `Avspillingshastighet: ${formatCastRate(effectiveRate)}`);
    castRateBtn.classList.toggle('is-active', Math.abs(effectiveRate - 1) > 0.001);
    castRateBtn.disabled = noMedia;
  }

  const playing = !snap.isPaused && str(snap.playerState).toUpperCase() === 'PLAYING';
  if (castPlayBtn) {
    setCastButtonIcon(castPlayBtn, playing ? 'pause' : 'play');
    const label = playing ? 'Pause casting' : 'Spill av på TV';
    castPlayBtn.setAttribute('aria-label', label);
    castPlayBtn.title = playing ? 'Pause' : 'Spill av';
    castPlayBtn.disabled = noMedia;
  }

  const canVolume = snap.canControlVolume === true;
  const volumeLevel = clamp(toFiniteNumber(snap.volumeLevel) ?? 1, 0, 1);
  if (castMuteBtn) {
    const muted = snap.isMuted === true || volumeLevel <= 0;
    setCastButtonIcon(castMuteBtn, muted ? 'mute' : 'volume');
    const label = muted ? 'Slå på lyd' : 'Demp lyd';
    castMuteBtn.setAttribute('aria-label', label);
    castMuteBtn.title = label;
    castMuteBtn.disabled = !canVolume;
  }
  if (castVolume) {
    castVolume.disabled = !canVolume;
    if (!castQueueState.volumeDragging) {
      const value = String(volumeLevel);
      if (castVolume.value !== value) castVolume.value = value;
    }
  }

  const tracks = Array.isArray(snap.textTracks) ? snap.textTracks : [];
  const activeIds = Array.isArray(snap.activeTrackIds) ? snap.activeTrackIds : [];
  if (castCaptionBtn) {
    castCaptionBtn.hidden = tracks.length === 0;
    const activeTrack = tracks.find((track) => track.active || activeIds.includes(track.id)) || null;
    const trackLabel = activeTrack ? (activeTrack.label || activeTrack.language || 'Tekst') : 'Av';
    if (castCaptionLabel) castCaptionLabel.textContent = activeTrack ? trackLabel : 'Tekst';
    castCaptionBtn.setAttribute('aria-label', `Tekst: ${trackLabel}`);
    castCaptionBtn.title = `Tekst: ${trackLabel}`;
    castCaptionBtn.classList.toggle('is-active', !!activeTrack);
  }

  const currentTime = Math.max(0, toFiniteNumber(snap.currentTime) ?? 0);
  if (!castQueueState.seekDragging) {
    if (castSeek) {
      castSeek.max = duration !== null ? String(duration) : '100';
      const value = duration !== null ? clamp(currentTime, 0, duration) : 0;
      castSeek.value = String(value);
    }
    if (castCurrentTime) castCurrentTime.textContent = formatDuration(currentTime) || '0:00';
  }
  if (castDuration) {
    castDuration.textContent = duration !== null
      ? (formatDuration(duration) || '0:00')
      : (live ? 'DIREKTE' : '0:00');
  }

  const queueItem = current && !current.live && !live && isPlainObject(current.queueItem)
    ? current.queueItem
    : null;
  const canDownload = !!(queueItem && str(queueItem.url).trim());
  if (castDownloadBtn) {
    castDownloadBtn.hidden = !canDownload;
    const busy = castQueueState.downloadPending || castQueueState.downloadDone;
    castDownloadBtn.disabled = busy;
    castDownloadBtn.classList.toggle('is-done', castQueueState.downloadDone && !castQueueState.downloadPending);
    castDownloadBtn.classList.toggle('is-spinning', castQueueState.downloadPending);
    if (busy) castDownloadBtn.setAttribute('aria-disabled', 'true');
    else castDownloadBtn.removeAttribute('aria-disabled');
    if (castQueueState.downloadPending) setCastButtonIcon(castDownloadBtn, 'loader');
    else if (castQueueState.downloadDone) setCastButtonIcon(castDownloadBtn, 'check');
    else setCastButtonIcon(castDownloadBtn, 'download');
    const downloadLabel = castQueueState.downloadPending
      ? 'Legger i kø …'
      : castQueueState.downloadDone
        ? 'Lagt i kø'
        : 'Last ned';
    castDownloadBtn.setAttribute(
      'aria-label',
      castQueueState.downloadPending
        ? 'Legger i nedlastingskø …'
        : castQueueState.downloadDone
          ? 'Lagt i nedlastingskø'
          : 'Last ned gjeldende'
    );
    castDownloadBtn.title = downloadLabel;
    const labelEl = castDownloadBtn.querySelector('.cast-btn-label');
    if (labelEl) labelEl.textContent = downloadLabel;
  }

  updateCastQueueCount();
  if (castQueueToggleBtn) {
    castQueueToggleBtn.classList.toggle('is-open', !!(castQueueState.active && castQueueState.queueOpen));
  }
  updateCastBarHeight();
}

function handleCastChange(snapshot) {
  const snap = isPlainObject(snapshot) ? snapshot : getCastSnapshot();
  castQueueState.snapshot = snap;

  if (snap.active !== true) {
    const wasActive = castQueueState.active;
    castQueueState.active = false;
    castQueueState.current = null;
    castQueueState.queue = [];
    castQueueState.advancing = false;
    castQueueState.queueOpen = false;
    castQueueState.seekDragging = false;
    castQueueState.volumeDragging = false;
    castQueueState.lastMediaSessionId = null;
    castQueueState.statusOverride = null;
    castQueueState.pendingRate = null;
    castQueueState.downloadPending = false;
    castQueueState.downloadDone = false;
    castQueueState.resolvingDetail = false;
    if (castQueueState.downloadTimer) {
      window.clearTimeout(castQueueState.downloadTimer);
      castQueueState.downloadTimer = null;
    }
    if (castBar) castBar.hidden = true;
    if (castQueuePanel) castQueuePanel.hidden = true;
    document.body.classList.remove('has-cast-session');
    document.body.style.removeProperty('--cast-bar-height');
    if (wasActive) {
      clearSavedCastState();
      announce('Cast-økten er avsluttet.');
    }
    return;
  }

  const wasActive = castQueueState.active;
  castQueueState.active = true;
  document.body.classList.add('has-cast-session');
  if (castBar) castBar.hidden = false;

  const mediaSessionId = snap.mediaSessionId == null ? null : snap.mediaSessionId;
  const mediaChanged = mediaSessionId !== castQueueState.lastMediaSessionId;
  if (mediaChanged) {
    castQueueState.lastMediaSessionId = mediaSessionId;
    castQueueState.statusOverride = null;
    castQueueState.pendingRate = null;
    castQueueState.downloadDone = false;
    if (castQueueState.downloadTimer) {
      window.clearTimeout(castQueueState.downloadTimer);
      castQueueState.downloadTimer = null;
    }
  } else if (castQueueState.pendingRate != null) {
    const actualRate = toFiniteNumber(snap.playbackRate);
    if (actualRate !== null && Math.abs(actualRate - castQueueState.pendingRate) < 0.01) {
      castQueueState.pendingRate = null;
    }
  }

  if (!castQueueState.advancing && playerOpen && playerSession && (mediaChanged || !castQueueState.current)) {
    const captured = currentCastItemFromPlayerSession(playerSession);
    if (captured) castQueueState.current = captured;
  }
  if (!castQueueState.current) restoreSavedCastState(snap);

  const playbackState = str(snap.playerState).toUpperCase();
  if (castQueueState.statusOverride && !castQueueState.advancing
    && (playbackState === 'PLAYING' || playbackState === 'PAUSED' || playbackState === 'BUFFERING')) {
    castQueueState.statusOverride = null;
  }

  if (!wasActive || mediaChanged) renderCastQueue();
  renderCastBar();
  updateCastBarHeight();
  persistCastState();
}

function addToCastQueue(item) {
  if (!castQueueState.active) {
    showToast('Ingen aktiv cast-økt.', 'info');
    return;
  }
  if (!isPlainObject(item) || !str(item.programId).trim()) {
    showToast('Fant ikke avspillings-ID for dette innslaget.', 'error');
    return;
  }
  const programId = str(item.programId).trim();
  const currentId = castQueueState.current ? str(castQueueState.current.programId).trim() : '';
  const duplicate = (currentId && currentId === programId)
    || castQueueState.queue.some((queued) => str(queued.programId).trim() === programId);
  if (duplicate) {
    showToast('Allerede i cast-køen', 'info');
    return;
  }
  const entry = { ...item, programId, live: false };
  castQueueState.queue.push(entry);
  showToast(`Lagt i cast-kø: ${entry.title}`, 'success');
  renderCastQueue();
  renderCastBar();
  updateCastBarHeight();
}

async function performCastQueueLoad(item) {
  try {
    const data = await api('/api/playback/' + encodeURIComponent(item.programId));
    if (!isPlainObject(data) || data.playable === false) {
      const reason = isPlainObject(data) ? str(data.reason).trim() : '';
      throw new Error(reason || 'Innholdet kan ikke spilles av akkurat nå.');
    }
    const streamUrl = safeHttpUrl(data.streamUrl);
    if (!streamUrl) throw new Error('Fant ingen avspillingslenke for dette innholdet.');
    if (!castQueueState.active) throw new Error('Cast-økten er avsluttet.');
    await loadCastItem({
      streamUrl,
      title: item.title,
      poster: item.poster,
      live: false,
    });
    castQueueState.current = { ...item, live: false };
    const snap = getCastSnapshot();
    castQueueState.snapshot = snap;
    if (snap.mediaSessionId != null) castQueueState.lastMediaSessionId = snap.mediaSessionId;
    castQueueState.statusOverride = null;
    castQueueState.pendingRate = null;
    persistCastState();
    showToast(`Spiller neste: ${item.title}`, 'success');
    return true;
  } catch (error) {
    showToast((error && error.message) || 'Kunne ikke spille av neste i cast-køen.', 'error');
    return false;
  }
}

async function handleCastEnded() {
  if (!castQueueState.active || castQueueState.advancing) return;
  if (castQueueState.queue.length === 0) {
    castQueueState.statusOverride = 'Ferdig – ingen flere i cast-køen';
    renderCastBar();
    return;
  }
  const next = castQueueState.queue.shift();
  castQueueState.advancing = true;
  castQueueState.statusOverride = null;
  renderCastQueue();
  renderCastBar();
  const ok = await performCastQueueLoad(next);
  if (!ok && castQueueState.active) {
    castQueueState.queue.unshift(next);
    castQueueState.statusOverride = 'Kunne ikke starte neste i cast-køen';
  }
  castQueueState.advancing = false;
  renderCastQueue();
  renderCastBar();
  updateCastBarHeight();
}

async function playCastQueueItem(item) {
  if (!isPlainObject(item) || !str(item.programId).trim()) return;
  if (!castQueueState.active) {
    showToast('Ingen aktiv cast-økt.', 'info');
    return;
  }
  if (castQueueState.advancing) return;
  const index = castQueueState.queue.indexOf(item);
  if (index >= 0) castQueueState.queue.splice(index, 1);
  castQueueState.advancing = true;
  castQueueState.statusOverride = null;
  renderCastQueue();
  renderCastBar();
  const ok = await performCastQueueLoad(item);
  if (!ok && castQueueState.active) {
    castQueueState.queue.unshift(item);
    castQueueState.statusOverride = 'Kunne ikke starte neste i cast-køen';
  }
  castQueueState.advancing = false;
  renderCastQueue();
  renderCastBar();
  updateCastBarHeight();
}

function onCastQueueListClick(event) {
  const target = event.target instanceof Element
    ? event.target.closest('button[data-cast-action]')
    : null;
  if (!target || !castQueueList || !castQueueList.contains(target)) return;
  const index = Number(target.dataset.castIndex);
  if (!Number.isInteger(index) || index < 0 || index >= castQueueState.queue.length) return;
  const item = castQueueState.queue[index];
  const action = target.dataset.castAction;
  if (action === 'play') {
    castQueueState.queue.splice(index, 1);
    renderCastQueue();
    renderCastBar();
    playCastQueueItem(item);
  } else if (action === 'remove') {
    castQueueState.queue.splice(index, 1);
    renderCastQueue();
    renderCastBar();
    updateCastBarHeight();
  }
}

function cycleCastTextTrack() {
  const snap = getCastSnapshot();
  const tracks = Array.isArray(snap.textTracks) ? snap.textTracks : [];
  if (!tracks.length) return;
  const activeIds = Array.isArray(snap.activeTrackIds) ? snap.activeTrackIds : [];
  const activeIndex = tracks.findIndex((track) => track.active || activeIds.includes(track.id));
  const next = activeIndex + 1 < tracks.length ? tracks[activeIndex + 1] : null;
  castQueueState.statusOverride = null;
  setCastTextTrack(next ? next.id : null).then(() => {
    renderCastBar();
  }).catch(() => {
    showToast('Kunne ikke bytte tekstspor.', 'error');
  });
}

function cycleCastRate() {
  const snap = getCastSnapshot();
  const currentRate = castQueueState.pendingRate != null
    ? castQueueState.pendingRate
    : (toFiniteNumber(snap.playbackRate) ?? 1);
  const index = CAST_RATES.findIndex((rate) => Math.abs(rate - currentRate) < 0.001);
  const next = index >= 0 ? CAST_RATES[(index + 1) % CAST_RATES.length] : CAST_RATES[0];
  if (!setCastRate(next)) {
    showToast('Kunne ikke endre avspillingshastighet.', 'error');
    return;
  }
  castQueueState.pendingRate = next;
  castQueueState.statusOverride = null;
  renderCastBar();
}

async function queueCurrentCastDownload() {
  const current = castQueueState.current;
  if (!current || current.live || castQueueState.downloadPending || castQueueState.downloadDone) return;
  if (!isPlainObject(current.queueItem) || !str(current.queueItem.url).trim()) return;
  const options = buildOptions();
  if (!options) return;

  castQueueState.downloadPending = true;
  if (castQueueState.downloadTimer) {
    window.clearTimeout(castQueueState.downloadTimer);
    castQueueState.downloadTimer = null;
  }
  renderCastBar();

  try {
    const response = await api('/api/jobs', { method: 'POST', body: { items: [current.queueItem], options } });
    adoptJobsFromResponse(response);
    showToast('1 jobb lagt i kø', 'success');
    castQueueState.downloadPending = false;
    castQueueState.downloadDone = true;
    castQueueState.downloadTimer = window.setTimeout(() => {
      castQueueState.downloadTimer = null;
      castQueueState.downloadDone = false;
      renderCastBar();
    }, 2400);
  } catch (error) {
    showToast((error && error.message) || 'Kunne ikke legge i kø.', 'error');
    castQueueState.downloadPending = false;
  }
  renderCastBar();
}

// ------------------------------------------------------------------------
// Trykkrespons (HolyArrs motion.ts)
// ------------------------------------------------------------------------

let pressedNode = null;

function clearPressed() {
  if (!pressedNode) return;
  delete pressedNode.dataset.pressed;
  pressedNode.style.removeProperty('--press-scale');
  pressedNode = null;
}

function pressTargetFor(node) {
  if (!(node instanceof Element)) return null;
  return node.closest('button, a.btn, .chip-btn');
}

function pressKindFor(target) {
  if (target.classList.contains('icon-btn')) return 'round';
  if (target.classList.contains('result-card') || target.classList.contains('shelf-hit') || target.classList.contains('category-tile')) return 'card';
  return 'button';
}

function pressScaleFor(kind) {
  if (prefersReducedMotion()) return 1;
  return { button: 0.97, round: 0.92, card: 0.98, row: 0.98 }[kind] || 0.97;
}

function setPressed(target) {
  if (!target || target.disabled || target.getAttribute('aria-disabled') === 'true') return;
  clearPressed();
  const kind = pressKindFor(target);
  pressedNode = target;
  target.dataset.pressed = '';
  target.style.setProperty('--press-scale', String(pressScaleFor(kind)));
}

function onPressPointerDown(event) {
  if (event.button !== 0 && event.pointerType === 'mouse') return;
  const target = pressTargetFor(event.target);
  if (target) setPressed(target);
}

function onPressKeyDown(event) {
  if (event.repeat || (event.key !== ' ' && event.key !== 'Enter')) return;
  const target = pressTargetFor(event.target);
  if (target) setPressed(target);
}

// ------------------------------------------------------------------------
// Tastatur, synlighet og vindusendring
// ------------------------------------------------------------------------

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'email', 'password', 'number', 'tel']);

// Bare faktiske tekstfelt regnes som skrivefelt. Avkrysningsbokser, radioer og
// brytere skal ikke blokkere hurtigtasten «/».
function isTypingTarget(target) {
  if (!(target instanceof Element)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target.getAttribute('type') || target.type || 'text').toLowerCase();
    return TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

function syncPlayerFullscreen() {
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement || null;
  const active = !!(fsEl && playerMount.contains(fsEl));
  playerMount.classList.toggle('is-fullscreen', active);
  playerStage.classList.toggle('is-fullscreen', active);
}

function onGlobalKeydown(event) {
  if (event.defaultPrevented) return;

  if (playerOpen) {
    const modal = !playerInline && !playerMini;
    const overlayOpen = settingsOpen || drawerOpen;
    const active = document.activeElement;
    const inPlayer = !!(active && playerDialog.contains(active));
    if (modal && event.key === 'Tab') {
      trapFocus(event, playerDialog);
      return;
    }
    if (event.key === 'Escape') {
      // Let the browser leave native fullscreen first; don't close the modal in the same keypress.
      if (document.fullscreenElement || document.webkitFullscreenElement) return;
      const canEscapeClose = modal
        || (playerInline && !overlayOpen && (inPlayer || !isTypingTarget(active)))
        || (playerMini && !overlayOpen && (inPlayer || !active || active === document.body));
      if (canEscapeClose) {
        event.preventDefault();
        closePlayer();
        return;
      }
    }
    // Keyboard media shortcuts when focus is on the modal frame or inside the inline/mini player.
    // Inside the Video.js player, Video.js' own controls and hotkeys take over.
    if (modal || (inPlayer && !overlayOpen)) {
      const activePlayer = playerSession;
      const mediaEl = activePlayer && activePlayer.mediaEl;
      if (!mediaEl) return;
      const insideVideoJs = !!(activePlayer.playerEl && active && (active === activePlayer.playerEl || activePlayer.playerEl.contains(active)));
      if (insideVideoJs) return;
      const targetTag = event.target instanceof Element ? event.target.tagName : '';
      if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT' || targetTag === 'BUTTON' || targetTag === 'A') return;
      const key = event.key.toLowerCase();
      if (key === ' ' || key === 'k') {
        event.preventDefault();
        if (mediaEl.paused) {
          try {
            const playResult = mediaEl.play();
            if (playResult && typeof playResult.catch === 'function') playResult.catch(() => {});
          } catch {
            // ignorer
          }
        } else {
          try { mediaEl.pause(); } catch { /* ignorer */ }
        }
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        const now = toFiniteNumber(mediaEl.currentTime) ?? 0;
        mediaEl.currentTime = Math.max(0, now - 10);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        const now = toFiniteNumber(mediaEl.currentTime) ?? 0;
        const duration = toFiniteNumber(mediaEl.duration) ?? Infinity;
        mediaEl.currentTime = Math.min(duration, now + 10);
      } else if (key === 'm') {
        event.preventDefault();
        mediaEl.muted = !mediaEl.muted;
      }
      return;
    }
    if (modal) return;
  }

  if (settingsOpen && event.key === 'Tab') {
    trapFocus(event, settingsDrawer);
    return;
  }

  if (drawerOpen && event.key === 'Tab') {
    trapFocus(event, downloadDrawer);
    return;
  }

  // Ctrl+K / Cmd+K focuses the topbar search, like HolyArrs' search pill.
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    if (settingsOpen) closeSettings({ restoreFocus: false });
    if (drawerOpen) closeDrawer({ restoreFocus: false });
    focusElement(searchInput);
    searchInput.select();
    return;
  }
  if (event.altKey || event.ctrlKey || event.metaKey) return;

  if (event.key === 'Escape') {
    if (settingsOpen) {
      event.preventDefault();
      closeSettings();
      return;
    }
    if (drawerOpen) {
      event.preventDefault();
      closeDrawer();
      return;
    }
    if (castQueueState.queueOpen) {
      event.preventDefault();
      castQueueState.queueOpen = false;
      renderCastQueue();
      renderCastBar();
      updateCastBarHeight();
      return;
    }
    const activeInSeriesFilter = mode === 'series'
      && document.activeElement instanceof Element
      && document.activeElement.id === 'seriesFilter';
    if (activeInSeriesFilter) {
      event.preventDefault();
      if (document.activeElement.value) clearSeriesFilter();
      return;
    }
    if (mode === 'series' || mode === 'item' || mode === 'category') {
      event.preventDefault();
      goBack();
      return;
    }
    if (mode === 'search' || mode === 'direct') {
      event.preventDefault();
      if (mode === 'search' && document.activeElement === searchInput && searchInput.value.trim() !== '') {
        clearSearchToHome();
      } else {
        goBack();
      }
      return;
    }
    if (document.activeElement === searchInput && searchInput.value !== '') {
      event.preventDefault();
      clearSearchToHome();
    }
    return;
  }

  if (event.key === '/' && !drawerOpen && !settingsOpen && !isTypingTarget(event.target)) {
    event.preventDefault();
    focusElement(searchInput);
    searchInput.select();
  }
}

function onVisibilityChange() {
  if (document.hidden) {
    if (playerOpen && playerSession) rememberSessionProgress(playerSession, { force: true });
    if (pollTimer) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    stopHeroTimer();
    return;
  }
  pollJobs({ force: true });
  scheduleHeroTimer();
}

function onWindowFocus() {
  if (!document.hidden) requestPollSoon();
}

let resizeRaf = null;
function onWindowResize() {
  if (resizeRaf) return;
  resizeRaf = window.requestAnimationFrame(() => {
    resizeRaf = null;
    refreshShelfArrows();
    positionQualityThumb();
    positionPlayerModeThumb();
    positionConcurrencyThumb();
    updateCastBarHeight();
  });
}

// ------------------------------------------------------------------------
// Hendelser og oppstart
// ------------------------------------------------------------------------

function bindEvents() {
  brandHome.addEventListener('click', (event) => {
    event.preventDefault();
    goHome();
  });
  navHome.addEventListener('click', () => goHome());
  navCategories.addEventListener('click', goToCategories);
  navLive.addEventListener('click', goToLive);
  downloadsBtn.addEventListener('click', () => openDrawer());
  miniDock.addEventListener('click', () => openDrawer());
  settingsBtn.addEventListener('click', () => openSettings());
  settingsClose.addEventListener('click', () => closeSettings());
  if (inlinePlayerBack) {
    inlinePlayerBack.addEventListener('click', () => {
      if (playerOpen && playerInline && playerSession && playerSession.phase !== 'error') {
        minimizePlayer({ restoreFocus: true, restoreScroll: true });
      } else {
        closePlayer();
      }
    });
  }
  settingsOverlay.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-close-settings]')) closeSettings();
  });

  searchForm.addEventListener('submit', handleSearchSubmit);
  searchInput.addEventListener('input', handleSearchInput);
  searchClear.addEventListener('click', () => clearSearchToHome());
  searchKbd.addEventListener('click', () => {
    focusElement(searchInput);
    searchInput.select();
  });

  drawerClose.addEventListener('click', () => closeDrawer());
  drawerOverlay.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-close-drawer]')) closeDrawer();
  });
  playerClose.addEventListener('click', () => closePlayer());
  playerOverlay.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-close-player]')) closePlayer();
  });

  playerRetryBtn.addEventListener('click', () => {
    if (playerSession && playerOpen) loadPlayback(playerSession);
  });
  playerQueueBtn.addEventListener('click', queuePlayerItem);
  if (playerNextBtn) {
    playerNextBtn.addEventListener('click', () => {
      if (playerSession && playerOpen) playNextEpisode(playerSession);
    });
  }
  if (playerMiniPlayBtn) playerMiniPlayBtn.addEventListener('click', toggleMiniPlayerPlayback);
  if (playerExpandBtn) playerExpandBtn.addEventListener('click', expandPlayerFromMini);
  if (playerCastNowBtn) {
    playerCastNowBtn.addEventListener('click', () => {
      if (playerSession && playerOpen) switchCastToPlayerSession(playerSession);
    });
  }

  // Cast-kontrollbar og cast-kø.
  if (castPosterBtn) castPosterBtn.addEventListener('click', () => { openCurrentCastDetail().catch(() => {}); });
  if (castTitle) castTitle.addEventListener('click', () => { openCurrentCastDetail().catch(() => {}); });
  if (castPlayBtn) {
    castPlayBtn.addEventListener('click', () => {
      castQueueState.statusOverride = null;
      playPauseCast();
    });
  }
  if (castBackBtn) {
    castBackBtn.addEventListener('click', () => {
      castQueueState.statusOverride = null;
      skipCast(-10);
    });
  }
  if (castForwardBtn) {
    castForwardBtn.addEventListener('click', () => {
      castQueueState.statusOverride = null;
      skipCast(10);
    });
  }
  if (castCaptionBtn) castCaptionBtn.addEventListener('click', cycleCastTextTrack);
  if (castRateBtn) castRateBtn.addEventListener('click', cycleCastRate);
  if (castMuteBtn) {
    castMuteBtn.addEventListener('click', () => {
      toggleCastMute();
    });
  }
  if (castStopBtn) {
    castStopBtn.addEventListener('click', () => {
      castQueueState.queueOpen = false;
      renderCastQueue();
      renderCastBar();
      stopCast();
      updateCastBarHeight();
    });
  }
  if (castDownloadBtn) castDownloadBtn.addEventListener('click', queueCurrentCastDownload);
  if (castQueueToggleBtn) {
    castQueueToggleBtn.addEventListener('click', () => {
      castQueueState.queueOpen = !castQueueState.queueOpen;
      renderCastQueue();
      renderCastBar();
      updateCastBarHeight();
    });
  }
  if (castQueueClose) {
    castQueueClose.addEventListener('click', () => {
      castQueueState.queueOpen = false;
      renderCastQueue();
      renderCastBar();
      updateCastBarHeight();
    });
  }
  if (castQueueList) castQueueList.addEventListener('click', onCastQueueListClick);

  if (castSeek) {
    const endSeekDrag = () => {
      castQueueState.seekDragging = false;
    };
    castSeek.addEventListener('pointerdown', () => {
      castQueueState.seekDragging = true;
    });
    castSeek.addEventListener('input', () => {
      castQueueState.seekDragging = true;
      const value = toFiniteNumber(castSeek.value) ?? 0;
      if (castCurrentTime) castCurrentTime.textContent = formatDuration(value) || '0:00';
    });
    castSeek.addEventListener('change', () => {
      const value = toFiniteNumber(castSeek.value) ?? 0;
      castQueueState.seekDragging = false;
      castQueueState.statusOverride = null;
      seekCast(value);
      renderCastBar();
    });
    castSeek.addEventListener('pointerup', endSeekDrag);
    castSeek.addEventListener('pointercancel', endSeekDrag);
    castSeek.addEventListener('touchend', endSeekDrag);
    castSeek.addEventListener('blur', endSeekDrag);
  }

  if (castVolume) {
    const applyVolume = () => {
      const value = toFiniteNumber(castVolume.value);
      if (value !== null) setCastVolume(value);
    };
    castVolume.addEventListener('pointerdown', () => {
      castQueueState.volumeDragging = true;
    });
    castVolume.addEventListener('input', () => {
      castQueueState.volumeDragging = true;
      applyVolume();
    });
    castVolume.addEventListener('change', () => {
      castQueueState.volumeDragging = false;
      applyVolume();
      renderCastBar();
    });
    castVolume.addEventListener('pointerup', () => {
      castQueueState.volumeDragging = false;
    });
    castVolume.addEventListener('pointercancel', () => {
      castQueueState.volumeDragging = false;
    });
    castVolume.addEventListener('touchend', () => {
      castQueueState.volumeDragging = false;
    });
    castVolume.addEventListener('blur', () => {
      castQueueState.volumeDragging = false;
    });
  }

  outdirInput.addEventListener('input', onOutdirInput);
  for (const input of qualityInputs) {
    input.addEventListener('change', () => {
      if (input.checked && QUALITY_VALUES.has(input.value)) {
        state.settings.quality = input.value;
        persistSettings();
        applyOptionsUI();
      }
    });
  }
  for (const input of concurrencyInputs) {
    input.addEventListener('change', () => {
      if (input.checked) changeConcurrency(Number(input.value));
    });
  }
  for (const input of playerModeInputs) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      state.settings.playerMode = input.value === 'page' ? 'page' : 'popup';
      persistSettings();
      applyOptionsUI();
    });
  }
  if (autoplayNextInput) {
    autoplayNextInput.addEventListener('change', () => {
      state.settings.autoplayNext = autoplayNextInput.checked;
      persistSettings();
    });
  }
  subsInput.addEventListener('change', () => {
    state.settings.subs = subsInput.checked;
    persistSettings();
    applyOptionsUI();
  });
  metadataInput.addEventListener('change', () => {
    state.settings.metadata = metadataInput.checked;
    persistSettings();
  });
  resetOptionsBtn.addEventListener('click', resetOptions);
  if (concurrencyAdvanced) {
    concurrencyAdvanced.addEventListener('toggle', () => {
      persistAdvancedState(concurrencyAdvanced.open);
      if (concurrencyAdvanced.open) window.requestAnimationFrame(positionConcurrencyThumb);
    });
  }

  clearDoneBtn.addEventListener('click', clearFinishedJobs);
  queueRetryBtn.addEventListener('click', () => pollJobs({ force: true }));
  queueListEl.addEventListener('click', onQueueListClick);
  viewEl.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-search-more]') : null;
    if (target) showMoreSearchResults();
  });
  queueCard.addEventListener('pointerdown', () => {
    queuePointerDown = true;
  });
  window.addEventListener('pointerup', endQueuePointer);
  window.addEventListener('pointercancel', endQueuePointer);
  window.addEventListener('blur', flushDeferredQueueRender);

  window.addEventListener('popstate', onPopState);
  window.addEventListener('focus', onWindowFocus);
  document.addEventListener('keydown', onGlobalKeydown, true);
  document.addEventListener('visibilitychange', onVisibilityChange);
  document.addEventListener('fullscreenchange', syncPlayerFullscreen);
  document.addEventListener('webkitfullscreenchange', syncPlayerFullscreen);
  window.addEventListener('resize', onWindowResize);
  window.addEventListener('pagehide', () => {
    if (playerOpen && playerSession) rememberSessionProgress(playerSession, { force: true });
  });

  // Press release can land anywhere (or on window blur), so listen broadly.
  window.addEventListener('pointerdown', onPressPointerDown, true);
  window.addEventListener('pointerup', clearPressed, true);
  window.addEventListener('pointercancel', clearPressed, true);
  window.addEventListener('keydown', onPressKeyDown, true);
  window.addEventListener('keyup', clearPressed, true);
  window.addEventListener('blur', clearPressed);
  document.addEventListener('dragstart', clearPressed, true);
}

function init() {
  state.settings = loadStoredSettings();
  watchProgress = loadWatchProgress();
  const restoredDescriptor = initHistory();
  outdirInput.value = state.settings.outdir ?? '';
  outdirInput.placeholder = state.settings.outdir === null ? 'Henter standardmappe …' : 'Skriv inn en lagringsmappe';
  if (concurrencyAdvanced) concurrencyAdvanced.open = loadAdvancedState();
  applyOptionsUI();
  paintStaticCastIcons();
  bindEvents();
  initCast({ onChange: handleCastChange, onEnded: handleCastEnded });

  if (castBar && typeof ResizeObserver === 'function') {
    castBarObserver = new ResizeObserver(() => updateCastBarHeight());
    castBarObserver.observe(castBar);
  }

  if (qualityGrid) {
    window.requestAnimationFrame(() => {
      positionQualityThumb();
      qualityGrid.classList.add('is-ready');
    });
    if (typeof ResizeObserver === 'function') {
      const qualityObserver = new ResizeObserver(() => positionQualityThumb());
      qualityObserver.observe(qualityGrid);
    }
  }
  if (concurrencyGrid) {
    window.requestAnimationFrame(() => {
      positionConcurrencyThumb();
      concurrencyGrid.classList.add('is-ready');
    });
    if (typeof ResizeObserver === 'function') {
      const concurrencyObserver = new ResizeObserver(() => positionConcurrencyThumb());
      concurrencyObserver.observe(concurrencyGrid);
    }
  }
  if (playerModeGrid) {
    window.requestAnimationFrame(() => {
      positionPlayerModeThumb();
      playerModeGrid.classList.add('is-ready');
    });
    if (typeof ResizeObserver === 'function') {
      const playerModeObserver = new ResizeObserver(() => positionPlayerModeThumb());
      playerModeObserver.observe(playerModeGrid);
    }
  }

  renderHealth();
  updateSearchAffordances();
  if (restoredDescriptor) {
    rebuildFromDescriptor(restoredDescriptor);
  } else {
    renderView();
    loadHome();
  }
  renderQueue();
  refreshHealth();
  syncConcurrencyOnInit();
  pollJobs({ force: true });
}

init();
