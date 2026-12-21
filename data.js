import { isInactiveEvent, isCancelledFlightStatus } from './signal-status.js';

// PKS (Helsinki, Espoo, Vantaa) — Kalibroitu kysyntä-, kilpailu- ja Kate €/h -moottori
// Korjattu: logistinen pisteytys (ei 99-kattoa), todellinen sykliaika-kate (€/h),
// kilpailu-/jonotusmalli, vaihtoehtoiskustannus-siirtymä sekä Itä-Helsinki & erilliset satamat.

export const COST_CONFIG = {
  vatRate: 0.135, // Suomen henkilökuljetusten ALV 13,5 % (2026)
  variableCostPerKm: 0.25, // €/km henkilöauto
  xlVariableCostPerKm: 0.30, // €/km iso 8 hlö tila-auto (diesel/pakettiautopohja)
  xlFareMultiplier: 1.38, // Tila-auto / XL / XXL keskimäärin ~38 % korkeampi yksittäisen XL-kyydin hinta
  platformFees: {
    fixutaxi: 0.18,
    bolt: 0.23,
    uber: 0.25,
    all: 0.22,
  },
  stayBufferEur: 2.0, // < 2 €/h -> jää paikalle
  moveBufferEurPerHour: 4.0, // >= 4 €/h -> siirry (2–4 €/h -> odota vahvistusta)
  strongMoveBufferEur: 7.0, // > 7 €/h -> vahva siirtymäsuositus
};

// Todennäköisyyspainotettu XL-malli (kaikki kyydit eivät ole XL-tilauksia!)
// Odotettu hintakerroin = 1 + xlShare * (xlBonusMult - 1)
export function getXlGroupProfile(spot, hour, isWeekendNight) {
  let xlShare = 0.10;
  let xlBonusMult = 1.30;
  let demandBoost = 2;
  let compMult = 0.92;
  let tip = '🚐 Iso auto (5–8 hlö): arviolta ~10 % tilauksista XL-hintaisia tällä alueella.';

  if (spot.type === 'airport') {
    xlShare = 0.35;
    xlBonusMult = 1.42;
    demandBoost = 10;
    compMult = 0.82;
    tip = '🚐 XL/8 hlö (arvio ~35 % XL-tilauksia): perheet, työporukat & isot matkalaukut.';
  } else if (spot.ferryTerminal || spot.type === 'cruise') {
    xlShare = 0.38;
    xlBonusMult = 1.44;
    demandBoost = 11;
    compMult = 0.80;
    tip = '🚐 XL/8 hlö (arvio ~38 % XL-tilauksia): Tallinnan & Tukholman seurueet + matkalaukut.';
  } else if (spot.type === 'nightlife' && (isWeekendNight || hour >= 21 || hour <= 4)) {
    xlShare = 0.32;
    xlBonusMult = 1.40;
    demandBoost = 9;
    compMult = 0.84;
    tip = '🚐 XL/8 hlö yöhuippu (arvio ~32 % XL-tilauksia): 5–8 hlö kaveriporukat.';
  } else if (spot.type === 'arena' || spot.type === 'university' || spot.id === 'pasila-messukeskus') {
    xlShare = 0.28;
    xlBonusMult = 1.36;
    demandBoost = 8;
    compMult = 0.85;
    tip = '🚐 XL/8 hlö (arvio ~28 % XL-tilauksia): peli-, keikka- ja messuporukat.';
  } else if (spot.type === 'hotel' || spot.type === 'business') {
    xlShare = 0.22;
    xlBonusMult = 1.38;
    demandBoost = 6;
    compMult = 0.88;
    tip = '🚐 XL/8 hlö (arvio ~22 % XL-tilauksia): yritysryhmät & hotelliseurueet.';
  }

  const fareMult = 1 + xlShare * (xlBonusMult - 1);
  return {
    xlShare,
    xlSharePct: Math.round(xlShare * 100),
    xlBonusMult,
    demandBoost,
    fareMult,
    compMult,
    tip,
  };
}

