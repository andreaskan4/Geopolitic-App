import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DB_PATH } from '../config.js';
import { MIGRATIONS, SCHEMA } from './schema.js';

export type Db = DatabaseSync;

let instance: DatabaseSync | null = null;

export function openDb(file = DB_PATH): DatabaseSync {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  // Wait for locks instead of failing: the server and an ingest run can write at the same time.
  const db = new DatabaseSync(file, { timeout: 15_000 });
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
  db.exec(SCHEMA);
  for (const m of MIGRATIONS) {
    const cols = db.prepare(`PRAGMA table_info(${m.table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === m.column)) db.exec(`ALTER TABLE ${m.table} ADD COLUMN ${m.column} ${m.type}`);
  }
  return db;
}

export function getDb(): DatabaseSync {
  instance ??= openDb();
  return instance;
}

/**
 * Run fn inside a transaction (rolls back on throw). IMMEDIATE takes the write lock up front, so
 * when another process (the server, another ingest step) is writing, this waits for the busy
 * timeout instead of failing with "database is locked" when a read-then-write transaction can't
 * upgrade its snapshot.
 */
export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function all<T>(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

export function one<T>(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function setMeta(db: DatabaseSync, key: string, value: string) {
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

export function getMeta(db: DatabaseSync, key: string): string | undefined {
  return one<{ value: string }>(db, 'SELECT value FROM meta WHERE key = ?', key)?.value;
}
