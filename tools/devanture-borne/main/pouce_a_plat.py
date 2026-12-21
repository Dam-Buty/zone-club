"""Le pouce posé à plat sur la K7, ongle vers le haut, dans les deux scènes du film de retour.

blender -b main/retour-anim.blend --python-exit-code 1 -P main/pouce_a_plat.py
blender -b main/retour-anim-pc.blend --python-exit-code 1 -P main/pouce_a_plat.py

Rusmir, 20/12/2026 : « logiquement le pouce est posé à plat sur la K7, donc on devrait voir un peu son ongle ». Dans la
pose de novembre, le pouce reposait sur sa tranche, roulé d'environ 60° : son ongle regardait la borne, à 30° au-dessus
de l'horizontale, et la caméra du film (derrière la main) n'en voyait que la pulpe. Le pouce est ici tourné sur son axe
(thumb_base.R) puis plié jusqu'à ce que sa pulpe touche le dessus de la K7. Pose réglée à vue dans le Blender ouvert ;
mesurée à l'image 70 du téléphone : ongle tourné vers le haut (normale z 0,94), pulpe à 0,6 mm du dessus de la K7,
contrôle des doigts (main/controle_retour.py) sans défaut sur les 143 images.

La cinématique inverse du pouce (thumb_03.R, cible_thumb) reste coupée, comme dans la scène de novembre : la pose est en
rotations, aux mêmes images clés (0 et 90 : la prise ; 96 : le lâcher, le pouce se relâche d'un cran). Rejouable : les
clés sont réécrites, rien d'autre ne change. Enregistre le fichier ouvert.
"""
import bpy

TIENT = {'thumb_base.R': (-0.2, -1.0, 0.3), 'thumb_01.R': (0.087, 0.0, 0.52), 'thumb_02.R': (0.0, 0.0, 0.0), 'thumb_03.R': (0.0, 0.0, -0.1)}
LACHE = {'thumb_base.R': (-0.2, -1.0, 0.3), 'thumb_01.R': (0.087, 0.0, 0.42), 'thumb_02.R': (0.0, 0.0, 0.0), 'thumb_03.R': (0.0, 0.0, 0.0)}
CLES = ((0, TIENT), (90, TIENT), (96, LACHE))

arm = bpy.data.objects['main_arm']
ik = [c for c in arm.pose.bones['thumb_03.R'].constraints if c.type == 'IK']
assert ik and all(c.mute for c in ik), 'la cinématique inverse du pouce devait être coupée (scène de novembre)'
for image, pose in CLES:
    for os_, rotation in pose.items():
        b = arm.pose.bones[os_]
        assert b.rotation_mode == 'XYZ', (os_, b.rotation_mode)
        b.rotation_euler = rotation
        b.keyframe_insert('rotation_euler', frame=image)
bpy.ops.wm.save_mainfile()
print('POUCE à plat :', bpy.path.basename(bpy.data.filepath), [i for i, _ in CLES], flush=True)
