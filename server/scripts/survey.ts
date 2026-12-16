import { COUNTRIES, candidateTitles } from '../src/ingest/countries.js';
import { fetchPageHtml, resolveTitles } from '../src/ingest/wikipedia/client.js';
import { parsePollPage } from '../src/ingest/wikipedia/pollTables.js';
const only = process.argv[2]?.split(',');
const year = new Date().getFullYear();
for (const c of COUNTRIES) {
  if (only && !only.includes(c.iso3)) continue;
  for (const spec of c.polls) {
    const cands = candidateTitles(spec, year);
    const resolved = await resolveTitles(cands);
    const pages = [...new Set(resolved.values())];
    for (const title of pages) {
      const page = await fetchPageHtml(title);
      if (!page) continue;
      const res = parsePollPage(page.html);
      const polls = res.main.flatMap((t) => t.polls);
      const latest = polls.filter((p) => !p.isElection).map((p) => p.endDate).sort().at(-1);
      const elec = polls.filter((p) => p.isElection).map((p) => `${p.pollster}@${p.endDate}`);
      console.log(`${c.iso3} ${spec.kind.padEnd(12)} ${title.slice(0, 70).padEnd(70)} tables=${res.tables.length} main=${res.main.length} polls=${polls.length} latest=${latest} parties=[${res.main[0]?.parties.map((p) => p.name + (p.color ? '' : '?')).join(',')}] elec=${elec.slice(0, 2).join(';')}`);
    }
  }
}
