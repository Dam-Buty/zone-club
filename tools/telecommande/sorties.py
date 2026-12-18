"""Des rendus de rendu.py aux fichiers du site (tâche 8 du plan) : WebP, image fixe, fichier de suivi.

    python3 sorties.py <dossier des rendus> <dossier public> [--qualite 90]

- Chaque rendu (`.npy`, RVB linéaire prémultiplié = posé sur fond noir) devient un WebP en sRGB — la même courbe que la
  vue « Standard » de Blender, sur laquelle les teintes ont été réglées contre la maquette. Les images sont opaques :
  la page pose la télécommande sur un fond noir (#000).
- `fixe-*` : les couches mélangées EN LUMIÈRE LINÉAIRE à la pose de repos (téléphone tenu à 40°), pour la page sans
  WebGL ; `poids()` est le modèle que la page reprend (tâche 12, `lightWeights`), ses valeurs sont écrites dans le suivi.
- Les variantes de la touche TÉLÉPHONE ne couvrent que le rectangle `varianteTelephone` ; la variante TÉLÉPHONE est
  découpée dans les images entières.
- `suivi.json` reprend les positions projetées par la caméra (projections.json de rendu.py) et nomme chaque image.
"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image

COUCHES = ['ambiance', 'haut-gauche', 'haut-droite', 'face']
ETATS = ['releve', 'enfonce']
VARIANTES = ['telephone', 'ordinateur', 'tablette']
POSE_FIXE = {'beta': 40, 'gamma': 0}
URL = '/telecommande/'


def poids(beta, gamma):
    """Poids des couches pour une inclinaison (degrés) : `beta` 0 = téléphone à plat, 90 = redressé vers la télé ;
    `gamma` < 0 penché à gauche. À plat, la télé rase depuis le haut (cos² beta) ; redressé, elle éclaire de face
    (sin² beta) ; en penchant, la rasante du côté opposé s'éteint peu à peu (± 45° = un seul côté) ; chaque poids
    reste dans [0, 1] et l'ambiance est toujours pleine. Les deux extrêmes sont les images clés validées."""
    b = math.radians(min(90.0, max(0.0, beta)))
    rasante, face = math.cos(b) ** 2, math.sin(b) ** 2
    cote = min(1.0, max(-1.0, gamma / 45.0))
    borne = lambda x: min(1.0, max(0.0, x))
    return {'ambiance': 1.0, 'haut-gauche': round(rasante * borne(1 - cote), 4),
            'haut-droite': round(rasante * borne(1 + cote), 4), 'face': round(face, 4)}


def srgb(lineaire):
    """Vue « Standard » de Blender : écrêtage à [0, 1] puis courbe sRGB, en octets."""
    x = np.clip(lineaire.astype(np.float32), 0.0, 1.0)
    s = np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(x, 1 / 2.4) - 0.055)
    return (s * 255.0 + 0.5).astype(np.uint8)


def ecrire(dossier, nom, lineaire, qualite):
    chemin = os.path.join(dossier, nom + '.webp')
    Image.fromarray(srgb(lineaire)).save(chemin, 'WEBP', quality=qualite, method=6)
    return URL + nom + '.webp', os.path.getsize(chemin)


