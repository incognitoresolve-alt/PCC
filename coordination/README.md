# PCC sur Cloudflare (Workers + D1, gratuit)

L'application (`../coordination/index.html`) est servie par un Worker avec sa propre base D1,
des comptes membres (mot de passe + double authentification TOTP) et des droits côté serveur.

## Premier déploiement (une fois)

```bash
cd cloudflare
npm ci
npx wrangler login
npx wrangler secret put ADMIN_SETUP_CODE   # code secret pour créer les comptes responsables
npm run deploy                              # build + migrations D1 + déploiement du Worker « pcc »
```

Base D1 déjà créée : `pcc-db` (Europe de l'Ouest).

## Déploiements suivants

- Manuel : `npm run deploy`
- Automatique : GitHub → Actions → « Déploiement Cloudflare » → Run workflow.
  Secrets du dépôt requis : `CLOUDFLARE_API_TOKEN` (droits minimaux : *Workers Scripts : Edit*, *D1 : Edit*)
  et `CLOUDFLARE_ACCOUNT_ID`.

## Démarrage

1. Ouvrir le site → « Créer un compte » → « Je suis responsable » → saisir `ADMIN_SETUP_CODE`.
2. Mon compte → activer la double authentification (obligatoire pour les droits responsable).
3. Partager le lien du site aux membres : chacun crée son compte (droits membre).
4. Mot de passe oublié : Mon compte → Comptes des membres → Réinitialiser.

## Développement local

```bash
printf 'ADMIN_SETUP_CODE=code-local\n' > .dev.vars
npm run dev     # http://localhost:8787
```

## Limites du plan gratuit

100 000 requêtes/jour (Workers), 5 Go et 100 000 écritures/jour (D1). La synchro est adaptative
(3 s après une activité, jusqu'à 20 s au repos, en pause quand l'onglet est masqué).

## Variante « fichiers embarqués » (déploiement actuel)
`npm run deploy:embed` embarque `public/` dans le Worker (`dist/entry.js`, `wrangler.embed.toml`) : aucun upload d'assets n'est nécessaire, avec les mêmes en-têtes de sécurité et la même page 404. C'est la méthode utilisée en production et par la CI. `npm run deploy` (assets Cloudflare) reste disponible.
