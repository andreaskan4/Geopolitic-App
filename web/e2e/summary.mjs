// Prints failures and recorded measurements from the last run: node web/e2e/summary.mjs
import { readFileSync } from 'node:fs';
const r = JSON.parse(readFileSync(new URL('./.report-json/results.json', import.meta.url)));
const out = { failed: [], notes: [] };
const walk = (suite, path) => {
  for (const s of suite.suites ?? []) walk(s, [...path, s.title]);
  for (const spec of suite.specs ?? []) for (const t of spec.tests) for (const res of t.results.slice(-1)) {
    const name = `[${t.projectName}] ${[...path.slice(1), spec.title].join(' › ')}`;
    for (const a of t.annotations ?? []) out.notes.push(`${name} :: ${a.type}: ${a.description}`);
    if (res.status !== 'passed' && res.status !== 'skipped') {
      const msg = (res.error?.message ?? res.status).replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter(Boolean).slice(0, 6).join(' | ');
      out.failed.push(`${name}\n    ${msg.slice(0, 500)}`);
    }
  }
};
walk(r, []);
console.log(`stats: ${JSON.stringify(r.stats)}`);
console.log(out.failed.join('\n') || 'no failures');
if (process.argv.includes('--notes')) console.log(out.notes.join('\n'));
