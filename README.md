# NRK TV - GUI

**Uoffisiell / unofficial.** Lokal web-UI for å søke etter og laste ned
TV-innhold fra NRK (tv.nrk.no) med valgfri kvalitet, undertekster og metadata.
Ikke tilknyttet, godkjent av eller støttet av NRK.

Basert på de samme idéene som [jenslys/nrkdl](https://github.com/jenslys/nrkdl),
men uten den gamle limkoden: søk og katalog går mot NRKs psapi-endepunkter, og
selve nedlastingen gjøres av `yt-dlp` (som allerede har en vedlikeholdt
NRK-extractor).

> **Uoffisiell og kun til personlig bruk.** Prosjektet bruker NRKs offentlige
> psapi-endepunkter uten godkjenning fra NRK; NRKs vilkår for API, innhold og
> varemerker gjelder. Innholdet tilhører NRK – se
> [NRKs opphavsrett](https://www.nrk.no/etikk/opphavsrett-pa-nrk.no-1.2843522).
> NRK blokkerer utenlandske IP-er/VPN, så du må være på norsk nett. Se
> [LEGAL.md](LEGAL.md) for lovgrunnlag og praktiske grenser.

## Ansvarsfraskrivelse

Dette er et uoffisielt hobbyprosjekt uten tilknytning til, godkjennelse fra
eller støtte fra NRK. «NRK», «NRK TV» og NRK-logoer er varemerker for Norsk
rikskringkasting AS. Prosjektet inneholder eller distribuerer ingen NRK-video,
-lyd, -bilder, -logoer eller annet NRK-innhold; skjermbildene bruker syntetiske
plassholdere. Programvaren kaller NRKs offentlige API-er ved kjøring, og NRKs
egne vilkår for API, innhold og varemerker gjelder i tillegg til denne
ansvarsfraskrivelsen.

Prosjektet er laget for lokal, privat og ikke-kommersiell bruk. Ikke eksponer
serveren offentlig, ikke bruk den til massearkivering eller videredeling, og
ikke bygg inn omgåelse av geoblokkering, innlogging eller DRM. Du er selv
ansvarlig for at bruk og nedlasting er lovlig etter åndsverkloven, NRKs vilkår
og reglene der du bor. Programvaren leveres «som den er» uten garantier; bruk på
eget ansvar. AGPL-lisensen gjelder bare kildekoden og gir ingen rettigheter til
NRKs innhold eller varemerker. Se [LEGAL.md](LEGAL.md) for kilder og mer detaljer.

## Skjermbilder

Skjermbildene er tatt av appens eget grensesnitt med syntetiske plassholdere;
verken NRKs programbilder, logoer eller virkelige programtitler vises.
Grensesnittet låner mønstre fra [HolyArrs](https://github.com/HolyArrs/HolyArrs)
(AGPL-3.0): kanttoning på hyller og grupperte innstillingskort med ikonfliser,
«Avansert»-seksjon og egne rader for brytere. Skjermbildene «Spiller på siden»
og «Minispiller» viser plassholdervideo i en syntetisk spillerscene.

### Forside

![Forside med Fortsett å se, anbefalinger, direktekanaler og Cast nå](screenshots/hjem.png)

### Cast-kontroll og cast-kø

![Cast-kontrolllinje med sentrert play-knapp og åpen cast-kø](screenshots/cast-ko.png)

### Innstillinger

![Innstillingsskuff med grupperte kort for lagring, nedlasting, avspilling og tillegg](screenshots/innstillinger.png)

### Spiller på siden

![Spiller åpnet som egen side med Tilbake-knapp](screenshots/spiller-pa-siden.png)

### Minispiller

![Minispiller nederst til venstre over forsiden med pause, åpne igjen og lukk](screenshots/minispiller.png)

### Serie og episoder

![Serievisning med episoder og cast-knapper](screenshots/serie.png)

### Mobil

![Mobilvisning med cast-kontrolllinje](screenshots/mobil.png)

## Krav

- Python 3.10+ med `yt-dlp` importerbar (`pip install -r requirements.txt`)
- `ffmpeg` i PATH (for sammenslåing av video+lyd, undertekster og metadata)

## Start

```bash
git clone https://github.com/DarkyGuld/NRK-TV-GUI.git
cd NRK-TV-GUI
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
docker build -t nrk-tv-gui .
docker run --rm -p 8765:8765 -v "$PWD/downloads:/downloads" nrk-tv-gui
```

Containeren kjører som uid 1000 (`nrk`); hvis `downloads` eies av en annen
bruker, kjør med `--user "$(id -u):$(id -g)"` (Compose: legg til
`user: "${UID:-1000}:${GID:-1000}"` under `nrk-tv-gui`).

Casting fungerer som ellers: Cast-utvidelsen kjører i nettleseren på
vertsmaskinen (Chrome/Chromium med Cast-støtte), mens TV-en henter strømmen
direkte fra NRKs CDN.

## Personvern og tredjepartsforespørsler

- Appen har ingen kontoer, annonser, analyse eller sporing. Innstillinger,
  cast-kø og «Fortsett å se»-posisjoner lagres bare lokalt i nettleseren
  (`localStorage`/`sessionStorage`, bl.a. `nrk-tv-gui.watch-progress.v1`).
- Når appen henter katalog, søk, avspilling eller direktestrøm, kontakter
  nettleseren/serveren NRKs API-er og CDN-er. NRK mottar da IP-adresse og
  forespørsler.
- Cast-sender-SDK-et lastes fra `https://www.gstatic.com/` (Google) når appen
  åpnes, og Cast-utvidelsen i Chrome kontakter Google/Cast-enheter på
  nettverket etter Googles vilkår.
- Nedlastinger lagres lokalt i valgt mappe og sendes ikke videre av appen.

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
- **Innstillinger**: egen innstillingsskuff med grupperte kort for lagring,
  kvalitet, avansert samtidighet, avspilling og tillegg. Endringer lagres
  automatisk lokalt, og åpne «Avansert»-valg huskes.
- **Spilleråpning**: velg mellom **Popup** (overlegg, standard) og **På siden**
  (YouTube-lignende egen visning med spilleren øverst, tittel og handlinger
  under og «Tilbake»-knapp). «Tilbake» eller navigasjon fra denne visningen
  minimerer spilleren i stedet for å stoppe den.
- **Fortsett å se**: avspillingsposisjon huskes lokalt per program og episode.
  Forsiden får en «Fortsett å se»-hylle med fremdriftslinje, spillerknapper blir
  «Fortsett», og episode-rader viser fremdrift eller «Sett»-merke. Når du åpner
  samme innhold igjen, fortsetter avspillingen der du slapp.
- **Neste episode og autoplay**: episoder i serier får en «Neste episode»-knapp
  i spilleren. Innstillingen «Spill neste episode automatisk» (på som standard)
  starter neste episode når en episode er ferdig – også når spilleren ligger som
  minispiller.
- **Minispiller**: når du forlater «På siden»-spilleren eller blar videre,
  festes videoen nederst til venstre med pause/spill av, åpne igjen og lukk.
  Avspillingen og posisjonen fortsetter mens du bruker resten av appen.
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
  hastighet/ETA, avbryt, åpne mappe og fjerning av avsluttede jobber. Køen
  ligger i nedlastingsskuffen og innstillinger i egen innstillingsskuff, og en
  liten nedlastingsbar vises nederst mens noe lastes ned.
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
- `LICENSE`, `THIRD_PARTY_NOTICES.md` og `LEGAL.md` – lisens (AGPL-3.0),
  tredjepartsnotiser og juridisk informasjon/kilder

## API (internt)

Serveren har et lite JSON-API som frontend bruker:
`/api/health`, `/api/settings` (GET/POST), `/api/home`, `/api/live`,
`/api/live/playback/<channelId>`, `/api/category/<id>`,
`/api/recommendations/<id>`, `/api/playback/<programId>`, `/api/search?q=`,
`/api/series/<id>`, `/api/probe?url=`, `/api/jobs` (GET/POST),
`/api/jobs/<id>/cancel`, `/api/jobs/<id>/open`, `/api/jobs/<id>` (DELETE) og
`/api/jobs/clear`.

## Design

Design tokens og interaksjonsmønstre i `static/css/` og `static/app.js` er tilpasset fra [HolyArrs](https://github.com/HolyArrs/HolyArrs) (AGPL-3.0): mørke fargetokens, typografi, knappevarianter, statuspiller, segmentkontroll, svitsjer, fremdriftslinje, skjelett-shimmer, fokusring og trykkrespons. I tillegg er kanttoning på hyller (edgeFade), grupperte innstillingskort med ikonfliser, «Avansert»-seksjon og bryterrader hentet fra HolyArrs sine SettingsCard-/SettingsTile-/SettingsGroup-mønstre. HolyArrs-logoen, navigasjonen og alt annet innhold er ikke en del av dette brukergrensesnittet.

Avspillingen bruker [Video.js](https://videojs.org/) v10 (Apache-2.0) med
`<hlsjs-video>`-adapteren for HLS. Video.js 10.10.0, hls.js og Google
Cast-utvidelsen er selvhostet lokalt under `static/vendor/videojs/` (fra
`@videojs/cdn@10.10.0`), slik at spilleren også virker uten tilgang til
offentlige CDN-er. Cast-sender-SDK-et lastes fra `gstatic.com` når appen åpnes
(nødvendig for den vedvarende cast-kontrollbaren); det er den eneste eksterne
SDK-forespørselen utenom NRKs egne API-er og strømmer.

## Lisens

Koden er lisensiert under GNU AGPL v3.0 – se `LICENSE`. Tredjepartsnotiser
(Video.js/hls.js Apache-2.0, HolyArrs AGPL-3.0 og Google Cast SDK) står i
`THIRD_PARTY_NOTICES.md`. NRK-innhold og -varemerker er ikke en del av lisensen;
se `LEGAL.md` for kilder og praktiske grenser.