export const HOTSPOTS = [
  // --- VANTAA ---
  {
    id: 'hel-airport',
    name: 'Helsinki-Vantaa Lentoasema (T2)',
    shortName: 'Lentoasema T2',
    city: 'Vantaa',
    lat: 60.3172,
    lng: 24.9633,
    type: 'airport',
    avgFareEur: 42,
    paidTripMin: 28,
    paidTripKm: 20,
    pickupMin: 5,
    baseWaitMin: 26, // kova taksijono / kilpailu
    recoveryMin: 6,
    airportFeeEur: 2.5,
    driverCompetition: 1.65,
    platforms: { fixutaxi: 1.24, bolt: 1.08, uber: 1.22 },
    pickupTip: '1.1.2027 alkaen Bolt & FixuTaxi myös sopimustaksikaistoilla. Älä jää jonoon, jos odotus ylittää kannattavan enimmäisajan.',
    weekday: [58, 44, 28, 24, 42, 64, 76, 80, 74, 64, 60, 64, 68, 76, 82, 84, 82, 76, 72, 70, 74, 80, 82, 74],
    weekend: [64, 48, 32, 26, 36, 54, 66, 70, 68, 66, 68, 72, 76, 80, 84, 86, 82, 78, 74, 72, 76, 82, 84, 72],
  },
  {
    id: 'tikkurila',
    name: 'Tikkurila / Dixi & Asema',
    shortName: 'Tikkurila',
    city: 'Vantaa',
    lat: 60.2923,
    lng: 25.0442,
    type: 'rail',
    stationCode: 'TKL',
    stationShare: 0.35, // ei lasketa koko junaa 3x
    avgFareEur: 24,
    paidTripMin: 17,
    paidTripKm: 9,
    pickupMin: 4,
    baseWaitMin: 9,
    recoveryMin: 4,
    driverCompetition: 0.95,
    platforms: { fixutaxi: 1.12, bolt: 1.10, uber: 1.02 },
    pickupTip: 'Hyvä vaihtoehto lentokentän pitkälle jonolle. Kaukojunien saapumiset tuovat nopeita kyytejä.',
    weekday: [38, 30, 22, 20, 28, 45, 62, 72, 68, 54, 48, 50, 52, 56, 62, 68, 72, 68, 60, 54, 52, 54, 50, 44],
    weekend: [58, 54, 46, 36, 26, 28, 36, 44, 50, 52, 54, 56, 58, 60, 62, 64, 66, 66, 64, 62, 64, 68, 66, 62],
  },
  {
    id: 'jumbo-aviapolis',
    name: 'Jumbo / Flamingo & Aviapolis',
    shortName: 'Jumbo / Aviapolis',
    city: 'Vantaa',
    lat: 60.2914,
    lng: 24.9665,
    type: 'shopping',
    avgFareEur: 25,
    paidTripMin: 17,
    paidTripKm: 10,
    pickupMin: 4,
    baseWaitMin: 10,
    recoveryMin: 4,
    driverCompetition: 0.95,
    platforms: { fixutaxi: 1.08, bolt: 1.12, uber: 1.08 },
    pickupTip: 'Aviapoliksen hotellit aamulla lentokentälle, iltaisin Flamingo & ravintolat.',
    weekday: [32, 24, 18, 18, 32, 48, 60, 62, 54, 48, 50, 54, 56, 58, 60, 64, 68, 68, 62, 56, 50, 44, 38, 34],
    weekend: [46, 38, 28, 22, 24, 32, 40, 46, 52, 58, 64, 68, 70, 72, 72, 74, 74, 72, 68, 64, 62, 60, 56, 50],
  },
  {
    id: 'myyrmaki',
    name: 'Myyrmäki / Myyrmanni',
    shortName: 'Myyrmäki',
    city: 'Vantaa',
    lat: 60.2602,
    lng: 24.8536,
    type: 'residential',
    avgFareEur: 23,
    paidTripMin: 17,
    paidTripKm: 9,
    pickupMin: 4,
    baseWaitMin: 10,
    recoveryMin: 5,
    driverCompetition: 0.85,
    platforms: { fixutaxi: 1.02, bolt: 1.15, uber: 1.00 },
    pickupTip: 'Vähemmän kilpailua kuin keskustassa. Aamulähdöt ja viikonloppuillat hyviä.',
    weekday: [34, 26, 20, 18, 26, 44, 58, 64, 56, 44, 40, 42, 44, 46, 50, 56, 60, 58, 52, 48, 46, 46, 42, 38],
    weekend: [54, 52, 46, 38, 26, 22, 28, 34, 40, 44, 48, 50, 52, 54, 56, 58, 60, 62, 64, 64, 66, 66, 62, 58],
  },
  {
    id: 'kivisto',
    name: 'Kivistö (Asema & Lentokentän läheisyys)',
    shortName: 'Kivistö',
    city: 'Vantaa',
    lat: 60.3198,
    lng: 24.8475,
    type: 'residential',
    avgFareEur: 26,
    paidTripMin: 18,
    paidTripKm: 11,
    pickupMin: 4,
    baseWaitMin: 11,
    recoveryMin: 5,
    driverCompetition: 0.72,
    platforms: { fixutaxi: 1.06, bolt: 1.14, uber: 1.06 },
    pickupTip: 'Matala taksikilpailu! Aamuisin lentokentälle ja Kehäradan häiriöissä todellinen piilokultakaivos.',
    weekday: [26, 20, 16, 18, 34, 52, 64, 66, 54, 42, 38, 40, 42, 44, 48, 54, 58, 56, 50, 46, 42, 40, 34, 30],
    weekend: [42, 38, 32, 24, 22, 28, 36, 42, 46, 48, 50, 52, 54, 56, 58, 60, 60, 58, 56, 54, 54, 52, 48, 44],
  },

  // --- HELSINKI (KESKUSTA, LÄNSI, SATAMAT) ---
  {
    id: 'rautatientori',
    name: 'Rautatientori / Elielinaukio',
    shortName: 'Rautatieasema',
    city: 'Helsinki',
    lat: 60.1719,
    lng: 24.9414,
    type: 'rail',
    stationCode: 'HKI',
    stationShare: 0.7,
    avgFareEur: 23,
    paidTripMin: 18,
    paidTripKm: 8,
    pickupMin: 4,
    baseWaitMin: 10,
    recoveryMin: 2,
    driverCompetition: 1.25,
    platforms: { fixutaxi: 1.14, bolt: 1.20, uber: 1.16 },
    pickupTip: 'Nopea paluukyyti. Huomioi keskustan taksikilpailu — sateella ja myöhäisten VR-junien aikaan huipputuotto.',
    weekday: [60, 48, 36, 28, 32, 46, 64, 76, 74, 64, 60, 62, 66, 68, 72, 78, 82, 80, 74, 70, 72, 76, 74, 68],
    weekend: [84, 86, 84, 78, 64, 42, 40, 46, 54, 60, 64, 68, 72, 74, 76, 78, 80, 82, 82, 82, 84, 86, 88, 86],
  },
  {
    id: 'kamppi-keskusta',
    name: 'Kamppi / Esplanadi',
    shortName: 'Kamppi',
    city: 'Helsinki',
    lat: 60.1686,
    lng: 24.9328,
    type: 'nightlife',
    avgFareEur: 22,
    paidTripMin: 17,
    paidTripKm: 7,
    pickupMin: 4,
    baseWaitMin: 9,
    recoveryMin: 2,
    driverCompetition: 1.28,
    platforms: { fixutaxi: 1.06, bolt: 1.22, uber: 1.18 },
    pickupTip: 'Lyhyt sykliaika ja välitön paluukyyti. Viikonloppuöisin tasaisin kysyntä.',
    weekday: [58, 46, 34, 24, 24, 36, 56, 70, 72, 62, 58, 62, 66, 68, 70, 76, 80, 80, 76, 74, 76, 78, 74, 66],
    weekend: [86, 90, 90, 84, 68, 40, 34, 40, 48, 56, 62, 66, 70, 72, 74, 76, 80, 84, 86, 86, 88, 90, 92, 90],
  },
  {
    id: 'lansisatama',
    name: 'Länsiterminaali T2 (Jätkäsaari)',
    shortName: 'Länsisatama T2',
    city: 'Helsinki',
    lat: 60.1494,
    lng: 24.9163,
    type: 'ferry',
    ferryTerminal: 'lansisatama',
    avgFareEur: 27,
    paidTripMin: 19,
    paidTripKm: 9,
    pickupMin: 5,
    baseWaitMin: 14,
    recoveryMin: 4,
    driverCompetition: 1.35,
    platforms: { fixutaxi: 1.15, bolt: 1.14, uber: 1.24 },
    pickupTip: 'Tallinnan laivojen purkuaallot. Varo liian aikaista saapumista — jonossa palaa helposti 20 min.',
    weekday: [34, 24, 18, 16, 20, 34, 48, 56, 60, 68, 62, 56, 70, 66, 58, 64, 74, 70, 62, 70, 74, 72, 66, 50],
    weekend: [42, 32, 22, 18, 20, 32, 46, 54, 60, 72, 66, 62, 74, 70, 64, 70, 78, 74, 68, 74, 78, 76, 70, 56],
  },
  {
    id: 'olympiaterminaali',
    name: 'Olympiaterminaali (Silja Line)',
    shortName: 'Olympiaterminaali',
    city: 'Helsinki',
    lat: 60.1609,
    lng: 24.9587,
    type: 'ferry',
    ferryTerminal: 'olympia',
    avgFareEur: 26,
    paidTripMin: 18,
    paidTripKm: 8,
    pickupMin: 4,
    baseWaitMin: 13,
    recoveryMin: 3,
    driverCompetition: 1.25,
    platforms: { fixutaxi: 1.16, bolt: 1.10, uber: 1.24 },
    pickupTip: 'Tukholman Silja-laivojen saapuminen klo 09:45–10:45 + lähdöt klo 15:30–17:00.',
    weekday: [28, 22, 16, 16, 20, 28, 38, 50, 64, 80, 76, 54, 48, 50, 56, 70, 72, 58, 50, 48, 50, 48, 42, 34],
    weekend: [38, 30, 22, 18, 20, 26, 36, 48, 66, 84, 80, 58, 52, 54, 60, 74, 76, 62, 54, 52, 54, 52, 46, 42],
  },
  {
    id: 'katajanokka',
    name: 'Katajanokan terminaali (Viking Line)',
    shortName: 'Katajanokka',
    city: 'Helsinki',
    lat: 60.1642,
    lng: 24.9686,
    type: 'ferry',
    ferryTerminal: 'katajanokka',
    avgFareEur: 26,
    paidTripMin: 18,
    paidTripKm: 8,
    pickupMin: 4,
    baseWaitMin: 12,
    recoveryMin: 3,
    driverCompetition: 1.18,
    platforms: { fixutaxi: 1.14, bolt: 1.12, uber: 1.22 },
    pickupTip: 'Viking Gabriella / Cinderella (Tukholma 10:10) & Viking XPRS (Tallinna). Oma terminaalinsa erillään Olympiasta.',
    weekday: [28, 22, 16, 16, 20, 28, 38, 48, 60, 76, 74, 54, 50, 54, 58, 68, 70, 58, 54, 56, 58, 54, 46, 36],
    weekend: [38, 30, 22, 18, 20, 26, 36, 46, 62, 80, 78, 58, 54, 58, 62, 72, 74, 62, 58, 60, 62, 58, 50, 44],
  },
  {
    id: 'pasila-messukeskus',
    name: 'Pasila / Tripla & Messukeskus',
    shortName: 'Pasila / Tripla',
    city: 'Helsinki',
    lat: 60.1995,
    lng: 24.9344,
    type: 'rail',
    stationCode: 'PSL',
    stationShare: 0.45,
    avgFareEur: 24,
    paidTripMin: 17,
    paidTripKm: 8,
    pickupMin: 3,
    baseWaitMin: 7,
    recoveryMin: 3,
    driverCompetition: 0.92,
    platforms: { fixutaxi: 1.16, bolt: 1.14, uber: 1.14 },
    pickupTip: 'Usein paras kate €/h: lyhyt odotus, keskeinen sijainti, Messukeskus & Triplan hotelli.',
    weekday: [42, 32, 24, 22, 28, 44, 62, 74, 74, 64, 58, 60, 64, 66, 70, 76, 80, 76, 68, 64, 64, 66, 58, 48],
    weekend: [60, 56, 48, 38, 28, 28, 36, 44, 52, 58, 62, 66, 68, 70, 72, 74, 76, 76, 72, 68, 68, 70, 68, 64],
  },
  {
    id: 'kallio-hakaniemi',
    name: 'Kallio / Hakaniemi / Sörnäinen',
    shortName: 'Kallio',
    city: 'Helsinki',
    lat: 60.1841,
    lng: 24.9503,
    type: 'nightlife',
    avgFareEur: 19,
    paidTripMin: 15,
    paidTripKm: 6,
    pickupMin: 3,
    baseWaitMin: 7,
    recoveryMin: 2,
    driverCompetition: 1.05,
    platforms: { fixutaxi: 0.95, bolt: 1.24, uber: 1.12 },
    pickupTip: 'Lyhyet, nopeat syklit ja kova Bolt-volyymi iltaisin/öisin.',
    weekday: [56, 46, 36, 26, 22, 32, 48, 60, 58, 48, 46, 48, 50, 52, 56, 62, 68, 70, 70, 72, 74, 76, 74, 66],
    weekend: [84, 88, 90, 84, 70, 40, 32, 36, 44, 50, 54, 58, 62, 64, 66, 70, 74, 78, 82, 84, 86, 88, 90, 88],
  },
  {
    id: 'punavuori-eira',
    name: 'Punavuori / Eira / Ullanlinna',
    shortName: 'Punavuori / Eira',
    city: 'Helsinki',
    lat: 60.1604,
    lng: 24.9408,
    type: 'nightlife',
    avgFareEur: 23,
    paidTripMin: 17,
    paidTripKm: 7,
    pickupMin: 4,
    baseWaitMin: 8,
    recoveryMin: 2,
    driverCompetition: 1.08,
    platforms: { fixutaxi: 1.08, bolt: 1.18, uber: 1.20 },
    pickupTip: 'Hyvä maksukyky, ravintolat illalla ja pitkät lentokenttäkyydit aamuvarhain klo 05–08.',
    weekday: [52, 42, 32, 24, 28, 46, 64, 74, 70, 58, 54, 56, 58, 60, 64, 70, 76, 78, 78, 76, 76, 76, 70, 60],
    weekend: [80, 84, 82, 74, 58, 38, 36, 42, 50, 56, 60, 64, 66, 68, 72, 76, 80, 84, 84, 84, 84, 84, 84, 82],
  },
  {
    id: 'ruoholahti',
    name: 'Ruoholahti (Yritykset & Hotellit)',
    shortName: 'Ruoholahti',
    city: 'Helsinki',
    lat: 60.1632,
    lng: 24.9145,
    type: 'business',
    avgFareEur: 25,
    paidTripMin: 17,
    paidTripKm: 8,
    pickupMin: 3,
    baseWaitMin: 8,
    recoveryMin: 3,
    driverCompetition: 0.90,
    platforms: { fixutaxi: 1.18, bolt: 1.12, uber: 1.18 },
    pickupTip: 'Yritysalue + Länsiväylän portti. Hyvä vaihtoehto kun Länsisataman jono on tukossa.',
    weekday: [32, 24, 18, 18, 26, 42, 60, 74, 76, 64, 58, 60, 62, 64, 68, 76, 80, 74, 62, 54, 48, 44, 38, 34],
    weekend: [46, 42, 34, 26, 20, 24, 30, 38, 46, 54, 58, 60, 62, 64, 66, 68, 68, 66, 62, 58, 56, 54, 50, 48],
  },
  {
    id: 'lauttasaari',
    name: 'Lauttasaari (Aamulennot & Metro)',
    shortName: 'Lauttasaari',
    city: 'Helsinki',
    lat: 60.1585,
    lng: 24.8780,
    type: 'hotel',
    avgFareEur: 29,
    paidTripMin: 19,
    paidTripKm: 11,
    pickupMin: 4,
    baseWaitMin: 9,
    recoveryMin: 4,
    driverCompetition: 0.78,
    platforms: { fixutaxi: 1.18, bolt: 1.10, uber: 1.18 },
    pickupTip: 'Matala kilpailu, varakas asuinalue. Klo 05–08 paljon lentokenttäkyytejä!',
    weekday: [28, 22, 18, 20, 42, 62, 72, 70, 58, 48, 46, 46, 48, 50, 54, 60, 64, 62, 56, 50, 46, 42, 36, 32],
    weekend: [46, 42, 34, 26, 24, 32, 40, 46, 50, 54, 56, 58, 60, 62, 64, 66, 66, 64, 62, 60, 58, 56, 52, 48],
  },
  {
    id: 'kalasatama-redi',
    name: 'Kalasatama / Redi & Suvilahti',
    shortName: 'Kalasatama',
    city: 'Helsinki',
    lat: 60.1874,
    lng: 24.9794,
    type: 'events',
    avgFareEur: 22,
    paidTripMin: 16,
    paidTripKm: 7,
    pickupMin: 4,
    baseWaitMin: 8,
    recoveryMin: 3,
    driverCompetition: 0.88,
    platforms: { fixutaxi: 1.04, bolt: 1.18, uber: 1.12 },
    pickupTip: 'Suvilahden tapahtumat + nopea yhteys Itäväylälle ja keskustaan.',
    weekday: [42, 34, 26, 20, 24, 38, 54, 64, 60, 50, 48, 50, 52, 54, 58, 64, 68, 68, 64, 60, 58, 58, 54, 48],
    weekend: [66, 64, 58, 48, 34, 26, 30, 36, 44, 50, 54, 58, 60, 62, 64, 68, 70, 72, 72, 72, 74, 74, 72, 70],
  },
  {
    id: 'meilahti-toolo',
    name: 'Meilahti / Töölö (Nordis & Sairaalat)',
    shortName: 'Meilahti / Nordis',
    city: 'Helsinki',
    lat: 60.1886,
    lng: 24.9145,
    type: 'arena',
    avgFareEur: 22,
    paidTripMin: 16,
    paidTripKm: 7,
    pickupMin: 4,
    baseWaitMin: 8,
    recoveryMin: 3,
    driverCompetition: 0.92,
    platforms: { fixutaxi: 1.18, bolt: 1.10, uber: 1.10 },
    pickupTip: 'Sairaala-alue tuo tasaista päiväkysyntää (FixuTaxi). Iltaisin HIFK-pelit Nordiksella!',
    weekday: [38, 30, 24, 22, 26, 38, 54, 68, 72, 68, 66, 66, 68, 68, 70, 72, 72, 70, 66, 64, 62, 58, 50, 44],
    weekend: [52, 48, 40, 32, 24, 24, 32, 40, 48, 54, 58, 60, 62, 64, 66, 68, 70, 70, 68, 66, 66, 64, 60, 56],
  },
  {
    id: 'hernesaari',
    name: 'Hernesaari (Risteilysatama & Löyly)',
    shortName: 'Hernesaari',
    city: 'Helsinki',
    lat: 60.1508,
    lng: 24.9288,
    type: 'cruise',
    avgFareEur: 28,
    paidTripMin: 19,
    paidTripKm: 9,
    pickupMin: 4,
    baseWaitMin: 11,
    recoveryMin: 4,
    driverCompetition: 1.00,
    platforms: { fixutaxi: 1.14, bolt: 1.12, uber: 1.26 },
    pickupTip: 'Risteilyalukset (kesäkausi) + Löyly iltaisin. Uber & FixuTaxi vahvoja.',
    weekday: [34, 26, 20, 18, 22, 28, 36, 44, 58, 68, 66, 56, 54, 56, 58, 62, 66, 68, 68, 66, 64, 62, 54, 44],
    weekend: [52, 46, 36, 26, 20, 22, 28, 36, 52, 68, 70, 62, 60, 64, 68, 72, 74, 76, 76, 74, 74, 70, 64, 58],
  },
  {
    id: 'kruununhaka-hotellit',
    name: 'Kruununhaka / Kauppatori (Hotellit)',
    shortName: 'Kruununhaka',
    city: 'Helsinki',
    lat: 60.1708,
    lng: 24.9565,
    type: 'hotel',
    avgFareEur: 31,
    paidTripMin: 20,
    paidTripKm: 11,
    pickupMin: 4,
    baseWaitMin: 9,
    recoveryMin: 3,
    driverCompetition: 0.98,
    platforms: { fixutaxi: 1.22, bolt: 1.08, uber: 1.22 },
    pickupTip: 'Klo 04:30–07:30 lentokenttäkyydit & klo 10–12 hotellien check-out!',
    weekday: [36, 28, 22, 24, 44, 64, 74, 76, 68, 66, 72, 70, 62, 58, 60, 64, 68, 68, 66, 64, 60, 56, 48, 42],
    weekend: [56, 50, 42, 32, 34, 46, 56, 62, 64, 70, 76, 74, 66, 64, 66, 68, 70, 72, 72, 70, 68, 66, 62, 58],
  },

  // --- ITÄ- & POHJOIS-HELSINKI (UUDET PUUTTUNEET ALUEET) ---
  {
    id: 'itakeskus',
    name: 'Itäkeskus / Itis (Metro & Solmukohta)',
    shortName: 'Itäkeskus',
    city: 'Helsinki',
    lat: 60.2108,
    lng: 25.0825,
    type: 'shopping',
    avgFareEur: 24,
    paidTripMin: 17,
    paidTripKm: 9,
    pickupMin: 4,
    baseWaitMin: 8,
    recoveryMin: 4,
    driverCompetition: 0.82,
    platforms: { fixutaxi: 1.08, bolt: 1.18, uber: 1.06 },
    pickupTip: 'Itä-Helsingin pääkeskus. Matalampi kilpailu kuin keskustassa, tasainen kysyntä päivästä yöhön.',
    weekday: [40, 32, 24, 20, 28, 46, 62, 70, 66, 56, 54, 58, 60, 62, 66, 72, 74, 72, 66, 60, 56, 54, 48, 44],
    weekend: [62, 58, 50, 40, 28, 26, 32, 40, 48, 56, 62, 66, 68, 70, 72, 74, 74, 74, 72, 70, 68, 68, 66, 64],
  },
  {
    id: 'malmi',
    name: 'Malmi (Asema & Kehä I)',
    shortName: 'Malmi',
    city: 'Helsinki',
    lat: 60.2512,
    lng: 25.0112,
    type: 'residential',
    avgFareEur: 24,
    paidTripMin: 17,
    paidTripKm: 9,
    pickupMin: 4,
    baseWaitMin: 8,
    recoveryMin: 4,
    driverCompetition: 0.78,
    platforms: { fixutaxi: 1.06, bolt: 1.16, uber: 1.04 },
    pickupTip: 'Pohjois-Helsingin solmukohta — nopea yhteys Kehä I:lle, lentokentälle ja Tikkurilaan.',
    weekday: [36, 28, 22, 18, 28, 46, 60, 68, 62, 52, 48, 50, 52, 54, 58, 64, 68, 66, 60, 56, 52, 50, 44, 40],
    weekend: [56, 52, 46, 36, 26, 24, 30, 38, 44, 50, 54, 58, 60, 62, 64, 66, 66, 66, 64, 62, 62, 62, 58, 56],
  },
  {
    id: 'herttoniemi',
    name: 'Herttoniemi (Metro & Yritysalue)',
    shortName: 'Herttoniemi',
    city: 'Helsinki',
    lat: 60.1945,
    lng: 25.0322,
    type: 'business',
    avgFareEur: 23,
    paidTripMin: 16,
    paidTripKm: 8,
    pickupMin: 4,
    baseWaitMin: 8,
    recoveryMin: 3,
    driverCompetition: 0.80,
    platforms: { fixutaxi: 1.10, bolt: 1.16, uber: 1.08 },
    pickupTip: 'Matala kilpailu lähellä keskustaa! Hyvä välipysäkki Itäväylän varrella.',
    weekday: [36, 28, 20, 18, 26, 42, 58, 68, 66, 56, 52, 54, 56, 58, 62, 68, 72, 68, 62, 56, 52, 50, 44, 40],
    weekend: [54, 50, 42, 34, 24, 24, 30, 38, 46, 52, 56, 60, 62, 64, 66, 68, 68, 68, 66, 64, 62, 60, 56, 54],
  },
  {
    id: 'vuosaari',
    name: 'Vuosaari (Metro & Satama)',
    shortName: 'Vuosaari',
    city: 'Helsinki',
    lat: 60.2072,
    lng: 25.1435,
    type: 'residential',
    avgFareEur: 28,
    paidTripMin: 20,
    paidTripKm: 13,
    pickupMin: 4,
    baseWaitMin: 11,
    recoveryMin: 6,
    driverCompetition: 0.70,
    platforms: { fixutaxi: 1.10, bolt: 1.14, uber: 1.06 },
    pickupTip: 'Pitkiä kyytejä aamuisin keskustaan/kentälle. Jos hiljaista, palaa Itäkeskuksen suuntaan.',
    weekday: [28, 22, 18, 20, 36, 54, 64, 66, 56, 46, 42, 44, 46, 48, 52, 58, 62, 60, 54, 48, 44, 42, 36, 32],
    weekend: [46, 42, 36, 28, 22, 24, 30, 36, 44, 50, 54, 56, 58, 60, 62, 62, 62, 60, 58, 56, 54, 52, 48, 46],
  },

  // --- ESPOO ---
  {
    id: 'keilaniemi',
    name: 'Keilaniemi (Yrityskeskittymä)',
    shortName: 'Keilaniemi',
    city: 'Espoo',
    lat: 60.1757,
    lng: 24.8313,
    type: 'business',
    avgFareEur: 30,
    paidTripMin: 20,
    paidTripKm: 12,
    pickupMin: 4,
    baseWaitMin: 9,
    recoveryMin: 4,
    driverCompetition: 0.92,
    platforms: { fixutaxi: 1.24, bolt: 1.05, uber: 1.24 },
    pickupTip: 'Arkisin klo 07–09 ja 15–19 huippuluokan yrityskyytejä lentokentälle ja keskustaan!',
    weekday: [24, 18, 16, 16, 22, 36, 56, 78, 84, 72, 64, 66, 68, 70, 74, 84, 88, 82, 68, 54, 44, 38, 32, 28],
    weekend: [30, 26, 20, 18, 18, 20, 24, 30, 36, 40, 44, 46, 48, 48, 50, 50, 50, 48, 46, 44, 42, 40, 36, 34],
  },
  {
    id: 'otaniemi',
    name: 'Otaniemi (Aalto-yliopisto)',
    shortName: 'Otaniemi',
    city: 'Espoo',
    lat: 60.1841,
    lng: 24.8301,
    type: 'university',
    avgFareEur: 22,
    paidTripMin: 16,
    paidTripKm: 8,
    pickupMin: 3,
    baseWaitMin: 7,
    recoveryMin: 3,
    driverCompetition: 0.72, // usein alitarjottu!
    platforms: { fixutaxi: 1.02, bolt: 1.22, uber: 1.12 },
    pickupTip: 'Matala taksikilpailu! Iltaisin ja viikonloppuisin erinomainen asiakas/taksi-suhde.',
    weekday: [44, 36, 26, 20, 22, 34, 48, 62, 64, 56, 52, 54, 56, 58, 62, 68, 70, 68, 64, 62, 62, 64, 60, 52],
    weekend: [72, 70, 64, 52, 36, 24, 26, 32, 38, 44, 48, 52, 54, 56, 58, 60, 64, 68, 70, 72, 76, 78, 78, 76],
  },
  {
    id: 'tapiola',
    name: 'Tapiola / Ainoa',
    shortName: 'Tapiola',
    city: 'Espoo',
    lat: 60.1763,
    lng: 24.8054,
    type: 'shopping',
    avgFareEur: 25,
    paidTripMin: 17,
    paidTripKm: 9,
    pickupMin: 4,
    baseWaitMin: 9,
    recoveryMin: 4,
    driverCompetition: 0.88,
    platforms: { fixutaxi: 1.15, bolt: 1.12, uber: 1.14 },
    pickupTip: 'Tasainen keskihinta, aamuisin lentokenttäkyydit ja iltaisin ravintolat.',
    weekday: [34, 26, 20, 18, 24, 40, 56, 66, 64, 54, 52, 54, 56, 58, 62, 66, 70, 68, 64, 58, 54, 50, 44, 38],
    weekend: [54, 50, 42, 32, 24, 24, 30, 38, 46, 54, 58, 62, 64, 66, 68, 68, 70, 70, 68, 66, 66, 64, 60, 58],
  },
  {
    id: 'iso-omena',
    name: 'Iso Omena (Matinkylä)',
    shortName: 'Iso Omena',
    city: 'Espoo',
    lat: 60.1613,
    lng: 24.7385,
    type: 'shopping',
    avgFareEur: 26,
    paidTripMin: 18,
    paidTripKm: 10,
    pickupMin: 4,
    baseWaitMin: 10,
    recoveryMin: 5,
    driverCompetition: 0.85,
    platforms: { fixutaxi: 1.10, bolt: 1.16, uber: 1.10 },
    pickupTip: 'Länsi-Espoon keskus. Hyviä pidempiä kyytejä Helsinkiin tai lentokentälle.',
    weekday: [34, 26, 20, 18, 24, 38, 52, 60, 56, 48, 48, 52, 54, 56, 60, 64, 68, 68, 64, 58, 54, 50, 44, 38],
    weekend: [56, 52, 44, 34, 24, 22, 28, 36, 44, 52, 58, 64, 66, 68, 68, 70, 70, 70, 68, 66, 66, 64, 60, 58],
  },
  {
    id: 'leppavaara',
    name: 'Leppävaara / Sello & Asema',
    shortName: 'Leppävaara',
    city: 'Espoo',
    lat: 60.2192,
    lng: 24.8133,
    type: 'shopping',
    avgFareEur: 24,
    paidTripMin: 17,
    paidTripKm: 9,
    pickupMin: 4,
    baseWaitMin: 8,
    recoveryMin: 4,
    driverCompetition: 0.86,
    platforms: { fixutaxi: 1.10, bolt: 1.16, uber: 1.08 },
    pickupTip: 'Kehä I:n solmukohta — nopea siirtymä sekä Helsinkiin että Vantaalle.',
    weekday: [38, 30, 22, 20, 26, 42, 58, 68, 64, 54, 52, 54, 56, 58, 62, 68, 72, 70, 64, 58, 56, 54, 48, 42],
    weekend: [58, 54, 46, 36, 26, 24, 30, 38, 46, 54, 58, 62, 64, 66, 68, 70, 70, 70, 68, 66, 66, 66, 62, 60],
  },
  {
    id: 'metro-areena',
    name: 'Metro Areena / Urheilupuisto',
    shortName: 'Metro Areena',
    city: 'Espoo',
    lat: 60.1782,
    lng: 24.7865,
    type: 'arena',
    avgFareEur: 26,
    paidTripMin: 18,
    paidTripKm: 10,
    pickupMin: 4,
    baseWaitMin: 10,
    recoveryMin: 4,
    driverCompetition: 0.84,
    platforms: { fixutaxi: 1.12, bolt: 1.20, uber: 1.16 },
    pickupTip: 'Kiekko-Espoon pelit & konserttien ulosvirtaus! Aja paikalle 15 min ennen loppua.',
    weekday: [26, 20, 18, 16, 20, 32, 44, 54, 52, 46, 44, 46, 48, 50, 54, 58, 62, 64, 66, 70, 76, 74, 56, 38],
    weekend: [42, 36, 28, 22, 18, 20, 26, 32, 40, 46, 50, 54, 56, 58, 62, 66, 70, 74, 76, 78, 82, 78, 64, 52],
  },
  {
    id: 'westend-haukilahti',
    name: 'Westend / Haukilahti',
    shortName: 'Westend',
    city: 'Espoo',
    lat: 60.1655,
    lng: 24.7995,
    type: 'hotel',
    avgFareEur: 38,
    paidTripMin: 24,
    paidTripKm: 16,
    pickupMin: 5,
    baseWaitMin: 13,
    recoveryMin: 5,
    driverCompetition: 0.72,
    platforms: { fixutaxi: 1.26, bolt: 1.02, uber: 1.24 },
    pickupTip: 'Espoon korkein keskihinta! Klo 04:30–07:30 runsaasti 45–60 € lentokenttäkyytejä.',
    weekday: [24, 18, 16, 20, 48, 68, 76, 72, 58, 48, 46, 46, 46, 48, 50, 54, 58, 58, 54, 48, 44, 40, 34, 28],
    weekend: [36, 30, 24, 20, 32, 46, 54, 54, 50, 50, 52, 54, 54, 56, 56, 58, 60, 60, 58, 56, 52, 48, 44, 40],
  },
  {
    id: 'espoon-keskus',
    name: 'Espoon keskus & Jorvi',
    shortName: 'Espoon keskus',
    city: 'Espoo',
    lat: 60.2054,
    lng: 24.6565,
    type: 'residential',
    avgFareEur: 27,
    paidTripMin: 19,
    paidTripKm: 12,
    pickupMin: 4,
    baseWaitMin: 11,
    recoveryMin: 6,
    driverCompetition: 0.70,
    platforms: { fixutaxi: 1.12, bolt: 1.14, uber: 1.04 },
    pickupTip: 'Juna-asema + Jorvin sairaala lähellä. Matala kilpailu, mutta pitkä tyhjä paluu jos hiljaista.',
    weekday: [28, 22, 18, 18, 26, 42, 56, 64, 60, 52, 48, 50, 52, 54, 58, 62, 64, 62, 56, 50, 46, 44, 38, 32],
    weekend: [46, 42, 36, 28, 22, 22, 28, 34, 42, 48, 52, 54, 56, 58, 60, 60, 60, 58, 56, 54, 52, 50, 46, 44],
  },
  {
    id: 'espoonlahti',
    name: 'Espoonlahti / Lippulaiva',
    shortName: 'Espoonlahti',
    city: 'Espoo',
    lat: 60.1492,
    lng: 24.6580,
    type: 'shopping',
    avgFareEur: 28,
    paidTripMin: 20,
    paidTripKm: 13,
    pickupMin: 4,
    baseWaitMin: 12,
    recoveryMin: 6,
    driverCompetition: 0.68,
    platforms: { fixutaxi: 1.10, bolt: 1.15, uber: 1.08 },
    pickupTip: 'Länsimetron länsipää. Matala kilpailu, hyvät iltalähdöt kohti Helsinkiä.',
    weekday: [26, 20, 16, 16, 26, 42, 54, 60, 54, 46, 44, 46, 48, 50, 54, 60, 62, 60, 54, 48, 44, 42, 36, 30],
    weekend: [46, 42, 36, 28, 20, 22, 28, 34, 42, 48, 52, 56, 58, 60, 62, 62, 62, 60, 58, 56, 54, 52, 48, 46],
  },
];

