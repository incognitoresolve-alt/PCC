/* PCC — page publique « Mes disponibilités » ouverte par un lien personnel à usage unique.
 * Le jeton est dans le fragment (#…) : il n'apparaît ni dans les journaux serveur ni dans le Referer. */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DV = { oui: 'Disponible', peut: 'Peut-être', non: 'Indisponible' };
  const t = location.hash.slice(1);
  const fmtDay = d => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(d + 'T12:00:00Z'));
  const fmtMonth = m => new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(m + '-15T12:00:00Z'));

  async function api(path, body) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch('/api/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', credentials: 'omit', signal: ctl.signal });
      let j = {}; try { j = await r.json(); } catch { /* vide */ }
      if (!r.ok) { const e = new Error(j.error || 'Erreur ' + r.status); e.code = j.code; throw e; }
      return j;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Le serveur ne répond pas. Réessayez.');
      if (!e.code && !(e.message || '').startsWith('Erreur')) throw new Error('Connexion impossible. Vérifiez votre réseau.');
      throw e;
    } finally { clearTimeout(timer); }
  }
  const stop = (title, text, ok) => { app.innerHTML = `<div class="panel done"><h2>${esc(title)}</h2><p class="${ok ? '' : 'mute'}">${esc(text)}</p></div>`; };

  async function start() {
    if (!t) return stop('Lien incomplet', 'Ouvrez le lien complet reçu de votre responsable.');
    let info;
    try { info = await api('invite/info', { t }); }
    catch (e) { return stop(e.code === 'invite_used' ? 'Déjà envoyé' : 'Lien inutilisable', e.message, e.code === 'invite_used'); }
    if (!info.dates.length) return stop('Aucun dimanche à indiquer', 'La période de ce lien est terminée. Demandez un nouveau lien au responsable.');
    document.getElementById('h').textContent = 'Bonjour ' + info.nom;
    document.getElementById('sub').textContent = 'Indiquez pour chaque dimanche si vous pouvez servir. Ce lien est personnel et ne peut être envoyé qu’une seule fois.';
    const ans = {}, months = {};
    info.dates.forEach(d => (months[d.slice(0, 7)] ||= []).push(d));
    app.innerHTML = `<form id="f" class="stackf" novalidate>
      ${Object.entries(months).map(([m, ds]) => `<section class="month" aria-labelledby="m-${m}">
        <div class="month-h"><h2 id="m-${m}">${esc(fmtMonth(m))}</h2><div class="row"><span class="mute">Tout le mois :</span><button type="button" class="btn sm ghost" data-all="${m}|oui">Disponible</button><button type="button" class="btn sm ghost" data-all="${m}|non">Indisponible</button></div></div>
        <div class="slots">${ds.map(d => `<div class="slot"><div><b>${esc(fmtDay(d))}</b><small>Culte du dimanche</small></div><div class="seg" role="group" aria-label="${esc(fmtDay(d))}">${Object.entries(DV).map(([k, v]) => `<button type="button" class="v-${k}" data-d="${d}" data-v="${k}" aria-pressed="false">${v}</button>`).join('')}</div></div>`).join('')}</div></section>`).join('')}
      <label>Précision (facultatif)<input id="com" maxlength="200" placeholder="Ex. seulement le matin, pas avant 10 h…"></label>
      <label class="hp" aria-hidden="true">Site web<input id="website" tabindex="-1" autocomplete="off"></label>
      <div class="send"><div id="msg" role="status" class="mute">0 / ${info.dates.length} dimanche(s) renseigné(s)</div><button class="btn" id="go" type="submit">Envoyer mes disponibilités</button></div>
    </form>`;
    const f = document.getElementById('f'), msg = document.getElementById('msg'), go = document.getElementById('go');
    const set = (d, v) => { ans[d] = v; f.querySelectorAll(`[data-d="${d}"]`).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v))); };
    const count = () => { msg.className = 'mute'; msg.textContent = `${Object.keys(ans).length} / ${info.dates.length} dimanche(s) renseigné(s)`; };
    f.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { set(b.dataset.d, b.dataset.v); count(); });
    f.querySelectorAll('[data-all]').forEach(b => b.onclick = () => { const [m, v] = b.dataset.all.split('|'); months[m].forEach(d => set(d, v)); count(); });
    f.onsubmit = async e => {
      e.preventDefault();
      const missing = info.dates.filter(d => !ans[d]);
      if (missing.length) { msg.className = 'msg err'; msg.textContent = `Il reste ${missing.length} dimanche(s) sans réponse (dont le ${fmtDay(missing[0])}).`; f.querySelector(`[data-d="${missing[0]}"]`).focus(); return; }
      go.disabled = true; go.textContent = 'Envoi…';
      try {
        await api('invite/submit', { t, items: ans, com: document.getElementById('com').value, website: document.getElementById('website').value });
        history.replaceState(null, '', location.pathname);
        stop('Merci ' + info.nom + ' !', 'Vos disponibilités sont enregistrées et transmises au responsable. Ce lien est maintenant désactivé.', true);
      } catch (err) {
        if (err.code === 'invite_used' || err.code === 'invite_invalid') return stop('Lien inutilisable', err.message);
        msg.className = 'msg err'; msg.textContent = err.message; go.disabled = false; go.textContent = 'Envoyer mes disponibilités';
      }
    };
  }
  start();
})();
