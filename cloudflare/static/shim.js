/* PCC — pont navigateur ↔ API Cloudflare.
 * Expose window.claude.use('db'|'user'|'downloads') avec la même interface que l'artefact,
 * gère la connexion, la double authentification et l'espace « Mon compte ». */
(() => {
  'use strict';
  window.PCC_SHARE_URL = location.origin + '/';
  const MIN = 3000, MAX = 20000, TIMEOUT = 15000;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = v => (v === undefined ? undefined : structuredClone(v));
  const CODE_MAP = { permission_denied: 'invalid_argument', not_found: 'invalid_argument', quota_exceeded: 'quota_exceeded' };

  async function api(path, body) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), TIMEOUT);
    try {
      const r = await fetch('/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'content-type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
        credentials: 'same-origin', cache: 'no-store', signal: ctl.signal,
      });
      let j = {};
      try { j = await r.json(); } catch { /* réponse vide */ }
      if (!r.ok) { const e = new Error(j.error || 'Erreur ' + r.status); e.code = j.code || 'unavailable'; e.status = r.status; throw e; }
      return j;
    } catch (e) {
      if (e.name === 'AbortError') { const x = new Error('Le serveur ne répond pas. Réessayez.'); x.code = 'unavailable'; throw x; }
      if (!e.code) { const x = new Error('Connexion impossible. Vérifiez votre réseau.'); x.code = 'unavailable'; throw x; }
      throw e;
    } finally { clearTimeout(t); }
  }
  /* QR code : bibliothèque chargée à la demande, jamais au démarrage */
  let qrLib = null;
  const loadQr = () => qrLib || (qrLib = new Promise((ok, ko) => { const s = document.createElement('script'); s.src = '/qr.js'; s.onload = () => ok(window.qrcode); s.onerror = () => { qrLib = null; ko(new Error('QR code indisponible.')); }; document.head.append(s); }));
  window.PCC_QR = async text => {
    const q = (await loadQr())(0, 'M'); q.addData(text); q.make();
    const n = q.getModuleCount(), N = n + 4; let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 2} ${y + 2}h1v1h-1z`;
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N} ${N}" role="img" aria-label="QR code" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${N}v${N}H0z"/><path fill="#000" d="${d}"/></svg>`,
      download(name) {
        const k = Math.ceil(1024 / N), c = Object.assign(document.createElement('canvas'), { width: N * k, height: N * k }), g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + 2) * k, (y + 2) * k, k, k);
        const a = Object.assign(document.createElement('a'), { href: c.toDataURL('image/png'), download: name + '.png' }); document.body.append(a); a.click(); a.remove();
      },
    };
  };
  window.PCC_API = api; // utilisé par l'application pour les liens personnels (Cloudflare uniquement)
  const appErr = e => { const x = new Error(e.message); x.code = CODE_MAP[e.code] || e.code; return x; };

  /* ---------------- base de données synchronisée ---------------- */
  const store = new Map();
  const subs = new Set();
  let since = 0, level = null, synced = false, inflight = null, timer = null, delay = MIN;

  const snapDoc = p => {
    const d = store.get(p);
    return { id: p.split('/').pop(), exists: d !== undefined, data: () => clone(d), metadata: { fromCache: false } };
  };
  const snapCol = c => {
    const docs = [];
    for (const [p, d] of store) if (p.startsWith(c + '/')) docs.push({ id: p.slice(c.length + 1), exists: true, data: () => clone(d) });
    return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false } };
  };
  function emit(changed) {
    for (const s of subs) {
      const hit = changed === null || (s.kind === 'doc' ? changed.has(s.key) : [...changed].some(p => p.startsWith(s.key + '/')));
      if (!hit) continue;
      try { s.next(s.kind === 'doc' ? snapDoc(s.key) : snapCol(s.key)); } catch { /* erreur d'affichage gérée par l'app */ }
    }
  }
  async function pull() {
    let changed = new Set(), more = true;
    while (more) {
      const r = await api('sync?since=' + since);
      if (level !== null && r.level !== level) { store.clear(); since = 0; level = r.level; changed = null; continue; }
      level = r.level; if (r.pending !== undefined) showPending(r.pending);
      for (const d of r.docs) { if (d.data === null) store.delete(d.path); else store.set(d.path, d.data); if (changed) changed.add(d.path); }
      since = r.seq; more = r.more;
    }
    const first = !synced; synced = true;
    if (first || changed === null) emit(null); else if (changed.size) emit(changed);
    return first || changed === null || changed.size > 0;
  }
  function sync() { return inflight || (inflight = pull().finally(() => { inflight = null; })); }
  window.PCC_SYNC = async () => { await inflight?.catch(() => {}); await sync(); };
  function schedule(ms) { clearTimeout(timer); if (!document.hidden) timer = setTimeout(tick, ms); }
  async function tick() {
    try { delay = (await sync()) ? MIN : Math.min(MAX, Math.round(delay * 1.5)); }
    catch (e) {
      if (e.status === 401) return expired();
      if (!synced) for (const s of subs) s.error?.(appErr(e));
      delay = Math.min(MAX, delay * 2);
    }
    schedule(delay);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else { delay = MIN; tick(); } });

  function subscribe(kind, key, next, error) {
    const s = { kind, key, next, error };
    subs.add(s);
    if (synced) setTimeout(() => subs.has(s) && next(kind === 'doc' ? snapDoc(key) : snapCol(key)), 0);
    return () => subs.delete(s);
  }
  async function write(op, path, data) {
    try {
      const r = await api('doc', { op, path, data });
      if (op === 'delete') store.delete(path); else store.set(path, r.data);
      emit(new Set([path]));
      delay = MIN; schedule(600);
    } catch (e) { if (e.status === 401) expired(); throw appErr(e); }
  }
  const docRef = path => ({
    id: path.split('/').pop(), path,
    get: async () => {
      try { const r = await api('doc?path=' + encodeURIComponent(path)); return { id: path.split('/').pop(), exists: r.data !== null, data: () => clone(r.data ?? undefined), metadata: { fromCache: false } }; }
      catch (e) { throw appErr(e); }
    },
    set: data => write('set', path, data),
    update: data => write('update', path, data),
    delete: () => write('delete', path),
    onSnapshot: (next, error) => subscribe('doc', path, next, error),
  });
  const db = {
    doc: docRef,
    collection: c => ({ doc: id => docRef(c + '/' + id), onSnapshot: (next, error) => subscribe('col', c, next, error) }),
  };

  /* ---------------- identité ---------------- */
  let me = null;
  const names = {};
  const user = {
    id: async () => me.id,
    canEdit: async () => me.admin,
    profiles: async ids => {
      const list = [].concat(ids).filter(i => !names[i]);
      if (list.length) Object.assign(names, await api('profiles', { ids: list }).catch(() => ({})));
      return Object.fromEntries([].concat(ids).filter(i => names[i]).map(i => [i, names[i]]));
    },
  };
  const downloads = {
    save: async ({ filename, data }) => {
      const type = /\.csv$/i.test(filename) ? 'text/csv' : /\.html?$/i.test(filename) ? 'text/html' : 'text/plain';
      const url = URL.createObjectURL(new Blob([data], { type: type + ';charset=utf-8' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: filename.replace(/[\\/:*?"<>|]/g, '_') });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    },
  };

  function expired() { clearTimeout(timer); location.reload(); }

  /* ---------------- écrans de connexion ---------------- */
  const root = () => $('root');
  function busy(form, on) { form.querySelectorAll('button,input').forEach(el => { el.disabled = on; }); }
  function showMsg(id, text, ok) { const m = $(id); if (m) { m.className = 'msg ' + (ok ? 'ok' : 'err'); m.textContent = text; m.hidden = !text; } }

  function authScreen(mode = 'login') {
    $('h').textContent = 'Coordination des événements';
    $('sub').textContent = 'Espace réservé aux membres de la PCC.';
    const login = mode === 'login';
    root().innerHTML = `<div class="auth">
      <form class="panel stackf" id="au" novalidate>
        <h2>${login ? 'Connexion' : 'Créer mon compte'}</h2>
        ${login ? '' : '<label>Nom affiché *<input id="au-name" autocomplete="name" maxlength="60" required></label>'}
        <label>Adresse e-mail *<input id="au-email" type="email" autocomplete="email" maxlength="254" required></label>
        <label>Mot de passe *<input id="au-pw" type="password" autocomplete="${login ? 'current-password' : 'new-password'}" minlength="10" maxlength="200" required>${login ? '' : '<small class="mute">10 caractères minimum.</small>'}</label>
        <label id="au-otp-l" hidden>Code de double authentification<input id="au-otp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6"></label>
        ${login ? '' : `<details><summary>Je suis responsable de la PCC</summary><label style="margin-top:8px">Code responsable<input id="au-code" autocomplete="off" maxlength="200"></label><small class="mute">Fourni par l’administrateur du site. La double authentification sera ensuite exigée.</small></details>
        <label class="hp" aria-hidden="true">Site web<input id="au-web" tabindex="-1" autocomplete="off"></label>
        <label class="chk"><input type="checkbox" id="au-ok"> <span>J’accepte les <a href="/cgu.html" target="_blank" rel="noopener">conditions d’utilisation</a> et la <a href="/confidentialite.html" target="_blank" rel="noopener">politique de confidentialité</a>.</span></label>`}
        <div class="msg err" id="au-msg" role="alert" hidden></div>
        <button class="btn" type="submit">${login ? 'Se connecter' : 'Créer mon compte'}</button>
        ${login ? '' : '<p class="mute" style="margin:0">Votre inscription sera validée par un responsable avant l’accès aux informations.</p>'}
        <p class="mute" style="margin:0">${login ? 'Pas encore de compte ? <a href="#" id="au-sw">Créer un compte</a>' : 'Déjà inscrit ? <a href="#" id="au-sw">Se connecter</a>'}</p>
        ${login ? '<p class="mute" style="margin:0">Mot de passe oublié ? Demandez une réinitialisation au responsable de la PCC.</p>' : ''}
      </form></div>`;
    $('au-sw').onclick = e => { e.preventDefault(); authScreen(login ? 'signup' : 'login'); };
    const f = $('au');
    f.onsubmit = async e => {
      e.preventDefault();
      const email = $('au-email').value.trim(), pw = $('au-pw').value;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return showMsg('au-msg', 'Adresse e-mail invalide.');
      if (pw.length < (login ? 1 : 10)) return showMsg('au-msg', login ? 'Saisissez votre mot de passe.' : 'Mot de passe : 10 caractères minimum.');
      let body;
      if (login) body = { email, password: pw, otp: $('au-otp').value.trim() || undefined };
      else {
        const name = $('au-name').value.trim();
        if (name.length < 2) return showMsg('au-msg', 'Indiquez votre nom (2 caractères minimum).');
        if (!$('au-ok').checked) return showMsg('au-msg', 'Acceptez les conditions pour continuer.');
        body = { name, email, password: pw, code: $('au-code').value.trim() || undefined, website: $('au-web').value, consent: true };
      }
      busy(f, true); showMsg('au-msg', '');
      try { await api(login ? 'login' : 'signup', body); location.reload(); }
      catch (err) {
        busy(f, false);
        if (err.code === 'otp_required') { $('au-otp-l').hidden = false; $('au-otp').focus(); return showMsg('au-msg', 'Saisissez le code à 6 chiffres de votre application d’authentification.'); }
        showMsg('au-msg', err.message);
      }
    };
    (login ? $('au-email') : $('au-name')).focus();
  }

  /* ---------------- barre de compte + « Mon compte » ---------------- */
  function accountBar() {
    const top = document.querySelector('header .wrap');
    const bar = document.createElement('div');
    bar.className = 'acct';
    bar.innerHTML = `<span>${esc(me.name)}${me.role === 'admin' ? ' · Responsable' : ''}</span>
      <button type="button" class="btn sm onband" id="ac-open">Mon compte</button>
      <button type="button" class="btn sm onband" id="ac-out">Déconnexion</button>`;
    top.append(bar);
    if (me.role === 'admin' && !me.totp) {
      const w = document.createElement('p');
      w.className = 'acct-warn';
      w.textContent = 'Activez la double authentification (Mon compte) pour débloquer vos droits de responsable.';
      top.append(w);
    }
    $('ac-out').onclick = async () => { $('ac-out').disabled = true; await api('logout', {}).catch(() => {}); location.replace('/'); };
    $('ac-open').onclick = openAccount;
  }

  let nPending = 0;
  function showPending(n) { // demandes d'inscription à valider (responsables)
    const b = $('ac-open'); if (!b || n === nPending) return;
    nPending = n;
    b.innerHTML = 'Mon compte' + (n ? ` <span class="badge" title="${n} inscription(s) à valider">${n}</span>` : '');
    let w = $('ac-pend');
    if (!w) { w = document.createElement('p'); w.id = 'ac-pend'; w.className = 'acct-warn'; document.querySelector('header .wrap').append(w); }
    w.hidden = !n;
    w.innerHTML = `${n} ${n > 1 ? 'inscriptions attendent' : 'inscription attend'} votre validation. <button type="button" class="btn sm onband">Voir</button>`;
    w.querySelector('button').onclick = openAccount;
    if ($('ac-dlg')?.open && $('ac-mem')) loadMembers();
  }
  function pendingScreen() {
    $('h').textContent = 'Inscription en attente';
    $('sub').textContent = 'Espace réservé aux membres de la PCC.';
    root().innerHTML = `<div class="auth"><div class="panel stackf"><h2>Merci ${esc(me.name)}, votre demande est envoyée</h2>
      <p style="margin:0">Un responsable de la PCC doit valider votre inscription. Cette page s’ouvrira toute seule dès que ce sera fait.</p>
      <p class="mute" style="margin:0">Vous pouvez la fermer et revenir vous connecter plus tard. Pour aller plus vite, prévenez votre responsable.</p>
      <div class="msg err" id="pe-msg" role="alert" hidden></div>
      <div class="row"><button class="btn" type="button" id="pe-chk">Vérifier maintenant</button><button class="btn ghost" type="button" id="pe-out">Déconnexion</button><button class="btn ghost" type="button" id="pe-del">Annuler ma demande</button></div></div></div>`;
    const check = async manual => {
      if (document.hidden && !manual) return;
      try { if (!(await api('me')).user.pending) location.reload(); else if (manual) showMsg('pe-msg', 'Votre demande n’est pas encore validée.'); }
      catch (e) { if (e.status === 401) location.reload(); else if (manual) showMsg('pe-msg', e.message); }
    };
    setInterval(check, 20000);
    $('pe-chk').onclick = async () => { $('pe-chk').disabled = true; await check(true); $('pe-chk').disabled = false; };
    $('pe-out').onclick = async () => { await api('logout', {}).catch(() => {}); location.replace('/'); };
    $('pe-del').onclick = async () => {
      if (!confirm('Annuler votre demande et effacer vos informations ?')) return;
      try { await api('account/cancel', {}); location.replace('/'); } catch (e) { showMsg('pe-msg', e.message); }
    };
  }

  function openAccount() {
    let dlg = $('ac-dlg');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'ac-dlg'; dlg.className = 'acct-dlg'; dlg.setAttribute('aria-labelledby', 'ac-t');
      document.body.append(dlg);
    }
    dlg.innerHTML = `<div class="stackf">
      <div class="row" style="justify-content:space-between"><h2 id="ac-t">Mon compte</h2><button class="btn sm ghost" id="ac-x" type="button" aria-label="Fermer">Fermer</button></div>
      <p class="mute" style="margin:0">${esc(me.name)} · ${esc(me.email)}</p>
      <section class="panel stackf"><h3>Double authentification</h3><div id="ac-2fa"></div></section>
      <section class="panel stackf"><h3>Changer de mot de passe</h3>
        <label>Mot de passe actuel<input type="password" id="ac-cur" autocomplete="current-password"></label>
        <label>Nouveau mot de passe<input type="password" id="ac-new" autocomplete="new-password" minlength="10"></label>
        <div class="msg" id="ac-pw-msg" hidden></div>
        <button class="btn" type="button" id="ac-pw">Mettre à jour</button></section>
      ${standalone() ? '' : `<section class="panel stackf"><h3>Application sur le téléphone</h3>${HOWTO}${bip ? '<button class="btn" type="button" id="ac-pwa">Installer maintenant</button>' : ''}</section>`}
      ${me.admin ? '<section class="panel stackf"><h3>Comptes des membres</h3><div id="ac-mem" class="stackf"><div class="skel"></div></div></section>' : ''}
      <section class="panel stackf"><h3>Supprimer mon compte</h3>
        <p class="mute" style="margin:0">Supprime votre compte et vos données personnelles (disponibilités, remarques). Action définitive.</p>
        <label>Mot de passe<input type="password" id="ac-delpw" autocomplete="current-password"></label>
        <div class="msg" id="ac-del-msg" hidden></div>
        <button class="btn del" type="button" id="ac-del">Supprimer définitivement</button></section>
    </div>`;
    $('ac-x').onclick = () => dlg.close();
    render2fa();
    $('ac-pw').onclick = async () => {
      const b = $('ac-pw'), next = $('ac-new').value;
      if (next.length < 10) return showMsg('ac-pw-msg', 'Nouveau mot de passe : 10 caractères minimum.');
      b.disabled = true;
      try { await api('password', { current: $('ac-cur').value, next }); showMsg('ac-pw-msg', 'Mot de passe mis à jour. Vos autres appareils sont déconnectés.', true); $('ac-cur').value = $('ac-new').value = ''; }
      catch (e) { showMsg('ac-pw-msg', e.message); }
      b.disabled = false;
    };
    $('ac-del').onclick = async () => {
      const b = $('ac-del');
      if (!confirm('Supprimer définitivement votre compte ?')) return;
      b.disabled = true;
      try { await api('account/delete', { password: $('ac-delpw').value }); location.replace('/'); }
      catch (e) { showMsg('ac-del-msg', e.message); b.disabled = false; }
    };
    if ($('ac-pwa')) $('ac-pwa').onclick = () => { dlg.close(); install(); };
    if (me.admin) loadMembers();
    dlg.showModal();
  }

  function render2fa() {
    const box = $('ac-2fa');
    if (me.totp) {
      box.innerHTML = `<p style="margin:0"><span class="tag ok">Active</span> Un code est demandé à chaque connexion.</p>
        <details><summary>Désactiver</summary><div class="stackf" style="margin-top:8px">
        <label>Mot de passe<input type="password" id="ac-2pw" autocomplete="current-password"></label>
        <label>Code actuel<input id="ac-2otp" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
        <div class="msg" id="ac-2msg" hidden></div>
        <button class="btn del" type="button" id="ac-2off">Désactiver la double authentification</button></div></details>`;
      $('ac-2off').onclick = async () => {
        $('ac-2off').disabled = true;
        try { await api('totp/disable', { password: $('ac-2pw').value, otp: $('ac-2otp').value.trim() }); location.reload(); }
        catch (e) { showMsg('ac-2msg', e.message); $('ac-2off').disabled = false; }
      };
      return;
    }
    box.innerHTML = `<p style="margin:0" class="mute">Protégez votre compte avec une application d’authentification (Google Authenticator, Microsoft Authenticator, Aegis…).${me.role === 'admin' ? ' <b>Obligatoire pour les responsables.</b>' : ''}</p>
      <button class="btn" type="button" id="ac-2go">Activer</button><div id="ac-2step"></div>`;
    $('ac-2go').onclick = async () => {
      $('ac-2go').disabled = true;
      try {
        const r = await api('totp/setup', {});
        $('ac-2step').innerHTML = `<div class="stackf">
          <p style="margin:0">1. Scannez ce QR code avec votre application d’authentification. Sur ce téléphone, <a href="${esc(r.uri)}">ouvrez plutôt ce lien</a>.</p>
          <div class="qr" id="ac-qr"></div>
          <p class="mute" style="margin:0">Ou ajoutez cette clé manuellement :</p>
          <code class="secret">${esc(r.secret.replace(/(.{4})/g, '$1 ').trim())}</code>
          <label>2. Saisissez le code à 6 chiffres affiché<input id="ac-2code" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
          <div class="msg" id="ac-2msg" hidden></div>
          <button class="btn" type="button" id="ac-2ok">Confirmer</button></div>`;
        window.PCC_QR(r.uri).then(q => { $('ac-qr').innerHTML = q.svg; }).catch(() => { $('ac-qr').hidden = true; });
        $('ac-2ok').onclick = async () => {
          $('ac-2ok').disabled = true;
          try { await api('totp/enable', { otp: $('ac-2code').value.trim() }); location.reload(); }
          catch (e) { showMsg('ac-2msg', e.message); $('ac-2ok').disabled = false; }
        };
      } catch (e) { $('ac-2step').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; $('ac-2go').disabled = false; }
    };
  }

  async function loadMembers() {
    const box = $('ac-mem');
    try {
      const { members } = await api('members');
      box.innerHTML = members.map(m => `<div class="item"><div class="row" style="justify-content:space-between">
        <div><b>${esc(m.name)}</b> <span class="mute">${esc(m.email)}</span><br><span class="tag">${m.role === 'admin' ? 'Responsable' : 'Membre'}</span> ${m.totp ? '<span class="tag ok">2FA</span>' : ''} ${m.disabled ? '<span class="tag hot">Bloqué</span>' : ''}${m.pending ? '<span class="tag warn">À valider</span>' : ''}</div>
        ${m.id === me.id ? '<span class="mute">Vous</span>' : m.pending ? `<div class="row"><button class="btn sm" type="button" data-mok="${m.id}">Approuver</button><button class="btn sm ghost" type="button" data-mno="${m.id}">Refuser</button></div>` : `<div class="row">
          <button class="btn sm ghost" type="button" data-mrole="${m.id}" data-v="${m.role === 'admin' ? 'member' : 'admin'}">${m.role === 'admin' ? 'Retirer responsable' : 'Nommer responsable'}</button>
          <button class="btn sm ghost" type="button" data-mdis="${m.id}" data-v="${m.disabled ? 0 : 1}">${m.disabled ? 'Débloquer' : 'Bloquer'}</button>
          <button class="btn sm ghost" type="button" data-mreset="${m.id}">Réinitialiser le mot de passe</button></div>`}
        </div><div class="msg" id="mm-${m.id}" hidden></div></div>`).join('') || '<p class="mute">Aucun compte.</p>';
      const decide = (b, path, body) => async () => { b.disabled = true; try { await api(path, body); } catch (e) { alert(e.message); } await loadMembers(); window.PCC_SYNC().catch(() => {}); };
      box.querySelectorAll('[data-mok]').forEach(b => b.onclick = decide(b, 'members/update', { id: b.dataset.mok, disabled: false }));
      box.querySelectorAll('[data-mno]').forEach(b => b.onclick = () => { if (confirm('Refuser cette inscription ? La demande sera effacée.')) decide(b, 'members/reject', { id: b.dataset.mno })(); });
      box.querySelectorAll('[data-mrole]').forEach(b => b.onclick = async () => { b.disabled = true; await api('members/update', { id: b.dataset.mrole, role: b.dataset.v }).catch(e => alert(e.message)); loadMembers(); });
      box.querySelectorAll('[data-mdis]').forEach(b => b.onclick = async () => { b.disabled = true; await api('members/update', { id: b.dataset.mdis, disabled: b.dataset.v === '1' }).catch(e => alert(e.message)); loadMembers(); });
      box.querySelectorAll('[data-mreset]').forEach(b => b.onclick = async () => {
        if (!confirm('Réinitialiser le mot de passe (et la 2FA) de ce membre ?')) return;
        b.disabled = true;
        try { const r = await api('members/reset', { id: b.dataset.mreset }); showMsg('mm-' + b.dataset.mreset, 'Mot de passe temporaire à transmettre en privé : ' + r.temp, true); }
        catch (e) { showMsg('mm-' + b.dataset.mreset, e.message); }
        b.disabled = false;
      });
    } catch (e) { box.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
  }

  /* ---------------- application installable (écran d'accueil) ---------------- */
  let bip = null;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const HOWTO = isIOS
    ? '<ol><li>Ouvrez ce site dans <b>Safari</b>.</li><li>Touchez le bouton <b>Partager</b> (carré avec une flèche vers le haut).</li><li>Choisissez <b>« Sur l’écran d’accueil »</b>, puis <b>Ajouter</b>.</li></ol>'
    : '<ol><li>Ouvrez le menu du navigateur (<b>⋮</b> en haut à droite dans Chrome).</li><li>Choisissez <b>« Installer l’application »</b> ou <b>« Ajouter à l’écran d’accueil »</b>.</li><li>Confirmez : l’icône PCC apparaît sur votre écran d’accueil.</li></ol>';
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); bip = e; installUI(); });
  addEventListener('appinstalled', () => { bip = null; $('pwa-b')?.remove(); });
  if ('serviceWorker' in navigator) addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => { /* facultatif */ }); });
  async function install() {
    if (bip) { bip.prompt(); const r = await bip.userChoice.catch(() => null); bip = null; if (r?.outcome === 'accepted') $('pwa-b')?.remove(); return; }
    let d = $('pwa-dlg');
    if (!d) { d = document.createElement('dialog'); d.id = 'pwa-dlg'; d.className = 'acct-dlg'; d.setAttribute('aria-labelledby', 'pwa-t'); document.body.append(d); }
    d.innerHTML = `<div class="stackf"><h2 id="pwa-t">Installer PCC sur votre téléphone</h2>${HOWTO}<p class="mute" style="margin:0">L’application s’ouvre ensuite en plein écran, comme une application classique.</p><button class="btn" type="button" id="pwa-x">J’ai compris</button></div>`;
    $('pwa-x').onclick = () => d.close();
    d.showModal();
  }
  function installUI() {
    if (standalone() || $('pwa-b')) return;
    if (!bip && !isIOS) return;
    const top = document.querySelector('header .wrap'); if (!top) return;
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'pwa-b'; b.className = 'btn sm onband pwa-b';
    b.textContent = 'Installer l’application sur l’écran d’accueil';
    b.onclick = install; top.append(b);
  }

  /* ---------------- démarrage ---------------- */
  const ready = (async () => {
    installUI();
    for (;;) {
      try {
        const r = await api('me');
        me = r.user;
        if (me.pending) { pendingScreen(); return new Promise(() => {}); }
        accountBar();
        tick();
        return;
      } catch (e) {
        if (e.status === 401) { authScreen(location.hash === '#inscription' ? 'signup' : 'login'); return new Promise(() => {}); }
        root().innerHTML = `<div class="empty"><h2>Service momentanément indisponible</h2><p>${esc(e.message)}</p><p><button class="btn" type="button" id="rt">Réessayer</button></p></div>`;
        await new Promise(res => { $('rt').onclick = res; });
      }
    }
  })();

  window.claude = {
    use: async name => {
      await ready;
      return name === 'db' ? db : name === 'user' ? user : name === 'downloads' ? downloads : null;
    },
  };
})();
