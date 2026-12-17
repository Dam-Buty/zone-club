# Télécommande du Cast : une télécommande de magnétoscope des années 90, photoréaliste — conception

Date : 15/12/2026. Demande de Rusmir du 14/12, conçue avec lui le 14 et le 15/12. Branche `feat/telecommande-retro`,
posée sur `origin/main` = `8643321`, worktree `../video-club-webgpu-commandes` (ports 3004/3005).

Ce document **remplace**, pour la télécommande seulement, le § 7.1 (disposition) et le § 4.3 c (bouton unique
« Version ») de `docs/superpowers/specs/2026-11-19-versions-et-erreurs-de-lecture-design.md`. Il **reprend** de ce
document, sans les changer : le changement de version sur la télé (§ 4.3 c, rechargement à la même seconde et repli),
l'avance et le retour rapides par sauts (§ 7.2), la taille des sous-titres (§ 7.3) et les résultats de l'essai du
21/11 (§ 10). Ces parties-là n'ont jamais été construites (tâches 10 à 15 du plan du 20/11).

## 1. Pourquoi

Quand un film passe sur la télé, le téléphone devient la télécommande (`RemotePanel`,
`src/components/player/CastPanels.tsx`). Aujourd'hui elle tient au centre de l'écran avec beaucoup de vide autour, et
elle ne sait pas tout ce que sait le lecteur du PC : pas de VF/VO, pas de retour ni d'avance rapides (seulement des
sauts de 15 s), pas de retour au début, pas de taille des sous-titres.

