# NRK Nedlaster

Lokal web-UI for å søke etter og laste ned TV-innhold fra NRK (tv.nrk.no) med
valgfri kvalitet, undertekster og metadata.

Basert på de samme idéene som [jenslys/nrkdl](https://github.com/jenslys/nrkdl),
men uten den gamle limkoden: søk og katalog går mot NRKs psapi-endepunkter, og
selve nedlastingen gjøres av `yt-dlp` (som allerede har en vedlikeholdt
NRK-extractor).

> Kun til personlig bruk. Innholdet tilhører NRK – se
> [NRKs opphavsrett](https://www.nrk.no/etikk/opphavsrett-pa-nrk.no-1.2843522).
> NRK blokkerer utenlandske IP-er/VPN, så du må være på norsk nett.

## Ansvarsfraskrivelse

Dette er et uoffisielt hobbyprosjekt uten tilknytning til, godkjennelse fra
eller støtte fra NRK. Prosjektet inneholder eller distribuerer ingen NRK-innhold,
logoer eller varemerker; NRK-innhold og varemerker tilhører NRK. Programvaren er
et verktøy tiltenkt personlig bruk, og du er selv ansvarlig for at bruk og
nedlasting er lovlig etter åndsverkloven, NRKs vilkår og reglene der du bor.
Programvaren leveres «som den er» uten garantier; bruk på eget ansvar.
AGPL-lisensen gjelder bare kildekoden og gir ingen rettigheter til NRKs innhold
eller varemerker.

## Krav

- Python 3.10+ med `yt-dlp` importerbar (`pip install -r requirements.txt`)
- `ffmpeg` i PATH (for sammenslåing av video+lyd, undertekster og metadata)

## Start

```bash
cd ~/nrk-web
pip install -r requirements.txt    # hvis yt-dlp ikke allerede er installert
./start.sh
# eller: python3 server.py
```

Serveren lytter på `http://127.0.0.1:8765/` og åpner nettleseren automatisk.
Valgfrie flagg:

```bash
python3 server.py --no-open          # ikke åpne nettleser
python3 server.py --port 9000        # annen port
python3 server.py --host 0.0.0.0     # eksponer på lokalnettet (ikke anbefalt)
```

Miljøvariabler: `NRK_WEB_PORT`, `NRK_WEB_HOST`, `NRK_WEB_NO_OPEN` og
`NRK_WEB_OUTDIR` (standard `~/Downloads/NRK`).

## Docker

```bash
mkdir -p downloads
docker compose up -d --build
# åpne http://127.0.0.1:8765/
```

Nedlastinger havner i `./downloads` (mappes til `/downloads` i containeren).
Annen port på vertsmaskinen: `NRK_WEB_PORT=9000 docker compose up -d`.

Uten Compose:

```bash
docker build -t nrk-nedlaster .
docker run --rm -p 8765:8765 -v "$PWD/downloads:/downloads" nrk-nedlaster
```

Containeren kjører som uid 1000 (`nrk`); hvis `downloads` eies av en annen
bruker, kjør med `--user "$(id -u):$(id -g)"` (Compose: legg til
`user: "${UID:-1000}:${GID:-1000}"` under `nrk-web`).

Casting fungerer som ellers: Cast-utvidelsen kjører i nettleseren på
vertsmaskinen (Chrome/Chromium med Cast-støtte), mens TV-en henter strømmen
direkte fra NRKs CDN.

## Hva den kan

- **Forside med anbefalinger**: hero, anbefalte rader, «Mest sett» og kategorier fra NRKs forside
- **Direktekanaler**: NRK1, NRK2, NRK3, NRK Super og NRK Tegnspråk med «sender nå»-info,
  spillbare direkte i samme Video.js-spiller. Full norsk tekst (`Norsk`) velges automatisk
  når kanalen har teksting.
- **Casting**: Chromecast via Google Cast-utvidelsen (samme standard skall har AirPlay-knapp
  i Safari). Krever Chrome/Chromium med Cast-støtte, internett for Googles Cast SDK og en
  Cast-enhet på samme nett; selve strømmen sendes fra NRKs CDN, ikke fra localhost.
- **Cast-kontrollbar og cast-kø**: mens en Cast-økt er aktiv vises en vedvarende kontrolllinje
  nederst med play/pause, spol, tekst, hastighet, volum, nedlasting og stopp. Klikk på tittel
  eller bilde i linja for å gå til serien/programmet. «Legg i cast-kø» legger programmer og
  episoder i en egen cast-kø som automatisk spiller av neste innslag når forrige er ferdig.
- **Cast nå**: egen knapp på forsiden, detaljsider, episode-rader og i spilleren som starter
  casting med en gang – eller bytter TV-innhold direkte hvis en Cast-økt allerede er aktiv.
  «Legg i kø» er fortsatt nedlastingskøen.
- **Kategorier**: bla gjennom NRKs kategorier (film, dokumentar, serier, barn, sport …)
- **Direkte avspilling**: se videoene i nettleseren med HLS-spiller, undertekster og
  «Legg i kø» (nedlasting) – uten å forlate siden
- **Detaljer og anbefalinger**: sesonger, episoder, metadata og «Se også»-forslag
- **Søk** etter serier, programmer og episoder (NRKs søke-API), med «Vis flere treff»
- **Direkte URL**: lim inn en tv.nrk.no-lenke i søkefeltet
- **Serier**: bla gjennom sesonger/episoder og velg enkeltvis eller hele sesonger
- **Kvalitet**: beste tilgjengelige, 1080p, 720p, 540p, 360p eller kun lyd (MP3)
- **Undertekster**: lagrer `.srt` og brenner inn tekstsporet i videoen
- **Metadata**: skriver metadata inn i fila
- **Kø**: 1–3 samtidige nedlastinger (valgbart), med synlig fremdriftslinje,
  hastighet/ETA, avbryt, åpne mappe og fjerning av avsluttede jobber. Kø og
  innstillinger ligger i en skyvedrawer, og en liten nedlastingsbar vises nederst
  mens noe lastes ned.
- **Tastatur**: `/` eller `Ctrl+K` fokuserer søket, `Esc` lukker spiller/drawer eller går tilbake
- **Nettleserhistorikk**: tilbake/frem virker mellom forside, kategorier, søk og detaljer
- Standardmappe: `~/Downloads/NRK` (kan endres i UI-et)

Filer lagres med ryddig struktur, f.eks.:

```
~/Downloads/NRK/
  Exit/
    Sesong 02/
      Exit - S02E06 - Selg! Selg! Selg!.mp4
      Exit - S02E06 - Selg! Selg! Selg!.nb-ttv.srt
```

## Filer

- `server.py` – HTTP-server (stdlib), NRK-søk/katalog, anbefalinger, avspilling og jobbkø med yt-dlp
- `static/` – frontend uten byggesteg: `index.html`, `app.js`, `js/`-moduler (api, cast, format, ikoner, hjelpere),
  `css/`-stilark og `vendor/videojs/` (selvhostet Video.js 10)
- `start.sh` – startskript
- `Dockerfile`, `docker-compose.yml`, `.dockerignore` – containeroppsett med ffmpeg og yt-dlp
- `requirements.txt` – Python-avhengighet (`yt-dlp`)
- `LICENSE` og `THIRD_PARTY_NOTICES.md` – lisens (AGPL-3.0) og tredjepartsnotiser

## API (internt)

Serveren har et lite JSON-API som frontend bruker:
`/api/health`, `/api/settings` (GET/POST), `/api/home`, `/api/live`,
`/api/live/playback/<channelId>`, `/api/category/<id>`,
`/api/recommendations/<id>`, `/api/playback/<programId>`, `/api/search?q=`,
`/api/series/<id>`, `/api/probe?url=`, `/api/jobs` (GET/POST),
`/api/jobs/<id>/cancel`, `/api/jobs/<id>/open`, `/api/jobs/<id>` (DELETE) og
`/api/jobs/clear`.

## Design

Design tokens og interaksjonsmønstre i `static/style.css` og `static/app.js` er tilpasset fra [HolyArrs](https://github.com/HolyArrs/HolyArrs) (AGPL-3.0): mørke fargetokens, typografi, knappevarianter, statuspiller, segmentkontroll, svitsjer, fremdriftslinje, skjelett-shimmer, fokusring og trykkrespons. HolyArrs-logoen, navigasjonen og alt annet innhold er ikke en del av dette brukergrensesnittet.

Avspillingen bruker [Video.js](https://videojs.org/) v10 (Apache-2.0) med
`<hlsjs-video>`-adapteren for HLS. Video.js 10.10.0, hls.js og Google
Cast-utvidelsen er selvhostet lokalt under `static/vendor/videojs/` (fra
`@videojs/cdn@10.10.0`), slik at spilleren også virker uten tilgang til
offentlige CDN-er. Cast-sender-SDK-et lastes fra `gstatic.com` når appen åpnes
(nødvendig for den vedvarende cast-kontrollbaren); det er den eneste eksterne
forespørselen appen gjør.

## Lisens

Koden er lisensiert under GNU AGPL v3.0 – se `LICENSE`. Tredjepartsnotiser
(Video.js/hls.js Apache-2.0, HolyArrs AGPL-3.0 og Google Cast SDK) står i
`THIRD_PARTY_NOTICES.md`. NRK-innhold er ikke en del av lisensen.
