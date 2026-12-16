import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const SERVER_ROOT = path.resolve(here, '..');
export const DATA_DIR = process.env.GEO_DATA_DIR ?? path.join(SERVER_ROOT, 'data');
export const DB_PATH = process.env.GEO_DB_PATH ?? path.join(DATA_DIR, 'geopolitics.db');
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
/** Downloaded party logos (served at /api/logos/:file). */
export const LOGO_DIR = path.join(DATA_DIR, 'logos');
export const WEB_DIST = path.resolve(SERVER_ROOT, '..', 'web', 'dist');
export const PORT = Number(process.env.PORT ?? 3001);
export const HOST = process.env.HOST ?? '127.0.0.1';
