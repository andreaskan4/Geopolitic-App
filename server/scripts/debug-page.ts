import * as cheerio from 'cheerio';
import { fetchPageHtml } from '../src/ingest/wikipedia/client.js';
import { buildGrid } from '../src/ingest/wikipedia/grid.js';
import { classifyColumn } from '../src/ingest/wikipedia/pollTables.js';
const page = await fetchPageHtml(process.argv[2]!);
if (!page) throw new Error('missing');
const $ = cheerio.load(page.html);
const max = Number(process.argv[3] ?? 4);
const all = $('table').toArray();
console.log('total <table>', all.length, 'classes:', [...new Set(all.map((t) => $(t).attr('class')))].slice(0, 10));
$('table.wikitable').slice(0, max).each((i, t) => {
  const g = buildGrid($, t);
  console.log(`--- table ${i} rows=${g.length} width=${g[0]?.length}`);
  for (const row of g.slice(0, 5)) console.log('  ', row.map((c) => `${c.isHeader ? 'H' : 'D'}${c.spanned ? '~' : ''}${c.background ? '(' + c.background + ')' : ''}:${c.text.slice(0, 18)}`).join(' | '));
});
