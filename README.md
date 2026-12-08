# SezBots

Agar.io-monibotti **Android Firefoxille + Violentmonkeylle**. Perustuu
`Ni.zip`in ScarzBots-bottiin, mutta on portattu yhdeksi userscriptiksi,
brändätty SezBotsiksi ja laajennettu **EMG-tilalla**.

## Tiedostot

- `SezBots.user.js` — koko botti yhdessä tiedostossa.
- `SezBots.apk` — patkattu Android-sovellus (guest-bots.apk:sta).
- `tests/sezbot_logic.test.js` — liikkumis- ja tilalogiikan testit.
- `tests/sezbot_ws.test.js` — WebSocket-handshaken, spawn-nimen, solun ID:n,
  avainten rotaation ja move-paketin testi.
- `Ni.zip` — alkuperäinen Chrome-laajennus, mukana vain referenssinä.
- `guest-bots.apk` — alkuperäinen Party Companion 1.0.3 -APK, referenssinä.

## Asennus: Android Firefox + Violentmonkey

1. Asenna **Firefox for Android**.
2. Asenna **Violentmonkey** Mozillan lisäosista.
3. Avaa `SezBots.user.js` raakalinkkinä (esim. GitHubin raw-URL) tai tuo
   tiedosto Violentmonkeyn dashboardista.
4. Tarkista asennusnäkymästä, että skripti injektoidaan sivun kontekstiin.
   Tiedostossa on `@grant none` ja `@inject-into page`, joten WebSocket-hook
   toimii Firefoxin sivukontekstissa.
5. Mene `agar.io`-sivulle, liity peliin ja paina yläpalkin **Start**.

## Käyttö

Yläpalkin napit:

- **Start / Stop** — käynnistää tai pysäyttää botit.
- **AI** — farmaa ruokaa ja jahtaa pienempiä pelaajia.
- **VSH** — virus shield -tila.
- **EMG** — kiirehtii sinun luo, väistää uhkia, ei kerää ruokaa.
- **SPLIT / FEED** — split ja massan syöttö kaikille boteille.
- **⚙** — botin nimi, bot-määrä ja keybindit.

Oletusbotmäärä on automaattinen: **50 puhelimella** ja **150 työpöydällä**.
Puhelimella 20–50 on selvästi kevyempi; asetuksista voi laskea määrää.

## EMG-tila

EMG on tarkoitettu tilanteeseen, jossa kaikkien bottien pitää tulla nopeasti
sinun luo:

- Botit suuntaavat sinun soluusi (tai viimeisimpään cursor-targettiin).
- Isommat pelaajat väistetään sivuttaisliikkeellä, ei peruuttamalla.
- Viruksia väistetään vain, jos botti on tarpeeksi iso puhkeamaan niihin
  (massa `size² / 100 >= 132`).
- Ruokaa **ei** kerätä EMG:ssä.
- Jos botti on isompi kuin sinun solusi, se pysähtyy turvaväliin, ettei syö
  sinua.
- Pelaajan nimi kannattaa pitää eri nimenä kuin botin nimi. Jos nimet ovat
  samat, botti tunnistaa sinut silti WebSocketista kaapattujen solun ID:iden
  kautta.

## Normaali tila

- AI farmaa ruokaa ja jahtaa pienempiä pelaajia.
- Kun botti on matkalla (follow/chase), se poimii vain **aivan vieressä**
  olevan food massan.
- EMG:ssä vieressä olevaa ruokaa ei poimita.

## Suorituskyky ja optimoinnit

- Mobiililla oletus on 50 bottia; työpöydällä 150.
- Liikkumisloopin tahti on mobiililla 50 ms ja työpöydällä 40 ms.
- Pellet-haku välimuistitetaan 1,5 s (mobiili) / 1 s (työpöytä).
- `scan()` käyttää neliöityjä etäisyyksiä ja laskee neliöjuuren vain
  valituille kohteille.
- Scan- ja bot-tilat uudelleenkäytetään, jotta tick ei allokoi jatkuvasti.
- Mobiililla ohitetaan raskas `window`-kameraskannaus; oikean clientin
  move-target on ensisijainen.
- UI päivittyy 2 kertaa sekunnissa ja mouse-target 10 kertaa sekunnissa.

## SezBots.apk (Android)

`SezBots.apk` on `guest-bots.apk`-sovelluksesta (Party Companion 1.0.3)
patkattu Android-versio. Se puhuu suoraan agar.io:n mobiiliprotokollaa
(`mobile-live-v26.agario.miniclippt.com:9000`) ja sopii erityisesti
party-modeen. APK on purettu ja muokattu jadx-, apktool- ja
androguard-työkaluilla.

