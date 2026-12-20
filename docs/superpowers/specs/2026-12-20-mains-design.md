# Les mains du visiteur — conception

Date : 20/12/2026. Conçu avec Rusmir le 20/12, branche `feat/sous-sol`. Fait suite au § 14 de la spec du sous-sol
(`docs/superpowers/specs/2026-12-19-sous-sol-monte-charge-design.md`), qui renvoie les mains à ce document. Il bloque
les tâches 5, 11, 12, 13 et 14 du plan `docs/superpowers/plans/2026-12-19-sous-sol-trajet.md`.

## 1. Pourquoi

Dans le vidéoclub 3D, le visiteur n'a pas de corps : il regarde, il vise, il appuie. Pour le sous-sol, Rusmir veut que
les gestes se voient (décision du 19/12) : **le personnage est le visiteur lui-même**, et ses bras et ses mains entrent
dans l'image le temps d'un geste, comme dans la plupart des jeux à la première personne, puis ressortent. Pour chaque
geste, la vue se place devant l'objet (comme devant le Minitel) et la main joue un mouvement préparé dans Blender sur le
vrai objet.

La même main existe déjà ailleurs : c'est elle qui rend la K7 dans le film de retour de la borne (téléphone et PC),
validée par Rusmir les 26 et 27/11. Rusmir, le 20/12 : « on a déjà un modèle de main qu'on a validé à peu près sur la
borne ». Ce document part donc de ce modèle.

Comme ce sont les mains du visiteur, elles ont **sa couleur de peau** : il la choisit parmi six teintes, et elle vaut
partout où une main paraît, dans le vidéoclub 3D comme à la borne.

## 2. Buts, hors périmètre, à éviter

**Buts**
- Les quatre gestes du sous-sol, joués par la main : taper le code du digicode, ouvrir la porte rouge (depuis la
  boutique et depuis le sas), fermer et rouvrir la grille de la cabine, abaisser le levier.