def principal():
    args = sys.argv[1:]
    if len(args) < 2:
        raise SystemExit('usage : python3 sorties.py <dossier des rendus> <dossier public> [--qualite 90]')
    rendus, public = os.path.abspath(args[0]), os.path.abspath(args[1])
    qualite = int(args[args.index('--qualite') + 1]) if '--qualite' in args else 90
    os.makedirs(public, exist_ok=True)
    proj = json.load(open(os.path.join(rendus, 'projections.json')))
    lire = lambda nom: np.load(os.path.join(rendus, nom + '.npy')).astype(np.float32)
    p = poids(**POSE_FIXE)
    v = proj['varianteTelephone']
    decoupe = lambda im: im[v['y']:v['y'] + v['h'], v['x']:v['x'] + v['l']]
    # « nuit » reste l'image fixe de la nuit (à la pose de 40°, comme « fixe » le jour) ; « nuitCouches » porte les
    # quatre couches de la nuit, que la page mélange selon l'inclinaison avec les mêmes poids que le jour (§ 8 bis).
    images = {'jour': {c: {} for c in COUCHES}, 'fixe': {}, 'nuit': {}, 'nuitCouches': {c: {} for c in COUCHES},
              'telephone': {var: {**{c: {} for c in COUCHES + ['nuit', 'fixe']},
                                  'nuitCouches': {c: {} for c in COUCHES}} for var in VARIANTES}}
    poids_fichiers = {}

    def garder(nom, lineaire):
        url, octets = ecrire(public, nom, lineaire, qualite)
        poids_fichiers[nom] = octets
        return url

    for etat in ETATS:
        couches = {c: lire('jour-%s-%s' % (c, etat)) for c in COUCHES}
        nuits = {c: lire('nuit-%s-%s' % (c, etat)) for c in COUCHES}
        fixe = sum(p[c] * couches[c] for c in COUCHES)
        nuit = sum(p[c] * nuits[c] for c in COUCHES)
        for c in COUCHES:
            images['jour'][c][etat] = garder('jour-%s-%s' % (c, etat), couches[c])
            images['nuitCouches'][c][etat] = garder('nuit-%s-%s' % (c, etat), nuits[c])
        images['fixe'][etat] = garder('fixe-%s' % etat, fixe)
        images['nuit'][etat] = garder('nuit-%s' % etat, nuit)
        for var in VARIANTES:
            if var == 'telephone':
                vc = {c: decoupe(couches[c]) for c in COUCHES}
                vnc = {c: decoupe(nuits[c]) for c in COUCHES}
            else:
                vc = {c: lire('telephone-%s-%s-%s' % (var, c, etat)) for c in COUCHES}
                vnc = {c: lire('telephone-%s-nuit-%s-%s' % (var, c, etat)) for c in COUCHES}
            vn = sum(p[c] * vnc[c] for c in COUCHES)
            for c in COUCHES:
                images['telephone'][var][c][etat] = garder('telephone-%s-%s-%s' % (var, c, etat), vc[c])
                images['telephone'][var]['nuitCouches'][c][etat] = garder('telephone-%s-nuit-%s-%s' % (var, c, etat), vnc[c])
            images['telephone'][var]['nuit'][etat] = garder('telephone-%s-nuit-%s' % (var, etat), vn)
            images['telephone'][var]['fixe'][etat] = garder('telephone-%s-fixe-%s' % (var, etat),
                                                             sum(p[c] * vc[c] for c in COUCHES))
    suivi = {
        'version': 1,
        'taille': proj['taille'],
        'fond': '#000000',
        'zoneUtile': proj['zoneUtile'],
        'touches': proj['touches'],
        'voyants': proj['voyants'],
        'diode': proj['diode'],
        'afficheur': proj['afficheur'],
        'varianteTelephone': v,
        'couches': COUCHES,
        'poseFixe': {**POSE_FIXE, 'poids': p},
        'images': images,
    }
    with open(os.path.join(public, 'suivi.json'), 'w') as f:
        json.dump(suivi, f, ensure_ascii=False, indent=1)
    # Poids par mode : ce qu'un visiteur charge (la variante de TÉLÉPHONE de son appareil s'ajoute, quelques Ko).
    mode = lambda prefixes: sum(o for n, o in poids_fichiers.items() if n.startswith(prefixes))
    bilan = {
        'jour (4 couches × 2 états)': mode('jour-'),
        'fixe (2 états)': mode('fixe-'),
        'nuit fixe (2 états)': sum(o for n, o in poids_fichiers.items() if n in ('nuit-releve', 'nuit-enfonce')),
        'nuit (4 couches × 2 états)': sum(o for n, o in poids_fichiers.items()
                                         if n.startswith('nuit-') and n not in ('nuit-releve', 'nuit-enfonce')),
        'variantes TÉLÉPHONE (toutes)': mode('telephone-'),
        'total': sum(poids_fichiers.values()),
    }
    with open(os.path.join(rendus, 'poids.json'), 'w') as f:
        json.dump({'qualite': qualite, 'fichiers': poids_fichiers, 'bilan': bilan}, f, ensure_ascii=False, indent=1)
    for k, o in bilan.items():
        print('POIDS %-32s %8.1f Ko' % (k, o / 1024))


if __name__ == '__main__':
    principal()
