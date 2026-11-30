# Borne 24/7 — commander, garder pour plus tard, réserver, et l'administration — document de conception

- **Date** : 30/11/2026
- **Statut** : relu par un constructeur neuf le 30/11 (huit questions, tranchées par Claude et intégrées : §§ 4.1, 4.2,
  4.3, 5.2, 5.4, 5.5, 7.2, 8.2, 8.3) ; **validé par Rusmir le 30/11** (« ok ça me convient, globalement »), ses trois
  réponses du même jour intégrées (§§ 5.1, 5.4, 7.1, 8.2, 12)
- **Base** : à partir de `origin/main` = `531c05e` (« rendre sa K7 », PR #77). Branche à créer
  (`feat/borne-commandes-reservations`), worktree `../video-club-webgpu-borne`.
- **Documents voisins** : `2026-11-26-borne-retour-k7-design.md` (Mon compte, exemplaires 2/1, retour),
  `2026-11-17-borne-mon-compte-design.md`.

Chaque décision porte sa provenance : **[R]** = dite ou validée par Rusmir, **[C]** = choix de Claude, à vérifier à la
relecture.

## 1. Intention

Le vidéoclub 3D sait des choses que la borne ne sait pas : commander un film absent (Minitel) et administrer le
catalogue (télé du canapé, code « admin »). Rusmir veut que la borne fasse au moins aussi bien, et ajoute trois idées
qui n'existent nulle part : être **prévenu** sur son téléphone, garder un film **pour plus tard**, et **réserver** un
film déjà loué. **[R]**

1. **Commander** un film absent depuis la recherche de la borne, être prévenu quand il est disponible, le retrouver
   disponible dans « Mon compte ». **[R]**
2. **À voir plus tard** : une liste personnelle où l'on range un film qui plaît. **[R]**
3. **Réserver** un film dont tous les exemplaires sont loués : on est prévenu à son retour ; la réservation tient
   **6 h au plus** après ce retour ; sans location dans ce délai, elle tombe et le film est libre pour tous.
   **Une réservation n'est pas une location** : rien n'est loué ni payé automatiquement. **[R]**
4. **Administrer depuis la borne** : le compte administrateur ouvre directement un menu d'administration (sans code),
   qui reprend celui de la télé du canapé, adapté à l'écran de la borne et à son style. C'est là que Rusmir valide
   les commandes. **[R]**

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Les quatre fonctions ci-dessus, sur la borne (téléphone et PC). **[R]**
- Une notification sur le téléphone pour : film commandé disponible, film réservé revenu. **[R]**
- Ce qui est prévenu par notification se voit **aussi** dans la borne à la visite suivante : la notification peut
  être refusée, et sur iPhone elle n'existe que pour le site ajouté à l'écran d'accueil. **[C]**

**Non-objectifs**
- Pas de refonte du Minitel ni de la télé du canapé : ils gardent leurs écrans. Le Minitel profite seulement du
  changement de règle « plusieurs demandeurs par film » (§ 4.4), qui est côté serveur. **[C]**
- Pas de « À voir plus tard » ni de « Réserver » dans le vidéoclub 3D pour l'instant (les données sont communes, un
  ajout ultérieur reste possible). **[C]**
- Pas d'e-mail ni de SMS. **[C]**

**Anti-objectifs**
- Une réservation qui bloque un exemplaire indéfiniment (personne ne loue, personne d'autre ne peut louer).
- Une notification qui arrive alors que le film n'est pas encore louable (accepté mais pas encore téléchargé).
- Un menu d'administration qui ne se manipule pas au doigt sur le téléphone (la télé du canapé est un tableau dense
  pensé pour le clavier).
- Débiter des crédits sans geste explicite du visiteur.

## 3. Approches envisagées

**Rusmir a validé l'ordre et le découpage le 30/11 (« ok go pour ce plan ») ; les choix techniques ci-dessous sont
les miens. [C]**

- **Notifications.** (a) *Web Push*, déjà présent : bibliothèque `web-push`, table `push_subscriptions`, clés VAPID,
  le service worker reçoit `push` et gère le clic. Il ne manque que l'abonnement (le code existe dans `VHSPlayer`
  mais n'a aucun appelant) et des cibles de clic. (b) Notifications seulement dans la page : ne prévient personne qui
  n'est pas sur le site — contraire à la demande. (c) E-mail : nouveau service, données personnelles en plus.
  **Retenu : (a), avec l'avis dans la borne en complément (§ 4.3).**
