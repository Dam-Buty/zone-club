# Sous-sol : maquette et trajet jouable — plan de travail

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Livrer les étapes 1 et 2 du § 11 de la spec : la maquette en volumes validée par Rusmir, puis le trajet complet jouable avec elle (digicode vérifié au serveur, sas, grille, levier, descente, cave vide où l'on marche, remontée), mesuré sur le Pixel 9a.

**Architecture:** Une machine à états pure (`trajetReduce`) décide de tout ; une tranche du store l'alimente et exécute ses effets, comme pour le Cast. Le joueur et la cabine ne bougent pas en hauteur : c'est le « bâtiment » (sas, cage, palier, cave) qui défile autour d'eux, la boutique étant cachée derrière la porte refermée. Sas, cabine et cave sont des modèles Blender à lumière cuite, en matériaux non éclairés, chargés à part (jamais avec la boutique) et compilés hors de vue avant d'être montrés.

**Tech Stack:** Next.js 16, React 19, R3F, three r187 WebGPU + TSL, Zustand 5, `cookie-signature`, `node --test`, Blender 5.3 piloté par le MCP.

**Spec:** `docs/superpowers/specs/2026-12-19-sous-sol-monte-charge-design.md` (commit `9736014`). L'exécutant lit les deux.

**Hors de ce plan** (un plan chacun, écrit après la validation de l'étape 2) : étape 3 (modèles finis, matériaux, lumière définitive, sonde d'irradiance), étape 4 (sons et vibrations, skill `sons-de-jeu`), étape 5 (mise en production). Les sons et vibrations existent ici comme effets de la machine, branchés sur un port muet.

## Global Constraints

- Pile figée : three **0.187** (`three/webgpu`, `three/tsl`), aucune dépendance nouvelle.
- Tests : `node --test`, fichiers `tests/**/*.test.mjs` ; les modules purs sont importés avec leur extension `.ts` (comme `tests/domain/remote-logic.test.mjs`) et n'importent aucune valeur sans extension.
- Aucun nouveau fichier au-dessus de **1 000 lignes** (`tests/architecture/file-size.test.mjs`). `Controls.tsx` (1 672) et `InteriorScene.tsx` (1 489) ne reçoivent que des branchements, et `Controls.tsx` doit finir **plus court** qu'aujourd'hui (tâche 4).
- Base de tests : `npm run test:phase` échoue déjà sur **9 tests** connus (dont le budget de taille) ; rien de plus ne doit échouer. Comparer dans la même passe que `main`.
- Serveur de développement : **port 3001** (`PORT=3001 npm run dev`), jamais 3000.
- Ce que paie un visiteur qui ne touche jamais au digicode : **rien** (spec § 6) — aucun téléchargement, aucune lumière, aucune compilation de plus dans la boutique, à part le boîtier du digicode (tâche 11).
- Aucune image de plus de **50 ms** pendant le trajet et à l'arrivée, sur le Pixel (spec § 6).
- Jamais de `<button disabled>` ; zones d'appui de **44 px** au moins sur téléphone.
- Le code du digicode n'est **jamais** dans le JavaScript du site ; il vient de la variable `SOUS_SOL_CODE` du serveur.
- Tout fichier ajouté ou changé sous `public/models/` ou `public/textures/` impose de monter `VERSION` dans `public/sw.js` (`'v7'` → `'v8'`, une seule fois dans ce plan, tâche 3).
- Tout travail 3D se fait dans Blender ouvert, piloté par le MCP, la doc du manuel lue d'abord, chaque pose vérifiée à l'image. Les images clés sont montrées à Rusmir **avant** tout rendu de plus de quelques minutes ; une image provisoire se dit provisoire.
- Textures et modèles tiers : CC0, ou CC BY / CC BY-SA avec crédit, jamais d'usage commercial interdit.
- Libellés et messages à l'écran : en français, textes exacts de la tâche 5 (table `MESSAGES`).
- Jamais `git add -A` : chaque commit nomme ses fichiers.

## Review Focus

1. **Le rayon de visée traverse ce qui est caché.** `Raycaster` de three ne regarde pas `visible` : depuis la cave (mêmes x et z que la boutique), viser un mur ne doit jamais cibler une K7, Michel ou la porte de sortie de la boutique cachée ; depuis la boutique, viser le mur du fond ne doit jamais cibler la grille ou le levier derrière lui. Test : tâche 12, `premierImpact`.
2. **Le joueur quitte le vidéoclub ou la scène se démonte en plein trajet** (porte de sortie juste après le code, retour à la devanture, scène libérée par la borne). En revenant, il doit retrouver une boutique normale, porte fermée, sans minuteur qui se déclenche dans le vide. Test : tâche 5 (`RESET`) et tâche 8 (minuteurs annulés).
3. **Gestes en rafale ou au mauvais moment** : levier pendant que la porte se ferme, grille pendant le trajet, double appui sur VALIDER, touche tapée pendant la vérification. Rien ne doit se lancer deux fois, et rien ne reste bloqué. Test : tâche 5.
4. **Le réseau lâche** : le code ne peut pas être vérifié, le modèle du trajet ou du sous-sol n'arrive pas. Le joueur doit toujours avoir une issue et un mot qui le dit. Test : tâche 5 (`*_ECHEC`, `CODE_PANNE`) et tâche 8.
5. **Le joueur hors de toute zone de marche** après un changement de zones (porte qui se referme sur le seuil, arrivée en bas, cave pas encore allumée). Il doit être ramené dans la zone la plus proche, jamais coincé ni téléporté loin. Test : tâche 4 (`borneDansZones`).

## Décisions du plan (prises par moi, à relire par Rusmir)

La spec laisse ces points au constructeur (§ 12) ; les voici tranchés pour que les tâches soient univoques.

1. **La porte rouge se referme d'elle-même** (un groom) quand le joueur ferme la grille de la cabine en haut, et quand il revient dans la boutique depuis le sas. Pendant le trajet, la boutique n'est donc jamais visible : elle est **cachée** dès le départ, et seul le bâtiment du sous-sol défile. Le code est redemandé à chaque passage (spec § 5.1). En remontant, le joueur rouvre la porte de l'intérieur sans code (spec § 5.3).
2. **Le trajet couvre un vrai étage** de 3,2 m (2,8 m + 0,4 m de dalle) : sas, dalle, puis palier défilent dans la grille. Vitesse de croisière 0,36 m/s, ce qui donne environ 10,2 s avec l'élan et le freinage, dans la fourchette de la spec (8 à 10 s, à régler à l'essai).
3. **Rien ne prolonge le trajet** : la porte ne s'ouvre qu'une fois le décor du trajet (sas, cabine, cage, palier) prêt, et la boutique reste montée (cachée) pendant qu'on est en bas. La destination est donc toujours prête à l'arrivée. Seule la cave peut attendre, dans le noir, comme le veut la spec (§ 5.4). Si la mesure de la tâche 16 impose de libérer la boutique, la remontée devra attendre, et ce sera un plan à part.
4. **Le clavier** : touches 0 à 9, `✱` pour effacer, `#` pour valider ; au PC, les chiffres, Retour arrière et Entrée. Le code fait de 1 à 8 chiffres.
5. **La cave s'allume par paliers**, un par ampoule : l'intensité de sa lumière cuite monte d'un cran à chaque ampoule allumée. L'allumage ampoule par ampoule avec sa propre lumière cuite viendra à l'étape 3.
6. **Le levier** s'abaisse au départ et remonte de lui-même à l'arrivée.
7. **Le boîtier du digicode** fait partie de la boutique et se charge avec elle (c'est le seul ajout). Ses matériaux reprennent le type sans texture déjà présent dans la boutique (`meshStandardMaterial` sans carte), pour n'ajouter aucune compilation.
8. **Dans la cabine**, la grille ne se manœuvre que de l'intérieur ; de l'extérieur, un mot le dit (« Entrez dans la cabine »).
9. **Les cotes vivent dans un seul fichier**, `src/data/sous-sol-cotes.json`, écrit par l'export Blender (même principe que les mises en page de la devanture) ; le code ne recopie aucune dimension.

## Structure des fichiers

| Fichier | Rôle |
|---|---|
| `tools/sous-sol/sous-sol.blend` | Maquette (puis modèles finis). Commitée, comme les `.blend` de `tools/devanture-borne/main/`. |
| `tools/sous-sol/export.py` | Cuisson rapide + export des trois GLB et des cotes. Sans interface : `blender -b … -P …`. |
| `tools/sous-sol/README.md` | Prérequis, commande, noms de nœuds obligatoires. |
| `public/models/sous-sol/digicode.glb` · `trajet.glb` · `cave.glb` | Boîtier (avec la boutique) · sas, cabine, cage, palier · coque de la cave. |
| `src/data/sous-sol-cotes.json` | Les cotes, seule source des positions côté site. |
| `src/components/interior/collision-zones.ts` | Zones de la boutique et `checkCollision`, sortis de `Controls.tsx`. |
| `src/components/interior/back-wall.ts` | Le mur du fond percé à la porte (pur). |
| `src/sous-sol/lieux.ts` | Zones de marche et obstacles selon l'état, lieu du joueur (pur). |
| `src/sous-sol/trajet-machine.ts` | La machine (pur, aucun import de valeur). |
| `src/sous-sol/trajet-cinematique.ts` | Position du bâtiment et secousses en fonction du temps (pur). |
| `src/sous-sol/contenu.ts` | La liste des objets de la cave (vide) et l'objet d'essai (pur). |
| `src/sous-sol/preparation.ts` | File de compilation sérialisée et caméra jumelle. |
| `src/sous-sol/trajet-service.ts` | La seule partie impure : exécute les effets (minuteurs, serveur, ports). |
| `src/sous-sol/visee.ts` | Premier impact visible, libellés de visée (pur). |
| `src/store/slices/sous-sol.ts` | Le seul appelant du service ; publie `trajet`. |
| `src/components/sous-sol/PortePrivee.tsx` · `Digicode.tsx` | Côté boutique, chargés avec elle. |
| `src/components/sous-sol/TrajetDecor.tsx` · `CaveDecor.tsx` | Chargés à part (`React.lazy`). |
| `src/components/sous-sol/SousSolMount.tsx` | Monte les deux décors au bon moment et envoie `*_PRET`. |
| `src/components/sous-sol/SousSolOverlay.tsx` | Mots à l'écran, clavier au PC, geste retour, « Retour » sur téléphone. |
| `lib/sous-sol-code.ts` · `app/api/sous-sol/code/route.ts` | Vérification du code, cookie signé. |

---

## Étape 1 — Références et maquette (Rusmir valide sur images)

### Task 1: Planche de références

**Files:**
- Create: `docs/superpowers/sous-sol/references.md` (sources, licences, ce qu'on retient de chaque image)
- Create: `.superpowers/sous-sol/references/` (les images, hors git : elles ne sont pas à nous)

- [ ] **Step 1 : Chercher des images réelles**, au moins 6 par sujet : monte-charges industriels américains à grille en accordéon (cabine ajourée, levier de manœuvre, repères d'étage dans la cage) ; caves et sous-sols en brique brute (sol béton, poutres, tuyaux) ; ampoules nues sur fil et baladeuses de chantier ; boîtiers de digicode muraux des années 80-90.
- [ ] **Step 2 : Écrire `references.md`** : pour chaque image, l'adresse, la licence, et en une ligne ce qu'elle fixe (proportions de la cabine, pas de la grille, couleur de la brique, hauteur du levier…). Finir par les cotes qu'on en tire pour la cabine (proposition de la spec : de l'ordre de 2 × 2,2 m).
- [ ] **Step 3 : Montrer la planche à Rusmir** (une page avec les images, ou les images elles-mêmes) et noter sa réponse en tête de `references.md`, datée. **Rien d'autre ne commence avant son accord.**
- [ ] **Step 4 : Commit**

```bash
git add docs/superpowers/sous-sol/references.md
git commit -m "Sous-sol : planche de références"
```

### Task 2: Maquette en volumes dans Blender

**Files:**
- Create: `tools/sous-sol/sous-sol.blend`

**Interfaces:**
- Produces: les noms de nœuds et le repère de la tâche 3 (ci-dessous), que tout le code suit.

Repère : celui de la boutique, en mètres, Y en haut (après export glTF). Le sol du sas est à y = 0 ; le sol du palier et de la cave à y = −3,2 (`hauteurEtage`). Cabine, sas, cage et palier aux places du § 4 de la spec (sas x 2,45 → 4,45, z −6,25 → −4,25 ; cage derrière, jusqu'à z −8,45 ; palier sous le sas ; baie dans le mur du palier à z = −4,25 ; cave x −4,5 → 4,5, z −4,25 → 4,25, hauteur 2,8 m). Le boîtier du digicode est sur le mur de la boutique, à droite de la porte (x ≈ 4,1, y ≈ 1,3).

- [ ] **Step 1 : Lire dans le manuel** (`search_manual_docs`) les pages sur les modificateurs Array et Bevel, le dépliage UV « Smart UV Project » et la cuisson (« Render Baking »), avant la première opération.
- [ ] **Step 2 : Monter les volumes**, dans Blender ouvert et par le MCP, pièce par pièce, une capture à chaque pose (`get_screenshot_of_area_as_image`) : sas, cage, cabine (parois ajourées, grille en ciseaux de 12 barres, levier), palier et baie, cave (murs, dalle, deux ou trois poutres, un tuyau), boîtier du digicode (12 touches, voyant, afficheur de 8 points). Volumes justes et silhouettes lisibles, pas encore de matériaux fins.
- [ ] **Step 3 : Poser une caméra à 1,52 m** (la hauteur des yeux du joueur) et rendre en Workbench ou EEVEE rapide les images clés : la porte rouge ouverte vue de la boutique ; le sas et la cabine depuis la porte ; l'intérieur de la cabine grille fermée ; trois instants de la descente vus par la grille (sas qui monte, dalle, palier qui arrive) ; le palier et la baie ; la cave vue de la baie ; la cave vue de son fond. Chaque image est annoncée **provisoire**.
- [ ] **Step 4 : Montrer les images à Rusmir**, corriger jusqu'à son accord, noter sa réponse datée dans `docs/superpowers/sous-sol/references.md` (section « Maquette »).
- [ ] **Step 5 : Commit**

```bash
git add tools/sous-sol/sous-sol.blend docs/superpowers/sous-sol/references.md
git commit -m "Sous-sol : maquette en volumes validée"
```

### Task 3: Export des modèles de la maquette et des cotes

**Files:**
- Create: `tools/sous-sol/export.py`, `tools/sous-sol/README.md`
- Create: `public/models/sous-sol/digicode.glb`, `public/models/sous-sol/trajet.glb`, `public/models/sous-sol/cave.glb`, `src/data/sous-sol-cotes.json`
- Modify: `public/sw.js` (`VERSION = 'v8'`)
- Test: `tests/architecture/sous-sol-assets.test.mjs`

**Interfaces:**
- Produces — nœuds obligatoires (noms exacts) :
  - `digicode.glb` : `digicode_boitier`, `digicode_touche_0` … `digicode_touche_9`, `digicode_touche_etoile`, `digicode_touche_diese`, `digicode_voyant`, `digicode_point_0` … `digicode_point_7`. Matériaux sans texture.
  - `trajet.glb` : `sas`, `porte_sas_dos` (la face de la porte côté sas), `cage`, `palier`, `cabine`, `grille` (parent vide) avec `grille_barre_00` … `grille_barre_11` posées grille **fermée**, `levier` (origine sur son axe), `ampoule_sas`, `ampoule_cabine`, `ampoule_palier`. `KHR_materials_unlit`, **3 matériaux au plus** (un atlas de lumière cuite pour sas, cage et palier ; un pour la cabine ; un émissif pour les ampoules). La cage est cuite **sans** l'ampoule de la cabine (sa lumière est ajoutée par le matériau, tâche 14).
  - `cave.glb` : `coque`, `ampoule_cave_1` … `ampoule_cave_3`, vides `lumiere_cave_1` … `lumiere_cave_3` (où le site posera ses lumières ponctuelles). `KHR_materials_unlit`, **2 matériaux au plus**.
- Produces — `src/data/sous-sol-cotes.json`, écrit par `export.py` à partir des objets de la scène :

```json
{
  "hauteurEtage": 3.2,
  "porte": { "x0": 3.05, "x1": 3.85, "hauteur": 2.0 },
  "sas": { "x0": 2.45, "x1": 4.45, "z0": -6.25, "z1": -4.25 },
  "cabine": { "x0": 2.55, "x1": 4.35, "z0": -8.35, "z1": -6.35 },
  "baie": { "x0": 2.75, "x1": 4.15, "hauteur": 2.1 },
  "cave": { "x0": -4.5, "x1": 4.5, "z0": -4.25, "z1": 4.25 },
  "digicode": { "x": 4.1, "y": 1.3, "z": -4.22 }
}
```

(Valeurs d'exemple : ce sont celles de la maquette validée qui comptent. Le palier a les x et z du sas.)

- [ ] **Step 1 : Écrire le test** `tests/architecture/sous-sol-assets.test.mjs`. Il lit chaque GLB (en-tête de 12 octets, puis le bloc JSON) et vérifie : tous les nœuds obligatoires présents ; `KHR_materials_unlit` dans `extensionsUsed` de `trajet.glb` et `cave.glb` ; `materials.length` ≤ 3 et ≤ 2 ; tailles ≤ 3 000 000, 4 000 000 et 200 000 octets (trajet, cave, digicode). Pour les cotes : chaque rectangle a `x0 < x1` et `z0 < z1` ; la porte et la baie tiennent dans les x du sas ; la cabine tient dans les x du sas et commence derrière lui (`cabine.z1 <= sas.z0`) ; `hauteurEtage` entre 3 et 3,6.
- [ ] **Step 2 : Lancer le test et le voir échouer** : `node --test tests/architecture/sous-sol-assets.test.mjs` → ENOENT sur `public/models/sous-sol/digicode.glb`.
- [ ] **Step 3 : Écrire `export.py`** : pour `trajet` et `cave`, dépliage UV si absent, cuisson Cycles « Combined » rapide (64 échantillons, débruitage) dans une image par matériau, branchée en couleur de base ; export glTF binaire avec `export_materials='EXPORT'`, sans animation, les nœuds listés ci-dessus ; puis écriture des cotes, lues sur les objets (`sas`, `cabine`, `baie`, `cave`, `porte_reperes`, `digicode_boitier`). La commande, les prérequis et les noms obligatoires vont dans `README.md`.
- [ ] **Step 4 : Lancer l'export** : `blender -b tools/sous-sol/sous-sol.blend -P tools/sous-sol/export.py`. Attendu : les trois GLB et le JSON écrits, sans erreur.
- [ ] **Step 5 : Monter `VERSION`** de `public/sw.js` de `'v7'` à `'v8'`.
- [ ] **Step 6 : Relancer le test** : `node --test tests/architecture/sous-sol-assets.test.mjs` → PASS.
- [ ] **Step 7 : Commit**

```bash
git add tools/sous-sol/export.py tools/sous-sol/README.md public/models/sous-sol/digicode.glb public/models/sous-sol/trajet.glb public/models/sous-sol/cave.glb src/data/sous-sol-cotes.json public/sw.js tests/architecture/sous-sol-assets.test.mjs
git commit -m "Sous-sol : modèles de la maquette, cotes, VERSION v8"
```

---

## Étape 2 — Le trajet jouable

Les tâches 4 à 10 sont du code pur ou presque, testable sans la maquette ; elles peuvent commencer pendant l'étape 1, avec le JSON d'exemple ci-dessus posé à la main (la tâche 3 l'écrasera). Les tâches 11 à 16 ont besoin des modèles.

Règle commune aux modules purs (comme `storefront-layout.ts`) : **aucun import de valeur**, seulement des `import type`. Les cotes arrivent en paramètre (`cotes: CotesSousSol`) ; les composants importent `src/data/sous-sol-cotes.json`, les tests le lisent avec `readFileSync`.

### Task 4: Zones de marche et obstacles par lieu

**Files:**
- Create: `src/components/interior/collision-zones.ts` (les zones de la boutique et `checkCollision`, déplacées de `Controls.tsx` sans rien changer)
- Create: `src/sous-sol/lieux.ts`
- Create (si la tâche 3 n'est pas faite) : `src/data/sous-sol-cotes.json` avec les valeurs d'exemple de la tâche 3
- Modify: `src/components/interior/Controls.tsx:16-140` (les zones partent) et `:1496-1505` (la butée)
- Test: `tests/domain/sous-sol-lieux.test.mjs`

**Interfaces:**
- Produces (`collision-zones.ts`) : `interface CollisionZone { minX; maxX; minZ; maxZ: number; name: string; cornerRadius?: number }` ; `SHOP_COLLISION_ZONES: readonly CollisionZone[]` (le tableau actuel, à l'identique) ; `checkCollision(x: number, z: number, margin: number, zones: readonly CollisionZone[]): boolean`.
- Produces (`lieux.ts`) :
  - `interface Rect { x0; x1; z0; z1: number }` ; `type Lieu = 'boutique' | 'sas' | 'cabine' | 'palier' | 'cave'` ; `interface CotesSousSol` (la forme du JSON de la tâche 3).
  - `interface EtatMarche { niveau: 'haut' | 'bas'; lieu: Lieu; porte: 'fermee' | 'ouverte' | 'fermeture'; grille: 'ouverte' | 'fermee'; caveOuverte: boolean }` ; `ETAT_BOUTIQUE: EtatMarche` (haut, boutique, fermée, ouverte, false).
  - `zonesDeMarche(e: EtatMarche, cotes: CotesSousSol, room: { width: number; depth: number }): Rect[]`
  - `borneDansZones(avant: { x; z }, voulu: { x; z }, zones: readonly Rect[]): { x; z }`
  - `obstacles(e: EtatMarche, cotes: CotesSousSol, zonesCave: readonly CollisionZone[]): readonly CollisionZone[]`
  - `lieuDuJoueur(x: number, z: number, niveau: 'haut' | 'bas', cotes: CotesSousSol, room): Lieu`

Les rectangles (positions permises pour l'œil du joueur) se déduisent des cotes ; `m` = 0,5 (l'actuel `WALL_MARGIN`), `p` = 0,3 (pièces du sous-sol), `s` = 0,2 (passages), `r` = 0,05 (recouvrement d'un passage sur ses deux pièces) :

| Nom | x | z |
|---|---|---|
| BOUTIQUE (= CAVE) | −W/2 + m → W/2 − m | −D/2 + m → D/2 − m |
| SEUIL_PORTE | porte.x0 + s → porte.x1 − s | sas.z1 − p − r → −D/2 + m + r |
| SAS (= PALIER) | sas.x0 + p → sas.x1 − p | sas.z0 + p → sas.z1 − p |
| SEUIL_CABINE | cabine.x0 + p → cabine.x1 − p | cabine.z1 − p − r → sas.z0 + p + r |
| CABINE | cabine.x0 + p → cabine.x1 − p | cabine.z0 + p → cabine.z1 − p |
| BAIE | baie.x0 + s → baie.x1 − s | comme SEUIL_PORTE |

`zonesDeMarche` : grille fermée → `[CABINE]` ; en haut, joueur dans la boutique (`lieu === 'boutique'`) et porte pas ouverte → `[BOUTIQUE]` ; en haut, porte ouverte → `[BOUTIQUE, SEUIL_PORTE, SAS, SEUIL_CABINE, CABINE]` ; en haut, porte fermée, joueur derrière → `[SAS, SEUIL_CABINE, CABINE]` ; en bas → `[CABINE, SEUIL_CABINE, SAS]`, plus `[BAIE, CAVE]` si `caveOuverte`.

`borneDansZones` : `voulu` dans une zone → `voulu` ; sinon on le borne, axe par axe, à la première zone qui contient `avant`, ou à défaut à la zone la plus proche d'`avant`. Avec une seule zone, c'est exactement la butée actuelle.

`obstacles` : en haut, porte fermée → `SHOP_COLLISION_ZONES` (le même tableau) ; en haut, porte ouverte ou en fermeture → le même, où `porte-privee` commence à `minX = porte.x1 + 0.1` ; en bas → `zonesCave`.

`lieuDuJoueur` : dans CABINE (élargie de `p`) → `'cabine'` ; z > −D/2 + m → `'boutique'` en haut, `'cave'` en bas ; sinon `'sas'` en haut, `'palier'` en bas.

- [ ] **Step 1 : Écrire les tests** (`W = 9`, `D = 8.5`, cotes lues dans le JSON) :

```js
test('LIEUX: la boutique porte fermée garde la butée actuelle', () => {
  assert.deepEqual(zonesDeMarche(ETAT_BOUTIQUE, C, ROOM), [{ x0: -4, x1: 4, z0: -3.75, z1: 3.75 }]);
  for (let x = -6; x <= 6; x += 0.25) for (let z = -6; z <= 6; z += 0.25) {
    const b = borneDansZones({ x: 0, z: 0 }, { x, z }, zonesDeMarche(ETAT_BOUTIQUE, C, ROOM));
    assert.deepEqual(b, { x: Math.max(-4, Math.min(4, x)), z: Math.max(-3.75, Math.min(3.75, z)) });
  }
});
test('LIEUX: porte ouverte, on passe de la boutique au fond de la cabine', () => { /* pas de 0,05 de (3.45, -3.6) à (3.45, -7.9) : chaque pas accepté tel quel */ });
test('LIEUX: porte fermée, on bute à z = -3.75', () => { /* même trajet, ETAT_BOUTIQUE → arrêt à -3.75 */ });
test('LIEUX: hors de toute zone, ramené dans la plus proche', () => {
  assert.deepEqual(borneDansZones({ x: 3.45, z: -4.2 }, { x: 3.45, z: -4.3 }, zonesDeMarche(ETAT_BOUTIQUE, C, ROOM)), { x: 3.45, z: -3.75 });
});
test('LIEUX: grille fermée, seule la cabine', () => { /* haut et bas */ });
test('LIEUX: en bas, la cave est fermée tant qu’elle est noire', () => { /* caveOuverte false : (0,0) ramené dans le palier ou la baie fermée */ });
test('LIEUX: lieu du joueur', () => {
  assert.equal(lieuDuJoueur(3.45, -7, 'haut', C, ROOM), 'cabine');
  assert.equal(lieuDuJoueur(3.45, -5, 'haut', C, ROOM), 'sas');
  assert.equal(lieuDuJoueur(3.45, -5, 'bas', C, ROOM), 'palier');
  assert.equal(lieuDuJoueur(0, 0, 'haut', C, ROOM), 'boutique');
  assert.equal(lieuDuJoueur(0, 0, 'bas', C, ROOM), 'cave');
});
test('OBSTACLES: porte fermée = les zones de toujours ; ouverte, le seuil est libre', () => {
  assert.equal(obstacles(ETAT_BOUTIQUE, C, []), SHOP_COLLISION_ZONES);
  const ouverte = obstacles({ ...ETAT_BOUTIQUE, porte: 'ouverte' }, C, []);
  assert.equal(checkCollision(3.45, -3.7, 0.25, SHOP_COLLISION_ZONES), true);
  assert.equal(checkCollision(3.45, -3.7, 0.25, ouverte), false);
});
```

- [ ] **Step 2 : Les lancer** : `node --test tests/domain/sous-sol-lieux.test.mjs` → FAIL (module introuvable).
- [ ] **Step 3 : Écrire `collision-zones.ts` et `lieux.ts`**, puis brancher `Controls.tsx` sans changer son comportement : `COLLISION_ZONES` et `checkCollision` importés de `collision-zones.ts` (la boucle du coin arrondi reçoit le même tableau que `checkCollision`) ; la butée `WALL_MARGIN` remplacée par `borneDansZones({ x: oldX, z: oldZ }, …, zonesDeMarche(ETAT_BOUTIQUE, COTES, ROOM))`. La tâche 12 remplacera `ETAT_BOUTIQUE` par l'état du store.
- [ ] **Step 4 : Lancer** `node --test tests/domain/sous-sol-lieux.test.mjs tests/performance/collision-islands.test.mjs` → PASS. Puis marcher dans la boutique (`PORT=3001 npm run dev`) : coins, îlots, comptoir, comme avant.
- [ ] **Step 5 : Commit**

```bash
git add src/components/interior/collision-zones.ts src/sous-sol/lieux.ts src/components/interior/Controls.tsx tests/domain/sous-sol-lieux.test.mjs
git commit -m "Sous-sol : zones de marche et obstacles par lieu"
```

### Task 5: La machine du trajet

**Files:**
- Create: `src/sous-sol/trajet-machine.ts`
- Test: `tests/domain/sous-sol-machine.test.mjs`

**Interfaces:**
- Consumes: `import type { Lieu, EtatMarche } from './lieux.ts'`.
- Produces:

```ts
export type Chargement = 'absent' | 'en-cours' | 'pret' | 'echec'
export type Minuteur = 'refus' | 'porte' | 'arrivee' | 'allumage' | 'courant' | 'message'
export type MessageId = 'fermez' | 'entrez' | 'hors-service' | 'bloque' | 'panne' | 'coincee' | 'courant' | 'coupure' | 'essai'
export type SonId = 'bip' | 'refus' | 'gache' | 'bourdon' | 'porte' | 'grille' | 'levier' | 'levier-bloque' | 'moteur' | 'arret' | 'gresillement'
export interface TrajetState {
  niveau: 'haut' | 'bas'; lieu: Lieu
  porte: 'fermee' | 'ouverte' | 'fermeture'; grille: 'ouverte' | 'fermee'
  mouvement: 'descente' | 'montee' | null; departDemande: boolean
  clavier: { saisie: string; etat: 'saisie' | 'verification' | 'refus' } | null
  deverrouillee: boolean            // code juste, la gâche bourdonne en attendant le décor du trajet
  trajet: Chargement; cave: Chargement
  lumiere: 'noire' | 'allumage' | 'allumee'; courantFaible: boolean
  message: { id: MessageId; minutes?: number } | null
  placement: { x: number; z: number; n: number } | null   // DEV_CAVE seulement
}
export type TrajetEvent =
  | { type: 'OUVRIR_CLAVIER' } | { type: 'FERMER_CLAVIER' } | { type: 'TOUCHE'; chiffre: string } | { type: 'EFFACER' } | { type: 'VALIDER' }
  | { type: 'CODE_JUSTE' } | { type: 'CODE_FAUX' } | { type: 'CODE_BLOQUE'; minutes: number } | { type: 'HORS_SERVICE' } | { type: 'CODE_PANNE' }
  | { type: 'CHARGE'; quoi: 'trajet' | 'cave'; issue: 'pret' | 'echec' } | { type: 'JOUEUR_EN'; lieu: Lieu }
  | { type: 'GRILLE' } | { type: 'LEVIER' } | { type: 'PORTE' } | { type: 'OBJET'; id: string }
  | { type: 'ECHEANCE'; minuteur: Minuteur } | { type: 'RESET' } | { type: 'DEV_CAVE' }
export type TrajetEffect =
  | { type: 'CHARGER'; quoi: 'trajet' | 'cave' } | { type: 'VERIFIER_CODE'; code: string }
  | { type: 'ARMER'; minuteur: Minuteur; ms: number } | { type: 'ANNULER'; minuteur: Minuteur }
  | { type: 'SON'; son: SonId } | { type: 'VIBRER'; ms: number }
  | { type: 'VUE_CLAVIER'; ouverte: boolean } | { type: 'DEPART'; sens: 'descente' | 'montee' }
export interface ReglagesTrajet { dureeTrajetMs: number; cabineCentre: { x: number; z: number } }
export const ETAT_INITIAL: TrajetState
export const CODE_MAX = 8, REFUS_MS = 1200, PORTE_MS = 900, MESSAGE_MS = 2500, ALLUMAGE_MS = 2100, COURANT_MS = 20000
export const MESSAGES: Record<Exclude<MessageId, 'bloque'>, string>
export function texteMessage(m: { id: MessageId; minutes?: number }): string
export function trajetReduce(s: TrajetState, e: TrajetEvent, r: ReglagesTrajet): { state: TrajetState; effects: TrajetEffect[] }
export function marche(s: TrajetState): EtatMarche            // caveOuverte = lumiere !== 'noire'
export function marcheBloquee(s: TrajetState): boolean        // clavier, déverrouillée, mouvement, ou cabine grille fermée
export function decors(s: TrajetState): { boutique: boolean; trajet: boolean; cave: boolean; lumieresCave: boolean }
```

`ETAT_INITIAL` : haut, boutique, porte fermée, grille ouverte, rien en mouvement, clavier fermé, tout `'absent'`, lumière noire, pas de message.

Textes exacts (`MESSAGES`, `texteMessage`) : fermez « Fermez la grille » · entrez « Entrez dans la cabine » · hors-service « Hors service » · bloque « Trop d'essais. Réessayez dans N minute(s). » (même accord que `tooManyAttempts`) · panne « Le boîtier ne répond pas. Réessayez. » · coincee « La porte est coincée. Réessayez. » · courant « Le courant a du mal à revenir… » · coupure « Le courant ne revient pas. Remontez et réessayez. » · essai « Objet d'essai ».

Transitions (une ligne de test chacune ; « message X » sous-entend l'effet `ARMER message MESSAGE_MS`) :

| Avant | Événement | Après | Effets |
|---|---|---|---|
| haut, boutique, porte fermée, clavier fermé | OUVRIR_CLAVIER | clavier `{ '', saisie }` ; trajet `en-cours` s'il était absent ou en échec | VUE_CLAVIER ouverte ; CHARGER trajet (même condition) |
| clavier en saisie, moins de 8 chiffres | TOUCHE | chiffre ajouté | SON bip |
| clavier plein, en vérification ou en refus | TOUCHE, EFFACER, VALIDER | inchangé | aucun |
| clavier en saisie | EFFACER | saisie vide | SON bip |
| saisie non vide | VALIDER | `verification` | VERIFIER_CODE |
| vérification, trajet prêt | CODE_JUSTE | clavier fermé, porte ouverte | SON gache, SON porte, VUE_CLAVIER fermée, CHARGER cave (si absente ou en échec) |
| vérification, trajet pas prêt | CODE_JUSTE | `deverrouillee` (clavier gardé) | SON bourdon, CHARGER cave ; CHARGER trajet s'il est en échec |
| déverrouillée | CHARGE trajet prêt | comme la ligne « trajet prêt » | idem |
| déverrouillée | CHARGE trajet échec | non déverrouillée, clavier fermé, message coincee | VUE_CLAVIER fermée |
| tout autre état | CHARGE trajet prêt · échec | `trajet` = prêt · échec | aucun |
| vérification | CODE_FAUX | `refus`, saisie vide | SON refus, ARMER refus |
| refus | ECHEANCE refus | `saisie` | aucun |
| vérification | CODE_BLOQUE m · HORS_SERVICE | `saisie`, saisie vide, message bloque (m) · hors-service | SON refus |
| vérification | CODE_PANNE | `saisie`, saisie gardée, message panne | aucun |
| clavier, non déverrouillée | FERMER_CLAVIER | clavier fermé | VUE_CLAVIER fermée, ANNULER refus |
| déverrouillée | FERMER_CLAVIER | inchangé | aucun |
| tout état | JOUEUR_EN l | `lieu = l` | aucun |
| haut, porte ouverte, lieu sas | JOUEUR_EN boutique | porte `fermeture` | SON porte, ARMER porte |
| lieu cabine, grille ouverte, à l'arrêt | GRILLE | grille fermée ; en haut porte ouverte → `fermeture` | SON grille (+ SON porte, ARMER porte) |
| lieu cabine, grille fermée, à l'arrêt | GRILLE | grille ouverte | SON grille |
| hors de la cabine, à l'arrêt | GRILLE | message entrez | aucun |
| en mouvement ou départ demandé | GRILLE, LEVIER | inchangé | aucun |
| grille ouverte | LEVIER | message fermez | SON levier-bloque |
| grille fermée, haut, porte fermée | LEVIER | mouvement descente | SON levier, SON moteur, VIBRER 40, DEPART descente, ARMER arrivee `dureeTrajetMs` |
| grille fermée, haut, porte en fermeture | LEVIER | `departDemande` | SON levier |
| porte en fermeture | ECHEANCE porte | porte fermée ; si départ demandé : comme LEVIER | (idem) |
| grille fermée, bas | LEVIER | mouvement montée | comme la descente, sens montée |
| descente | ECHEANCE arrivee | bas, à l'arrêt, lieu cabine ; lumière `allumage` si la cave est prête, sinon `noire` | SON arret, VIBRER 60, puis SON gresillement + ARMER allumage, ou ARMER courant |
| montée | ECHEANCE arrivee | haut, à l'arrêt, lieu cabine, lumière noire, courant normal | SON arret, VIBRER 60, ANNULER courant, ANNULER allumage |
| bas, à l'arrêt, noire | CHARGE cave prête | cave prête, `allumage` | ANNULER courant, SON gresillement, ARMER allumage |
| ailleurs | CHARGE cave prête | cave prête | aucun |
| tout état | CHARGE cave échec | cave en échec ; en bas, message coupure | ANNULER courant |
| bas, noire | ECHEANCE courant | `courantFaible`, message courant | aucun |
| allumage | ECHEANCE allumage | allumée | aucun |
| haut, lieu sas ou cabine, porte fermée, à l'arrêt | PORTE | porte ouverte | SON porte |
| tout état | ECHEANCE message | message effacé | aucun |
| tout état | OBJET 'essai' | message essai | aucun |
| tout état | RESET | `ETAT_INITIAL` | ANNULER pour les six minuteurs ; VUE_CLAVIER fermée si le clavier était ouvert |
| tout état | DEV_CAVE | bas, lieu cabine, porte fermée, grille ouverte, clavier fermé, `placement` = `cabineCentre` avec `n + 1`, lumière comme à l'arrivée | CHARGER trajet et cave s'ils ne sont pas prêts |

Tout autre couple (état, événement) rend l'état inchangé et aucun effet.

`decors(s)` : boutique = `niveau === 'haut' && mouvement === null` ; trajet = `trajet === 'pret' && (porte !== 'fermee' || lieu !== 'boutique' || niveau === 'bas' || mouvement !== null)` ; cave = `cave !== 'absent' && (niveau === 'bas' || mouvement !== null)` ; lumieresCave = `cave === 'pret' && !boutique`.

- [ ] **Step 1 : Écrire les tests** : la table ci-dessus en `const CAS = [[nom, avant, événement, attendu (partiel), effets]]` parcourue par un seul `test` ; plus quatre scénarios : (1) aller-retour complet de la boutique à la cave allumée et retour à la boutique porte refermée, en vérifiant `decors()` et `marcheBloquee()` à chaque pas ; (2) VALIDER deux fois → un seul VERIFIER_CODE ; (3) GRILLE puis LEVIER pendant la fermeture de la porte, puis ECHEANCE porte → un seul DEPART ; (4) RESET depuis chaque état rencontré au scénario 1 → `ETAT_INITIAL` et six ANNULER. Enfin, un test lit le texte du fichier : aucun `import` qui ne soit `import type`.
- [ ] **Step 2 : Lancer** `node --test tests/domain/sous-sol-machine.test.mjs` → FAIL.
- [ ] **Step 3 : Écrire `trajet-machine.ts`.**
- [ ] **Step 4 : Relancer** → PASS.
- [ ] **Step 5 : Commit**

```bash
git add src/sous-sol/trajet-machine.ts tests/domain/sous-sol-machine.test.mjs
git commit -m "Sous-sol : la machine du trajet"
```

### Task 6: La cinématique du trajet

**Files:**
- Create: `src/sous-sol/trajet-cinematique.ts`
- Test: `tests/domain/sous-sol-cinematique.test.mjs`

**Interfaces:**
- Produces:
  - `VITESSE = 0.36` (m/s), `ACCEL_MS = 1200`, `FREIN_MS = 1500`, `REBOND_MS = 500`, `SECOUSSE_MAX = 0.015` (m), `ALLUMAGE_PAS_MS = 700`.
  - `dureeTrajetMs(hauteur: number): number` = `hauteur / VITESSE * 1000 + (ACCEL_MS + FREIN_MS) / 2`, arrondi à la milliseconde (≈ 10 239 ms pour 3,2 m).
  - `course(ms: number, hauteur: number): number` — profil en trapèze de vitesse (élan linéaire, croisière, freinage linéaire), 0 avant 0, `hauteur` après la durée.
  - `poseTrajet(sens: 'descente' | 'montee', ms: number, hauteur: number): { y: number; secousse: { x: number; y: number } }` — `y` est la hauteur dont le bâtiment est soulevé : descente `course`, montée `hauteur − course`. Au repos en haut `y = 0`, en bas `y = hauteur`.
  - `etapeAllumage(ms: number, ampoules: number): number` — 0 à `ampoules`, un cran par `ALLUMAGE_PAS_MS`.

Secousse, en translation seulement (aucune rotation, spec § 5.3) et sans `Math.random` (sommes de sinus de fréquences 7, 11 et 17 Hz) : à-coup de départ de 0,012 m amorti en 300 ms, 0,003 m en croisière, rien à l'arrêt, puis un rebond amorti de 0,015 m pendant `REBOND_MS` après la durée.

- [ ] **Step 1 : Écrire les tests** :

```js
const H = 3.2, T = dureeTrajetMs(H);
test('CINÉMATIQUE: durée dans la fourchette de la spec', () => { assert.ok(T >= 8000 && T <= 10500, String(T)); });
test('CINÉMATIQUE: départ, arrivée, sens', () => {
  assert.equal(course(0, H), 0); assert.ok(Math.abs(course(T, H) - H) < 1e-9);
  assert.equal(poseTrajet('montee', T + 2000, H).y, 0); assert.ok(Math.abs(poseTrajet('descente', T + 2000, H).y - H) < 1e-9);
});
test('CINÉMATIQUE: course croissante, vitesse bornée et sans saut', () => { /* pas de 10 ms : v ≤ VITESSE + 1e-6, |Δv| ≤ VITESSE * 10 / ACCEL_MS + 1e-6 */ });
test('CINÉMATIQUE: secousses faibles et reproductibles', () => { /* |x|, |y| ≤ SECOUSSE_MAX sur [0, T + REBOND_MS] ; deux appels identiques donnent la même valeur ; nulles après T + REBOND_MS */ });
test('CINÉMATIQUE: allumage par crans', () => { assert.deepEqual([0, 699, 700, 1400, 9999].map((t) => etapeAllumage(t, 3)), [0, 0, 1, 2, 3]); });
```

- [ ] **Step 2 : Lancer** `node --test tests/domain/sous-sol-cinematique.test.mjs` → FAIL.
- [ ] **Step 3 : Écrire le module.**
- [ ] **Step 4 : Relancer** → PASS.
- [ ] **Step 5 : Commit**

```bash
git add src/sous-sol/trajet-cinematique.ts tests/domain/sous-sol-cinematique.test.mjs
git commit -m "Sous-sol : cinématique du monte-charge"
```

### Task 7: Le digicode côté serveur

**Files:**
- Create: `lib/signed-token.ts` (le secret et la signature, sortis de `lib/session.ts`)
- Modify: `lib/session.ts` (utilise `signPayload` / `readPayload` ; jetons identiques à aujourd'hui)
- Create: `lib/sous-sol-code.ts`, `app/api/sous-sol/code/route.ts`
- Modify: `src/api/index.ts` (groupe `sousSol`), `.env.example` (`SOUS_SOL_CODE=`), `AGENTS.md` (table des routes, variables d'environnement)
- Test: `tests/domain/sous-sol-code.test.mjs`

**Interfaces:**
- Produces (`lib/signed-token.ts`, qui n'importe que `cookie-signature`) : `signPayload(payload: object): string` (base64 du JSON, signé par `HMAC_SECRET`, même repli de développement et même refus en production qu'aujourd'hui) ; `readPayload(token: string): unknown | null`.
- Produces (`lib/sous-sol-code.ts`, imports avec l'extension `.ts`) : `CODE_MAX = 8` ; `COOKIE_SOUS_SOL = 'sous_sol'` ; `DUREE_PREUVE_MS = 12 * 3600 * 1000` ; `lireCode(json: unknown): string | null` (`{ code }` fait de 1 à 8 chiffres) ; `codeJuste(saisi: string, attendu: string | undefined): boolean` (empreintes SHA-256 comparées par `timingSafeEqual`, faux si `attendu` est vide) ; `creerPreuve(maintenant: number): string` (`signPayload({ sousSol: true, exp })`) ; `lirePreuve(token: string | undefined, maintenant: number): boolean`.
- Produces (route) `POST /api/sous-sol/code`, dans cet ordre : `SOUS_SOL_CODE` absente → 503 `{ error: 'Hors service' }` (aucun essai compté) ; `checkRateLimit(getRateLimitKey(request, 'sous-sol-code'), 5, 15 * 60 * 1000)` bloqué → 429 `{ error: tooManyAttempts(s), retryAfter: s }` ; corps illisible → 400 ; code faux → 403 ; code juste → `forgiveAttempt`, 204 et cookie `sous_sol` (`httpOnly: true`, `sameSite: 'lax'`, `secure` en production, `path: '/'`, `maxAge: 43200`). Toujours `Cache-Control: no-store`. Ouverte aux visiteurs sans compte.
- Produces (client) : `export type ResultatCode = { issue: 'juste' } | { issue: 'faux' } | { issue: 'bloque'; minutes: number } | { issue: 'hors-service' } | { issue: 'panne' }` ; `export const sousSol = { verifierCode(code: string): Promise<ResultatCode> }` — `POST`, `credentials: 'include'`, corps `{ code }` ; 204 → juste, 403 → faux, 429 → bloque (`Math.ceil(retryAfter / 60)`), 503 → hors-service, tout le reste et les exceptions → panne. Ne rejette jamais.

- [ ] **Step 1 : Écrire les tests** : `signPayload`/`readPayload` aller-retour, jeton retouché → null ; `lireCode` (`'1234'` ok ; `''`, `'12a4'`, `'123456789'`, `1234`, `null` → null) ; `codeJuste('1234', '1234')` vrai, `('1235', '1234')`, `('1234', undefined)`, `('', '')` faux ; preuve valide avant 12 h, refusée après et retouchée ; la route lue comme texte (manière de `quiz-routes.test.mjs`) contient `SOUS_SOL_CODE`, `checkRateLimit(`, `forgiveAttempt(`, `status: 503`, `status: 429`, `status: 403`, `httpOnly: true`, `no-store` ; **aucun fichier sous `src/` ne contient `SOUS_SOL_CODE`** ; le client devant un faux `fetch` (`withFetch` de `quiz-routes.test.mjs`) pour les cinq issues, plus une exception réseau.
- [ ] **Step 2 : Lancer** `node --test tests/domain/sous-sol-code.test.mjs` → FAIL.
- [ ] **Step 3 : Écrire `signed-token.ts`, `sous-sol-code.ts`, la route, le client** ; faire passer `session.ts` par `signed-token.ts`. Ajouter `SOUS_SOL_CODE=` à `.env.example` avec la ligne « code du digicode du sous-sol, 1 à 8 chiffres ; absent : porte hors service », et les lignes de la route et de la variable dans `AGENTS.md`.
- [ ] **Step 4 : Relancer** → PASS ; puis `npm run test:phase` : seuls les 9 échecs connus.
- [ ] **Step 5 : Essai réel** : `SOUS_SOL_CODE=4711 PORT=3001 npm run dev`, puis `curl -i -X POST -H 'Origin: http://localhost:3001' -H 'Content-Type: application/json' -d '{"code":"4711"}' http://localhost:3001/api/sous-sol/code` → `204` et `Set-Cookie: sous_sol=…; HttpOnly` ; six mauvais codes de suite → le sixième en `429`.
- [ ] **Step 6 : Commit**

```bash
git add lib/signed-token.ts lib/session.ts lib/sous-sol-code.ts app/api/sous-sol/code/route.ts src/api/index.ts .env.example AGENTS.md tests/domain/sous-sol-code.test.mjs
git commit -m "Sous-sol : vérification du digicode au serveur"
```

### Task 8: Le service et la tranche du store

**Files:**
- Create: `src/sous-sol/trajet-service.ts`, `src/store/slices/sous-sol.ts`, `src/components/sous-sol/pose-courante.ts`
- Modify: `src/store/index.ts` (la tranche ; `'digicode'` dans `InteractionMode` ; `leaveStore` envoie `RESET`)
- Test: `tests/domain/sous-sol-service.test.mjs`, `tests/domain/sous-sol-store.test.mjs`

**Interfaces:**
- Consumes: `trajetReduce`, `ETAT_INITIAL`, types (tâche 5) ; `ResultatCode` (tâche 7) ; `dureeTrajetMs` (tâche 6).
- Produces (`trajet-service.ts`, la seule partie impure, comme `cast-service.ts`) :
  - `interface PortsTrajet { verifierCode(code: string): Promise<ResultatCode>; son(s: SonId): void; vibrer(ms: number): void; vueClavier(ouverte: boolean): void; depart(sens: 'descente' | 'montee'): void; charger(quoi: 'trajet' | 'cave'): void; publier(s: TrajetState): void }`
  - `interface Horloge { setTimeout(f: () => void, ms: number): unknown; clearTimeout(h: unknown): void }`
  - `createTrajetService(ports: PortsTrajet, reglages: ReglagesTrajet, horloge?: Horloge): { envoyer(e: TrajetEvent): void; etat(): TrajetState }`
  - Événements en file (un événement envoyé pendant l'exécution des effets attend la fin du pas) ; un minuteur par nom, `ARMER` remplace le précédent du même nom ; `VERIFIER_CODE` traduit le `ResultatCode` en `CODE_JUSTE` / `CODE_FAUX` / `CODE_BLOQUE` / `HORS_SERVICE` / `CODE_PANNE` ; une **génération** comptée à chaque `RESET` fait ignorer une réponse du serveur partie avant lui.
- Produces (`pose-courante.ts`) : `demarrerPose(sens: 'descente' | 'montee', t0: number): void` ; `poseMaintenant(maintenant: number, niveau: 'haut' | 'bas', hauteur: number): { y: number; secousse: { x: number; y: number } }` (au repos : `y` de `niveau`, secousse nulle ; sinon `poseTrajet` depuis `t0`) ; `arreterPose(): void` (appelé au `RESET`).
- Produces (`slices/sous-sol.ts`) :

```ts
export type SousSolAction = 'digicode' | 'grille' | 'levier' | 'porte' | `objet:${string}`
export interface SousSolSlice {
  trajet: TrajetState
  sousSolDemande: { trajet: boolean; cave: boolean }   // ce que SousSolMount doit monter
  envoyerTrajet: (e: TrajetEvent) => void
  sousSolAction: (a: SousSolAction) => void            // digicode → OUVRIR_CLAVIER, grille → GRILLE, levier → LEVIER, porte → PORTE, objet:id → OBJET
  targetedSousSol: SousSolAction | null
  setTargetedSousSol: (a: SousSolAction | null) => void
  devSousSol: () => void                               // hors production seulement : DEV_CAVE
}
```

Ports de la tranche : `verifierCode` → `sousSol.verifierCode` ; `son`, `vibrer` → rien (étape 4) ; `vueClavier(true)` → `setInteractionMode('digicode')` puis `requestPointerUnlock()` sur PC, `vueClavier(false)` → `setInteractionMode('none')` ; `depart` → `demarrerPose(sens, performance.now())` ; `charger` → `sousSolDemande[quoi] = true` ; `publier` → `set({ trajet })`. `RESET` remet aussi `sousSolDemande` à faux et appelle `arreterPose()`. `trajet` n'entre pas dans `partialize`. Réglages : `dureeTrajetMs(cotes.hauteurEtage)` et le centre de la cabine.

- [ ] **Step 1 : Écrire les tests du service** devant un faux port et une fausse horloge : ARMER puis ANNULER → aucune ECHEANCE ; ARMER deux fois le même → une seule ; RESET → plus aucune échéance après avoir avancé l'horloge de 60 s ; réponse « juste » arrivée après un RESET → ignorée (l'état reste initial) ; VALIDER deux fois → un seul appel à `verifierCode` ; chaque `ResultatCode` → l'événement attendu ; aller complet jusqu'à la cave allumée en faisant avancer la fausse horloge.
- [ ] **Step 2 : Écrire les tests du store** (lecture du texte) : `'digicode'` dans `InteractionMode` ; un seul `createTrajetService(` sous `src/` ; `trajet` absent du `partialize` ; `leaveStore` envoie `RESET` ; `devSousSol` gardé par `process.env.NODE_ENV !== 'production'`.
- [ ] **Step 3 : Lancer** `node --test tests/domain/sous-sol-service.test.mjs tests/domain/sous-sol-store.test.mjs` → FAIL.
- [ ] **Step 4 : Écrire le service, la pose courante, la tranche** ; brancher la tranche dans `src/store/index.ts` (`VideoClubState extends CastSlice, VersionSlice, SousSolSlice`).
- [ ] **Step 5 : Relancer** → PASS ; `npm run test:phase` : seuls les 9 échecs connus.
- [ ] **Step 6 : Commit**

```bash
git add src/sous-sol/trajet-service.ts src/components/sous-sol/pose-courante.ts src/store/slices/sous-sol.ts src/store/index.ts tests/domain/sous-sol-service.test.mjs tests/domain/sous-sol-store.test.mjs
git commit -m "Sous-sol : service du trajet et tranche du store"
```

### Task 9: La liste des objets de la cave

**Files:**
- Create: `src/sous-sol/contenu.ts`
- Test: `tests/domain/sous-sol-contenu.test.mjs`

**Interfaces:**
- Consumes: `import type { CollisionZone } from '../components/interior/collision-zones.ts'`.
- Produces :
  - `interface EntreeCave { id: string; modele: string; position: [number, number, number]; rotationY: 0 | 90 | 180 | 270; empreinte: { largeur: number; profondeur: number } | null; interaction: 'aucune' | 'regarder'; essai?: true }`
  - `CONTENU_CAVE: readonly EntreeCave[] = []` (la liste vide de ce chantier, spec § 7)
  - `OBJET_ESSAI: EntreeCave = { id: 'essai', modele: '/models/shelf.glb', position: [-2, 0, 0], rotationY: 90, empreinte: { largeur: 1.2, profondeur: 0.4 }, interaction: 'regarder', essai: true }` (un modèle déjà publié : rien à télécharger de neuf)
  - `entreesMontrees(liste: readonly EntreeCave[], production: boolean): EntreeCave[]` — en production, sans aucune entrée `essai` ; ailleurs, la liste puis `OBJET_ESSAI`.
  - `zonesCave(entrees: readonly EntreeCave[]): CollisionZone[]` — un rectangle centré sur `position`, largeur et profondeur échangées à 90° et 270°, `name = id` ; rien pour une empreinte nulle.
  - `ordreDePreparation(entrees: readonly EntreeCave[], depuis: { x: number; z: number }): EntreeCave[]` — distance croissante, ordre de la liste à égalité.

- [ ] **Step 1 : Écrire les tests** : production → `[]` ; développement → `['essai']` ; `zonesCave([OBJET_ESSAI])` → `[{ minX: -2.2, maxX: -1.8, minZ: -0.6, maxZ: 0.6, name: 'essai' }]` (à 1e-9 près) ; empreinte nulle → aucune zone ; ordre de préparation sur trois entrées, égalité comprise ; et un test qui lit `CONTENU_CAVE` : aucune entrée `essai` dedans.
- [ ] **Step 2 : Lancer** `node --test tests/domain/sous-sol-contenu.test.mjs` → FAIL.
- [ ] **Step 3 : Écrire le module.**
- [ ] **Step 4 : Relancer** → PASS.
- [ ] **Step 5 : Commit**

```bash
git add src/sous-sol/contenu.ts tests/domain/sous-sol-contenu.test.mjs
git commit -m "Sous-sol : liste des objets de la cave, vide, et objet d'essai"
```

### Task 10: Préparer hors de vue

Avant d'écrire : lire `compileAsync` dans `node_modules/three/src/renderers/common/Renderer.js` (r187) et confirmer deux points, notés en tête du module : (1) l'objet est projeté avec les **calques de la caméra** passée, et (2) les lumières viennent de la scène cible (`targetScene`), visibles seulement. Si l'un des deux est faux, s'arrêter et le dire : la technique ci-dessous en dépend. Rappel déjà mesuré (`InteriorScene.tsx:1068-1082`) : `compileAsync` n'est **pas réentrant** en r187, et il élague le hors-champ comme un rendu.

**Files:**
- Create: `src/sous-sol/preparation.ts`
- Modify: `src/components/interior/PostProcessingEffects.tsx:186-209` (`__scenePassCompileObject(o, cam?)` : la caméra passée, sinon celle de la scène)
- Test: `tests/domain/sous-sol-preparation.test.mjs`

**Interfaces:**
- Produces :
  - `CALQUE_PREPARATION = 30`
  - `createFileCompilation(compiler: (o: unknown, cam: unknown) => Promise<void>, pret: () => Promise<void>): { preparer(o: unknown, cam: unknown): Promise<void> }` — un appel à la fois, dans l'ordre ; un échec n'arrête pas les suivants ; rien ne part avant que `pret()` soit résolu (la tranche lui passe « scène prête » : le préchauffage de la boutique a fini ses propres appels).
  - `mettreHorsVue(racine: NoeudCalques): void` — chaque nœud ne garde que le calque 30 ; son masque d'origine est noté dans `userData.masqueCalques`, et `frustumCulled` dans `userData.cullingAvant` (mis à faux).
  - `remettreEnVue(racine: NoeudCalques): void` — rend masques et `frustumCulled`.
  - `preparerHorsVue(racine, camera: THREE.Camera, file): Promise<void>` — `mettreHorsVue` doit déjà avoir été fait **avant le premier rendu** de la racine (au chargement du modèle) ; clone la caméra, active le calque 30 sur le clone (0 et 30), `await file.preparer(racine, clone)`, puis `remettreEnVue`.
  - `interface NoeudCalques { layers: { mask: number }; frustumCulled?: boolean; userData: Record<string, unknown>; traverse(f: (n: NoeudCalques) => void): void }`

- [ ] **Step 1 : Écrire les tests** avec de faux nœuds : jamais deux compilations en même temps (compteur), ordre gardé, un rejet puis un succès, rien avant `pret()` ; `mettreHorsVue` puis `remettreEnVue` rend les masques d'origine (`1`, `1 | 4`) et `frustumCulled`.
- [ ] **Step 2 : Lancer** `node --test tests/domain/sous-sol-preparation.test.mjs` → FAIL.
- [ ] **Step 3 : Écrire le module ; ajouter le paramètre de caméra** à `__scenePassCompileObject`.
- [ ] **Step 4 : Relancer** → PASS.
- [ ] **Step 5 : Commit**

```bash
git add src/sous-sol/preparation.ts src/components/interior/PostProcessingEffects.tsx tests/domain/sous-sol-preparation.test.mjs
git commit -m "Sous-sol : préparation hors de vue, file de compilation"
```

### Task 11: Côté boutique : mur percé, porte qui s'ouvre, boîtier du digicode

**Files:**
- Create: `src/components/interior/back-wall.ts`, `src/components/sous-sol/PortePrivee.tsx`, `src/components/sous-sol/Digicode.tsx`
- Modify: `src/components/interior/Aisle.tsx:173-208` (`MergedWalls`) et `:1227-1242` (la porte devient `<PortePrivee />` et `<Digicode />`)
- Test: `tests/domain/sous-sol-boutique.test.mjs`

**Interfaces:**
- Consumes: `useStore((s) => s.trajet)` (champs lus un par un), `decors`, `sousSolAction` (tâches 5, 8) ; `src/data/sous-sol-cotes.json`.
- Produces (`back-wall.ts`) : `murDuFond(largeur: number, hauteur: number, trou: { x0: number; x1: number; hauteur: number }): Array<{ x0; x1; y0; y1; u0; u1; v0; v1: number }>` — trois morceaux (gauche, droite, dessus) ; les UV sont ceux du plan entier (`u = (x + largeur / 2) / largeur`, `v = y / hauteur`), pour que la texture du mur ne bouge pas. Le trou est la porte rétrécie de 4 cm de chaque côté et en haut : la porte fermée le couvre, même de biais.

Règles des composants :
- `MergedWalls` construit le mur du fond avec `murDuFond` (une `PlaneGeometry` par morceau, attribut `uv` réécrit), toujours fusionné avec les deux autres murs : même matériau, aucun pipeline de plus. Le maillage reçoit `userData.occultant = true` et le calque `RAYCAST_LAYER_INTERACTIVE` (tâche 12).
- `PortePrivee` : le battant d'aujourd'hui (mêmes textures de bois, `#5a1a1a`, l'écriteau), monté sur une charnière en `x = porte.x0` ; il pivote de 0 à `PORTE_ANGLE = 1.75` rad en `PORTE_MS` (900 ms, ease-out), **vers le sas** (−z : le sens se vérifie à l'image). Derrière le trou, un plan noir non éclairé, visible tant que `decors(s).trajet` est faux. Le battant est caché quand la boutique ne l'est pas (`!decors(s).boutique`).
- `Digicode` : `useGLTF('/models/sous-sol/digicode.glb')`, posé aux cotes `digicode`. Les matériaux du GLB sont remplacés par trois `MeshStandardMaterial` **sans carte**, créés une fois hors composant (boîtier, touches, voyant et points émissifs), du même type que ceux déjà présents dans la boutique. Chaque maillage reçoit `userData.sousSolAction = 'digicode'` et le calque `RAYCAST_LAYER_INTERACTIVE`. Chaque touche a son `onClick` R3F (actif seulement clavier ouvert) qui envoie `TOUCHE` / `EFFACER` (`✱`) / `VALIDER` (`#`) et s'enfonce de 2 mm pendant 120 ms. Points allumés = longueur de la saisie ; voyant vert si la porte est ouverte ou la gâche déverrouillée, rouge pendant un refus, éteint sinon.

- [ ] **Step 1 : Écrire les tests** : `murDuFond(9, 2.8, trou)` → aires qui somment `9 × 2.8 − aire du trou`, UV linéaires aux quatre coins de chaque morceau, aucun morceau ne recouvre le trou ; lecture du texte d'`Aisle.tsx` : `<PortePrivee` et `<Digicode` présents, `boxGeometry args={[0.8, 2, 0.08]}` absent ; `Digicode.tsx` ne contient ni `map=` ni `new THREE.*Light`.
- [ ] **Step 2 : Lancer** `node --test tests/domain/sous-sol-boutique.test.mjs` → FAIL.
- [ ] **Step 3 : Écrire `back-wall.ts`, `PortePrivee.tsx`, `Digicode.tsx`, et les brancher dans `Aisle.tsx`.**
- [ ] **Step 4 : Relancer** → PASS.
- [ ] **Step 5 : Vérifier que la boutique ne coûte rien de plus** : sur `main` puis sur la branche, entrer dans la boutique à froid (protocole `protocole-chargement-a-froid` de la mémoire du projet) et relever les lignes `[WARMUP…]` de la console : même nombre de pipelines, même ordre de durée. Un écart s'explique ou se corrige avant d'aller plus loin.
- [ ] **Step 6 : Vérifier à l'image** sur le serveur de développement : la porte fermée, de face et de biais, aucune fente ; le boîtier à sa place. (La porte qui pivote se vérifie à la tâche 14 : elle ne s'ouvre qu'une fois le décor du trajet prêt.) Montrer les deux captures à Rusmir comme provisoires.
- [ ] **Step 7 : Commit**

```bash
git add src/components/interior/back-wall.ts src/components/sous-sol/PortePrivee.tsx src/components/sous-sol/Digicode.tsx src/components/interior/Aisle.tsx tests/domain/sous-sol-boutique.test.mjs
git commit -m "Sous-sol : mur percé, porte rouge et boîtier du digicode"
```

### Task 12: Les branchements de `Controls.tsx` et la visée

**Files:**
- Create: `src/sous-sol/visee.ts`
- Modify: `src/components/interior/Controls.tsx` (rayons, interaction, marche, butée, lieu, vue du clavier), `src/components/interior/InteriorScene.tsx:631-673` (libellé sous la croix)
- Test: `tests/domain/sous-sol-visee.test.mjs`, `tests/domain/sous-sol-controls.test.mjs`

**Interfaces:**
- Consumes: `marche`, `marcheBloquee`, `TrajetState` (tâche 5) ; `zonesDeMarche`, `borneDansZones`, `obstacles`, `lieuDuJoueur` (tâche 4) ; `zonesCave`, `entreesMontrees`, `CONTENU_CAVE` (tâche 9) ; `sousSolAction`, `setTargetedSousSol`, `envoyerTrajet` (tâche 8).
- Produces (`visee.ts`) :
  - `interface NoeudVise { visible: boolean; parent: NoeudVise | null; userData: Record<string, unknown> }`
  - `impactsVisibles<T extends { object: NoeudVise }>(impacts: readonly T[]): T[]` — retire les impacts dont l'objet ou un ancêtre est caché ; s'arrête au premier impact `userData.occultant` (exclu).
  - `libelleVisee(a: SousSolAction | null, s: TrajetState): string | null` — `'Digicode [E]'` (haut, boutique, porte fermée, clavier fermé) ; `'Fermer la grille [E]'` / `'Ouvrir la grille [E]'` et `'Levier [E]'` (cabine, à l'arrêt) ; `'Ouvrir [E]'` (porte : haut, sas ou cabine, porte fermée, à l'arrêt) ; `'Regarder [E]'` (`objet:…`) ; `null` sinon.

Branchements dans `Controls.tsx` (rien d'autre) :
1. Les deux rayons (visée de chaque image et appui sur téléphone) parcourent `impactsVisibles(intersects)` au lieu de `intersects`.
2. `userData.sousSolAction` sur un ancêtre → cible `"sousSol"` (ajoutée à `InteractiveTarget`), `setTargetedSousSol(action)` ; `handleInteraction` : `if (interactive === "sousSol") { useStore.getState().sousSolAction(targetedSousSolRef.current!); return; }` ; à l'appui sur téléphone, `sousSolAction` direct. Clavier ouvert, l'appui sur téléphone est avalé comme pour le Minitel (les touches répondent par leur `onClick`).
3. Marche : `if (marcheBloquee(useStore.getState().trajet)) return;` à côté des autres blocages ; butée par `zonesDeMarche(marche(trajet), …)` ; obstacles par `obstacles(marche(trajet), COTES, zonesCave(entreesMontrees(CONTENU_CAVE, production)))`.
4. Après le déplacement, `lieuDuJoueur` ; s'il change, `envoyerTrajet({ type: 'JOUEUR_EN', lieu })`.
5. `trajet.placement` dont `n` a changé : la caméra va à `(x, 1.52, z)`.
6. Vue du clavier (`interactionMode === 'digicode'`) sur le modèle du zoom du Minitel (`wasInMinitelRef`, `preMinitelPosRef`, `preMinitelQuatRef`) : position et orientation d'avant notées, caméra amenée en 400 ms à `(digicode.x, 1.52, digicode.z + 0.45)`, tournée vers le boîtier, regard au doigt coupé ; rendues à la sortie.

`InteriorScene.tsx` : `else if (targetedInteractive === 'sousSol') hint = libelleVisee(targetedSousSol, trajet) ?? ''`.

- [ ] **Step 1 : Écrire les tests** de `visee.ts` (faux nœuds : parent caché → exclu ; occultant avant une K7 → liste coupée ; ordre gardé) et de `libelleVisee` (un cas par libellé, un cas `null` par action) ; puis la lecture du texte de `Controls.tsx` : `impactsVisibles(` au moins 2 fois, `"sousSol"` dans `InteractiveTarget`, `marcheBloquee(`, `JOUEUR_EN`, plus de `const COLLISION_ZONES` ni de `WALL_MARGIN`, et le fichier sous 1 672 lignes.
- [ ] **Step 2 : Lancer** `node --test tests/domain/sous-sol-visee.test.mjs tests/domain/sous-sol-controls.test.mjs` → FAIL.
- [ ] **Step 3 : Écrire `visee.ts` et faire les branchements.**
- [ ] **Step 4 : Relancer** → PASS ; `npm run test:phase` : seuls les 9 échecs connus.
- [ ] **Step 5 : Vérifier dans la boutique** (PC puis émulation tactile) : viser le boîtier affiche « Digicode [E] » ; E ouvre la vue rapprochée ; Échap la referme et rend la position ; K7, Michel, canapé et porte de sortie répondent comme avant.
- [ ] **Step 6 : Commit**

```bash
git add src/sous-sol/visee.ts src/components/interior/Controls.tsx src/components/interior/InteriorScene.tsx tests/domain/sous-sol-visee.test.mjs tests/domain/sous-sol-controls.test.mjs
git commit -m "Sous-sol : visée, interactions et marche branchées sur la machine"
```

### Task 13: Ce qui s'affiche par-dessus la scène

**Files:**
- Create: `src/components/sous-sol/SousSolOverlay.tsx` (+ `SousSolOverlay.module.css`)
- Modify: `src/components/interior/InteriorScene.tsx` (monte l'overlay avec les autres), `src/components/mobile/MobileControls.tsx` (joystick caché quand `marcheBloquee`)
- Test: `tests/domain/sous-sol-overlay.test.mjs`

**Interfaces:**
- Consumes: `trajet`, `envoyerTrajet`, `texteMessage`, `marcheBloquee` ; `useBackGuard(isOpen, onClose)` (`src/hooks/useBackGuard.ts`).

Règles :
- Le message (`texteMessage(trajet.message)`) s'écrit en bas, centré, sur PC comme sur téléphone, et part avec `ECHEANCE message`.
- Clavier ouvert : écouteur `keydown` — chiffres (rangée et pavé) → `TOUCHE`, Retour arrière → `EFFACER`, Entrée → `VALIDER`, Échap et `E` → `FERMER_CLAVIER` ; `useBackGuard(trajet.clavier !== null, () => envoyerTrajet({ type: 'FERMER_CLAVIER' }))` ; sur téléphone, un bouton « Retour » de 44 × 44 px au moins.
- Aucun `<button disabled>`.

- [ ] **Step 1 : Écrire les tests** (lecture du texte) : `useBackGuard(` présent, aucun `disabled`, `texteMessage(` utilisé, `min-height: 44px` et `min-width: 44px` dans la feuille, et `MobileControls.tsx` lit `marcheBloquee`.
- [ ] **Step 2 : Lancer** `node --test tests/domain/sous-sol-overlay.test.mjs` → FAIL.
- [ ] **Step 3 : Écrire l'overlay et les deux branchements.**
- [ ] **Step 4 : Relancer** → PASS.
- [ ] **Step 5 : Vérifier** : clavier ouvert, taper au clavier physique, effacer, valider (serveur lancé avec `SOUS_SOL_CODE=4711`) : faux code → voyant rouge, points vidés ; geste retour sur téléphone (émulation) → la vue revient, l'historique ne recule pas d'une page.
- [ ] **Step 6 : Commit**

```bash
git add src/components/sous-sol/SousSolOverlay.tsx src/components/sous-sol/SousSolOverlay.module.css src/components/interior/InteriorScene.tsx src/components/mobile/MobileControls.tsx tests/domain/sous-sol-overlay.test.mjs
git commit -m "Sous-sol : messages, clavier au PC, geste retour"
```

### Task 14: Le décor du trajet

**Files:**
- Create: `src/components/sous-sol/SousSolMount.tsx`, `src/components/sous-sol/TrajetDecor.tsx`
- Modify: `src/components/interior/InteriorScene.tsx:142-188` (`<SousSolMount />` dans `SceneContent`, après `<Controls />`)
- Test: `tests/domain/sous-sol-decors.test.mjs`

**Interfaces:**
- Consumes: `sousSolDemande`, `trajet`, `decors`, `envoyerTrajet` ; `mettreHorsVue`, `preparerHorsVue`, `createFileCompilation` (tâche 10) ; `poseMaintenant` (tâche 8) ; les nœuds de `trajet.glb` (tâche 3).
- Produces: `SousSolMount` — monte `TrajetDecor` (`React.lazy`, sous `<Suspense fallback={null}>` et une limite d'erreur qui envoie `CHARGE trajet echec`) dès que `sousSolDemande.trajet` ; idem pour `CaveDecor` (tâche 15) ; envoie `RESET` à son démontage. Il crée la file de compilation unique de la scène et la passe aux deux décors.

Règles de `TrajetDecor` :
- Chaque matériau du GLB devient **un** `MeshBasicNodeMaterial` qui garde sa carte cuite (3 au plus). Celui de la cage : `colorNode = carte × (1 + GAIN_AMPOULE × exp(−distance(positionWorld, ampouleCabine) × 1.6))`, `GAIN_AMPOULE = 1.4`, `ampouleCabine` = la position monde fixe du nœud `ampoule_cabine` (la cabine ne bouge pas). Aucune lumière three.
- `cabine`, `grille`, `levier`, `ampoule_cabine` vont dans un groupe fixe ; tout le reste dans le groupe « bâtiment », que chaque image élève de `poseMaintenant(…).y`. Les deux groupes sont décalés de `−secousse` (la tête du joueur ne bouge pas, le monde tremble autour). Pendant un mouvement, `markRenderActivity()` à chaque image (60 images/s).
- `mettreHorsVue` au chargement, avant le premier rendu ; puis `preparerHorsVue` ; puis `CHARGE trajet pret`.
- Barres de la grille : de leur place (grille fermée) jusqu'à se replier contre `cabine.x0`, 4 cm entre deux barres, en 800 ms. Levier : −0,9 rad pendant le mouvement, 0 au repos, en 300 ms. `porte_sas_dos` visible seulement si `porte === 'fermee' && !decors(s).boutique`. La racine visible selon `decors(s).trajet`.
- Interactions : barres → `sousSolAction 'grille'`, levier → `'levier'`, `porte_sas_dos` → `'porte'`, calque `RAYCAST_LAYER_INTERACTIVE` sur chaque maillage. Murs du sas, de la cage et du palier : `userData.occultant = true` et le même calque.

- [ ] **Step 1 : Écrire les tests** (lecture du texte) : `TrajetDecor` chargé par `lazy(` ; aucune `Light` créée ni montée (`<pointLight`, `<rectAreaLight`, `new THREE.*Light`) ; `mettreHorsVue(` avant `preparerHorsVue(` ; `CHARGE` envoyé avec `'pret'` et `'echec'` ; `SousSolMount` envoie `RESET` dans le nettoyage d'un effet.
- [ ] **Step 2 : Lancer** `node --test tests/domain/sous-sol-decors.test.mjs` → FAIL.
- [ ] **Step 3 : Écrire les deux composants.**
- [ ] **Step 4 : Relancer** → PASS.
- [ ] **Step 5 : Jouer le trajet sur le PC** (`SOUS_SOL_CODE=4711`) : code → porte qui s'ouvre → sas → cabine → grille → levier → descente (le sas monte, la dalle passe, le palier arrive) → arrêt → grille → palier ; puis retour : grille, levier, montée, porte rouverte de l'intérieur, retour dans la boutique, porte qui se referme seule, code redemandé. Capturer quatre images (sas, cabine, mi-descente, palier) et les comparer aux images de la maquette.
- [ ] **Step 6 : Commit**

```bash
git add src/components/sous-sol/SousSolMount.tsx src/components/sous-sol/TrajetDecor.tsx src/components/interior/InteriorScene.tsx tests/domain/sous-sol-decors.test.mjs
git commit -m "Sous-sol : décor du trajet (sas, cabine, cage, palier)"
```

### Task 15: La cave, et la boutique qui se cache

**Files:**
- Create: `src/components/sous-sol/CaveDecor.tsx`
- Modify: `src/components/interior/InteriorScene.tsx` (dans `SceneContent`, `<Lighting>` et `<Aisle>` dans `<group visible={boutiqueVisible}>` ; `boutiqueVisible` par un sélecteur seul : `useStore((s) => decors(s.trajet).boutique)`)
- Test: `tests/domain/sous-sol-decors.test.mjs` (ajouts)

**Interfaces:**
- Consumes: `decors`, `trajet`, `envoyerTrajet` ; `etapeAllumage`, `poseMaintenant` ; `entreesMontrees`, `ordreDePreparation`, `CONTENU_CAVE` ; `mettreHorsVue`, `preparerHorsVue` ; les nœuds de `cave.glb`.

Règles de `CaveDecor` :
- Monté dès le bon code (téléchargement pendant le sas et les gestes) ; `mettreHorsVue` aussitôt. Il est placé dans le repère du bâtiment (sol à −`hauteurEtage`) et suit la même élévation que lui.
- La coque : un `MeshBasicNodeMaterial`, `colorNode = carte × intensiteCave` (un `uniform`, 0 au départ). Trois `PointLight` aux vides `lumiere_cave_*`, sans ombre, intensité × la même étape d'allumage ; leur groupe visible selon `decors(s).lumieresCave` (jamais en même temps que la boutique : sinon toute la boutique se recompilerait).
- **On ne prépare qu'une fois la boutique cachée** (mouvement commencé ou niveau bas), pour que les lumières soient celles du moment du rendu : coque d'abord, puis `CHARGE cave pret` ; ensuite les entrées de `entreesMontrees(CONTENU_CAVE, process.env.NODE_ENV === 'production')` une à une, dans `ordreDePreparation` depuis le milieu de la baie, chacune montrée seulement une fois préparée.
- Allumage : `intensiteCave = etapeAllumage(ms depuis le début de 'allumage', 3) / 3`, chaque ampoule émissive s'allume à son cran ; `allumee` → 1 ; `courantFaible` → l'ampoule 1 vacille (pseudo-aléatoire, entre 0,2 et 1).
- Visible quand `decors(s).cave` ; en montée, caché dès que la course dépasse `hauteurEtage / 2` (le palier est hors de vue), lumières comprises.
- Murs de la coque : `occultant` et `RAYCAST_LAYER_INTERACTIVE` ; l'objet d'essai : `sousSolAction 'objet:essai'`.

- [ ] **Step 1 : Ajouter les tests** (lecture du texte) : `CaveDecor` chargé par `lazy(` ; la préparation attend que la boutique soit cachée (`decors(` lu avant `preparerHorsVue(`) ; `castShadow` jamais à vrai ; `entreesMontrees(` avec `process.env.NODE_ENV === 'production'` ; `InteriorScene.tsx` enveloppe `<Lighting` et `<Aisle` dans un groupe dont la visibilité vient de `decors(`.
- [ ] **Step 2 : Lancer** `node --test tests/domain/sous-sol-decors.test.mjs` → FAIL sur les ajouts.
- [ ] **Step 3 : Écrire `CaveDecor` et le groupe de la boutique.**
- [ ] **Step 4 : Relancer** → PASS ; `npm run test:phase` : seuls les 9 échecs connus.
- [ ] **Step 5 : Jouer sur le PC** : arrivée dans le noir, allumage en trois crans, passage de la baie, marche dans toute la cave (murs et objet d'essai bloquent, l'objet répond « Regarder [E] » puis « Objet d'essai ») ; depuis la cave, viser les murs ne cible **rien** de la boutique. Réseau ralenti à « Slow 3G » dans les outils de Chrome : arrivée dans le noir, « Le courant a du mal à revenir… » après 20 s, remontée possible. Modèle de la cave bloqué (requête refusée) : « Le courant ne revient pas. Remontez et réessayez. »
- [ ] **Step 6 : Commit**

```bash
git add src/components/sous-sol/CaveDecor.tsx src/components/interior/InteriorScene.tsx tests/domain/sous-sol-decors.test.mjs
git commit -m "Sous-sol : la cave vide, son allumage, la boutique cachée en bas"
```

### Task 16: Mesures sur le Pixel, et ce qu'on montre à Rusmir

**Files:**
- Create: `src/sous-sol/sonde-images.ts`, `tests/domain/sous-sol-sonde.test.mjs`
- Modify: `src/components/sous-sol/TrajetDecor.tsx` (la sonde, inerte sans `window.__sondeSousSol`)
- Create: `docs/superpowers/sous-sol/mesures-2026-12.md`
- Modify: `AGENTS.md` (une section « Sous-sol » : où vit quoi, la machine, la règle des lumières, l'entrée de développement `__store.getState().devSousSol()`, les tests)

**Interfaces:**
- Produces: `createSondeImages(seuilMs = 50): { noter(dtMs: number, moment: string): void; bilan(): { max: number; auDessus: number; parMoment: Record<string, { max: number; auDessus: number }> } }`. `TrajetDecor` note chaque image de `'depart'` (levier) à la fin de l'allumage, avec le moment (`descente`, `arrivee`, `allumage`, `montee`), et écrit `[SOUS-SOL-SONDE] …` (JSON du bilan) dans la console à chaque arrivée, seulement si `window.__sondeSousSol` existe.

- [ ] **Step 1 : Test de la sonde** (`max`, `auDessus` au seuil exact, regroupement par moment), le voir échouer, l'écrire, le voir passer.
- [ ] **Step 2 : Build de production local** (`rm -rf .next && npm run build`, servi sur 3002, recette de `borne-recettes-verification` dans la mémoire du projet), `SOUS_SOL_CODE` posé.
- [ ] **Step 3 : Sur le Pixel 9a** (adb + CDP, comme la recette du Cast d'`AGENTS.md` : `adb reverse tcp:3002 tcp:3002`, appuis par `adb shell input tap`, jamais `adb screencap`) : trois allers-retours complets, à froid puis à chaud. Relever, par passage : le bilan de la sonde (critère : `auDessus = 0` à tous les moments), la durée réelle du trajet, le temps du bon code à la cave allumée, et la mémoire JS (`Performance.getMetrics`, `JSHeapUsedSize`) en boutique, en bas, et de retour en boutique.
- [ ] **Step 4 : Écrire `mesures-2026-12.md`** avec les chiffres copiés des relevés, et la décision qu'ils appellent : garder la boutique cachée pendant qu'on est en bas (décision 3 du plan) si la mémoire de retour en boutique ne dépasse pas celle d'avant la descente de plus de 10 %, et si aucune image ne dépasse 50 ms au retour ; sinon, l'écrire comme problème à trancher avec Rusmir.
- [ ] **Step 5 : Montrer à Rusmir** : une courte vidéo du trajet sur le PC, les quatre images de la tâche 14 et celles de la cave, les mesures, et les **décisions du plan** à confirmer (surtout la n° 1, la porte qui se referme seule). Lui demander d'essayer le trajet sur son téléphone. Images annoncées provisoires (maquette).
- [ ] **Step 6 : Commit**

```bash
git add src/sous-sol/sonde-images.ts tests/domain/sous-sol-sonde.test.mjs src/components/sous-sol/TrajetDecor.tsx docs/superpowers/sous-sol/mesures-2026-12.md AGENTS.md
git commit -m "Sous-sol : sonde des images, mesures sur le Pixel, documentation"
```
