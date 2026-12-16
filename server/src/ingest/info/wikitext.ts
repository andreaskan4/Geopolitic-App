/**
 * Turns Wikipedia article sections into plain-text blocks (paragraphs, headings, list items).
 * Nothing is stored as HTML, so the web client never renders third-party markup.
 */
import * as cheerio from 'cheerio';
import type { TextBlock } from '@geo/shared';
import { apiGet } from '../wikipedia/client.js';
import { cachedText, DAY } from '../http.js';

const MAX_AGE = 7 * DAY;

const DROP = [
  'sup.reference', '.mw-editsection', 'style', 'script', 'table', 'figure', '.thumb', '.hatnote', '.navbox',
  '.reflist', '.mw-references-wrap', '.gallery', '.shortdescription', '.ambox', '.sidebar', '.infobox', '.metadata',
  '.mw-empty-elt', '.noprint', '.portalbox', '.side-box', 'math', '.mwe-math-element', 'ol.references', '.toc',
  '.mw-collapsible', '.reference', '.citation-needed-content', '.box-Expand_section', '.box-Update',
].join(',');

export function cleanText(s: string): string {
  return s
    .replace(/\[(?:\d+|[a-z]|citation needed|clarification needed|when\?|who\?|according to whom\?|note \d+|nb \d+)\]/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?)])/g, '$1')
    .replace(/\(\s+/g, '(')
    .trim();
}

/** Convert a rendered section (or whole article) to text blocks. */
export function htmlToBlocks(html: string, { maxBlocks = 60, skipFirstHeading = true } = {}): TextBlock[] {
  const $ = cheerio.load(html);
  $(DROP).remove();
  const root = $('.mw-parser-output').first();
  const container = root.length ? root : $('body');
  const blocks: TextBlock[] = [];
  let seenHeading = false;

  const visit = (el: cheerio.Cheerio<any>) => {
    el.children().each((_, node) => {
      if (blocks.length >= maxBlocks) return false;
      const n = $(node);
      const tag = (node as { tagName?: string }).tagName?.toLowerCase();
      if (!tag) return;
      if (tag === 'div' && n.hasClass('mw-heading')) {
        const h = n.find('h2,h3,h4,h5').first();
        pushHeading(h.prop('tagName')?.toLowerCase() ?? 'h3', h.text());
      } else if (/^h[2-5]$/.test(tag)) {
        pushHeading(tag, n.text());
      } else if (tag === 'p') {
        const text = cleanText(n.text());
        if (text.length > 1) blocks.push({ t: 'p', text });
      } else if (tag === 'ul' || tag === 'ol') {
        n.children('li').each((__, li) => {
          const l = $(li).clone();
          l.find('ul,ol').remove();
          const text = cleanText(l.text());
          if (text && blocks.length < maxBlocks) blocks.push({ t: 'li', text });
        });
      } else if (tag === 'div' || tag === 'section' || tag === 'blockquote') {
        visit(n);
      }
    });
  };
  const pushHeading = (tag: string, raw: string) => {
    const text = cleanText(raw);
    if (!text) return;
    if (!seenHeading && skipFirstHeading) { seenHeading = true; return; }
    seenHeading = true;
    blocks.push({ t: 'h', text, level: Number(tag.slice(1)) });
  };
  visit(container);

  // Drop trailing headings that ended up empty (e.g. "See also" stubs).
  while (blocks.length && blocks[blocks.length - 1]!.t === 'h') blocks.pop();
  return blocks.filter((b, i) => !(b.t === 'h' && blocks[i + 1]?.t === 'h' && (blocks[i + 1]!.level ?? 0) <= (b.level ?? 0)));
}

export interface WikiSection { index: string; level: number; line: string }

