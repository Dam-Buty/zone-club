"""Rendu définitif de la télécommande (tâche 8 du plan) — Blender en tâche de fond, scène reconstruite par scene.py.

    "/Applications/Blender 5.3.app/Contents/MacOS/Blender" -b --factory-startup --python rendu.py -- <dossier> \\
        [--echantillons 256] [--seulement <nom>]

La scène validée par Rusmir sur les images clés est reconstruite d'une commande (scene.py + geometrie.json), puis
rendue, une image par couche de lumière : la somme des couches (en lumière linéaire) refait l'éclairage complet, et
chaque rendu est débruité séparément (Cycles ne débruite pas les passes de Light Group).

Écrit dans <dossier> :
- un `<nom>.npy` par image : RVB linéaire, float16, H × L × 3, prémultiplié (= posé sur fond noir) ;
- `projections.json` : positions des touches, voyants, diode, afficheur et zone utile, en pixels de l'image (origine en
  haut à gauche), projetées par la caméra de la scène — la page n'en invente aucune.
sorties.py en tire `public/telecommande/`.
"""
import json
import math
import os
import sys
import time

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

ICI = os.path.dirname(os.path.abspath(__file__))
os.environ['TELECOMMANDE_DIR'] = ICI
S = {'__name__': 'scene_tc'}
exec(open(os.path.join(ICI, 'scene.py')).read(), S)
G, MM = S['G'], S['MM']

ORDRE = ['reglages', 'boitier', 'touches', 'bande_ir', 'afficheur', 'impressions', 'inscriptions', 'voyants',
         'aluminium', 'fuites', 'camera', 'lumieres']
COUCHES = {'ambiance': 'ambiance', 'haut-gauche': 'haut_gauche', 'haut-droite': 'haut_droite', 'face': 'face'}
ETATS = ('releve', 'enfonce')
VARIANTES = {'telephone': 'TÉLÉPHONE', 'ordinateur': 'ORDINATEUR', 'tablette': 'TABLETTE'}


def arguments():
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if not args:
        raise SystemExit('usage : … --python rendu.py -- <dossier> [--echantillons N] [--seulement <nom>]')
    opts = {'dossier': os.path.abspath(args[0]), 'echantillons': 256, 'seulement': None}
    i = 1
    while i < len(args):
        if args[i] == '--echantillons':
            opts['echantillons'] = int(args[i + 1])
        elif args[i] == '--seulement':
            opts['seulement'] = args[i + 1]
        i += 2
    return opts


def gpu_metal():
    """Cycles sur le GPU Metal (en tâche de fond, --factory-startup laisse le CPU par défaut)."""
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == 'METAL'
    bpy.context.scene.cycles.device = 'GPU'
    return [d.name for d in prefs.devices if d.use]


# --- Positions -----------------------------------------------------------------------------------------------------

def projeter(x, y, z_mm):
    """Point de la géométrie (mm, y vers le bas ; z en mm au-dessus de la face) → pixel de l'image (x, y vers le bas)."""
    sc = bpy.context.scene
    v = world_to_camera_view(sc, sc.camera, Vector((S['bx'](x), S['by'](y), z_mm * MM)))
    return v.x * sc.render.resolution_x, (1.0 - v.y) * sc.render.resolution_y


