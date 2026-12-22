# PCC — Coordination des cultes et événements

Plateforme gratuite de coordination de la PCC : checklists, ordre du culte, équipes, disponibilités, remarques, chants, annonces, minuteur des interventions, to-do de rappel, débriefing PH30 et rapports.

Elle est hébergée sur **Cloudflare** (Worker + base D1, offre gratuite) : https://pcc.incognitoresolve.workers.dev

## Structure

```
coordination/index.html     Application (interface + logique, un seul fichier)
cloudflare/src/worker.js    API : comptes, double authentification, droits, synchro des données
cloudflare/static/          Pont client (shim.js), styles, polices, pages légales, 404, en-têtes de sécurité
cloudflare/scripts/         build.mjs (génère public/) · embed.mjs (embarque public/ dans le Worker)
cloudflare/tests/           Tests de l'API (droits, formulaire public, suppression, synchro)
cloudflare/migrations/      Schéma de la base D1
wrangler.toml               Configuration Cloudflare unique
.github/workflows/          Tests et déploiement de secours, à la main
```

## Commandes

```bash
npm ci                 # installe wrangler (version figée)
npm run build          # génère cloudflare/dist/entry.js
npm test               # compile puis teste l'API
npm run dev            # http://localhost:8787 (base locale)
npm run deploy         # migrations D1 + compilation + mise en ligne
```

Pour le développement local, `.dev.vars` (non versionné) doit contenir `ADMIN_SETUP_CODE=code-local`.

## Déploiement

**Cloudflare Workers Builds** met le site en ligne à chaque push sur `ccr-c47013d1-5eti0l`. Aucun secret GitHub n'est nécessaire. Les migrations D1 ne sont pas appliquées dans ce mode : en cas de nouvelle migration, lancer `npm run migrate`.

**GitHub Actions** ne se lance pas à chaque push, pour ne consommer aucun crédit. Lancer `npm test` avant de publier. Les tests et un déploiement de secours se lancent à la main (*Actions → Run workflow*). Il demande deux secrets (*Settings → Secrets and variables → Actions*) :

| Nom | Valeur |
|---|---|
| `CLOUDFLARE_API_TOKEN` | token Cloudflare (*Workers Scripts : Edit*, *D1 : Edit*) |
| `CLOUDFLARE_ACCOUNT_ID` | `0e363cf16647955af947c8e2af6c6df7` |

Le secret `ADMIN_SETUP_CODE`, qui sert à créer les comptes responsables, est stocké chez Cloudflare. Pour le changer :
`npx wrangler secret put ADMIN_SETUP_CODE`

## Démarrage

1. Ouvrir le site, choisir « Créer un compte » puis « Je suis responsable », et saisir `ADMIN_SETUP_CODE`.
2. Dans *Mon compte*, activer la double authentification. Elle est obligatoire pour obtenir les droits de responsable.
3. Partager le lien du site aux membres. Chacun crée son compte, puis un responsable l'approuve dans *Mon compte → Comptes des membres*. Aucune donnée n'est visible avant.
4. Pour les remarques, partager le lien ou le QR code du formulaire (*Événement → Partager*). Il s'ouvre sans compte.
5. En cas de mot de passe oublié : *Mon compte → Comptes des membres → Réinitialiser*.

## Limites de l'offre gratuite

- **Workers :** 100 000 requêtes par jour.
- **D1 :** 5 Go et 100 000 écritures par jour.
- **Synchronisation :** adaptative. Elle passe toutes les 3 s après une activité, ralentit jusqu'à 20 s au repos et se met en pause quand l'onglet est masqué.