// Tarkat, konkreettiset odotuspaikat (katuosoite / taksitolppa / hotellin pääovi) jokaiselle 32 alueelle
export const WAIT_SPOTS = {
  'hel-airport': 'Lentoasemantie 1 — T2 Taksikaistat 1–4 tai P2-sovellusnouto',
  tikkurila: 'Ratatie 11 (Dixin & Tikkurilan aseman taksitolppa)',
  'jumbo-aviapolis': 'Vantaanportinkatu 3 (Jumbon pääovi) tai Tasetie 8 (Flamingo)',
  myyrmaki: 'Iskoskuja 3 (Myyrmannin & Myyrmäen aseman taksitolppa)',
  kivisto: 'Keimolantie 1 (Kivistön aseman taksitolppa)',
  rautatientori: 'Elielinaukion taksitolppa (länsipuoli) tai Kaivokatu 1',
  'kamppi-keskusta': 'Urho Kekkosen katu 1 (Kampin taksitolppa) tai Pohjoisesplanadi 29 (Hotel Kämp)',
  lansisatama: 'Tyynenmerenkatu 14 (Länsiterminaali T2 taksikaista)',
  olympiaterminaali: 'Olympiaranta 1 (Silja Linen taksikaista)',
  katajanokka: 'Katajanokanlaituri 8 (Viking Linen taksitolppa)',
  'pasila-messukeskus': 'Firdonkatu 2 (Triplan pääovi) tai Messuaukio 1 (Messukeskus)',
  'kallio-hakaniemi': 'Siltasaarenkatu 12 (Hakaniementorin taksitolppa) tai Karhupuisto',
  'punavuori-eira': 'Erottajankatu 11 (Erottajan taksitolppa) tai Tehtaankatu 21',
  ruoholahti: 'Itämerentori 2 (Kauppakeskus Ruoholahti / Holiday Inn pääovi)',
  lauttasaari: 'Lauttasaarentie 28 (Lauttiksen & metron taksitolppa)',
  'kalasatama-redi': 'Hermannin rantatie 5 (Redin pääovi / Kalasataman metro)',
  'meilahti-toolo': 'Nordenskiöldinkatu 11 (Jäähalli) tai Haartmaninkatu 4 (Meilahden sairaala)',
  hernesaari: 'Hernesaarenranta 4 (Löyly) tai Hernesaaren laituri (risteilijät)',
  'kruununhaka-hotellit': 'Pohjoisesplanadi 5 (Kauppatorin taksitolppa) tai Mariankatu 23 (Hotel Maria)',
  itakeskus: 'Itäkatu 1 (Itiksen Tallinnanaukion taksitolppa)',
  malmi: 'Kirkonkyläntie 2 (Malmin aseman taksitolppa)',
  herttoniemi: 'Hiihtäjäntie 2 (Herttoniemen metroasema / Hertsi)',
  vuosaari: 'Vuotie 45 (Columbuksen & Vuosaaren metron taksitolppa)',
  keilaniemi: 'Keilaniementie 1 (Metron & toimistotornien taksitolppa)',
  otaniemi: 'Otaniementie 12 (Aalto-yliopiston metro & Dipoli)',
  tapiola: 'Länsituuli 1 (Ainoa-kauppakeskus & Sokos Hotel Tapiola Garden)',
  'iso-omena': 'Piispansilta 11 (Ison Omenan & Matinkylän metron taksitolppa)',
  leppavaara: 'Leppävaarankatu 3 (Sellon & Leppävaaran aseman taksitolppa)',
  'metro-areena': 'Urheilupuistontie 3 (Metro Areenan pääovi)',
  'westend-haukilahti': 'Westendintie 1 (Westendin asema) tai Haukilahdenranta',
  'espoon-keskus': 'Siltakatu 11 (Entresse / Espoon asema) tai Turuntie 150 (Jorvi)',
  espoonlahti: 'Espoonlahdenkatu 8 (Lippulaivan & metron taksitolppa)',
};