- **Échéances des réservations (6 h).** (a) Calcul paresseux : l'échéance est une date en base, tout le code qui
  compte les exemplaires la compare à l'heure courante ; le passage de nettoyage existant (toutes les 5 min,
  `lib/cleanup.ts`) fait avancer la file et envoie les notifications. (b) Une minuterie par réservation en mémoire :
  perdue au redémarrage du serveur. **Retenu : (a)** — un exemplaire ne reste jamais bloqué même si le passage est en
  retard, et un redémarrage ne perd rien.
- **Menu d'administration.** (a) Écran neuf de la borne qui appelle les routes `/api/admin/*` existantes. (b) Monter
  le composant `TVTerminal` dans la borne : style et ergonomie de télé, 1 371 lignes, contraire à « adapter à la
  borne ». **Retenu : (a).**

## 4. Les notifications (livraison 1)

### 4.1 S'abonner **[C]**
- La borne ne demande **jamais** la permission à l'arrivée. Elle la demande au moment où elle sert : juste après
  « Commander » ou « Réserver », avec une phrase qui dit pourquoi (« Pour être prévenu sur ce téléphone quand le film
  arrive »), puis la demande du navigateur. Refus : rien de plus, l'avis dans la borne suffit.
- Sur iPhone/iPad hors écran d'accueil, la demande n'est pas possible : la borne dit à la place comment ajouter Zone
  Club à l'écran d'accueil (une phrase, une fois), sans bloquer la commande ou la réservation.
- « Mon compte » porte une ligne « Notifications : activées / désactivées » avec un bouton pour (ré)activer.
- Un abonnement est lié au compte connecté (table existante). Tant que la permission est accordée, la borne
  renvoie son abonnement au serveur à chaque connexion et à chaque ouverture avec un compte connecté : sur un
  appareil partagé, il suit donc le compte en cours (le serveur le réattribue déjà par `endpoint`). À la
  déconnexion, la borne envoie son `endpoint` à une route de désabonnement **avant** de fermer la session.

