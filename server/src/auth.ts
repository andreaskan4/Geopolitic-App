/**
 * Accounts and sessions.
 * - Passwords: scrypt (N=2^15, r=8, p=1) with a random 16-byte salt, stored as "scrypt$N$r$p$salt$hash".
 * - Sessions: a random 32-byte token in an HttpOnly, SameSite=Lax cookie; only its SHA-256 is stored.
 */
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { one } from './db/index.js';

const scrypt = (pw: string, salt: Buffer, len: number, opts: ScryptOptions) =>
  new Promise<Buffer>((res, rej) => scryptCb(pw, salt, len, opts, (e, k) => (e ? rej(e) : res(k))));

const N = 32768, R = 8, P = 1, KEYLEN = 32;
const SCRYPT_MEM = 64 * 1024 * 1024;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEYLEN, { N, r: R, p: P, maxmem: SCRYPT_MEM });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const key = await scrypt(password, Buffer.from(salt, 'base64url'), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: SCRYPT_MEM });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** A hash to verify against when the username doesn't exist, so response time doesn't reveal which usernames are taken. */
let dummyHash: Promise<string> | null = null;
export const getDummyHash = () => (dummyHash ??= hashPassword(randomBytes(12).toString('hex')));

// ───────────────────────────────────────────── sessions

export const SESSION_COOKIE = 'geo_session';
const SESSION_DAYS = 30;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function createSession(db: DatabaseSync, userId: number): { token: string; maxAge: number } {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const maxAge = SESSION_DAYS * 86400;
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date(now).toISOString());
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(sha256(token), userId, new Date(now).toISOString(), new Date(now + maxAge * 1000).toISOString());
  return { token, maxAge };
}

export function deleteSession(db: DatabaseSync, token: string) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

export function readCookie(req: FastifyRequest, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return undefined; }
    }
  }
  return undefined;
}

const isHttps = (req: FastifyRequest) => req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';

export function setSessionCookie(req: FastifyRequest, reply: FastifyReply, token: string, maxAge: number) {
  reply.header('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`);
}

export function clearSessionCookie(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isHttps(req) ? '; Secure' : ''}`);
}

export interface UserRow { id: number; username: string; country_iso3: string | null; created_at: string }

/** The signed-in user for this request, if the session cookie is valid. */
export function sessionUser(db: DatabaseSync, req: FastifyRequest): UserRow | undefined {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token || token.length > 100) return undefined;
  return one<UserRow>(db, `
    SELECT u.id, u.username, u.country_iso3, u.created_at FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`, sha256(token), new Date().toISOString());
}

// ───────────────────────────────────────────── login throttling

const failures = new Map<string, { count: number; first: number }>();
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 8;

/** Seconds until another attempt is allowed for this key, or 0. */
export function lockedFor(key: string): number {
  const f = failures.get(key);
  if (!f) return 0;
  if (Date.now() - f.first > WINDOW_MS) { failures.delete(key); return 0; }
  return f.count >= MAX_FAILURES ? Math.ceil((f.first + WINDOW_MS - Date.now()) / 1000) : 0;
}

export function recordFailure(key: string) {
  const f = failures.get(key);
  if (!f || Date.now() - f.first > WINDOW_MS) failures.set(key, { count: 1, first: Date.now() });
  else f.count++;
  if (failures.size > 10_000) failures.clear();
}

export const clearFailures = (key: string) => failures.delete(key);
