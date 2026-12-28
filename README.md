# Pointeuse

Suivi des heures travaillées pour une équipe en restauration : pointage de l'arrivée et du départ toutes les 5 minutes, jours off, tableau de bord du mois et de la semaine, historique modifiable, planning de la semaine, export CSV. La pause est comprise dans les horaires : temps travaillé = départ − arrivée.

Chaque personne a son compte (identifiant et mot de passe) et ne voit que ses propres heures. Elles sont enregistrées en ligne et se retrouvent sur tous les appareils. Si le réseau manque, la saisie reste sur le téléphone et part dès que la connexion revient.

Hébergé sur **Cloudflare Workers** (le site et l'API) avec une base **D1** (SQLite). Pas de framework : du HTML, du CSS et du JavaScript simples. Tout tient dans l'offre gratuite de Cloudflare.

## Déployer (environ 10 minutes)

Les libellés du tableau de bord Cloudflare changent de temps en temps ; l'idée reste la même.

### 1. Créer la base D1

1. Dans Cloudflare : **Storage & databases**, **D1 SQL database**, **Create database**.
2. Nom : `pointeuse`.
3. Copiez son **Database ID**.
4. Dans `wrangler.jsonc`, remplacez `COLLER-ICI-L-IDENTIFIANT-DE-LA-BASE-D1` par cet identifiant, puis enregistrez la modification sur GitHub (commit sur la branche `main`).

Les tables (comptes, sessions, heures) se créent toutes seules à la première requête.

### 2. Relier GitHub à Cloudflare

1. **Workers & Pages**, **Create application**, **Import a repository**.
2. Choisissez le dépôt `pointeuse`.
3. Le **nom du Worker doit être exactement `pointeuse`** (c'est le `name` de `wrangler.jsonc`), sinon le déploiement échoue.
4. Commande de build : laissez vide. Si une commande de déploiement est demandée : `npx wrangler deploy`.
5. **Save and Deploy**. Ensuite, chaque modification poussée sur `main` redéploie le site.

### 3. Mettre un code d'invitation (fortement conseillé)

Dans le Worker : **Settings**, **Variables and Secrets**, **Add** :

- Type : **Secret** (pas « Text »)
- Nom : `INVITE_CODE`
- Valeur : le code que vous donnez à vos collègues

Sans ce secret, toute personne qui connaît l'adresse du site peut créer un compte. Pour fermer les inscriptions, changez le code : les comptes existants continuent de fonctionner.

### 4. E-mails « mot de passe oublié »

Chaque compte a une adresse e-mail (obligatoire à l'inscription). En cas d'oubli, le lien **Mot de passe oublié ?** de l'écran de connexion envoie un lien valable une heure, qui ne sert qu'une fois. L'envoi passe par **Cloudflare Email Service**.

Prérequis (les mêmes que pour le carnet de dégustation, s'il envoie déjà des e-mails) :

- un **nom de domaine géré par Cloudflare** ;
- le forfait **Workers Paid** (5 $/mois, 3 000 e-mails inclus) : sur le forfait gratuit, Cloudflare n'envoie qu'aux adresses que vous avez vérifiées vous-même, donc pas à vos collègues.

Étapes :

1. Cloudflare, **Email Service**, **Email Sending** : ajoutez le domaine (déjà fait s'il sert au carnet) et laissez Cloudflare créer les enregistrements DNS (SPF, DKIM).
2. Dans `wrangler.jsonc` : retirez les `//` devant `"send_email": [{ "name": "EMAIL" }],` et mettez l'adresse d'expédition dans `MAIL_FROM` (par exemple `"pointeuse@mondomaine.fr"`), puis enregistrez sur GitHub (commit sur `main`). Ne décommentez pas `send_email` avant l'étape 1 : Cloudflare refuserait le déploiement.
3. Testez avec votre propre compte. En cas de souci, les erreurs d'envoi apparaissent dans les journaux du Worker (**Observability**).

Tant que ce n'est pas configuré, « Mot de passe oublié ? » répond que la récupération n'est pas encore en place, et l'outil manuel ci-dessous reste disponible. Les comptes créés avant l'arrivée des e-mails n'ont pas d'adresse : un bandeau leur demande d'en ajouter une dans **Réglages**.

### 5. Responsable du planning d'équipe

Dans `wrangler.jsonc`, mettez votre identifiant dans `MANAGERS` (par exemple `"MANAGERS": "pingugu"` ; plusieurs responsables : séparés par des virgules), puis enregistrez sur GitHub (commit sur `main`). Un onglet **Équipe** apparaît alors pour ce compte uniquement :

- une grille de la semaine, une ligne par membre, une case par jour (horaires, coupure ou repos), avec les congés posés par chacun ;
- **Membres** : les comptes qui apparaissent dans la grille (par défaut, tous) ; le nom affiché est celui que chacun a mis dans ses Réglages ;
- le brouillon s'enregistre tout seul et reste invisible ; **Publier pour l'équipe** le rend visible à tous ;
- **Image (WhatsApp)** et **Imprimer** (A4 paysage).

Une fois la semaine publiée, chaque membre la voit dans **Planning**, en lecture seule, avec toute l'équipe ; ses propres horaires deviennent son « prévu » (pointage prérempli, écart au planning). Un bandeau signale chaque nouvelle publication. Sans `MANAGERS`, il n'y a pas d'onglet Équipe.

### 6. Partager

Ouvrez `https://pointeuse.<votre-sous-domaine>.workers.dev`, créez votre compte, puis envoyez l'adresse et le code d'invitation à vos collègues.

Sur iPhone : ouvrir l'adresse dans **Safari**, bouton Partager, **Sur l'écran d'accueil**. Sur Android : menu **⋮** de Chrome, **Ajouter à l'écran d'accueil**.

### Variante en ligne de commande

```
npm install
npx wrangler login
npx wrangler d1 create pointeuse     # affiche le database_id à copier dans wrangler.jsonc
npx wrangler secret put INVITE_CODE
npx wrangler deploy
```

## Échanges de service

Dans Planning, sur une semaine publiée, chacun peut proposer un de ses services à venir : à toute l'équipe, à un collègue précis, ou contre un service d'un collègue (même semaine). Seuls les collègues libres ce jour-là (pas en service, pas en congé) reçoivent la proposition, sur leur tableau de bord. Quand un collègue accepte, le responsable voit l'échange dans **Équipe → Échanges à valider**, avec les alertes (repos de 11 h, plus de 48 h dans la semaine), et valide ou refuse. Le planning publié et le brouillon ne changent qu'à la validation. Une proposition devient caduque si le planning change entre-temps ou si le service commence (table `swaps`).

## Widget iPhone

Chacun peut afficher sa journée et ses heures de la semaine sur l'écran d'accueil ou l'écran verrouillé, avec l'app gratuite **Scriptable** : Réglages → **Widget iPhone** → « Créer mon widget », puis suivre les étapes affichées (copier le script, le coller dans Scriptable, ajouter le widget).

Le script (`public/widget/pointeuse-widget.js`) contient une clé personnelle en **lecture seule** (table `widget_keys`, seul son hachage est gardé). Elle ne sert qu'à `GET /api/widget`. Créer un nouveau widget remplace la clé ; « Désactiver le widget », la réinitialisation du mot de passe et la suppression du compte la révoquent.

## Mot de passe oublié

Normalement, chacun passe par **Mot de passe oublié ?** sur l'écran de connexion (voir l'étape 4). Si l'envoi d'e-mails n'est pas configuré, ou si la personne n'a pas d'adresse enregistrée, la personne qui gère le site peut réinitialiser le mot de passe à la main :

1. Ouvrez `/outils/reset.html` sur le site.
2. Saisissez l'identifiant et un nouveau mot de passe : la page fabrique une requête SQL. Le mot de passe reste dans votre navigateur, seule son empreinte apparaît.
3. Cloudflare, **D1**, `pointeuse`, onglet **Console** : collez la requête et exécutez-la.
4. Donnez le nouveau mot de passe à la personne, qui peut le changer dans **Réglages**.

La requête ferme aussi ses sessions ouvertes et lève un éventuel blocage après trop d'essais.

## Développement local

```
npm install
echo "INVITE_CODE=resto2026" > .dev.vars     # facultatif, jamais versionné
npm run dev                                  # http://localhost:8787
```

La base D1 locale est créée dans `.wrangler/` (ignoré par git) ; la valeur d'exemple de `database_id` suffit en local. Pour essayer la récupération du mot de passe, activez `send_email` et une adresse `MAIL_FROM` quelconque dans une copie de `wrangler.jsonc` (`npx wrangler dev -c <copie>`) : en local, les e-mails ne partent pas, leur contenu (avec le lien) est enregistré dans `.wrangler/tmp/`.

## Comment les heures sont rangées

Chaque compte a de petits documents JSON dans la table `docs` :

- `m-2026-10` : les jours pointés d'un mois (`{"days": {"2026-10-28": {"in": "10:00", "out": "15:30"}}}`, ou `{"off": true}`, avec une `note` facultative) ;
- `m-…` : un jour peut aussi avoir une coupure (`in2`, `out2`, second service), ou être un congé payé (`"cp": true`) ;
- `p-2026-10-26` : le planning de la semaine qui commence ce lundi (`start`, `end`, `start2`, `end2` ou `off`), et `"school": true` pour une semaine de cours ;
- Planning d'équipe : table `team_weeks` (une ligne par semaine, `draft` et `published`, chacun `{"rows": {idDuCompte: {jour: horaires}}}`) et `team_meta` (liste des membres).
- `settings` : la durée hebdomadaire de référence (`weekly`), le nom affiché sur le relevé (`name`), l'option alternance (`alt`) les heures comptées pour une semaine de cours (`school`, 35 par défaut, réparties du lundi au vendredi) et par jour de congé payé (`cp`, 7 par défaut).

Le serveur ne garde que ces champs, au bon format (heures `HH:MM`, notes de 80 caractères au plus).

## Sécurité (résumé)

- Mots de passe : PBKDF2-SHA256, 100 000 itérations, sel aléatoire. Seule l'empreinte est stockée.
- Sessions : jeton aléatoire de 90 jours, seul son hachage est stocké ; cookie `HttpOnly`, `SameSite=Lax`, `Secure` en HTTPS. Changer de mot de passe ferme les autres sessions.
- Limitation des essais : 8 échecs par identifiant et par 15 minutes (30 par adresse IP), 20 créations de compte par heure et par adresse IP.
- Récupération du mot de passe : jeton aléatoire valable une heure et à usage unique, seul son hachage est stocké. Le lien porte le jeton après `#`, donc il n'apparaît pas dans les journaux du serveur. La réponse est la même que le compte existe ou non. Au plus 3 e-mails par compte et 10 demandes par adresse IP, par heure. Une réinitialisation ferme toutes les sessions ; changer d'adresse ou de mot de passe annule les liens en cours.
- Changer d'adresse e-mail demande le mot de passe. L'adresse n'est pas vérifiée à l'inscription : une adresse erronée empêche seulement la récupération.
- Vérification de l'en-tête `Origin` sur les requêtes qui modifient des données.
- Politique de sécurité du contenu (CSP) et autres en-têtes dans `public/_headers`.
- Chaque requête est limitée au compte connecté.

À savoir : la personne qui héberge le site a accès à la base de données, donc aux heures de chacun.

## Fichiers

```
src/index.js               API : comptes, sessions, heures (Workers + D1)
public/index.html          page unique (connexion, pointage, tableau de bord, historique, planning, réglages)
public/app.js              logique du site
public/style.css           styles
public/_headers            en-têtes de sécurité
public/manifest.webmanifest, icônes   ajout à l'écran d'accueil
public/outils/             outil de réinitialisation de mot de passe
wrangler.jsonc             configuration Cloudflare
```
