import { apiGet } from './wikipedia/client.js';
import { electionTemplates, templateParams } from './wikipedia/electionInfobox.js';
const k = await apiGet<any>({ action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', rvsection: '0', titles: '2024 Indian general election', redirects: '1' });
const c = k.query.pages[0].revisions[0].slots.main.content as string;
for (const b of electionTemplates(c)) { const p = templateParams(b); console.log(JSON.stringify(p.get('election_date')), JSON.stringify(p.get('date'))); }