// Sähköautojen pikalaturit & 24/7 taukopaikat
export const PIT_STOPS = [
  { name: 'K-Lataus / Kempower Ruoholahti', city: 'Helsinki', lat: 60.1636, lng: 24.9135, info: 'Pikalaturit 150–300 kW + kahvi/WC' },
  { name: 'Tripla Pasila Pikalataus', city: 'Helsinki', lat: 60.1982, lng: 24.9312, info: 'Pikalaturit + 24/7 palvelut keskipisteessä' },
  { name: 'ABC / Kempower Aviapolis (Lentoasema)', city: 'Vantaa', lat: 60.2965, lng: 24.9612, info: 'Suurteholaturit 300 kW + 24/7 WC & kahvi' },
  { name: 'K-Lataus Iso Omena (Matinkylä)', city: 'Espoo', lat: 60.1618, lng: 24.7398, info: 'Pikalaturit + pysäköintihalli' },
  { name: 'Kempower Sello (Leppävaara)', city: 'Espoo', lat: 60.2181, lng: 24.8112, info: 'Pikalaturit Kehä I:n kupeessa' },
  { name: 'ABC / Helen Tikkurila & Kehä III', city: 'Vantaa', lat: 60.2945, lng: 25.0392, info: 'Nopea lataus junien välissä' },
  { name: 'Helen / Kempower Kalasatama Redi', city: 'Helsinki', lat: 60.1871, lng: 24.9775, info: 'Pikalaturit itäisen keskustan vieressä' },
];

export const FERRY_WAVES = [
  { terminal: 'lansisatama', label: 'Tallink Shuttle / MyStar (Tallinna)', pax: 1800, hour: 9, min: 30 },
  { terminal: 'olympia', label: 'Silja Symphony/Serenade (Tukholma)', pax: 2200, hour: 10, min: 0 },
  { terminal: 'katajanokka', label: 'Viking Gabriella/Cinderella (Tukholma)', pax: 1900, hour: 10, min: 10 },
  { terminal: 'lansisatama', label: 'Eckerö Finlandia & Tallink (Tallinna)', pax: 2100, hour: 12, min: 15 },
  { terminal: 'lansisatama', label: 'Tallink Shuttle (Tallinna)', pax: 1600, hour: 15, min: 30 },
  { terminal: 'olympia', label: 'Tukholman laivojen lähtöpiikki', pax: 1500, hour: 16, min: 15 },
  { terminal: 'lansisatama', label: 'Tallink & Eckerö ilta-aalto (Tallinna)', pax: 2200, hour: 18, min: 30 },
  { terminal: 'katajanokka', label: 'Viking XPRS ilta-aalto (Tallinna)', pax: 1500, hour: 19, min: 30 },
  { terminal: 'lansisatama', label: 'Tallink iltalaiva (Tallinna)', pax: 1700, hour: 21, min: 30 },
  { terminal: 'lansisatama', label: 'Myöhäinen Tallinnan laiva', pax: 1300, hour: 23, min: 0 },
];

