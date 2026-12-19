# Le sous-sol du vidéoclub : porte rouge, sas, monte-charge et cave vide — conception

Date : 19/12/2026. Demande de Rusmir du 18/12, conçue avec lui les 18 et 19/12. Branche `feat/sous-sol`, posée sur
`origin/main` = `b8bae15`.

## 1. Pourquoi

Rusmir veut une seconde pièce dans le vidéoclub 3D : **un sous-sol caché, « un peu la caverne d'Ali Baba »**. Le
joueur s'y déplacera et y interagira avec des objets, souvent des médias ; des meubles et des objets y seront posés
au fil du temps, **rien n'est figé**. On y entre par la porte rouge « PRIVÉE » du fond de la boutique, fermée par
un **digicode** ; plus tard, le code se gagnera par une **quête** à réussir.

Avant la quête, Rusmir veut **la pièce vide** et **son accès**. L'accès doit être un moment de jeu : derrière la
porte rouge, une petite pièce de 4 m², puis un **monte-charge à l'américaine** dans lequel **le joueur fait les
gestes lui-même** (décision du 19/12, option A) : il tire la grille en accordéon, abaisse le levier, et pendant la
descente il peut tourner la tête — les murs de la cage défilent, la cabine tremble, le plafond de la boutique
disparaît au-dessus. À l'arrivée, il rouvre la grille lui-même. Sur téléphone, chaque geste se fait d'un appui.

## 2. Buts, hors périmètre, à éviter

**Buts**
- La porte rouge porte un digicode. Le bon code l'ouvre ; un mauvais code est refusé, et ça se voit et s'entend.
- Derrière elle, un sas de 2 × 2 m (4 m²), et la cabine du monte-charge qui attend, grille ouverte.
- Le trajet complet, joué par le joueur, dans les deux sens : entrer, fermer la grille, abaisser le levier, regarder
  autour pendant le trajet, arriver, rouvrir la grille, sortir.
- Le sous-sol : même emprise que la boutique (9 × 8,5 m), **murs de brique brute, aucune fenêtre**. Vide de meubles,
  mais on s'y promène.
- Un sous-sol **prêt à recevoir des objets** : ajouter un meuble ou un objet interactif ne demande pas de retoucher
  la pièce (§ 7).
- PC (souris + clavier) et téléphone (Pixel 9a, portrait), comme la boutique.
- Aucune image gelée pendant le trajet ni à l'arrivée, sur le Pixel.

**Hors périmètre**
- La quête, et la façon dont un joueur obtient le code.
- Le contenu du sous-sol : meubles, médias, interactions avec eux. Seul le mécanisme qui permettra de les ajouter
  est dans ce chantier.
- Les visiteurs sans WebGPU : ils n'ont déjà pas le vidéoclub 3D (la borne leur reste), ils n'ont pas le sous-sol.
- Une autre sortie que le monte-charge. Un rechargement de la page ramène à la devanture, comme partout.

**À éviter**
- Un fondu au noir à la place du trajet, ou un trajet où le joueur ne fait que regarder.
- Un gel de l'image (compilation des matériaux) pendant le trajet ou à l'arrivée.
- Une impasse : en bas, le monte-charge est toujours là pour remonter ; un geste impossible le dit.
- Un `<button disabled>`, une zone d'appui sous 44 px sur téléphone.
- Des boîtes et des formes simples à la place de la bonne géométrie (règles 3D du dépôt) ; un aspect « décor de
  jeu bon marché ».
- Le code du digicode lisible dans le JavaScript du site.

## 3. Approches

Trois façons de construire le trajet ont été pesées le 19/12. Elles diffèrent surtout par ce qui tourne sur la carte
graphique du téléphone pendant le trajet.

- **1. Un seul monde continu.** Le sous-sol construit réellement sous la boutique, la cabine qui descend de l'une à
  l'autre dans la même scène. Écartée : les lumières des deux pièces s'additionneraient, or chaque matériau éclairé
  de three déroule toutes les lumières de la scène ; ajouter celles du sous-sol recompilerait toute la boutique à
  l'ouverture de la porte, plusieurs secondes de gel sur le Pixel.
