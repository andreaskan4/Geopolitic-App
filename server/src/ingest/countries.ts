/**
 * Countries the app knows about, and how to find their opinion-poll pages on
 * English Wikipedia. `adj` + `phrase` form titles such as
 * "Opinion polling for the next German federal election".
 */
export type ElectionKind = 'parliament' | 'presidential' | 'ep';

export interface PollSpec {
  kind: ElectionKind;
  /** e.g. "German", "United Kingdom" */
  adj: string;
  /** e.g. "federal election", "general election"; several are tried in order. */
  phrase: string | string[];
  /** Extra exact titles to try (ordinal-named pages etc.). */
  extraTitles?: string[];
}

export interface CountryDef {
  iso3: string;
  iso2: string;
  name: string;
  region: 'Europe' | 'Americas' | 'Asia' | 'Oceania' | 'Africa' | 'Middle East';
  polls: PollSpec[];
}

const p = (adj: string, phrase: string | string[], extraTitles?: string[]): PollSpec => ({ kind: 'parliament', adj, phrase, extraTitles });
const pres = (adj: string, phrase: string | string[] = 'presidential election', extraTitles?: string[]): PollSpec => ({ kind: 'presidential', adj, phrase, extraTitles });

export const COUNTRIES: CountryDef[] = [
  // Europe
  { iso3: 'ALB', iso2: 'AL', name: 'Albania', region: 'Europe', polls: [p('Albanian', 'parliamentary election')] },
  { iso3: 'ARM', iso2: 'AM', name: 'Armenia', region: 'Europe', polls: [p('Armenian', 'parliamentary election')] },
  { iso3: 'AUT', iso2: 'AT', name: 'Austria', region: 'Europe', polls: [p('Austrian', 'legislative election')] },
  { iso3: 'BEL', iso2: 'BE', name: 'Belgium', region: 'Europe', polls: [p('Belgian', 'federal election', ['Opinion polling for the 2029 Belgian elections', 'Opinion polling for the next Belgian federal election'])] },
  { iso3: 'BGR', iso2: 'BG', name: 'Bulgaria', region: 'Europe', polls: [p('Bulgarian', 'parliamentary election')] },
  { iso3: 'HRV', iso2: 'HR', name: 'Croatia', region: 'Europe', polls: [p('Croatian', 'parliamentary election')] },
  { iso3: 'CYP', iso2: 'CY', name: 'Cyprus', region: 'Europe', polls: [p('Cypriot', 'legislative election')] },
  { iso3: 'CZE', iso2: 'CZ', name: 'Czech Republic', region: 'Europe', polls: [p('Czech', 'parliamentary election')] },
  { iso3: 'DNK', iso2: 'DK', name: 'Denmark', region: 'Europe', polls: [p('Danish', 'general election')] },
  { iso3: 'EST', iso2: 'EE', name: 'Estonia', region: 'Europe', polls: [p('Estonian', 'parliamentary election')] },
  { iso3: 'FRO', iso2: 'FO', name: 'Faroe Islands', region: 'Europe', polls: [p('Faroese', 'general election', ['2026 Faroese general election'])] },
  { iso3: 'FIN', iso2: 'FI', name: 'Finland', region: 'Europe', polls: [p('Finnish', 'parliamentary election')] },
  { iso3: 'FRA', iso2: 'FR', name: 'France', region: 'Europe', polls: [p('French', 'legislative election'), pres('French')] },
  { iso3: 'GEO', iso2: 'GE', name: 'Georgia', region: 'Europe', polls: [p('Georgian', 'parliamentary election')] },
  { iso3: 'DEU', iso2: 'DE', name: 'Germany', region: 'Europe', polls: [p('German', 'federal election')] },
  { iso3: 'GRC', iso2: 'GR', name: 'Greece', region: 'Europe', polls: [p('Greek', ['parliamentary election', 'legislative election'])] },
  { iso3: 'HUN', iso2: 'HU', name: 'Hungary', region: 'Europe', polls: [p('Hungarian', 'parliamentary election')] },
  { iso3: 'ISL', iso2: 'IS', name: 'Iceland', region: 'Europe', polls: [p('Icelandic', 'parliamentary election')] },
  { iso3: 'IRL', iso2: 'IE', name: 'Ireland', region: 'Europe', polls: [p('Irish', 'general election')] },
  { iso3: 'ITA', iso2: 'IT', name: 'Italy', region: 'Europe', polls: [p('Italian', 'general election')] },
  { iso3: 'XKX', iso2: 'XK', name: 'Kosovo', region: 'Europe', polls: [p('Kosovan', 'parliamentary election')] },
  { iso3: 'LVA', iso2: 'LV', name: 'Latvia', region: 'Europe', polls: [p('Latvian', 'parliamentary election')] },
  { iso3: 'LTU', iso2: 'LT', name: 'Lithuania', region: 'Europe', polls: [p('Lithuanian', 'parliamentary election')] },
  { iso3: 'LUX', iso2: 'LU', name: 'Luxembourg', region: 'Europe', polls: [p('Luxembourg', 'general election')] },
  { iso3: 'MLT', iso2: 'MT', name: 'Malta', region: 'Europe', polls: [p('Maltese', 'general election')] },
  { iso3: 'MDA', iso2: 'MD', name: 'Moldova', region: 'Europe', polls: [p('Moldovan', 'parliamentary election')] },
  { iso3: 'MNE', iso2: 'ME', name: 'Montenegro', region: 'Europe', polls: [p('Montenegrin', 'parliamentary election')] },
  { iso3: 'NLD', iso2: 'NL', name: 'Netherlands', region: 'Europe', polls: [p('Dutch', 'general election')] },
  { iso3: 'MKD', iso2: 'MK', name: 'North Macedonia', region: 'Europe', polls: [p('North Macedonian', 'parliamentary election')] },
  { iso3: 'NOR', iso2: 'NO', name: 'Norway', region: 'Europe', polls: [p('Norwegian', 'parliamentary election')] },
  { iso3: 'POL', iso2: 'PL', name: 'Poland', region: 'Europe', polls: [p('Polish', 'parliamentary election')] },
  { iso3: 'PRT', iso2: 'PT', name: 'Portugal', region: 'Europe', polls: [p('Portuguese', 'legislative election')] },
  { iso3: 'ROU', iso2: 'RO', name: 'Romania', region: 'Europe', polls: [p('Romanian', 'parliamentary election')] },
  { iso3: 'RUS', iso2: 'RU', name: 'Russia', region: 'Europe', polls: [p('Russian', 'legislative election')] },
  { iso3: 'SRB', iso2: 'RS', name: 'Serbia', region: 'Europe', polls: [p('Serbian', 'parliamentary election')] },
  { iso3: 'SVK', iso2: 'SK', name: 'Slovakia', region: 'Europe', polls: [p('Slovak', 'parliamentary election')] },
  { iso3: 'SVN', iso2: 'SI', name: 'Slovenia', region: 'Europe', polls: [p('Slovenian', 'parliamentary election')] },
  { iso3: 'ESP', iso2: 'ES', name: 'Spain', region: 'Europe', polls: [p('Spanish', 'general election')] },
  { iso3: 'SWE', iso2: 'SE', name: 'Sweden', region: 'Europe', polls: [p('Swedish', 'general election')] },
  { iso3: 'CHE', iso2: 'CH', name: 'Switzerland', region: 'Europe', polls: [p('Swiss', 'federal election')] },
  { iso3: 'UKR', iso2: 'UA', name: 'Ukraine', region: 'Europe', polls: [p('Ukrainian', 'parliamentary election'), pres('Ukrainian')] },
  { iso3: 'GBR', iso2: 'GB', name: 'United Kingdom', region: 'Europe', polls: [p('United Kingdom', 'general election')] },
  // Middle East
  { iso3: 'IRN', iso2: 'IR', name: 'Iran', region: 'Middle East', polls: [pres('Iranian', 'presidential election', ['2024 Iranian presidential election'])] },
  { iso3: 'ISR', iso2: 'IL', name: 'Israel', region: 'Middle East', polls: [p('Israeli', 'legislative election')] },
  { iso3: 'PSE', iso2: 'PS', name: 'Palestine', region: 'Middle East', polls: [p('Palestinian', 'legislative election')] },
  { iso3: 'TUR', iso2: 'TR', name: 'Turkey', region: 'Middle East', polls: [p('Turkish', ['general election', 'parliamentary election']), pres('Turkish')] },
  // Americas
  { iso3: 'ARG', iso2: 'AR', name: 'Argentina', region: 'Americas', polls: [pres('Argentine', 'presidential election', ['Opinion polling for the 2027 Argentine general election'])] },
  { iso3: 'BOL', iso2: 'BO', name: 'Bolivia', region: 'Americas', polls: [pres('Bolivian', 'general election', ['2025 Bolivian general election'])] },
  { iso3: 'BRA', iso2: 'BR', name: 'Brazil', region: 'Americas', polls: [pres('Brazilian', 'presidential election', ['Opinion polling for the 2026 Brazilian presidential election', 'Opinion polling for the 2030 Brazilian presidential election'])] },
  { iso3: 'CAN', iso2: 'CA', name: 'Canada', region: 'Americas', polls: [p('Canadian', 'federal election', ['Opinion polling for the 46th Canadian federal election', 'Opinion polling for the 45th Canadian federal election'])] },
  { iso3: 'CHL', iso2: 'CL', name: 'Chile', region: 'Americas', polls: [pres('Chilean')] },
  { iso3: 'COL', iso2: 'CO', name: 'Colombia', region: 'Americas', polls: [pres('Colombian')] },
  { iso3: 'CRI', iso2: 'CR', name: 'Costa Rica', region: 'Americas', polls: [pres('Costa Rican', 'general election', ['2026 Costa Rican general election'])] },
  { iso3: 'DOM', iso2: 'DO', name: 'Dominican Republic', region: 'Americas', polls: [pres('Dominican Republic', 'general election', ['2024 Dominican Republic general election'])] },
  { iso3: 'ECU', iso2: 'EC', name: 'Ecuador', region: 'Americas', polls: [pres('Ecuadorian', 'general election', ['Opinion polling for the 2025 Ecuadorian general election'])] },
  { iso3: 'SLV', iso2: 'SV', name: 'El Salvador', region: 'Americas', polls: [pres('Salvadoran', 'elections')] },
  { iso3: 'GTM', iso2: 'GT', name: 'Guatemala', region: 'Americas', polls: [pres('Guatemalan', 'general election')] },
  { iso3: 'JAM', iso2: 'JM', name: 'Jamaica', region: 'Americas', polls: [p('Jamaican', 'general election', ['2025 Jamaican general election'])] },
  { iso3: 'MEX', iso2: 'MX', name: 'Mexico', region: 'Americas', polls: [pres('Mexican', 'presidential election', ['Opinion polling for the 2030 Mexican general election'])] },
  { iso3: 'PAN', iso2: 'PA', name: 'Panama', region: 'Americas', polls: [pres('Panamanian', 'general election', ['2024 Panamanian general election'])] },
  { iso3: 'PRY', iso2: 'PY', name: 'Paraguay', region: 'Americas', polls: [pres('Paraguayan', 'general election', ['2023 Paraguayan general election'])] },
  { iso3: 'PER', iso2: 'PE', name: 'Peru', region: 'Americas', polls: [pres('Peruvian', 'general election')] },
  {
    iso3: 'USA', iso2: 'US', name: 'United States', region: 'Americas',
    polls: [
      p('United States', 'House of Representatives elections', ['Generic ballot polling for the 2028 United States House of Representatives elections', 'Opinion polling for the 2028 United States House of Representatives elections']),
      pres('United States', 'presidential election', ['Nationwide opinion polling for the 2028 United States presidential election']),
    ],
  },
  { iso3: 'URY', iso2: 'UY', name: 'Uruguay', region: 'Americas', polls: [pres('Uruguayan', 'general election', ['2024 Uruguayan general election'])] },
  // Asia / Oceania / Africa
  { iso3: 'AUS', iso2: 'AU', name: 'Australia', region: 'Oceania', polls: [p('Australian', 'federal election')] },
  { iso3: 'NZL', iso2: 'NZ', name: 'New Zealand', region: 'Oceania', polls: [p('New Zealand', 'general election')] },
  { iso3: 'BGD', iso2: 'BD', name: 'Bangladesh', region: 'Asia', polls: [p('Bangladeshi', 'general election', ['2026 Bangladeshi general election'])] },
  { iso3: 'IND', iso2: 'IN', name: 'India', region: 'Asia', polls: [p('Indian', 'general election')] },
  { iso3: 'IDN', iso2: 'ID', name: 'Indonesia', region: 'Asia', polls: [p('Indonesian', 'legislative election'), pres('Indonesian')] },
  { iso3: 'JPN', iso2: 'JP', name: 'Japan', region: 'Asia', polls: [p('Japanese', 'general election')] },
  { iso3: 'KAZ', iso2: 'KZ', name: 'Kazakhstan', region: 'Asia', polls: [p('Kazakh', 'legislative election', ['2026 Kazakh legislative election'])] },
  { iso3: 'MNG', iso2: 'MN', name: 'Mongolia', region: 'Asia', polls: [p('Mongolian', 'parliamentary election', ['2024 Mongolian parliamentary election'])] },
  { iso3: 'PAK', iso2: 'PK', name: 'Pakistan', region: 'Asia', polls: [p('Pakistani', 'general election', ['Opinion polling for the 2024 Pakistani general election'])] },
  { iso3: 'KOR', iso2: 'KR', name: 'South Korea', region: 'Asia', polls: [p('South Korean', 'legislative election'), pres('South Korean')] },
  { iso3: 'LKA', iso2: 'LK', name: 'Sri Lanka', region: 'Asia', polls: [pres('Sri Lankan', 'presidential election', ['2024 Sri Lankan presidential election'])] },
  { iso3: 'TWN', iso2: 'TW', name: 'Taiwan', region: 'Asia', polls: [p('Taiwanese', 'legislative election'), pres('Taiwanese')] },
  { iso3: 'THA', iso2: 'TH', name: 'Thailand', region: 'Asia', polls: [p('Thai', 'general election', ['Next Thai general election', '2026 Thai general election'])] },
  { iso3: 'PHL', iso2: 'PH', name: 'Philippines', region: 'Asia', polls: [pres('Philippine')] },
  { iso3: 'GMB', iso2: 'GM', name: 'Gambia', region: 'Africa', polls: [pres('Gambian', 'presidential election', ['2026 Gambian presidential election'])] },
  { iso3: 'KEN', iso2: 'KE', name: 'Kenya', region: 'Africa', polls: [pres('Kenyan', 'general election')] },
  { iso3: 'ZAF', iso2: 'ZA', name: 'South Africa', region: 'Africa', polls: [p('South African', 'general election')] },
];

