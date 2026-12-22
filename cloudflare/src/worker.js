/**
 * PCC — API Cloudflare Worker + D1.
 * Fournit la base partagée (docs + synchro), les comptes et les droits
 * utilisés par l'application (coordination/index.html) via public/shim.js.
 * Fail-closed : toute requête non authentifiée ou non autorisée est refusée.
 */

// Règles d'accès (miroir des règles de l'artefact). Niveaux : view < interact < admin.
const RULES = [
  { path: '', read: 'view', write: 'admin' },
  { path: 'notes', read: 'admin', write: 'admin' },
  { path: 'suivi', read: 'admin', write: 'admin' },
  { path: 'remarques', read: 'admin', write: 'admin' },
  { path: 'remarques/{self}', read: 'interact', write: 'interact' },
  { path: 'checks', read: 'interact', write: 'interact' },
  { path: 'dispos', read: 'interact', write: 'admin' },
  { path: 'dispos/{self}', read: 'interact', write: 'interact' },
  { path: 'candidatures', read: 'admin', write: 'admin' }, // ancien module recrutement : données existantes protégées et effacées avec le compte
  { path: 'candidatures/{self}', read: 'interact', write: 'interact' },
  { path: 'confirm', read: 'interact', write: 'admin' },
  { path: 'confirm/{self}', read: 'interact', write: 'interact' },
  { path: 'lus', read: 'admin', write: 'admin' },
  { path: 'lus/{self}', read: 'interact', write: 'interact' },
  { path: 'debriefs', read: 'admin', write: 'admin' },
  { path: 'rapports', read: 'admin', write: 'admin' }, // brouillons ; les versions publiées sont dans rapportspub (lecture membres)
  { path: 'todofait', read: 'admin', write: 'admin' },
  { path: 'todofait/{self}', read: 'interact', write: 'interact' },
].map(r => ({ ...r, seg: r.path ? r.path.split('/') : [] }));
const LV = { view: 1, interact: 2, admin: 3 };
const SELF_COLLECTIONS = ['remarques', 'dispos', 'candidatures', 'confirm', 'lus', 'todofait'];

const SESSION_DAYS = 30;
const MAX_DOC = 900_000;
const MAX_BODY = 1_000_000;
const PAGE = 500;
const PBKDF2_ITER = 100_000;
const COOKIE = '__Host-pcc';
const enc = new TextEncoder();

/* ---------------- utilitaires ---------------- */
class HttpError extends Error {
  constructor(status, code, msg) { super(msg || code); this.status = status; this.code = code; }
}
const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...extra,
  },
});
const b64 = u8 => btoa(String.fromCharCode(...u8));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = u8 => [...u8].map(b => b.toString(16).padStart(2, '0')).join('');
const rand = n => crypto.getRandomValues(new Uint8Array(n));
const sha256 = async s => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s))));
function safeEq(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i];
  return r === 0;
}
const safeEqStr = (a, b) => safeEq(enc.encode(String(a)), enc.encode(String(b)));
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.length <= max;

/* ---------------- mots de passe ---------------- */
async function pbkdf2(pw, salt, iter = PBKDF2_ITER) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, k, 256));
}
async function hashPw(pw) {
  const salt = rand(16);
  return `pbkdf2$${PBKDF2_ITER}$${b64(salt)}$${b64(await pbkdf2(pw, salt))}`;
}
const DUMMY = 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
async function checkPw(pw, stored) {
  const [, it, s, h] = (stored || DUMMY).split('$');
  const got = await pbkdf2(pw, unb64(s), +it);
  return safeEq(got, unb64(h)) && !!stored;
}

/* ---------------- TOTP (RFC 6238) ---------------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32enc(bytes) {
  let bits = 0, val = 0, out = '';
  for (const b of bytes) {
    val = ((val << 8) | b) & 0xffff; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function b32dec(s) {
  let bits = 0, val = 0; const out = [];
  for (const c of s.toUpperCase()) {
    const i = B32.indexOf(c); if (i < 0) continue;
    val = ((val << 5) | i) & 0xffff; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}
async function hotp(secret, counter) {
  const key = await crypto.subtle.importKey('raw', b32dec(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new ArrayBuffer(8); const dv = new DataView(msg);
  dv.setUint32(0, Math.floor(counter / 2 ** 32)); dv.setUint32(4, counter >>> 0);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const o = h[19] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}
/** Renvoie le pas utilisé si le code est valide (fenêtre ±1, anti-rejeu), sinon 0. */
async function checkTotp(secret, code, last) {
  if (!/^\d{6}$/.test(String(code || ''))) return 0;
  const cur = Math.floor(Date.now() / 30000);
  for (const st of [cur - 1, cur, cur + 1]) {
    if (st > last && safeEqStr(await hotp(secret, st), code)) return st;
  }
  return 0;
}