- Une main qu'on croit vraie, à la distance où on la voit (le doigt à une vingtaine de centimètres sur le digicode).
- Les objets ne bougent que quand la main les touche, et la main ne les traverse jamais.
- Six teintes de peau, choisies par le visiteur, sur ses mains du vidéoclub et dans le film de retour de la borne.
- Des mains prêtes à recevoir les gestes de la boutique plus tard (prendre une K7 d'abord) sans être refaites.
- Aucune image gelée quand la main paraît, sur le Pixel 9a ; rien de plus à payer pour un visiteur qui ne touche
  jamais au digicode.

**Hors périmètre**
- Les gestes de la boutique (prendre une K7, s'asseoir, le Minitel…) : ils viendront un par un, chacun avec son clip.
- Une main gauche, un choix de la forme ou de la taille des mains, des accessoires (bague, montre, vernis) — mes
  propositions de limites, faute d'en avoir parlé.
- Des bras visibles en dehors des gestes (en marchant, au repos).
- La main dans le film de LOCATION de la borne : c'est le robot qui sert la K7, il n'y a pas de main.

**À éviter** (ce qui ferait échouer le chantier même si tout « marche »)
- Une main en plastique, un aspect de jeu bon marché, une manche qui flotte sans bras.
- Une pose impossible : doigt qui plie à l'envers, poignet cassé, coude qui ne plie pas (la leçon du 26/11 : les poses
  viennent de références réelles et respectent les butées des articulations).
- Un doigt qui traverse une touche, une main qui traverse la porte ou la grille.
- Un objet qui bouge avant que la main le touche, ou qui continue après qu'elle l'a lâché sans raison physique.
- Une teinte obtenue en assombrissant la même texture : la peau sombre devient grise ou cireuse. Chaque teinte doit
  ressembler à une vraie peau de cette teinte (paumes et ongles plus clairs que le dos sur les peaux foncées, par
  exemple).
- Un gel de l'image à l'apparition de la main, ou une attente du visiteur parce que la main n'est pas prête.
- Une zone d'appui sous 44 px sur téléphone, un `<button disabled>`.

## 3. Approches

Trois façons de faire bouger les mains ont été pesées le 20/12.

- **1. Une main articulée, des mouvements préparés dans Blender — retenue par Rusmir** (« oui pour la main articulée
  comme tu dis, ça me convient »). La main d'Elena FF et ses 68 os, allégée à quelques milliers de triangles. Chaque
  geste est un clip animé dans Blender sur le vrai objet du sous-sol, avec la caméra du jeu à la place exacte où le jeu
  la mettra, d'après des vidéos de référence ; le site joue ces clips. Le mouvement est réglé à l'image, comme le film
  de retour l'a été, et une seule main sert à tout.
- **2. Une main articulée, posée en direct par le code (cinématique inverse).** Le doigt irait chercher la touche par
  calcul, sans clip. Écartée : les mouvements calculés paraissent raides, et le 26/11 ce genre de réglage a donné des
  poses impossibles que seules les références et les butées ont corrigées.
- **3. Des films pré-rendus de la main, posés sur la scène.** Écartée : il faudrait raccorder un film à des objets qui
  bougent en direct (la touche, la porte), Safari lit mal la vidéo transparente, et chaque geste existerait en six
  teintes.

## 4. Ce que Rusmir a décidé (20/12)

- **Six teintes, partout.** Dans le vidéoclub 3D et à la borne. La fabrique de la borne refait le film de retour
  (téléphone et PC) dans les six teintes ; la borne joue celui du visiteur.
- **Le choix se fait à la première apparition.** Un petit panneau montre six mains ; il paraît une seule fois, juste
  avant le premier geste — dans le vidéoclub au digicode, à la borne avant le premier film de retour. La teinte se
  change ensuite dans « Mon compte ».
- **Le digicode : d'abord les chiffres, puis la séquence du doigt.** Rusmir : « on entre les chiffres ; une fois les
  chiffres rentrés, on voit la main, enfin plutôt le doigt, taper le code un à un dans une mini séquence ». Pendant la
  saisie, il n'y a pas de main ; ensuite, une courte séquence montre l'index taper le code, chiffre par chiffre.
- **La saisie se fait sur le boîtier 3D.** Le visiteur touche ou clique les touches 3D, ou tape les chiffres au clavier
  du PC. Pendant la saisie, les touches ne s'enfoncent pas ; chaque chiffre bipe et ajoute un astérisque à l'afficheur ;
  `✱` efface. La vue vient assez près du boîtier pour que chaque touche fasse au moins 44 px sur le téléphone.
- **Les références : « toi et moi ».** Rusmir filme un vrai digicode et une vraie porte à hauteur d'yeux ; je cherche
  des vidéos réelles de monte-charge pour la grille et le levier, et je les lui montre avant de m'en servir.
- **Le digicode demande un compte** (réponse à la relecture). Le code est de 8 chiffres, propre à chaque compte, et
  calculé par le serveur ; en attendant la quête, seul l'administrateur voit les codes. Cela confirme les propositions
  du § 14 de la spec du sous-sol. La teinte est donc gardée sur le compte.
- **Le choix de la teinte et les six films de la borne forment un chantier à part, livré d'abord** (réponse à la
  relecture). Il est fait sur une branche neuve posée sur `main` et contient le panneau des six mains à la borne, la
  ligne « Mes mains » dans « Mon compte » de la borne, la colonne en base et les six films de retour. Rusmir le teste en
  production avant le sous-sol. La ligne du terminal TV vient avec le sous-sol, quand les mains existeront dans le 3D.
- **La porte rouge se pousse sur un appui du joueur** (réponse à la relecture). Après la LED verte, la gâche claque et
  la porte s'entrouvre ; la vue revient au joueur. Il vise la porte et appuie, puis la main la pousse. C'est la même
  règle que pour la grille et le levier : chaque geste part d'un appui du joueur.

