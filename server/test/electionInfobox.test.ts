import { describe, expect, it } from 'vitest';
import { cleanValue, parseElectionDate, parseElectionInfoboxes } from '../src/ingest/wikipedia/electionInfobox.js';

// Trimmed from the English Wikipedia articles.
const PERU_2021 = `{{Infobox election
| election_name = Presidential election
| type = presidential
| election_date = {{Start date|2021|06|06|df=y}}
| nominee1 = '''[[Pedro Castillo]]'''
| party1 = Free Peru
| popular_vote1 = '''8,836,380'''
| percentage1 = '''50.13%'''
| nominee2 = [[Keiko Fujimori]]
| party2 = Popular Force
| percentage2 = 49.87%
}}
{{Infobox legislative election
| election_name = Congressional election
| seats_for_election = All 130 seats in the [[Congress of Peru]]
| election_date = 11 April 2021
| leader1 = [[Vladimir Cerrón]]
| party1 = Free Peru
| percentage1 = 13.41
| seats1 = 37
| leader2 = [[Keiko Fujimori]]
| party2 = Popular Force
| percentage2 = 11.34
| seats2 = 24
}}`;

const SENEGAL_2024 = `{{Infobox legislative election
| election_date = November 17, 2024
| seats_for_election = All 165 seats in the [[National Assembly (Senegal)|National Assembly]]
| party1 = PASTEF | leader1 = [[Ousmane Sonko]] | percentage1 = 54.97 |  seats1 = 130
| party2 = [[Takku Wallu Sénégal]] | leader2 = [[Macky Sall]] | percentage2 = 14.67 | seats2 = 16
| party5 = [[The March of the Territories / Andu Nawlé|Andu Nawlé]] | percentage5 = 1.31  | seats5 = 2 | color5 = #4361cf
}}`;

const KENYA_2022 = `{{Infobox election
| type = presidential
| nominee1 = '''[[William Ruto]]'''
| party1 = United Democratic Alliance (Kenya)
| percentage1 = '''50.49%'''
| nominee2 = [[Raila Odinga]]
| party2 = [[Azimio la Umoja|Azimio]]{{Efn|Odinga runs for Azimio.<ref>{{cite web|first=Junior|url=https://example.org}}</ref>}}
| percentage2 = 48.85%<ref name="iebc"/>
}}`;

describe('election infoboxes', () => {
  it('splits a general election into its presidential and congressional parts', () => {
    const [pres, cong] = parseElectionInfoboxes(PERU_2021);
    expect(pres).toMatchObject({ kind: 'presidential', date: '2021-06-06', seatsTotal: null });
    expect(pres!.rows[0]).toMatchObject({ candidate: 'Pedro Castillo', party: 'Free Peru', partyArticle: 'Free Peru', share: 50.13 });
    expect(cong).toMatchObject({ kind: 'parliament', date: '2021-04-11', seatsTotal: 130 });
    expect(cong!.rows.map((r) => [r.party, r.share, r.seats, r.candidate])).toEqual([['Free Peru', 13.41, 37, null], ['Popular Force', 11.34, 24, null]]);
  });

  it('reads parameters that share a line, links and colours', () => {
    const [e] = parseElectionInfoboxes(SENEGAL_2024);
    expect(e).toMatchObject({ kind: 'parliament', date: '2024-11-17', seatsTotal: 165 });
    expect(e!.rows).toHaveLength(3);
    expect(e!.rows[2]).toMatchObject({ party: 'Andu Nawlé', partyArticle: 'The March of the Territories / Andu Nawlé', share: 1.31, seats: 2, color: '#4361cf' });
  });

  it('drops footnotes and references', () => {
    const [e] = parseElectionInfoboxes(KENYA_2022);
    expect(e!.rows[1]).toMatchObject({ candidate: 'Raila Odinga', party: 'Azimio', partyArticle: 'Azimio la Umoja', share: 48.85 });
  });

  it('parses the usual date formats', () => {
    expect(parseElectionDate('{{start date and age|2023|2|25}}')).toBe('2023-02-25');
    expect(parseElectionDate('25 February 2023')).toBe('2023-02-25');
    expect(parseElectionDate('February 25, 2023<ref>x</ref>')).toBe('2023-02-25');
    expect(parseElectionDate('2023')).toBeNull();
    expect(parseElectionDate('{{start and end dates|2024|04|19|2024|06|01|df=yes}}')).toBe('2024-06-01');
  });

  it('cleans values', () => {
    expect(cleanValue("'''[[Pedro Castillo]]'''")).toEqual({ text: 'Pedro Castillo', link: 'Pedro Castillo' });
    expect(cleanValue('{{nowrap|Popular Force}}<!-- c -->').text).toBe('Popular Force');
  });
});

describe('candidates in parliamentary elections', () => {
  it('treats chancellor candidates with seats as a parliamentary election', () => {
    const [e] = parseElectionInfoboxes(`{{Infobox election
| election_date = 16 October 1994
| candidate1 = [[Helmut Kohl]]
| party1 = [[Christian Democratic Union of Germany|CDU/CSU]]
| percentage1 = 41.4
| seats1 = 294
| candidate2 = [[Rudolf Scharping]]
| party2 = [[Social Democratic Party of Germany|SPD]]
| percentage2 = 36.4
| seats2 = 252
}}`);
    expect(e).toMatchObject({ kind: 'parliament', date: '1994-10-16' });
  });
});

describe('embedded infoboxes', () => {
  it('reads boxes nested in a general election box, with its date', () => {
    const text = `{{Infobox election
| country = Mexico
| election_date = 2 June 2024
| module = {{Infobox election
| embed = yes
| type = presidential
| nominee1 = '''[[Claudia Sheinbaum]]'''
| party1 = Morena (political party)
| percentage1 = '''61.18%'''
| nominee2 = [[Xóchitl Gálvez]]
| party2 = [[National Action Party (Mexico)|PAN]]{{efn|External candidate.<ref>{{Cite web |title=X}}</ref>}}
| percentage2 = 27.45%
}}
}}`;
    const boxes = parseElectionInfoboxes(text);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ kind: 'presidential', date: '2024-06-02' });
    expect(boxes[0]!.rows.map((r) => [r.candidate, r.partyArticle, r.share])).toEqual([
      ['Claudia Sheinbaum', 'Morena (political party)', 61.18], ['Xóchitl Gálvez', 'National Action Party (Mexico)', 27.45],
    ]);
  });
});
