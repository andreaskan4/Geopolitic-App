import { fetchPageHtml } from '../src/ingest/wikipedia/client.js';
import { parsePollPage } from '../src/ingest/wikipedia/pollTables.js';
const page = await fetchPageHtml(process.argv[2]!);
const ty = page!.title.match(/\b(19|20)\d{2}\b/)?.[0]; const r = parsePollPage(page!.html, { defaultYear: ty ? Math.min(+ty, new Date().getFullYear()) : new Date().getFullYear() });
for (const t of r.tables) console.log(r.main.includes(t) ? '*' : ' ', t.index, t.headingPath.join(' > '), 'polls', t.polls.length, t.parties.slice(0, 6).map((p) => p.name).join(','), (JSON.stringify(t.polls.find(p=>!p.isElection)?.values) ?? "").slice(0, 120));
