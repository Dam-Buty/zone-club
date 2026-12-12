# Borne 24/7 — à court de crédits : les astuces, le Hess Quizz et le coup de pouce — document de conception

- **Date** : 11/12/2026
- **Statut** : relu par un constructeur neuf le 11/12 (cinq questions, tranchées par Claude et intégrées : §§ 7.4,
  7.6, 8, 12) ; **validé par Rusmir le 12/12**, avec deux corrections intégrées : le quiz n'apparaît qu'à zéro
  crédit, et il s'appelle « Le Hess Quizz » (§ 13)
- **Base** : `origin/main` = `d6703e6` (PR #78). Branche `feat/borne-quiz-credits`, worktree
  `../video-club-webgpu-commandes` (réutilisé : la branche des commandes est fusionnée ; serveurs sur 3004/3005).
- **Documents voisins** : `2026-11-20-credits-au-moment-de-l-action-design.md` (§ 5.5 le bonus de la semaine,
  § 5.6 le « Mode d'emploi »), `2026-11-26-borne-retour-k7-design.md` (rembobiner, rendre),
  `2026-11-17-borne-mon-compte-design.md` (§ 6 la critique).

Chaque décision porte sa provenance : **[R]** = dite ou validée par Rusmir, **[C]** = choix de Claude, à vérifier à la
relecture.

## 1. Intention

Rusmir, 10/12/2026 : « lorsque j'arrive à zéro crédit sur mon compte via la borne, comment faire une demande de crédit
supplémentaire ? pour le moment aucun mécanisme n'est présent ». Puis : « l'idée est de limiter les abus mais pas
laisser le visiteur sans crédit ». La borne doit d'abord donner des astuces (rembobiner, rendre le film sous 8 h,
écrire une critique), puis offrir un moyen de « récupérer facilement un ou deux crédits » quand on tombe à zéro. **[R]**

Trois pistes lui ont été soumises le 10/12 : une avance remboursée sur les gains suivants (« pas convaincu »), un
crédit gratuit par jour (« un peu trop simple ») et un quiz de cinéma, retenu, « à travailler en fonction du profil :
on doit pouvoir exploiter les locations passées pour rendre ceci un peu plus fun ». Parmi les sortes de questions
proposées, il a choisi les questions **« Souvenir »**, sur les films que le visiteur a regardés. **[R]**

Le chantier comprend donc trois choses, plus une règle commune :

1. **Les astuces personnalisées** : seulement ce que ce visiteur peut faire tout de suite pour regagner un crédit.
2. **Le Hess Quizz** : des questions sur les films qu'il a regardés ou critiqués ; une bonne réponse rapporte 1 crédit.
3. **Le coup de pouce du débutant** : pour le visiteur qui n'a encore rien regardé ni critiqué, 2 crédits offerts une
   seule fois, avec une phrase de Michel écrite par Rusmir.
4. **Un plafond commun** : les crédits offerts par le quiz et par Michel, le gérant du vidéoclub 3D, ne dépassent pas
   2 par jour. **[R]**

## 2. Ce que le code fait aujourd'hui (lu le 11/12/2026)

- **À court de crédits sur la borne.** `rentAction` rend `'insufficient'` quand le solde est sous le prix du film.
  `KioskAction.tsx:236-262` relit alors le bonus de la semaine et affiche `insufficientText`
  (`kiosk-account-logic.ts:39-47`) : « Crédits insuffisants — Ce film coûte N crédit(s). Vous en avez X. » Si le bonus
  attend et suffit à payer le film, un bouton « Recevoir N crédits » le donne puis enchaîne sur la confirmation de la
  location ; sinon le message n'a qu'un bouton « Fermer ». Le message est un avis à deux boutons au plus
  (`KioskNoticeSpec`).
- **Le « Mode d'emploi » et son entrée « Comment en gagner »** (document du 20/11, § 5.6) n'ont jamais été construits :
  aucune de ces deux chaînes n'existe dans `src/`.
- **Les gains existants**, inchangés par ce chantier :
  - rembobiner : +1, sur une location vue à 80 % ou plus, une fois par location, depuis « Mon compte » ;
  - rendre la K7 dans les 8 h qui suivent la location : +1 (`EARLY_RETURN_HOURS`, `src/utils/rental-rules.ts`) ;
  - écrire une critique : +1, si la location est vue à 80 % et que 80 % de la durée du film s'est écoulée depuis son
    lancement (`lib/review-eligibility.ts`) ;
  - le bonus de la semaine : `min(3, 5 − solde)` si le solde est sous 5, une fois par semaine ISO (`lib/bonus.ts`).
- **Michel.** Son contexte (`lib/chat.ts:69-74`, écrit par Damien le 21/02) contient un « minigame » : à 0 ou 1 crédit,
  il donne 3 crédits ; à 2 ou 3, 2 crédits contre une anecdote plausible ; à 4 et plus, 1 crédit contre une anecdote
  obscure ; « une seule fois par conversation pour chaque palier ». Ce n'est qu'une consigne : l'outil `add_credits`
  (`lib/chat-tools.ts:119-135`) ajoute de 1 à 3 crédits sans aucun contrôle du serveur.
- **Un nouveau compte** reçoit 5 crédits (valeur par défaut de `users.credits` ; l'inscription, `lib/auth.ts:45`, ne
  la fixe pas).
- **Les données disponibles.** Pour chaque film : `actors` (JSON : `name` et `character`, dans l'ordre du générique),
  `directors`, `release_year`, `backdrop_url` (image tirée du film, TMDB), `aisle`, `title`. Dans la base locale, les
  315 films disponibles ont tous acteurs et réalisateurs, 314 une image. Une location rendue ou expirée reste dans
  `rentals` (`is_active = 0`) avec son `watch_progress` ; les critiques sont dans `reviews`.

## 3. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Un visiteur à court de crédits sur la borne voit toujours au moins un moyen d'en regagner. **[R]**
- Le moyen « facile » est un jeu, personnel et amusant, qui récompense le fait de regarder les films. **[R]**
- Les abus sont limités par le serveur, pas par des consignes. **[R]**

**Non-objectifs**
- La refonte de Michel (modèle interne, connaissance de tout le catalogue, outils TMDB) : chantier suivant, mis de côté
  par Rusmir le 11/12 (« on laisse Michel de côté pour le moment, on finit la borne »). Seul son outil `add_credits`
  change ici, pour le plafond commun (§ 9). **[R]**
- Aucun changement dans le vidéoclub 3D en dehors de Michel : sa fenêtre « crédits insuffisants » reste telle quelle. **[C]**
- Pas de modèle de langage dans le quiz (§ 4). Pas de classement, de score ni d'historique des réponses à l'écran. **[C]**
- Pas de quiz pour un visiteur sans compte : il ne peut pas louer de toute façon. **[C]**

**Anti-objectifs**
- Une ferme à crédits : plus de 2 crédits offerts par jour, une question qu'on peut retirer jusqu'à tomber sur une
  facile, une réponse lisible dans ce que reçoit le téléphone.
- Une question dont la « bonne réponse » est fausse ou ambiguë (deux choix identiques, un personnage sans nom).
- Une mauvaise réponse qui coûte quelque chose : elle ne fait rien perdre.
- Un visiteur bloqué sans aucune piste à l'écran.

## 4. Approches envisagées

Proposées le 10/12 ; **Rusmir a retenu la première le 11/12**. **[R]**

1. **Le serveur compose les questions à partir des données du catalogue**, sur des modèles de phrases. Réponses
   toujours justes (elles viennent des fiches), affichage immédiat, gratuit, testable, rien ne sort du serveur.
   Variété limitée à quelques sortes de questions. **Retenue.**
2. **Le modèle de langage de Michel écrit les questions** à partir du résumé : plus varié, mais peut se tromper ou
   inventer, ajoute une attente et un coût à chaque question.
3. **Mélange** : le serveur fabrique la question, le modèle la reformule dans le ton de Michel. Gain de ton, mais
   attente, coût et risque qu'une reformulation change le sens.

Plus tard, une fois Michel refondu, il pourra poser lui-même les questions composées par le serveur. **[R]**

## 5. Quand et où le visiteur voit tout cela

### 5.1 Le seuil : zéro crédit **[R]**

Le quiz et le coup de pouce ne s'ouvrent que lorsque le solde est **à zéro** (Rusmir, 12/12 : « le quiz n'apparaît
qu'à zéro crédit »). Le serveur le vérifie lui-même.

Conséquences **[C]** :
- À 1 crédit devant une nouveauté (2 crédits), « Crédits insuffisants » montre le bonus et les astuces, pas le quiz :
  le visiteur peut encore louer un film à 1 crédit.
- Une bonne réponse fait passer le solde à 1 : le quiz se ferme. Il se rouvre quand le visiteur retombe à zéro, dans
  la limite de 2 crédits offerts et de 3 questions par jour. Une mauvaise réponse laisse le solde à zéro : la question
  suivante reste possible.

### 5.2 Le panneau « Crédits insuffisants » **[C]**

Il remplace l'avis à deux boutons actuel, qui ne peut pas porter une liste. Il garde son titre et sa première phrase,
puis montre, dans cet ordre, seulement ce qui s'applique :

```
Crédits insuffisants
Ce film coûte 2 crédits. Vous en avez 0.

Votre bonus de la semaine vous en offre 3.     [ Recevoir 3 crédits ]

Pour en regagner tout de suite :
  Rembobiner « Alien »                          [ +1 ]
  Rendre « Heat » avant 21 h 40                 [ +1 ]
  Écrire votre critique de « Ran »              [ +1 ]

Le Hess Quizz : +1 crédit par bonne réponse
encore 3 questions aujourd'hui                 [ Jouer ]

                                               [ Fermer ]
```

- Le bonus de la semaine garde son comportement actuel : reçu, la borne enchaîne sur la confirmation de la location
  s'il suffit.
- Chaque astuce mène là où le geste se fait (« Mon compte » pour rembobiner et rendre, l'écriture de la critique pour
  la critique). Les titres de la maquette sont inventés.
- À la place du quiz, selon le cas : le coup de pouce du débutant (§ 8), ou une ligne qui dit pourquoi le quiz n'est
  pas ouvert (plafond du jour atteint, plus de question aujourd'hui), avec ce qui reste possible.
- Un crédit gagné ici (bonus, quiz, coup de pouce) qui suffit à payer le film enchaîne sur la confirmation de la
  location, comme le bonus aujourd'hui.

### 5.3 « Mon compte » **[C]**

Sous la ligne « Bonus de la semaine », une ligne « Le Hess Quizz », présente quand le solde est à zéro (§ 5.1), avec le nombre de questions restantes et le bouton « Jouer » ; ou la ligne du coup de pouce, quand il
s'applique. Rusmir l'a demandé le 20/11 pour le bonus : on doit pouvoir récupérer ses crédits depuis son compte, pas
seulement quand un message apparaît.

## 6. Les astuces **[R pour la liste, C pour le détail]**

Trois astuces, chacune affichée seulement si elle rapporte un crédit **maintenant** :

| Astuce | Condition (règles existantes) | Texte proposé |
|---|---|---|
| Rembobiner | location en cours vue à 80 % et pas encore rembobinée (`canRewind`) | « Rembobiner « X » » |
| Rendre | location en cours dans ses 8 h (`isEarlyReturn`) | « Rendre « X » avant HH h MM » (heure de Paris) |
| Critique | critique permise et pas encore écrite (état `possible`) | « Écrire votre critique de « X » » |

Une astuce par film et par geste ; plusieurs films peuvent donner plusieurs lignes. Une critique « possible à partir
du … » n'est pas une astuce : elle ne rapporte rien tout de suite. La liste se calcule dans la borne, par une fonction
pure, à partir des données que la borne a déjà (locations, états de critique).

## 7. Le Hess Quizz

### 7.1 Les films interrogés **[R]**

Les films que le visiteur a **regardés à 80 % ou plus** (n'importe laquelle de ses locations, en cours ou finie) **et
ceux qu'il a critiqués**. Un même film ne revient pas deux fois de suite. Un film retiré du catalogue reste
interrogeable : ses données sont toujours en base. **[C pour ce dernier point]**

### 7.2 Les sortes de questions **[R]**

1. **Le personnage** : « Dans « Django Unchained », qui joue Calvin J. Candie ? » — quatre acteurs.
2. **L'acteur** : « Dans « Django Unchained », quel personnage joue Leonardo DiCaprio ? » — quatre personnages.
3. **L'image** : un détail de l'image du film, recadré ; « De quel film est cette image ? » — quatre titres. Le titre
   n'apparaît évidemment pas dans la question.
4. **Le réalisateur** : « Qui a réalisé « Django Unchained » ? » — quatre réalisateurs.
5. **L'année** : « En quelle année est sorti « Django Unchained » ? » — quatre années.

Le serveur tire le film, puis une sorte de question possible pour ce film (une sorte dont les données manquent ou ne
donnent pas quatre choix distincts est écartée). **[C]**

### 7.3 Les mauvaises réponses **[C]**

- Personnage et acteur : d'autres membres du générique du **même film**, pris parmi les premiers rôles, avec un nom
  et un personnage renseignés.
- Image : d'autres films interrogeables du visiteur, complétés par des films du **même rayon**.
- Réalisateur : réalisateurs d'autres films du même rayon.
- Année : des années voisines de la vraie, jamais dans le futur.
- Toujours quatre choix, tous différents (comparés sans tenir compte des majuscules et des accents), la bonne réponse
  à une place tirée au hasard.

### 7.4 Le déroulé et l'écran **[C]**

```
LE HESS QUIZZ                              ⏱ 20 s
Vous avez regardé « Django Unchained ».
Qui joue Calvin J. Candie ?

  [ Jamie Foxx ]          [ Christoph Waltz ]
  [ Leonardo DiCaprio ]   [ Samuel L. Jackson ]

Bonne réponse : +1 crédit · encore 2 questions aujourd'hui
```

- Un compte à rebours de 20 secondes, visible ; avec « moins de mouvement » demandé, le chiffre seul, sans animation.
- Après la réponse : « Bonne réponse ! +1 crédit », ou « Raté : c'était Leonardo DiCaprio. », ou « Temps écoulé :
  c'était Leonardo DiCaprio. » La bonne réponse est mise en évidence ; pour une question d'image, l'image entière
  apparaît avec le titre.
- Puis : « Question suivante » seulement si le serveur dit qu'il peut en poser une autre (§ 7.6) ; « Louer « X » » si
  le visiteur venait d'une location et peut maintenant la payer ; « Fermer ».
- Le compteur « encore N questions aujourd'hui » vaut 3 moins les questions déjà posées. Les 3 questions bornent les
  essais (les erreurs) ; les 2 crédits bornent les gains de la journée. Le quiz se ferme dès que le solde quitte zéro
  (§ 5.1) ; quand le plafond est atteint, la borne dit « Vous avez gagné vos 2 crédits du jour. Revenez demain. » **[C]**
- Le nom « Le Hess Quizz » est celui de Rusmir **[R]** ; les phrases de cette section sont des propositions **[C]**.

### 7.5 Les règles **[R]** (proposées le 10/12, non contestées)

- Le quiz n'est ouvert qu'à zéro crédit (§ 5.1).
- Une bonne réponse rapporte **1 crédit** ; au plus **2 crédits offerts par jour** (plafond commun, § 9) et **3
  questions par jour**.
- **20 secondes** pour répondre.
- La bonne réponse reste sur le serveur.
- Après une erreur, la borne montre la bonne réponse.

### 7.6 Ce que le serveur garantit **[C]**

- Une seule question ouverte à la fois par visiteur. En demander une alors qu'une est ouverte rend **la même**
  question : on ne peut pas en tirer une autre jusqu'à tomber sur une facile.
- Une question compte dans les 3 du jour **dès qu'elle est posée**, qu'on y réponde ou non.
- Une question ouverte dont le délai est passé sans réponse (écran fermé, réseau perdu) est close en « temps écoulé »
  à la demande suivante : la borne montre alors son résultat (la bonne réponse), puis propose la suivante s'il en
  reste. Le visiteur n'est jamais bloqué sur une question périmée ; il ne perd que l'essai qu'il a laissé passer.
- Le seuil (§ 5.1), le plafond et les 3 questions sont vérifiés **au moment de poser** une question. Une question
  posée légitimement crédite sa bonne réponse même si le solde a franchi le seuil entre-temps (bonus, rembobinage) ;
  seul le plafond du jour est revérifié à la réponse (point ci-dessous). Chaque réponse du serveur dit si une
  question suivante est possible, et pourquoi sinon (seuil franchi, plafond atteint, plus de question).
- Le téléphone reçoit l'énoncé et les quatre choix, jamais l'indice de la bonne réponse, ni pour l'image l'adresse
  d'origine ou l'image entière avant la réponse : l'image recadrée est servie par une adresse propre à la question,
  réservée à son visiteur, sans cache.
- Le délai est vérifié par le serveur : 20 s plus une marge de 5 s pour le réseau ; une réponse arrivée après est
  traitée comme « temps écoulé ».
- La réponse, le crédit et le registre (§ 9) s'écrivent dans une même transaction ; un double appui ne crédite qu'une
  fois et rend le même résultat.
- « Par jour » = jour civil de Paris.
- Si le plafond a été atteint entre la question et la réponse (Michel entre-temps), une bonne réponse ne crédite pas,
  et le message le dit.

## 8. Le coup de pouce du débutant **[R pour le texte et le montant, C pour les conditions]**

Pour le visiteur à zéro crédit (§ 5.1) qui n'a **aucun film interrogeable** (rien regardé à 80 %, rien critiqué) : à
la place du quiz, ce texte, mot pour mot **[R]** :

```
« T'as cramé tous tes crédits sans regarder un seul film jusqu'au bout ?
  Tiens, j'te file 2 crédits, va louer ton film. Tu me fais de la peine. »
                                                            — Michel

                    [ Merci Michel  (+2 crédits) ]
```

- **2 crédits**, versés par l'appui sur le bouton (pas d'office), **une seule fois dans la vie du compte**. **[R pour
  le montant, C pour le reste]**
- Il ne compte pas dans le plafond quotidien du § 9 : c'est un don unique, à part. **[C]**
- S'il a déjà été reçu et que le visiteur retombe sans film interrogeable : seulement les astuces et le bonus de la
  semaine. **[C]**
- Tout se recalcule à chaque ouverture du panneau : un visiteur qui a reçu le coup de pouce puis regarde un film
  jusqu'au bout passe au quiz la fois suivante. Le « déjà reçu » se lit dans le registre (§ 9), indépendamment des
  films interrogeables. **[C]**
- Le tutoiement et la signature : le reste de la borne vouvoie ; la signature de Michel, qui tutoie tout le monde dans
  le vidéoclub 3D, explique le changement de ton. **[C]**

## 9. Le registre des crédits offerts, et Michel **[R pour le plafond commun, C pour le mécanisme]**

- Une table de registre : une ligne par don, avec le visiteur, la source (`quiz`, `michel`, `debutant`), le montant,
  la date et le jour de Paris.
- **Plafond commun** : la somme des dons `quiz` et `michel` d'un visiteur sur un jour de Paris ne dépasse pas **2**.
  Le don `debutant` n'existe qu'une fois par compte. Les gains d'action (rembobiner, rendre, critique, bonus de la
  semaine) n'entrent pas dans le registre.
- **Michel** : `add_credits` passe par le registre. Il donne au plus ce qui reste du plafond du jour ; s'il ne reste
  rien, l'outil répond qu'il refuse, et le contexte de Michel gagne une ligne pour qu'il le dise dans son personnage
  (« J'ai déjà été généreux aujourd'hui, reviens demain. »). Les paliers du « minigame » de Damien restent ; ils sont
  simplement bornés par le serveur. Le reste de Michel ne change pas (§ 3).

## 10. Contraintes

- Tests : `node --test`. Chaque règle du serveur (seuil, plafond, 3 questions, question unique ouverte, délai, double
  appui, coup de pouce unique, borne de Michel, absence de la réponse dans ce que reçoit le téléphone, choix tous
  différents) a ses tests de domaine sur base en mémoire, comme `tests/domain/reservations.test.mjs`. Les textes et
  les astuces, par des fonctions pures testées. Le parcours de la borne, dans un vrai Chrome (`tests/e2e/`).
- Recadrage de l'image côté serveur avec `sharp` (présent dans les dépendances, `^0.35.4`) : vérifier qu'il se charge
  dans le build autonome et dans l'image Docker de production.
- Images de TMDB uniquement par le cache existant (`app/api/poster`, `.poster-cache`) ; aucune autre donnée ne sort du
  serveur.
- Migrations idempotentes, sans toucher aux données existantes ; sauvegarde de `zone.db` avant le déploiement.
- Jamais d'attribut `disabled` ; boutons d'au moins 48 px ; textes en français, phrases complètes.
- Budget de taille des fichiers (≤ 1 000 lignes) : nouveaux écrans dans leurs propres fichiers ; `KioskView.tsx` ne
  grossit que du branchement.
- Ports 3004/3005 pour ce worktree ; jamais 3000.
- Captures montrées à Rusmir avant de pousser.

## 11. Livraison

Une seule livraison et une seule PR : le serveur (registre, quiz, coup de pouce, borne de Michel) puis la borne (le
panneau « Crédits insuffisants », les astuces, l'écran du quiz, la ligne de « Mon compte »). **[C]**

## 12. Laissé au constructeur

- Noms des tables, colonnes, routes, composants ; découpage des fichiers.
- Vérifier que les données des astuces (locations avec leur progression et leur rembobinage, états de critique) sont
  chargées dans la borne au moment où « Crédits insuffisants » s'ouvre depuis une fiche, et pas seulement dans « Mon
  compte » ; sinon, les charger avant d'ouvrir le panneau.
- Le tirage exact (film, sorte de question, place de la bonne réponse) et l'écart des années proposées.
- Le cadrage du détail de l'image : assez grand pour être reconnaissable, assez petit pour ne pas donner la réponse ;
  à régler à l'œil sur quelques films, captures à l'appui. Une image qui montre le titre du film ne doit pas servir.
- Forme exacte des boutons et du compte à rebours, dans le style existant de la borne.
- Formulations secondaires (erreurs, cas rares), dans le ton des textes existants.

## 13. Réponses de Rusmir du 12/12

1. Seuil : **non**, « le quiz n'apparaît qu'à zéro crédit » (et non sous 2 crédits) : § 5.1 corrigé.
2. Le panneau « Crédits insuffisants » (bonus, astuces cliquables, quiz) : validé.
3. La ligne dans « Mon compte » : validée.
4. Les films retirés du catalogue restent interrogeables : validé.
5. Les mauvaises réponses tirées du même film ou du même rayon : validé (« c'est intelligent »).
6. Une question compte dès qu'elle est posée, pas de nouveau tirage, fermeture au plafond : validé.
7. Le coup de pouce hors plafond, par un bouton, signé Michel : validé.
8. Michel borné par le registre, une ligne dans son contexte, rien d'autre : validé.
9. Une seule livraison : validée.
10. Le nom : « le nom quiz club est un peu pourri », dire plutôt **« Le Hess Quizz »**. Les autres phrases restent
    des propositions.
