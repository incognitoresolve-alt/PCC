// Variante sans upload d'assets : public/ embarqué dans le Worker (utile si l'API d'upload d'assets est inaccessible).
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const cf = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(cf, 'public'), dist = join(cf, 'dist');
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2' };
const files = {};
const walk = d => readdirSync(d).forEach(f => { const p = join(d, f); if (statSync(p).isDirectory()) return walk(p); const r = '/' + relative(pub, p); if (r === '/_headers') return; files[r] = [T[extname(p)] || 'application/octet-stream', readFileSync(p).toString('base64')]; });
walk(pub);
const sec = {};
for (const l of readFileSync(join(pub, '_headers'), 'utf8').split('\n')) { const m = l.match(/^\s+([\w-]+):\s*(.+)$/); if (m && !/^Cache-Control$/i.test(m[1])) sec[m[1]] = m[2].trim(); }
mkdirSync(dist, { recursive: true });
writeFileSync(join(dist, 'entry.js'), `import app from '../src/worker.js';
const F = ${JSON.stringify(files)};
const SEC = ${JSON.stringify(sec)};
const B = {}; const bin = k => B[k] ||= Uint8Array.from(atob(F[k][1]), c => c.charCodeAt(0));
function serve(req) {
  const u = new URL(req.url); let p = decodeURIComponent(u.pathname);
  if (p.endsWith('/')) p += 'index.html';
  if (!F[p] && F[p + '.html']) p += '.html';
  if (p.endsWith('/index.html') && u.pathname.endsWith('index.html')) return Response.redirect(u.origin + u.pathname.slice(0, -10), 307);
  let st = 200; if (!F[p]) { st = 404; p = '/404.html'; }
  const h = new Headers(SEC); h.set('Content-Type', F[p][0]);
  h.set('Cache-Control', p.startsWith('/fonts/') ? 'public, max-age=31536000, immutable' : (st === 200 && /\\.(js|css)$/.test(p) && u.search ? 'public, max-age=31536000, immutable' : 'no-cache'));
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Méthode non autorisée', { status: 405, headers: h });
  return new Response(req.method === 'HEAD' ? null : bin(p), { status: st, headers: h });
}
export default { fetch(req, env, ctx) { return app.fetch(req, { ...env, ASSETS: { fetch: r => serve(r) } }, ctx); } };
`);
process.stdout.write(`dist/entry.js : ${Object.keys(files).length} fichiers embarqués\n`);
