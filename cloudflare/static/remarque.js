/* PCC — formulaire public de remarques (sans compte). L'événement est dans le fragment (#id). */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const GROUPES = ['Chorale / louange', 'Jeunesse', 'Accueil & protocole', 'Intercession', 'École du dimanche', 'Femmes', 'Hommes', 'Technique & média', 'Diaconie', 'Sécurité', 'Anciens / conseil', 'Autre'];
  const CATS = ['Logistique', 'Accueil', 'Louange & musique', 'Son & technique', 'Programme & horaires', 'Sécurité', 'Communication', 'Restauration', 'Finances', 'Prière & spirituel', 'Autre'];
  const PRIOS = ['Normale', 'Importante', 'Urgente'];
  const opts = (a, sel) => a.map(x => `<option${x === sel ? ' selected' : ''}>${esc(x)}</option>`).join('');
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
    app.innerHTML = `<form class="form stackf panel" id="rf" novalidate>
      <label>Événement *<select id="r-ev" required><option value="">Choisir…</option>${events.map(e => `<option value="${esc(e.id)}"${e.id === pre ? ' selected' : ''}>${esc(e.titre)} · ${esc(fdate(e.date))}</option>`).join('')}</select></label>
      <div class="grid2">
        <label>Votre groupe *<select id="r-gr" required><option value="">Choisir…</option>${opts(GROUPES)}</select></label>
        <label>Catégorie *<select id="r-cat" required>${opts(CATS, 'Logistique')}</select></label>
      </div>
      <div class="grid2">
        <label>Priorité<select id="r-pr">${opts(PRIOS, 'Normale')}</select></label>
        <label>Prénom (facultatif)<input id="r-nom" maxlength="60" autocomplete="given-name"></label>
      </div>
      <label>Remarque *<textarea id="r-tx" maxlength="1500" required placeholder="Ce qui a bien fonctionné, ce qui manque, ce qu’il faut prévoir…"></textarea></label>
      <div class="hp" aria-hidden="true"><label>Site web<input id="r-hp" tabindex="-1" autocomplete="off"></label></div>
      <div id="r-msg" role="status" aria-live="polite"></div>
      <div class="row"><button class="btn" id="r-go" type="submit">Envoyer la remarque</button></div>
    </form>`;
    const $ = id => document.getElementById(id);
    const msg = (t, ok) => { $('r-msg').className = 'msg ' + (ok ? 'ok' : 'err'); $('r-msg').textContent = t; };
    $('rf').addEventListener('submit', async ev => {
      ev.preventDefault();
      const btn = $('r-go'); if (btn.disabled) return;
      const b = { eventId: $('r-ev').value, groupe: $('r-gr').value, categorie: $('r-cat').value, priorite: $('r-pr').value, nom: $('r-nom').value.trim().slice(0, 60), texte: $('r-tx').value.trim(), website: $('r-hp').value };
      if (!b.eventId) return msg('Choisissez un événement.');
      if (!b.groupe) return msg('Indiquez votre groupe.');
      if (b.texte.length < 5) return msg('La remarque doit contenir au moins 5 caractères.');
      btn.disabled = true; btn.textContent = 'Envoi…';
      try { await api('remarque/submit', b); $('r-tx').value = ''; msg('Merci ! Votre remarque a bien été transmise au coordinateur.', true); }
      catch (e) { msg(e.message); }
      finally { btn.disabled = false; btn.textContent = 'Envoyer la remarque'; }
    });
  }
  start();
})();
