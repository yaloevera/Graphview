# Sécurité d'ObsiTX

ObsiTX est une appli **statique** (une page, sans serveur à nous) : la connexion et les mots de passe sont gérés par
Firebase Authentication, les données par Firestore, et la protection réelle vient des **règles Firestore**
(`firestore.rules`) et des **domaines autorisés**. La configuration Firebase visible dans `index.html` est publique
par nature : ce n'est pas une clé secrète.

## Ce qui est en place dans le code

- `firestore.rules` : chacun ne lit et n'écrit que son propre dossier `users/{uid}`, et seulement les rubriques
  utilisées (kv, dw, shot, push, live). Tout le reste de la base est refusé.
- `firebase.json` : en-têtes de sécurité (CSP, anti-iframe, nosniff, Referrer-Policy, Permissions-Policy, HSTS, COOP
  compatible avec la fenêtre de connexion Google).
- Bibliothèque du graphique hébergée avec l'appli (`vendor/`) : plus de code chargé depuis unpkg.com.
- Textes affichés échappés (anti-XSS), modèles importés nettoyés, image de fond vérifiée.
- Mot de passe à la création de compte : 8 caractères minimum, lettres et chiffres.
- Relais MEXC (`relay/mexc-worker.js`) : sites autorisés seulement, chemins et paramètres filtrés, limite de 120 requêtes
  par minute et par adresse IP.
- Workflow de mise en ligne : jeton GitHub en lecture seule.

## À faire dans les consoles (une seule fois)

(Les règles Firestore sont maintenant mises en ligne automatiquement par le workflow « Mise en ligne Firebase ».
Le workflow « Vérification du site en ligne » contrôle ensuite le site après chaque mise en ligne.)

1. **Google Cloud** > API et services > Identifiants > « Browser key » : restriction « Sites web » avec
   `https://graphview-smc-pat.web.app/*`, `https://graphview-smc-pat.firebaseapp.com/*`, `https://yaloevera.github.io/*`
   (et `https://obsitx.pro/*` plus tard).
2. **Authentication** > Paramètres : protection contre l'énumération des e-mails activée ; règle de mot de passe
   (8 caractères minimum, « Exiger ») ; domaines autorisés : retirer ceux qui ne servent plus.
3. **Cloudflare** : recoller `relay/mexc-worker.js` dans le Worker et déployer.
4. **GitHub** > Settings > Code security : Secret scanning + Push protection + Dependabot alerts.
5. Double authentification (2FA) sur les comptes Google, GitHub, Cloudflare et OVH.

## Si la connexion Google ne marche plus sur le site Firebase

C'est probablement la ligne `Content-Security-Policy` de `firebase.json` : la supprimer, remettre en ligne, et
signaler l'erreur affichée dans la console du navigateur (F12).
