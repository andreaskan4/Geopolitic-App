import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';

/** One logical cell of a normalised table grid (row/colspans expanded). */
export interface GridCell {
  text: string;
  isHeader: boolean;
  /** CSS background colour, if the cell had one (e.g. party colour bars). */
  background?: string;
  /** Number of columns the original cell spanned. */
  colspan: number;
  /** Title of the first wiki link in the cell (e.g. a party's article title). */
  linkTitle?: string;
  /** True for copies created by expanding a rowspan/colspan (not the origin cell). */
  spanned: boolean;
  /** Identifier shared by an origin cell and all of its span copies. */
  originId: number;
  /** Raw element (only on the origin cell). */
  el?: Element;
}

export type Grid = GridCell[][];

const BG_RE = /background(?:-color)?\s*:\s*([^;]+)/i;

export function cellBackground(style: string | undefined, bgcolor?: string): string | undefined {
  const m = style?.match(BG_RE);
  const raw = (m?.[1] ?? bgcolor ?? '').trim();
  if (!raw) return undefined;
  // Strip !important and pick the first colour-ish token.
  const tok = raw.replace(/!important/i, '').trim().split(/\s+/)[0] ?? '';
  if (/^#[0-9a-f]{3,8}$/i.test(tok)) return normaliseHex(tok);
  if (/^(rgb|hsl)a?\(/i.test(tok)) return tok;
  if (/^[a-z]+$/i.test(tok) && tok.toLowerCase() !== 'none' && tok.toLowerCase() !== 'transparent' && tok.toLowerCase() !== 'inherit') return tok.toLowerCase();
  return undefined;
}

function normaliseHex(h: string): string {
  let s = h.toLowerCase();
  if (s.length === 4) s = '#' + s[1]! + s[1]! + s[2]! + s[2]! + s[3]! + s[3]!;
  return s.slice(0, 7);
}

/** Visible text of a cell: drops footnote markers, hidden sort keys and style blocks. */
export function cellText($: CheerioAPI, el: AnyNode): string {
  const $c = $(el).clone();
  $c.find('sup.reference, .reference, style, script, .sortkey, [style*="display:none"], [style*="display: none"], .mw-ref').remove();
  // <br> => space so "Sample<br>size" becomes "Sample size"
  $c.find('br').replaceWith(' ');
  let t = $c.text().replace(/\[\s*(?:\d+|[a-z]{1,2}|note \d+|citation needed)\s*\]/gi, '');
  t = t.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) {
    // Header cells sometimes contain only a logo/link: use its title/alt.
    const alt = $(el).find('a[title]').first().attr('title') ?? $(el).find('img[alt]').first().attr('alt');
    if (alt) t = alt.trim();
  }
  return t;
}

/** Expand a <table> into a rectangular grid honouring rowspan/colspan. */
export function buildGrid($: CheerioAPI, table: Element): Grid {
  const grid: Grid = [];
  // Only direct rows of this table (avoid nested tables).
  const rows = $(table).children('tbody, thead, tfoot').children('tr').toArray()
    .concat($(table).children('tr').toArray());
  const pending: Map<number, { cell: GridCell; left: number }> = new Map();
  let nextId = 1;

  rows.forEach((tr, r) => {
    const row: GridCell[] = [];
    grid[r] = row;
    let c = 0;
    const fillPending = () => {
      while (pending.has(c)) {
        const p = pending.get(c)!;
        row[c] = { ...p.cell, spanned: true, el: undefined };
        p.left -= 1;
        if (p.left <= 0) pending.delete(c);
        c++;
      }
    };
    for (const cellEl of $(tr).children('th, td').toArray()) {
      fillPending();
      const $cell = $(cellEl);
      const colspan = clampSpan($cell.attr('colspan'), 50);
      const rowspan = clampSpan($cell.attr('rowspan'), 1000);
      const base: GridCell = {
        text: cellText($, cellEl),
        isHeader: cellEl.tagName === 'th',
        background: cellBackground($cell.attr('style'), $cell.attr('bgcolor')),
        linkTitle: $cell.find('a[title]').not('sup a').first().attr('title')?.trim(),
        colspan,
        spanned: false,
        originId: nextId++,
        el: cellEl,
      };
      for (let k = 0; k < colspan; k++) {
        const cell: GridCell = k === 0 ? base : { ...base, spanned: true, el: undefined };
        row[c] = cell;
        if (rowspan > 1) pending.set(c, { cell: { ...base }, left: rowspan - 1 });
        c++;
      }
    }
    fillPending();
    // Remaining pending cells to the right of the last real cell.
    const maxPending = Math.max(-1, ...pending.keys());
    while (c <= maxPending) {
      if (pending.has(c)) fillPending();
      else c++;
    }
  });
  const width = Math.max(0, ...grid.map((r) => r.length));
  for (const row of grid) {
    for (let i = 0; i < width; i++) {
      if (!row[i]) row[i] = { text: '', isHeader: false, colspan: 1, spanned: true, originId: 0 };
    }
  }
  return grid;
}

function clampSpan(v: string | undefined, max: number): number {
  const n = parseInt(v ?? '1', 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, max);
}
