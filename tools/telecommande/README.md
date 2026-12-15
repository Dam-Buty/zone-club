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
- **Teintes** mesurées contre la maquette (rendu « Standard », pas AgX qui délavait RETOUR en rose) : boîtier ≈ (42, 43, 45)
  contre (46, 48, 52).
- **Touches** : 0,7 mm hors du boîtier relevées ; enfoncées, le dessus finit **0,25 mm sous la face**, dans son trou.
  Les essais à 2 / 1,4 / 1,19 mm « ressortaient trop », et 0,2 → 0,17 mm pour l'enfoncée ne se voyait pas.
- **Lumière de la télé** (Light Groups `haut_gauche`, `haut_droite`, `face`, plus `ambiance`) : rasantes à ~21° au-dessus
  du plan (90 W), face 48 W pour que le téléphone redressé soit aussi lisible qu'à plat.
- **Nuit** calée sur `maquette-nuit.webp` : seules les inscriptions luisent d'un vert doux, l'aluminium s'éteint, et un
  **liseré infime** s'échappe autour de chaque touche (`fuites()`, émission 0,042, choisie au même cadrage contre 0,051
  et 0,06 ; 0,12 et 0,3 « trop vus »).
- **Cadrage** : caméra orthographique inclinée de 15° depuis le bas (une touche enfoncée descend à l'image), 1 080 px de
  large, 2 mm de marge en haut, 0,6 mm sous la face (vu d'en dessous, le bout du boîtier ferait une bande noire).

Le texte de l'afficheur, les voyants allumés et la diode ne sont **pas** dans les images : la page les dessine en direct.