### 4.2 Envoyer et ouvrir **[C]**
- Charge utile : `{ title, body, data: { kind, filmId } }`, `kind` ∈ `commande-dispo`, `commande-refusee`,
  `reservation-prete`, `cast-fin` (l'existant).
- Le clic ouvre la borne **sur la fiche du film** : nouvelle adresse profonde `/?film=<id>`, lue au chargement comme
  `?castEnded=` dans `App.tsx`, qui mène à la borne (téléphone ou PC) même si le visiteur était dans le vidéoclub
  3D, puis ouvre la fiche. Non connecté : la fiche s'ouvre quand même, ses boutons demandent la connexion comme
  aujourd'hui. `cast-fin` garde son comportement.
- Corriger au passage l'icône des notifications : le service worker vise `/icon-192.png`, le fichier est
  `/icons/icon-192.png`.

### 4.3 L'avis dans la borne **[C]**
À l'arrivée sur la borne (comme la proposition de retour), un avis unique par événement non encore vu :
« Votre film commandé est arrivé : *Titre* » → « Voir la fiche » ; « *Titre* est revenu, il vous est réservé jusqu'à
21 h 40 » → « Louer » / « Plus tard ». Un événement vu dans la borne ne revient pas.

Stockage **côté serveur** (le même compte ouvre la borne sur le téléphone et sur le PC) : une table des avis
(utilisateur, sorte, film, créé le, vu le). Un avis est créé au même moment que la notification, qu'elle parte ou non
(pas d'abonnement, pas de clés) ; il est marqué vu **dès qu'il s'affiche** dans la borne, quel que soit le bouton
choisi. La notification et l'avis sont donc un seul événement, montré de deux façons.

### 4.4 Préalable de production
Les clés VAPID (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`) ne sont pas dans le `.env`
du worktree ; leur présence en production est **à vérifier avec la personne qui déploie** (sans lire les valeurs).
Sans elles, l'envoi ne fait rien (comportement actuel de `lib/push.ts`) et seul l'avis dans la borne fonctionne.

## 5. Commander un film absent (livraison 2)

### 5.1 Côté visiteur
- Dans la recherche de la borne, sous les résultats du catalogue (et à la place de « Aucun film ne correspond ») :
  « Il n'y est pas ? Le commander ». **[C]** Ce lien ouvre une recherche dans TMDB (la base de films que le site
  utilise déjà ; le Minitel fait de même), avec le texte déjà tapé. **[R pour le principe, C pour le lieu]**
- Résultats : affiche, titre, année ; six au plus (comme le Minitel). Un film déjà au catalogue renvoie vers sa fiche ;
  un film déjà commandé (par n'importe qui) affiche « Déjà commandé — me prévenir aussi ». **[C]**
- « Commander » → confirmation → envoi → proposition de notification (§ 4.1). Il faut être connecté ; la commande ne
  coûte aucun crédit. **[C]**
- Limite : 5 commandes en attente par compte, **sauf pour les administrateurs**, qui n'ont pas de limite. **[R, 30/11]**

### 5.2 Plusieurs demandeurs par film **[C]**
Aujourd'hui une seule personne peut demander un film (`film_requests.tmdb_id` est unique) ; la seconde reçoit « déjà
demandé » et ne serait jamais prévenue. On garde une ligne par film dans `film_requests` et on ajoute une table des
demandeurs (`film_request_users` : demande, utilisateur, date, prévenu le). Le premier demandeur y est inscrit aussi.
Migration en une transaction, par `PRAGMA user_version` comme la migration des exemplaires (`lib/db.ts`). Elle
inscrit le demandeur de chaque demande existante, avec « prévenu le » **déjà rempli** pour les demandes refusées et
pour celles dont le film est déjà disponible : aucune notification parasite à d'anciens demandeurs.

**Pas de nouvelle valeur de `film_requests.status`** (le Minitel, la télé et `/admin` lisent `pending | approved |
rejected | added`). L'état montré au visiteur se **déduit** : `pending` → *En attente* ; `approved` ou `added` avec un
film pas encore disponible → *Acceptée, en préparation* ; film disponible (`films.is_available = 1`, retrouvé par
`tmdb_id`) → *Disponible* ; `rejected` → *Refusée*.

### 5.3 Côté administrateur (voir § 7)
« Accepter » une demande = ajouter le film au catalogue **et** lancer son téléchargement, en un geste (aujourd'hui ce
sont deux écrans de la télé). Si le téléchargement ne part pas (Radarr injoignable), le film reste ajouté et l'écran
le dit, avec « Relancer le téléchargement ». **[C]** « Refuser » demande la raison du refus, envoyée au(x)
demandeur(s) (§ 5.4). **[R, 30/11]**

### 5.4 Prévenir **[R pour le principe, C pour le moment]**
- **Disponible** : une seule fonction « prévenir les demandeurs de ce film », appelée **partout où un film devient
  visible** : à la fin de la préparation (`processFilm`, `lib/media/process-film.ts`, au passage `is_available = 1`)
  et quand un administrateur rend un film visible à la main. Elle cherche les demandeurs par `tmdb_id`, quel que soit
  le chemin d'entrée du film (borne, télé, Minitel, `/admin`, film déjà au catalogue mais invisible), et ne prévient
  que ceux dont « prévenu le » est vide, puis le remplit : un retraitement du film ne renvoie rien. Pas au moment de
  l'acceptation : le film n'est alors pas louable.
- **Refusée** : notification « *Titre* ne viendra pas », **avec la raison**. **[R, 30/11]** Le refus dans le menu
  d'administration ouvre un champ « Raison du refus » à remplir avant de confirmer (obligatoire **[C]**) ; la raison
  est aussi montrée dans « Mes commandes ».
- Accepter ou refuser vaut pour **tous** les demandeurs du film à la fois ; la note de refus est la même pour tous. **[C]**

### 5.5 Dans « Mon compte » **[R]**
Une section « Mes commandes » : titre, affiche, état — *En attente*, *Acceptée, en préparation*, *Disponible*
(bouton vers la fiche, d'où l'on loue), *Refusée* (avec la note). Une commande disponible ou refusée disparaît de la
liste au bout de 30 jours. **[C]**

## 6. À voir plus tard (livraison 3)

- Sur la fiche d'un film de la borne, un bouton bascule « À voir plus tard » / « Dans ma liste ». **[R pour la
  fonction, C pour la forme]** Connexion requise.
- « Mon compte » : section « À voir plus tard », la plus récente en haut ; un appui ouvre la fiche ; on retire un film
  depuis la fiche ou par un bouton dans la liste. **[C]**
- Un film loué puis rendu **reste** dans la liste (le visiteur la vide lui-même) ; un film retiré du catalogue
  (`is_available = 0`) y apparaît grisé, « plus disponible ». **[C]**
- Table `watchlist` (utilisateur, film, date), unique par couple. Pas de limite de taille. **[C]**

## 7. Le menu d'administration de la borne (livraison 2)

### 7.1 Accès **[R]**
Un **onglet « Administration » dans « Mon compte »**, qui mène à une page dédiée, réservée aux deux administrateurs
(comptes `users.is_admin`), sans code à taper. **[R, 30/11]** Les routes restent protégées côté serveur comme
aujourd'hui (`is_admin` vérifié par chaque route `/api/admin/*`). Un compte non administrateur ne voit pas l'onglet.

### 7.2 Contenu — repris de la télé du canapé **[R]**, mis en page pour la borne **[C]**
1. **Tableau de bord** : membres, films disponibles / total, locations en cours, demandes en attente (avec pastille).
2. **Demandes** : une carte par film demandé (affiche, titre, année, nombre de demandeurs, date de la première
   demande) ; « Accepter » / « Refuser » valent pour tous ses demandeurs (§ 5.3, § 5.4).
3. **Films** : recherche par titre et filtres (rayon, état de préparation, visible ou non) ; un appui ouvre une fiche
   d'administration du film avec de grands boutons : rayon (liste), nouveauté (bascule), visible (bascule),
   télécharger / relancer, état de préparation (en attente, téléchargement, conversion avec pourcentage, erreur avec
   message). L'état se rafraîchit pendant que l'écran est ouvert, comme sur la télé.
4. **Ajouter un film** : par la même recherche TMDB que les visiteurs, plutôt que par numéro TMDB ; l'ajout lance le
   téléchargement (même règle que « Accepter »).
- Les statistiques détaillées de la télé (films par rayon, locations récentes, films les plus loués) restent sur la
  télé et sur `/admin`. **[C]**
- Style : celui de la borne (écran LCD, polices et boutons de la borne, tailles minimales `KIOSK_MIN_PX`). **[R]**

## 8. Réserver un film loué (livraison 4)

### 8.1 Les règles **[R]**
- Réserver ne loue rien et ne coûte rien. Prévenu au retour du film, le visiteur a **6 h** pour le louer lui-même.
- Passé ce délai sans location, la réservation tombe ; le film est libre pour tout visiteur.

### 8.2 Ce que j'ai ajouté **[C]**
- **Quand peut-on réserver ?** Quand **aucun exemplaire n'est libre pour soi** : tous loués, ou les seuls libres sont
  tenus pour d'autres membres de la file. Le bouton « Réserver » remplace alors l'état « plus d'exemplaire » de la
  fiche, et l'on entre en fin de file. Pas pour un film qu'on a soi-même en location, ni deux fois le même film.
- **File d'attente** : plusieurs visiteurs peuvent réserver le même film ; ils sont servis dans l'ordre. Quand un
  exemplaire revient (retour, ou fin de location), le premier de la file le tient pendant 6 h et il est prévenu ; s'il
  ne loue pas, le suivant le tient à son tour 6 h, et ainsi de suite ; file vide → exemplaire libre. (Proposé à
  Rusmir le 30/11 sans réponse explicite ; retenu avec son « ok go ».)
- **Un exemplaire tenu ne se loue pas par les autres** : exemplaires libres = stock − locations actives −
  réservations tenues (non échues). Le visiteur qui tient le film le loue normalement (crédits, confirmation) ; sa
  réservation passe alors à « utilisée ».
- **Plusieurs exemplaires** : avec 2 exemplaires et 3 personnes en file, chaque retour sert la personne suivante.
- **Annuler** : à tout moment, depuis la fiche ou « Mon compte » ; si l'on tenait un exemplaire, il passe au suivant.
- **Limite** : 3 réservations en cours par compte, **sauf pour les administrateurs**. **[R, 30/11]**
- **Stock modifié par l'administrateur** (2 → 1 ou 1 → 2) : la règle de calcul ci-dessus suffit ; un exemplaire
  ajouté sert la file.

### 8.3 Le mécanisme **[C]**
- Table `reservations` : film, utilisateur, créée le, état (`en-file`, `tenue`, `utilisee`, `tombee`, `annulee`),
  tenue jusqu'à, prévenue le.
- **Avancer la file** est une fonction unique, appelée : juste après un retour (`returnFilm`), à chaque passage du
  nettoyage (fins de location et échéances de 6 h), après une annulation, après une baisse de stock. Elle s'exécute
  dans une transaction pour qu'un exemplaire ne soit jamais donné à deux personnes.
- **Les 6 h partent du moment où l'exemplaire est donné** à la personne (quand la fonction d'avancement la fait
  passer à `tenue` et la prévient), pas de l'échéance du précédent : chacun a ses 6 h pleines, et l'heure affichée
  (« jusqu'à 21 h 40 ») est exactement « tenue jusqu'à ».
- Une réservation `tenue` dont l'échéance est passée est **traitée comme tombée partout**, même avant le passage du
  nettoyage : l'exemplaire n'est donc jamais bloqué plus de 6 h. La notification du suivant peut, elle, attendre le
  passage suivant (5 min au plus).
- `rentFilm` et `getFilmRentalStatus` comptent les réservations tenues ; `rentFilm` refuse avec un message clair
  (« réservé pour un autre membre jusqu'à 21 h 40 ») quand le seul exemplaire libre est tenu par un autre.

### 8.4 Ce qu'on voit **[C]**
- **Fiche, tous les exemplaires loués** : lignes d'exemplaires (« Exemplaire 1 : loué jusqu'à … ») + bouton
  « Réserver ». Après réservation : « Vous êtes 2e dans la file » + « Annuler ma réservation ».
- **Fiche, exemplaire tenu pour moi** : « Réservé pour vous jusqu'à 21 h 40 » + « Louer » (prix).
- **Fiche, exemplaire tenu pour un autre** : la ligne d'exemplaire dit « réservé jusqu'à 21 h 40 ».
- **Mon compte** : section « Mes réservations » : titre, rang dans la file ou « à louer avant 21 h 40 ».

## 9. Contraintes

- Tests : `node --test`, base de la suite à 9 échecs connus ; chaque règle du serveur (file, échéance, stock,
  plusieurs demandeurs, notification à la fin de la préparation) a ses tests de domaine ; parcours de la borne
  vérifiés dans un vrai Chrome (`tests/e2e/`).
- Migrations idempotentes, en transaction, sans toucher aux données existantes (comme la migration des exemplaires).
- Budget de taille des fichiers (≤ 1 000 lignes) : nouveaux écrans dans leurs propres fichiers ; `KioskView.tsx`
  (1 127 lignes, déjà en exception) ne doit pas grossir de plus que le branchement.
- Le serveur de production se déploie après sauvegarde de `zone.db` (migrations).
- Port 3000 interdit ; serveurs du worktree sur 3002/3003.
- Textes de la borne en français, phrases complètes, capitales gérées par la feuille de style.

## 10. Livraisons

1. **Notifications** : abonnement dans la borne, ligne dans « Mon compte », cibles de clic, icône, avis dans la borne
   (mécanique générale, branchée sur un premier événement de test). Vérifiée sur le Pixel 9a.
2. **Commander + menu d'administration** : recherche TMDB, plusieurs demandeurs, « Mes commandes », menu admin,
   « Accepter » qui ajoute et télécharge, notification à la fin de la préparation.
3. **À voir plus tard.**
4. **Réserver.**

Chaque livraison passe par images d'écran montrées à Rusmir avant d'être poussée, et sa propre PR.

## 11. Laissé au constructeur
- Noms des tables, colonnes, routes et composants ; découpage des fichiers.
- Forme exacte des cartes et boutons, dans le style existant de la borne.
- Formulations secondaires (messages d'erreur), dans le ton des textes existants.

## 12. Réponses de Rusmir du 30/11
1. Limites 5 commandes en attente / 3 réservations en cours : oui, **sauf pour les administrateurs**.
2. Refus d'une commande : **oui, notification avec la raison**, et un champ pour l'écrire côté administrateur.
3. Administration : **un onglet dans « Mon compte », avec une page dédiée réservée aux deux administrateurs**.