- **2. La cabine reste, le décor autour change pendant le trajet — retenue par Rusmir (« go pour 2 », 19/12).** Un
  seul Canvas, trois décors : la boutique (avec le sas), la cage, le sous-sol. Une fois la boutique hors de vue, on
  ne la dessine plus, et on prépare le sous-sol pendant que seule la cage défile. Détail au § 6.
- **3. Le sous-sol en scène à part, comme la borne**, avec son propre Canvas, chargé à l'ouverture de la porte.
  Écartée : il faudrait passer d'une vue à l'autre au milieu de la descente, deux contextes WebGPU coexisteraient
  sur le téléphone, et un à-coup risquerait de tomber pile quand le joueur doit se croire dans la cabine.

## 4. Les lieux

Repère : celui de la boutique (`src/components/interior/constants.ts` : `ROOM_WIDTH` 9 en x, `ROOM_DEPTH` 8,5 en z,
`ROOM_HEIGHT` 2,8 ; mur du fond à z = −4,25). La porte rouge est aujourd'hui une boîte de 0,8 × 2 m posée contre le
mur du fond, en x = 3,45 (`Aisle.tsx`, « PORTE PRIVÉE »), avec l'écriteau « PRIVÉE » et trois affiches au-dessus ;
le mur derrière elle est un simple plan (`MergedWalls`), il n'y a rien de l'autre côté.

```
  vue de dessus (x vers la droite, z vers le bas = vers la vitrine)

             z = −8,45 ┌──────────────┐
                       │  cage du     │   la cabine monte et descend ici
                       │  monte-charge│
             z = −6,25 ├───[grille]───┤
                       │  sas  2×2 m  │
  ── mur du fond ──────┴──[porte]─────┴──  z = −4,25
                 x = 2,45   x = 3,45   x = 4,45
        BOUTIQUE (rez-de-chaussée)
```

- **Le sas** (proposition, mon choix) : 2 × 2 m derrière la porte rouge, centré sur elle (x de 2,45 à 4,45, z de
  −4,25 à −6,25). Brique brute déjà, une ampoule nue, la grille du monte-charge en face de la porte.
- **La cage** (mon choix) : dans le prolongement du sas, derrière lui. La cabine est un monte-charge industriel
  américain, assez grand pour un chariot (de l'ordre de 2 × 2,2 m, à caler sur les références), **ajourée** : parois
  en grillage ou en barreaux, pour que le joueur voie la brique, les poutres et les repères d'étage de la cage
  défiler. Une seule grille, celle de la cabine, en accordéon (ciseaux), sur sa face avant ; le palier n'a qu'une
  ouverture dans la brique (mon choix, à revoir si les références le demandent). Un levier de manœuvre dans la
  cabine, une ampoule sous cage au plafond.
- **En bas** (mon choix) : la cabine s'arrête au même endroit, grille du même côté. Elle donne sur **un palier de
  2 × 2 m sous le sas**, ouvert sur le sous-sol par une baie dans son mur du fond. Ainsi la cage reste derrière les
  deux pièces, comme dans un vrai bâtiment, et le joueur découvre la cave en passant la baie plutôt qu'en sortant de
  la cabine nez au mur.
- **Le sous-sol** : même emprise que la boutique, au-dessous d'elle. Murs de **brique brute**, aucune fenêtre. Mes
  propositions, à valider sur images : sol en béton brut, taché, un peu irrégulier ; plafond bas en dalle de béton
  avec quelques poutres et des tuyaux ; même hauteur sous plafond que la boutique (2,8 m, sous les poutres un peu
  moins). **Peu de lumière** : des ampoules nues au bout de leur fil, une ou deux baladeuses de chantier, des coins
  qui restent sombres, pour que les objets de la caverne ressortent quand ils arriveront.
- **Profondeur fictive** : comme la cage est un décor à part (§ 6), la course de la cabine n'a pas besoin d'être
  réelle ; elle se règle sur la durée du trajet (§ 5.4).

## 5. Le parcours du joueur

### 5.1 Le digicode

- Un boîtier à touches est fixé au mur, à droite de la porte rouge (à hauteur de main, un voyant). Viser le
  boîtier et appuyer (E, clic, ou appui sur téléphone) rapproche la vue du clavier : déplacement coupé, comme pour
  les autres interactions rapprochées.
- Le joueur tape le code sur les touches du boîtier (souris ou doigt sur les touches 3D ; sur PC, les chiffres du
  clavier aussi). Chaque appui bipe et enfonce la touche ; l'afficheur montre des astérisques.
- Bon code : voyant vert, claquement de la gâche, la porte s'entrouvre vers le sas. Mauvais code : voyant rouge,
  bip grave, l'afficheur se vide. Retour (Échap, `E`, geste retour) : la vue revient, rien n'est ouvert.
- **Vérification au serveur** (§ 8) : le code n'est jamais dans le JavaScript du site. Le serveur limite les essais.
- Pour ce chantier, le code est un secret posé dans l'environnement du serveur, que Rusmir connaît (mon choix). Il
  est demandé à chaque passage : rien n'est retenu sur le compte (la quête décidera plus tard s'il faut le retenir).

