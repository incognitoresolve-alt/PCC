// Tests de l'API sur le Worker compilé, avec une base SQLite en mémoire à la place de D1.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

const sql = new DatabaseSync(':memory:');
const mig = new URL('../migrations/', import.meta.url);
readdirSync(mig).sort().forEach(f => sql.exec(readFileSync(new URL(f, mig), 'utf8')));
const stmt = (q, a = []) => ({
  bind: (...b) => stmt(q, b),
  run: async () => ({ meta: { changes: Number(sql.prepare(q).run(...a).changes) } }),
  all: async () => ({ results: sql.prepare(q).all(...a) }),
  first: async () => sql.prepare(q).get(...a) ?? null,
});
const env = {
  ADMIN_SETUP_CODE: 'code-test',
  DB: {
    prepare: q => stmt(q),
    batch: async l => { sql.exec('BEGIN'); try { for (const s of l) await s.run(); sql.exec('COMMIT'); } catch (e) { sql.exec('ROLLBACK'); throw e; } },
  },
};
const app = (await import('../dist/entry.js')).default;
const O = 'https://pcc.test';
const get = (path, h = {}) => app.fetch(new Request(O + path, { headers: h }), env, {});
async function call(path, body, cookie, ip = '1.1.1.1') {
  const r = await app.fetch(new Request(O + '/api/' + path, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, ...(cookie ? { cookie } : {}) },
  }), env, {});
  return { s: r.status, j: await r.json(), c: r.headers.get('set-cookie')?.split(';')[0] };
}
const doc = p => { const r = sql.prepare('SELECT data FROM docs WHERE path = ?').get(p); return r?.data ? JSON.parse(r.data) : null; };
function totp(secret) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', bits = [...secret].map(c => A.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))), m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac('sha1', key).update(m).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const signup = async (n, code) => (await call('signup', { name: n, email: n + '@test.fr', password: 'motdepasse-' + n, consent: true, code })).c;
const uid = n => sql.prepare('SELECT id FROM users WHERE name = ?').get(n)?.id;
const set = (c, path, data, op = 'set') => call('doc', { op, path, data }, c);
const rem = (x = {}, ip) => call('remarque/submit', { eventId: 'ev1', groupe: 'Jeunesse', nom: 'Test', texte: 'Une remarque', ...x }, null, ip);
let adm, m1, m2, id1;

before(async () => {
  adm = await signup('chef', 'code-test'); m1 = await signup('un'); m2 = await signup('deux');
  assert.equal((await set(adm, 'evenements/ev1', { titre: 'x' })).s, 403, 'responsable sans 2FA : pas de droits');
  const { j } = await call('totp/setup', {}, adm);
  assert.equal((await call('totp/enable', { otp: totp(j.secret) }, adm)).s, 200);
  for (const n of ['un', 'deux']) assert.equal((await call('members/update', { id: uid(n), disabled: false }, adm)).s, 200);
  id1 = (await call('me', null, m1)).j.user.id;
  for (const [id, ouvert] of [['ev1', true], ['ev2', true], ['ev3', false]]) assert.equal((await set(adm, 'evenements/' + id, { titre: id, date: '2026-12-24', ouvert })).s, 200);
});

