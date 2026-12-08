// Génère public/ à partir de l'application (coordination/index.html) + fichiers statiques.
// Scripts externalisés pour une CSP stricte (script-src 'self'), polices auto-hébergées.
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cf = join(here, '..');
const out = join(cf, 'public');
const src = readFileSync(join(cf, '..', 'coordination', 'index.html'), 'utf8');

const scripts = [...src.matchAll(/<script>([\s\S]*?)<\/script>/g)];
if (scripts.length !== 1) throw new Error('Un seul <script> inline attendu, trouvé : ' + scripts.length);
const appJs = scripts[0][1].trim() + '\n';
const style = src.match(/<style>[\s\S]*?<\/style>/)?.[0];
if (!style) throw new Error('<style> introuvable');
const bodyStart = src.indexOf('</style>') + '</style>'.length;
const body = src.slice(bodyStart).replace(scripts[0][0], '').trim();
const title = src.match(/<title>([^<]*)<\/title>/)?.[1] || 'Coordination PCC';
if (/<script[\s>]/.test(body)) throw new Error('Script résiduel dans le corps');

const v = s => createHash('sha256').update(s).digest('hex').slice(0, 10);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(cf, 'static'), out, { recursive: true });
writeFileSync(join(out, 'app.js'), appJs);
writeFileSync(join(out, 'app.css'), style.replace(/^<style>|<\/style>$/g, '').trim() + '\n'); // réutilisé par dispo.html
const shim = readFileSync(join(out, 'shim.js'), 'utf8');
const cfcss = readFileSync(join(out, 'cf.css'), 'utf8');
const pdfjs = readFileSync(join(out, 'pdf.js'), 'utf8');

const desc = 'Outil gratuit de coordination des cultes de la PCC : checklists, ordre du culte, équipes, disponibilités, chants, annonces et rapports.';
const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${desc}">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#141414">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<meta property="og:type" content="website">
<link rel="preload" href="/fonts/Sora-latin-1.woff2" as="font" type="font/woff2" crossorigin>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icons/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="PCC">
<meta name="apple-mobile-web-app-status-bar-style" content="black">
<link rel="stylesheet" href="/fonts.css">
${style}
<link rel="stylesheet" href="/cf.css?v=${v(cfcss)}">
</head>
<body>
${body}
<footer class="site-foot"><a href="/confidentialite.html">Confidentialité</a> · <a href="/cgu.html">Conditions d’utilisation</a></footer>
<script src="/shim.js?v=${v(shim)}"></script>
<script src="/pdf.js?v=${v(pdfjs)}"></script>
<script src="/app.js?v=${v(appJs)}"></script>
</body>
</html>
`;
writeFileSync(join(out, 'index.html'), html);
// version du cache du service worker = empreinte du build
writeFileSync(join(out, 'sw.js'), readFileSync(join(out, 'sw.js'), 'utf8').replace('__V__', v(html + appJs + shim + pdfjs)));
process.stdout.write(`public/ généré (${(html.length / 1024).toFixed(1)} Ko html, ${(appJs.length / 1024).toFixed(1)} Ko app.js)\n`);