### Mitä muutettiin

- **Paketti on nyt `com.sezbots.app`** ja launcher-label on **SezBots**.
  Sovellus voidaan asentaa alkuperäisen Party Companionin rinnalle.
- Quiz, bot-creditit ja connect pass poistettu käytöstä:
  `UnlockManager.currentState()` palauttaa 9999 bot-credit ja vuoden connect
  passin. Quiz-dialogia ei enää tarvita.
- Analytics ja worker-config poistettu: `AnalyticsReporter.track()` ja
  `UnlockManager.syncOnStartup()` eivät tee verkko-kutsuja.
- Pakotettu päivitysdialogi poistettu (`isUpdateRequired()` palauttaa false).
- Dodge ja respawn-if-far ovat oletuksena päällä.
- Dodgea parannettu: 1.04× kokoraja, 320 px väistösäde, 2.8× soluun
  suhteutettu lisäsäde, voimakkaampi lähiväistö ja 2.0× sivuttaisväistö.
  Kun solun koko on yli 133, botti väistää myös viruskokoisia (98–102)
  soluja. Jos target jakautuu useaan soluun, botti seuraa yhtä target-solua
  eikä niiden keskipistettä, jolloin liike ei mene tyhjään kohtaan.
- Auto-feed: kun botti on enintään 140 px päässä targetista, sen suurin solu
  on vähintään 35 ja edellisestä syötöstä on vähintään 250 ms, botti lähettää
  feed-paketin targetille.
- **Max 50 bottia, yksi kerrallaan.** `createGuestBotsAsync()` rajaa erän
  niin, että tallennettuja botteja on enintään 50. Normaalisti jokaisen
  botin jälkeen odotetaan **1.1 s**. Kun botteja on **20 tai vähemmän**,
  auto-refill täyttää poolin takaisin 50:een **0.9 s** välein. 50 bottia
  valmistuu noin **45–55 sekunnissa** (rate limit voi lisätä 15 s
  cooldownin). Auto-refill kunnioittaa 50:n rajaa.
- **Mass Boost 3x 24h aina päällä ja maksimissa:** osto- ja kolikkologiikka
  on poistettu. Sekä `SavedBotRecord` että `UserProfile` näyttävät jokaiselle
  botille `owned=1`, `until=Long.MAX_VALUE` ja `secs=Integer.MAX_VALUE`,
  joten myös Status & Mass Boost -näkymä näyttää boostin aina aktiivisena.
  `flushPendingBuy()` lähettää aina `buildActivateBoost("mass_boost_3x_24h")`
  jokaisen **guest-botin omassa BotSessionissa**, eli aktivointi tehdään
  guest-accountilla eikä targetilla. `buildSoftPurchase`-pyyntöä ei enää
  lähetetä. `maybeRefill()` tarkistaa tilanteen 30 s välein. Overlay näyttää
  `MASS BOOST: AUTO (3x)`. Clientissä ei ole korkeampaa boost-tieria kuin 3x 24h.
- **Dodge:** vakaa painotettu väistö + viruslogiikka.
- **Massan syönti** on toistaiseksi poistettu, koska se liittyi Add 50
  -crashiin. Palautetaan erikseen, kun botin luonti on varmasti vakaa.
- **EMG korostettu:** valikon yläosassa on iso, täysleveä
  `⚡ EMG RUSH: ON/OFF` -painike. ON = dodge + respawn + rush; OFF = molemmat
  pois. EMG on oletuksena päällä.
- **SEZ-overlay:** kelluva SEZ-nappi on **raahattava** mihin tahansa. Valikko
  on tumma, läpinäkymätön ja myös **raahattava** otsikkoriviltä. Siinä on
  Party code- ja Target name -kentät (viimeiset 10 ehdotetaan), niiden alla
  live-yhteenveto `Party: ... Target: ...`, Connect, Disconnect, **Add 50**,
  EMG RUSH ja Close. Valikko on 340 dp korkea ScrollView, joten se **skrollaa**
  ja aukeaa ylös, jotta näppäimistö ei peitä kenttiä. Näppäimistön **Next**
  siirtää party-kentästä target-kenttään ja **Done** sulkee näppäimistön.
  Close ja ulkopuolelle napautus **tallentavat** syötetyt arvot, joten nimi ja
  party eivät unohdu. Jokainen virhe näytetään Toastina.
- **SEZ-napin `NoSuchFieldError` korjattu:** overlay viittasi vahingossa
  `BotForegroundService.INSTANCE`-kenttään, mutta oikea kenttä on
  `BotForegroundService.Companion`. Nyt SEZ-valikko avautuu oikeasti.