### 5.2 Le sas et la montée dans la cabine

- La porte ouverte, le joueur marche dans le sas (les zones de collision s'ouvrent à travers la porte et suivent les
  murs du sas). La cabine attend, grille ouverte.
- Il entre dans la cabine. Viser la grille et appuyer la ferme : elle se replie en ciseaux sur toute sa largeur, avec
  son bruit de ferraille. Tant qu'il est dans la cabine grille fermée, il ne marche plus ; il tourne la tête.
- Viser le levier et appuyer l'abaisse : déclic, à-coup, le moteur démarre. Abaisser le levier grille ouverte ne
  fait rien d'autre qu'un bruit sec du levier bloqué et un mot à l'écran (« Fermez la grille »).
- Sur téléphone : le joystick disparaît dans la cabine grille fermée, le regard au doigt reste ; un appui sur la
  grille ou le levier suffit. Sur PC : pointer lock comme dans la boutique.

### 5.3 La descente

- Démarrage par à-coup, puis tremblement continu de la cabine (petites secousses, pas de mal de mer : amplitude
  faible, aucune rotation brusque de la tête du joueur), grincement des câbles, moteur.
- Le joueur regarde où il veut : par la grille, le sas et la porte rouge montent et disparaissent, le plafond de la
  boutique avec ; puis la brique de la cage défile, avec des repères (poutres, inscriptions d'étage, gaines).
- Freinage, arrêt sec avec un léger rebond, silence du moteur.
- La remontée est le même trajet à l'envers, et elle se termine dans le sas, porte rouge ouverte vers la boutique
  (la porte se rouvre de l'intérieur sans code).

### 5.4 La durée du trajet

- La cabine d'un vieux monte-charge est lente (de l'ordre de 0,3 m/s) : une course vraisemblable de 3 m fait déjà
  une dizaine de secondes, à peu près le temps de préparation mesuré dans la boutique sur le Pixel (§ 6).
- Règle : **une durée minimale fixe** (pour que le trajet garde sa forme même sur une machine rapide, de l'ordre de
  8 à 10 s, à régler à l'essai), **prolongée tant que le palier d'arrivée n'est pas prêt** — la cage continue de
  défiler, sans que le joueur le remarque. Le palier fait partie du décor du trajet (petit, cuit, préparé avec la
  cabine) : il est prêt bien avant.
- **La cave s'allume à l'arrivée** (mon choix, après la relecture du 19/12). Derrière la baie, le sous-sol est noir
  quand la cabine s'arrête ; ses ampoules s'allument une à une, avec leur grésillement, **quand il est prêt**. Sur une
  machine rapide c'est une mise en scène de quelques secondes ; sur un réseau lent, l'attente se fait devant la baie,
  dans le noir, jamais par un gel ni par un trajet sans fin. Au-delà de 20 s d'attente (le plafond du préchauffage
  actuel), une ampoule vacille et un mot le dit (« Le courant a du mal à revenir… ») ; le joueur peut toujours
  remonter.
- Sur la remontée, même règle : la cabine s'arrête au sas quand la boutique est prête ; le sas, cuit, est déjà là.

### 5.5 L'arrivée et le sous-sol

- Arrêt, le joueur rouvre la grille (viser + appuyer), sort sur le palier, passe la baie : le sous-sol.
- Il s'y déplace comme dans la boutique (même hauteur des yeux, même vitesse, mêmes commandes). Collisions : les
  murs, le palier, la baie.
- Pour remonter : retour dans la cabine, grille, levier.

## 6. La technique du trajet (approche 2)

- **Un Canvas, un renderer.** La scène intérieure actuelle garde son Canvas. Elle reçoit trois décors : la
  **boutique** (l'existant, plus le sas), la **cage** (cabine + paroi qui défile), le **sous-sol** (et son palier).
- **La cabine est le seul objet commun aux trois.** Elle est rendue avec la cage pendant tout le trajet ; la boutique
  n'est dessinée que tant qu'elle est visible depuis la cabine, le sous-sol que quand il l'est.
- **Pendant le trajet, seule la cage est dessinée.** Elle ne coûte presque rien : de la brique et une ampoule. C'est
  pendant ce temps que le sous-sol est préparé (modèles chargés, matériaux compilés en asynchrone avant d'être
  rendus, comme le préchauffage actuel de la boutique) — et à la remontée, la boutique.
- **Les lumières sont le point délicat.** Dans three, changer l'ensemble des lumières d'une scène oblige à recompiler
  les matériaux éclairés. Les jeux de lumières de chaque moment du trajet (boutique + cabine, cage, sous-sol + cabine)
  doivent donc être compilés **avant** d'être montrés, et le passage de l'un à l'autre doit tomber quand seule la cage
  est visible. La façon exacte est laissée au constructeur ; le critère, lui, est fixé : aucune image de plus de
  50 ms pendant le trajet sur le Pixel (mesure de la boutique : `src/utils/perf-beacon.ts`, ou une mesure dédiée).
- **Le sous-sol a peu de lumières**, et c'est voulu : la boutique déroule 14 `RectAreaLight` dans chaque matériau
  (mesuré le 13/11 : 454 ms de compilation par fragment éclairé avec elles, 253 ms sans). Une cave éclairée par
  quelques ampoules se prépare plus vite et colle à l'ambiance.
- **Sas, cabine et cage n'ajoutent aucune lumière three** (mon choix, après la relecture du 19/12). Leur lumière est
  **cuite dans Blender** (Cycles : ampoule directe et rebonds) et portée par des matériaux **non éclairés par three**
  (couleur cuite, ampoules émissives) ; la lumière de l'ampoule de la cabine sur la brique de la cage, qui défile, est
  un dégradé calculé dans le matériau de la cage autour de la cabine. Conséquences : la porte qui s'ouvre ne change
  pas l'ensemble des lumières de la boutique, donc rien ne s'y recompile ; et ces matériaux ne se recompilent pas non
  plus quand les lumières du sous-sol arrivent.
- **Ce que paie un visiteur qui ne touche jamais au digicode : rien.** Sas, cabine et cage (petits) ne sont pas
  chargés avec la boutique : leur téléchargement et leur compilation partent **quand le joueur ouvre la vue rapprochée
  du clavier**, et se font pendant qu'il tape. Si le bon code arrive avant qu'ils soient prêts, la gâche bourdonne
  jusqu'à ce qu'ils le soient (quelques secondes au plus), puis la porte s'ouvre. Le sous-sol, lui, part au bon code.
- **Le sous-sol** : la coque (murs, sol, plafond, palier, baie) est **cuite dans Blender** de la même façon, ampoules
  comprises ; les objets ajoutés plus tard (§ 7) sont éclairés par quelques lumières ponctuelles three placées aux
  ampoules, sans ombre portée, et par une sonde d'irradiance cuite depuis la même scène. Déplacer une ampoule =
  recuire la coque. Ce choix est **indépendant** du chantier d'éclairage de la boutique (`lighti-cook`, éclairage natif
  de three r187) : le sous-sol est un décor à part ; si ce chantier aboutit avant, seul le perçage de la porte dans le
  mur du fond est à reprendre dans sa chaîne.
- **Garder la boutique ou la libérer pendant qu'on est en bas** : à trancher par une mesure sur le Pixel (mémoire,
  temps de remontée). Gardée cachée, la remontée peut être courte ; libérée, la remontée sert à la reconstruire.
