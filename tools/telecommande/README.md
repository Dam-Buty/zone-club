# La télécommande rétro du Cast — modèle Blender

Les images de la télécommande plein écran (spec `docs/superpowers/specs/2026-12-15-telecommande-retro-design.md`)
sont rendues dans Blender à partir de deux fichiers, qui sont la seule source :

| Fichier | Rôle |
|---|---|
| `geometrie.json` | Les cotes en mm, relevées sur la maquette v12 validée (`…/2026-12-15-telecommande-retro/maquette-disposition.webp`) : boîtier, cases des 17 touches (`tv, telephone, retour, vf, vo, mute, st-fr, st-en, taille-st, light, rew, back, ff, stop, play, vol-plus, vol-moins`), voyants, diode, afficheur, zones imprimées, aluminium, hauteur et course des touches. Origine en haut à gauche de la face avant, y vers le bas. |
| `scene.py` | La scène reconstruite pièce par pièce. Aucune valeur de forme n'y est inventée : tout ce qui se place vient de `geometrie.json`. |

Le `.blend` n'est **jamais commité** : `travail/` (ignoré) garde une copie de travail et les images clés.

## Reconstruire

Dans le Blender **ouvert**, piloté par le MCP officiel (règle du dépôt : chaque pose vérifiée à l'image) :

```python
import os
D = '<chemin>/tools/telecommande'
os.environ['TELECOMMANDE_DIR'] = D
ns = {'__name__': 'scene_tc'}
exec(open(D + '/scene.py').read(), ns)
ns['construire'](['reglages', 'boitier', 'touches', 'bande_ir', 'afficheur', 'impressions', 'inscriptions',
                  'voyants', 'aluminium', 'fuites', 'camera', 'lumieres'])
ns['poser']('releve')        # ou 'enfonce'
ns['nuit'](True)             # ou False
```

L'ordre compte : `boitier` crée les trous des touches (objet `TC_Trous`) que `bande_ir` réutilise pour LIGHT, et
`inscriptions` / `voyants` se parentent aux touches. Chaque partie se relance seule (elle retire d'abord ses objets,
préfixe `TC_`). Vérifié le 15/12/2026 : la scène reconstruite dans un Blender vierge (`--factory-startup`) donne la même
image que la scène de travail (écart moyen nul).

## Ce que Rusmir a tranché (15/12/2026, sur images clés)

- **Trois pièces**, comme la maquette et sa Philco : vitre infrarouge rouge presque noire sur tout le haut (diode au
  milieu, LIGHT en pilule dedans), boîtier, embout d'aluminium brossé vertical en bas avec « ZONE CLUB » (Arial Black).
- **« RETOUR » seul**, sans « AU VIDÉOCLUB » dessous (retiré le 15/12) : venu de la borne, RETOUR y ramène ; la
  destination s'écrit sur l'afficheur à la confirmation (spec § 4).
- **Teintes** mesurées contre la maquette (rendu « Standard », pas AgX qui délavait RETOUR en rose) : boîtier ≈ (42, 43, 45)
  contre (46, 48, 52).
- **Touches** : 0,7 mm hors du boîtier relevées ; enfoncées, le dessus finit **0,25 mm sous la face**, dans son trou.
  Les essais à 2 / 1,4 / 1,19 mm « ressortaient trop », et 0,2 → 0,17 mm pour l'enfoncée ne se voyait pas.
- **Lumière de la télé** (Light Groups `haut_gauche`, `haut_droite`, `face`, plus `ambiance`) : rasantes à ~21° au-dessus
  du plan (90 W), face 48 W pour que le téléphone redressé soit aussi lisible qu'à plat.
- **Nuit** calée sur `maquette-nuit.webp` : seules les inscriptions luisent d'un vert doux, l'aluminium s'éteint, et un
  **liseré infime** s'échappe autour de chaque touche (`fuites()`, émission 0,042, choisie au même cadrage contre 0,051
  et 0,06 ; 0,12 et 0,3 « trop vus »). **La télé éclaire encore la nuit**, faiblement : ses trois lumières restent à
  `NUIT_TELE` = 0,10 de leur force du jour (dosage A choisi par Rusmir le 15/12 au soir sur images clés, contre B 0,20,
  C 0,35 et D 0,6 avec moins de pièce), pour que l'ombre suive l'inclinaison la nuit aussi (§ 8 bis).