export const AIRPORT_WAVES = [
  { label: 'Aamun kaukoliikenne & Eurooppa-aalto', startHour: 6, endHour: 9, boost: 10 },
  { label: 'Iltapäivän Eurooppa- & Aasia-aalto', startHour: 13, endHour: 17, boost: 12 },
  { label: 'Illan paluulentojen pääaalto', startHour: 21, endHour: 24, boost: 14 },
  { label: 'Yölennot / myöhäiset saapujat', startHour: 0, endHour: 1, boost: 8 },
];

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bearingToFinnish(lat1, lon1, lat2, lon2) {
  const y = Math.sin(((lon2 - lon1) * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180);
  const x =
    Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
    Math.sin((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.cos(((lon2 - lon1) * Math.PI) / 180);
  const deg = ((Math.atan2(y, x) * Math.PI ? Math.atan2(y, x) : 0) * 180) / Math.PI;
  const norm = (deg + 360) % 360;
  const dirs = ['pohjoiseen', 'koilliseen', 'itään', 'kaakkoon', 'etelään', 'lounaaseen', 'länteen', 'luoteeseen'];
  return dirs[Math.round(norm / 45) % 8];
}

// Logistinen skaalaus — estää kaikkien alueiden kyllästymisen 99:ään!
export function logisticScore(rawScore) {
  const val = 100 / (1 + Math.exp(-(rawScore - 76) / 22));
  return Math.max(8, Math.min(98, Math.round(val)));
}

// Yhdistetty ja katettu säämalli (estää tuplalaskennan + huomioi ajonopeuden hidastumisen!)
export function computeWeatherBoost(weatherSlice, fmiAlerts = [], plows = []) {
  if (!weatherSlice) return { boost: 0, speedFactor: 1.0, label: 'Normaali sää' };
  let demandBoost = 0;
  let speedFactor = 1.0;
  const reasons = [];

  if (weatherSlice.precipitation >= 1.5 || weatherSlice.snowfall >= 0.8) {
    demandBoost += 14;
    speedFactor *= 0.82; // Lumipyry/rankkasade hidastaa liikennettä ~18 %
    reasons.push('kova sade/lumi');
  } else if (weatherSlice.precipitation > 0.05 || weatherSlice.snowfall > 0.05) {
    demandBoost += 8;
    speedFactor *= 0.92;
    reasons.push('sade/räntä');
  }

  if (weatherSlice.temp <= -10) {
    demandBoost += 8;
    reasons.push('kova pakkanen');
  } else if (weatherSlice.temp <= -1) {
    demandBoost += 4;
    reasons.push('pakkanen');
  }

  if (weatherSlice.wind >= 28) {
    demandBoost += 4;
    reasons.push('kova tuuli');
  } else if (weatherSlice.wind >= 18) {
    demandBoost += 2;
    reasons.push('tuulinen');
  }

  // FMI-varoitus & aura-autot kytketty samaan katettuun sääpakettiin (ei +66 päällekkäisyyttä)
  if (fmiAlerts.length > 0) {
    demandBoost += 4;
    speedFactor *= 0.95;
  }
  if (plows.filter((p) => p.isWinterUrgent).length >= 3) {
    demandBoost += 2;
    speedFactor *= 0.96;
  }

  demandBoost = Math.min(demandBoost, 20); // Kova katto sään yhteisvaikutukselle
  speedFactor = Math.max(0.75, speedFactor);

  return {
    boost: demandBoost,
    speedFactor,
    label: reasons.length ? `+${demandBoost}% (${reasons.join(', ')})` : 'Normaali keli',
  };
}

export function scoreHotspots({
  targetDate,
  platform = 'all',
  vehicleType = 'xl', // 'xl' (iso 8 hlö auto, oletus isälle!) | 'standard' (1-4 hlö)
  weatherSlice = null,
  trains = [],
  events = [],
  userPos = null,
  planes = [],
  ships = [],
  commuterAlerts = [],
  hslDelayed = [],
  plows = [],
  fmiAlerts = [],
  liigaGames = [],
  finaviaFlights = [],
  queueReports = {}, // { spotId: { level: 'fast'|'normal'|'long', ts: number } }
  learnedWaits = {}, // { "spotId:bucket": { avgWaitMin: number, count: number } }
  anonNetwork = { totalOnline: 0, drivers: [] },
  customCostPerKm = null, // Laskettu oikeasta live-dieselhinnasta + auton kulutuksesta
}) {
  const activeEvents = events.filter((ev) => !isInactiveEvent(ev));
  const finaviaSoon = finaviaFlights.filter((f) =>
    !f.cancelled && !isCancelledFlightStatus(f.status) && Number.isFinite(f.diffMin) &&
    f.diffMin >= -20 && f.diffMin <= 50
  );
  const hour = targetDate.getHours();
  const minute = targetDate.getMinutes();
  const day = targetDate.getDay();
  const isWeekendNight = day === 6 || (day === 5 && hour >= 17) || (day === 0 && hour <= 5);
  const isWeekendDay = day === 0 || day === 6;

  const { boost: weatherBoost, speedFactor, label: weatherLabel } = computeWeatherBoost(
    weatherSlice,
    fmiAlerts,
    plows
  );

  const feeRate = COST_CONFIG.platformFees[platform] ?? COST_CONFIG.platformFees.all;

  // 1. Laske ensin kaikkien alueiden raakakysyntä, odotusaika ja sykliaika-kate (€/h)
  const preliminary = HOTSPOTS.map((spot) => {
    const useWeekendCurve = spot.type === 'nightlife' ? isWeekendNight : isWeekendDay;
    let raw = useWeekendCurve ? spot.weekend[hour] : spot.weekday[hour];
    const reasons = [];

    // Säävaikutus (katettu, ei päällekkäislaskentaa)
    const appliedWeather = spot.type === 'airport' ? Math.round(weatherBoost * 0.45) : weatherBoost;
    raw += appliedWeather;
    if (appliedWeather >= 7) {
      reasons.push(`Sää nostaa kysyntää: ${weatherLabel}`);
    }

    // VR-kaukojunat (aseman matkustajaosuus huomioitu, ei 3x tuplalaskentaa)
    if (spot.stationCode && trains.length > 0) {
      const stationTrains = trains.filter((t) => {
        if (t.station !== spot.stationCode) return false;
        const diffMin = (t.arrivalDate.getTime() - targetDate.getTime()) / 60000;
        return diffMin >= -10 && diffMin <= 45;
      });
      if (stationTrains.length > 0) {
        const share = spot.stationShare || 0.5;
        const lateTrains = stationTrains.filter((t) => t.lateMin >= 12);
        const trainBoost = Math.round(Math.min(18, (6 + stationTrains.length * 3 + (lateTrains.length ? 7 : 0)) * share));
        raw += trainBoost;
        const nextTrain = lateTrains[0] || stationTrains[0];
        if (nextTrain.lateMin >= 12) {
          reasons.push(`Myöhässä +${nextTrain.lateMin} min: ${nextTrain.name} (klo ${nextTrain.timeStr})`);
        } else {
          reasons.push(`${stationTrains.length} kaukojunaa saapuu (${nextTrain.name} klo ${nextTrain.timeStr})`);
        }
      }
    }

    // Kehärata (I/P-lentoasemajunat)
    if (
      commuterAlerts.length > 0 &&
      ['hel-airport', 'rautatientori', 'pasila-messukeskus', 'tikkurila', 'myyrmaki', 'kivisto'].includes(spot.id)
    ) {
      const hasCancelled = commuterAlerts.some((c) => c.cancelled);
      raw += hasCancelled ? 16 : 9;
      reasons.unshift(
        hasCancelled
          ? 'Kehäradan lentoasemajuna peruttu — lentomatkustajat tilaavat taksin'
          : 'Kehäradan lentoasemajunissa myöhästymisiä'
      );
    }

    // Lentoasema: realistinen taksitilausennuste (Seats * LoadFactor * DestShare * TaxiShare / GroupSize)
    if (spot.type === 'airport') {
      if (finaviaSoon.length > 0) {
        const estOrders = Math.round(
          finaviaSoon.reduce((sum, f) => sum + ((f.seats || 170) * 0.82 * 0.65 * 0.14) / 1.6, 0)
        );
        raw += Math.min(20, Math.round(estOrders * 0.45));
        reasons.unshift(`Finavia: ${finaviaSoon.length} lentoa (~${estOrders} arvioitua taksitilausta)`);
      } else if (planes.length > 0) {
        const descending = planes.filter((p) => p.descending);
        if (descending.length > 0) {
          const estOrders = Math.round(
            descending.reduce((sum, p) => sum + ((p.seats || 170) * 0.82 * 0.65 * 0.14) / 1.6, 0)
          );
          raw += Math.min(16, Math.round(estOrders * 0.5));
          reasons.push(`Ilmatilatutka: ${descending.length} konetta laskeutumassa (~${estOrders} taksitilausta +30 min)`);
        }
      }
      const wave = AIRPORT_WAVES.find((w) => hour >= w.startHour && hour <= w.endHour);
      if (wave) raw += Math.round(wave.boost * 0.5);
    }

    // Satamat: kapasiteettipainotettu laivaboost (erilliset terminaalit!)
    if (spot.ferryTerminal) {
      const approachingFerry = ships.find(
        (s) => s.approaching && (s.isFerry || s.distKm <= 10) && s.portId === spot.id
      );
      if (approachingFerry) {
        raw += 14;
        reasons.unshift(`AIS-tutka: ${approachingFerry.name} ${approachingFerry.distKm} km (ETA ~${approachingFerry.etaMin} min)`);
      } else {
        const targetMins = hour * 60 + minute;
        const activeWave = FERRY_WAVES.find((w) => {
          if (w.terminal !== spot.ferryTerminal) return false;
          const diff = w.hour * 60 + w.min - targetMins;
          return diff >= -25 && diff <= 35;
        });
        if (activeWave) {
          const paxBoost = Math.round(8 + (activeWave.pax / 2200) * 8);
          raw += paxBoost;
          reasons.push(`Laiva-aalto: ${activeWave.label}`);
        }
      }
    }

    // Liiga-lätkäpelien ulosvirtaus (HIFK Nordis / K-Espoo Metro Areena — huomioi myös pelin jälkeisen purun)
    if (liigaGames.length > 0) {
      const gameHere = liigaGames.find((g) => g.spotId === spot.id);
      if (gameHere) {
        const minsToExit = Math.round((new Date(gameHere.exitIso).getTime() - targetDate.getTime()) / 60000);
        if (minsToExit >= -35 && minsToExit <= 50) {
          raw += 22;
          reasons.unshift(
            `Liiga-ulosvirtaus (${gameHere.title}, ~${gameHere.capacity} hlö) ${minsToExit <= 0 ? 'NYT' : `~${minsToExit} min`}`
          );
        }
      }
    }

    // Tapahtumat (sisältää myös päättymisen jälkeisen 25 min purun, ei putoa heti nollaan)
    const nearbyEvents = activeEvents.filter((ev) => ev.lat && ev.lng && haversineKm(spot.lat, spot.lng, ev.lat, ev.lng) <= 2.0);
    const endingSoon = nearbyEvents.find((ev) => {
      if (!ev.endTime) return false;
      const diffMin = (ev.endTime.getTime() - targetDate.getTime()) / 60000;
      return diffMin >= -25 && diffMin <= 45;
    });
    if (endingSoon) {
      const minsLeft = Math.round((endingSoon.endTime.getTime() - targetDate.getTime()) / 60000);
      raw += 12;
      reasons.unshift(
        minsLeft <= 0
          ? `Tapahtuma purkautuu nyt: ${endingSoon.name}`
          : `Tapahtuma päättyy ~${minsLeft} min: ${endingSoon.name}`
      );
    } else if (nearbyEvents.length > 0) {
      raw += Math.min(7, 3 + nearbyEvents.length * 2);
    }

    // HSL myöhässä (korjattu: vain merkittävät >= 8 min myöhästymiset tai metro/juna)
    if (hslDelayed.length > 0) {
      const seriousDelays = hslDelayed.filter(
        (v) =>
          (v.lateMin >= 8 || v.mode === 'metro' || v.mode === 'train') &&
          haversineKm(spot.lat, spot.lng, v.lat, v.lng) <= 2.0
      );
      if (seriousDelays.length >= 2) {
        raw += Math.min(12, 4 + seriousDelays.length * 2);
        reasons.push(`${seriousDelays.length} HSL-vuoroa pahasti myöhässä lähistöllä`);
      }
    }

    // Aamulento- & hotelli-ikkunat
    const totalMins = hour * 60 + minute;
    if (
      (totalMins >= 270 && totalMins <= 450 && ['hotel', 'business'].includes(spot.type)) ||
      (totalMins >= 270 && totalMins <= 450 && ['punavuori-eira', 'tapiola', 'jumbo-aviapolis'].includes(spot.id))
    ) {
      raw += 11;
      reasons.unshift('Aamulentoikkuna (04:30–07:30): pitkiä 40–60 € kenttäkyytejä');
    }
    if (hour >= 10 && hour < 12 && (spot.type === 'hotel' || spot.id === 'kamppi-keskusta')) {
      raw += 8;
      reasons.unshift('Hotellien check-out -piikki (klo 10–12)');
    }

    // Iso auto / XL (5–8 hlö) -profiili: ryhmäkyydit, matkalaukut & matalampi kilpailu!
    const isXl = vehicleType === 'xl';
    const xlProf = isXl ? getXlGroupProfile(spot, hour, isWeekendNight) : null;
    if (xlProf) {
      raw += xlProf.demandBoost;
      if (xlProf.demandBoost >= 11) {
        reasons.unshift(xlProf.tip);
      }
    }

    // Alustakerroin
    const platformMult = platform !== 'all' && spot.platforms[platform] ? spot.platforms[platform] : 1.0;
    const rawAdjusted = raw * platformMult;

    // 1. Korjattu LOGISTINEN KYSYNTÄPISTE (ei enää 99-kyllästymistä!)
    const score = logisticScore(rawAdjusted);

    // 2. Kilpailu-, taksitiheys- ja jonotusmalli ("Missä on jo paljon takseja?")
    // Laumakäyttäytyminen: lentokenttä, satamat (ennen laivaa) ja keskusta vetävät muita takseja puoleensa.
    let herdFactor = spot.driverCompetition * (xlProf ? xlProf.compMult : 1.0);
    if (spot.type === 'airport') herdFactor += 0.25;
    if (spot.ferryTerminal) {
      const targetMins = hour * 60 + minute;
      const preFerryHerd = FERRY_WAVES.some((w) => {
        if (w.terminal !== spot.ferryTerminal) return false;
        const diff = w.hour * 60 + w.min - targetMins;
        return diff >= 0 && diff <= 40; // Muut kuskit jonottavat jo ennen laivaa
      });
      if (preFerryHerd) herdFactor += 0.3;
    }
    if (spot.type === 'nightlife' && (hour >= 22 || hour <= 3)) {
      herdFactor += isWeekendNight ? 0.2 : 0.1;
    }
    // Huonolla talvikelillä osa kuskeista jää kotiin -> hieman vähemmän kilpailua suhteessa kysyntään
    if (weatherBoost >= 12) herdFactor *= 0.9;

    const demandFactor = Math.max(0.45, 1.55 - (score / 100) * 1.05);
    let expectedWaitMin = Math.round(spot.baseWaitMin * herdFactor * demandFactor);

    // Vahvistettu tapahtumapohjainen oppiminen (ei sokea GPS-pysähdys!):
    // Bayes-painotus n/(n+6), ja epäonnistuneet odotukset ("Lähdin ilman kyytiä") kasvattavat odotusarviota!
    const timeBucket = hour < 6 ? 'night' : hour < 12 ? 'morning' : hour < 18 ? 'day' : 'evening';
    const learnedEntry = learnedWaits[`${spot.id}:${timeBucket}`] || learnedWaits[spot.id];
    let learnedCount = 0;
    if (learnedEntry && learnedEntry.count > 0) {
      learnedCount = learnedEntry.count;
      const w = learnedCount / (learnedCount + 6);
      const censoredPenalty = (learnedEntry.failedCount || 0) * 2.5;
      expectedWaitMin = Math.round(expectedWaitMin * (1 - w) + (learnedEntry.avgWaitMin + censoredPenalty) * w);
    }

    const qRep = queueReports[spot.id];
    let queueNote = null;
    if (qRep && qRep.ts) {
      const ageMin = (Date.now() - qRep.ts) / 60000;
      const weight = Math.exp(-ageMin / 15);
      if (weight > 0.15) {
        const targetWait = qRep.level === 'fast' ? 5 : qRep.level === 'long' ? 35 : 14;
        expectedWaitMin = Math.round(expectedWaitMin * (1 - weight) + targetWait * weight);
        if (qRep.level === 'long') herdFactor = Math.max(herdFactor, 1.6);
        if (qRep.level === 'fast') herdFactor = Math.min(herdFactor, 0.75);
        queueNote = qRep.level === 'fast' ? 'Jono: nopea' : qRep.level === 'long' ? 'Jono: pitkä' : 'Jono: normaali';
      }
    }
    expectedWaitMin = Math.max(3, Math.min(48, expectedWaitMin));

    // Anonyymi kuskiverkosto: jos verkoston vapaita takseja on alueella (2.5 km), huomioi todellinen tarjonta!
    const networkFreeHere = (anonNetwork?.drivers || []).filter(
      (d) => d.status === 'free' && haversineKm(spot.lat, spot.lng, d.lat, d.lng) <= 2.5
    ).length;
    if (networkFreeHere >= 2) {
      expectedWaitMin = Math.min(48, expectedWaitMin + networkFreeHere * 2);
      herdFactor += networkFreeHere * 0.12;
    }

    // Arvioitu muiden taksien määrä & ruuhkataso (Vähän / Normaali / Paljon takseja)
    const taxiSupplyIndex = Math.round(Math.min(100, Math.max(10, herdFactor * 52 + (expectedWaitMin - 8) * 1.4)));
    let taxiCrowding = { level: 'low', label: 'Vähän takseja', color: '#30d158' };
    if (taxiSupplyIndex >= 72 || expectedWaitMin >= 16) {
      taxiCrowding = { level: 'high', label: 'Paljon takseja', color: '#ff453a' };
    } else if (taxiSupplyIndex >= 50 || expectedWaitMin >= 10) {
      taxiCrowding = { level: 'med', label: 'Norm. takseja', color: '#ff9f0a' };
    }

    // 3. Etäisyys & todellinen siirtymäaika (sää hidastaa myös ajonopeutta!)
    let distanceKm = 0;
    let driveMin = 0;
    let directionText = null;
    if (userPos) {
      // Kiertokerroin 1.25 Haversinelle (tiet eivät ole linnuntietä!)
      distanceKm = haversineKm(userPos.lat, userPos.lng, spot.lat, spot.lng) * 1.25;
      const effectiveSpeedKmh = (distanceKm > 8 ? 44 : 30) * speedFactor;
      driveMin = distanceKm < 0.6 ? 0 : Math.max(2, Math.round((distanceKm / effectiveSpeedKmh) * 60));
      directionText = bearingToFinnish(userPos.lat, userPos.lng, spot.lat, spot.lng);
    }

    // 4. KORJATTU SYKLIAIKA-KATE (€/h) — ALV 13,5 % (2026) + todennäköisyyspainotettu XL-hinta + ei keinotekoista 4 € lattiaa!
    const paidTripMin = Math.round(spot.paidTripMin / speedFactor);
    const pickupMin = Math.round((spot.pickupMin + (isXl ? 1 : 0)) / speedFactor); // ison porukan kyytiin nousu +1 min
    const totalCycleMin = driveMin + expectedWaitMin + pickupMin + paidTripMin + spot.recoveryMin;
    const stayCycleMin = expectedWaitMin + pickupMin + paidTripMin + spot.recoveryMin;

    const totalKm = distanceKm + spot.paidTripKm + 1.5;
    const stayKm = spot.paidTripKm + 1.5;

    const effectiveFareEur = spot.avgFareEur * (xlProf ? xlProf.fareMult : 1.0);
    const netExVatFare = effectiveFareEur / (1 + COST_CONFIG.vatRate);
    const costPerKm =
      typeof customCostPerKm === 'number' && customCostPerKm > 0.05
        ? customCostPerKm
        : isXl
          ? COST_CONFIG.xlVariableCostPerKm
          : COST_CONFIG.variableCostPerKm;
    const revAfterFee = netExVatFare * (1 - feeRate) - (spot.airportFeeEur || 0);
    const netContributionMove = revAfterFee - totalKm * costPerKm;
    const netContributionStay = revAfterFee - stayKm * costPerKm;

    const estEurPerHourRaw = Math.max(-15, (60 * netContributionMove) / totalCycleMin);
    const stayEurPerHourRaw = Math.max(-15, (60 * netContributionStay) / stayCycleMin);
    const estEurPerHour = Math.round(estEurPerHourRaw);
    const stayEurPerHour = Math.round(stayEurPerHourRaw);

    // 5. Kannattava enimmäisodotus jonossa (erityisesti Lentoasema & Satamat)
    const targetMinRate = isXl ? 28 : 24;
    const maxProfitableWaitMin = Math.max(
      0,
      Math.round((60 * netContributionStay) / targetMinRate - (pickupMin + paidTripMin + spot.recoveryMin))
    );

    const appRanking = [
      { key: 'fixutaxi', label: 'FixuTaxi', cls: 'fixu', weight: spot.platforms.fixutaxi },
      { key: 'bolt', label: 'Bolt', cls: 'bolt', weight: spot.platforms.bolt },
      { key: 'uber', label: 'Uber', cls: 'uber', weight: spot.platforms.uber },
    ].sort((a, b) => b.weight - a.weight);

    // Monisignaali-luottamus & trendi
    let activeSignals = 1;
    if (appliedWeather >= 5) activeSignals++;
    if (spot.stationCode && trains.some((t) => t.station === spot.stationCode)) activeSignals++;
    if (spot.type === 'airport' && (planes.some((p) => p.descending) || finaviaSoon.length > 0)) activeSignals += 2;
    if (spot.ferryTerminal && ships.some((s) => s.approaching && s.portId === spot.id)) activeSignals += 2;
    if (nearbyEvents.length > 0) activeSignals++;
    if (qRep) activeSignals += 2;
    const confidence = Math.min(96, 58 + activeSignals * 7);

    const nextHour = (hour + 1) % 24;
    const nextCurveBase = useWeekendCurve ? spot.weekend[nextHour] : spot.weekday[nextHour];
    let futureDelta = nextCurveBase - (useWeekendCurve ? spot.weekend[hour] : spot.weekday[hour]);
    if (spot.type === 'airport' && planes.filter((p) => p.descending).length >= 2) futureDelta += 8;
    if (spot.ferryTerminal && ships.some((s) => s.approaching && s.portId === spot.id)) futureDelta += 10;

    let trend = { dir: 'flat', icon: '●', label: 'Vakaa', delta: futureDelta };
    if (futureDelta >= 5) trend = { dir: 'up', icon: '▲', label: `Nousussa`, delta: futureDelta };
    else if (futureDelta <= -6) trend = { dir: 'down', icon: '▼', label: `Laskussa`, delta: futureDelta };

    const next6h = [];
    for (let i = 0; i < 6; i++) {
      const h = (hour + i) % 24;
      const v = useWeekendCurve ? spot.weekend[h] : spot.weekday[h];
      next6h.push({ hour: h, val: logisticScore(v + (i === 0 ? appliedWeather : appliedWeather * 0.4)) });
    }

    const returnTip =
      spot.recoveryMin <= 3
        ? 'Nopea paluukyyti suoraan alueelta'
        : spot.id === 'hel-airport'
          ? `Kannattava enimmäisodotus jonossa: ~${maxProfitableWaitMin} min`
          : 'Palaa kohti Kehä I:tä / keskustaa jos jono pitenee';

    if (reasons.length === 0) reasons.push(spot.pickupTip);

    return {
      ...spot,
      avgFareEur: effectiveFareEur,
      isXlMode: isXl,
      score,
      expectedWaitMin,
      maxProfitableWaitMin,
      queueNote,
      learnedCount,
      taxiSupplyIndex,
      taxiCrowding,
      networkFreeHere,
      driverVacuum: false,
      totalCycleMin,
      stayCycleMin,
      pickupMin,
      paidTripMin,
      netContributionMove,
      netContributionStay,
      effectiveFareEur: Math.round(effectiveFareEur),
      xlSharePct: xlProf ? xlProf.xlSharePct : 0,
      estEurPerHourRaw,
      stayEurPerHourRaw,
      estEurPerHour,
      stayEurPerHour,
      valueScore: estEurPerHourRaw,
      copilotScore: estEurPerHourRaw, // Optimoija vertaa pyöristämätöntä todellista nettokatetta €/h!
      reasons,
      primaryReason: reasons[0],
      appRanking,
      distanceKm: userPos ? distanceKm : null,
      driveMin: userPos ? driveMin : null,
      directionText,
      isAlreadyHere: false,
      returnTip,
      confidence,
      activeSignals,
      trend,
      next6h,
      waitSpot: WAIT_SPOTS[spot.id] || spot.pickupTip,
    };
  });

  // 1b. KUSKITYHJIÖ-ALGORITMI (Anti-Herd Vacuum):
  // Kun satamat, lentoasema tai jäähalli imevät muut taksit jonottamaan (Paljon takseja),
  // viereiset alueet tyhjenevät vapaista takseista -> nopeampi kyyti & parempi Kate €/h!
  const magnetMap = {
    'hel-airport': ['tikkurila', 'jumbo-aviapolis', 'kivisto', 'malmi'],
    lansisatama: ['ruoholahti', 'punavuori-eira', 'kamppi-keskusta'],
    olympiaterminaali: ['kruununhaka-hotellit', 'punavuori-eira'],
    katajanokka: ['kruununhaka-hotellit', 'kalasatama-redi'],
    'rautatientori': ['pasila-messukeskus', 'kallio-hakaniemi', 'ruoholahti'],
    'metro-areena': ['tapiola', 'otaniemi', 'keilaniemi'],
  };

  const crowdedMagnets = preliminary.filter(
    (s) => magnetMap[s.id] && (s.taxiCrowding.level === 'high' || s.expectedWaitMin >= 16)
  );
  for (const mag of crowdedMagnets) {
    for (const neighborId of magnetMap[mag.id]) {
      const nb = preliminary.find((x) => x.id === neighborId);
      if (!nb || nb.taxiCrowding.level === 'high' || nb.driverVacuum) continue;
      nb.driverVacuum = true;
      const oldWait = nb.expectedWaitMin;
      nb.expectedWaitMin = Math.max(3, Math.round(nb.expectedWaitMin * 0.82));
      const waitDelta = oldWait - nb.expectedWaitMin;
      // Lasketaan kate uudelleen todellisesta sykliajasta (ei mielivaltaista *1.08 kerrointa!)
      nb.totalCycleMin = Math.max(12, nb.totalCycleMin - waitDelta);
      nb.stayCycleMin = Math.max(12, nb.stayCycleMin - waitDelta);
      nb.estEurPerHourRaw = Math.max(-15, (60 * nb.netContributionMove) / nb.totalCycleMin);
      nb.stayEurPerHourRaw = Math.max(-15, (60 * nb.netContributionStay) / nb.stayCycleMin);
      nb.estEurPerHour = Math.round(nb.estEurPerHourRaw);
      nb.stayEurPerHour = Math.round(nb.stayEurPerHourRaw);
      nb.copilotScore = nb.estEurPerHourRaw;
      nb.taxiCrowding = { level: 'low', label: '💎 Kuskityhjiö', color: '#30d158' };
      nb.reasons.unshift(`💎 Kuskityhjiö: muut taksit jonottavat kohteessa ${mag.shortName}`);
      nb.primaryReason = nb.reasons[0];
    }
  }

  // 2. Puhdas 60 min nettokatevertailu (EI raakakate-ohitusta, joka voisi suositella tappiollista siirtymää!)
  // Päätösrajat: < 2 €/h = jää paikalle, 2–4 €/h = odota vahvistusta, 4–7 €/h = siirry, > 7 €/h = vahva siirtymäsuositus
  if (userPos && preliminary.length > 0) {
    const nearest = [...preliminary].sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999))[0];
    const bestOverall = [...preliminary].sort((a, b) => b.estEurPerHourRaw - a.estEurPerHourRaw)[0];

    if (nearest && nearest.distanceKm <= 2.0 && bestOverall) {
      const gainEurPerHour = bestOverall.estEurPerHourRaw - nearest.stayEurPerHourRaw;
      if (gainEurPerHour < COST_CONFIG.moveBufferEurPerHour) {
        nearest.isAlreadyHere = true;
        nearest.copilotScore = bestOverall.estEurPerHourRaw + 1;
        nearest.estEurPerHourRaw = nearest.stayEurPerHourRaw;
        nearest.estEurPerHour = nearest.stayEurPerHour;
        if (gainEurPerHour >= COST_CONFIG.stayBufferEur && bestOverall.id !== nearest.id) {
          nearest.reasons.unshift(
            `🟡 Pieni ero (+${gainEurPerHour.toFixed(1)} €/h kohteeseen ${bestOverall.shortName}) — odota vielä vahvistusta`
          );
          nearest.primaryReason = nearest.reasons[0];
        }
      } else if (bestOverall.id !== nearest.id) {
        const prefix = gainEurPerHour >= COST_CONFIG.strongMoveBufferEur ? '🚀 Vahva siirtymäsuositus' : '➡️ Kannattaa siirtyä';
        bestOverall.reasons.unshift(
          `${prefix}: +${gainEurPerHour.toFixed(1)} €/h parempi nettokate kuin ${nearest.shortName} (ajokulujen jälkeen)`
        );
        bestOverall.primaryReason = bestOverall.reasons[0];
      }
    }
  }

  return preliminary;
}

// Työvuorovertailu (05–14, 06–15, 10–19, 14–23, 17–02) — korjattu: ALV 13,5 %, valittu alusta, lentokenttämaksu & siirtymäaika!
export function buildShiftComparison(targetDate, weatherSlice = null, vehicleType = 'xl', platform = 'all') {
  const shifts = [
    { label: '05–14', start: 5 },
    { label: '06–15', start: 6 },
    { label: '10–19', start: 10 },
    { label: '14–23', start: 14 },
    { label: '17–02', start: 17 },
  ];

  const day = targetDate.getDay();
  const isWeekend = day === 0 || day === 6;
  const isXl = vehicleType === 'xl';
  const feeRate = COST_CONFIG.platformFees[platform] ?? COST_CONFIG.platformFees.all;
  const costPerKm = isXl ? COST_CONFIG.xlVariableCostPerKm : COST_CONFIG.variableCostPerKm;
  const { boost } = computeWeatherBoost(weatherSlice);

  return shifts.map((sh) => {
    let sumEur = 0;
    for (let i = 0; i < 9; i++) {
      const h = (sh.start + i) % 24;
      const hourRates = HOTSPOTS.map((spot) => {
        const xlProf = isXl ? getXlGroupProfile(spot, h, isWeekend && (h >= 21 || h <= 4)) : null;
        const raw = (isWeekend ? spot.weekend[h] : spot.weekday[h]) + boost * 0.6 + (xlProf ? xlProf.demandBoost : 0);
        const sc = logisticScore(raw);
        const comp = spot.driverCompetition * (xlProf ? xlProf.compMult : 1.0);
        const wait = Math.max(4, Math.round(spot.baseWaitMin * comp * (1.5 - (sc / 100) * 1.0)));
        const interZoneMoveMin = 6; // realistinen keskimääräinen siirtymäalueiden välillä
        const cycle = wait + spot.pickupMin + (isXl ? 1 : 0) + spot.paidTripMin + spot.recoveryMin + interZoneMoveMin;
        const fareExVat = (spot.avgFareEur * (xlProf ? xlProf.fareMult : 1.0)) / (1 + COST_CONFIG.vatRate);
        const net = fareExVat * (1 - feeRate) - (spot.airportFeeEur || 0) - (spot.paidTripKm + 3.5) * costPerKm;
        return Math.max(-10, (60 * net) / cycle);
      })
        .sort((a, b) => b - a)
        .slice(0, 3);
      sumEur += hourRates.reduce((a, b) => a + b, 0) / hourRates.length;
    }
    const avgPerHour = Math.round(sumEur / 9);
    return {
      label: sh.label,
      avgPerHour,
      total9h: Math.round(sumEur),
    };
  });
}

export function buildAlphaAlerts({
  weather,
  trains = [],
  commuterAlerts = [],
  planes = [],
  ships = [],
  hslDelayed = [],
  plows = [],
  fmiAlerts = [],
  events = [],
  liigaGames = [],
  finaviaFlights = [],
}) {
  const alerts = [];

  if (fmiAlerts.length > 0) {
    const first = fmiAlerts[0];
    alerts.push({
      severity: first.severity === 'critical' ? 'critical' : 'high',
      icon: '⛈️',
      title: `FMI: ${first.title}`,
      detail: 'Huono keli nostaa kysyntää, mutta hidastaa myös ajonopeutta — suosi lyhyitä siirtymiä.',
      targetId: 'pasila-messukeskus',
      badge: 'SÄÄVAROITUS',
    });
  }

  const nowMs = Date.now();
  for (const g of liigaGames) {
    const minsToExit = Math.round((new Date(g.exitIso).getTime() - nowMs) / 60000);
    if (minsToExit >= -30 && minsToExit <= 60) {
      alerts.push({
        severity: 'critical',
        icon: '🏒',
        title: `Liiga-peli päättyy ${minsToExit <= 0 ? 'NYT' : `~${minsToExit} min`}: ${g.title}`,
        detail: `${g.venue} (~${g.capacity} katsojaa). Aja paikalle 15 min ennen loppua!`,
        targetId: g.spotId,
        badge: minsToExit <= 0 ? 'NYT' : `-${minsToExit} MIN`,
      });
    }
  }

  const exitEvent = events.find((ev) => {
    if (isInactiveEvent(ev) || !ev.endTime) return false;
    const diff = (ev.endTime.getTime() - nowMs) / 60000;
    return diff >= -20 && diff <= 45;
  });
  if (exitEvent) {
    const mins = Math.round((exitEvent.endTime.getTime() - nowMs) / 60000);
    alerts.push({
      severity: 'high',
      icon: '⏳',
      title: `${mins <= 0 ? 'Purkautuu nyt' : `Päättyy ~${mins} min`}: ${exitEvent.name}`,
      detail: `${exitEvent.venue}`,
      targetId: 'kamppi-keskusta',
      badge: mins <= 0 ? 'NYT' : `-${mins} MIN`,
    });
  }

  if (commuterAlerts.length > 0) {
    const cancelledCount = commuterAlerts.filter((c) => c.cancelled).length;
    alerts.push({
      severity: 'critical',
      icon: '🚨',
      title: cancelledCount
        ? `Kehärata: ${cancelledCount} lentoasemajunaa peruttu`
        : `Kehärata: ${commuterAlerts.length} lentoasemajunaa myöhässä`,
      detail: 'Lentomatkustajat vaihtavat taksiin — Pasila, Tikkurila, Kivistö & Rautatientori vahvoja.',
      targetId: 'pasila-messukeskus',
      badge: 'HÄIRIÖ',
    });
  }

  const descendingPlanes = planes.filter((p) => p.descending);
  if (descendingPlanes.length >= 2) {
    const estOrders = Math.round(
      descendingPlanes.reduce((s, p) => s + ((p.seats || 170) * 0.82 * 0.65 * 0.14) / 1.6, 0)
    );
    alerts.push({
      severity: descendingPlanes.length >= 4 ? 'high' : 'info',
      icon: '✈️',
      title: `${descendingPlanes.length} konetta laskeutumassa (~${estOrders} taksitilausta)`,
      detail: 'Tarkista lentokentän jonotusaika ennen tyhjänä ajamista T2:lle.',
      targetId: 'hel-airport',
      badge: '+30 MIN',
    });
  }

  const seriousHsl = hslDelayed.filter((v) => v.lateMin >= 8 || v.mode === 'metro' || v.mode === 'train');
  if (seriousHsl.length >= 4) {
    alerts.push({
      severity: 'high',
      icon: '🚌',
      title: `${seriousHsl.length} HSL-vuoroa yli 8 min myöhässä`,
      detail: 'Merkittävää joukkoliikenteen myöhästelyä — tarkista lähimmät asemat.',
      targetId: 'rautatientori',
      badge: 'HSL',
    });
  }

  if (alerts.length === 0) {
    alerts.push({
      severity: 'info',
      icon: '📡',
      title: 'Tilanne normaali — optimoidaan Kate €/h',
      detail: 'Ei kriittisiä joukkoliikenne- tai tapahtumapiikkejä juuri nyt.',
      targetId: 'pasila-messukeskus',
      badge: 'LIVE',
    });
  }

  return alerts;
}

export function buildShiftStrategy(targetDate, topSpot) {
  const h = targetDate.getHours();
  if (h >= 0 && h < 4) {
    return 'Yövuoro: Lyhyt sykliaika (Kamppi/Kallio/Pasila) voittaa pitkän jonotuksen. Klo 04:30 siirry aamulentoihin.';
  }
  if (h >= 4 && h < 8) {
    return 'Aamulentoikkuna: Pitkät 40–60 € kenttäkyydit Westendistä, Lauttasaaresta, Tapiolasta ja Kruununhaasta.';
  }
  if (h >= 8 && h < 12) {
    return 'Aamupäivä: Keilaniemi & Ruoholahti yrityskyydit + 10:00 Tukholman laivat + 10–12 hotellien check-out.';
  }
  if (h >= 12 && h < 17) {
    return 'Iltapäivä: Pasila, Itäkeskus ja Keilaniemi tarjoavat usein paremman €/h-katteen kuin lentokentän jono.';
  }
  if (h >= 17 && h < 21) {
    return 'Alkuilta: Seuraa jäähallien (Nordis/Metro Areena) ja Länsisataman ulosvirtauksia 15 min etukäteen.';
  }
  return `Myöhäisilta: Vertaile lentokentän jonotusaikaa keskustan lyhyisiin sykleihin. Paras kate nyt: ${topSpot?.shortName || 'Pasila'} (~${topSpot?.estEurPerHour || '--'} €/h).`;
}

// Kvantitatiivinen 90 min ennustemoottori:
// 1. Laskee jokaiselle alueelle odotusarvon E[Kate €/h] aikapisteissä +0, +15, +30, +45, +60, +90 min
//    käyttäen Gaussin saapumisaaltoja (lennot, laivat, Liiga-pelit, junat) + tuntisääennustetta + laumaviivettä.
// 2. Laskee epävarmuushajonnan (P10–P90 €/h) ja todennäköisyyden voittaa nykyinen alue.
// 3. Ratkaisee 2-vaiheisen Bellman-ajoketjun (Nyt -> +45 min -> +90 min) maksimoimaan 90 min nettokatteen!
export function runQuantitativeForecast({
  nowDate,
  platform = 'all',
  vehicleType = 'xl',
  weather = null,
  trains = [],
  events = [],
  userPos = null,
  planes = [],
  ships = [],
  commuterAlerts = [],
  hslDelayed = [],
  plows = [],
  fmiAlerts = [],
  liigaGames = [],
  finaviaFlights = [],
  queueReports = {},
}) {
  const horizons = [0, 15, 30, 45, 60, 90];
  const pad = (n) => String(n).padStart(2, '0');

  // Evaluate all 30 zones at each future horizon
  const snapshots = horizons.map((minOffset) => {
    const tDate = new Date(nowDate.getTime() + minOffset * 60000);
    const isoKey = `${tDate.getFullYear()}-${pad(tDate.getMonth() + 1)}-${pad(tDate.getDate())}T${pad(tDate.getHours())}`;
    const weatherSlice =
      minOffset === 0
        ? weather?.current || null
        : weather?.hourlyMap?.get(isoKey) || weather?.current || null;

    const spots = scoreHotspots({
      targetDate: tDate,
      platform,
      vehicleType,
      weatherSlice,
      trains,
      events,
      userPos: minOffset <= 30 ? userPos : null,
      planes,
      ships,
      commuterAlerts: minOffset <= 45 ? commuterAlerts : [],
      hslDelayed: minOffset <= 30 ? hslDelayed : [],
      plows: minOffset <= 60 ? plows : [],
      fmiAlerts,
      liigaGames,
      finaviaFlights,
      queueReports: minOffset <= 30 ? queueReports : {},
    });

    // Gaussian wave boost for exact future timing (+30..45m after descending planes, +15m after ferry ETA)
    const descPlanes = planes.filter((p) => p.descending);
    const byId = new Map();
    spots.forEach((s) => {
      let evEur = s.estEurPerHour;
      if (s.id === 'hel-airport' && descPlanes.length > 0) {
        // Gaussian peak at +35 min after live approach detection
        const gauss = Math.exp(-Math.pow((minOffset - 35) / 18, 2));
        evEur = Math.round(evEur + gauss * Math.min(7, descPlanes.length * 1.8));
      }
      if (s.ferryTerminal) {
        const ferry = ships.find((sh) => sh.approaching && sh.portId === s.id && sh.etaMin);
        if (ferry) {
          const peakMin = ferry.etaMin + 12;
          const gauss = Math.exp(-Math.pow((minOffset - peakMin) / 15, 2));
          evEur = Math.round(evEur + gauss * 6);
        }
      }
      byId.set(s.id, { ...s, evEur });
    });

    return { minOffset, tDate, byId };
  });

  // Build per-zone trajectory + volatility (sigma) + Arrival-Time EV
  const baseSnap = snapshots[0].byId;
  const trajectories = [];

  for (const [id, spotNow] of baseSnap.entries()) {
    const series = snapshots.map((sn) => sn.byId.get(id)?.evEur ?? spotNow.estEurPerHour);
    const arrivalIdx =
      spotNow.driveMin == null || spotNow.driveMin < 8
        ? 0
        : spotNow.driveMin < 22
          ? 1
          : 2;
    const arrivalEv = series[arrivalIdx];
    const peakFuture = Math.max(...series.slice(1));
    const peakHorizonMin = horizons[series.indexOf(peakFuture)];
    const momentum = series[2] - series[0]; // +30 min vs now

    // Alustava arviohaarukka (kalibroidaan toteutuneella ajodatalla)
    const baseSigma = spotNow.type === 'airport' || spotNow.ferryTerminal ? 7.5 : 4.5;
    const sigma = Math.max(2.5, Math.round((baseSigma - Math.min(3, spotNow.activeSignals) * 0.45) * 10) / 10);
    const p10 = Math.max(0, Math.round(arrivalEv - 1.28 * sigma));
    const p90 = Math.round(arrivalEv + 1.28 * sigma);

    trajectories.push({
      id,
      name: spotNow.name,
      shortName: spotNow.shortName,
      city: spotNow.city,
      lat: spotNow.lat,
      lng: spotNow.lng,
      series, // [+0, +15, +30, +45, +60, +90] €/h
      arrivalEv,
      peakFuture,
      peakHorizonMin,
      momentum,
      sigma,
      p10,
      p90,
      bestApp: spotNow.appRanking[0]?.label || 'Bolt',
    });
  }

  // Sort matrix by highest 60-min average EV
  const topMatrix = [...trajectories]
    .sort((a, b) => {
      const avgA = (a.series[0] + a.series[1] + a.series[2] + a.series[3]) / 4;
      const avgB = (b.series[0] + b.series[1] + b.series[2] + b.series[3]) / 4;
      return avgB - avgA;
    })
    .slice(0, 6);

  // 2-Step Bellman Dynamic Programming Optimizer (Step 1: 0..45m, Step 2: 45..90m minus real XL/standard transfer cost)
  let bestChain = null;
  const bellmanCostPerKm = vehicleType === 'xl' ? COST_CONFIG.xlVariableCostPerKm : COST_CONFIG.variableCostPerKm;
  const candidates = trajectories.slice(0, 15);
  for (const leg1 of candidates) {
    const leg1Rate = (leg1.series[0] + leg1.series[1] + leg1.series[2]) / 3;
    const leg1Profit = (leg1Rate * 45) / 60;

    for (const leg2 of candidates) {
      const leg2Rate = (leg2.series[3] + leg2.series[4] + leg2.series[5]) / 3;
      const moveKm = leg1.id === leg2.id ? 0 : haversineKm(leg1.lat, leg1.lng, leg2.lat, leg2.lng) * 1.25;
      const moveMin = leg1.id === leg2.id ? 0 : Math.round((moveKm / 36) * 60);
      const effectiveLeg2Min = Math.max(0, 45 - moveMin);
      const leg2Profit = (leg2Rate * effectiveLeg2Min) / 60 - moveKm * bellmanCostPerKm;
      const total90Profit = leg1Profit + leg2Profit;

      if (!bestChain || total90Profit > bestChain.total90Profit) {
        bestChain = {
          leg1,
          leg2,
          leg1Rate: Math.round(leg1Rate),
          leg2Rate: Math.round(leg2Rate),
          moveMin,
          total90Profit: Math.round(total90Profit),
          p10Total: Math.max(0, Math.round(total90Profit - 1.28 * Math.sqrt(leg1.sigma ** 2 + leg2.sigma ** 2) * 1.1)),
          p90Total: Math.round(total90Profit + 1.28 * Math.sqrt(leg1.sigma ** 2 + leg2.sigma ** 2) * 1.1),
        };
      }
    }
  }

  // Fastest rising upcoming wave (+30..+60 min)
  const risingStar = [...trajectories].sort((a, b) => b.momentum - a.momentum)[0];

  return {
    horizons,
    topMatrix,
    bestChain,
    risingStar,
  };
}

export function findWorstHslDelayZone(hslDelayed = []) {
  if (!hslDelayed || hslDelayed.length === 0) return null;

  let best = null;
  for (const spot of HOTSPOTS) {
    const nearby = hslDelayed
      .filter((v) => haversineKm(spot.lat, spot.lng, v.lat, v.lng) <= 2.6)
      .sort((a, b) => b.lateMin - a.lateMin);

    if (nearby.length === 0) continue;
    // Score by count + worst delay (give extra weight to metro/train or >= 12 min bus delays)
    const severityScore =
      nearby.length * 10 +
      nearby[0].lateMin +
      nearby.filter((v) => v.mode === 'metro' || v.mode === 'train').length * 12;

    if (!best || severityScore > best.severityScore) {
      best = {
        spot,
        nearby,
        count: nearby.length,
        worst: nearby[0],
        severityScore,
      };
    }
  }

  // Trigger actionable suggestion if >= 2 delayed vehicles OR 1 severely late (>= 12 min)
  if (!best || (best.count < 2 && best.worst.lateMin < 12)) return null;
  return best;
}

export function getScoreTier(score) {
  if (score >= 76) return { cls: 'score-hot', color: '#ff453a', label: 'Huippu' };
  if (score >= 58) return { cls: 'score-high', color: '#ff9f0a', label: 'Korkea' };
  if (score >= 40) return { cls: 'score-med', color: '#30d158', label: 'Hyvä' };
  return { cls: 'score-low', color: '#0a84ff', label: 'Rauhallinen' };
}