- **Le code du sous-sol est chargé à part**, seulement quand le bon code est accepté : les secondes du sas, de la
  grille et du levier s'ajoutent à celles du trajet pour le télécharger. Les fichiers du sous-sol restent
  téléchargeables par qui connaît leur adresse : le digicode protège l'accès à la pièce, pas ses fichiers.
- **Points d'accroche dans l'existant** (relevés le 19/12 sur `b8bae15`) :
  - **Rendu** : une seule passe de scène, `pass(scene, camera)` sur la scène et la caméra de R3F
    (`PostProcessingEffects.tsx:33`, `:60`, `:91`). Les trois décors vivent donc dans cette scène ; on choisit ce qui
    est dessiné par montage / visibilité, pas par une autre passe.
  - **Précompilation** : `__scenePassCompileObject(o)` = `renderer.compileAsync(object, camera, scene)`
    (`PostProcessingEffects.tsx:186-209`) accepte déjà n'importe quel sous-graphe ; `compileAsync` n'est pas
    réentrant en r187 (`InteriorScene.tsx:1068-1082`). C'est la brique pour préparer le sous-sol pendant le trajet.
  - **Lumières de la boutique** : sur PC 14 `RectAreaLight` + 3 `PointLight`, sur mobile 6 + 2, plus une hémisphère
    et une directionnelle à ombre figée après 3 images (`Lighting.tsx:10-33`, `:111-127`, `:146-258`, `:271-350`).
  - **Cadence** : le rendu tombe à 20 images/s au repos (`PostProcessingEffects.tsx:21-25`, `:278-297`) ; pendant le
    trajet il faut signaler l'activité (`markRenderActivity`) pour rester à 60.
  - **Caméra** : hauteur des yeux forcée à 1,52 à chaque image (`Controls.tsx:1585`, `:1668`, `:1434`) ; vitesse 1,75
    sur PC, 1,0 sur mobile (`:1450-1452`). Le plus simple est donc que **le décor défile autour de la cabine** plutôt
    que la caméra descende (au constructeur de confirmer).
  - **Butée et collisions** : la pièce est bornée par `WALL_MARGIN` 0,5 sur `ROOM_WIDTH` / `ROOM_DEPTH`
    (`Controls.tsx:1496-1505`) — le joueur ne peut aujourd'hui pas dépasser z = −3,75, donc pas entrer dans le sas.
    `COLLISION_ZONES` est une constante unique, sans notion de pièce (`Controls.tsx:21-115`). Il faut **une butée et
    des zones par lieu** (boutique, sas et cabine, palier et sous-sol), les valeurs de la boutique restant
    identiques. La zone `porte-privee` (x 3,5 → 4,5) est décalée par rapport à la porte (x 3,05 → 3,85) : à reprendre
    en ouvrant le passage.
  - **Interactions** : mêmes repères que la porte de sortie (`userData.isExitDoor`, calque
    `RAYCAST_LAYER_INTERACTIVE` posé sur **chaque** maillage, `Storefront.tsx:406-442` ; calques définis
    `Controls.tsx:233-234`). Sur PC, la visée exige le pointer lock et affiche un libellé sous la croix
    (`InteriorScene.tsx:631-673`, « Sortir [E] ») : le digicode, la grille et le levier y ajoutent le leur. Sur
    mobile, un appui court lance un rayon depuis le point touché (`Controls.tsx:894-1024`) ; pas de libellé.
  - **Budget de taille** : `Controls.tsx` (1 672 lignes) et `InteriorScene.tsx` (1 489) dépassent déjà les 1 000
    lignes ; le sous-sol et le trajet vivent dans leurs propres modules (`src/components/basement/`, ou un nom
    français cohérent), et ces deux fichiers ne reçoivent que les branchements.
