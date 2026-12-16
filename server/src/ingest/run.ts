/**
 * Data ingestion CLI.
 *   tsx src/ingest/run.ts all [--fresh] [--no-members]   # everything below, in order
 *   tsx src/ingest/run.ts history                        # ParlGov elections, parties, cabinets; Party Facts parties elsewhere
 *   tsx src/ingest/run.ts parties [USA]                  # just the Party Facts parties, their profiles and logos
 *   tsx src/ingest/run.ts world [SEN]                    # every country; election history from Wikipedia infoboxes
 *   tsx src/ingest/run.ts polls [DEU,GBR]                # Wikipedia opinion polls
 *   tsx src/ingest/run.ts regions [DEU]                  # EU-NED regional results + NUTS boundaries
 *   tsx src/ingest/run.ts info [DEU] [--no-members]      # how elections work, party profiles and members
 *   tsx src/ingest/run.ts logos [DEU]                    # party logos (Wikidata / Wikipedia) into data/logos
 */
import { openDb } from '../db/index.js';
import { importParlGov } from './parlgov.js';
import { importPartyFactsParties } from './partyList.js';
import { ingestWorld } from './world.js';
import { ingestPolls } from './wikipedia/ingestPolls.js';
import { applyFallbackColors, applyFamilyColors } from './colors.js';
import { ingestRegions } from './regions.js';
import { ingestCountryInfo } from './info/countries.js';
import { ingestPartyInfo } from './info/parties.js';
import { ingestLogos } from './info/logos.js';

const [mode = 'all', ...rest] = process.argv.slice(2);
const fresh = rest.includes('--fresh');
const members = !rest.includes('--no-members');
const only = rest.find((a) => !a.startsWith('--'))?.split(',').map((s) => s.toUpperCase());
const modes = ['all', 'history', 'world', 'polls', 'regions', 'info', 'logos', 'parties'];
if (!modes.includes(mode)) {
  console.error(`Unknown mode "${mode}". Use one of: ${modes.join(', ')}`);
  process.exit(1);
}
const run = (m: string) => mode === 'all' || mode === m;

const db = openDb();
const t0 = Date.now();
if (run('history')) {
  console.log('Importing ParlGov history…');
  await importParlGov(db, { maxAgeMs: fresh ? 0 : undefined });
  console.log('Importing Party Facts parties for countries ParlGov does not cover…');
  await importPartyFactsParties(db, { only });
}
if (run('world')) {
  console.log('Importing every country, with election history from Wikipedia…');
  await ingestWorld(db, { only });
}
if (mode === 'parties') {
  // For an existing database: add the parties, then profile them (members included) and fetch logos.
  console.log('Importing Party Facts parties for countries ParlGov does not cover…');
  await importPartyFactsParties(db, { only });
  const targets = only ?? (db.prepare(`SELECT DISTINCT country_iso3 AS iso3 FROM parties WHERE source = 'partyfacts' OR year_first IS NOT NULL`)
    .all() as { iso3: string }[]).map((r) => r.iso3);
  console.log(`Profiles and logos for ${targets.join(', ')}…`);
  await ingestPartyInfo(db, { only: targets, members });
  await ingestLogos(db, { only: targets });
}
if (run('polls')) {
  console.log('Importing Wikipedia opinion polls…');
  await ingestPolls(db, { only, maxAgeMs: fresh ? 0 : undefined });
}
if (run('regions')) {
  console.log('Importing regional results (EU-NED)…');
  await ingestRegions(db, { only, maxAgeMs: fresh ? 0 : undefined });
}
applyFamilyColors(db);
if (run('info')) {
  console.log('Importing how elections work (Wikidata, Wikipedia)…');
  await ingestCountryInfo(db, { only });
  console.log(`Importing party profiles${members ? ' and members' : ''} (Wikidata, Wikipedia)…`);
  await ingestPartyInfo(db, { only, members });
}
if (run('logos')) {
  console.log('Downloading party logos (Wikidata, Wikipedia)…');
  await ingestLogos(db, { only });
}
// Parties no source gave a colour (after the info step has tried Wikidata).
if (mode !== 'polls' && mode !== 'regions') applyFallbackColors(db);
console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
db.close();
