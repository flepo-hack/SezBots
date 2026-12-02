# SezBots

Agar.io-monibotti **Android Firefoxille + Violentmonkeylle**. Perustuu
`Ni.zip`in ScarzBots-bottiin, mutta on portattu yhdeksi userscriptiksi,
brändätty SezBotsiksi ja laajennettu **EMG-tilalla**.

## Tiedostot

- `SezBots.user.js` — koko botti yhdessä tiedostossa.
- `tests/sezbot_logic.test.js` — liikkumis- ja tilalogiikan testit.
- `tests/sezbot_ws.test.js` — WebSocket-handshaken, spawn-nimen, solun ID:n,
  avainten rotaation ja move-paketin testi.
- `Ni.zip` — alkuperäinen Chrome-laajennus, mukana vain referenssinä.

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

## Testit

```sh
node tests/sezbot_logic.test.js
node tests/sezbot_ws.test.js
```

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