## 5. Ce que je propose (dit à Rusmir le 20/12, sans objection ; à confirmer à la lecture)

- **Les six teintes suivent l'échelle de Fitzpatrick** (types I à VI, du plus clair au plus foncé), montrées d'abord
  sur une image (§ 7).
- **La même manche** que dans le film de retour : un tissu de laine sombre et neutre.
- **La main droite** pour les quatre gestes (le modèle est une main droite, ses os sont nommés `….R`).
- **La teinte se change dans « Mon compte »**, à la borne et sur le terminal TV du vidéoclub. Les deux seuls endroits où
  une main paraît dans cette livraison demandent un compte : rendre une K7, et le digicode (§ 4).
- **Les six films de la borne et le choix de la teinte partent ensemble en production** : l'un ne va pas sans l'autre.

### 5.1 Le digicode, pas à pas

1. Le visiteur vise le boîtier et appuie (E, clic, appui) : la vue vient devant le clavier. La première fois, le panneau
   des teintes paraît à ce moment-là, avant la saisie (mon choix : le panneau ne coupe pas l'enchaînement « dernier
   chiffre → séquence », et il laisse le temps de charger la bonne texture).
2. Saisie : chiffres sur les touches 3D ou au clavier du PC ; bip et astérisque à chaque chiffre ; `✱` (et Retour
   arrière au PC) efface le dernier chiffre (mon choix) ; `#` tapé par le visiteur ne fait qu'un bip (mon choix : le
   code fait toujours 8 chiffres, il n'y a rien à valider).
3. **Au 8ᵉ chiffre**, le code part au serveur et la séquence commence, sans touche de validation. L'attente du réseau se
   cache derrière la séquence.
4. **La séquence, environ 3 s** : la vue recule un peu ; l'afficheur se vide ; la main entre, l'index tape les 8
   chiffres dans l'ordre — chaque touche s'enfonce au contact du doigt et un astérisque reparaît — puis termine en
   appuyant sur `#` ; la main ressort.
5. **Le verdict tombe après `#`** : LED verte et gâche, ou LED rouge et bip grave, ou le message de l'afficheur (code
   d'un autre joueur, essais épuisés, panne). Si le serveur n'a pas encore répondu, l'afficheur le dit
   (« VÉRIFICATION… ») jusqu'à la réponse (mon choix).
