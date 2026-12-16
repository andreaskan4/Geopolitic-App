import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import compress from '@fastify/compress';
import zlib from 'node:zlib';
import { existsSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { ZodError } from 'zod';
import { registerRoutes } from './api/routes.js';
import { WEB_DIST } from './config.js';

export async function buildApp(db: DatabaseSync, opts: { logger?: boolean; serveWeb?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? false });
  await app.register(cors, { origin: true });
  // API JSON compresses 5–10x. Built assets are already compressed at build time (preCompressed below),
  // and responses that set Content-Encoding themselves are left alone.
  await app.register(compress, { global: true, threshold: 1024, encodings: ['br', 'gzip'], brotliOptions: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } } });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    }
    app.log.error(err);
    return reply.code(500).send({ statusCode: 500, error: 'Internal Server Error', message: 'Something went wrong' });
  });

  // Data only changes on ingest: let browsers cache API responses briefly. Routes that set their
  // own policy (logos, and everything per-user, which must never be cached publicly) keep it.
  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/api/') && reply.statusCode === 200 && !reply.hasHeader('Cache-Control')) reply.header('Cache-Control', 'public, max-age=300');
  });

  await registerRoutes(app, db);

  if (opts.serveWeb && existsSync(WEB_DIST)) {
    await app.register(fastifyStatic, {
      root: WEB_DIST,
      // Serve the .br/.gz files written by the build instead of compressing on every request.
      preCompressed: true,
      cacheControl: false,
      setHeaders: (reply, filePath) => {
        // Hashed build output never changes under the same name; everything else (index.html,
        // favicon) must be revalidated so a new deploy is picked up straight away.
        reply.header('Cache-Control', /[\\/]assets[\\/]/.test(filePath) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    // SPA fallback for client-side routes.
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html');
      return reply.code(404).send({ statusCode: 404, error: 'Not Found', message: 'Route not found' });
    });
  }
  return app;
}