Rusmir veut à la place un objet : une vraie télécommande de magnétoscope des années 90, **la plus photoréaliste
possible**, qui occupe tout l'écran du téléphone, **ergonomique et facile à utiliser**, avec au moins les fonctions
du PC, et des touches qui donnent l'impression d'être réellement enfoncées. Modèle d'inspiration : sa photo d'une
télécommande Philco (boîtier noir, zones cerclées de rouge, touches grises du magnétoscope, touches noires et
bleues, plaque d'aluminium brossé en bas). La photo sert de référence ; elle n'est pas distribuée et la marque n'est
pas reprise.

## 2. Buts, hors périmètre, à éviter

**Buts**
- Une télécommande photoréaliste qui remplit l'écran du téléphone, disposition du § 4, touches du § 5.
- Toutes les fonctions du lecteur du PC qui ont un sens sur la télé, plus le choix direct du son et des sous-titres.
- Un appui crédible : course visible, touche qui rentre dans le boîtier en fin de course, petit « clac » vibré, diode
  qui s'allume (§ 6).
- Aucune touche morte : une fonction impossible le dit sur l'afficheur.
- Le même comportement fiable qu'aujourd'hui : une commande à la fois, l'état affiché est celui de la télé.
- Une lumière vivante (§ 8 bis) : le jour, l'ombre des touches suit l'inclinaison du téléphone, la télé éclairant de
  face ; la nuit, la télécommande s'éteint presque et seules les inscriptions des touches luisent, sans éclairer tout
  le téléphone.

**Hors périmètre**
- Le lecteur sur le téléphone. Décision de Rusmir (15/12) : **la télécommande ne sert que pour la télé** ; quand le
  film passe sur le téléphone, c'est le lecteur actuel, inchangé.
- Le bouton « Version » de la borne et du lecteur : inchangé.
- L'iPad et AirPlay, l'API haptique future, une application Android : voir § 6.3.
- Les sons, sauf celui du rembobinage de la borne, repris tel quel quand il existera (§ 8 ter).
- Les messages du lecteur du téléphone quand le film y est revenu sans échec du Cast (location terminée,
  déconnexion) et « BE KIND REWIND » d'un film fini sur le téléphone : inchangés (§ 8 ter).
- La mesure de la lumière de la pièce : une page web ne peut pas lire le capteur de luminosité (§ 8 bis).

**À éviter**
- Un aspect de page web ou de « belle interface » : c'est un objet photographié.
- Une barre de position et des sauts de 15 s (refusés par Rusmir le 20/11).
- Un STOP, un RETOUR ou un changement d'écran par inadvertance là où Rusmir a demandé une confirmation (§ 7).
- Un bouton `disabled`, une zone d'appui sous 48 px.
- Toute régression de la télécommande actuelle : accusés de la télé, commandes de l'écran verrouillé
  (`useLockScreenControls`), reprise après arrière-plan, raccourcis clavier du PC.

## 3. Approches

- **A. Rendue dans Blender — retenue par Rusmir (« go pour A », 15/12).** La télécommande est modélisée et rendue de
  face. Deux images : toutes les touches relevées, toutes enfoncées. La page affiche la première, pose une zone
  d'appui invisible sur chaque touche et montre à l'appui la même touche découpée dans la seconde. L'afficheur et les
  voyants sont vivants, dessinés par la page. Le seul rendu réellement photographique ; c'est la méthode de la borne
  (`tools/devanture-borne/`, images et fichiers de suivi dans `public/kiosk-*`). Prix : chaque changement de
  disposition demande un nouveau rendu, et plusieurs grandes images à charger (davantage depuis l'ajout de la lumière
  du § 8 bis : une paire d'images par couche de lumière, plus la paire de nuit).
- **B. Dessinée par la page avec des textures photographiées** : s'adapte à tout, se modifie vite, légère ; mais reste
  une interface, et le caoutchouc des touches est ce qui se rend le moins bien ainsi.
- **C. 3D en temps réel** (moteur du vidéoclub) : écartée, faire tourner le moteur pendant tout le film coûte batterie
  et chargement, et exige WebGPU.
- Image générée par IA d'après la photo : écartée, inscriptions déformées et pas d'état « enfoncé » identique au pixel.

## 4. Disposition

Maquette validée par itérations avec Rusmir (v12 du 15/12) :
`docs/superpowers/specs/2026-12-15-telecommande-retro/maquette-disposition.webp` (le jour) et `maquette-nuit.webp`
(la nuit, § 8 bis). Couleurs et formes indicatives ; seuls l'emplacement, la taille et le regroupement des touches
font foi, et pour la nuit le principe (touches sombres, inscriptions qui luisent doucement).

```
   ┌──────────────────────────────────────────┐
   │ ▬▬▬▬▬▬ fenêtre infrarouge ● diode [LIGHT] │
   │ ┌──────────── AFFICHEUR ───────────────┐ │
   │ │ SALON              IMITATION GAME    │ │
   │ │ 0:42:10  /2:36:00                    │ │
   │ │ ▶ PLAY          VF          VOL 60   │ │
   │ └──────────────────────────────────────┘ │
   │  [ TV ●]  [TÉLÉPHONE]      [ RETOUR ]    │   RETOUR rouge
   │    — DIFFUSION —                          │
   │ ┌ RÉGLAGES ─────────────────────────────┐ │
   │ │ [ VF ●]   [ VO ]     [ MUTE ]          │ │
   │ │           — SON —                      │ │
   │ │ [ ST FR ] [ ST EN ]  [TAILLE ST]       │ │
   │ │        — SOUS-TITRES —                 │ │
   │ └───────────────────────────────────────┘ │
   │ ┌ MAGNÉTOSCOPE ─────────────────────────┐ │
   │ │ [⏮ REW] [◀◀ BACK] [▶▶ FF]   [ ▲ ]      │ │
   │ │                              VOL       │ │
   │ │ [■ STOP] [ ▶ ❚❚ PLAY / PAUSE ] [ ▼ ]   │ │
   │ └───────────────────────────────────────┘ │
   │ ░░░░░░░░░░░░░ ZONE CLUB ░░░░░░░░░░░░░░░░ │   bandeau d'aluminium brossé
   └──────────────────────────────────────────┘
```

Décisions de Rusmir sur la disposition :
- « Le pouce d'abord » : le magnétoscope en bas, sous le pouce, avec les plus grandes touches ; la plaque d'aluminium
  réduite à un bandeau.
- **STOP avec les touches du magnétoscope**, à gauche de PLAY/PAUSE (il a refusé STOP en haut).
- **Touches dédiées VF, VO, ST FR, ST EN** à la place du bouton unique « Version ».
- **Rangée DIFFUSION** : une touche TV et une touche TÉLÉPHONE, avec la petite diode verte.
- **RETOUR en rouge.**
- Couleurs de la Philco : touches grises du magnétoscope, touches noires des réglages, zones cerclées de rouge.
- **Touches peu arrondies, à 90 % de leur case** (deux fois « 5 % plus petites ») pour laisser de l'air entre elles.
- **Petite touche LIGHT** en haut à droite, dans la bande de la fenêtre infrarouge, comme le bouton de
  rétroéclairage des télécommandes de l'époque (§ 8 bis).

Les inscriptions imprimées sont fixes (elles sont dans le rendu) : « RETOUR » seul, sans destination ; à la
confirmation, l'afficheur écrit en grand la question et la touche à rappuyer (§ 7).

La télécommande existe aussi dans Chrome sur ordinateur et sur tablette Android, où « Sur ce téléphone » s'appelle
aujourd'hui « Sur cet ordinateur » ou « Sur cette tablette » (`readHereLabel`, `CastPanels.tsx`). La touche
TÉLÉPHONE est donc rendue en trois variantes d'inscription — **TÉLÉPHONE, ORDINATEUR, TABLETTE** — dans les deux
états ; la page prend celle de l'appareil, par la même lecture que `readHereLabel` (mon choix, § 13).

## 5. Les touches

| Touche | Un appui | Voyant vert / afficheur |
|---|---|---|
| TV | rien ne change : « DÉJÀ SUR LA TV » | voyant toujours allumé (la télécommande n'existe que pour la télé) |
| TÉLÉPHONE | **avec confirmation** (§ 7), puis comme l'actuel « Sur ce téléphone » (`castToPhone`) : la télé s'arrête, le lecteur reprend au même endroit | — |
| RETOUR | **avec confirmation** (sauf fin du film, attente, liaison perdue, échec : § 8 ter), puis comme l'actuel « Retour » (`onBack`) : le lecteur se ferme, la télé continue | destination à la confirmation : borne ou vidéoclub (`castBackLabel`) |
| VF / VO | change la langue du son : la télé recharge l'autre fichier **à la même seconde**, sur la séance ouverte, repli sur l'ancienne version si la nouvelle échoue (spec du 19/11, § 4.3 c). Chaque touche pose le couple habituel de sa langue : **VF = VF sans sous-titres ; VO = VOSTFR quand le film a des sous-titres français, sinon VO sans sous-titres** ; ST FR et ST EN ajustent ensuite (§ 13). Appui sur la langue déjà jouée : rien ne se recharge | voyant sur la langue jouée ; « PAS DE VF POUR CE FILM » si elle n'existe pas |
| MUTE | coupe ou rétablit le son de la télé | voyant allumé tant que le son est coupé ; « MUTE » à la place du volume |
| ST FR / ST EN | allume ces sous-titres ; un second appui les coupe ; sans recharger le film (`castSubtitle`, déjà en place) | voyant sur la langue affichée ; « PAS DE ST FR POUR CE FILM » |
| TAILLE ST | normale → grande → très grande → normale, sur la télé, en cours de lecture (spec du 19/11, § 7.3) ; retenue sur l'appareil. Si la recette montre que le récepteur standard ne change pas le style en cours de lecture, la télé recharge le film à la même seconde, une seconde après le dernier appui (même mécanisme que VF/VO) (§ 13) | « ST GRAND » pendant 1,5 s |
| ⏮ REW | la télé revient au début et s'y met en pause ; à la fin du film, rembobine la cassette (§ 8 ter) | le compteur défile jusqu'à 0:00:00 (§ 13) |
| ◀◀ BACK / ▶▶ FF | ×2, puis ×4, puis vitesse normale, par sauts (spec du 19/11, § 7.2, essai du 21/11) | « REW x2 », « FF x4 » |
| ■ STOP | **arrêt de magnétoscope** (décision de Rusmir, 15/12, après essai sur la vraie télé : l'ancien « Arrêter », qui renvoyait le film en pause sur le téléphone, était brusque et faisait doublon avec TÉLÉPHONE) : la télé arrête le film et revient à son écran d'accueil, la séance Cast reste ouverte et la télécommande reste à l'écran ; **PLAY** relance le film à la même seconde (rechargement, comme VF/VO) ; ⏮ REW puis PLAY repart du début ; pour quitter : TÉLÉPHONE ou RETOUR | « ■ STOP », la position gardée au compteur |
| ▶ ❚❚ PLAY / PAUSE | lecture ou pause ; pendant un défilement, retour à la vitesse normale | « ▶ PLAY », « ❚❚ PAUSE » |
| VOL ▲ / ▼ | volume de la télé par pas ; maintenue, la touche répète ; ▲ rétablit le son coupé | « VOL 60 » |
| LIGHT | passe à la main du jour à la nuit et inversement (§ 8 bis) ; rien ne part vers la télé, la diode infrarouge reste éteinte | — |

Sur PC (Chrome, où le Cast existe aussi) les raccourcis actuels restent (Échap et E referment, Espace pilote la télé,
T change les sous-titres) ; ← et → déclenchent BACK et FF, M déclenche MUTE (mon choix, § 13).

## 6. L'appui

### 6.1 Ce que voit et sent le visiteur

1. Le doigt touche : la touche commence à descendre. Pendant **40 ms**, l'image « enfoncée » de cette touche apparaît
   en fondu par-dessus l'image « relevée ».
2. À 40 ms, fond de course : la touche est **rentrée légèrement dans le boîtier** (le bord du trou mange sa base, son
   ombre portée a disparu, sa face est un peu plus sombre — c'est ce que doit montrer le rendu « enfoncé »), la diode
   infrarouge du haut s'allume, le téléphone fait un **clac de 10 ms**, et **la commande part à ce moment-là**.
3. Le doigt se lève : la touche remonte en environ 60 ms, sans vibration.

Si le doigt quitte la touche avant les 40 ms (glissement, défilement), rien n'est envoyé : la touche n'a pas été
enfoncée jusqu'au bout.

La course de la touche dans le rendu est **20 % plus longue** que dans la première maquette, à la demande de Rusmir :
le déplacement entre les deux images doit se voir. Sa valeur exacte se fixe sur les images clés (§ 11).

### 6.2 La vibration

`navigator.vibrate(10)` au fond de course, et rien d'autre (décision du 15/12 : « on garde `navigator.vibrate` »,
valeurs minimales, l'essai de réglage fin est abandonné). Elle est enfermée dans **une seule petite fonction** : le jour
où un navigateur livrera la Web Haptics API (`navigator.playHaptics('align')`, « Proposed » chez Chrome en novembre
2026), on ne changera qu'elle.

Limites constatées et acceptées :
- Chrome demande la vibration à Android sans catégorie ; sur le Pixel de Rusmir, Android la range en « toucher »
  (usage TOUCH lu dans le service de vibration). Elle ne se sent donc pas si « Retour tactile » est à zéro (Paramètres
  › Son et vibreur › Vibreur et retour haptique › Retour haptique interactif › Retour tactile, chemin lu sur son
  Pixel), ni en mode silencieux (code de Chrome). C'est le réglage d'usine qui est actif : la plupart des visiteurs la
  sentiront. **Le Pixel de Rusmir a ce réglage à zéro, volontairement** : la vibration ne s'y vérifie que par le
  service de vibration (§ 12), jamais en lui demandant de changer son réglage.
- PC : pas de vibration ; l'enfoncement et la diode suffisent.
- La télécommande n'existe pas sur iPhone (pas de Cast depuis une page web).

### 6.3 Écarté

Une application Android autour du site (Trusted Web Activity) pourrait vibrer malgré le réglage ; c'est un chantier
à part, pour le jour d'une application du vidéoclub, pas pour la télécommande.

### 6.4 Pendant qu'une commande attend la télé

Aujourd'hui les boutons du film s'estompent et ignorent l'appui tant que la télé n'a pas accusé réception, tandis que
« Retour », « Sur ce téléphone » et « Arrêter » agissent toujours. Désormais la touche s'enfonce et vibre toujours (le
retour du doigt est local et immédiat) ; puis :
- **STOP, TÉLÉPHONE, RETOUR et TV agissent toujours**, attente ou pas, comme aujourd'hui ;
- le volume s'accumule et part dès que la télé a répondu (même principe que le curseur actuel, `volumeSettle`) ;
- pendant un défilement, PLAY/PAUSE, BACK et FF restent actifs (spec du 19/11, § 7.2) ;
- les autres commandes du film (lecture/pause hors défilement, sous-titres, version, MUTE, TAILLE ST, REW) font
  clignoter deux fois la diode et n'envoient rien : jamais un appui perdu sans signe.

### 6.5 Pendant un changement de version

La télécommande **reste à l'écran** pendant que la télé ouvre l'autre fichier (mon choix, § 13) : l'afficheur écrit
« CHARGEMENT DE LA VO… », STOP, TÉLÉPHONE, RETOUR et TV restent actifs, les autres touches suivent la règle du § 6.4.
Le panneau d'attente actuel ne remplace pas la télécommande pour un changement de version.

## 7. Les confirmations

Décision de Rusmir (15/12) : **RETOUR et le changement de diffuseur (TÉLÉPHONE) demandent une confirmation ; tout le
reste agit au premier appui**, STOP compris.

Forme (**décision de Rusmir du 15/12, après l'essai sur le Pixel** : le premier texte, « RETOUR À LA BORNE ? RAPPUYER »
sur une ligne, ne se voyait pas ; personne ne devinait qu'il fallait rappuyer) : pas de fenêtre par-dessus. Au premier
appui, **l'afficheur efface tout** (titre, compteur, état, volume) et affiche **en grand, sur toute sa largeur**, la
question puis la touche à rappuyer :
- RETOUR : « SORTIR ? » puis « RÉAPPUYER SUR RETOUR » ;
- TÉLÉPHONE : « SUR LE TÉLÉPHONE ? » puis « RÉAPPUYER SUR TÉLÉPHONE » (ORDINATEUR : « SUR L'ORDINATEUR ? » /
  « RÉAPPUYER SUR ORDINATEUR » ; TABLETTE : « SUR LA TABLETTE ? » / « RÉAPPUYER SUR TABLETTE »).
Un second appui sur **la même touche** dans le délai confirme ; un appui sur une autre touche annule (et cette autre
touche agit normalement) ; le délai écoulé annule aussi et l'afficheur revient à son contenu.

## 8. L'afficheur

Un écran à cristaux liquides gris-vert, rendu dans l'image (verre, reflets, cadre) ; son contenu est du texte vivant
posé dessus par la page, dans la police **« Afficheur 21 »** (§ 8.1). Trois lignes :
1. le nom de la télé et le titre du film (qui défile s'il est trop long) ;
2. le compteur du magnétoscope, en grand, et la durée totale — pas de barre, pas de pourcentage (décision du 20/11) ;
3. l'état (▶ PLAY, ❚❚ PAUSE, FF x2, REW x4…), la version jouée (VF, VOSTFR, VO, VO · ST EN…) et le volume.

Les messages (« PAS DE VF POUR CE FILM », « ST GRAND », repli de version) remplacent la ligne 3 le temps de les
lire ; ceux de plus d'une ligne défilent. Les confirmations, elles, occupent tout l'afficheur, en grand (§ 7). Majuscules, espace insécable avant « ? », « ! » et « : »
(règle des textes de la borne). Le contenu de l'afficheur est annoncé aux lecteurs d'écran.

### 8.1 La police : un afficheur à 21 segments (décision de Rusmir du 17/12)

Rusmir a refusé Courier Prime (« trop bien définie et moderne pour un appareil des années 90 sur LCD »), puis les deux
propositions suivantes : DSEG 7 et 14 segments (segments éteints en pavés sombres, Y, V, D et B illisibles :
« énormément d'artefacts qui rendaient l'affichage défectueux ») et la matrice de points. Il a demandé **21 segments**,
puis une police **plus grasse**, et a validé la maquette `2026-12-15-telecommande-retro/maquette-afficheur-21.webp`
(quatre écrans, à la densité du Pixel 9a).

- **« Afficheur 21 »**, police faite par nous, sans licence tierce. Source : `tools/afficheur-21/fabrique.py`
  (Python, fontTools), qui écrit le `.woff2` servi par le site et `couverture.txt`, la liste des caractères dessinés.
  Topologie du brevet de G. L. Mason (US 683,133, 1898, domaine public) : la croix à 16 segments, plus 4 coins et une
  pièce centrale. Dessin droit d'afficheur LCD des années 90, segments à pointes à 45°, fentes régulières.
- **Mesures** (en 1/1000 em) : cellule 660, cadre 124, barres intérieures et centre 100, diagonales 104, fente 18 ;
  dessin haut de 1 em ; chasse 0,78 em par caractère ; « : », « . », « ' » et « , » étroits, 0,3 em (une apostrophe
  dans une case entière se lisait comme une espace : « L 'ÉTÉ ») ; l'espace occupe une case entière.
- **Jamais un caractère coupé** (la raison pour laquelle Rusmir a écarté le glissement continu, § 8.2) : une ligne
  trop longue qui défile (titre, message) avance **d'un caractère entier à la fois** (une case, ou 0,3 em pour un
  caractère étroit), et la fenêtre ne montre que des caractères entiers ; le nom de la télé tient en 40 % de la ligne,
  coupé aux mots entiers sans finir sur un mot d'une lettre (premier mot trop long : coupé à un caractère entier), à
  deux cases au moins du titre — « TÉLÉVISEUR PIÈCE À VIVRE » s'écrit « TÉLÉVISEUR PIÈCE ». Le « X » allume ses quatre
  coins (sans eux il paraissait minuscule). « ı » est dessiné en I par la police elle-même.
- **Choix faits à la loupe** (densité 2,625), à ne pas défaire : « 1 » centré avec drapeau et pied (collé à droite, il
  se lisait comme une espace) ; « ? » avec un point sous le crochet (avec un jambage, il se lisait « 7 ») ; « ! » avec
  son trait et le même point (sans point, « MERCI ! » se lisait « MERCI ' ») ; « Y » en
  segments droits (à diagonales, il devenait un petit « y » une fois le trait épaissi) ; « V » en « |/ » (aucune
  combinaison ne dessine un vrai V ; le « U » se lisait « UOL »).
- **Pas de segments éteints** visibles, même très pâles : ils refaisaient des taches autour du compteur.
- **Pas d'accents**, comme sur un vrai afficheur : la police dessine É, È, À, Ç… avec la lettre de base, sans rien
  changer au texte (les lecteurs d'écran lisent toujours les accents). Un caractère que la police ne dessine pas ne
  s'affiche jamais dans une autre police : il est remplacé avant l'affichage (Œ → OE, Æ → AE, ß → SS, apostrophes et
  guillemets typographiques → ', & → +, « … » → ..., une lettre hors police par sa lettre de base — Ș → S, Ø → O,
  Ł → L, Đ → D —, tout autre → espace).
- **▶, ❚❚, ■ et ◀◀** ne sont pas des caractères mais des pictogrammes fixes de l'afficheur, dessinés par la page.
- **Tailles** : en lecture, le compteur à 42 cqh, la durée à 15 cqh, les petites lignes à 12 cqh (comme avant, la
  maquette les garde). Le dessin étant haut de 1 em, les plafonds des écrans en grand (§ 7, § 8 ter) et leur somme
  sont multipliés par 0,7 (somme 56 cqh au lieu de 80) ; la largeur se calcule caractère par caractère (0,78 / 0,3 em).
- Encre, ombre portée et encre de nuit inchangées.

### 8.2 Les annonces défilent par cases (décision de Rusmir du 17/12)

Maquette validée : `2026-12-15-telecommande-retro/maquette-annonce-defilante.mp4` (moitié du haut, « par cases » ;
Rusmir a écarté le glissement continu, où les lettres se font couper au bord de la vitre).

- **Quand** : à l'arrivée de chaque écran en grand du § 8 ter (fin du film, merci, rembobinage raté, attente, liaison
  perdue, échecs), et chaque fois que sa première ligne change (« CONNEXION… » puis « CHARGEMENT… »). Pas pour la
  question de confirmation (§ 7) ni pour une ligne qui répond à un appui sans changer la première ligne (« APPEL DE
  {TÉLÉ}… »).
- **Comment** : la première ligne, seule, en très grand (**70 cqh**), traverse l'afficheur **de droite à gauche, un
  caractère à la fois**, comme sur un vrai afficheur à segments : une fenêtre de la largeur de 6 cases de 0,78 × 70 cqh
  (ce qui tient dans la largeur utile de la télécommande), centrée ; le texte entre par la droite et avance d'un
  caractère entier toutes les **300 ms** jusqu'à sortir par la gauche (un caractère étroit — « . » de « … » écrit
  « ... » — avance de sa propre largeur) ; la fenêtre ne montre que des caractères entiers. Puis l'afficheur reste
  vide **350 ms**, et l'écran en grand s'affiche, complet et centré.
- **Une fois** par arrivée ; l'écran complet reste ensuite.
- **Un appui pendant le défilement** l'arrête et affiche l'écran complet ; la touche agit comme elle agirait sur l'écran
  complet (REW rembobine, PLAY réessaie…), et une touche sans effet le fait clignoter (§ 8 ter).
- **« Moins de mouvement »** (`prefers-reduced-motion`) : pas de défilement, l'écran complet tout de suite.
- Les lecteurs d'écran reçoivent l'écran complet dès l'arrivée, pas les étapes du défilement.
- Page cachée puis revenue : le défilement se calcule sur le temps écoulé (fini s'il aurait dû finir).

## 8 bis. La lumière : relief selon l'inclinaison, et mode nuit

Demandes de Rusmir (15/12) : se servir du capteur de lumière et du gyroscope du téléphone pour que l'ombre des touches
suive la position du téléphone — la télé est toujours en face, sa lumière arrive de face et projette l'ombre vers
l'arrière ; et, quand la lumière manque, que la télécommande s'illumine et que ses touches deviennent visibles dans
le noir « sans éclairer tout le téléphone ».

### Ce que la page peut lire (relu sur chromestatus.com le 15/12)

- **Le capteur de lumière, non.** « Ambient Light Sensor API » (fiche 5298357018820608) est « In developer trial
  (Behind a flag) » : il n'existe que derrière un réglage expérimental de Chrome, donc jamais chez un visiteur. La
  page ne sait pas s'il fait sombre dans la pièce.
- **L'inclinaison, oui** : l'événement `deviceorientation` (angles avant-arrière et gauche-droite) est servi par
  défaut sur une page HTTPS. Chrome prépare une demande d'autorisation pour lui (« DeviceOrientation Events
  permission request API », fiche 5915984063889408, « In development », mise à jour le 20/08/2026). La page appelle
  donc `DeviceOrientationEvent.requestPermission()` **si elle existe**, au premier appui sur une touche (il faut un
  geste du visiteur) ; sans réponse ou sur un refus, la lumière reste fixe. Le constructeur vérifie à l'étape 1
  (§ 11) ce que fait le Chrome du Pixel.
  **Mesuré le 15/12/2026 sur le Pixel 9a (Chrome 159.0.8154.58, `http://localhost` par `adb reverse`, contexte
  sécurisé)** : `DeviceOrientationEvent.requestPermission` **existe** et, appelée sans geste, se résout en `granted`
  sans fenêtre ; `deviceorientation` arrive sans geste ni autorisation : ~1 événement/s au repos (seulement quand
  l'angle change), 56/s en mouvement (562 en 10 s, écart maximal 100 ms), `beta` vu de −13,6° à 66,5°, `gamma` de
  −22,8° à 6,2°, jamais `null`, `absolute: false`.
- **Pas de boussole utile** : on suppose la télé droit devant le visiteur, au-delà du haut du téléphone.
- Écartés : la caméra avant comme posemètre (autorisation de caméra, témoin d'Android allumé, exposition automatique
  qui fausse la mesure) et le thème sombre du téléphone comme signal (Rusmir, 15/12).

### Le jour : l'ombre suit l'inclinaison (mon choix, annoncé à Rusmir le 15/12 sans objection)

- Blender rend, avec la même caméra, des **couches de lumière séparées** : une lumière d'ambiance douce, et des
  lumières qui tiennent le rôle de la télé. Proposition de départ : trois — rasante venue du haut un peu à gauche,
  rasante venue du haut un peu à droite, et de face. Chaque couche existe dans les deux états (relevée, enfoncée).
- La page additionne ces couches **en lumière linéaire**, avec des poids tirés de l'inclinaison :
  - téléphone presque à plat : lumière rasante venue du haut, ombres longues vers le bas de l'écran (vers le
    visiteur) ;
  - téléphone redressé vers la télé : lumière de face, ombres courtes ;
  - penché à gauche ou à droite : l'ombre se décale doucement de côté.
  L'ombre ne remonte jamais vers le haut de l'écran : la télé est toujours devant.
- Les mouvements sont lissés (environ 0,3 s) : la lumière glisse, elle ne tremble ni ne saute.
- Avec `prefers-reduced-motion`, sur PC (pas de gyroscope) et sans autorisation : lumière fixe, à la pose d'un
  téléphone tenu à environ 40°.
- Le mélange se fait dans un **petit canevas WebGL** (WebGL nu, sans R3F, comme la devanture extérieure
  `ExteriorScene.ts`) : un mélange en CSS additionnerait des valeurs encodées en sRGB et fausserait les demi-teintes.
  Ce même canevas affiche la touche enfoncée (il lit l'image « enfoncée » dans le rectangle de la touche) ; les zones
  d'appui restent des éléments de la page posés par-dessus. Il ne redessine que si l'inclinaison a changé ou qu'une
  touche bouge, et s'arrête quand la page est cachée. Sans WebGL : une image fixe, à la pose de 40°.

### La nuit : seules les inscriptions luisent

- **Aspect** (maquette v12, validée par Rusmir le 15/12) : le boîtier est presque noir ; **toutes les touches restent
  sombres**, celles du magnétoscope un peu moins que les autres pour qu'on devine leur forme, et **seules leurs
  inscriptions luisent d'un vert phosphorescent doux** ; le ■ de STOP et RETOUR luisent d'un rouge atténué ;
  l'afficheur a un rétroéclairage vert atténué ; les petits voyants verts ne changent pas. Rusmir a refusé les
  touches grises entièrement phosphorescentes (v11) et demandé une lueur plus faible : halo court et discret.
- **Relief la nuit aussi** (décision de Rusmir du 15/12 au soir, après l'essai sur le Pixel, qui remplace « pas de
  relief la nuit ») : même la nuit, **la télé allumée éclaire la télécommande de face**, faiblement, et c'est cette
  lumière que l'inclinaison doit faire bouger. Blender rend donc les couches de nuit sur le même principe que le
  jour : une couche **« nuit » sans la télé** (encres émissives, boîtier à peine éclairé, liseré) qui tient le rôle de
  l'ambiance, et **les trois lumières de la télé** (rasante haut gauche, rasante haut droite, face) à intensité de
  nuit, d'une teinte d'écran ; chacune relevée et enfoncée. La page les mélange en lumière linéaire avec les mêmes
  poids que le jour (§ ci-dessus) ; le passage jour ↔ nuit change de jeu de couches sans saut. Intensité et teinte
  réglées à l'image avec Rusmir (images clés : téléphone à plat, à 40°, redressé) avant le rendu complet.
- Passage du jour à la nuit et retour : fondu d'environ 0,9 s.
- **Déclencheur** (choix de Rusmir, 15/12) : **l'heure du coucher et du lever du soleil**. La page calcule elle-même,
  pour chaque date, le coucher et le lever du soleil à Paris, à l'heure de Paris : ni autorisation ni réglage. Après
  le coucher, la télécommande s'ouvre en mode nuit et y passe toute seule ; au lever, elle revient au jour.
- **LIGHT** inverse à la main. Le choix est gardé sur l'appareil (stockage local) **jusqu'au prochain coucher ou
  lever du soleil**, puis l'automatique reprend (mon choix) : un film volets fermés à 15 h reste en mode nuit, et le
  lendemain matin le jour revient de lui-même.
- Le mode nuit ne touche que la télécommande, pas le reste du site.

## 8 ter. La fin du film et les autres écrans du Cast, sur l'afficheur

Décision de Rusmir (16/12, « je valide le tout ») : à la fin d'un film sur la télé, on tombait soit sur l'écran néon
« BE KIND REWIND » du lecteur, d'un autre style, soit sur la borne sans un mot (film déjà rembobiné). Désormais **rien
ne part tout seul** : tant que le film concerne la télé, **c'est la télécommande qui reste à l'écran et son afficheur
qui parle**, dans son style. Il en va de même des panneaux d'attente, de « La télé ne répond plus » et des échecs du
Cast, qui avaient gardé l'ancien style. Maquette provisoire (vraie image, texte posé par la maquette) :
`docs/superpowers/specs/2026-12-15-telecommande-retro/maquette-fin-du-film.webp` et `maquette-ecrans-du-cast.webp` —
leur police (Courier Prime) est remplacée par « Afficheur 21 » (§ 8.1, maquette `maquette-afficheur-21.webp`), et
chaque écran arrive en faisant défiler sa première ligne (§ 8.2).

**L'écran en grand.** Comme la confirmation (§ 7), ces états effacent les trois lignes et écrivent en grand, centrées,
deux ou trois lignes : ce qui se passe, puis **ce qu'il faut faire et sur quelle touche**. Chaque ligne prend la plus
grande taille qui tient dans la largeur, et l'ensemble tient en hauteur. La ligne qui nomme la touche clignote
lentement (pas avec « moins de mouvement »). Le contenu est annoncé aux lecteurs d'écran.

**La fin du film** (phase `ended` du Cast pour ce film, que le lecteur soit resté ouvert ou rouvert par la puce
« Film terminé ») :

| État | Afficheur | Touches |
|---|---|---|
| Fin, pas rembobiné | « FIN DU FILM » / « REMBOBINER ? +1 CRÉDIT » / « APPUYER SUR REW » | **REW** rembobine ; **RETOUR** sort au premier appui |
| Rembobinage | les trois lignes habituelles : titre, compteur qui redescend jusqu'à 0:00:00, « ◀◀ REMBOBINAGE » et « +1 CRÉDIT À 0:00:00 » | **STOP** arrête le rembobinage, sans crédit, retour à l'état précédent ; **RETOUR** demande « SORTIR SANS LE CRÉDIT ? » / « RÉAPPUYER SUR RETOUR » |
| Rembobiné | « MERCI ! +1 CRÉDIT » / « SORTIR : APPUYER SUR RETOUR » | **RETOUR** sort au premier appui |
| Fin, déjà rembobiné | « FIN DU FILM » / « SORTIR : APPUYER SUR RETOUR » | **RETOUR** sort au premier appui |
| Crédit refusé ou réseau en panne | « REMBOBINAGE RATÉ » / « RÉESSAYER : APPUYER SUR REW » | **REW** recommence ; **RETOUR** sort |

- Le rembobinage dure **une minute** de temps réel, comme à la borne (`REWIND_MS`) : téléphone verrouillé pendant la
  minute, le crédit tombe au retour ; le crédit se réclame à son échéance, par le même
  appel que la borne (`claimRewind`, puis relecture du compte). **« MERCI ! +1 CRÉDIT » n'apparaît qu'une fois le
  crédit accordé** : en attendant la réponse, l'afficheur garde le rembobinage à 0:00:00 ; RETOUR sort au premier
  appui (la demande est partie), les autres touches clignotent. Le son de rembobinage de la borne
  (`REWIND_SOUNDS.rewind`) l'accompagne le jour où il existe ; silence d'ici là.
- Sortir (RETOUR) éjecte : le lecteur se ferme et le Cast oublie le film (plus de puce), comme « ÉJECTER » aujourd'hui.
  Un film sorti sans être rembobiné se rembobine plus tard à la borne (« Mon compte »), qui le propose déjà.
- La critique, proposée pendant le rembobinage du PC, n'est pas sur la télécommande : elle reste à la borne (au retour
  du film et dans « Mon compte ») et au vidéoclub.
- Toute autre touche (LIGHT excepté) fait clignoter deux fois la ligne de la touche à presser et la diode : jamais un
  appui perdu sans signe (§ 6.4).

**Les autres écrans du Cast** :

| Situation | Afficheur | Touches |
|---|---|---|
| Choix de la télé (fenêtre Google Cast ouverte par-dessus) | « CHOIX DE LA TÉLÉ… » / « DANS LA FENÊTRE GOOGLE CAST » | — |
| Connexion | « CONNEXION… » / nom de la télé / « ANNULER : APPUYER SUR STOP » | **STOP** et **TÉLÉPHONE** annulent ; **RETOUR** sort (la télé continue) |
| Lancement du film | « CHARGEMENT… » / titre / « ANNULER : APPUYER SUR STOP » | idem |
| La télé ne répond plus (phase `lost`) | « LIAISON PERDUE » / « RÉESSAYER : APPUYER SUR PLAY » / « TÉLÉPHONE : REGARDER ICI · RETOUR : SORTIR » | **PLAY** = l'ancien « Réessayer » (« LIAISON PERDUE » / « APPEL DE {télé}… » le temps de la réponse) ; **TÉLÉPHONE** = « Continuer sur ce téléphone » ; **RETOUR** = « Fermer » |
| Échec du Cast pour ce film : connexion, lancement, lecture sur la télé, liaison coupée, arrêt venu de la télé | première ligne selon le cas (« CONNEXION IMPOSSIBLE », « LE FILM NE DÉMARRE PAS », « LECTURE IMPOSSIBLE », « LIAISON PERDUE », « DIFFUSION ARRÊTÉE ») / « RÉESSAYER : APPUYER SUR PLAY » (« REPRENDRE : APPUYER SUR PLAY » après « DIFFUSION ARRÊTÉE ») / « TÉLÉPHONE : REGARDER ICI · RETOUR : SORTIR » | **PLAY** relance le film sur la télé, comme « Réessayer » ou « Sur la TV » du lecteur ; **TÉLÉPHONE** efface le message et lance la lecture ici ; **RETOUR** sort |

- Aujourd'hui ces échecs ferment la télécommande et laissent une ligne sous l'en-tête du lecteur : la télécommande
  disparaissait au moment où le visiteur la regardait.
  Un échec ne se remontre pas à la prochaine ouverture du lecteur : il est oublié quand le lecteur se ferme.
- Restent des lignes du lecteur (le film est revenu sur le téléphone pour une raison qui n'est pas un échec du Cast) :
  « Location terminée », « Vous êtes déconnecté… », « pas de source vidéo », « Cast indisponible » ; et, pendant la
  lecture sur la télé, le repli de version, déjà écrit sur l'afficheur.
- Dans l'attente, la liaison perdue, l'échec et la fin, **TÉLÉPHONE et RETOUR agissent au premier appui** : rien ne
  joue, et l'afficheur vient de dire quelle touche presser. La confirmation du § 7 reste pour tout le temps où le film
  joue ou est arrêté sur la télé, et pour RETOUR pendant le rembobinage (le crédit serait perdu).

**TÉLÉPHONE sur un film vu jusqu'au bout et pas rembobiné** (constaté au banc du 16/12) : le film revient sur le
téléphone et **reprend**, sans que « BE KIND REWIND » s'affiche par-dessus. La proposition à l'ouverture du lecteur reste
pour une ouverture, pas pour un retour de la télé.

## 9. Fabrication des images

- **Blender, piloté par le serveur MCP, Blender ouvert**, manuel lu avant chaque opération inconnue, chaque pose
  vérifiée à l'image (règle de Rusmir). Modèle fait par nous d'après la photo ; aucun modèle tiers.
- Référence : la photo envoyée par Rusmir, `~/Downloads/il_fullxfull.6050089143_bjak.webp` (1 600 × 1 600, vue de
  face ; photo d'annonce, jamais commitée ni publiée). Pour le relief des touches, leur hauteur, le caoutchouc et
  l'aluminium, le constructeur cherche lui-même d'autres photos de télécommandes de la même époque (profil, gros
  plans), comme simples références.
- Les fichiers de fabrication vivent dans `tools/telecommande/` (comme `tools/devanture-borne/`) : la scène, et un
  script qui rend les images et **exporte la position de chaque touche, de chaque voyant, de la diode et de la fenêtre
  de l'afficheur** dans un fichier de suivi. Ce fichier est la seule source des positions : la page n'en invente aucune.
- Sorties dans `public/telecommande/`, toutes au même cadrage : pour le jour, chaque couche de lumière (§ 8 bis) en
  « relevée » et en « enfoncée » ; pour la nuit, une « relevée » et une « enfoncée » ; et le fichier de suivi (qui
  porte aussi la touche LIGHT). Format et poids : à mesurer, en visant le plus léger qui ne se voit pas (les couches
  peuvent se contenter de la luminance ; les images « enfoncées » peuvent se réduire aux rectangles des touches). Les
  images du mode en cours sont chargées dès que le Cast démarre (sélecteur, connexion), pour que la télécommande
  apparaisse d'un coup ; celles de l'autre mode ensuite. (Elles ne sont pas sous `/models`, `/textures` ni
  `/basis` : le service worker ne les fige pas, aucun changement de `VERSION` n'est nécessaire.)
- Largeur de rendu calée sur le Pixel 9a (412 px CSS × 2,625 ≈ 1 080 px), avec de la marge en haut (au-dessus de
  l'afficheur) et en bas (bandeau d'aluminium) pour rogner selon la hauteur de l'écran.

### 9.1 Adaptation aux écrans

- La **zone utile** va de la fenêtre infrarouge (avec sa diode, qui signale chaque envoi) au bas de la zone
  MAGNÉTOSCOPE : elle est toujours entièrement visible. La fenêtre infrarouge est donc rendue juste au-dessus de
  l'afficheur, sans grande marge entre les deux.
- L'image prend la largeur de l'écran ; si l'écran est moins haut que l'image à cette largeur, on rogne d'abord le
  bandeau d'aluminium, puis la marge au-dessus de la fenêtre infrarouge, jamais la diode ; si la zone utile ne tient
  toujours pas, l'image est réduite pour tenir en hauteur et centrée sur un fond sombre.
- PC (fenêtre en paysage) : même règle, la télécommande centrée sur toute la hauteur, fond sombre.
- Hauteur de l'écran prise en tenant compte de la barre d'adresse mobile (unités `dvh`).

## 10. Ce qui change côté Cast

La machine du Cast (`src/cast/cast-machine.ts`) reste pure et testée par `node --test`. Elle gagne :
- le **changement de version** sur la séance ouverte (aujourd'hui une demande pour le film déjà joué est ignorée) :
  événement dédié, rechargement à la même seconde, un seul repli (spec du 19/11, § 4.3 c) ;
- le **défilement par sauts** ×2 / ×4, avec ses règles : arrêt en pause au début, retour à la lecture à 10 s de la
  fin, arrêt et reprise de la lecture si la page passe à l'arrière-plan, position envoyée au serveur à la fin du
  défilement seulement, plancher de 100 ms entre deux sauts (spec du 19/11, § 7.2 et § 10) ;
- le **retour au début** (déplacement à 0 puis pause) ;
- le **son coupé** (état lu sur la télé, pas supposé).

Le service (`src/cast/cast-service.ts`) gagne la taille des sous-titres (style du texte de la piste) et le son coupé.
Le reste (lecture/pause, volume, arrêt, sous-titres, accusés, reprise après arrière-plan, écran verrouillé) est
réutilisé tel quel.

## 11. Ordre de livraison et images clés

Règle de Rusmir : une image de chaque changement visible avant tout rendu long ; toute capture qui diffère d'un
visuel validé est annoncée comme provisoire.

1. **Modèle Blender et images clés** : la télécommande entière relevée, puis enfoncée, un gros plan d'une touche
   relevée/enfoncée, la nuit, et le jour sous deux lumières (téléphone à plat, téléphone redressé), montrés à Rusmir
   **avant** le rendu final. Rien ne se branche dans le site avant son accord. Vérifier aussi, sur le Pixel, si
   Chrome demande une autorisation pour l'inclinaison (§ 8 bis).
2. **La télécommande dans le site** avec ce qui existe déjà côté Cast : PLAY/PAUSE, volume, STOP, TÉLÉPHONE, RETOUR,
   ST FR/ST EN, TV ; l'afficheur, l'appui, la vibration, les confirmations. Lumière fixe à ce stade. Captures sur le
   Pixel.
3. **La lumière** : relief selon l'inclinaison, mode nuit, coucher et lever du soleil, LIGHT.
4. MUTE, TAILLE ST, ⏮ REW.
5. VF / VO sur la télé.
6. BACK / FF par sauts. **Décision de Rusmir (15/12) : il accepte le défilement tel quel** (images figées sans le
   son, à 2 ou 4 fois le temps réel, § 11.9 de la spec du 19/11) **et le jugera en direct** à la recette ; aucune
   démonstration préalable. Méthode et relevés de l'essai du 21/11 :
   `.superpowers/sdd/2026-11-20-versions-et-erreurs-de-lecture/essai-defilement/` du worktree de la borne. S'il ne
   lui plaît pas à la recette, le repli est un saut plus grand par appui ; BACK et FF gardent leur place.
7. Recette complète (§ 12).

## 12. À vérifier sur l'appareil (Pixel 9a, vidéoprojecteur « Téléviseur Pièce à vivre »)

- Chaque touche, sur la vraie télé ; l'afficheur suit l'état réel de la télé.
- Les vibrations partent : lues dans le service de vibration d'Android (sur le Pixel de Rusmir elles y sont
  « ignorées » à cause de son réglage, c'est attendu ; elles doivent y figurer, une par appui, au fond de course).
- VF ↔ VO : durée de la coupure, reprise à la bonne seconde, repli.
- BACK / FF : cadence des images sur la télé, vitesse réelle ×2 / ×4, reprise nette, téléphone verrouillé.
- Taille des sous-titres : effet réel sur le vidéoprojecteur.
- Lumière : l'ombre suit l'inclinaison sans trembler ni saccader ; l'ombre ne remonte jamais vers le haut ; le
  mode nuit s'allume après le coucher du soleil (heure de l'appareil avancée pour l'essai) ; LIGHT inverse, et
  l'automatique reprend au coucher ou au lever suivant ; la nuit, l'écran reste sombre et rien n'éblouit ; aucune
  chauffe ni consommation anormale pendant un film entier sur le Pixel.
- Écrans : 360 × 780, 393 × 852, 412 × 915, et Chrome du Mac.
- Rien de la télécommande actuelle n'a régressé (liste du § 2, « à éviter »).

## 13. Mes choix, à corriger si Rusmir n'est pas d'accord

- **ST EN** et non « ST VO » : nos fichiers n'ont que des sous-titres français et anglais ; pour un film japonais,
  « ST VO » serait faux.
- **VO passe en VOSTFR** quand le film a des sous-titres français ; ST FR les coupe pour la VO pure. Autre
  possibilité : VO donne la VO sans sous-titres.
- **Pas de touche EJECT** : sur la télé elle ferait comme STOP.
- **Confirmation par second appui sur la même touche dans les 3 s**, l'afficheur clignote ; pas de fenêtre.
- **TV** dit « DÉJÀ SUR LA TV ».
- **⏮ REW** : déplacement direct au début, pause, compteur qui défile sur l'afficheur ; pas d'animation de
  rembobinage de deux minutes comme sur le PC.
- **VOL ▲ rétablit le son coupé**, comme sur une télé.
- **Appui** : la commande part au fond de course (40 ms) et rien n'est envoyé si le doigt quitte la touche avant.
- ~~Panneaux d'attente et de liaison perdue inchangés.~~ Remplacés par l'afficheur (§ 8 ter, décision du 16/12).
- **Fin du film** (§ 8 ter) : rembobinage d'une minute comme à la borne ; STOP l'arrête sans crédit ; RETOUR sort au
  premier appui sauf pendant le rembobinage ; pas de critique sur la télécommande.
- **Attente, liaison perdue, échec, fin** : TÉLÉPHONE et RETOUR au premier appui (§ 8 ter).
- **Raccourcis PC** ajoutés : ← → (BACK, FF), M (MUTE).
- **Touche TÉLÉPHONE en trois inscriptions** (TÉLÉPHONE, ORDINATEUR, TABLETTE) selon l'appareil (§ 4).
- **VF = VF sans sous-titres** (couple habituel), symétrique de VO = VOSTFR ; ST FR et ST EN ajustent ensuite.
- **La télécommande reste à l'écran pendant un changement de version** (§ 6.5) ; STOP, TÉLÉPHONE, RETOUR et TV
  agissent toujours, même quand une commande attend la télé (§ 6.4).
- **TAILLE ST** : si le style ne change pas en cours de lecture, rechargement à la même seconde (§ 5).
- **Recadrage** : le bandeau d'aluminium est rogné en premier, la fenêtre infrarouge et sa diode jamais (§ 9.1).
- **Relief du jour par couches de lumière** rendues dans Blender et mélangées en lumière linéaire dans un canevas
  WebGL, avec lissage ; lumière fixe à 40° sans gyroscope, sans autorisation ou avec `prefers-reduced-motion`
  (§ 8 bis).
- **Pas de relief la nuit** : ce sont les inscriptions qui éclairent.
- **LIGHT garde son choix jusqu'au prochain coucher ou lever du soleil**, puis l'automatique reprend ; LIGHT
  n'allume pas la diode infrarouge.
- **Coucher et lever du soleil calculés pour Paris**, quel que soit l'endroit où se trouve le visiteur.
- **Afficheur 21** (§ 8.1, validé à l'image par Rusmir le 17/12) : pas de segments éteints visibles ; caractères hors
  police remplacés (Œ → OE, & → +, autre → espace) plutôt qu'affichés dans une autre police.
- **Défilement des annonces** (§ 8.2, règle proposée à Rusmir et validée le 17/12) : à chaque écran en grand du
  § 8 ter, attente comprise ; une fois par arrivée ; un appui l'arrête et la touche agit ; sans défilement avec « moins
  de mouvement ».

## 14. Laissé au constructeur

Noms des fichiers et des composants ; format du fichier de suivi ; mise en page exacte des lignes de l'afficheur ; format et compression des images (après mesure) ; pas du volume et cadence de
répétition ; forme des événements nouveaux dans la machine du Cast ; découpe en fichiers (aucun ne dépasse
1 000 lignes, `VHSPlayer.tsx` ne grossit pas) ; texte exact des messages de l'afficheur dans l'esprit du § 8 ;
nombre et direction exacts des couches de lumière, et calcul de leurs poids à partir des angles, dans l'esprit du
§ 8 bis (validés sur les images clés) ; méthode de calcul du coucher du soleil (une formule astronomique courante,
testée par `node --test` sur quelques dates connues).

## 15. Contraintes

- `AGENTS.md` : jamais de `disabled` ; zones d'appui d'au moins 48 px ; logique de décision pure, testée par
  `node --test` ; fichiers de code sous 1 000 lignes ; espace insécable avant « ? », « ! », « : ».
- `src/cast/cast-service.ts` fait déjà 1 015 lignes, au-dessus de la limite et sans exception dans
  `tests/architecture/file-size.test.mjs` : y ajouter la taille des sous-titres et le son coupé oblige à le découper
  d'abord.
- Ports de ce worktree : 3004 et 3005 ; jamais 3000 ni 3001.
- Commits locaux ; rien n'est poussé sans l'accord de Rusmir ; captures montrées avant de pousser.
- Jamais `git add -A` ; ne pas commiter `AGENTS.md` (modification locale en cours), `.env`, `zone.db`.
