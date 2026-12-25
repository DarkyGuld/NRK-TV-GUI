# Juridisk informasjon og kilder

Sist kontrollert mot offentlige kilder: 25. desember 2026.

Dette er en kort, praktisk gjennomgang – **ikke juridisk rådgivning**. Ingen
ansvarsfraskrivelse, lisens eller forsiktighetsregel kan garantere at NRK,
GitHub eller andre ikke sender klage eller går til søksmål. Kontakt en norsk
immaterialrettsadvokat hvis prosjektet blir større, kommersielt eller mottar
klage.

## Hva repoet inneholder – og ikke inneholder

- Kildekoden er eget åndsverk og inneholder ingen NRK-video, -lyd, -bilder,
  -logoer eller kopiert NRK-kode.
- Skjermbildene i `screenshots/` viser appens eget grensesnitt med syntetiske
  plassholdere (nøytrale titler og bakgrunner), ikke NRKs programbilder,
  logoer eller programtitler.
- Ved kjøring kaller appen NRKs offentlige API-er (`psapi.nrk.no` og
  `pages.tv.api.nrk.no`), og Chromecast-enheten henter selve strømmen fra NRKs
  CDN. Cast-sender-SDK-et lastes fra Google (`www.gstatic.com`).

## Åndsverkloven (LOV-2018-06-15-40)

- **§ 3** gir rettighetshaver enerett til eksemplarfremstilling og tilgjengelig-
  gjøring. Tredje ledd om ulovlige kilder gjelder bruk av verk «som åpenbart i
  strid med denne loven er gjort tilgjengelig for allmennheten» og er «egnet
  til å skade opphavers økonomiske interesser i vesentlig grad». NRKs egne
  åpne strømmer er ikke en slik kilde; bestemmelsen blir aktuell hvis man
  omgår geoblokkering, innlogging, DRM eller lignende. Appen inneholder ingen
  slik omgåelse.
- **§ 26 (kopiering til privat bruk)** tillater at «enkelte eksemplar av et
  offentliggjort verk» fremstilles «til privat bruk» når det «ikke skjer i
  ervervsøyemed eller på grunnlag av et verk som er gjengitt i strid med denne
  loven». Eksemplarene «må ikke brukes i annet øyemed». For **filmverk** gir
  første ledd ikke rett til å la fremstillingen utføre «ved fremmed hjelp».
  Det gir et begrenset rom for noen få private nedlastinger fra lovlig kilde;
  massearkivering av hele serier/kataloger, deling eller kommersiell bruk
  faller utenfor. Om brudd på NRKs API-vilkår også gjør kilden «ulovlig» etter
  § 26 er uavklart.
- **§ 24 (databaser)** verner hele eller vesentlige deler av en database, og
  gjentatt/systematisk uttrekk av mindre deler kan rammes. Å speile eller
  systematisk hente hele NRK-katalogen er derfor mer risikabelt enn vanlig
  lokal, enkeltvis bruk.
- **§ 29 (sitat)** tillater sitat «i samsvar med god skikk og i den utstrekning
  formålet betinger». For kunstverk og fotografier er sitatretten generelt
  snever (Prop. 104 L (2016–2017)). Derfor er README-skjermbildene uten NRKs
  programbilder/logoer; å vise slike offentlig er den enkleste kandidaten for
  en klage.
- **§§ 78–82** handler om forbud, straff (inntil 1 år, 3 år ved grove brudd),
  erstatning/vederlag og fjerning. **§ 81** gjelder også ved medvirkning, og
  straffeloven §§ 15 og 21 gjør medvirkning straffbar når ikke annet er bestemt.
  Å distribuere et verktøy som gjør det enkelt å kopiere store mengder film kan
  derfor i verste fall bli vurdert som medvirkning, selv om kildekoden i seg
  selv er egen.

## Varemerker (varemerkeloven, LOV-2010-03-26-8)

- NRK har registrerte varemerker for «NRK» (bl.a. registrering 278832 og
  264412, se Patentstyret). «NRK» er et kjent kringkastingsmerke.
- **§ 4** forbyr bruk i næringsvirksomhet som skaper forvekslingsrisiko eller
  uriktig inntrykk av tilknytning; annet ledd gir utvidet vern for kjente merker.
  Et rent hobbyprosjekt uten inntekter faller trolig utenfor «næringsvirksomhet»,
  men dette er ikke sikkert – donasjoner, sponsing, salg eller bruk i en
  virksomhet kan endre vurderingen.
- **§ 5 annet ledd bokstav c** tillater bruk av andres merke for å identifisere
  eller henvise til merkehavers varer/tjenester når det er nødvendig for å angi
  bruksformålet og skjer i samsvar med god forretningsskikk. Deskriptiv omtale
  som «fungerer med NRK TV» er tryggere enn å bruke navnet som eget produktnavn.
- Prosjektnavnet «NRK TV - GUI» er valgt av brukeren, men ligner et
  produktnavn og kan derfor gi en viss forvekslings-/tilknytningsrisiko. Av den
  grunn står «Uoffisiell / unofficial» tydelig i README, repo-beskrivelse og
  app-footer, og prosjektet bruker verken NRK-logo, NRK-font eller NRKs
  visuelle identitet. Dette reduserer risikoen, men fjerner den ikke. Ikke
  bruk NRK-logoer uten skriftlig forhåndsgodkjenning (NRK krever dette for all
  ekstern logobruk).
- **§§ 57–61** gir grunnlag for forbud, erstatning/vederlag og straff (inntil
  1 år, 3 år ved særlig skjerpende omstendigheter).