- **Cadrage** : caméra orthographique inclinée de 15° depuis le bas (une touche enfoncée descend à l'image), 1 080 px de
  large, 2 mm de marge en haut, 0,6 mm sous la face (vu d'en dessous, le bout du boîtier ferait une bande noire).

Le texte de l'afficheur, les voyants allumés et la diode ne sont **pas** dans les images : la page les dessine en direct.

## Fabriquer les images du site

```bash
tools/telecommande/fabrique.sh          # 128 échantillons par défaut
```

1. `rendu.py` (Blender en tâche de fond, `--factory-startup`, GPU Metal) reconstruit la scène et rend **une image par
   couche de lumière** (`ambiance`, `haut-gauche`, `haut-droite`, `face`), relevée et enfoncée, **de jour et de nuit**,
   et les variantes ORDINATEUR / TABLETTE de la touche TÉLÉPHONE (son seul rectangle). Ce qui luit de soi-même (encres de
   nuit, afficheur, liseré) appartient à la couche `ambiance` : `lumieres_seules()` l'éteint le temps des trois couches
   de la télé, sinon la page le compterait plusieurs fois. Un rendu que Metal abandonne (« victim of GPU
   error/recovery ») est refait, deux fois au plus. Une image par couche plutôt que
   les passes de Light Group : Cycles ne débruite pas ces passes. Vérifié le 15/12 : la somme des quatre couches
   redonne le rendu complet de Blender (écart moyen 1,7 sur 255). Il écrit aussi `projections.json` : chaque position
   projetée par la caméra de la scène — **la page n'en invente aucune**.
2. `sorties.py` passe chaque rendu en WebP sRGB (la courbe de la vue « Standard »), compose `fixe-*` et `nuit-*` (les
   couches du jour, ou de la nuit, mélangées en lumière linéaire à la pose de repos, téléphone tenu à 40°) et écrit
   `public/telecommande/suivi.json`.

Les images sont **opaques, sur fond noir** : la page pose la télécommande sur `#000` (champ `fond` du suivi).

### Le fichier de suivi (`public/telecommande/suivi.json`)

Pixels de l'image (origine en haut à gauche) ; `taille` : 1 080 de large, la hauteur sort du cadrage de la caméra.

| Champ | Contenu |
|---|---|
| `zoneUtile` | `{haut, bas}` : de la vitre infrarouge au bas du magnétoscope, toujours visible (§ 9.1 de la spec) |
| `touches.<id>` | `{x, y, l, h}` : le trou de la touche (zone d'appui) ; `repeint` : le rectangle à reprendre dans l'image « enfoncée » quand la touche s'enfonce (son trou et son ombre portée, sans jamais toucher une autre touche, puisque l'image « enfoncée » les a toutes enfoncées) ; `dyEnfonce` : de combien de pixels le dessus de la touche descend à l'image |
| `voyants.<id>`, `diode` | `{x, y, r}` : centre et rayon (voyant : sur la touche relevée ; il descend de `dyEnfonce` avec elle) |
| `afficheur` | `{x, y, l, h}` : la vitre de l'afficheur, où la page écrit |
| `varianteTelephone` | le rectangle que couvrent les images `telephone-*` |
| `couches`, `poseFixe` | l'ordre des couches ; la pose de repos (`beta` 40, `gamma` 0) et ses poids |
| `images` | `jour.<couche>.<état>`, `fixe.<état>`, `nuit.<état>` (la nuit fixe, à 40°), `nuitCouches.<couche>.<état>`, `telephone.<variante>.<couche\|nuit\|fixe>.<état>`, `telephone.<variante>.nuitCouches.<couche>.<état>` |

### Les poids des couches (`poids()` de `sorties.py`)

`beta` : 0 = téléphone à plat, 90 = redressé vers la télé ; `gamma` < 0 : penché à gauche.
`haut-gauche` = cos²(beta) × borne(1 − c), `haut-droite` = cos²(beta) × borne(1 + c), avec c = gamma / 45 borné à ±1
et borne() qui ramène dans [0, 1] (en penchant, la rasante du côté opposé s'éteint) ;
`face` = sin²(beta) ; `ambiance` = 1. À plat et redressé sont les deux images clés validées par Rusmir. **La page
(tâche 12, `lightWeights`) reprend ce modèle** : à la pose de repos, elle doit retrouver `poseFixe.poids`.

Les couches sont en couleur et non en luminance seule : RETOUR, l'afficheur et l'aluminium portent leur teinte dans
chaque couche.

### Poids, qualité et vérifications (mesurés le 15/12/2026, 128 échantillons)

| Mode | Ce que la page charge | Poids |
|---|---|---|
| Jour (relief selon l'inclinaison) | 4 couches × relevée et enfoncée | 474 Ko |
| Repli sans WebGL | `fixe` relevée et enfoncée | 142 Ko |
| Nuit (relief selon l'inclinaison) | 4 couches × relevée et enfoncée | 157 Ko |
| Repli de nuit sans WebGL | `nuit` relevée et enfoncée | 83 Ko |
| Variantes de TÉLÉPHONE | 3 appareils × 6 images × 2 états (un visiteur n'en charge qu'une, ~30 Ko) | 90 Ko |

**Qualité WebP 90**, choisie sur ce que la page affiche vraiment, la somme des quatre couches décodées (pose de 40°,
quatre couches relevées) :

| Qualité | Poids | PSNR | Grain du caoutchouc (à la définition du Pixel) |
|---|---|---|---|
| 60 | 96 Ko | 40,1 dB | effacé |
| 70 | 107 Ko | 40,9 dB | effacé |
| 80 | 140 Ko | 42,0 dB | effacé |
| 85 | 175 Ko | 42,9 dB | nettement adouci |
| **90** | **243 Ko** | **44,0 dB** | à peine adouci |
| 95 | 418 Ko | 44,6 dB | presque intact |
| sans perte | 3 246 Ko | 55,6 dB | intact |

Le « plus léger qui ne se voit pas » (§ 9 de la spec) : sous 90, le grain du caoutchouc, qui fait le photoréalisme,
disparaît ; 95 coûte 70 % de plus pour presque rien.

Vérifications de la chaîne :

- **Rien n'émet de jour** : sans lumière ni ambiance, l'image est noire (max 8 × 10⁻⁶). La somme des couches ne compte
  donc aucune émission plusieurs fois.
- **Additivité, zone par zone** : à 40°, somme pondérée des couches contre un rendu complet aux énergies × poids, en
  sRGB — afficheur, RETOUR, PLAY, VF, vitre infrarouge, aluminium : moyennes égales à 0,1 près, écart moyen 0,04 à
  0,58 ; image entière : écart moyen 0,32, 99ᵉ centile 2,0.
- **Hautes lumières** : les couches rasantes dépassent 1 sur 0,007 % des pixels (reflets ponctuels, max 1,49),
  écrêtés par le WebP 8 bits ; négligeable.
- **Variantes de TÉLÉPHONE** rendues sur leur seul rectangle : alignées au pixel sur l'image entière (écart moyen sur
  les bords 0,00035 en linéaire, contre ~0,003 décalé d'une ligne).
