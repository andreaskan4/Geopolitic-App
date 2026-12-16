const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

export interface DateRange {
  start: string; // ISO yyyy-mm-dd
  end: string;
}

interface Partial { day?: number; month?: number; year?: number }

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function parsePart(s: string): Partial {
  const out: Partial = {};
  const tokens = s.toLowerCase().replace(/[.,]/g, ' ').split(/\s+/).filter(Boolean);
  for (const t of tokens) {
    if (/^\d{4}$/.test(t)) out.year = parseInt(t, 10);
    else if (/^\d{1,2}(st|nd|rd|th)?$/.test(t)) {
      const n = parseInt(t, 10);
      if (n >= 1 && n <= 31 && out.day === undefined) out.day = n;
    } else {
      const m = MONTHS[t] ?? MONTHS[t.slice(0, 3)];
      if (m && out.month === undefined && /^[a-z]+$/.test(t)) out.month = m;
    }
  }
  return out;
}

/**
 * Parse Wikipedia fieldwork date strings such as "4–7 Dec 2026", "29 Aug – 1 Sep 2025",
 * "Dec 4–7, 2026", "31 Dec" (year from context) or "2026-12-04".
 */
export function parseFieldworkDate(raw: string, contextYear?: number): DateRange | null {
  if (!raw) return null;
  let s = raw.replace(/ /g, ' ').replace(/\[[^\]]*\]/g, '').trim();
  if (!s) return null;

  // ISO dates, possibly a range "2026-12-01 – 2026-12-04"
  const isoAll = [...s.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)];
  if (isoAll.length) {
    const a = isoAll[0]!, b = isoAll[isoAll.length - 1]!;
    return { start: `${a[1]}-${a[2]}-${a[3]}`, end: `${b[1]}-${b[2]}-${b[3]}` };
  }
  // Numeric dd/mm/yyyy (European order, used on some pages)
  const num = [...s.matchAll(/(\d{1,2})[/.](\d{1,2})[/.](\d{4})/g)];
  if (num.length) {
    const a = num[0]!, b = num[num.length - 1]!;
    const mk = (m: RegExpMatchArray) => iso(+m[3]!, +m[2]!, +m[1]!);
    return validRange(mk(a), mk(b));
  }

  // ASCII hyphens count too ("30 December 2023 - 6 January 2024", "4-9 February 2024"); ISO dates were handled above.
  s = s.replace(/\s+(to|until|and)\s+/gi, ' – ').replace(/[-‐-―−]/g, '–');
  const parts = s.split('–').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const startP = parsePart(parts[0]!);
  const endP = parsePart(parts[parts.length - 1]!);

  // Fill end from start where missing ("Dec 4–7, 2026": end "7, 2026" lacks month)
  if (endP.month === undefined) endP.month = startP.month;
  if (endP.year === undefined) endP.year = startP.year ?? contextYear;
  if (startP.month === undefined) startP.month = endP.month;
  let inheritedYear = false;
  if (startP.year === undefined) { startP.year = endP.year; inheritedYear = true; }

  if (endP.month === undefined || endP.year === undefined || startP.month === undefined || startP.year === undefined) return null;
  // Month-only ("Dec 2026"): whole month
  const endDay = endP.day ?? (startP.day !== undefined && parts.length === 1 ? startP.day : daysIn(endP.year, endP.month));
  const startDay = startP.day ?? 1;
  if (inheritedYear && startP.month > endP.month) startP.year -= 1;
  if (endDay > daysIn(endP.year, endP.month) || startDay > daysIn(startP.year, startP.month)) return null;
  return validRange(iso(startP.year, startP.month, startDay), iso(endP.year, endP.month, endDay));
}

function validRange(start: string, end: string): DateRange | null {
  if (start > end) return { start: end, end: start };
  return { start, end };
}

/** Find a plausible 4-digit year in a heading such as "2026" or "2025–2026". */
export function yearFromHeading(h: string | undefined): number | undefined {
  if (!h) return undefined;
  const m = [...h.matchAll(/\b(19|20)\d{2}\b/g)];
  if (!m.length) return undefined;
  return parseInt(m[m.length - 1]![0], 10);
}
