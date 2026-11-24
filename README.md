# SG+ — Portail des services internes du C2RMF

SG+ centralise les demandes internes du C2RMF : arrivées et départs d'agents, interventions techniques, ménage, accès aux sites et badges, livraisons, équipements de bureau, véhicules, événementiel. Il gère aussi le prêt des cartes ICOM / ICOMOS.

Chaque demande est enregistrée en base, puis envoyée par e-mail au service concerné, avec les pièces jointes et, pour certains formulaires, un document PDF ou Word rempli automatiquement.

- Adresse : **https://sgplus.c2rmf.culture.gouv.fr** (réseau interne uniquement)
- Dépôt : https://github.com/matrxx/SG-Plus — branche de prod `Portail-C2RMF`, branche de développement `dev`

---

## Sommaire

1. [Technologies](#1-technologies)
2. [Architecture sur la VM](#2-architecture-sur-la-vm)
3. [Installation complète](#3-installation-complète)
4. [Démarrer et arrêter](#4-démarrer-et-arrêter)
5. [Configuration (.env)](#5-configuration-env)
6. [E-mails](#6-e-mails)
7. [nginx et HTTPS](#7-nginx-et-https)
8. [Base de données, migrations et sauvegardes](#8-base-de-données-migrations-et-sauvegardes)
9. [Mettre une évolution en production](#9-mettre-une-évolution-en-production)
10. [Comptes et rôles](#10-comptes-et-rôles)
11. [Cartes ICOM / ICOMOS](#11-cartes-icom--icomos)
12. [Sécurité](#12-sécurité)
13. [Historique des interventions sur la prod](#13-historique-des-interventions-sur-la-prod)
14. [Points en attente](#14-points-en-attente)
15. [Dépannage](#15-dépannage)
16. [Structure du code](#16-structure-du-code)

---

## 1. Technologies

| Élément | Version en place | Rôle |
|---|---|---|
| Ubuntu | 26.04 LTS | Système de la VM |
| Node.js / npm | 22.x / 9.x | Exécution de l'application |
| Express | 4 | Serveur web et API |
| PostgreSQL | 18, via `embedded-postgres` | Base de données (comptes, demandes, sessions, cartes) |
| nginx | 1.28 | Reverse proxy HTTPS devant la prod |
| nodemon | 3 | Lance le serveur et le relance à chaque modification de fichier |

Bibliothèques principales (voir `package.json`) :

- **Sécurité** : `argon2` (hachage des mots de passe), `helmet` (en-têtes de sécurité, CSP), `express-rate-limit` (anti force brute), `express-session` + `connect-pg-simple` (sessions stockées en base), `express-validator`.
- **E-mails** : `nodemailer`.
- **Fichiers** : `multer` (pièces jointes), `pdf-lib` et `pdfkit` (PDF « Demande de badge », « Accès véhicule »), `docx` et `jszip` (documents Word).
- **Base** : `pg`.

Le front est en HTML / CSS / JavaScript sans framework, servi depuis `public/`.

---

## 2. Architecture sur la VM

```
                        Postes du réseau interne
                 │                                  │
     https://sgplus.c2rmf.culture.gouv.fr     http://<IP de la VM>:3000
                 │ (443, 80 → 443)                  │ (accès direct conservé pour l'instant)
            ┌────▼────┐                             │
            │  nginx  │──── 127.0.0.1:3000 ─────────┤
            └─────────┘                             │
                                         ┌──────────▼──────────┐     ┌────────────────────┐
                                         │  SG+ PROD (Node)    │     │  SG+ DEV (Node)    │
                                         │  port 3000          │     │  port 3001         │
                                         │  branche Portail-…  │     │  branche dev       │
                                         └──────────┬──────────┘     └─────────┬──────────┘
                                                    │                          │
                                         ┌──────────▼──────────────────────────▼──────────┐
                                         │ PostgreSQL embarqué — 127.0.0.1:54320          │
                                         │ bases : nestor_dev (PROD) · sgplus_dev (DEV)   │
                                         │ données : ~/.nestor-c2/devdb                   │
                                         └────────────────────────────────────────────────┘
```

| | PROD | DEV |
|---|---|---|
| Dossier | `~/Documents/Portail C2RMF/Nestor-C2-Portail-C2RMF` | `~/Documents/Portail C2RMF/SG-Plus-dev` |
| Branche git | `Portail-C2RMF` | `dev` (worktree git du dossier prod) |
| Port | 3000 | 3001 |
| Base | `nestor_dev` | `sgplus_dev` |
| Cookie de session | `connect.sid` | `sgplus_dev.sid` |
| Repère visuel | aucun | bandeau « DEV », version du build en bas à droite |
| Bouton « TEST » (connexion sans mot de passe) | désactivé | activé |
| Destinataires des e-mails | boîtes des services | une adresse de test |

> Le nom de la base de prod, `nestor_dev`, est historique : c'est bien la base de **production**. Ne pas la renommer.

Le dossier DEV est un **worktree git** du dépôt de prod : les deux dossiers partagent le même historique. Un commit fait dans DEV sur `dev` est visible immédiatement depuis le dossier prod.

---

## 3. Installation complète

Procédure pour réinstaller la prod sur une VM Ubuntu vierge.

### 3.1 Prérequis système

Le réseau du ministère passe par un proxy. Pour apt, il est réglé dans `/etc/apt/apt.conf.d/95proxies` :

```
Acquire::http::Proxy "http://proxy.culture.fr:8000";
Acquire::https::Proxy "http://proxy.culture.fr:8000";
```

Pour git et npm :

```bash
git config --global http.proxy http://proxy.culture.fr:8000
npm config set proxy http://proxy.culture.fr:8000
npm config set https-proxy http://proxy.culture.fr:8000
```

Paquets :

```bash
sudo apt update
sudo apt install -y git curl build-essential
```

Node.js 22 (depuis NodeSource, ou le paquet `nodejs` d'Ubuntu s'il est en version 22) :

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # v22.x
```

Facultatif mais utile pour les sauvegardes : le client PostgreSQL 18, qui fournit `pg_dump` et `pg_restore` (la base embarquée ne les fournit pas).

```bash
sudo apt install -y postgresql-client-18
```

### 3.2 Récupérer le code

```bash
mkdir -p ~/Documents/"Portail C2RMF" && cd ~/Documents/"Portail C2RMF"
git clone -b Portail-C2RMF https://github.com/matrxx/SG-Plus Nestor-C2-Portail-C2RMF
cd Nestor-C2-Portail-C2RMF
npm install
```

> Toujours `npm install`, **jamais `npm ci`** sur une machine en service : `npm ci` supprime `node_modules`, où se trouve le binaire de la base embarquée en cours d'exécution.

### 3.3 Configurer

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Voir [§5](#5-configuration-env) pour chaque variable. Au minimum : `DATABASE_URL`, `SESSION_SECRET` (à générer), `ALLOWED_EMAIL_DOMAIN`, `ALLOWED_IP_RANGES`, `PUBLIC_BASE_URL`, `SMTP_*`, `NODE_ENV=production`, `TRUST_PROXY=loopback`.

Générer `SESSION_SECRET` :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 3.4 Base de données

Dans un premier terminal, laissé ouvert :

```bash
npm run dev-db
```

Au premier lancement, la base est initialisée dans `~/.nestor-c2/devdb` et la base `nestor_dev` est créée. Attendre le message « PostgreSQL de développement prêt ».

Puis, dans un autre terminal :

```bash
npm run migrate        # crée / met à jour les tables
npm run create-admin prenom.nom@culture.gouv.fr "Prénom" "Nom"   # premier superAdmin
```

Le mot de passe est demandé de manière interactive (12 caractères minimum).

### 3.5 Lancer l'application

```bash
npm run dev
```

Puis vérifier :

```bash
npm run doctor
```

### 3.6 nginx

```bash
sudo bash deploy/install-nginx.sh
```

Voir [§7](#7-nginx-et-https).

### 3.7 Installer la DEV (facultatif)

```bash
cd ~/Documents/"Portail C2RMF"/Nestor-C2-Portail-C2RMF
git worktree add ../SG-Plus-dev dev
cd ../SG-Plus-dev
npm install
cp ../Nestor-C2-Portail-C2RMF/.env .env && chmod 600 .env
```

Puis, dans le `.env` de DEV, changer au moins :

```env
DATABASE_URL=postgresql://postgres:<mot de passe>@localhost:54320/sgplus_dev
PORT=3001
PUBLIC_BASE_URL=http://localhost:3001
NODE_ENV=development
SESSION_COOKIE_NAME=sgplus_dev.sid
SESSION_SECRET=<un autre secret>
ENV_LABEL=DEV
SMTP_FROM_NAME=SG+ (DEV)
MAIL_TEST_FORM=true
ALLOW_TEST_BYPASS=true
CARDS_APPROVER_ROLES=rh,superAdmin
# toutes les adresses MAIL_* vers une boîte de test, pour ne pas écrire aux vrais services
MAIL_TECHNIQUE=… MAIL_RH=… MAIL_INFORMATIQUE=… MAIL_ACCUEIL=… MAIL_EQUIPEMENTS=…
MAIL_QUAI=… MAIL_ACCES=… MAIL_DEFAUT=… MAIL_TEST=…
```

Créer la base DEV puis la migrer :

```bash
PGPASSWORD=<mot de passe> psql -h 127.0.0.1 -p 54320 -U postgres -c "CREATE DATABASE sgplus_dev"
npm run migrate
npm run dev
```

---

## 4. Démarrer et arrêter

**Rien ne démarre tout seul au démarrage de la VM** (pas de service systemd pour l'instant). Après un redémarrage, ouvrir trois terminaux, dans cet ordre :

```bash
# 1. Base de données (depuis le dossier PROD uniquement) — attendre « prêt »
cd ~/Documents/"Portail C2RMF"/Nestor-C2-Portail-C2RMF && npm run dev-db
```

```bash
# 2. PROD
cd ~/Documents/"Portail C2RMF"/Nestor-C2-Portail-C2RMF && npm run dev
```

```bash
# 3. DEV
cd ~/Documents/"Portail C2RMF"/SG-Plus-dev && npm run dev
```

Laisser les trois terminaux ouverts. `Ctrl+C` arrête proprement chacun d'eux. Arrêter la base arrête la prod **et** la DEV.

nginx est un service système : il redémarre seul avec la VM.

Vérifier que tout répond :

```bash
curl -s http://127.0.0.1:3000/api/health
curl -sk https://sgplus.c2rmf.culture.gouv.fr/api/health
cd ~/Documents/"Portail C2RMF"/Nestor-C2-Portail-C2RMF && npm run doctor
```

Redémarrer le serveur Node sans toucher au terminal : `touch server.js` (nodemon relance). Les fichiers de `public/` sont servis à jour sans redémarrage.

---

## 5. Configuration (.env)

Le `.env` contient des secrets : il n'est **jamais** versionné (`.gitignore`), ses droits sont `600`. Le modèle commenté est `.env.example`.

| Variable | Prod | Rôle |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres:…@localhost:54320/nestor_dev` | Connexion à la base |
| `PGSSL` | `false` | SSL vers PostgreSQL (inutile en local) |
| `SESSION_SECRET` | secret aléatoire | Signature des cookies de session |
| `SESSION_COOKIE_NAME` | absent (`connect.sid`) | À changer en DEV pour ne pas mélanger les sessions |
| `ALLOWED_EMAIL_DOMAIN` | `culture.gouv.fr` | Domaines autorisés à créer un compte |
| `EMAIL_VERIFICATION_REQUIRED` | absent | `false` = comptes activés sans clic sur l'e-mail de vérification |
| `ALLOWED_IP_RANGES` | plages du réseau C2RMF | Plages CIDR autorisées (voir [§12](#12-sécurité)) |
| `PUBLIC_BASE_URL` | `https://sgplus.c2rmf.culture.gouv.fr` | Adresse utilisée dans les liens des e-mails |
| `PORT` | `3000` | Port d'écoute |
| `HOST` | absent | `127.0.0.1` = seulement via nginx. Vide = toutes les interfaces (accès direct sur le port 3000 conservé à la demande) |
| `TRUST_PROXY` | `loopback` | Fait confiance à `X-Forwarded-For` venant de nginx local. Jamais `true` |
| `NODE_ENV` | `production` | Erreurs sans détail technique, cookies durcis |
| `SMTP_*`, `MAIL_*` | voir [§6](#6-e-mails) | E-mails |
| `DOCUMENT_MAIL_ALLOWED_DOMAINS` | absent | Restreint l'envoi des documents à une adresse libre |
| `USE_HTTPS`, `TLS_*` | `false` | HTTPS directement dans Node. Inutile : nginx s'en charge |
| `ALLOW_TEST_BYPASS` | `false` | Bouton « TEST » sans mot de passe. **Jamais `true` en prod** |
| `TEST_BYPASS_ROLE` | `agent` | Rôle du compte de test |
| `ENV_LABEL` | absent | `DEV` affiche le bandeau d'environnement |
| `SHOW_BUILD_INFO` | absent | Version du build en bas à droite. Par défaut : seulement si `ENV_LABEL` est défini |
| `MAIL_TEST_FORM` | absent | Formulaire « Test d'envoi de mail » pour les administrateurs |
| `CARDS_MAX_DAYS` | absent (7) | Durée d'emprunt standard d'une carte ICOM |
| `CARDS_MAX_DAYS_EXCEPTIONAL` | absent (91) | Durée maximale d'une demande exceptionnelle |
| `CARDS_APPROVER_ROLES` | absent (`rh`) | Rôles qui valident les demandes exceptionnelles |
| `CARDS_REMINDER_HOUR` | absent (8) | Heure d'envoi des rappels de restitution |
| `CLOSED_DAYS` | absent | Fermetures exceptionnelles (AAAA-MM-JJ, séparées par des virgules) |
| `UPLOAD_DIR` | absent (`uploads/`) | Dossier des pièces jointes |
| `AUTH_MODE`, `EXCHANGE_AUTH_URL` | absents | Connexion via Exchange (préparée, non branchée) |

Après toute modification du `.env` : `touch server.js` pour que le serveur la prenne en compte.

---

## 6. E-mails

### 6.1 Ce qu'il faut pour que les e-mails partent

Le serveur envoie par le **relais SMTP du ministère**, `smtp-dmz.culture.fr`, port **25**, sans chiffrement imposé :

```env
SMTP_HOST=smtp-dmz.culture.fr
SMTP_PORT=25
SMTP_SECURE=false
SMTP_REQUIRE_TLS=false
SMTP_FROM=<adresse d'expédition du compte de service>
SMTP_FROM_NAME=SG+
# Facultatifs : le relais interne accepte les envois sans authentification.
# Si les deux sont renseignés, le serveur s'authentifie.
SMTP_USER=…
SMTP_PASSWORD=…
```

Conditions :

1. La VM doit pouvoir joindre `smtp-dmz.culture.fr:25` (flux ouvert par l'informatique) :
   ```bash
   nc -vz smtp-dmz.culture.fr 25
   ```
2. L'adresse `SMTP_FROM` doit être autorisée à envoyer par le relais.
3. `PUBLIC_BASE_URL` doit être la vraie adresse du portail, sinon les liens des e-mails (vérification, mot de passe, onglet Cartes) seront faux.

Vérifier :

```bash
npm run doctor                                   # teste la connexion SMTP
npm run test-mail -- prenom.nom@culture.gouv.fr  # envoie un vrai e-mail de test
```

Au démarrage, le serveur vérifie aussi la connexion SMTP et l'écrit dans le terminal.

Pour Microsoft 365 à la place du relais : `SMTP_HOST=smtp.office365.com`, `SMTP_PORT=587`, `SMTP_REQUIRE_TLS=true`, `SMTP_USER` / `SMTP_PASSWORD` obligatoires, et droit « Send As » sur `SMTP_FROM`.

### 6.2 Qui reçoit quoi

Le routage est dans `config/mail-routing.js`. Les adresses se règlent dans le `.env` (une ou plusieurs, séparées par `,` ou `;`). Une variable absente prend la valeur par défaut indiquée.

| Variable | Défaut | Reçoit |
|---|---|---|
| `MAIL_TECHNIQUE` | `c2rmf.technique@culture.gouv.fr` | Ascenseur, intervention technique, ménage, livraison, manutention, réservation de véhicule (et accès véhicule si `MAIL_ACCES` est vide) |
| `MAIL_RH` | `c2rmf.rh@culture.gouv.fr` | Arrivée / départ (formulaire complet), badge, demandes exceptionnelles de cartes ICOM |
| `MAIL_INFORMATIQUE` | `c2rmf.informatique@culture.gouv.fr` | Arrivée / départ, partie informatique seulement ; prêt de PC portable pour salle de réunion |
| `MAIL_ACCUEIL` | vide | Perte de badge (en plus de `MAIL_RH`) |
| `MAIL_EQUIPEMENTS` | vide → `MAIL_DEFAUT` | Mobilier, équipements de bureau |
| `MAIL_QUAI` | vide → `MAIL_DEFAUT` | Livraison / enlèvement au quai |
| `MAIL_ACCES` | vide → `MAIL_DEFAUT` | Accès valise, prestataires, clés, accès véhicule |
| `MAIL_DEFAUT` | vide | Tout formulaire sans destinataire dédié |
| `MAIL_TEST` | adresse de l'administrateur | Formulaire « Test d'envoi de mail » |

**Arrivée / départ d'un agent** : deux e-mails partent.
- Aux RH : le formulaire complet, avec les pièces jointes et le PDF « Demande de badge » rempli.
- À l'informatique : seulement les étapes marquées `mailParts: ['informatique']` dans `public/forms-data.js` (identité, contexte, poste, équipements, droits réseau, téléphonie). L'objet se termine par « Partie informatique ».

Règles communes :
- Objet : `<Catégorie> - <Formulaire>` (ex. « Intervention technique - Ascenseur / Monte charges »), pour permettre des règles de tri. Pour les accès aux sites, le site (Paris / Versailles) est ajouté.
- « Répondre à » = l'auteur de la demande : répondre à l'e-mail lui écrit directement. L'auteur ne reçoit pas de copie.
- Si aucune adresse n'est configurée pour un formulaire, ou si l'envoi échoue, la demande est **quand même enregistrée**. Un superAdmin peut renvoyer l'e-mail depuis l'onglet Administration.

---

## 7. nginx et HTTPS

nginx reçoit les connexions HTTPS et les transmet à la prod sur `127.0.0.1:3000`.

Installation (relançable sans risque) :

```bash
sudo bash deploy/install-nginx.sh
```

Le script :
1. installe nginx s'il manque ;
2. génère un **certificat auto-signé** pour `sgplus.c2rmf.culture.gouv.fr` s'il n'existe pas (`/etc/ssl/certs/sgplus.crt`, clé `/etc/ssl/private/sgplus.key`, valable jusqu'en février 2029) ;
3. installe `deploy/nginx-sgplus.conf` dans `/etc/nginx/sites-available/sgplus` et l'active ;
4. retire le site par défaut de nginx ;
5. vérifie la configuration (`nginx -t`) et recharge nginx ;
6. ouvre les ports 80 et 443 si le pare-feu UFW est actif.

Ce que fait la configuration :
- le port 80 redirige vers le 443 ;
- TLS 1.2 et 1.3, HTTP/2 ;
- envois jusqu'à 25 Mo (les pièces jointes sont limitées à 20 Mo par SG+) ;
- `X-Forwarded-For` est **remplacé** par l'IP réelle du client : personne ne peut se faire passer pour une IP interne ;
- journaux : `/var/log/nginx/sgplus.access.log` et `sgplus.error.log`.

Côté SG+, le `.env` de prod doit contenir `TRUST_PROXY=loopback` et `PUBLIC_BASE_URL=https://sgplus.c2rmf.culture.gouv.fr`.

**DNS** : `sgplus.c2rmf.culture.gouv.fr` doit pointer vers l'IP de la VM (enregistrement géré par l'informatique).

**Certificat** : tant qu'il est auto-signé, les navigateurs affichent une alerte. Deux solutions :
- obtenir un certificat officiel pour ce nom et remplacer `/etc/ssl/certs/sgplus.crt` et `/etc/ssl/private/sgplus.key`, puis `sudo systemctl reload nginx` ;
- ou distribuer `/etc/ssl/certs/sgplus.crt` aux postes comme autorité de confiance.

Commandes utiles :

```bash
sudo nginx -t                    # vérifier la configuration
sudo systemctl reload nginx      # appliquer une modification
sudo systemctl status nginx
sudo tail -f /var/log/nginx/sgplus.error.log
```

---

## 8. Base de données, migrations et sauvegardes

### 8.1 La base embarquée

`npm run dev-db` (script `scripts/dev-db.js`) lance un PostgreSQL 18 fourni par le paquet npm `embedded-postgres`, sans installation système :
- écoute sur `127.0.0.1:54320` uniquement ;
- données dans `~/.nestor-c2/devdb` (hors du dossier du projet) ;
- utilisateur `postgres`.

Une seule instance sert la prod et la DEV ; elle se lance toujours depuis le dossier **prod**.

> Un PostgreSQL système (port 5432) est aussi installé sur la VM, mais SG+ ne l'utilise pas.

### 8.2 Migrations

Les fichiers `db/migrations/NNN_*.sql` sont joués dans l'ordre par `npm run migrate`. Ceux déjà appliqués sont notés dans la table `schema_migrations` et ne sont pas rejoués : la commande peut être relancée sans risque.

| Fichier | Contenu |
|---|---|
| `001_init.sql` | Comptes, demandes, catégories des valideurs |
| `002_token_tables.sql` | Jetons de vérification d'e-mail et de mot de passe |
| `003_attachments_notifications.sql` | Pièces jointes, suivi des envois d'e-mails |
| `004_roles_rh_sg.sql` | Rôles `rh` et `sg` |
| `005_cards.sql` | Cartes ICOM / ICOMOS, réservations, rappels |
| `006_card_extension_requests.sql` | Commentaire et demandes exceptionnelles de prolongation |

Règle : **toujours sauvegarder la base de prod avant une migration.**

### 8.3 Sauvegarder et restaurer

Avec le client PostgreSQL 18 (`pg_dump` est dans `/usr/lib/postgresql/18/bin/`) :

```bash
mkdir -p ~/backups/sgplus && chmod 700 ~/backups/sgplus
PGPASSWORD=<mot de passe> /usr/lib/postgresql/18/bin/pg_dump -h 127.0.0.1 -p 54320 -U postgres -Fc nestor_dev \
  > ~/backups/sgplus/nestor_dev-$(date +%Y%m%d-%H%M%S).dump
```

Restaurer dans une base neuve (jamais directement sur la prod sans l'avoir testé) :

```bash
PGPASSWORD=<mot de passe> /usr/lib/postgresql/18/bin/createdb -h 127.0.0.1 -p 54320 -U postgres nestor_restore
PGPASSWORD=<mot de passe> /usr/lib/postgresql/18/bin/pg_restore -h 127.0.0.1 -p 54320 -U postgres -d nestor_restore <fichier>.dump
```

Il n'y a **pas de sauvegarde automatique** pour l'instant. Les sauvegardes manuelles sont dans `~/backups/sgplus/`. `npm run update` sauvegarde le `.env` dans `~/.nestor-backups/`.

---

## 9. Mettre une évolution en production

On développe et on teste dans **DEV**, puis on amène les commits en prod.

1. Dans `SG-Plus-dev` (branche `dev`) : modifier, tester sur `http://<VM>:3001`, puis commiter :
   ```bash
   git add <fichiers>
   git commit -m "Description du changement"
   ```
2. Si le changement contient une **migration** : sauvegarder la base de prod ([§8.3](#83-sauvegarder-et-restaurer)).
3. Dans le dossier prod :
   ```bash
   cd ~/Documents/"Portail C2RMF"/Nestor-C2-Portail-C2RMF
   git merge --ff-only dev
   npm install          # seulement si package.json a changé — jamais npm ci
   npm run migrate      # seulement s'il y a une nouvelle migration
   touch server.js      # redémarre la prod
   npm run doctor
   ```
4. Pousser sur GitHub :
   ```bash
   git push origin Portail-C2RMF
   git push origin dev
   ```
   GitHub demande un utilisateur et un **jeton d'accès personnel** (droit `repo`) à la place du mot de passe. Le SSH vers GitHub est bloqué par le réseau.

Autre méthode, pour une machine qui suit seulement GitHub : `npm run update` (script `scripts/update.sh`). Il récupère la branche `Portail-C2RMF`, sauvegarde et protège le `.env`, lance `npm install` si besoin, puis les migrations.

**Attention aux fins de ligne** : `public/app.js` et `public/index.html` sont en CRLF. Les éditer avec un outil qui conserve les fins de ligne, sinon tout le fichier apparaît modifié dans git.

---

## 10. Comptes et rôles

| Rôle | Droits |
|---|---|
| `agent` | Soumet et suit ses demandes, réserve les cartes ICOM |
| `validator` | Traite les demandes des catégories qui lui sont attribuées |
| `admin` | Administration limitée : consulter les comptes, les désactiver / réactiver |
| `superAdmin` | Tout : création et modification des comptes et des rôles, valideurs, suivi des demandes, renvoi des e-mails |
| `rh` | Gestion des cartes ICOM et validation des demandes exceptionnelles |
| `sg` | Gestion des cartes ICOM |

- Création d'un compte par l'agent : uniquement avec une adresse d'un domaine de `ALLOWED_EMAIL_DOMAIN`, vérifiée par e-mail.
- Premier superAdmin : `npm run create-admin`.
- Les autres rôles s'attribuent dans l'onglet **Administration** (compte superAdmin).

---

## 11. Cartes ICOM / ICOMOS

Onglet « Cartes ICOM » : prêt des cartes d'accès aux musées.

- Réservation standard : jusqu'à **7 jours** entre retrait et restitution, confirmée immédiatement.
- Au-delà : **demande exceptionnelle**, avec un commentaire obligatoire, dans la limite de 91 jours. La carte est bloquée pendant l'attente. Les RH reçoivent un e-mail (adresse `MAIL_RH` et comptes ayant un rôle de `CARDS_APPROVER_ROLES`) et acceptent ou refusent dans la section « Gestion RH / SG ». L'emprunteur est prévenu par e-mail.
- Une personne ne peut pas détenir une carte ICOM et une carte ICOMOS en même temps sur la même période.
- Rappel par e-mail 1 jour ouvré avant la restitution (week-ends, jours fériés et `CLOSED_DAYS` exclus).
- Les cartes se créent dans l'application, par un compte `rh`, `sg` ou `superAdmin`.

En prod, seuls les comptes `rh` valident les demandes exceptionnelles. **Il faut donc au moins un compte `rh`** pour que les demandes puissent être traitées.

---

## 12. Sécurité

En place :
- **Mots de passe** hachés en Argon2id, jamais stockés en clair. Jetons de vérification et de réinitialisation stockés hachés (SHA-256), à usage unique et à durée limitée.
- **Connexion** : nouvel identifiant de session à chaque connexion, temps de réponse identique que le compte existe ou non, 20 échecs maximum par IP sur 15 minutes.
- **Réinitialisation du mot de passe** : ferme toutes les sessions ouvertes du compte et invalide les autres liens.
- **Sessions** stockées en base, cookies `httpOnly` et `sameSite=lax`.
- **Restriction réseau** (`middleware/restrictToLan.js`) : seules les IP de `ALLOWED_IP_RANGES` accèdent au portail. Derrière nginx, l'IP réelle est lue dans `X-Forwarded-For`, qui n'est accepté que de nginx local (`TRUST_PROXY=loopback`).
- **En-têtes** : CSP stricte et en-têtes de sécurité via helmet.
- **SQL** : toutes les requêtes sont paramétrées.
- **Pièces jointes** : stockées hors de `public/` sous un nom aléatoire, extension et signature du fichier contrôlées, 20 Mo maximum, fichiers non rattachés à une demande supprimés après 24 h.
- **Erreurs** : en production, aucune trace technique n'est renvoyée au navigateur.
- **Dépendances** : `npm audit --omit=dev` à 0 vulnérabilité au 19/11/2026.

Bonnes pratiques :
- Ne jamais commiter de `.env`. Les plages IP réelles, mots de passe et secrets restent dans le `.env` de la VM.
- `ALLOW_TEST_BYPASS=false` en prod, toujours.
- Lancer `npm audit --omit=dev` après chaque mise à jour de dépendances.

---

## 13. Historique des interventions sur la prod

| Date | Intervention |
|---|---|
| Oct. 2026 | Dossier prod relié au dépôt GitHub (`npm run update`). Renommage en SG+, formulaire « Demande d'accès véhicule ». |
| Oct.–nov. 2026 | Onglet Cartes ICOM / ICOMOS (rôles `rh` et `sg`, rappels). Formulaire Arrivée enrichi (types de contrat, site, PDF Demande de badge). Choix du site dans l'objet des e-mails d'accès. SMTP sans authentification (relais interne). Formulaire de test d'envoi. |
| Nov. 2026 | Mise en place de la DEV (worktree, port 3001, base `sgplus_dev`, cookie séparé, bandeau DEV). |
| Nov. 2026 | **nginx** en reverse proxy HTTPS pour `sgplus.c2rmf.culture.gouv.fr`, certificat auto-signé, `TRUST_PROXY=loopback`, `PUBLIC_BASE_URL` en HTTPS. Le port 3000 reste accessible en HTTP sur le réseau, à la demande. |
| Nov. 2026 | Arrivée / départ : e-mail complet aux RH, partie informatique seule à l'informatique. |
| 19/11/2026 | **Cartes ICOM** : demandes exceptionnelles de prolongation validées par les RH, une seule carte à la fois, refonte de l'onglet. Sauvegarde de la base (`~/backups/sgplus/nestor_dev-avant-006-20261119-131223.dump`) puis migration 006. |
| 19/11/2026 | Version du build masquée en prod. |
| 19/11/2026 | **Audit et durcissement de sécurité** : dépendances mises à jour (nodemailer 10.6, multer 2.5, body-parser, proxy-addr, qs), erreurs sans trace technique, `NODE_ENV=production`, session renouvelée à la connexion, réinitialisation de mot de passe durcie, modification des demandes envoyées interdite, `exemple.env` retiré du suivi git. Sauvegarde du `.env` de prod avant modification dans `~/backups/sgplus/`. |
| 20/11/2026 | Redémarrage de la VM : services relancés à la main ([§4](#4-démarrer-et-arrêter)). |

Le détail de chaque changement est dans `git log`.

---

## 14. Points en attente

- **Démarrage automatique** : créer des services systemd pour la base, la prod et la DEV, afin qu'ils repartent après un redémarrage de la VM.
- **Sauvegardes automatiques** de la base (tâche planifiée `pg_dump` + rotation).
- **Certificat officiel** pour `sgplus.c2rmf.culture.gouv.fr`.
- **Mot de passe de la base** : encore celui par défaut de `embedded-postgres`. La base n'écoute qu'en local, mais il est à changer (dans la base et dans les deux `.env`).
- **Historique GitHub** : le dépôt est public, et d'anciens commits contiennent un `.env`. Passer le dépôt en privé ou purger l'historique.
- **nginx** : ajouter `server_tokens off;` dans `/etc/nginx/nginx.conf` pour masquer sa version.
- **Port 3000 en HTTP direct** : à fermer (`HOST=127.0.0.1`) quand tout le monde passe par l'adresse HTTPS.
- **DEV** : le bouton « TEST » sans mot de passe est accessible depuis le réseau sur le port 3001.
- **Compte `rh`** à créer en prod pour valider les demandes exceptionnelles de cartes.
- **Connexion Exchange** : préparée dans le code (`AUTH_MODE=exchange`), non branchée.

---

## 15. Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| Le site ne répond plus du tout | VM redémarrée, rien n'a été relancé | [§4](#4-démarrer-et-arrêter) |
| `ECONNREFUSED 127.0.0.1:54320` | Base arrêtée | `npm run dev-db` dans le dossier prod |
| nginx renvoie 502 Bad Gateway | Prod (port 3000) arrêtée | `npm run dev` dans le dossier prod |
| « Accès refusé : ce service est réservé au réseau interne » | IP du poste hors de `ALLOWED_IP_RANGES` | Ajouter la plage dans le `.env`, puis `touch server.js` |
| Les e-mails ne partent pas | Relais SMTP injoignable ou adresse non configurée | `npm run doctor`, `nc -vz smtp-dmz.culture.fr 25`, vérifier les `MAIL_*` ; renvoyer depuis Administration (superAdmin) |
| Liens faux dans les e-mails | `PUBLIC_BASE_URL` incorrect | Corriger le `.env` |
| Alerte de certificat dans le navigateur | Certificat auto-signé | [§7](#7-nginx-et-https) |
| `npm install` ou `git` échoue (réseau) | Proxy non configuré | [§3.1](#31-prérequis-système) |
| `git push` demande un identifiant | Pas de jeton GitHub sur la VM | Utilisateur GitHub + jeton d'accès personnel |
| Connecté en DEV, déconnecté en prod (ou l'inverse) | Même nom de cookie | `SESSION_COOKIE_NAME=sgplus_dev.sid` dans le `.env` DEV |

Journaux : la sortie du terminal où tourne `npm run dev`, et `/var/log/nginx/sgplus.*.log`.

---

## 16. Structure du code

```
├── server.js                 Serveur Express : sécurité, sessions, routes, démarrage
├── config/mail-routing.js    Destinataires des e-mails par formulaire
├── db/
│   ├── migrations/           Migrations SQL numérotées
│   ├── migrate.js            Applique les migrations (npm run migrate)
│   ├── create-admin.js       Crée un superAdmin (npm run create-admin)
│   └── pool.js               Connexion PostgreSQL
├── deploy/
│   ├── install-nginx.sh      Installation nginx + certificat
│   └── nginx-sgplus.conf     Configuration nginx
├── lib/
│   ├── forms.js              Validation des formulaires
│   ├── requestMail.js        E-mails des demandes (découpage, pièces jointes)
│   ├── documents.js          Génération des documents PDF / Word
│   ├── demandeBadgeDocument.js, accesVehiculeDocument.js
│   ├── cards.js              Règles des cartes ICOM
│   ├── cardReminders.js      Rappels de restitution
│   ├── cardExtensionMail.js  E-mails des demandes exceptionnelles
│   └── workdays.js           Jours ouvrés et fériés
├── middleware/               requireAuth, requireRole, restrictToLan
├── routes/                   auth, requests, admin, cards, uploads, documents
├── utils/                    mailer, tokens, uploads, emailDomain
├── public/
│   ├── forms-data.js         Catégories et formulaires (partagé navigateur / serveur)
│   ├── app.js, cartes.js     Interface
│   └── index.html, styles.css
├── scripts/
│   ├── dev-db.js             Base PostgreSQL embarquée (npm run dev-db)
│   ├── doctor.js             Diagnostic (npm run doctor, npm run test-mail)
│   └── update.sh             Mise à jour depuis GitHub (npm run update)
├── templates/                Modèles PDF / Word et e-mails
└── uploads/                  Pièces jointes (hors versionnement)
```

Pour ajouter ou modifier un formulaire : `public/forms-data.js` (champs et étapes) et `config/mail-routing.js` (destinataires).