def boite(x0, y0, x1, y1, z0, z1):
    """Rectangle (pixels entiers, englobant) de la projection d'une boîte de la géométrie."""
    pts = [projeter(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
    gx, gy = math.floor(min(p[0] for p in pts)), math.floor(min(p[1] for p in pts))
    dx, dy = math.ceil(max(p[0] for p in pts)), math.ceil(max(p[1] for p in pts))
    return {'x': gx, 'y': gy, 'l': dx - gx, 'h': dy - gy}


def ecarts(nom, trous):
    """Distance (mm) au trou voisin le plus proche à gauche, à droite et en dessous (None s'il n'y en a pas)."""
    a = trous[nom]
    gauche = droite = dessous = None
    for autre, b in trous.items():
        if autre == nom:
            continue
        recouvre_y = b[1] < a[3] and b[3] > a[1]
        recouvre_x = b[0] < a[2] and b[2] > a[0]
        if recouvre_y and b[2] <= a[0]:
            gauche = min(gauche, a[0] - b[2]) if gauche is not None else a[0] - b[2]
        if recouvre_y and b[0] >= a[2]:
            droite = min(droite, b[0] - a[2]) if droite is not None else b[0] - a[2]
        if recouvre_x and b[1] >= a[3]:
            dessous = min(dessous, b[1] - a[3]) if dessous is not None else b[1] - a[3]
    return gauche, droite, dessous


# Rectangle à repeindre quand une touche s'enfonce : son trou, plus son ombre portée (vers le bas, la télé étant devant)
# et un peu de côté ; jamais jusqu'au trou d'une autre touche (l'image « enfoncée » a TOUTES les touches enfoncées).
MARGE_HAUT, MARGE_COTE, OMBRE = 0.3, 0.5, 2.2   # mm


def projections():
    t0 = G['touche']
    jeu = S['JEU_TOUCHE']
    haut, descente = t0['hauteur_hors_boitier'], t0['course'] + t0['enfoncement_fin_de_course']
    bas = haut - descente
    trous = {n: (t['x'] - jeu, t['y'] - jeu, t['x'] + t['l'] + jeu, t['y'] + t['h'] + jeu) for n, t in G['touches'].items()}
    touches = {}
    for nom, (x0, y0, x1, y1) in trous.items():
        g, d, dessous = ecarts(nom, trous)
        cg = MARGE_COTE if g is None else min(MARGE_COTE, g / 2 - 0.05)
        cd = MARGE_COTE if d is None else min(MARGE_COTE, d / 2 - 0.05)
        ob = OMBRE if dessous is None else min(OMBRE, dessous - 0.3)
        t = G['touches'][nom]
        cx, cy = t['x'] + t['l'] / 2, t['y'] + t['h'] / 2
        touches[nom] = {**boite(x0, y0, x1, y1, bas, haut),
                        'repeint': boite(x0 - cg, y0 - MARGE_HAUT, x1 + cd, y1 + ob, bas, haut),
                        'dyEnfonce': round(projeter(cx, cy, bas)[1] - projeter(cx, cy, haut)[1], 2)}
    voyants = {}
    for nom, v in G['voyants'].items():
        px, py = projeter(v['x'] + v['l'] / 2, v['y'] + v['h'] / 2, haut)
        rx, _ = projeter(v['x'] + v['l'] / 2 + 0.55, v['y'] + v['h'] / 2, haut)
        voyants[nom] = {'x': round(px, 1), 'y': round(py, 1), 'r': round(rx - px, 1)}
    d = G['diode']
    px, py = projeter(d['x'] + d['l'] / 2, d['y'] + d['h'] / 2, 0.0)
    rx, _ = projeter(d['x'] + d['l'], d['y'] + d['h'] / 2, 0.0)
    a, bord = G['afficheur'], 0.75
    zu = G['zone_utile']
    sc = bpy.context.scene
    return {
        'taille': [sc.render.resolution_x, sc.render.resolution_y],
        'zoneUtile': {'haut': math.floor(projeter(L_MILIEU, zu['haut'], 0.0)[1]),
                      'bas': math.ceil(projeter(L_MILIEU, zu['bas'], 0.0)[1])},
        'touches': touches,
        'voyants': voyants,
        'diode': {'x': round(px, 1), 'y': round(py, 1), 'r': round(rx - px, 1)},
        'afficheur': boite(a['x'] + bord, a['y'] + bord, a['x'] + a['l'] - bord, a['y'] + a['h'] - bord, 0.08, 0.08),
    }


L_MILIEU = G['corps']['l'] / 2


# --- Rendus --------------------------------------------------------------------------------------------------------

def rendre(dossier, nom, groupes=None, cadre=None):
    """Un rendu Cycles débruité → `<nom>.npy` (RVB linéaire prémultiplié, float16). `cadre` : rectangle en pixels
    (rendu de ce seul rectangle, pour les variantes de la touche TÉLÉPHONE)."""
    sc = bpy.context.scene
    L, H = sc.render.resolution_x, sc.render.resolution_y
    sc.render.use_border = cadre is not None
    sc.render.use_crop_to_border = cadre is not None
    if cadre is not None:
        # Bords décalés d'un quart de pixel : que Blender arrondisse ou tronque, il tombe sur la bonne ligne (au bord
        # exact, l'erreur de virgule flottante lui faisait perdre une ligne : 302 × 161 au lieu de 302 × 162, 15/12).
        q = 0.25
        sc.render.border_min_x, sc.render.border_max_x = (cadre['x'] + q) / L, (cadre['x'] + cadre['l'] + q) / L
        sc.render.border_min_y = (H - cadre['y'] - cadre['h'] + q) / H
        sc.render.border_max_y = (H - cadre['y'] + q) / H
    exr = os.path.join(dossier, nom + '.exr')
    sc.render.filepath = exr
    sc.render.image_settings.file_format = 'OPEN_EXR'
    sc.render.image_settings.color_depth = '32'
    debut = time.time()
    with S['lumieres_seules'](groupes):
        # Metal abandonne parfois un rendu (« victim of GPU error/recovery », vu deux fois le 15/12) : on le refait,
        # deux fois au plus, plutôt que de perdre toute la fabrique.
        for essai in range(3):
            try:
                bpy.ops.render.render(write_still=True)
                break
            except RuntimeError as e:
                if essai == 2:
                    raise
                print('REPRISE %s après une erreur du GPU : %s' % (nom, str(e).splitlines()[0][:120]), flush=True)
                time.sleep(5)
    im = bpy.data.images.load(exr)
    w, h = im.size
    px = np.empty(w * h * 4, dtype=np.float32)
    im.pixels.foreach_get(px)
    bpy.data.images.remove(im)
    os.remove(exr)
    rvb = px.reshape(h, w, 4)[::-1, :, :3]          # Blender range les lignes de bas en haut
    np.save(os.path.join(dossier, nom + '.npy'), rvb.astype(np.float16))
    print('RENDU %s %dx%d %.1f s' % (nom, w, h, time.time() - debut), flush=True)
    return w, h


def travaux(dossier, cadre_tel):
    """La liste des rendus : (nom, préparation, groupes, cadre)."""
    liste = []
    for etat in ETATS:
        for couche, groupe in COUCHES.items():
            liste.append(('jour-%s-%s' % (couche, etat), ('jour', etat, 'TÉLÉPHONE'), [groupe], None))
        for couche, groupe in COUCHES.items():       # la nuit aussi, par couche : la télé éclaire faiblement (§ 8 bis)
            liste.append(('nuit-%s-%s' % (couche, etat), ('nuit', etat, 'TÉLÉPHONE'), [groupe], None))
    for cle, texte in VARIANTES.items():
        if cle == 'telephone':
            continue                                   # l'image entière porte déjà TÉLÉPHONE ; sorties.py la découpe
        for etat in ETATS:
            for couche, groupe in COUCHES.items():
                liste.append(('telephone-%s-%s-%s' % (cle, couche, etat), ('jour', etat, texte), [groupe], cadre_tel))
            for couche, groupe in COUCHES.items():
                liste.append(('telephone-%s-nuit-%s-%s' % (cle, couche, etat), ('nuit', etat, texte), [groupe], cadre_tel))
    return liste


def preparer(etat_courant, voulu):
    """Met la scène dans l'état voulu (jour/nuit, relevé/enfoncé, texte de TÉLÉPHONE) en ne refaisant que le nécessaire."""
    moment, etat, texte = voulu
    if etat_courant.get('texte') != texte:
        if etat_courant.get('moment') == 'nuit':      # les encres se recréent avec leur teinte du jour : repasser au jour
            S['nuit'](False)
            etat_courant['moment'] = 'jour'
        S['inscriptions'](texte)
        etat_courant['texte'] = texte
        etat_courant['etat'] = None                    # les nouvelles inscriptions suivent la pose de leur touche
    if etat_courant.get('etat') != etat:
        S['poser'](etat)
        etat_courant['etat'] = etat
    if etat_courant.get('moment') != moment:
        S['nuit'](moment == 'nuit')
        etat_courant['moment'] = moment


def principal():
    o = arguments()
    os.makedirs(o['dossier'], exist_ok=True)
    print('PARTIES', S['construire'](ORDRE), flush=True)
    print('GPU', gpu_metal(), flush=True)
    sc = bpy.context.scene
    sc.render.resolution_percentage = 100
    sc.cycles.samples = o['echantillons']
    sc.cycles.use_denoising = True
    S['nuit'](False)
    S['poser']('releve')
    # En tâche de fond, rien n'a encore évalué la scène : sans cette mise à jour, la caméra garde une matrice neutre
    # et toutes les projections sont fausses (constaté le 15/12 : dyEnfonce nul, zone utile à −3 px).
    bpy.context.view_layer.update()
    proj = projections()
    proj['varianteTelephone'] = proj['touches']['telephone']['repeint']
    proj['echantillons'] = o['echantillons']
    with open(os.path.join(o['dossier'], 'projections.json'), 'w') as f:
        json.dump(proj, f, ensure_ascii=False, indent=1)
    etat = {'texte': 'TÉLÉPHONE', 'etat': 'releve', 'moment': 'jour'}
    debut = time.time()
    for nom, voulu, groupes, cadre in travaux(o['dossier'], proj['varianteTelephone']):
        if o['seulement'] and nom != o['seulement']:
            continue
        preparer(etat, voulu)
        rendre(o['dossier'], nom, groupes, cadre)
    print('FINI %.0f s' % (time.time() - debut), flush=True)


principal()
