"""Exporte le maillage de la main (main_peau) pour la carte des zones de la peau (teintes.py).

blender -b main/retour-anim.blend --python-exit-code 1 -P main/teintes_maillage.py -- <sortie.npz>

Ce que teintes.py en tire : pour chaque coin de triangle, son sommet et sa coordonnée de texture ; les arêtes du
maillage (voisinage des sommets, pour adoucir le passage du dos à la paume sans tenir compte des coutures de la
texture). Rien n'est rendu, rien n'est enregistré dans le .blend.
"""
import sys

import bpy
import numpy as np

sortie = sys.argv[sys.argv.index('--') + 1]
me = bpy.data.objects['main_peau'].data
me.calc_loop_triangles()
uv = me.uv_layers.active.data
tri_coins = np.array([t.loops[:] for t in me.loop_triangles], np.int32)
coin_sommet = np.array([l.vertex_index for l in me.loops], np.int32)
coin_uv = np.array([d.uv[:] for d in uv], np.float64)
aretes = np.array([e.vertices[:] for e in me.edges], np.int32)
positions = np.array([v.co[:] for v in me.vertices], np.float64)
np.savez_compressed(sortie, tri_coins=tri_coins, coin_sommet=coin_sommet, coin_uv=coin_uv, aretes=aretes, positions=positions)
print('MAILLAGE', len(me.vertices), 'sommets', len(tri_coins), 'triangles', 'calque', me.uv_layers.active.name, flush=True)
