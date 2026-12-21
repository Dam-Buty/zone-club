"""Rend les six teintes de la main (main/teintes.blend, scène « Teintes ») : l'image pour l'accord de Rusmir, les vues
rapprochées, et les images du choix de la borne.

blender -b main/teintes.blend --python-exit-code 1 -P main/teintes_rendu.py -- <dossier> [<échantillons>]

Même main, même pose, même lumière pour les six teintes : seule la texture de couleur change
(main/textures/teintes/hand_Co_tN.jpeg, faites par main/teintes.py). La lumière est étalonnée sur une carte grise à
18 % (rendue à 118 sur 255 le 20/12/2026) avec le rendu des couleurs du film de retour (AgX, contraste élevé,
exposition +0,15) : chaque teinte se lit à sa vraie valeur. Assemblage : main/teintes_images.py.

Vues : « planche » (la main entière, le dos de trois quarts), « dos » et « paume » (au plus près, la distance du film
de retour), « choix » (fond transparent, pour le panneau de la borne).
"""
import json
import sys
from pathlib import Path

import bpy
import mathutils

_a = sys.argv[sys.argv.index('--') + 1:]
DOSSIER = Path(_a[0])
ECH = int(_a[1]) if len(_a) > 1 else 128
DOSSIER.mkdir(parents=True, exist_ok=True)

sc = bpy.data.scenes['Teintes']
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'METAL'
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type == 'METAL'
sc.render.engine = 'CYCLES'
sc.cycles.device = 'GPU'
sc.cycles.samples = ECH
sc.cycles.use_denoising = True

# La même peau que dans le film : l'échelle de la diffusion sous la peau vient de main/teintes.json.
_echelle = json.loads((Path(__file__).resolve().parent / 'teintes.json').read_text())['peau']['diffusion_echelle_m']
for _o in sc.objects:
    if _o.type == 'MESH':
        for _m in _o.data.materials:
            for _n in (_m.node_tree.nodes if _m and _m.node_tree else []):
                if _n.type == 'BSDF_PRINCIPLED' and any(l.from_node.type == 'TEX_IMAGE' and l.from_node.image and l.from_node.image.name.startswith('hand_Co') for l in _n.inputs['Base Color'].links):
                    _n.inputs['Subsurface Scale'].default_value = _echelle
                    print('PEAU diffusion', _o.name, _echelle, 'm', flush=True)

C = mathutils.Vector((0.062, -0.101, 0.066))           # le centre de la main (boîte englobante de main_peau)
cam, cle, contre = (bpy.data.objects[n] for n in ('cam_teintes', 'cle_teintes', 'contre_teintes'))
couleur = bpy.data.images['hand_Co.jpeg']


def vise(o, pos):
    o.location = pos
    o.rotation_euler = (C - pos).to_track_quat('-Z', 'Y').to_euler()


def place(direction, distance):
    d = mathutils.Vector(direction).normalized()
    vise(cam, C + d * distance)
    vise(cle, C + (d + mathutils.Vector((0.3, -0.3, 0.6))).normalized() * 0.5)
    vise(contre, C - d * 0.4 + mathutils.Vector((0, 0, 0.2)))


VUES = {
    'planche': ((-1, -0.3, 0.8), 0.42, 600, False),
    'dos': ((-1, -0.3, 0.8), 0.26, 600, False),
    'paume': ((-0.3, -0.2, -1), 0.26, 600, False),
    'choix': ((-1, -0.3, 0.8), 0.30, 720, True),
}

for n in range(1, 7):
    couleur.filepath = f'//textures/teintes/hand_Co_t{n}.jpeg'
    couleur.reload()
    for nom, (direction, distance, taille, transparent) in VUES.items():
        place(direction, distance)
        sc.render.resolution_x = sc.render.resolution_y = taille
        sc.render.resolution_percentage = 100
        sc.render.film_transparent = transparent
        sc.render.image_settings.color_mode = 'RGBA' if transparent else 'RGB'
        sc.render.filepath = str(DOSSIER / f'{nom}_t{n}.png')
        bpy.ops.render.render(write_still=True, scene='Teintes')
        print('RENDU', nom, n, flush=True)
print('FINI', flush=True)
