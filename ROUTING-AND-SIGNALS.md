# Ajo-ohjeen tietolähteet

- TomTom: käytä omistajan palvelinavainta Renderin ympäristömuuttujassa `TOMTOM_API_KEY`. Älä tallenna avainta selaimeen tai GitHubiin. Avain puuttuu oletuksena eikä silloin tehdä TomTom-kutsuja. Ajoaika näkyy tavallisena arviona.
- Ajo-ohje tarkistaa korkeintaan kolme GPS-sijaintia lähinnä kannattavaksi arvioitua kohdetta, ei tulevaisuusnäkymää tai katselijan sijaintia. Koordinaatit pyöristetään noin 100 metrin tarkkuuteen ja lähetetään reittipalvelulle vain GPS-ajotilassa. Julkaisijan on kuvattava tämä käyttäjille ja tarkistettava TomTomin käyttösopimus ennen avaimen käyttöönottoa.
- Jaettu raja on oletuksena enintään 500 kutsua / UTC-vuorokausi / palvelinprosessi, 5/s ja 8 rinnakkaista. `TOMTOM_DAILY_BUDGET` voi pienentää rajaa (0 katkaisee liikennehaut). Raja ja välimuisti nollautuvat prosessin uudelleenkäynnistyksessä. Aseta myös palveluntarjoajalle sopiva kiintiö tai kuluraja. Testaa alkuun yhdellä kuskilla.
- Finavian noutoikkuna on arvio. Hihnan numeroa ei tulkita laukkujen luovutusajaksi. Ruuhka-aika ja siirtymäkulut vaikuttavat itse järjestykseen, eivät pelkkään karttatekstiin. Taksitilauskantaa ei käytetä.
- Ajohälytykset pysyvät äänettöminä. Kyytejä ei kirjata.
- Tapahtumat: Helsingin ja Espoon kaupungit / Linked Events (CC BY 4.0). Tietoa suodatetaan ja yhdistetään, eikä tuntematonta päättymisaikaa arvata. Espoon syötteen puuttuminen ei estä Helsingin syötteen käyttöä.
- Fintraffic / Digitrafficin Port Call: tuetaan varmennettuja Katajanokan EK6/EK7-, Olympiaterminaalin EO1/EO2- ja Länsiterminaalin LJ7/LJ8-laitureita. Muita koodeja ei arvata. Tietoa ei tulkita koko sataman todelliseksi jonoksi eikä samaa saapumista summata AIS:n kanssa.
- HSL GTFS-RT:n viralliset häiriöt näytetään erillisenä tietona. Reitti- tai pysäkkitunnusta ei kohdisteta kartalle ilman varmistettua sijaintitietoa, joten se ei itsessään anna alueelle kysyntäpisteitä.
