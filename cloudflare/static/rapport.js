/* PCC — lecture publique d'un rapport publié (lien #id.jeton, jeton hors journaux serveur). */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const [id, t] = location.hash.slice(1).split('.');
  const stop = (title, text) => { app.innerHTML = `<div class="panel done"><h2>${esc(title)}</h2><p class="mute">${esc(text)}</p></div>`; };
  const html = b => b.t === 'h2' ? `<h2>${esc(b.x)}</h2>` : b.t === 'h3' ? `<h3>${esc(b.x)}</h3>` : b.t === 'p' ? `<p>${esc(b.x)}</p>`
    : b.t === 'meta' && Array.isArray(b.x) ? `<ul class="crmeta">${b.x.map(([k, v]) => `<li><b>${esc(k)} :</b> ${esc(v)}</li>`).join('')}</ul>`
    : b.t === 'ul' && Array.isArray(b.x) ? `<ul>${b.x.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`
    : b.t === 'table' && Array.isArray(b.cols) && Array.isArray(b.rows) ? `<div class="rp-tw"><table class="rp-t"><thead><tr>${b.cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${b.rows.map(r => `<tr>${b.cols.map((_, k) => `<td>${esc((r || [])[k] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '';
  (async () => {
    if (!id || !t) return stop('Lien incomplet', 'Ouvrez le lien complet du rapport.');
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch('/api/report/public', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, t }), cache: 'no-store', credentials: 'omit', signal: ctl.signal });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return stop('Rapport indisponible', j.error || 'Réessayez plus tard.');
      document.title = j.titre + ' · PCC';
      document.getElementById('h').textContent = j.titre;
      document.getElementById('sub').textContent = 'Publié le ' + new Date(j.publieAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
      app.innerHTML = `<article class="rep cr stackf">${j.blocs.filter(b => b.t !== 'h1').map(html).join('')}</article><p class="row"><button class="btn" type="button" id="pdf">Télécharger le PDF</button><button class="btn ghost" type="button" id="pr">Imprimer</button></p>`;
      document.getElementById('pr').onclick = () => window.print();
      document.getElementById('pdf').onclick = () => window.PCCPDF.download(j.blocs, { title: j.titre, filename: 'rapport-' + j.titre.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) });
    } catch (e) { stop('Rapport indisponible', e.name === 'AbortError' ? 'Le serveur ne répond pas. Réessayez.' : 'Connexion impossible. Vérifiez votre réseau.'); }
    finally { clearTimeout(timer); }
  })();
})();
