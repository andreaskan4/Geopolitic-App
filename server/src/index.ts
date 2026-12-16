import { buildApp } from './app.js';
import { getDb, one } from './db/index.js';
import { HOST, PORT } from './config.js';

const db = getDb();
const count = one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM countries')?.n ?? 0;
if (count === 0) {
  console.warn('⚠  The database is empty. Run `npm run ingest` first to download election and poll data.');
}

const app = await buildApp(db, { logger: process.env.NODE_ENV !== 'production', serveWeb: process.env.NODE_ENV === 'production' });
await app.listen({ port: PORT, host: HOST });
console.log(`API listening on http://${HOST}:${PORT}`);
