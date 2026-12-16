const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const shortFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

const parse = (iso: string) => new Date(iso + 'T00:00:00Z');

export const fmtDate = (iso: string | null | undefined) => (iso ? dateFmt.format(parse(iso)) : '—');
export const fmtMonth = (iso: string | null | undefined) => (iso ? monthFmt.format(parse(iso)) : '—');
export const fmtYear = (iso: string | null | undefined) => (iso ? iso.slice(0, 4) : '—');

/** "4–7 Dec 2026" style range. */
export function fmtRange(start: string, end: string): string {
  if (start === end) return fmtDate(end);
  if (start.slice(0, 4) === end.slice(0, 4)) return `${shortFmt.format(parse(start))} – ${fmtDate(end)}`;
  return `${fmtDate(start)} – ${fmtDate(end)}`;
}

export function fmtAgo(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const days = Math.floor((Date.now() - parse(iso.slice(0, 10)).getTime()) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 45) return `${days} days ago`;
  if (days < 548) return `${Math.round(days / 30.4)} months ago`;
  return `${Math.round(days / 365.25)} years ago`;
}

/** Polls older than this are not "current": the page says so, and still shows them. */
export const STALE_POLL_DAYS = 183;
export function isStale(latestPoll: string | null | undefined): boolean {
  if (!latestPoll) return true;
  return (Date.now() - parse(latestPoll.slice(0, 10)).getTime()) / 86_400_000 > STALE_POLL_DAYS;
}

export const fmtPct = (v: number | null | undefined, digits = 1) => (v === null || v === undefined ? '—' : `${v.toFixed(digits)}%`);
export const fmtNum = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString('en-GB'));
export const fmtSigned = (v: number | null | undefined, digits = 1) =>
  v === null || v === undefined ? '' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(digits)}`;

/** Regional-indicator flag emoji from an ISO-3166 alpha-2 code. */
export function flag(iso2: string): string {
  if (!/^[A-Z]{2}$/.test(iso2)) return '';
  return String.fromCodePoint(...[...iso2].map((c) => 0x1f1a5 + c.charCodeAt(0)));
}

export const ELECTION_TYPE_LABEL: Record<string, string> = {
  parliament: 'Parliament',
  ep: 'European Parliament',
  presidential: 'Presidential',
};

export const ELECTION_NOUN: Record<string, string> = {
  parliament: 'parliamentary election',
  ep: 'European Parliament election',
  presidential: 'presidential election',
};

export const FAMILY_LABEL: Record<string, string> = {
  com: 'Communist / socialist', soc: 'Social democratic', eco: 'Green / ecologist', lib: 'Liberal',
  chr: 'Christian democratic', con: 'Conservative', agr: 'Agrarian', right: 'Right-wing', spec: 'Special issue', none: 'No family',
};

/** Parse #rgb, #rgba, #rrggbb or #rrggbbaa (alpha ignored). The CSS minifier shortens colours to #rgb. */
export const hex = (c: string): [number, number, number] | null => {
  let h = /^#?([0-9a-f]{3,8})$/i.exec(c.trim())?.[1];
  if (!h || ![3, 4, 6, 8].includes(h.length)) return null;
  if (h.length <= 4) h = [...h.slice(0, 3)].map((x) => x + x).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const FALLBACK = '#9aa3ad';

const luminance = ([r, g, b]: [number, number, number]) => {
  const lin = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const mix = (a: [number, number, number], b: [number, number, number], t: number) =>
  '#' + a.map((v, i) => Math.round(v + (b[i]! - v) * t).toString(16).padStart(2, '0')).join('');

const darkScheme = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const adjusted = new Map<string, string>();
darkScheme?.addEventListener?.('change', () => adjusted.clear());

/**
 * A party's colour, kept visible against the page: near-black colours (CDU, many conservative
 * parties) are lifted towards light grey in dark mode, and near-white ones (FDP yellow) deepened a
 * little in light mode. Other colours are returned unchanged.
 */
export const partyColor = (c: string | null | undefined) => {
  const color = c ?? FALLBACK;
  const dark = !!darkScheme?.matches;
  const key = (dark ? 'd' : 'l') + color;
  let out = adjusted.get(key);
  if (out === undefined) {
    const rgb = hex(color);
    const L = rgb ? luminance(rgb) : 0.5;
    out = !rgb ? color
      : dark && L < 0.03 ? mix(rgb, [214, 220, 228], 0.62)
      : !dark && L > 0.72 ? mix(rgb, [28, 37, 51], 0.18)
      : color;
    adjusted.set(key, out);
  }
  return out;
};

/** Pick near-black or white text for a label printed on top of a fill. */
export function inkOn(color: string | null | undefined): string {
  const rgb = hex(partyColor(color));
  if (!rgb) return '#ffffff';
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return L > 0.4 ? '#141b26' : '#ffffff';
}



/** Linear mix of two hex colours, t = 0 → a, t = 1 → b. */
export function mixColor(a: string, b: string, t: number): string {
  const x = hex(a), y = hex(b);
  if (!x || !y) return b;
  const k = Math.max(0, Math.min(1, t));
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * k).toString(16).padStart(2, '0')).join('')}`;
}

/** Age in whole years between two ISO dates (or today). */
export function age(birth: string, until?: string | null): number {
  const b = parse(birth.slice(0, 10));
  const u = until ? parse(until.slice(0, 10)) : new Date();
  let a = u.getUTCFullYear() - b.getUTCFullYear();
  if (u.getUTCMonth() < b.getUTCMonth() || (u.getUTCMonth() === b.getUTCMonth() && u.getUTCDate() < b.getUTCDate())) a--;
  return a;
}

/** Wikidata stores year-only dates as yyyy-01-01: show those as a year. */
export const fmtWdDate = (iso: string | null | undefined) => (!iso ? '' : iso.endsWith('-01-01') ? iso.slice(0, 4) : fmtDate(iso));

export const capitalize = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
