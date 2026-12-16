import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import * as q from './queries.js';
import * as info from './info.js';
import { registerVoteRoutes } from './votes.js';
import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import { all } from '../db/index.js';
import { LOGO_DIR } from '../config.js';

const LOGO_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

const iso3 = z.string().regex(/^[A-Za-z]{3}$/).transform((s) => s.toUpperCase());
const id = z.coerce.number().int().positive();

export async function registerRoutes(app: FastifyInstance, db: DatabaseSync) {
  const notFound = (what: string) => ({ statusCode: 404, error: 'Not Found', message: `${what} not found` });

  await registerVoteRoutes(app, db);

  app.get('/api/meta', async () => q.meta(db));

  app.get('/api/countries', async () => q.listCountries(db));

  app.get('/api/countries/:iso3', async (req, reply) => {
    const { iso3: code } = z.object({ iso3 }).parse(req.params);
    const d = q.countryDetail(db, code);
    return d ?? reply.code(404).send(notFound('Country'));
  });

  app.get('/api/countries/:iso3/elections', async (req, reply) => {
    const { iso3: code } = z.object({ iso3 }).parse(req.params);
    const { type } = z.object({ type: z.enum(['parliament', 'ep', 'presidential']).optional() }).parse(req.query);
    const d = q.countryElections(db, code, type);
    return d ?? reply.code(404).send(notFound('Country'));
  });

  app.get('/api/series/:id/polls', async (req, reply) => {
    const { id: sid } = z.object({ id }).parse(req.params);
    const { since } = z.object({ since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query);
    const d = q.seriesPolls(db, sid, { since });
    return d ?? reply.code(404).send(notFound('Poll series'));
  });

  app.get('/api/polls/latest', async (req) => {
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(200).default(40) }).parse(req.query);
    return q.latestPolls(db, limit);
  });

  app.get('/api/elections/:id', async (req, reply) => {
    const { id: eid } = z.object({ id }).parse(req.params);
    const d = q.electionDetail(db, eid);
    return d ?? reply.code(404).send(notFound('Election'));
  });

  app.get('/api/parties/:id', async (req, reply) => {
    const { id: pid } = z.object({ id }).parse(req.params);
    const d = q.partyDetail(db, pid);
    return d ?? reply.code(404).send(notFound('Party'));
  });

  app.get('/api/countries/:iso3/system', async (req, reply) => {
    const { iso3: code } = z.object({ iso3 }).parse(req.params);
    return info.countrySystem(db, code) ?? reply.code(404).send(notFound('Country'));
  });

  app.get('/api/countries/:iso3/regions', async (req, reply) => {
    const { iso3: code } = z.object({ iso3 }).parse(req.params);
    const { election } = z.object({ election: id.optional() }).parse(req.query);
    return info.countryRegions(db, code, election) ?? reply.code(404).send(notFound('Country'));
  });

  app.get('/api/regions/:code', async (req, reply) => {
    const { code } = z.object({ code: z.string().regex(/^[A-Za-z]{2}[A-Za-z0-9]{1,3}$/).transform((s) => s.toUpperCase()) }).parse(req.params);
    return info.regionDetail(db, code) ?? reply.code(404).send(notFound('Region'));
  });

  app.get('/api/parties/:id/regions', async (req, reply) => {
    const { id: pid } = z.object({ id }).parse(req.params);
    return info.partyRegions(db, pid) ?? reply.code(404).send(notFound('Regional results'));
  });

  app.get('/api/parties/:id/profile', async (req, reply) => {
    const { id: pid } = z.object({ id }).parse(req.params);
    return info.partyProfile(db, pid) ?? reply.code(404).send(notFound('Party profile'));
  });

  app.get('/api/parties/:id/members', async (req, reply) => {
    const { id: pid } = z.object({ id }).parse(req.params);
    const query = z.object({
      q: z.string().trim().max(80).optional().transform((s) => s || undefined),
      status: z.enum(['current', 'former', 'all']).default('current'),
      sort: z.enum(['notable', 'name', 'youngest', 'oldest', 'joined']).default('notable'),
      office: z.enum(['0', '1']).optional().transform((s) => s === '1'),
      offset: z.coerce.number().int().min(0).default(0),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    }).parse(req.query);
    return info.partyMembers(db, pid, query) ?? reply.code(404).send(notFound('Party'));
  });

  /** Party id → logo URL, for every party with a downloaded logo. Small enough to load once per visit. */
  app.get('/api/party-logos', async () => {
    const rows = all<{ id: number; logo_file: string }>(db, 'SELECT id, logo_file FROM parties WHERE logo_file IS NOT NULL');
    return Object.fromEntries(rows.map((r) => [r.id, `/api/logos/${r.logo_file}`]));
  });

  app.get('/api/logos/:file', async (req, reply) => {
    const { file } = z.object({ file: z.string().regex(/^[0-9a-f]{20}\.(png|jpg|gif|webp)$/) }).parse(req.params);
    const full = path.join(LOGO_DIR, file);
    if (!existsSync(full)) return reply.code(404).send(notFound('Logo'));
    // Content-addressed file names never change content. Raster only, and locked down in case it is opened directly.
    return reply
      .header('Content-Type', LOGO_TYPES[file.split('.').pop()!]!)
      .header('Cache-Control', 'public, max-age=2592000, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .send(createReadStream(full));
  });

  app.get('/api/search', async (req) => {
    const { q: term } = z.object({ q: z.string().trim().min(1).max(80) }).parse(req.query);
    return q.search(db, term);
  });
}