/** Section list of an article; null if the page does not exist. */
export async function fetchSections(title: string): Promise<{ title: string; sections: WikiSection[] } | null> {
  const json = await apiGet<{ parse?: { title: string; sections: { index: string; level: string; line: string }[] } }>(
    { action: 'parse', page: title, prop: 'sections', redirects: '1' },
    { maxAgeMs: MAX_AGE },
  );
  if (!json.parse) return null;
  return {
    title: json.parse.title,
    sections: json.parse.sections.map((s) => ({ index: s.index, level: Number(s.level), line: cheerio.load(s.line).text() })),
  };
}

export async function fetchSectionBlocks(title: string, index: string, maxBlocks = 40): Promise<TextBlock[]> {
  const json = await apiGet<{ parse?: { text: string } }>(
    { action: 'parse', page: title, section: index, prop: 'text', redirects: '1', disableeditsection: '1', disablelimitreport: '1' },
    { maxAgeMs: MAX_AGE },
  );
  return json.parse ? htmlToBlocks(json.parse.text, { maxBlocks }) : [];
}

/** Lead sections as plain text, keyed by the requested title. Follows redirects. */
export async function fetchIntros(titles: string[], maxParagraphs = 4): Promise<Map<string, { title: string; blocks: TextBlock[] }>> {
  const out = new Map<string, { title: string; blocks: TextBlock[] }>();
  for (let i = 0; i < titles.length; i += 20) {
    const batch = titles.slice(i, i + 20);
    const json = await apiGet<{
      query?: {
        normalized?: { from: string; to: string }[];
        redirects?: { from: string; to: string }[];
        pages?: { title: string; extract?: string; missing?: boolean }[];
      };
    }>({ action: 'query', prop: 'extracts', exintro: '1', explaintext: '1', exlimit: '20', redirects: '1', titles: batch.join('|') }, { maxAgeMs: MAX_AGE });
    const q = json.query;
    if (!q) continue;
    const norm = new Map((q.normalized ?? []).map((n) => [n.from, n.to]));
    const redir = new Map((q.redirects ?? []).map((n) => [n.from, n.to]));
    const pages = new Map((q.pages ?? []).filter((p) => !p.missing && p.extract).map((p) => [p.title, p]));
    for (const t of batch) {
      let r = norm.get(t) ?? t;
      r = redir.get(r) ?? r;
      const page = pages.get(r);
      if (!page?.extract) continue;
      const blocks = page.extract
        .split('\n')
        .map((p) => cleanText(p))
        .filter((p) => p.length > 30)
        .slice(0, maxParagraphs)
        .map((text): TextBlock => ({ t: 'p', text }));
      if (blocks.length) out.set(t, { title: page.title, blocks });
    }
  }
  return out;
}

/** Wikidata QIDs for article titles on a given Wikipedia (follows redirects). */
export async function wikidataIds(titles: string[], lang = 'en'): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const qs = new URLSearchParams({
      action: 'query', prop: 'pageprops', ppprop: 'wikibase_item', redirects: '1', format: 'json', formatversion: '2', titles: batch.join('|'),
    });
    const text = await cachedText(`https://${lang}.wikipedia.org/w/api.php?${qs}`, { dir: 'wikiprops', maxAgeMs: 30 * DAY, minIntervalMs: 400 });
    const q = (JSON.parse(text) as {
      query?: {
        normalized?: { from: string; to: string }[];
        redirects?: { from: string; to: string }[];
        pages?: { title: string; pageprops?: { wikibase_item?: string } }[];
      };
    }).query;
    if (!q) continue;
    const norm = new Map((q.normalized ?? []).map((n) => [n.from, n.to]));
    const redir = new Map((q.redirects ?? []).map((n) => [n.from, n.to]));
    const ids = new Map((q.pages ?? []).filter((p) => p.pageprops?.wikibase_item).map((p) => [p.title, p.pageprops!.wikibase_item!]));
    for (const t of batch) {
      let r = norm.get(t) ?? t;
      r = redir.get(r) ?? r;
      const id = ids.get(r);
      if (id) out.set(t, id);
    }
  }
  return out;
}