/* ---------------- limitation de débit ---------------- */
async function limit(env, key, max, winMs) {
  const now = Date.now(), w = Math.floor(now / winMs);
  const k = (await sha256(key)).slice(0, 32) + ':' + w;
  const r = await env.DB.prepare(
    'INSERT INTO rl(k,n,exp) VALUES(?1,1,?2) ON CONFLICT(k) DO UPDATE SET n=n+1 RETURNING n'
  ).bind(k, (w + 1) * winMs).first();
  if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM rl WHERE exp < ?1').bind(now).run();
  if (r.n > max) throw new HttpError(429, 'rate_limited', 'Trop de tentatives. Patientez quelques minutes.');
}
const ipOf = req => req.headers.get('cf-connecting-ip') || 'local';

/* ---------------- sessions ---------------- */
// users.disabled : 0 = actif, 1 = bloqué, 2 = inscription en attente de validation par un responsable
const ACTIVE = 0, BLOCKED = 1, PENDING = 2;
function readCookie(req) {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([A-Za-z0-9_-]{20,})'));
  return m ? m[1] : null;
}
const cookieHeader = (tok, maxAge) =>
  `${COOKIE}=${tok}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
async function newSession(env, uid) {
  const tok = b64(rand(32)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await env.DB.prepare('INSERT INTO sessions(h,uid,exp) VALUES(?1,?2,?3)')
    .bind(await sha256(tok), uid, Date.now() + SESSION_DAYS * 864e5).run();
  if (Math.random() < 0.05) await env.DB.prepare('DELETE FROM sessions WHERE exp < ?1').bind(Date.now()).run();
  return cookieHeader(tok, SESSION_DAYS * 86400);
}
async function currentUser(req, env) {
  const tok = readCookie(req); if (!tok) return null;
  const u = await env.DB.prepare(
    'SELECT u.* FROM sessions s JOIN users u ON u.id = s.uid WHERE s.h = ?1 AND s.exp > ?2 AND u.disabled IN (0, 2)'
  ).bind(await sha256(tok), Date.now()).first();
  if (!u) return null;
  u.pending = u.disabled !== ACTIVE;
  u.level = u.role === 'admin' && u.totp ? 'admin' : 'interact'; // responsable effectif seulement avec 2FA
  return u;
}
const publicUser = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, admin: u.level === 'admin', totp: !!u.totp });

/* ---------------- droits ---------------- */
const SEG = /^[A-Za-z0-9_~-]{1,128}$/;
const validPath = p => typeof p === 'string' && p.split('/').length === 2 && p.split('/').every(s => SEG.test(s));
function ruleFor(path, uid) {
  const seg = path.split('/');
  let best = RULES[0];
  for (const r of RULES) {
    if (!r.seg.length || r.seg.length > seg.length || r.seg.length < best.seg.length) continue;
    const ok = r.seg.every((s, i) => (s === '{self}' ? !!uid && seg[i] === uid : s === seg[i]));
    if (ok) best = r;
  }
  return best;
}
const can = (u, path, op) => LV[u.level] >= LV[ruleFor(path, u.id)[op]];

/* ---------------- documents ---------------- */
const UPSERT = 'INSERT INTO docs(path,data,seq) VALUES(?1,?2,(SELECT COALESCE(MAX(seq),0)+1 FROM docs)) ' +
  'ON CONFLICT(path) DO UPDATE SET data=excluded.data, seq=excluded.seq';
function merge(a, b) {
  for (const k of Object.keys(b)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (isObj(b[k]) && isObj(a[k])) merge(a[k], b[k]); else a[k] = b[k];
  }
  return a;
}
function serialize(data) {
  if (!isObj(data)) throw new HttpError(400, 'invalid_argument', 'Document invalide.');
  const s = JSON.stringify(data);
  if (s.length > MAX_DOC) throw new HttpError(413, 'quota_exceeded', 'Document trop volumineux.');
  return s;
}
/** Formes attendues des documents personnels : un type inattendu casserait l'affichage de tous. */
const SHAPES = { dispos: { nom: 'string', com: 'string', items: 'object' }, remarques: { items: 'array' }, confirm: { items: 'object' }, lus: { ids: 'object' }, todofait: { items: 'object' } };
function checkShape(path, d) {
  for (const [k, t] of Object.entries(SHAPES[path.split('/')[0]] || {})) {
    if (d[k] === undefined) continue;
    if (t === 'string' ? typeof d[k] !== 'string' : t === 'array' ? !(Array.isArray(d[k]) && d[k].every(isObj)) : !isObj(d[k])) throw new HttpError(400, 'invalid_argument', 'Document invalide.');
  }
}
/** Checklists, membres : cocher et valider seulement. Auteur et heure fixés par le serveur, checklist validée figée. */
function memberCheckPatch(u, cur, data) {
  if (cur?.valide) throw new HttpError(403, 'permission_denied', 'Checklist validée : seul un responsable peut la rouvrir.');
  const out = {}, now = Date.now();
  if (isObj(data.items)) out.items = Object.fromEntries(Object.entries(data.items).filter(([k, v]) => SEG.test(k) && isObj(v)).map(([k, v]) => [k, { ok: v.ok === true, by: u.id, at: now }]));
  if (isObj(data.valide)) out.valide = { nom: String(data.valide.nom || '').slice(0, 60), snapshot: Array.isArray(data.valide.snapshot) ? data.valide.snapshot : [], by: u.id, at: now };
  return out;
}
async function writeDoc(env, u, { op, path, data }) {
  if (!validPath(path)) throw new HttpError(400, 'invalid_argument', 'Chemin invalide.');
  if (!can(u, path, 'write')) throw new HttpError(403, 'permission_denied', 'Accès refusé.');
  const memberCheck = path.startsWith('checks/') && u.level !== 'admin';
  if (memberCheck) {
    if (op === 'delete') throw new HttpError(403, 'permission_denied', 'Accès refusé.');
    if (op === 'set') {
      const cur = await env.DB.prepare('SELECT data FROM docs WHERE path = ?1').bind(path).first();
      if (cur?.data) op = 'update'; // deux personnes ouvrent la checklist en même temps : fusion, pas d'écrasement
      else if (isObj(data)) data = { items: {}, valide: null, historique: [], ...memberCheckPatch(u, null, data) };
    }
  }
  if (op !== 'delete' && isObj(data)) checkShape(path, data);
  if (op === 'delete') { await env.DB.prepare(UPSERT).bind(path, null).run(); return { ok: true }; }
  if (op === 'set') { await env.DB.prepare(UPSERT).bind(path, serialize(data)).run(); return { data }; }
  if (op === 'update') {
    if (!isObj(data)) throw new HttpError(400, 'invalid_argument', 'Document invalide.');
    for (let i = 0; i < 6; i++) { // concurrence optimiste
      const row = await env.DB.prepare('SELECT data, seq FROM docs WHERE path = ?1').bind(path).first();
      if (!row || row.data === null) throw new HttpError(404, 'not_found', 'Document absent.');
      const cur = JSON.parse(row.data), merged = merge(cur, memberCheck ? memberCheckPatch(u, cur, data) : data);
      const r = await env.DB.prepare(
        'UPDATE docs SET data = ?1, seq = (SELECT MAX(seq)+1 FROM docs) WHERE path = ?2 AND seq = ?3'
      ).bind(serialize(merged), path, row.seq).run();
      if (r.meta.changes === 1) return { data: merged };
    }
    throw new HttpError(409, 'aborted', 'Conflit d’écriture. Réessayez.');
  }
  throw new HttpError(400, 'invalid_argument', 'Opération inconnue.');
}
async function sync(env, u, since) {
  const { results } = await env.DB.prepare('SELECT path, data, seq FROM docs WHERE seq > ?1 ORDER BY seq LIMIT ?2')
    .bind(since, PAGE).all();
  const docs = [];
  for (const r of results) {
    if (since === 0 && r.data === null) continue;
    if (!can(u, r.path, 'read')) continue;
    docs.push({ path: r.path, data: r.data === null ? null : JSON.parse(r.data) });
  }
  const seq = results.length ? results[results.length - 1].seq : since;
  return { seq, more: results.length === PAGE, level: u.level, docs };
}

/* ---------------- suppression d'un événement et de ses données ---------------- */
/** Efface en une transaction l'événement et ce qui n'existe que par lui (RGPD : aucune remarque nominative orpheline).
 *  Débriefings, rapports et minuteurs sont conservés. Chaque ligne reçoit un seq unique pour la synchro. */
const touch = (set, sel) => `UPDATE docs SET data = ${set}, seq = m.s FROM (SELECT path AS p, (SELECT MAX(seq) FROM docs) + ROW_NUMBER() OVER (ORDER BY seq) AS s FROM docs WHERE data IS NOT NULL AND ${sel}) AS m WHERE docs.path = m.p`;
const HAS_REM = "path >= 'remarques/' AND path < 'remarques0' AND EXISTS (SELECT 1 FROM json_each(data, '$.items') j WHERE json_extract(j.value, '$.eventId') = ?1)";
const REST = "(SELECT json_group_array(json(j.value)) FROM json_each(docs.data, '$.items') j WHERE json_extract(j.value, '$.eventId') IS NOT ?1)";
async function deleteEvent(env, id) {
  const q = sql => env.DB.prepare(sql).bind(id);
  await env.DB.batch([
    q(touch('NULL', "path IN (SELECT 'suivi/' || substr(d.path, 11) || '~' || json_extract(j.value, '$.id') FROM docs d, json_each(d.data, '$.items') j WHERE d.path >= 'remarques/' AND d.path < 'remarques0' AND d.data IS NOT NULL AND json_extract(j.value, '$.eventId') = ?1)")),
    q(touch(`CASE WHEN docs.path LIKE 'remarques/anon%' THEN NULL ELSE json_set(docs.data, '$.items', json(${REST})) END`, HAS_REM)),
    q(touch('NULL', "path >= 'notes/' AND path < 'notes0' AND json_extract(data, '$.eventId') = ?1")),
    q(touch('NULL', "path IN ('evenements/' || ?1, 'ordres/' || ?1, 'planning/' || ?1, 'checks/' || ?1, 'todos/' || ?1, 'live/' || ?1)")),
  ]);
}

/* ---------------- validation des comptes ---------------- */
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
function checkSignup(b) {
  if (!str(b.name, 2, 60)) throw new HttpError(400, 'invalid_argument', 'Nom : 2 à 60 caractères.');
  if (typeof b.email !== 'string' || !EMAIL.test(b.email.trim()) || b.email.length > 254) throw new HttpError(400, 'invalid_argument', 'Adresse e-mail invalide.');
  checkNewPw(b.password);
  if (b.consent !== true) throw new HttpError(400, 'invalid_argument', 'Acceptez les conditions d’utilisation.');
}
function checkNewPw(pw) {
  if (typeof pw !== 'string' || pw.length < 10 || pw.length > 200) throw new HttpError(400, 'invalid_argument', 'Mot de passe : 10 caractères minimum.');
}
/** Efface un compte seulement s'il est encore en attente. */
async function removePending(env, id) {
  const r = await env.DB.prepare('DELETE FROM users WHERE id = ?1 AND disabled = 2').bind(id).run();
  if (r.meta.changes !== 1) return false;
  await env.DB.prepare('DELETE FROM sessions WHERE uid = ?1').bind(id).run();
  return true;
}
const newId = () => 'u' + hex(rand(10));


/* ---------------- liens personnels de disponibilités ---------------- */
const INV_DAYS = 30;
const DISPO_V = ['oui', 'peut', 'non'];
const isoDay = d => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
/** Tous les dimanches à venir, du jour même à la fin du mois courant + (mois - 1). */
function sundays(mois) {
  const now = new Date(), d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + mois, 0));
  d.setUTCDate(d.getUTCDate() + (7 - d.getUTCDay()) % 7);
  const out = [];
  for (; d <= end; d.setUTCDate(d.getUTCDate() + 7)) out.push(isoDay(d));
  return out;
}
const newToken = () => b64(rand(24)).replace(/\+/g, '-').replace(/\//g, '_');
const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const invId = v => { const id = String(v || ''); if (!/^inv[0-9a-f]{16}$/.test(id)) throw new HttpError(400, 'invalid_argument', 'Lien invalide.'); return id; };
const INV_USED = 'Ce lien a déjà été utilisé : vos disponibilités sont bien enregistrées. Pour les modifier, demandez un nouveau lien au responsable.';
async function inviteByToken(env, t) {
  if (!TOKEN.test(String(t || ''))) throw new HttpError(404, 'invite_invalid', 'Lien invalide ou expiré. Demandez un nouveau lien au responsable.');
  const r = await env.DB.prepare('SELECT * FROM invites WHERE h = ?1').bind(await sha256(t)).first();
  if (!r || r.kind !== 'dispo' || r.revoked || r.exp < Date.now()) throw new HttpError(404, 'invite_invalid', 'Lien invalide ou expiré. Demandez un nouveau lien au responsable.');
  if (r.used) throw new HttpError(410, 'invite_used', INV_USED);
  return r;
}
const invPublic = r => ({ id: r.id, nom: r.nom, created: r.created, exp: r.exp, used: r.used || null, revoked: !!r.revoked, dates: JSON.parse(r.dates) });

/* ---------------- formulaire de remarques public ---------------- */
async function openEvents(env) {
  const { results } = await env.DB.prepare("SELECT path, data FROM docs WHERE path >= 'evenements/' AND path < 'evenements0' AND data IS NOT NULL").all();
  return results.map(r => { try { const d = JSON.parse(r.data); return { id: r.path.slice(11), titre: String(d.titre || ''), date: String(d.date || ''), ouvert: d.ouvert !== false }; } catch { return null; } })
    .filter(e => e && e.ouvert && SEG.test(e.id)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50).map(({ id, titre, date }) => ({ id, titre, date }));
}

/* ---------------- routes ---------------- */
async function route(req, env, url) {
  const p = url.pathname.slice(5); // après /api/
  const method = req.method;

  // CSRF : même origine + JSON obligatoire pour toute écriture
  let body = {};
  if (method !== 'GET') {
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin) throw new HttpError(403, 'forbidden', 'Origine refusée.');
    if (!(req.headers.get('content-type') || '').startsWith('application/json')) throw new HttpError(415, 'invalid_argument', 'JSON requis.');
    const txt = await req.text();
    if (txt.length > MAX_BODY) throw new HttpError(413, 'quota_exceeded', 'Requête trop volumineuse.');
    try { body = txt ? JSON.parse(txt) : {}; } catch { throw new HttpError(400, 'invalid_argument', 'JSON invalide.'); }
    if (!isObj(body)) throw new HttpError(400, 'invalid_argument', 'JSON invalide.');
  }

  /* --- public --- */
  if (p === 'signup' && method === 'POST') {
    await limit(env, 'signup:' + ipOf(req), 40, 3600_000); // Wi-Fi partagé : toute l'équipe a la même IP
    if (body.website) return json({ ok: true }); // honeypot
    checkSignup(body);
    const email = body.email.trim().toLowerCase();
    let role = 'member';
    if (body.code) {
      await limit(env, 'code:' + ipOf(req), 5, 3600_000);
      if (!env.ADMIN_SETUP_CODE || !safeEqStr(body.code, env.ADMIN_SETUP_CODE)) throw new HttpError(400, 'invalid_argument', 'Code responsable incorrect.');
      role = 'admin';
    }
    const id = newId();
    try {
      await env.DB.prepare('INSERT INTO users(id,email,name,pw,role,created,disabled) VALUES(?1,?2,?3,?4,?5,?6,?7)')
        .bind(id, email, body.name.trim(), await hashPw(body.password), role, Date.now(), role === 'admin' ? ACTIVE : PENDING).run();
    } catch {
      // anti-énumération : message générique
      throw new HttpError(400, 'signup_failed', 'Inscription impossible avec ces informations. Si vous avez déjà un compte, connectez-vous.');
    }
    return json({ ok: true }, 200, { 'set-cookie': await newSession(env, id) });
  }
  if (p === 'login' && method === 'POST') {
    await limit(env, 'login:' + ipOf(req), 40, 600_000);
    const email = String(body.email || '').trim().toLowerCase().slice(0, 254);
    await limit(env, 'login-acct:' + email, 20, 3600_000);
    const u = await env.DB.prepare('SELECT * FROM users WHERE email = ?1').bind(email).first();
    const ok = await checkPw(String(body.password || '').slice(0, 200), u?.pw);
    if (!u || !ok || u.disabled === BLOCKED) throw new HttpError(401, 'bad_credentials', 'Identifiants incorrects.');
    if (u.totp) {
      if (!body.otp) throw new HttpError(401, 'otp_required', 'Code de double authentification requis.');
      const st = await checkTotp(u.totp, body.otp, u.totp_last);
      if (!st) throw new HttpError(401, 'bad_otp', 'Code de double authentification incorrect.');
      const c = await env.DB.prepare('UPDATE users SET totp_last = ?1 WHERE id = ?2 AND totp_last < ?1').bind(st, u.id).run();
      if (c.meta.changes !== 1) throw new HttpError(401, 'bad_otp', 'Code déjà utilisé. Attendez le suivant.'); // anti-rejeu atomique
    }
    return json({ ok: true }, 200, { 'set-cookie': await newSession(env, u.id) });
  }
  if (p === 'logout' && method === 'POST') {
    const tok = readCookie(req);
    if (tok) await env.DB.prepare('DELETE FROM sessions WHERE h = ?1').bind(await sha256(tok)).run();
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader('x'.repeat(20), 0) });
  }

  /* --- rapport publié avec lien public (lecture seule, sans compte) --- */
  if (p === 'report/public' && method === 'POST') {
    await limit(env, 'rp:' + ipOf(req), 60, 600_000);
    const id = String(body.id || ''), t = String(body.t || '');
    const ko = () => new HttpError(404, 'report_invalid', 'Rapport introuvable ou lien désactivé.');
    if (!SEG.test(id) || !/^[0-9a-f]{36}$/.test(t)) throw ko();
    const r = await env.DB.prepare('SELECT data FROM docs WHERE path = ?1').bind('rapportspub/' + id).first();
    const d = r?.data ? JSON.parse(r.data) : null;
    if (!d || typeof d.tok !== 'string' || !safeEqStr(t, d.tok)) throw ko();
    return json({ titre: d.titre, blocs: Array.isArray(d.blocs) ? d.blocs : [], publieAt: d.publieAt });
  }

  /* --- lien personnel de disponibilités (sans compte, usage unique) --- */
  if (p === 'invite/info' && method === 'POST') {
    await limit(env, 'inv:' + ipOf(req), 60, 600_000);
    const r = await inviteByToken(env, body.t);
    const today = isoDay(new Date());
    return json({ nom: r.nom, dates: JSON.parse(r.dates).filter(d => d >= today), exp: r.exp });
  }
  if (p === 'invite/submit' && method === 'POST') {
    await limit(env, 'inv:' + ipOf(req), 60, 600_000);
    if (body.website) return json({ ok: true }); // honeypot
    const r = await inviteByToken(env, body.t);
    const allowed = new Set(JSON.parse(r.dates)), items = {};
    if (!isObj(body.items)) throw new HttpError(400, 'invalid_argument', 'Réponses invalides.');
    for (const [k, v] of Object.entries(body.items)) {
      if (!allowed.has(k) || !DISPO_V.includes(v)) throw new HttpError(400, 'invalid_argument', 'Réponses invalides.');
      items[k] = v;
    }
    if (!Object.keys(items).length) throw new HttpError(400, 'invalid_argument', 'Indiquez au moins un dimanche.');
    const com = typeof body.com === 'string' ? body.com.trim().slice(0, 200) : '';
    const now = Date.now();
    const claim = await env.DB.prepare('UPDATE invites SET used = ?1 WHERE id = ?2 AND used IS NULL AND revoked = 0 AND exp > ?1').bind(now, r.id).run();
    if (claim.meta.changes !== 1) throw new HttpError(410, 'invite_used', 'Ce lien a déjà été utilisé.');
    try {
      const prev = await env.DB.prepare('SELECT data FROM docs WHERE path = ?1').bind('dispos/' + r.id).first();
      const old = prev?.data ? JSON.parse(prev.data) : {};
      const doc = { nom: r.nom, items: { ...(old.items || {}), ...items }, com, maj: now, via: 'lien' };
      await env.DB.prepare(UPSERT).bind('dispos/' + r.id, serialize(doc)).run();
    } catch (e) {
      await env.DB.prepare('UPDATE invites SET used = NULL WHERE id = ?1').bind(r.id).run(); // fail-closed : lien rendu réutilisable si l'écriture échoue
      throw e;
    }
    return json({ ok: true });
  }

  /* --- formulaire de remarques public (sans compte) --- */
  if (p === 'remarque/info' && method === 'POST') {
    await limit(env, 'rem:' + ipOf(req), 600, 600_000);
    return json({ events: await openEvents(env) });
  }
  if (p === 'remarque/submit' && method === 'POST') {
    if (body.website) return json({ ok: true }); // honeypot
    await limit(env, 'remw:' + ipOf(req), 60, 600_000); // Wi-Fi partagé : toute l'assemblée a la même IP
    await limit(env, 'remd:' + ipOf(req), 400, 86_400_000);
    await limit(env, 'remall', 3000, 86_400_000); // plafond global : protège le quota de la base
    const eventId = typeof body.eventId === 'string' ? body.eventId : '';
    if (!(await openEvents(env)).some(e => e.id === eventId)) throw new HttpError(400, 'invalid_argument', 'Choisissez un événement ouvert.');
    const groupe = typeof body.groupe === 'string' ? body.groupe.trim().slice(0, 80) : '';
    if (!groupe) throw new HttpError(400, 'invalid_argument', 'Indiquez votre département.');
    const texte = typeof body.texte === 'string' ? body.texte.trim() : '';
    if (texte.length < 5 || texte.length > 1500) throw new HttpError(400, 'invalid_argument', 'La remarque doit contenir entre 5 et 1500 caractères.');
    const nom = typeof body.nom === 'string' ? body.nom.trim().slice(0, 60) : '';
    if (!nom) throw new HttpError(400, 'invalid_argument', 'Indiquez votre nom.');
    const now = Date.now(), id = 'r' + now.toString(36) + hex(rand(3));
    // Identifiant d'envoi : un nouvel essai après coupure réseau ne crée pas de doublon
    const rid = /^[A-Za-z0-9-]{16,64}$/.test(String(body.rid || '')) ? body.rid : hex(rand(16));
    const owner = 'anon' + (await sha256('rem:' + rid)).slice(0, 16);
    const doc = { items: [{ id, eventId, groupe, categorie: 'Autre', priorite: 'Normale', nom, texte, at: now, via: 'public' }], maj: now };
    await env.DB.prepare('INSERT INTO docs(path,data,seq) VALUES(?1,?2,(SELECT COALESCE(MAX(seq),0)+1 FROM docs)) ON CONFLICT(path) DO NOTHING').bind('remarques/' + owner, serialize(doc)).run();
    return json({ ok: true });
  }

  /* --- authentifié (fail-closed) --- */
  const u = await currentUser(req, env);
  if (!u) throw new HttpError(401, 'unauthenticated', 'Connexion requise.');
  if (method !== 'GET') await limit(env, 'w:' + u.id, 300, 60_000);

  if (u.pending) { // fail-closed : aucune donnée avant validation
    if (p === 'me' && method === 'GET') return json({ user: { name: u.name, pending: true } });
    if (p === 'account/cancel' && method === 'POST') {
      await removePending(env, u.id);
      return json({ ok: true }, 200, { 'set-cookie': cookieHeader('x'.repeat(20), 0) });
    }
    throw new HttpError(403, 'pending', 'Votre inscription attend la validation d’un responsable.');
  }

  if (p === 'me' && method === 'GET') return json({ user: publicUser(u) });

  if (p === 'sync' && method === 'GET') {
    const since = Math.max(0, parseInt(url.searchParams.get('since') || '0', 10) || 0);
    const out = await sync(env, u, since);
    if (u.level === 'admin') out.pending = (await env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE disabled = 2').first()).n;
    return json(out);
  }
  if (p === 'doc' && method === 'GET') {
    const path = url.searchParams.get('path');
    if (!validPath(path)) throw new HttpError(400, 'invalid_argument', 'Chemin invalide.');
    if (!can(u, path, 'read')) throw new HttpError(403, 'permission_denied', 'Accès refusé.');
    const r = await env.DB.prepare('SELECT data FROM docs WHERE path = ?1').bind(path).first();
    return json({ data: r && r.data !== null ? JSON.parse(r.data) : null });
  }
  if (p === 'doc' && method === 'POST') return json(await writeDoc(env, u, body));

  if (p === 'event/delete' && method === 'POST') {
    if (u.level !== 'admin') throw new HttpError(403, 'permission_denied', 'Réservé aux responsables (2FA active).');
    if (typeof body.id !== 'string' || !SEG.test(body.id)) throw new HttpError(400, 'invalid_argument', 'Événement invalide.');
    await deleteEvent(env, body.id);
    return json({ ok: true });
  }

  if (p === 'profiles' && method === 'POST') {
    const ids = Array.isArray(body.ids) ? body.ids.filter(i => typeof i === 'string' && /^u[0-9a-f]{20}$/.test(i)).slice(0, 100) : [];
    const out = {};
    if (ids.length) {
      const { results } = await env.DB.prepare(`SELECT id, name FROM users WHERE id IN (${ids.map((_, i) => '?' + (i + 1)).join(',')})`).bind(...ids).all();
      results.forEach(r => { out[r.id] = { name: r.name }; });
    }
    return json(out);
  }

  /* --- compte --- */
  if (method === 'POST' && ['password', 'totp/enable', 'totp/disable', 'account/delete'].includes(p)) await limit(env, 'sens:' + u.id, 10, 600_000); // anti-force brute avec session volée
  if (p === 'password' && method === 'POST') {
    if (!(await checkPw(String(body.current || ''), u.pw))) throw new HttpError(400, 'bad_credentials', 'Mot de passe actuel incorrect.');
    checkNewPw(body.next);
    await env.DB.prepare('UPDATE users SET pw = ?1 WHERE id = ?2').bind(await hashPw(body.next), u.id).run();
    await env.DB.prepare('DELETE FROM sessions WHERE uid = ?1').bind(u.id).run();
    return json({ ok: true }, 200, { 'set-cookie': await newSession(env, u.id) });
  }
  if (p === 'totp/setup' && method === 'POST') {
    if (u.totp) throw new HttpError(400, 'invalid_argument', 'Double authentification déjà active : désactivez-la d’abord.');
    const secret = b32enc(rand(20));
    await env.DB.prepare('UPDATE users SET totp_pending = ?1 WHERE id = ?2').bind(secret, u.id).run();
    const label = encodeURIComponent('PCC:' + u.email);
    return json({ secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=PCC&algorithm=SHA1&digits=6&period=30` });
  }
  if (p === 'totp/enable' && method === 'POST') {
    if (u.totp || !u.totp_pending) throw new HttpError(400, 'invalid_argument', 'Relancez la configuration.');
    const st = await checkTotp(u.totp_pending, body.otp, 0);
    if (!st) throw new HttpError(400, 'bad_otp', 'Code incorrect. Vérifiez l’heure de votre téléphone.');
    await env.DB.prepare('UPDATE users SET totp = totp_pending, totp_pending = NULL, totp_last = ?1 WHERE id = ?2').bind(st, u.id).run();
    return json({ ok: true });
  }
  if (p === 'totp/disable' && method === 'POST') {
    if (!u.totp) return json({ ok: true });
    const st = await checkTotp(u.totp, body.otp, u.totp_last);
    if (!st || !(await checkPw(String(body.password || ''), u.pw))) throw new HttpError(400, 'bad_credentials', 'Mot de passe ou code incorrect.');
    await env.DB.prepare('UPDATE users SET totp = NULL, totp_last = 0 WHERE id = ?1').bind(u.id).run();
    return json({ ok: true });
  }
  if (p === 'account/delete' && method === 'POST') { // droit à l'effacement (RGPD)
    if (!(await checkPw(String(body.password || ''), u.pw))) throw new HttpError(400, 'bad_credentials', 'Mot de passe incorrect.');
    await env.DB.batch([
      ...SELF_COLLECTIONS.map(c => env.DB.prepare(UPSERT).bind(c + '/' + u.id, null)),
      env.DB.prepare('DELETE FROM sessions WHERE uid = ?1').bind(u.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(u.id),
    ]);
    return json({ ok: true }, 200, { 'set-cookie': cookieHeader('x'.repeat(20), 0) });
  }

  /* --- liens personnels (responsable avec 2FA) --- */
  if (p.startsWith('invites')) {
    if (u.level !== 'admin') throw new HttpError(403, 'permission_denied', 'Réservé aux responsables (2FA active).');
    if (p === 'invites' && method === 'GET') {
      const { results } = await env.DB.prepare("SELECT * FROM invites WHERE kind = 'dispo' ORDER BY created DESC LIMIT 300").all();
      return json({ invites: results.map(invPublic) });
    }
    const mois = Math.min(6, Math.max(1, parseInt(body.mois, 10) || 3));
    if (p === 'invites/create' && method === 'POST') {
      if (!str(body.nom, 2, 60)) throw new HttpError(400, 'invalid_argument', 'Nom : 2 à 60 caractères.');
      const dates = sundays(mois);
      if (!dates.length) throw new HttpError(400, 'invalid_argument', 'Aucun dimanche sur la période.');
      const id = 'inv' + hex(rand(8)), t = newToken(), now = Date.now();
      await env.DB.prepare('INSERT INTO invites(id,h,nom,dates,by,created,exp) VALUES(?1,?2,?3,?4,?5,?6,?7)')
        .bind(id, await sha256(t), body.nom.trim(), JSON.stringify(dates), u.id, now, now + INV_DAYS * 864e5).run();
      return json({ id, token: t });
    }
    if (p === 'invites/renew' && method === 'POST') { // nouveau lien pour la même personne (l'ancien devient invalide)
      const id = invId(body.id), t = newToken(), now = Date.now();
      const r = await env.DB.prepare("UPDATE invites SET h = ?1, dates = ?2, created = ?3, exp = ?4, used = NULL, revoked = 0 WHERE id = ?5 AND kind = 'dispo'")
        .bind(await sha256(t), JSON.stringify(sundays(mois)), now, now + INV_DAYS * 864e5, id).run();
      if (r.meta.changes !== 1) throw new HttpError(404, 'not_found', 'Lien introuvable.');
      return json({ id, token: t });
    }
    if (p === 'invites/revoke' && method === 'POST') {
      await env.DB.prepare('UPDATE invites SET revoked = 1 WHERE id = ?1').bind(invId(body.id)).run();
      return json({ ok: true });
    }
    if (p === 'invites/delete' && method === 'POST') { // supprime le lien et les disponibilités associées
      const id = invId(body.id);
      await env.DB.batch([
        env.DB.prepare('DELETE FROM invites WHERE id = ?1').bind(id),
        env.DB.prepare(UPSERT).bind('dispos/' + id, null),
      ]);
      return json({ ok: true });
    }
  }

  /* --- administration des comptes (responsable avec 2FA) --- */
  if (p.startsWith('members')) {
    if (u.level !== 'admin') throw new HttpError(403, 'permission_denied', 'Réservé aux responsables (2FA active).');
    if (p === 'members' && method === 'GET') {
      const { results } = await env.DB.prepare('SELECT id, name, email, role, totp IS NOT NULL AS totp, disabled, created FROM users ORDER BY disabled = 2 DESC, name').all();
      return json({ members: results.map(r => ({ ...r, totp: !!r.totp, disabled: r.disabled === BLOCKED, pending: r.disabled === PENDING })) });
    }
    const id = String(body.id || '');
    if (!/^u[0-9a-f]{20}$/.test(id) || id === u.id) throw new HttpError(400, 'invalid_argument', 'Compte invalide.');
    if (p === 'members/reject' && method === 'POST') { // refus : la demande et ses données sont effacées
      if (!(await removePending(env, id))) throw new HttpError(404, 'not_found', 'Cette demande a déjà été traitée.');
      return json({ ok: true });
    }
    if (p === 'members/update' && method === 'POST') {
      if (body.role !== undefined) {
        if (!['member', 'admin'].includes(body.role)) throw new HttpError(400, 'invalid_argument', 'Rôle invalide.');
        await env.DB.prepare('UPDATE users SET role = ?1 WHERE id = ?2').bind(body.role, id).run();
      }
      if (body.disabled !== undefined) {
        await env.DB.prepare('UPDATE users SET disabled = ?1 WHERE id = ?2').bind(body.disabled ? 1 : 0, id).run();
        if (body.disabled) await env.DB.prepare('DELETE FROM sessions WHERE uid = ?1').bind(id).run();
      }
      return json({ ok: true });
    }
    if (p === 'members/reset' && method === 'POST') {
      const temp = b64(rand(9)).replace(/[+/=]/g, 'x');
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET pw = ?1, totp = NULL, totp_pending = NULL, totp_last = 0 WHERE id = ?2').bind(await hashPw(temp), id),
        env.DB.prepare('DELETE FROM sessions WHERE uid = ?1').bind(id),
      ]);
      return json({ temp });
    }
  }
  throw new HttpError(404, 'not_found', 'Ressource inconnue.');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const insecure = url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1';
    if (!url.pathname.startsWith('/api/')) {
      if (insecure) { url.protocol = 'https:'; return Response.redirect(url.href, 301); }
      return env.ASSETS.fetch(req);
    }
    if (insecure) {
      return json({ error: 'HTTPS requis.', code: 'https_required' }, 403);
    }
    try {
      return await route(req, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, code: e.code }, e.status);
      console.error('api_error', url.pathname, e?.name, e?.message); // sans données personnelles
      return json({ error: 'Erreur serveur. Réessayez.', code: 'internal' }, 500);
    }
  },
};