- **Une seule décision du trajet, pure et testée** (leçon « un état, un écrivain » du dépôt) : une machine à états
  (phases : boutique, clavier, porte ouverte, sas, cabine ouverte, cabine fermée, trajet, arrivée, sous-sol… ;
  événements : code juste, code faux, grille, levier, décor prêt, échéance…) décide de tout ; les composants
  l'alimentent et la lisent, aucun ne réécrit l'état. Chaque transition a son test (`node --test`).

## 7. Un sous-sol qui se remplit sans être refait

- La pièce (murs, sol, plafond, palier, lumières de base) est un modèle à part. Chaque objet ajouté plus tard est une
  **entrée** dans une liste : son modèle, sa place, sa zone de collision, et l'interaction qu'il propose (rien, le
  regarder de près, un média à lancer…). Ajouter un meuble = ajouter une entrée et son modèle.
- Les zones de collision du sous-sol sont donc **calculées** à partir des murs et des entrées, et non écrites en dur
  à côté de celles de la boutique.
- Les interactions passent par le même mécanisme que la porte de sortie de la boutique (repère sur le maillage,
  calque de visée, E / clic / appui), sans nouveau chemin.
- Ce chantier livre la liste **vide** et un objet d'essai qui n'est pas montré en production, pour prouver qu'une
  entrée apparaît, bloque le passage et répond à la visée.