6. **Un appui pendant la séquence la passe** : on va droit au verdict (ou à « VÉRIFICATION… »). Échap et le geste retour
   font de même pendant la séquence (mon choix : le code est déjà parti, il n'y a plus rien à annuler).
7. Un mauvais code rejoue la même séquence avec les chiffres tapés : le doigt tape ce que le visiteur a tapé.

### 5.2 Les autres gestes

| Geste | Ce que fait la main | Ce qui bouge, et quand |
|---|---|---|
| Porte rouge, depuis la boutique | Après la LED verte, la gâche claque et la porte s'entrouvre de quelques centimètres ; la vue revient au joueur, qui vise la porte et appuie (« Pousser [E] » au PC, un appui sur le téléphone ; libellé de mon choix). La main, à plat, la pousse vers le sas. | La porte ne s'ouvre en grand qu'au contact de la paume. |
| Porte rouge, depuis le sas (remontée) | La main ouvre la porte fermée et la tire vers elle (geste exact d'après la vidéo de Rusmir : poignée ou bord). | La porte suit la main. |
| Grille, fermer (en haut et en bas) | La main saisit la poignée de la grille repliée (côté x 2,66 → 2,86, à droite quand on fait face à la grille depuis la cabine) et la tire jusqu'à l'autre bout (x 4,24). | Les barres se déplient au rythme de la main. |
| Grille, rouvrir | Le geste inverse. | Idem. |
| Levier | La main saisit le pommeau et le tire vers le bas. | Le levier descend avec la main ; il remonte de lui-même à l'arrivée, sans main (décision 6 du plan). |

Soit **cinq clips** dans Blender (porte poussée, porte tirée, grille fermée, grille rouverte, levier), plus ceux du
digicode (entrée, appuis, sortie).

Pour la grille, on ne peut pas tirer 1,6 m de grille sans bouger : un vrai liftier fait un pas ou tourne le buste. Le
clip peut donc **déplacer la vue** pendant le geste (mon choix, à régler sur la vidéo de référence) : un pas d'au plus
50 cm, une rotation de la tête d'au plus 30°, lents, sans secousse ; ce mouvement de la vue vient lui aussi de Blender,
dans le même clip.

## 6. La technique

### 6.1 Le modèle

- **Départ** : `tools/devanture-borne/main/` (versionné) — `retour-anim.blend` et `retour-anim-pc.blend` (la main
  `main_peau`, 28 994 triangles, armature `main_arm` à 68 os ; la manche `manche`, 23 808 triangles avec ses
  modificateurs ; dans la version PC, un bras à deux os et un coude limité de 0 à 145°), textures
  `textures/hand_Co.jpeg` (couleur), `hand_No.png` (relief), `hand_Ro.jpeg` (rugosité). Le film de retour garde ces
  fichiers tels quels, à la teinte près (§ 7).
- **Pour le jeu** : un seul modèle animé — la main et le bras jusqu'à l'épaule, dans sa manche — de **quelques milliers
  de triangles** (spec § 14), les 68 os gardés pour les gestes futurs. Le bras va jusqu'à l'épaule parce que l'image du
  PC est bien plus large que celle du téléphone : avec le champ vertical de 75° du jeu, on voit environ 107° en largeur
  sur un écran 16:9, contre environ 42° sur le Pixel en portrait. Sur PC on voit donc l'avant-bras, le coude, parfois
  le haut du bras ; c'est pour la même raison que le film de retour du PC a reçu un bras à deux os et un coude (27/11). Il est comparé à l'original sur des images au plan du digicode
  (le doigt à une vingtaine de centimètres, la distance la plus dure), et Rusmir le valide sur ces images.
- **Textures** : relief et rugosité communs aux six teintes ; une texture de couleur par teinte ; **seule celle du
  visiteur est téléchargée**. KTX2, comme le reste. Leur taille se juge sur l'image au plan du digicode, sur le Pixel :
  aucun flou visible de la peau.
- **Licence** : la « Rigged hand » d'Elena FF est sous CC BY-SA. Le modèle allégé et les textures recolorées en sont des
  œuvres dérivées, sous la même licence ; le crédit déjà dû pour le film de retour couvre aussi le jeu.

### 6.2 Les clips

- **Faits dans Blender ouvert, piloté par le MCP**, sur les vrais objets du sous-sol (`tools/sous-sol/sous-sol.blend`,
  aux cotes de `src/data/sous-sol-cotes.json`), avec une caméra identique à celle du jeu (champ vertical 75°, placée là
  où le jeu placera la vue pour ce geste). Ainsi l'image du jeu est celle qu'on a réglée dans Blender.
- **La géométrie de contact est figée dès maintenant** (mon choix). Ce sont les points où la main touche les objets : le
  centre et la taille de chaque touche, la poignée de la grille, le pommeau du levier, la poignée ou le bord de la
  porte. Ils sont fixés sur la maquette et écrits dans les cotes (`src/data/sous-sol-cotes.json`). Les modèles finis de
  l'étape 3 ne changent que l'aspect et gardent ces points. Les clips réglés sur la maquette sont donc les vrais, pas
  des ébauches. Si un modèle fini doit déplacer un point de contact, le clip de ce geste est refait.
- **Un clip par geste, valable sur le téléphone et sur le PC** (mon choix). La main bouge par rapport à l'objet, pas
  par rapport à l'écran. Chaque vidéo rapide et chaque image clé sont montrées dans les deux cadrages : Pixel en
  portrait et PC en 16:9. Une variante n'est faite pour un geste que si l'un des cadrages montre un défaut qu'on ne
  peut pas corriger autrement (une coupe du bras visible, par exemple).
- **D'après les vidéos de référence** (§ 4), avec les butées des articulations et un contrôle à chaque image, comme
  `tools/devanture-borne/main/controle_retour.py` pour le film de retour : aucune phalange ni os de la paume dans un
  objet, angles du coude et du poignet dans les limites du film de retour PC (coude 51-128°, extension du poignet
  ≤ 49°, inclinaison cubitale ≤ 24°, radiale ≤ 19°), sauf si la référence montre autre chose.
- **Chaque clip dit quand la main touche l'objet et quand elle le lâche** ; le mouvement de l'objet suit la main. Les
  objets sont animés dans Blender avec la main, sur la même ligne de temps, pour que le contact tombe juste.
- **Le digicode** ne peut pas être un seul clip par code (il y a 100 millions de codes). Le constructeur choisit entre
  douze clips d'appui (un par touche, enchaînés dans l'ordre du code) et un seul appui avec la main déplacée de touche en
  touche ; mon penchant va aux douze clips, parce que sur un vrai clavier le poignet tourne vers les touches éloignées.
  Dans les deux cas, le doigt touche le centre de chaque touche, et la touche s'enfonce au contact.
- **Durées** (mon choix, à régler à l'essai) : environ 3 s pour la séquence du digicode, au plus 1,5 s pour chacun des
  autres gestes, approche de la vue comprise.

### 6.3 Dans le site

- **Une lumière à elle.** La main n'utilise aucune lumière three : son matériau calcule sa propre lumière (une lumière
  principale, une lumière d'ambiance, un éventuel contre-jour), réglée par lieu — boutique devant le digicode, sas,
  cabine. Changer de lieu ne change que des valeurs, jamais le matériau : rien ne se recompile. C'est la règle de la
  tâche 10 (une lumière qui devient visible recompile toute la boutique), et la boutique déroule 14 `RectAreaLight`
  dans chaque matériau éclairé. Dans le sas et la cabine, le réglage se fait contre un rendu Cycles du même instant,
  dans la scène du sous-sol cuite. Devant le digicode et devant la porte, côté boutique, il n'y a pas de rendu Cycles
  possible : la boutique n'existe pas dans Blender. Le réglage se fait donc sur l'image du jeu, au Pixel et au PC, et
  Rusmir juge sur ces captures. C'est mon choix : reconstruire ce coin de la boutique dans Blender serait un chantier à
  part.
- **Préparée hors de vue.** Le modèle de la main et la texture du visiteur partent avec le décor du trajet, quand le
  visiteur ouvre la vue du clavier (spec § 6) ; le matériau est compilé hors de vue (`src/sous-sol/preparation.ts`,
  calque 30) avant sa première apparition. Rien n'est chargé pour qui ne touche pas au digicode.
- **Jamais d'attente.** Si la main n'est pas prête au moment d'un geste, le geste se joue sans elle (l'objet bouge seul,
  le digicode passe au verdict), comme la borne qui ne fait jamais attendre son film. Mon choix.
- **Pas de rayon de visée sur la main** : elle ne porte pas le calque interactif et ne cache aucune cible.
- **Le plan proche de la caméra** ne doit couper ni le doigt ni le bras au plan du digicode : à vérifier sur la caméra
  du jeu, et à régler pour la durée du geste seulement s'il le faut.
- **Une seule décision** (règle du dépôt, « un état, un écrivain ») : la machine du trajet (`trajetReduce`, tâche 5)
  décide quand un geste commence, ce qui arrive au contact et à la fin ; le code des mains joue les clips et lui envoie
  ces événements, il ne change jamais l'état du trajet lui-même. Aucun geste ne s'interrompt à moitié : un appui ou
  Échap pendant un geste attend sa fin, sauf la séquence du digicode (§ 5.1, point 6).
- **Commandes pendant un geste** : la vue est tenue (pas de regard libre), le joystick du téléphone est caché.

### 6.4 La teinte

- **Sur le compte** : une colonne de `users` (1 à 6, nulle tant que rien n'est choisi), rendue par `/api/me`, écrite par
  une route sur le modèle de « Version préférée » (`PATCH /api/me/version`) ; le magasin ne l'écrit qu'après le oui du
  serveur.
- **Le panneau** : six mains (une image par teinte, même pose, même lumière, rendue dans Blender), un appui choisit ;
  pas de « plus tard », le choix est d'un seul appui. Le geste retour ferme le panneau et ramène où l'on était, sans
  digicode ni film de retour (mon choix). Texte proposé (mon choix) : « Vos mains » — « Choisissez la teinte de vos
  mains. Vous pourrez la changer dans Mon compte. »
- **Dans « Mon compte »** : une ligne « Mes mains » à la borne (`KioskAccount`) et sur le terminal TV du vidéoclub, qui
  ouvre le même choix.
- **À la borne** : le film de retour de la teinte du visiteur (téléphone et PC, H.264 et AV1). Le panneau passe assez
  tôt pour que ce film soit téléchargé ; sinon la règle de la borne s'applique (pas de film plutôt qu'une attente).

## 7. Les six teintes

- Faites d'après des photos réelles de mains de chaque type, sous licence libre. Les éléments qui changent avec la
  teinte : la couleur du dos de la main, celle de la paume et des ongles (plus clairs que le dos sur les peaux foncées),
  les plis et les articulations.
- **Montrées à Rusmir sur une seule image** — les six mains côte à côte, même pose, même lumière — avant tout autre
  travail sur les teintes. Puis au plan du digicode, dans le jeu, sur le Pixel.
- La teinte de la main d'aujourd'hui devient celle des six dont elle est la plus proche.
- **Le film de retour dans les six teintes** : la géométrie ne change pas, donc le suivi de la tranche, les caches et
  les ombres (`distribution_planches.py`) restent ceux d'aujourd'hui ; seule l'image du film est refaite, par teinte. Le
  film du téléphone a pris environ 65 s par image et celui du PC 58 min en tout : les cinq teintes de plus représentent
  plusieurs heures de rendu par variante. Le constructeur peut ne refaire que les pixels de la main et les composer sur
  le film existant, à condition que l'image soit identique à un rendu complet hors de la main. Images clés montrées à
  Rusmir avant le rendu long (règle du dépôt).
- **Poids** (relevé le 20/12 dans `public/`) : le film de retour pèse 1 781 961 octets (H.264) et 807 262 (AV1) sur
  téléphone, 3 391 836 et 1 904 128 sur PC, soit 7 885 187 octets les quatre. Les cinq teintes de plus ajoutent environ
  39 Mo au dépôt ; un visiteur n'en télécharge qu'un.

## 8. L'ordre de travail

Deux chantiers, dans cet ordre (décision de Rusmir pour le premier, § 4 ; le détail des étapes est ma proposition).

**A. La teinte à la borne** — branche neuve posée sur `main`, son propre plan, livrée d'abord :
1. **Les six teintes sur une image** → accord de Rusmir.
2. **Le choix de la teinte** : colonne, route, panneau des six mains à la borne, ligne « Mes mains » dans « Mon compte »
   de la borne.
3. **Le film de retour en six teintes** (téléphone et PC) : images clés, puis rendu, sorties, recettes de bout en bout
   de la borne.
4. Mise en production quand Rusmir le décide ; puis `feat/sous-sol` se repose sur `main` (règle du dépôt), et la colonne
   de la teinte y est déjà.

**B. Les gestes du sous-sol** — sur `feat/sous-sol` :
1. **La main allégée**, bras jusqu'à l'épaule, comparée à l'original au plan du digicode → accord de Rusmir.
2. **Les vidéos de référence** : Rusmir filme le digicode et la porte ; je trouve la grille et le levier ; je les lui
   montre.
3. **Chaque geste** : une vidéo rapide du mouvement, dans les deux cadrages (leçon du 27/11 : un mouvement se juge sur
   une vidéo rapide avant toute image soignée) → avis de Rusmir → réglage fin et contrôle à chaque image → export.
4. **Dans le jeu**, sur le Pixel et au PC : le digicode d'abord (saisie, séquence, verdict), puis la porte, la grille,
   le levier.
5. **Le panneau des teintes au digicode** et la ligne « Mes mains » du terminal TV.

Le chantier B peut commencer pendant le A : ses étapes 1 à 3 se font dans Blender et ne touchent pas au site. Les
tâches 5 (machine), 11 (digicode et porte dans la boutique), 12 (visée et marche), 13 (mots à l'écran) et 14 (décor du
trajet) du plan du sous-sol sont réécrites d'après ce document avant d'être lancées.

## 9. Laissé au constructeur

- Le nombre exact de triangles, la taille des textures, le découpage du modèle (main, avant-bras, manche), dans le
  respect des critères d'image du § 6.1.
- Le format des clips et la façon de les jouer dans three (mélangeur d'animations, transitions entre appuis).
- Douze clips d'appui ou un seul appui déplacé, pour le digicode (§ 6.2).
- La formule de la lumière propre de la main et ses valeurs par lieu, réglées contre un rendu Cycles.
- Une ombre de contact (le doigt sur la touche, la paume sur la porte), si les images en montrent le besoin.
- Le dossier de la fabrique des mains (par exemple `tools/mains/`) et l'organisation des `.blend`.
- La distance exacte de la vue au digicode, tant que chaque touche garde 44 px de zone d'appui sur le Pixel.
- Le nom de la colonne et de la route de la teinte, le numéro de la migration.
- La façon de refaire le film de retour en six teintes (rendu complet ou main seule composée).

## 10. Choix faits sans Rusmir, à vérifier à la lecture

1. Le panneau des teintes paraît à l'ouverture de la vue du clavier, avant la saisie (§ 5.1, point 1).
2. `✱` et Retour arrière effacent le dernier chiffre ; `#` tapé par le visiteur ne fait qu'un bip (§ 5.1, point 2).
3. « VÉRIFICATION… » à l'afficheur si le serveur répond après la séquence (§ 5.1, point 5).
4. Échap et le geste retour passent la séquence du digicode ; les autres gestes vont à leur fin (§ 5.1, § 6.3).
5. Le clip de la grille peut déplacer la vue : un pas d'au plus 50 cm, 30° de rotation au plus (§ 5.2).
6. Environ 3 s pour la séquence, au plus 1,5 s pour les autres gestes (§ 6.2).
7. Une main pas prête n'est jamais attendue : le geste se joue sans elle (§ 6.3).
8. Pas de « plus tard » sur le panneau des teintes ; le geste retour le ferme sans rien lancer ; le texte du panneau
   (§ 6.4).
9. Hors périmètre : main gauche, forme et taille des mains, accessoires (§ 2).
10. Le libellé « Pousser [E] » de la porte (§ 5.2).
11. Le modèle du jeu va jusqu'à l'épaule, à cause du cadrage large du PC (§ 6.1).
12. Les points de contact sont figés sur la maquette dès maintenant, et l'étape 3 les garde (§ 6.2).
13. Un clip par geste pour le téléphone et le PC, montré dans les deux cadrages (§ 6.2).
14. Devant le digicode et la porte, la lumière de la main se règle sur l'image du jeu ; dans le sas et la cabine,
    contre Cycles (§ 6.3).