test('inscription : aucun accès avant validation, puis approbation ou refus', async () => {
  const c = await signup('trois');
  assert.deepEqual((await call('me', null, c)).j.user, { name: 'trois', pending: true });
  for (const [p, b] of [['sync?since=0'], ['doc?path=evenements/ev1'], ['doc', { op: 'set', path: 'dispos/' + uid('trois'), data: {} }], ['profiles', { ids: [] }], ['members'], ['totp/setup', {}], ['members/update', { id: uid('trois'), disabled: false }]]) assert.equal((await call(p, b, c)).s, 403, p);
  assert.equal((await call('login', { email: 'trois@test.fr', password: 'motdepasse-trois' })).s, 200);
  assert.equal((await call('sync?since=0', null, adm)).j.pending, 1);
  assert.equal((await call('sync?since=0', null, m1)).j.pending, undefined);
  assert.equal((await call('members/update', { id: uid('trois'), disabled: false }, m1)).s, 403);
  assert.equal((await call('members/update', { id: uid('trois'), disabled: false }, adm)).s, 200);
  assert.equal((await call('sync?since=0', null, c)).s, 200);
  assert.equal((await call('members/reject', { id: uid('trois') }, adm)).s, 404, 'un compte actif ne peut pas être refusé');
  const d = await signup('quatre');
  assert.equal((await call('members/reject', { id: uid('quatre') }, adm)).s, 200);
  assert.equal(uid('quatre'), undefined); assert.equal((await call('me', null, d)).s, 401);
  const e = await signup('cinq'); assert.equal((await call('account/cancel', {}, e)).s, 200); assert.equal(uid('cinq'), undefined);
});
test('formulaire public : liste, validation, enregistrement, honeypot', async () => {
  assert.deepEqual((await call('remarque/info', {})).j.events.map(e => e.id).sort(), ['ev1', 'ev2']);
  for (const bad of [{ eventId: 'ev3' }, { eventId: 'nope' }, { groupe: ' ' }, { nom: '' }, { texte: 'abc' }, { texte: 'x'.repeat(1501) }]) assert.equal((await rem(bad)).s, 400, JSON.stringify(bad).slice(0, 40));
  const n = () => sql.prepare("SELECT COUNT(*) n FROM docs WHERE path LIKE 'remarques/anon%' AND data IS NOT NULL").get().n;
  assert.equal((await rem({ website: 'spam' })).s, 200); assert.equal(n(), 0);
  const rid = 'a'.repeat(32);
  await rem({ rid }); await rem({ rid }); assert.equal(n(), 1, 'nouvel essai : pas de doublon');
  await rem(); assert.equal(n(), 2);
});
test('formulaire public : une assemblée derrière le même Wi-Fi n’est pas bloquée, un robot oui', async () => {
  for (let i = 0; i < 60; i++) assert.equal((await rem({}, '9.9.9.9')).s, 200);
  assert.equal((await rem({}, '9.9.9.9')).s, 429);
});
test('droits : un membre ne lit ni n’écrit hors de son périmètre', async () => {
  const paths = (await call('sync?since=0', null, m1)).j.docs.map(d => d.path);
  assert.ok(paths.includes('evenements/ev1')); assert.ok(!paths.some(p => /^(remarques|notes|suivi)\//.test(p)));
  assert.equal((await call('sync?since=0')).s, 401);
  for (const p of ['evenements/ev1', 'notes/n1', 'dispos/' + 'u'.padEnd(21, '0'), 'config/checklist']) assert.equal((await set(m1, p, { a: 1 })).s, 403, p);
  assert.equal((await call('event/delete', { id: 'ev1' }, m1)).s, 403);
  assert.equal((await call('members', null, m1)).s, 403);
});
test('documents personnels : types vérifiés', async () => {
  assert.equal((await set(m1, 'dispos/' + id1, { nom: 5 })).s, 400);
  assert.equal((await set(m1, 'remarques/' + id1, { items: [1] })).s, 400);
  assert.equal((await set(m1, 'dispos/' + id1, { nom: 'Un', com: '', items: {} })).s, 200);
  assert.equal((await set(m1, 'dispos/' + id1, { items: { '2026-12-27': null } }, 'update')).s, 200);
});
test('checklist : auteur imposé, fusion, sceau inviolable par un membre', async () => {
  const p = 'checks/ev1', tick = k => ({ items: { [k]: { ok: true, by: 'usurpé', at: 1 } } });
  assert.equal((await set(m1, p, { ...tick('a'), valide: null, historique: [] })).s, 200);
  assert.equal((await set(m2, p, { ...tick('b'), valide: null, historique: [] })).s, 200);
  assert.deepEqual(Object.keys(doc(p).items), ['a', 'b']); assert.equal(doc(p).items.a.by, id1);
  assert.equal((await set(m1, p, { valide: { nom: 'Un', by: 'x', snapshot: [] } }, 'update')).s, 200);
  assert.equal(doc(p).valide.by, id1);
  assert.equal((await set(m2, p, tick('c'), 'update')).s, 403);
  assert.equal((await set(m2, p, { valide: null }, 'update')).s, 403);
  assert.equal((await set(m2, p, null, 'delete')).s, 403);
  assert.equal((await set(adm, p, { valide: null, historique: [{ nom: 'Un' }] }, 'update')).s, 200);
  assert.equal(doc(p).valide, null);
});
test('suppression d’événement : cascade, autres données intactes, synchro cohérente', async () => {
  await set(m1, 'remarques/' + id1, { items: [{ id: 'r1', eventId: 'ev1', texte: 'à effacer' }, { id: 'r2', eventId: 'ev2', texte: 'à garder' }], maj: 1 });
  await set(adm, `suivi/${id1}~r1`, { statut: 'cours' }); await set(adm, `suivi/${id1}~r2`, { statut: 'cours' });
  await set(adm, 'notes/n1', { eventId: 'ev1' }); await set(adm, 'notes/n2', { eventId: 'ev2' }); await set(adm, 'ordres/ev1', { items: [] });
  await rem({ eventId: 'ev2' }, '8.8.8.8');
  const since = (await call('sync?since=0', null, adm)).j.seq;
  const r = await call('event/delete', { id: 'ev1' }, adm); assert.equal(r.s, 200, JSON.stringify(r.j));
  for (const p of ['evenements/ev1', 'notes/n1', 'ordres/ev1', 'checks/ev1', `suivi/${id1}~r1`]) assert.equal(doc(p), null, p);
  assert.deepEqual(doc('remarques/' + id1), { items: [{ id: 'r2', eventId: 'ev2', texte: 'à garder' }], maj: 1 });
  assert.ok(doc('notes/n2') && doc(`suivi/${id1}~r2`) && doc('evenements/ev2'));
  const left = sql.prepare("SELECT data FROM docs WHERE path LIKE 'remarques/anon%' AND data IS NOT NULL").all();
  assert.equal(left.length, 1); assert.equal(JSON.parse(left[0].data).items[0].eventId, 'ev2');
  const d = (await call('sync?since=' + since, null, adm)).j.docs;
  assert.ok(d.some(x => x.path === 'evenements/ev1' && x.data === null));
});
test('double authentification : non remplaçable avec une session volée, essais limités', async () => {
  assert.equal((await call('totp/setup', {}, adm)).s, 400);
  let last; for (let i = 0; i < 12; i++) last = await call('account/delete', { password: 'faux' }, m2);
  assert.equal(last.s, 429);
});
test('site : HTTPS forcé, URL malformée, ETag, en-têtes de sécurité', async () => {
  const h = await app.fetch(new Request('http://pcc.test/dispo?x=1'), env, {});
  assert.equal(h.status, 301); assert.equal(h.headers.get('location'), 'https://pcc.test/dispo?x=1');
  assert.equal((await get('/%E0%A4%A')).status, 404);
  const a = await get('/remarque.html'); assert.equal(a.status, 200); assert.ok(a.headers.get('content-security-policy'));
  assert.equal((await get('/remarque.html', { 'if-none-match': a.headers.get('etag') })).status, 304);
  assert.equal((await get('/remarque.html', { 'if-none-match': '"autre"' })).status, 200);
});