- **La liste vit dans le dépôt** (mon choix) : on ajoute un objet en code, puis on déploie, comme on a monté la
  boutique. Ni table, ni menu d'administration, ni objets posés par les joueurs dans ce chantier ; la liste est
  écrite pour pouvoir venir un jour du serveur sans changer le reste.
- **L'arrivée n'attend que la coque.** Les objets de la liste se préparent après elle, les plus proches de la baie
  d'abord, chacun compilé avant d'être montré (jamais de gel quand un objet apparaît) ; ils apparaissent dans le noir
  ou avec l'allumage des ampoules. Ainsi, une caverne qui se remplit n'allonge pas le trajet.

## 8. Le digicode côté serveur

- Route `POST /api/sous-sol/code` (corps : le code), 204 si juste, 403 sinon. Le code attendu vient d'une variable
  d'environnement du serveur ; absente, la porte reste fermée pour tout le monde et le dit (« Hors service »).
- **Un bon code pose une preuve signée** (mon choix, après la relecture du 19/12) : un cookie httpOnly signé par
  `cookie-signature`, comme la session, qui dit « a ouvert le sous-sol » et expire (de l'ordre de 12 h). Aujourd'hui
  la page ne s'en sert pas pour ouvrir la porte (le 204 suffit, les fichiers sont publics) ; mais toute action
  serveur future du sous-sol (lancer un média caché, valider la quête) le vérifiera, sans refaire la route.
- Limite d'essais par adresse (le limiteur existant, `lib/rate-limit.ts`), de l'ordre de 5 essais par quart d'heure :
  un code à quelques chiffres se trouverait sinon en essayant tout.
- **Ouvert aux visiteurs sans compte** (mon choix) : rien n'est retenu, il n'y a donc rien à rattacher à un compte. La
  quête décidera s'il faut un compte pour la suivre.
- Pas de colonne en base pour ce chantier.

## 9. L'aspect : références d'abord, images à Rusmir avant tout rendu long

- Règles du dépôt et de Rusmir : tout travail 3D se fait **dans Blender**, piloté par le MCP, avec la doc du manuel
  et une vérification à l'image à chaque étape ; on part d'**images réelles** ; on montre les images clés **avant**
  tout rendu long ; une capture provisoire se dit provisoire.
- Étapes : (1) une planche de références réelles (monte-charges industriels américains à grille en accordéon,
  caves et sous-sols de brique, ampoules nues) ; (2) une maquette en volumes dans Blender, vue depuis la hauteur des
  yeux du joueur : sas, cabine, cage, palier, sous-sol ; (3) matériaux ; (4) lumière du sous-sol, cuite dans
  Blender (§ 6). Rusmir valide sur images à chaque étape.
- Textures : brique, béton, métal de sources libres (CC0, ou CC BY / CC BY-SA avec crédit, règle des licences du
  projet), en KTX2 comme le reste. Toute nouvelle texture ou modèle sous `public/models/` ou `public/textures/`
  impose de monter la `VERSION` de `public/sw.js`.

## 10. Le son et les vibrations

- Le trajet sans le son n'est pas un moment de jeu (mon choix : dans le périmètre) : touches et bips du digicode,
  gâche, grille en ferraille, levier, moteur, câbles, freinage et arrêt, ambiance sourde du sous-sol.
- Fabriqués selon la méthode du projet pour les sons de jeu (skill `sons-de-jeu`), validés à l'écoute par Rusmir.
- **Il n'existe aucun son dans la scène 3D aujourd'hui** (aucun fichier audio sous `public/` ni `src/` ; seul le
  `<video>` de La Zone a un volume, `LaZoneCRT.tsx:45-58`). Le lecteur de sons est donc à créer : Web Audio, sons
  positionnés dans la cabine, débloqué par le premier geste du joueur (l'appui sur le boîtier du digicode en est
  un). S'il reste bloqué, le trajet se joue muet, rien d'autre ne change.
- Sur Android, une courte vibration aux à-coups (démarrage, arrêt) ; rien ailleurs.

## 11. Livraison par étapes

1. Planche de références, puis maquette en volumes dans Blender — validée par Rusmir sur images.
2. Le trajet jouable avec la maquette : digicode (code de développement), sas, gestes, descente, regard, arrivée,
   sous-sol vide où l'on marche, remontée. Mesures sur le Pixel (gel, durée, mémoire) ; choix « garder ou libérer la
   boutique ».
3. Modèles finis et matériaux ; lumière du sous-sol — validés sur images.
4. Sons et vibrations.
5. Route du digicode, mise en production.

## 12. Laissé au constructeur

- La forme exacte de la machine à états et de ses événements, dans le respect du § 6.
- La façon de précompiler les lumières du sous-sol et de les ajouter pendant que seule la cage est visible, et de
  rendre la boutique à son ensemble de lumières d'origine à la remontée.
- Le format de la lumière cuite (carte de lumière sur un second jeu d'UV, ou couleur cuite dans la texture) et du
  dégradé de la cage.
- Les dimensions exactes de la cabine et de la cage, d'après les références validées.
- Le moyen d'entrer directement dans le sous-sol en développement (paramètre d'adresse, `window.__store`).

## 13. Choix faits sans Rusmir, à vérifier à la lecture

1. Sas de 2 × 2 m centré sur la porte ; cage derrière lui ; une seule grille, celle de la cabine (§ 4).
2. En bas, un palier de 2 × 2 m sous le sas, ouvert sur la cave par une baie (§ 4).
3. Sol en béton brut, plafond bas à poutres et tuyaux, même hauteur sous plafond, peu de lumière (§ 4) — à valider
   sur images.
4. Dans la cabine grille fermée, on ne marche plus, on tourne seulement la tête (§ 5.2).
5. Le code est un secret du serveur, demandé à chaque passage, ouvert aux visiteurs sans compte ; un bon code pose un
   cookie signé pour les actions futures (§ 5.1, § 8).
6. Lumière cuite dans Blender pour le sas, la cabine, la cage et la coque du sous-sol ; quelques lumières three
   seulement pour les objets ajoutés plus tard (§ 6).
7. Rien de chargé avec la boutique : sas et cabine à l'ouverture du clavier, sous-sol au bon code (§ 6).
8. À l'arrivée, la cave est noire et ses ampoules s'allument une à une quand elle est prête (§ 5.4).
9. Les objets de la caverne s'ajoutent dans le dépôt et se déploient ; ils se préparent après l'arrivée (§ 7).
10. Le son est dans le périmètre ; il est à construire de zéro (§ 10).