- **Vanhat syötteet muistetaan:** overlay tallentaa viimeiset 10 target-nimeä
  ja party-koodia ja ehdottaa niitä AutoComplete-kentissä. Myös botit,
  party-koodi, target ja EMG-tila säilyvät `bots_pool.json`-tiedostossa
  uudelleenkäynnistysten yli.
- Brändäys: UI ja notifikaatiot "SezBots", versionName 6.0.0.
- Allekirjoitettu paikallisella avaimella (v2/v3). Ei Play Store -julkaisu.

### Miten botit luodaan ja yhteys muodostetaan

1. **Guest-token:** `createGuestBotsAsync()` pyytää lobbylta guest-tokeneita
   yksi kerrallaan, tallentaa `SavedBotRecord`-tietueen (token, device-id,
   nickname) `bots_pool.json`-tiedostoon ja rajaa poolin 50 bottiin.
2. **Mass boost:** `buyMassBoost24hForEligible()` ostaa/aktivoi 3x 24h
   -boostin jokaiselle botille, jolla on kolikoita tai omistettu boost.
3. **Lobby-yhteys:** `connectAndTrackAll(party, target)` avaa jokaiselle
   botille socketin lobbyyn, liittyy partyyn ja siirtyy arena-palvelimelle.
4. **Arena:** botti spawnaa, lukee world-paketteja, seuraa target-nimeä ja
   lähettää move-paketteja. `computeSteering` yhdistää target-vektorin ja
   väistövektorin; dodge on päällä EMG-tilassa.
5. **Auto-feed:** kun botti on tarpeeksi lähellä targetia ja tarpeeksi iso,
   se lähettää feed-paketin targetille.
6. **Foreground service** pitää yhteydet elossa ja näyttää ilmoituksen.

### Asennus

> **Tärkeä: allekirjoitus vaihtui.** Tämä buildi on allekirjoitettu uudella
> avaimella (`signing/sezbots.keystore`, alias `sezbots`, salasana `sezbots`).
> Android ei asenna tätä vanhan `com.sezbots.app`-version päälle, koska
> allekirjoitus ei täsmää. **Poista vanha SezBots ensin** ja asenna tämä.
> Vanhat botit/asetukset eivät valitettavasti siirry, koska uninstall poistaa
> sovelluksen datan. Tästä eteenpäin päivitykset onnistuvat samalla avaimella.

1. Poista vanha `com.sezbots.app` (ja halutessasi vanha `com.partybot.app`).
2. Asenna `SezBots.apk`.
3. Salli ilmoitukset, poista akun optimointi ja salli **Display over other
   apps** (Näytä muiden sovellusten päällä), jotta SEZ-overlay toimii.
4. Avaa SezBots, luo botit ("Add Bots" toimii rajattomasti), syötä
   party-koodi ja target-nimi ja paina "Connect & Track Bots".
5. Pidä target-nimi eri kuin botin nimi. Botti seuraa targetia ja syöttää
   massaa, kun se on tarpeeksi lähellä.
6. Pelin aikana **raahaa SEZ-nappi** haluamaasi kohtaan ja napauta sitä.
   Valikossa on party-koodi, target-nimi, live-yhteenveto, iso
   **⚡ EMG RUSH** -painike, Connect, Disconnect, **Add 50** ja Close.
   Valikko skrollaa, sitä voi raahata otsikkoriviltä ja se on läpinäkymätön.
   Close tallentaa syötteet; mass boost aktivoidaan automaattisesti.

- **Botti syö bottia:** `pickPreyTarget()` etsii 160 yksikön sisältä
  lähimmän solun, joka on enintään 0.8× oman pienimmän solun koko. Jos
  sellainen löytyy, botti kääntyy sitä kohti ja isompi solu voi syödä
  pienemmän. Tämä toimii myös bot-vs-bot-tilanteissa.

### Älykäs avustus

- **Isompi kuin target:** `pickSafeTarget()` pysäyttää botin etenemisen
  targetin päälle, `maybeFeedTarget()` syöttää massaa targetille ja
  `maybeSplitForTarget()` jakautuu, jos botti on yli 1.1× targetin kokoinen
  ja alle 100 yksikön päässä. Näin botti ei syö pelaajaa.
- **Uhka targetin lähellä:** `pickGuardTarget()` etsii targetin läheltä
  (alle 300 yksikköä) targettia isomman solun. Puolet boteista (nicknamen
  hash) lähtee puolustamaan; loput jatkavat targetin seuraamista.
