# Aluekohtainen taksien saatavuus

Tämä muutos lisää vain lukevan karttatason Taksitutkaan. Valopilkun virallinen ChatGPT-lisäosa tarjoaa kertakyselyissä taksiyhtiöiden saapumisaika-arvioita: https://02taksi.fi/chatgpt/. Emme ole löytäneet dokumentoitua, ulkopuolisille sovelluksille tarkoitettua jatkuvan saatavuuden APIa. Tätä koodia ei ole yhdistetty Valopilkun palvelimeen. Ei tilauksia, henkilötietoja, kuljettajien GPS-paikannusta tai asiakkaan kirjautumistunnusten käyttöä.

## Käyttöönotto

1. Hanki palveluntarjoajalta hyväksytty tietolähde, johon sisältyy lupa julkaista aluekohtaiset tiedot Taksitutkan käyttäjille. Nykyinen Taksitutka-palvelin on julkisesti saavutettavissa, samoin uusi lukurajapinta. Jos sopimus edellyttää yksityistä käyttöä, lisää ensin asianmukainen autentikointi.
2. Sovita tarjoajan dokumentoitu vastaus alla kuvattuun Taksitutkan omaan JSON-muotoon. Tämä ei ole Valopilkun rajapintaspesifikaatio.
3. Hyväksy tarjoajan sallima hakutahti. Koodin hakuväli on nyt vähintään 60 sekuntia koko syötteelle, ei jokaiselle alueelle erikseen. Muuta väliä tarvittaessa ennen käyttöönottoa.
4. Aseta Renderin palvelimen ympäristömuuttujiin `AVAILABILITY_FEED_URL` (HTTPS) ja tarvittaessa `AVAILABILITY_FEED_TOKEN` (Bearer). Älä tallenna tunnuksia GitHubiin. Puuttuva URL jättää toiminnon pois käytöstä.
5. Kartan Tasot-valikosta valitaan Taksien saapumisaika. Karttamerkit osoittavat kyselyalueen. Merkkiä napauttamalla näkee yhtiöt, ETA-arviot ja havainnon kellonajan. Ei tulkintaa todelliseksi automääräksi.
6. Palvelin uusii havaintoja minuutin välein käynnissä ollessaan. Käyttöliittymä tarkistaa sen minuutin välein. Renderin nykyinen free-palvelu voi nukahtaa, joten tämä ei takaa ympärivuorokautista valvontaa. Vanhentuneet tai virheelliset tiedot piilotetaan. Historiatallennusta ei vielä ole.

## Taksitutkan syötemuoto (kuvitteellinen esimerkki)

```json
{
  "areas": [
    {
      "id": "kamppi",
      "name": "Kamppi",
      "lat": 60.169,
      "lng": 24.932,
      "observedAt": "2027-01-02T00:00:00Z",
      "options": [
        {"company": "Testi A", "etaMinutes": 4},
        {"company": "Testi B", "etaMinutes": 9}
      ]
    }
  ]
}
```

Aika on havainnon todellinen UTC-aika ja koordinaatit kyselyalueen keskusta. Älä käytä fiktiivisiä havaintoja tuotannossa. Tyhjä options tarkoittaa, ettei syöte raportoi yhtään vaihtoehtoa tällä alueella. Se ei tarkoita, ettei alueella olisi lainkaan takseja.

## Validointi

`node --test taxi-availability.test.mjs`

Yksikkötestit eivät tee verkkokutsuja. Varmista oikealla hyväksytyllä syötteellä palvelimen vastaus ja puhelimen karttanäkymä ennen tuotantojulkaisua.

## Jatko

Kalibroi saapumisaika-arvioiden suhde oman kuljettajan toteutuneisiin odotusaikoihin. Lyhyt noutoaika voi kertoa hyvästä tarjonnasta, mutta ETA riippuu myös liikenteestä, välitysjärjestelmästä ja kysynnästä. Älä käytä ETAa suoraan kilpailijoiden automääränä tai muutoksen perusteella automaattiseen reittisuositukseen ennen validointia.

## Rajapintaselvitys 2.1.2027

- Valopilkun oma [Fintraffic NAP -palveluilmoitus](https://finap.fi/mmtis/#/service/3848/5499) listaa GeoJSON- ja GTFS Flex -perustietoviennin. Reaaliaikaisen palvelutiedon URL ja kuvaus: ei ilmoitettu. Nämä viennit eivät ole todistettua live-ETA-syötettä.
- [Fintrafficin NAP-uudistus](https://www.fintraffic.fi/fi/digitaalisetpalvelut/kansallinen-yhteyspiste-national-access-point-nap) siirtää liikkumispalvelujen julkaisut uuteen yhteyspisteeseen tammikuussa 2027: https://catalog.digitraffic.fi/. Tarkista tulevat Valopilkun julkaisut myös sieltä.
- Vuoden 2015 [MaaS-kasvukäytäväraportti](https://doczz.net/doc/7059198/maas---suomen-kasvuk%C3%A4yt%C3%A4v%C3%A4) kuvaa Valopilkun pohjalle suunniteltua Taksi-API-kumppanirajapintaa. Nykyistä URL-osoitetta, tarjoajan sopimusta, käyttörajoja tai saatavuussyötteen tukea ei tiedetä.
- [Valopilkun tekniset yhteyshenkilöt](https://www.valopilkkutaksi.fi/ota-yhteytta/): ICT-johtaja Mika Salminen ja tekninen tuotepäällikkö Anni Kälkäinen. Pyydä lukuoikeudellinen testisyöte tai nykyiset kumppani-API/MCP-ohjeet sekä nimenomainen lupa tarjonnan alueelliseen analyysiin. Aluksi riittää ETA ja aika leimattuna viideltä julkiselta noutopisteeltä, ei tilauksia, henkilötietoja tai yksittäisten kuljettajien GPS-tietoja.

## Vaihtoehto ilman API-yhteyttä: paikallinen raportin tuonti

Käyttäjä voi tehdä yksittäisen saatavuuskyselyn valitsemalleen julkiselle noutopisteelle ChatGPT:n Valopilkku-lisäosassa. Taksitutka muodostaa sopivan promptin, mutta ei lähetä kyselyä itse eikä automatisoi palvelun käyttöä. Kopioi käyttäjälle näkyvä JSON-raportti Taksitutkan Tasot → Tuo saatavuusraportti -näkymään. Tuonti tarkastaa alueen, aikaleiman ja ETA-arvot, hylkää virheelliset/hallusinoidut muotovastaukset ja piilottaa yli kymmenen minuuttia vanhat havainnot. Tietojen todenperäisyys pitää aina tarkistaa alkuperäisestä vastauksesta. Erillinen palvelinyhteys ei ole tarpeen. Raportti jää paikalliseen selaintallennustilaan eikä sitä lähetetä palvelimelle tai jaeta isän puhelimeen automaattisesti. Kyseessä on käyttäjän hallitsema testityökalu, ei jatkuva kilpailijoiden seuranta. Tarkista lähteen käyttöehdot ennen kaupallista käyttöä. Älä tilaa tai vahvista kyytiä testikyselyllä.

Testit: `node --test taxi-availability.test.mjs taxi-availability-report.test.mjs taxi-availability-ui.test.mjs`.
