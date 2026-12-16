/** NUTS level shown per country: the level people recognise (states, regions, counties). Default 2. */
export const REGION_LEVEL: Record<string, number> = {
  DEU: 1, FRA: 1, GBR: 1, BEL: 2, CZE: 3, SVK: 3, HUN: 3, SWE: 3, NOR: 3, FIN: 3, ROU: 3, BGR: 3, HRV: 3,
  LTU: 3, LVA: 3, EST: 3, CHE: 3, TUR: 3, MLT: 3, DNK: 2,
};

/** What the regions are called, singular. */
export const REGION_NOUN: Record<string, string> = {
  DEU: 'state', AUT: 'state', BEL: 'province', FRA: 'region', ITA: 'region', ESP: 'autonomous community', GBR: 'region',
  NLD: 'province', POL: 'voivodeship', PRT: 'region', SWE: 'county', NOR: 'county', FIN: 'region', DNK: 'region',
  CZE: 'region', SVK: 'region', HUN: 'county', ROU: 'county', BGR: 'province', HRV: 'county', LTU: 'county',
  LVA: 'region', EST: 'county', CHE: 'canton', TUR: 'province', GRC: 'region', IRL: 'region', MLT: 'island', SVN: 'region',
};