- **Virus:** `virusCells` kerää ei-pelaajasolut, joiden koko on vähintään
  90. `maybeFeedVirus()` syöttää massaa lähellä olevalle virukselle, jolloin
  virus voi lentää uhkaa kohti. Tämä on paras arvio: palvelin päättää
  lopullisen virusfysiikan.

### Level 100 + 3x Starting Mass

Agar.io-palvelin päättää aloitusmassan: level 100 antaa noin 43 massaa ja
3x Starting Mass -boost kolminkertaistaa sen noin 130:een. Näitä ei voi
asettaa clientistä, koska palvelin tarkistaa tilin todellisen levelin ja
boostin. Valmiiksi levutetut tilit toimivat vain niiden omilla
sessiotokeneilla.

Sovellus tukee **oman** valmiin guest-tokenin tuontia
(`addBotByToken`). Tuore guest-tili alkaa level 1 -aloitusmassalla, joten
level 100 + 3x vaatii valmiiksi levutetun ja boostatun tokenin, jonka
omistat. En hae enkä välitä varastettuja tilejä tai sessiotokeneita enkä
kierrä pelin maksuja. 3x-boostin aktivointipyyntö
(`mass_boost_3x_24h`) lähetetään edelleen jokaiselle botille.

### Rajoitukset

- Palvelin voi rate-limittaa guest-bottien luontia. 50 botin luonti on yksi
  jono; jos serveri sanoo "rate limit", luonti pitää 15 s cooldownin.
  Auto-refill luo yhden botin kerrallaan vain idle-tilassa.
- Mass Boost näytetään ja käsitellään clientissä aina päällä ja maksimissa
  (3x 24h). Erillistä osto- tai kolikkotarkistusta ei enää ole.
- Mobiiliprotokolla ja client-versio (26.6.0 / 530) voivat vanhentua. Jos
  palvelin hylkii botteja, tarvitaan uusi client-versio.
- Overlay vaatii erillisen käyttöoikeuden; ilman sitä SEZ-nappi ei näy.
- Käytä omalla vastuullasi.

### SHA-256

```text
11ce3acdcf50bfce10f22ef4524d8a03c22d81c85d23629c08dd77c189fb3dde  SezBots.apk
```

## Testit

```sh
node tests/sezbot_logic.test.js
node tests/sezbot_ws.test.js
python3 tests/test_pool_logic.py
python3 tests/test_apk.py
```

`test_apk.py` tarkistaa APK:n paketin, labelin, version, overlay-oikeuden,
v2/v3-allekirjoituksen, zipalignin, `classes2.dex`-overlayn ja jadx:llä
50-rajalogiikan, nopean kiinteän luontiviiveen, mass boostin, auto-refillin ja overlayn. `jadx` on
valinnainen; jos sitä ei ole, testi ohittaa ne tarkistukset.

Testit ajavat oikean `SezBots.user.js`-tiedoston Node-vm:ssä. Ne tarkistavat
muun muassa EMG:n suunnan, isompien pelaajien väistön, virusten väistön
massarajan, ruoan poiminnan vain normaalitilassa, pelaajan tunnistuksen,
WebSocket-handshaken, spawn-nimen, solun ID:n, avainten rotaation ja
move-paketin.

## Miksi Delta-loader jätettiin pois

Alkuperäinen `Ni.zip` sisälsi Chrome MV3 -laajennuksen ja Delta v9.1
-loaderin. Loader haki koodia `deltav4.gitlab.io`:sta ja ajoi pastebinistä
haettua koodia `new Function`illa. Se tarvitsee `chrome.*`-API:t ja on
turvallisuusriski.

SezBots toimii suoraan agar.io:n oman clientin kanssa. WebSocket-hook lukee
serverin URL:n, protocol/client-version, pelaajan nimen ja pelaajan solujen
ID:t. Erillinen Delta-clientti ei ole bottia varten tarpeen. Jos haluat sen,
porttaa se omaksi userscriptikseen `GM_xmlhttpRequest`illa.

## Vianetsintä

- **Paneeli ei näy** — varmista, että skripti on käytössä `agar.io`-sivulla,
  ja lataa sivu uudelleen.
- **"Join a game first"** — liity peliin ennen Starttia. Botti tarvitsee
  pelin WebSocket-URL:n.
- **Botit eivät liity** — tarkista, että agar.io:n WebSocket-URL sisältää
  `agar` ja että sivu latautui skriptin kanssa `document-start`issa.
- **Puhelin jumittaa** — laske bot-määrää asetuksista.
- **EMG ei löydä sinua** — liiku pelissä, jotta cursor-target päivittyy, ja
  käytä eri nimeä kuin botilla.

## Vastuu

Bottien käyttö voi rikkoa agar.io:n sääntöjä. Käytä omalla vastuullasi.