/** ParlGov-only countries not in the poll list are added at ingest time. */
export const COUNTRY_BY_ISO3 = new Map(COUNTRIES.map((c) => [c.iso3, c]));

/** Candidate Wikipedia titles for a poll spec around a reference year. */
export function candidateTitles(spec: PollSpec, refYear: number): string[] {
  const titles: string[] = [...(spec.extraTitles ?? [])];
  for (const phrase of Array.isArray(spec.phrase) ? spec.phrase : [spec.phrase]) {
    const base = `${spec.adj} ${phrase}`;
    titles.push(`Opinion polling for the next ${base}`);
    for (let y = refYear - 2; y <= refYear + 5; y++) {
      titles.push(`Opinion polling for the ${y} ${base}`);
      if (spec.kind === 'presidential') titles.push(`Nationwide opinion polling for the ${y} ${base}`);
    }
  }
  return [...new Set(titles)];
}

/**
 * Fallback titles: the election articles themselves, which often carry an
 * "Opinion polls" section when no dedicated polling page exists yet.
 */
export function fallbackTitles(spec: PollSpec, refYear: number): string[] {
  const titles: string[] = [];
  for (const phrase of Array.isArray(spec.phrase) ? spec.phrase : [spec.phrase]) {
    const base = `${spec.adj} ${phrase}`;
    titles.push(`Next ${base}`);
    for (let y = refYear; y <= refYear + 5; y++) titles.push(`${y} ${base}`);
  }
  return [...new Set(titles)];
}
