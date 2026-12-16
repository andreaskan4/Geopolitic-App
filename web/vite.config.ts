import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

/** Writes .br and .gz next to every text asset so the server never compresses on the fly. */
function precompress(): Plugin {
  let outDir = 'dist';
  return {
    name: 'geo:precompress',
    apply: 'build',
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
    async closeBundle() {
      const files = (await readdir(outDir, { recursive: true, withFileTypes: true }))
        .filter((f) => f.isFile() && /\.(js|css|html|json|svg|txt|webmanifest)$/.test(f.name))
        .map((f) => path.join(f.parentPath, f.name));
      await Promise.all(files.map(async (file) => {
        const data = await readFile(file);
        if (data.length < 1024) return;
        const [br, gz] = await Promise.all([
          brotli(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length } }),
          gzip(data, { level: 9 }),
        ]);
        await Promise.all([writeFile(`${file}.br`, br), writeFile(`${file}.gz`, gz)]);
      }));
    },
  };
}

/**
 * Preloads the Latin subset of the variable font. Without it the font is only discovered after the CSS
 * has loaded, and headings re-flow when it arrives.
 */
function preloadFont(): Plugin {
  return {
    name: 'geo:preload-font',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const font = Object.keys(ctx.bundle ?? {}).find((f) => /archivo-latin-wdth-normal-.*\.woff2$/.test(f));
        return font ? [{ tag: 'link', attrs: { rel: 'preload', href: `/${font}`, as: 'font', type: 'font/woff2', crossorigin: '' }, injectTo: 'head' }] : [];
      },
    },
  };
}

/**
 * Fills index.html's ROUTE_CHUNKS placeholder with the built files (and their imports) for the
 * country and party pages, so the inline script there can modulepreload them on a direct visit
 * instead of waiting for the entry script to ask for them.
 */
function routeChunks(): Plugin {
  const pages = { country: /pages\/Country\.tsx$/, countryPolls: /pages\/CountryPolls\.tsx$/, party: /pages\/Party\.tsx$/ };
  return {
    name: 'geo:route-chunks',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle ?? {};
        const chunks = Object.values(bundle).filter((c) => c.type === 'chunk');
        const files = (re: RegExp) => {
          const out = new Set<string>();
          const visit = (name: string) => {
            const c = bundle[name];
            if (!c || c.type !== 'chunk' || c.isEntry || out.has(name)) return;
            out.add(name);
            c.imports.forEach(visit);
          };
          chunks.filter((c) => c.facadeModuleId && re.test(c.facadeModuleId)).forEach((c) => visit(c.fileName));
          return [...out].map((f) => `/${f}`);
        };
        const map = Object.fromEntries(Object.entries(pages).map(([k, re]) => [k, files(re)]));
        return html.replace('/*ROUTE_CHUNKS*/{}', JSON.stringify(map));
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadFont(), routeChunks(), precompress()],
  server: {
    port: 5173,
    // xfwd passes X-Forwarded-Host, so the API's same-origin check sees the browser's host.
    proxy: { '/api': { target: 'http://127.0.0.1:3001', xfwd: true } },
  },
  worker: { format: 'es' },
  build: { outDir: 'dist', sourcemap: true, chunkSizeWarningLimit: 900 },
});
