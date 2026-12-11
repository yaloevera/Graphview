# Alertes même appli fermée (serveur)

Toutes les minutes, la fonction `alertes` (Cloud Functions, région europe-west1) relit les alertes des comptes
qui ont activé les notifications sur au moins un appareil (menu **Alertes → Même appli fermée** dans GraphView),
vérifie les bougies de 1 minute OKX / MEXC depuis son passage précédent et envoie une notification web push.

- **Prix** et **lignes tracées** (même obliques) : toutes les paires.
- **Zones** (prix qui touche un OB / une FVG, entrée à 70 % dans un OB) : paire et unité ouvertes en dernier, plus l'unité supérieure.
  La détection est la même que dans l'appli : `functions/smc.js` est recopié depuis `index.html` par `tools/sync_smc.js` à chaque déploiement.
- Pendant qu'on utilise l'appli, elle signale sa présence et le serveur se tait (pas de doublon).
- iPhone / iPad : seulement dans l'appli installée sur l'écran d'accueil (iOS 16.4 ou plus récent).

## Mise en service (une seule fois, par Pat)

1. **Clé de déploiement** : console Google Cloud du projet `graphview-smc-pat` → IAM et administration → Comptes de service →
   Créer (nom : `github-deploiement`) avec les rôles **Éditeur**, **Administrateur Cloud Functions**, **Administrateur Cloud Run**
   et **Utilisateur du compte de service**. Puis Clés → Ajouter une clé → JSON (un fichier se télécharge).
2. **Secret GitHub** : dépôt Graphview → Settings → Secrets and variables → Actions → New repository secret,
   nom `FIREBASE_SERVICE_ACCOUNT`, valeur = tout le contenu du fichier JSON. Supprimer ensuite le fichier de l'ordinateur.
3. **Déploiement** : onglet Actions → « Alertes serveur (Cloud Functions) » → Run workflow (ensuite, c'est automatique à chaque changement).
4. **Plafond de dépenses** : Facturation → Budgets et alertes → le budget de 5 € → Modifier →
   - Champ d'application : décocher les crédits « Promotions et autres » (sinon le crédit d'essai cache les dépenses et le plafond ne se déclenche jamais) ;
   - Actions : cocher « Associer un sujet Pub/Sub à ce budget » → projet `graphview-smc-pat` → sujet `budget-alertes` (créé par le déploiement).
   Quand le coût atteint le budget, la fonction `gardeBudget` met les alertes en pause (document `srv/guard` dans Firestore)
   et met en pause la tâche planifiée.
   **Reprendre** : supprimer le document `srv/guard` (Firestore) et relancer la tâche `firebase-schedule-alertes-europe-west1` (Cloud Scheduler → Reprendre).

## Coût attendu

Pour quelques comptes : 0 €, tout reste dans les quotas gratuits (≈ 43 000 passages par mois sur 2 millions gratuits,
≈ 9 000 lectures Firestore par jour sur 50 000, notifications FCM gratuites). Cloud Scheduler : 3 tâches gratuites par compte de facturation.

## Tests

- `npm test` (dans `functions/`) : logique des alertes sur des bougies réelles (lancé par le robot avant chaque déploiement).
- `node test/emulateur.test.js` : de bout en bout avec l'émulateur Firestore (envoi et plateformes simulés).
