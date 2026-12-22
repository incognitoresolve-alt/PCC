// Embarque public/ dans le Worker (dist/entry.js) : site + API servis par un seul script, en-têtes de sécurité inclus.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const cf = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(cf, 'public'), dist = join(cf, 'dist');
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const files = {};
const walk = d => readdirSync(d).forEach(f => { const p = join(d, f); if (statSync(p).isDirectory()) return walk(p); const r = '/' + relative(pub, p); if (r === '/_headers') return; files[r] = [T[extname(p)] || 'application/octet-stream', readFileSync(p).toString('base64'), createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16)]; });
walk(pub);
const sec = {};
for (const l of readFileSync(join(pub, '_headers'), 'utf8').split('\n')) { const m = l.match(/^\s+([\w-]+):\s*(.+)$/); if (m && !/^Cache-Control$/i.test(m[1])) sec[m[1]] = m[2].trim(); }
mkdirSync(dist, { recursive: true });
writeFileSync(join(dist, 'entry.js'), `import app from '../src/worker.js';
const F = ${JSON.stringify(files)};
const SEC = ${JSON.stringify(sec)};
const B = {}; const bin = k => B[k] ||= Uint8Array.from(atob(F[k][1]), c => c.charCodeAt(0));
function serve(req) {
  const u = new URL(req.url); let p; try { p = decodeURIComponent(u.pathname); } catch { p = '/404'; }
  if (p.endsWith('/')) p += 'index.html';
  if (!F[p] && F[p + '.html']) p += '.html';
  let st = 200; if (!F[p] || p === '/404.html') { st = 404; p = '/404.html'; }
  const h = new Headers(SEC); h.set('Content-Type', F[p][0]);
  h.set('Cache-Control', p.startsWith('/fonts/') ? 'public, max-age=31536000, immutable' : (st === 200 && /\\.(js|css)$/.test(p) && u.search ? 'public, max-age=31536000, immutable' : 'no-cache'));
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Méthode non autorisée', { status: 405, headers: h });
  const tag = 'W/"' + F[p][2] + '"'; h.set('ETag', tag);
  if (st === 200 && (req.headers.get('if-none-match') || '').split(/\\s*,\\s*/).some(t => t.replace(/^W\\//, '') === tag.slice(2))) return new Response(null, { status: 304, headers: h });
  return new Response(req.method === 'HEAD' ? null : bin(p), { status: st, headers: h });
}
export default { fetch(req, env, ctx) { return app.fetch(req, { ...env, ASSETS: { fetch: r => serve(r) } }, ctx); } };
`);
process.stdout.write(`dist/entry.js : ${Object.keys(files).length} fichiers embarqués\n`);
