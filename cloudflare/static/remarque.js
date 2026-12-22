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
    const want = location.hash.slice(1);
    if (want && !events.some(e => e.id === want)) return stop('Formulaire fermé', 'Ce formulaire n’accepte plus de remarques. Demandez le nouveau lien au responsable.');
    const one = events.length === 1 || events.find(e => e.id === want);
    const cur = one ? events.find(e => e.id === want) || events[0] : null;
    if (cur) document.getElementById('sub').textContent = cur.titre + ' · ' + fdate(cur.date);
    const mem = (() => { try { return JSON.parse(localStorage.getItem('pcc-rem')) || {}; } catch { return {}; } })();
    app.innerHTML = `<form class="form stackf panel" id="rf" novalidate>
      ${one ? '' : `<label>Événement *<select id="r-ev" required><option value="">Choisir…</option>${events.map(e => `<option value="${esc(e.id)}">${esc(e.titre)} · ${esc(fdate(e.date))}</option>`).join('')}</select></label>`}
      <label>Votre département *<input id="r-gr" maxlength="80" required autocomplete="off" autocapitalize="sentences" value="${esc(mem.g)}"></label>
      <label>Votre nom *<input id="r-nom" maxlength="60" required autocomplete="name" value="${esc(mem.n)}"></label>
      <label>Votre remarque *<textarea id="r-tx" maxlength="1500" required></textarea></label>
      <div class="hp" aria-hidden="true"><label>Site web<input id="r-hp" tabindex="-1" autocomplete="off"></label></div>
      <div id="r-msg" role="status" aria-live="polite"></div>
      <div class="row"><button class="btn" id="r-go" type="submit">Envoyer</button></div>
      <p class="mute" style="margin:0">Votre nom et votre remarque sont lus uniquement par les responsables. <a href="/confidentialite.html" style="color:inherit">En savoir plus</a></p>
    </form>`;
    const newRid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
    let rid = '', last = ''; // même contenu renvoyé après une coupure = même identifiant : pas de doublon
    const $ = id => document.getElementById(id);
    const msg = (t, ok) => { $('r-msg').className = 'msg ' + (ok ? 'ok' : 'err'); $('r-msg').textContent = t; };
    $('rf').addEventListener('submit', async ev => {
      ev.preventDefault();
      const btn = $('r-go'); if (btn.disabled) return;
      const b = { eventId: cur ? cur.id : $('r-ev').value, groupe: $('r-gr').value.trim().slice(0, 80), nom: $('r-nom').value.trim().slice(0, 60), texte: $('r-tx').value.trim(), website: $('r-hp').value };
      if (!b.eventId) return msg('Choisissez un événement.');
      if (!b.groupe) return msg('Indiquez votre département.');
      if (!b.nom) return msg('Indiquez votre nom.');
      if (b.texte.length < 5) return msg('La remarque doit contenir au moins 5 caractères.');
      const sig = JSON.stringify(b); if (sig !== last) { last = sig; rid = newRid(); }
      btn.disabled = true; btn.textContent = 'Envoi…';
      try { await api('remarque/submit', { ...b, rid }); last = ''; $('r-tx').value = ''; try { localStorage.setItem('pcc-rem', JSON.stringify({ g: b.groupe, n: b.nom })); } catch { /* facultatif */ } msg('Merci ! Votre remarque a bien été transmise au coordinateur.', true); }
      catch (e) { msg(e.message); }
      finally { btn.disabled = false; btn.textContent = 'Envoyer'; }
    });
  }
  addEventListener('hashchange', start);
  start();
})();
