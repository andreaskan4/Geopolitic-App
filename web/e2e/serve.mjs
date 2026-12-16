// Starts the production server for end-to-end tests on a snapshot of the real database, so test
// accounts and votes never reach server/data/geopolitics.db. The snapshot is deleted on exit.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const source = process.env.GEO_DB_PATH ?? path.join(root, 'server', 'data', 'geopolitics.db');
if (!existsSync(source)) {
  console.error(`No database at ${source}. Run \`npm run ingest\` first.`);
  process.exit(1);
}

const dir = mkdtempSync(path.join(tmpdir(), 'geo-e2e-'));
const snapshot = path.join(dir, 'e2e.db');
const db = new DatabaseSync(source, { readOnly: true });
db.exec(`VACUUM INTO '${snapshot.replaceAll("'", "''")}'`);
db.close();

const server = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'server', 'src', 'index.ts')], {
  cwd: path.join(root, 'server'),
  env: { ...process.env, NODE_ENV: 'production', PORT: process.env.E2E_PORT ?? '4317', HOST: '127.0.0.1', GEO_DB_PATH: snapshot },
  stdio: 'inherit',
});

const cleanup = () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* already gone */ } };
server.on('exit', (code) => { cleanup(); process.exit(code ?? 0); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.kill(sig));
