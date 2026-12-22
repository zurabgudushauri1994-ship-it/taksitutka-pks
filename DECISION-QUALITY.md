# Taksitutka v7 — 10 arvioitua käytännön parannusta

1. **Pysäkkikohtaiset liikennekatkot:** HSL GTFS on ladattu virallisesta lähteestä. Hakemisto yhdistää 1 382 pysäkkiä lähimpään tunnettuun noutoalueeseen enintään 900 metrin säteellä. Vain paikallinen vakava katko vaikuttaa kysyntäarvioon. Pysäkkitunnuksia vaaditaan; reitti-/verkostotason ilmoitus ilman pysäkkejä näkyy vain ilmoituksena.
2. **Yksi joukkoliikennesignaali:** GTFS-RT, MQTT ja lentoaseman junahäiriö eivät kasaannu. Kehäradan häiriö ajastetaan eikä oleteta liikennehäiriön aiheuttavan kysyntää koko kaupungissa.
3. **LAM-ruuhka:** vähintään kaksi tuoretta lähialueen anturia vaaditaan, tiedot korkeintaan 10 min. Hidastuminen vähentää arvioitua ajonopeutta, ei lisää asiakkaiden määrää. TomTom-ETA pidetään ensisijaisena, jos avain on asetettu. Ei väitettä reittikohtaisesta LAM-mittauksesta.
4. **Sää perillä:** kohteen saapumishetken 15 minuutin sade-ennuste tai tuntiennuste muunnetaan samoihin yksiköihin. Tuore paikallinen FMI-mittaus täydentää ennustetta, ei tuplaa sitä.
5. **Helsingin aika:** viikonpäivä ja tunti lasketaan PKS:n ajassa myös ulkomailla olevalla laitteella ja vuorokauden vaihtuessa.
6. **GPS:** virheellinen, yli 250 metrin epätarkka tai yli 90 s vanha paikannus ei tuota ajo-ohjetta. Paikallisesti valittu karttasijainti toimii edelleen. Vanhentunutta GPS:ää ei käytetä automaattisessa verkostopingissä.
7. **Datan ikä:** HSL MQTT:n, AIS:n ja ADS-B:n alkuperäiset aikaleimat kelpuutetaan vain tuoreina. Lentokoneen suunta ja etäisyys lentokentälle tarkistetaan; tämä ei silti todista lennon matkustajamäärää.
8. **Yksi päätös:** jos tuore kysyntätieto puuttuu, ei anneta vahvaa siirtymiskehotusta. Pisteet, arvioitu kilpailu ja vaihteluväli labeloitu mallin arvioiksi, ei mitatuiksi tilauksiksi tai kalibroiduiksi todennäköisyyksiksi.
9. **Yhtenäinen 90 minuutin ennuste:** sama pisteytys pääohjeelle ja ennusteelle, ei erillistä päällekkäistä lentojen/laivojen Gauss-eurobonusta. Huomio ensimmäisen siirtymän aika/kilometrit ja toisessa siirtymässä myös kulut. Ei ajoketjua ilman kuljettajan sijaintia. Ennusteen haarukka on heuristinen.
10. **Satelliitit ja toimintavarmuus:** NASA VIIRS:n karttakuva merkitään edellispäivän kuvaksi. Meteosat MTG:n 0,5–2 km pikselit ja Sentinel-2:n päivien kuvavälit eivät mahdollista live-jonon mittausta. Ei makseta satelliittiavaimista. Datan haku ei jää jumiin yhden rajapinnan vuoksi; päällekkäinen päivitys estetään ja hitaiden vastausten odotus rajataan.

## Datalähteet ja rajat
- HSL: https://www.hsl.fi/hsl/avoin-data; GTFS: https://infopalvelut.storage.hsldev.com/gtfs/hsl.zip; RT: https://hsldevcom.github.io/gtfs_rt/
- Stop-indeksin lähdeversio 22.12.2026, voimassa 21.12.2026–18.2.2027. Vanhentunut hakemisto poistetaan automaattisesti pisteytyksestä. Päivitä: lataa GTFS, tee HOTSPOTS-JSON nykyisestä data.js:stä ja aja scripts/build-hsl-stops.py. Älä laita 79 Mt zipiä repoon.
- Digitraffic tie/lam: https://www.digitraffic.fi/tieliikenne/lam/; lähde CC BY 4.0.
- HRI LIDO-TIKU: https://github.com/City-of-Helsinki/lidotiku. Kiinnostava jatkotutkimuksen kohde jalankulkijamäärille, mutta dokumentaation endpoint ei auennut testissä; ei pisteytyksessä.
- Satellites: https://user.eumetsat.int/resources/user-guides/mtg-fci-l2-fir-data-guide; https://documentation.dataspace.copernicus.eu/Data/SentinelMissions/Sentinel2.html.
- Ennusteet ovat heuristisia. Ei ajotuloksiin kalibroitua etua eikä lupausta suuremmasta tulosta. Ei uusia maksuja, kaupallisia sopimuksia, paikannuksen jakamista tai kyytikirjausta.

## Yksityisyys
Vanha julkaistu lähdekoodi sisälsi julkisen, kiinteän sijainninjaon koodin.
Uudessa tarkistettavassa versiossa poistetaan vanha oletuskoodi eikä
kuljettajan paikannusta jaeta automaattisesti. Etäseurannan ja ohjaajan
lähetysrajapinnat suljetaan, kunnes erillinen turvallinen tunnistautuminen
on toteutettu. Paikallinen GPS, kartta ja ajo-ohjaus toimivat edelleen.
Vanha liveversio ei ole tällä muutoksella vielä korjattu.
