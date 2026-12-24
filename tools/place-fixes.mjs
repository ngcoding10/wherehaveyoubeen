// Corrections for the static country pages only. The map's own data (data/cities, data/meta.json) is left alone,
// because its names and ids end up in people's logbooks.

/** Entries GeoNames lists among the biggest places that are really a district, a camp or a stray record. */
export const NOT_TOWNS = Object.fromEntries(Object.entries({
  AO: 'Mulenvos|Kikolo|Maianga|Camama|Golfe|Calumbo|Hoji ya Henda',
  AG: 'St. Paul Parish|St. George Parish|St. Mary Parish|St. Peter Parish|St. Philip Parish|Barbuda Parish',
  AT: 'Eisenzicken',
  BE: 'Anderlecht|Schaerbeek|Molenbeek-Saint-Jean',
  BF: 'Nioko I',
  KH: 'Dangkao|Preaek Prasab',
  CI: 'Abobo|Koumassi|Marcory',
  HR: 'Sesvete',
  CU: 'Arroyo Naranjo|Fontanar',
  CZ: 'Brno střed',
  DK: 'Klinteby Frihed',
  ER: 'Himora',
  FR: 'Marne La Vallée|Paris 15 Vaugirard',
  GE: 'Stantsiya Novyy Afon',
  GH: 'Sekondi-Takoradi',
  GN: 'Camayenne|Dixinn',
  GW: 'Contumo|Reino de Bandim|Reino de Antula|Quelele|Plaque|Pefiné',
  CR: 'San Vicente de Moravia',
  IQ: 'Sadr City',
  JO: 'Rukban',
  MY: 'Kampung Baru Subang|Bukit Rahman Putra|Pelentong',
  MR: 'Ksar|Dar Naim|Tevragh Zeina|Mbera',
  MX: 'Iztapalapa|Gustavo Adolfo Madero',
  FM: 'Kolonia Town',
  MM: 'Hlaingthaya|Insein',
  NE: 'Alaghsas',
  NG: 'Amua Ichemidiara',
  MK: 'Čair|Kisela Voda|Centar Župa',
  PW: 'Koror Town|Ngerbeched Hamlet|Ngerchemai Hamlet|Ngermid Hamlet|Meyungs Hamlet|Ngerekebesang Hamlet|Iyebukel Hamlet|Ngerkeseuaol Hamlet|Meketii Hamlet',
  PH: 'Budta|Malingao',
  QA: 'Umm Ghuwaylīnah|Nu‘ayjah|Mu‘aydhir Rawḑat Rāshid',
  SA: 'Sulţānah',
  SN: 'Thiès Nones',
  RS: 'Novi Beograd|Zemun',
  SK: 'Petržalka',
  SO: 'Ruqi|Kaambooni',
  TH: 'Bang Khae|Sai Mai|Watthana|Khlong Sam Wa',
  TR: 'Esenyurt',
  TV: 'Motufoua School',
  US: 'Brooklyn|Queens|Manhattan|The Bronx',
  AE: 'Musaffah|Warīsān|Khalifah A City|Mohammed Bin Zayed City|Jebel Ali',
  VN: 'Thủ Đức',
  TW: 'Banqiao|Fengshan|Neihu',
  MO: 'Zhuojiacun',
}).map(([id, s]) => [id, new Set(s.split('|'))]));

/** Misspelled region names in Natural Earth. */
export const REGION_NAMES = { 'Haute-Rhin': 'Haut-Rhin', 'Seien-et-Marne': 'Seine-et-Marne' };

/** A line under the neighbours of countries whose map borders need explaining. */
export const BORDER_NOTES = {
  FR: 'Brazil and Suriname are on this list because they border French Guiana, which is part of France.',
  BR: 'France is on this list because French Guiana, on Brazil’s northern edge, is part of France.',
  SR: 'France is on this list because French Guiana, next door to the east, is part of France.',
  MA: 'The map doesn’t draw the short borders with Spain at Ceuta and Melilla, two Spanish cities on the African coast.',
  GB: 'The border is the one between Northern Ireland and Ireland. The map doesn’t count Gibraltar, a British territory that borders Spain.',
  CA: 'Since 2022 Canada has also shared a very short border with Denmark, across tiny Hans Island near Greenland. It is too small for this map.',
  DK: 'Since 2022 the Kingdom of Denmark has also shared a very short border with Canada, across tiny Hans Island near Greenland. It is too small for this map.',
};

/** Towns not to name as a country's most northerly or southerly: misplaced in the data, or in disputed territory. */
export const NOT_AN_END = Object.fromEntries(Object.entries({
  CN: 'Sansha', GB: 'Akrotiri|Dhekelia', EG: "Hala'ib", SD: 'Abyei|Umm Dafog', CG: 'Mindouli', CR: 'San José',
}).map(([id, s]) => [id, new Set(s.split('|'))]));
