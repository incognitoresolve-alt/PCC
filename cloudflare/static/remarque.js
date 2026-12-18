/* PCC — formulaire public de remarques (sans compte). L'événement est dans le fragment (#id). */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fdate = d => { try { return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(d + 'T12:00:00Z')); } catch { return d; } };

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
    let events;
    try { events = (await api('remarque/info', {})).events; } catch (e) { return stop('Formulaire indisponible', e.message); }
    if (!events.length) return stop('Aucun événement ouvert', 'Le formulaire sera disponible dès que le coordinateur ouvrira un événement.');
    const want = location.hash.slice(1), pre = events.find(e => e.id === want) ? want : (events.length === 1 ? events[0].id : '');
    const one = events.length === 1 || events.find(e => e.id === want);
    app.innerHTML = `<form class="form stackf panel" id="rf" novalidate>
      ${one ? '' : `<label>Événement *<select id="r-ev" required><option value="">Choisir…</option>${events.map(e => `<option value="${esc(e.id)}">${esc(e.titre)} · ${esc(fdate(e.date))}</option>`).join('')}</select></label>`}
      <label>Votre département *<input id="r-gr" maxlength="80" required autocomplete="off"></label>
      <label>Votre nom *<input id="r-nom" maxlength="60" required autocomplete="name"></label>
      <label>Votre remarque *<textarea id="r-tx" maxlength="1500" required></textarea></label>
      <div class="hp" aria-hidden="true"><label>Site web<input id="r-hp" tabindex="-1" autocomplete="off"></label></div>
      <div id="r-msg" role="status" aria-live="polite"></div>
      <div class="row"><button class="btn" id="r-go" type="submit">Envoyer</button></div>
    </form>`;
    const $ = id => document.getElementById(id);
    const msg = (t, ok) => { $('r-msg').className = 'msg ' + (ok ? 'ok' : 'err'); $('r-msg').textContent = t; };
    $('rf').addEventListener('submit', async ev => {
      ev.preventDefault();
      const btn = $('r-go'); if (btn.disabled) return;
      const b = { eventId: one ? (events.find(e => e.id === want) || events[0]).id : $('r-ev').value, groupe: $('r-gr').value.trim().slice(0, 80), nom: $('r-nom').value.trim().slice(0, 60), texte: $('r-tx').value.trim(), website: $('r-hp').value };
      if (!b.eventId) return msg('Choisissez un événement.');
      if (!b.groupe) return msg('Indiquez votre département.');
      if (!b.nom) return msg('Indiquez votre nom.');
      if (b.texte.length < 5) return msg('La remarque doit contenir au moins 5 caractères.');
      btn.disabled = true; btn.textContent = 'Envoi…';
      try { await api('remarque/submit', b); $('r-tx').value = ''; msg('Merci ! Votre remarque a bien été transmise au coordinateur.', true); }
      catch (e) { msg(e.message); }
      finally { btn.disabled = false; btn.textContent = 'Envoyer'; }
    });
  }
  start();
})();
