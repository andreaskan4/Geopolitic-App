import { describe, expect, it } from 'vitest';
import { pollAverage, smoothTrend, type PollRow } from '../src/stats.js';
import { normName, PartyMatcher } from '../src/ingest/common.js';
import { openDb } from '../src/db/index.js';

let id = 0;
const poll = (pollster: string, endDate: string, values: Record<string, number>, sampleSize: number | null = 1000): PollRow =>
  ({ id: ++id, pollster, endDate, sampleSize, values });

describe('pollAverage', () => {
  it('uses only the latest poll per pollster within the window', () => {
    const polls = [
      poll('A', '2026-12-01', { X: 30, Y: 20 }),
      poll('A', '2026-11-25', { X: 50, Y: 10 }), // older poll by A is ignored
      poll('B', '2026-11-28', { X: 20, Y: 30 }),
      poll('C', '2026-11-20', { X: 25, Y: 25 }),
      poll('D', '2026-09-01', { X: 90, Y: 0 }), // outside 30-day window
    ];
    const avg = pollAverage(polls)!;
    expect(avg.asOf).toBe('2026-12-01');
    expect(avg.nPolls).toBe(3);
    expect(avg.values.find((v) => v.label === 'X')!.value).toBe(25);
    expect(avg.values.find((v) => v.label === 'Y')!.value).toBe(25);
  });

  it('widens the window when there are too few recent polls', () => {
    const avg = pollAverage([poll('A', '2026-12-01', { X: 40 }), poll('B', '2026-06-01', { X: 20 }), poll('C', '2026-01-01', { X: 30 })])!;
    expect(avg.nPolls).toBe(3);
    expect(avg.values[0]!.value).toBe(30);
  });

  it('reports change against the average a month earlier', () => {
    const polls = [
      poll('A', '2026-12-01', { X: 30 }), poll('B', '2026-11-30', { X: 32 }), poll('C', '2026-11-29', { X: 34 }),
      poll('A', '2026-10-30', { X: 20 }), poll('B', '2026-10-29', { X: 22 }), poll('C', '2026-10-28', { X: 24 }),
    ];
    expect(pollAverage(polls)!.values[0]!.change).toBe(10);
  });

  it('returns null without polls', () => {
    expect(pollAverage([])).toBeNull();
  });
});

describe('smoothTrend', () => {
  it('produces a series that stays within the observed range', () => {
    const polls = Array.from({ length: 30 }, (_, i) => poll('A', `2026-01-${String(i + 1).padStart(2, '0')}`, { X: i % 2 ? 30 : 20 }));
    const trend = smoothTrend(polls);
    expect(trend.length).toBeGreaterThan(10);
    for (const t of trend) {
      expect(t.X).toBeGreaterThanOrEqual(20);
      expect(t.X).toBeLessThanOrEqual(30);
    }
    // Smoothing averages the alternating values towards the middle.
    expect(Math.abs((trend[15]!.X as number) - 25)).toBeLessThan(2);
  });

  it('only draws a party during the period it was polled', () => {
    const polls = [
      ...Array.from({ length: 10 }, (_, i) => poll('A', `2026-01-${String(i + 1).padStart(2, '0')}`, { X: 20 })),
      ...Array.from({ length: 10 }, (_, i) => poll('A', `2026-03-${String(i + 1).padStart(2, '0')}`, { X: 20, NEW: 5 })),
    ];
    const trend = smoothTrend(polls, { stepDays: 1 });
    expect(trend.find((t) => t.date === '2026-01-05')!.NEW).toBeUndefined();
    expect(trend.find((t) => t.date === '2026-03-05')!.NEW).toBe(5);
  });
});

describe('party matching', () => {
  it('normalises names', () => {
    expect(normName('Fidesz–KDNP')).toBe('fideszkdnp');
    expect(normName('Grüne')).toBe(normName('Gruene'));
    expect(normName('Social Democrats (Denmark)')).toBe('socialdemocrats');
    expect(normName('Liberal Party (UK)')).toBe('liberalparty');
  });

  it('matches by article, label or alias and creates unknown parties', () => {
    const db = openDb(':memory:');
    db.exec(`INSERT INTO countries VALUES ('DEU', 'DE', 'Germany', 'Europe', NULL)`);
    const ins = db.prepare(`INSERT INTO parties (country_iso3, name_short, name, name_english, source) VALUES ('DEU', ?, ?, ?, 'parlgov') RETURNING id`);
    const spd = (ins.get('SPD', 'Sozialdemokratische Partei Deutschlands', 'Social Democratic Party of Germany') as { id: number }).id;
    const cdu = (ins.get('CDU', 'Christlich Demokratische Union', 'Christian Democratic Union') as { id: number }).id;
    const m = new PartyMatcher(db, 'DEU');
    expect(m.match('SPD')).toBe(spd);
    expect(m.match('Sozis', 'Social Democratic Party of Germany')).toBe(spd);
    expect(m.match('Union')).toBe(cdu); // alias
    expect(m.match('AfD')).toBeUndefined();
    const afd = m.resolve('AfD', 'Alternative for Germany', '#00a2de');
    expect(m.match('AfD')).toBe(afd);
    const row = db.prepare('SELECT name, color, source FROM parties WHERE id = ?').get(afd);
    expect(row).toMatchObject({ name: 'Alternative for Germany', color: '#00a2de', source: 'wikipedia' });
    db.close();
  });

  it('matches by Wikidata item first, and keeps differently disambiguated articles apart', () => {
    const db = openDb(':memory:');
    db.exec(`INSERT INTO countries (iso3, iso2, name, region) VALUES ('BRA', 'BR', 'Brazil', 'Americas'), ('USA', 'US', 'United States', 'Americas')`);
    const ins = db.prepare(`INSERT INTO parties (country_iso3, name_short, name, wikipedia_title, wikidata_qid, source) VALUES (?, ?, ?, ?, ?, 'partyfacts') RETURNING id`);
    const old = (ins.get('BRA', 'PL', 'Liberal Party', 'Liberal Party (Brazil, 1985)', null) as { id: number }).id;
    const dem = (ins.get('USA', 'Dem', 'Democratic Party', 'Democratic Party (United States)', 'Q29552') as { id: number }).id;
    const bra = new PartyMatcher(db, 'BRA');
    // Same base name, different article: a different party.
    expect(bra.match('Liberal Party', 'Liberal Party (Brazil, 2006)')).toBeUndefined();
    expect(bra.match('Liberal Party', 'Liberal Party (Brazil, 1985)')).toBe(old);
    // A redirect title doesn't match by name, but the Wikidata item does.
    const usa = new PartyMatcher(db, 'USA');
    expect(usa.match('Democratic', 'Democratic Party (US)', 'Q29552')).toBe(dem);
    expect(usa.resolve('Green', 'Green Party of the United States', undefined, 'Q1065500')).not.toBe(dem);
    expect(db.prepare('SELECT wikidata_qid FROM parties WHERE name_short = ?').get('Green')).toEqual({ wikidata_qid: 'Q1065500' });
    db.close();
  });
});