## NRKs egne vilkår

- NRKs opphavsrettsside sier at nettsidene og enkeltelementer som logoer,
  fotografier og filmklipp ikke kan kopieres, reproduseres, republiseres,
  lastes ned eller gjengis uten skriftlig forhåndsgodkjenning, og at unntaket
  gjelder «bruk til privat, ikke-kommersiell bruk». Den offentlige README-en er
  ikke privat, så den kan ikke uten videre påberope seg dette unntaket.
- NRKs PSAPI-dokumentasjon sier bl.a.:
  > «All bruk med intensjon om a skape andre tjenester eller applikasjoner
  > tilgjengelig for allmennheten er forbudt.»
  >
  > «Live strømmer og kanaler fra NRK Radio og TV er utviklet for privat bruk,
  > og enhver annen bruk av disse for å skape nye tjenester, uten godkjenning
  > av NRK, er derfor ikke tillatt.»
  >
  > «Publiserte bilder, tekster og metadata i NRK TV katalogen … er beskyttet
  > av opphavsrett og skal merkes i henhold til åndsverkloven §5.»
- Appen er laget for lokal, privat og enkeltbruker-bruk og binder som standard
  til `127.0.0.1`, men kildekoden er offentlig og kan lastes ned av alle. NRK
  kan derfor mene at prosjektet er en «applikasjon tilgjengelig for
  allmennheten». Dette er den mest uavklarte termrisikoen. Vil du redusere den:
  ikke drift en offentlig instans, ikke legg til flerbruker/offentlig hosting,
  og vurder å be NRK om skriftlig avklaring/tillatelse (`info@nrk.no`, eller
  `innholdssalg@nrk.no` for lisensiering).
- Appen bruker NRKs API uten godkjenning. NRK kan når som helst endre eller
  blokkere API-et; det er ikke et rettsbrudd i seg selv å få avslag.

## Personvern / GDPR (kort)

- Appen har ingen kontoer, annonser, analyse eller sporing. Innstillinger og
  cast-kø lagres lokalt i nettleseren (`localStorage`/`sessionStorage`).
- Når appen henter katalog, søk, avspilling eller direktestrøm, mottar NRK
  brukerens IP-adresse og forespørsler. Når appen åpnes, lastes Google Cast
  SDK fra `www.gstatic.com`, slik at Google mottar en vanlig nettverks-
  forespørsel. Cast-utvidelsen i Chrome kontakter også Cast-enheter/Google etter
  egne vilkår.
- Personopplysningsloven/GDPR artikkel 2(2)(c) unntar typisk behandling som en
  privatperson gjør i rent personlig/husholdningsøyemed; dette gjelder ikke hvis
  prosjektet blir kommersielt eller offentlig tjeneste.

## GitHub og håndheving i praksis

- GitHub kan fjerne eller deaktivere innhold etter DMCA-klage, og kan suspendere
  kontoen ved varemerkerapport der bruken villeder om tilknytning. En
  ansvarsfraskrivelse i README hindrer ikke en slik rapport, men tydelig
  «uoffisiell»-merking og ingen NRK-bilder gjør terskelen høyere.
- Hvis NRK eller GitHub tar kontakt: svar raskt og ryddig, fjern det som
  eventuelt kreves, og ikke send motvarsel uten juridisk vurdering. Ha en
  nøytral navne- og skjermbildeplan klar (f.eks. «TV-katalog-GUI»).

## Praktiske kjøreregler for dette repoet

1. Ikke legg inn NRK-video, -lyd, -bilder, -logoer, -font eller kopiert
   NRK-innhold i repoet, README eller skjermbilder.
2. Hold appen lokal og privat: ikke offentlig hosting, ikke `0.0.0.0`-eksponering
   mot internett, ikke flerbruker, ikke masse-/katalogarkivering.
3. Ikke bygg inn omgåelse av geoblokkering, innlogging, DRM eller betalingsmurer.
4. Behold kildehenvisning («Kilde: NRK») og denne ansvarsfraskrivelsen.
5. Ved kommersialisering, donasjoner eller offentlig tilgjengeliggjøring: skaff
   juridisk vurdering og kontakt NRK først.

## Kilder (åpnet 25.12.2026)

- Åndsverkloven: https://lovdata.no/dokument/NL/lov/2018-06-15-40
- Varemerkeloven: https://lovdata.no/dokument/NL/lov/2010-03-26-8
- Markedsføringsloven: https://lovdata.no/dokument/NL/lov/2009-01-09-2
- Straffeloven: https://lovdata.no/dokument/NL/lov/2005-05-20-28
- Personopplysningsloven: https://lovdata.no/dokument/NL/lov/2018-06-15-38
- GDPR: https://eur-lex.europa.eu/eli/reg/2016/679/oj
- Prop. 104 L (2016–2017): https://www.regjeringen.no/no/dokumenter/prop.-104-l-20162017/id2547943
- NRK opphavsrett: https://www.nrk.no/etikk/opphavsrett-pa-nrk.no-1.2843522
- NRK PSAPI-vilkår: https://psapi.nrk.no/documentation
- NRK design/logo: https://info.nrk.no/design/profiler/hovedidentitet/merking-og-logo
- Patentstyret «NRK»: https://tidende.patentstyret.no/varemerke/sak/VM201410030
- GitHub DMCA: https://docs.github.com/en/site-policy/content-removal-policies/dmca-takedown-policy
- GitHub varemerker: https://docs.github.com/en/site-policy/content-removal-policies/github-trademark-policy
