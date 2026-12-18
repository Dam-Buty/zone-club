"""Télécommande rétro du Cast — la scène Blender, reconstruite d'une commande, pièce par pièce.

Lancée dans le Blender OUVERT par le MCP (règle de Rusmir : chaque pièce vérifiée à l'image) :
    exec(open('<chemin>/scene.py').read()); construire(['reglages', 'boitier'])
Source de toutes les cotes : geometrie.json (relevé de la maquette v12 validée, en mm, origine en haut à gauche de la
face avant, y vers le bas). Ici : 1 unité Blender = 1 m ; X vers la droite, Y vers le haut, la face avant est le plan
Z = 0 et regarde vers +Z.
"""
import contextlib
import json
import math
import os

import bmesh
import bpy

ICI = os.path.dirname(os.path.abspath(__file__)) if '__file__' in globals() else os.environ.get('TELECOMMANDE_DIR', '')
G = json.load(open(os.path.join(ICI, 'geometrie.json')))
MM = 0.001
L, H = G['corps']['l'], G['corps']['h']
COLLECTION = 'Telecommande'


def bx(x):
    """Abscisse de la géométrie (mm, depuis la gauche) → X Blender (m, centré)."""
    return (x - L / 2) * MM


def by(y):
    """Ordonnée de la géométrie (mm, vers le bas) → Y Blender (m, vers le haut, centré)."""
    return -(y - H / 2) * MM


def collection(nom=COLLECTION):
    col = bpy.data.collections.get(nom)
    if col is None:
        col = bpy.data.collections.new(nom)
        bpy.context.scene.collection.children.link(col)
    return col


def retirer(prefixe):
    for ob in [o for o in bpy.data.objects if o.name.startswith(prefixe)]:
        bpy.data.objects.remove(ob, do_unlink=True)


def lier(ob, col=None):
    (col or collection()).objects.link(ob)
    return ob


def rectangle_arrondi(bm, cx, cy, l, h, r, z, segments=6):
    """Contour d'un rectangle arrondi (m) dans le plan Z = z ; rend la face."""
    r = min(r, l / 2 - 1e-6, h / 2 - 1e-6)
    pts = []
    for (ox, oy, a0) in ((l / 2 - r, h / 2 - r, 0), (-(l / 2 - r), h / 2 - r, 90), (-(l / 2 - r), -(h / 2 - r), 180), (l / 2 - r, -(h / 2 - r), 270)):
        for i in range(segments + 1):
            a = math.radians(a0 + 90 * i / segments)
            pts.append((cx + ox + r * math.cos(a), cy + oy + r * math.sin(a), z))
    verts = [bm.verts.new(p) for p in pts]
    return bm.faces.new(verts)


def bloc_arrondi(nom, cx, cy, l, h, r, z_bas, z_haut, segments=6):
    """Prisme à section de rectangle arrondi, de z_bas à z_haut (m)."""
    me = bpy.data.meshes.new(nom)
    bm = bmesh.new()
    face = rectangle_arrondi(bm, cx, cy, l, h, r, z_bas, segments)
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    for v in [e for e in ext['geom'] if isinstance(e, bmesh.types.BMVert)]:
        v.co.z = z_haut
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    return bpy.data.objects.new(nom, me)



def lissage_par_angle(ob, angle=30.0):
    """Lisse seulement les arrondis (modificateur « Smooth by Angle », manuel : modifiers/normals/smooth_by_angle) : les
    grandes faces planes restent plates — un lissage de tout le maillage tachait la face d'une traînée en diagonale."""
    for p in ob.data.polygons:
        p.use_smooth = False
    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob], selected_editable_objects=[ob]):
        bpy.ops.object.shade_auto_smooth(angle=math.radians(angle))
    return ob

def materiau(nom, couleur, rugosite, speculaire=0.5, emission=None, force=0.0, metal=0.0):
    mat = bpy.data.materials.get(nom) or bpy.data.materials.new(nom)
    mat.use_nodes = True
    p = mat.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*couleur, 1)
    p.inputs['Roughness'].default_value = rugosite
    p.inputs['Metallic'].default_value = metal
    p.inputs['Specular IOR Level'].default_value = speculaire
    mat.diffuse_color = (*couleur, 1)          # couleur de la vue de contrôle (Solid, « Material »)
    if emission is not None:
        p.inputs['Emission Color'].default_value = (*emission, 1)
        p.inputs['Emission Strength'].default_value = force
    return mat


def grain(mat, echelle, force, rug_min=None, rug_max=None):
    """Grain d'un plastique ou d'un caoutchouc moulé : relief fin (bruit) et rugosité qui varie un peu. Idempotent."""
    nt = mat.node_tree
    if nt.nodes.get('TC_Grain'):
        return mat
    p = nt.nodes['Principled BSDF']
    coords = nt.nodes.new('ShaderNodeTexCoord')
    bruit = nt.nodes.new('ShaderNodeTexNoise')
    bruit.name = 'TC_Grain'
    bruit.inputs['Scale'].default_value = echelle
    bruit.inputs['Detail'].default_value = 6.0
    nt.links.new(coords.outputs['Object'], bruit.inputs['Vector'])
    relief = nt.nodes.new('ShaderNodeBump')
    relief.inputs['Strength'].default_value = force
    relief.inputs['Distance'].default_value = 0.00005
    nt.links.new(bruit.outputs['Fac'], relief.inputs['Height'])
    nt.links.new(relief.outputs['Normal'], p.inputs['Normal'])
    if rug_min is not None:
        rampe = nt.nodes.new('ShaderNodeMapRange')
        rampe.inputs['To Min'].default_value = rug_min
        rampe.inputs['To Max'].default_value = rug_max
        nt.links.new(bruit.outputs['Fac'], rampe.inputs['Value'])
        nt.links.new(rampe.outputs['Result'], p.inputs['Roughness'])
    return mat


def srgb(h):
    """'#rrggbb' → couleur linéaire (pour Base Color)."""
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(((v + 0.055) / 1.055) ** 2.4 if v > 0.04045 else v / 12.92 for v in c)


# ---------------------------------------------------------------------------------------------------------------
# Pièces
# ---------------------------------------------------------------------------------------------------------------

def reglages():
    """Scène neuve : unités métriques, Cycles sur le GPU Metal, rien d'autre que la télécommande."""
    sc = bpy.context.scene
    for nom in ('Cube', 'Light', 'Camera'):
        ob = bpy.data.objects.get(nom)
        if ob is not None and not ob.name.startswith('TC_'):
            bpy.data.objects.remove(ob, do_unlink=True)
    sc.unit_settings.system = 'METRIC'
    sc.unit_settings.scale_length = 1.0
    sc.unit_settings.length_unit = 'MILLIMETERS'
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'GPU'
    # « Standard » : les couleurs de la maquette v12 telles quelles (AgX délavait le rouge de RETOUR en rose).
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    collection()


FLANC_AVANT = 3.0     # mm : rayon des flancs côté face (la face fonce vers la gauche et la droite, comme la maquette)
FLANC_ARRIERE = 2.5   # mm
BOUTS = 1.2           # mm : arrondi des deux extrémités (haut et bas restent presque droits)
JOINT = 0.2           # biseau aux joints entre deux pièces = BOUTS × JOINT de chaque côté : une fine ligne de séparation
BANDE_ALU = 1.46      # mm : bande sombre du boîtier au-dessus de l'aluminium (10 px de la maquette)
# Trois pièces, comme la maquette v12 et la Philco : vitre rouge en haut (LIGHT dedans), boîtier, embout d'aluminium.
Y_VITRE = G['fenetre_infrarouge']['h']                 # fin de la vitre rouge (mm depuis le haut)
Y_ALU = G['aluminium']['y'] + BANDE_ALU                 # début de l'aluminium


def section_boitier():
    """Profil du boîtier (X, Z en m) : face plate, flancs arrondis, dos arrondi. Sens trigonométrique."""
    e = G['corps']['epaisseur']
    pts = []
    for (cx, cz, r, a0) in ((L / 2 - FLANC_AVANT, -FLANC_AVANT, FLANC_AVANT, 0), (-(L / 2 - FLANC_AVANT), -FLANC_AVANT, FLANC_AVANT, 90),
                            (-(L / 2 - FLANC_ARRIERE), -e + FLANC_ARRIERE, FLANC_ARRIERE, 180), (L / 2 - FLANC_ARRIERE, -e + FLANC_ARRIERE, FLANC_ARRIERE, 270)):
        for i in range(9):
            a = math.radians(a0 + 90 * i / 8)
            pts.append(((cx + r * math.cos(a)) * MM, (cz + r * math.sin(a)) * MM))
    return pts


def troncon(nom, y0, y1, poids0, poids1):
    """Une tranche de la télécommande, de y0 à y1 (mm depuis le haut) : la section aux flancs arrondis tirée en longueur.
    Arêtes de chaque bout biseautées de BOUTS × poids (1 = bout de la télécommande, JOINT = ligne entre deux pièces)."""
    me = bpy.data.meshes.new(nom)
    bm = bmesh.new()
    face = bm.faces.new([bm.verts.new((x, by(y1), z)) for x, z in section_boitier()])
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    for v in [e for e in ext['geom'] if isinstance(e, bmesh.types.BMVert)]:
        v.co.y = by(y0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    poids = bm.edges.layers.float.new('bevel_weight_edge')
    for e in bm.edges:
        y_a, y_b = e.verts[0].co.y, e.verts[1].co.y
        if abs(y_a - y_b) < 1e-9:                              # arête dans le plan d'un bout
            e[poids] = poids0 if abs(y_a - by(y0)) < 1e-9 else poids1
    bm.to_mesh(me)
    bm.free()
    ob = lier(bpy.data.objects.new(nom, me))
    bev = ob.modifiers.new('Bouts', 'BEVEL')
    bev.width = BOUTS * MM
    bev.segments = 6
    bev.limit_method = 'WEIGHT'
    return ob


def percer(ob):
    """Les trous des touches (objet TC_Trous, construit par boitier()) dans une pièce."""
    boo = ob.modifiers.new('Trous', 'BOOLEAN')
    boo.operation = 'DIFFERENCE'
    boo.solver = 'EXACT'
    boo.object = bpy.data.objects['TC_Trous']
    return ob


def boitier():
    """Le boîtier (entre la vitre rouge et l'aluminium) : la section aux flancs arrondis, percée d'un trou par touche."""
    retirer('TC_Boitier')
    retirer('TC_Trous')
    ob = troncon('TC_Boitier', Y_VITRE, Y_ALU, JOINT, JOINT)
    # Trous : la touche + 0,35 mm de jeu tout autour, sur 3 mm de profondeur (LIGHT tombe dans la vitre rouge).
    me = bpy.data.meshes.new('TC_Trous')
    bm = bmesh.new()
    jeu = 0.35
    for nom, t in G['touches'].items():
        cx, cy = bx(t['x'] + t['l'] / 2), by(t['y'] + t['h'] / 2)
        r = (t['h'] / 2 if nom == 'light' else G['touche']['rayon_angles'] + jeu) * MM
        f = rectangle_arrondi(bm, cx, cy, (t['l'] + 2 * jeu) * MM, (t['h'] + 2 * jeu) * MM, r, -3.0 * MM, 10 if nom == 'light' else 6)
        ext = bmesh.ops.extrude_face_region(bm, geom=[f])
        for v in [e for e in ext['geom'] if isinstance(e, bmesh.types.BMVert)]:
            v.co.z = 1.0 * MM
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    trous = lier(bpy.data.objects.new('TC_Trous', me))
    trous.display_type = 'WIRE'
    trous.hide_render = True
    percer(ob)
    lissage_par_angle(ob)
    ob.data.materials.append(grain(materiau('TC_Plastique_boitier', srgb('#08090a'), 0.7, 0.22), 9000.0, 0.25, 0.62, 0.78))
    return ob


COULEURS_TOUCHES = {
    # Caoutchouc des touches : teintes de la maquette v12 (haut du dégradé CSS), lues en sRGB.
    'noire': ('#18191c', 0.64),
    'grise': ('#cfcec6', 0.5),
    'rouge': ('#b3241a', 0.75),
}


def touches(etat='releve'):
    """Une touche par case de la géométrie : caoutchouc, coins de 0,8 mm, arête du dessus adoucie.

    `etat` : 'releve' (hauteur_hors_boitier au-dessus de la face) ou 'enfonce' (course + enfoncement de fin de course,
    § 6.1 de la spec ; le dessus finit alors sous la face, dans son trou). Cotes : geometrie.json, clé « touche ».
    L'origine de chaque touche est au centre de sa face du dessus : enfoncer = déplacer en Z.
    """
    retirer('TC_Touche_')
    t0 = G['touche']
    dessus = t0['hauteur_hors_boitier']
    descente = 0.0 if etat == 'releve' else t0['course'] + t0['enfoncement_fin_de_course']
    for nom, t in G['touches'].items():
        cx, cy = bx(t['x'] + t['l'] / 2), by(t['y'] + t['h'] / 2)
        rayon = t['h'] / 2 - 0.01 if nom == 'light' else t0['rayon_angles']     # LIGHT : une pilule, comme la maquette
        ob = bloc_arrondi('TC_Touche_' + nom, 0, 0, t['l'] * MM, t['h'] * MM, rayon * MM,
                          -(dessus + 3.0) * MM, 0, segments=10 if nom == 'light' else 6)
        ob.location = (cx, cy, (dessus - descente) * MM)
        lier(ob)
        bev = ob.modifiers.new('Arête', 'BEVEL')
        bev.width = min(0.6, t['h'] / 6) * MM
        bev.segments = 4
        bev.limit_method = 'ANGLE'
        bev.angle_limit = math.radians(40)
        # Touches (sans trous) : lissage complet + normales pondérées par l'aire — le dessus plat domine ses sommets.
        # Le lissage par angle y laissait une diagonale claire sur le dessus en lumière rasante.
        wn = ob.modifiers.new('Normales', 'WEIGHTED_NORMAL')
        wn.keep_sharp = True
        wn.mode = 'FACE_AREA'
        wn.weight = 100
        for p in ob.data.polygons:
            p.use_smooth = True
        couleur, rug = COULEURS_TOUCHES[t['couleur']]
        ob.data.materials.append(grain(materiau('TC_Caoutchouc_' + t['couleur'], srgb(couleur), rug, 0.25), 6000.0, 0.35, rug - 0.08, rug + 0.08))
        ob['touche'] = nom
    return True


JEU_TOUCHE = 0.35          # mm : jeu entre une touche et son trou (voir boitier())
PROFONDEUR_FUITE = 0.3     # mm sous la face : là où passe la lumière qui s'échappe la nuit


def contour(cx, cy, l, h, r, z, segments):
    """Les points (m) d'un rectangle arrondi, dans le même ordre que rectangle_arrondi()."""
    r = min(r, l / 2 - 1e-6, h / 2 - 1e-6)
    pts = []
    for (ox, oy, a0) in ((l / 2 - r, h / 2 - r, 0), (-(l / 2 - r), h / 2 - r, 90), (-(l / 2 - r), -(h / 2 - r), 180), (l / 2 - r, -(h / 2 - r), 270)):
        for i in range(segments + 1):
            a = math.radians(a0 + 90 * i / segments)
            pts.append((cx + ox + r * math.cos(a), cy + oy + r * math.sin(a), z))
    return pts


def fuites():
    """La nuit, un liseré de lumière infime s'échappe autour de chaque touche (Rusmir, 15/12) : un anneau émissif au fond
    du jeu entre la touche et son trou. Invisible le jour (nuit() l'allume). Il reste fixe quand la touche s'enfonce."""
    retirer('TC_Fuite_')
    vert = materiau('TC_Fuite_verte', srgb('#000000'), 1.0, 0.0, emission=srgb(VERT_NUIT), force=FORCE_FUITE)
    rouge = materiau('TC_Fuite_rouge', srgb('#000000'), 1.0, 0.0, emission=srgb(ROUGE_NUIT), force=FORCE_FUITE)
    for nom, t in G['touches'].items():
        cx, cy = bx(t['x'] + t['l'] / 2), by(t['y'] + t['h'] / 2)
        r = t['h'] / 2 if nom == 'light' else G['touche']['rayon_angles']
        seg = 10 if nom == 'light' else 6
        z = -PROFONDEUR_FUITE * MM
        dedans = contour(cx, cy, t['l'] * MM, t['h'] * MM, r * MM, z, seg)
        dehors = contour(cx, cy, (t['l'] + 2 * JEU_TOUCHE) * MM, (t['h'] + 2 * JEU_TOUCHE) * MM, (r + JEU_TOUCHE) * MM, z, seg)
        me = bpy.data.meshes.new('TC_Fuite_' + nom)
        bm = bmesh.new()
        vi, vo = [bm.verts.new(p) for p in dedans], [bm.verts.new(p) for p in dehors]
        n = len(vi)
        for i in range(n):
            bm.faces.new((vi[i], vi[(i + 1) % n], vo[(i + 1) % n], vo[i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        for f in bm.faces:                       # vers le haut (+Z), vers la caméra
            if f.normal.z < 0:
                f.normal_flip()
        bm.to_mesh(me)
        bm.free()
        ob = lier(bpy.data.objects.new('TC_Fuite_' + nom, me))
        ob.data.materials.append(rouge if t['couleur'] == 'rouge' else vert)
        ob.hide_render = True
    return True


POLICE = '/System/Library/Fonts/Supplemental/Arial Narrow Bold.ttf'   # la police de la maquette v12
ENCRE_CLAIRE = '#e4e4e4'
ENCRE_SOMBRE = '#1c1c1c'
ROUGE_ZONES = '#b9272e'


def police(chemin=None):
    chemin = chemin or POLICE
    nom = 'TC_' + os.path.basename(chemin)
    f = bpy.data.fonts.get(nom)
    if f is None:
        f = bpy.data.fonts.load(chemin)
        f.name = nom
    return f


POLICE_MARQUE = '/System/Library/Fonts/Supplemental/Arial Black.ttf'   # « ZONE CLUB », graisse 800 de la maquette


def texte(nom, chaine, x, y, taille_mm, couleur, z=0.02, espacement=1.0, aligne='CENTER', parent=None, nom_mat=None, fonte=None):
    """Texte imprimé à plat, centré sur (x, y) en mm de la géométrie (ou relatif au parent s'il y en a un)."""
    cu = bpy.data.curves.new(nom, 'FONT')
    cu.body = chaine
    cu.font = police(fonte)
    cu.size = taille_mm * MM
    cu.space_character = espacement
    cu.align_x = aligne
    cu.align_y = 'CENTER'
    ob = lier(bpy.data.objects.new(nom, cu))
    if parent is None:
        ob.location = (bx(x), by(y), z * MM)
    else:
        ob.parent = parent
        ob.location = (x * MM, y * MM, z * MM)
    ob.data.materials.append(materiau(nom_mat or ('TC_Encre_' + couleur.lstrip('#')), srgb(couleur), 0.62, 0.2))
    return ob


def ruban(nom, points, largeur_mm, couleur, z=0.015, ferme=False):
    """Trait imprimé (mm de la géométrie) : une bande plate de `largeur_mm` le long de `points`."""
    me = bpy.data.meshes.new(nom)
    bm = bmesh.new()
    pts = [(bx(x), by(y)) for x, y in points]
    w = largeur_mm * MM / 2
    n = len(pts)
    gauche, droite = [], []
    for i, (px, py) in enumerate(pts):
        a = pts[i - 1] if (i > 0 or ferme) else pts[i]
        b = pts[(i + 1) % n] if (i < n - 1 or ferme) else pts[i]
        dx, dy = b[0] - a[0], b[1] - a[1]
        d = math.hypot(dx, dy) or 1
        nx, ny = -dy / d, dx / d
        gauche.append(bm.verts.new((px + nx * w, py + ny * w, z * MM)))
        droite.append(bm.verts.new((px - nx * w, py - ny * w, z * MM)))
    for i in range(n if ferme else n - 1):
        j = (i + 1) % n
        bm.faces.new((gauche[i], droite[i], droite[j], gauche[j]))
    bm.to_mesh(me)
    bm.free()
    ob = lier(bpy.data.objects.new(nom, me))
    ob.data.materials.append(materiau('TC_Encre_' + couleur.lstrip('#'), srgb(couleur), 0.62, 0.2))
    return ob


def contour_arrondi(x, y, l, h, r, pas=6):
    """Points (mm) d'un rectangle arrondi, dans le sens horaire à l'écran, en partant du haut à gauche après l'angle."""
    pts = []
    for (cx, cy, a0) in ((x + l - r, y + r, -90), (x + l - r, y + h - r, 0), (x + r, y + h - r, 90), (x + r, y + r, 180)):
        for i in range(pas + 1):
            a = math.radians(a0 + 90 * i / pas)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def bande_ir():
    """La vitre infrarouge : tout le haut de la télécommande en plastique rouge sombre (maquette v12), LIGHT dedans, la
    diode au milieu."""
    retirer('TC_IR')
    ob = percer(troncon('TC_IR_Fenetre', 0.0, Y_VITRE, 1.0, JOINT))
    lissage_par_angle(ob)
    m = materiau('TC_IR_Plastique', srgb('#1e0202'), 0.75, 0.08)   # rouge presque noir (maquette (35,8,7), rendu (41,22,23))
    ob.data.materials.append(m)
    d = G['diode']
    bpy.ops.mesh.primitive_uv_sphere_add(radius=d['l'] / 2 * MM, location=(bx(d['x'] + d['l'] / 2), by(d['y'] + d['h'] / 2), -0.15 * MM))
    diode = bpy.context.active_object
    diode.name = 'TC_IR_Diode'
    diode.scale.z = 0.5
    for c in diode.users_collection:
        c.objects.unlink(diode)
    lier(diode)
    bpy.ops.object.shade_smooth()
    diode.data.materials.append(materiau('TC_IR_Diode', srgb('#9a1616'), 0.2, 0.5))   # le point rouge de la maquette
    return True


def afficheur():
    """L'afficheur : cadre noir brillant en relief, écran gris-vert en retrait (le texte est posé par la page)."""
    retirer('TC_Afficheur')
    a = G['afficheur']
    cx, cy = bx(a['x'] + a['l'] / 2), by(a['y'] + a['h'] / 2)
    cadre = bloc_arrondi('TC_Afficheur_Cadre', cx, cy, a['l'] * MM, a['h'] * MM, 1.0 * MM, -0.5 * MM, 0.3 * MM, segments=6)
    lier(cadre)
    bord = 0.75
    trou = bloc_arrondi('TC_Afficheur_Trou', cx, cy, (a['l'] - 2 * bord) * MM, (a['h'] - 2 * bord) * MM, 0.5 * MM, 0.0, 1.0 * MM)
    lier(trou)
    trou.hide_render = True
    trou.hide_viewport = True
    boo = cadre.modifiers.new('Fenêtre', 'BOOLEAN')
    boo.operation = 'DIFFERENCE'
    boo.solver = 'EXACT'
    boo.object = trou
    bev = cadre.modifiers.new('Arête', 'BEVEL')
    bev.width = 0.25 * MM
    bev.segments = 3
    bev.limit_method = 'ANGLE'
    for p in cadre.data.polygons:
        p.use_smooth = True
    cadre.data.materials.append(materiau('TC_Afficheur_Cadre', srgb('#0c0c0d'), 0.5, 0.3))   # mat : pas de liseré clair
    ecran = bloc_arrondi('TC_Afficheur_Ecran', cx, cy, (a['l'] - 2 * bord + 0.1) * MM, (a['h'] - 2 * bord + 0.1) * MM,
                         0.5 * MM, -0.3 * MM, 0.08 * MM)
    lier(ecran)
    m = materiau('TC_Afficheur_Ecran', srgb('#788167'), 0.6, 0.3)
    m.node_tree.nodes['Principled BSDF'].inputs['Coat Weight'].default_value = 0.35      # la vitre de l'afficheur
    m.node_tree.nodes['Principled BSDF'].inputs['Coat Roughness'].default_value = 0.04
    ecran.data.materials.append(m)
    return True


def impressions():
    """Ce qui est imprimé sur la face : contours rouges des zones et leur titre, légendes sous les touches."""
    retirer('TC_Impression')
    for i, z in enumerate(G['zones']):
        pts = contour_arrondi(z['x'], z['y'], z['l'], z['h'], 1.0)
        # Une coupure dans le haut du contour, sous le titre (comme sur la Philco).
        debut, fin = z['x'] + 1.2, z['x'] + 1.2 + 1.18 * len(z['titre']) + 1.4
        haut = [p for p in pts if abs(p[1] - z['y']) < 1e-6]
        reste = [p for p in pts if abs(p[1] - z['y']) >= 1e-6]
        trace = [(fin, z['y'])] + [p for p in haut if p[0] > fin] + reste + [(debut, z['y'])]
        ruban('TC_Impression_Zone_%d' % i, trace, 0.22, ROUGE_ZONES)
        texte('TC_Impression_Titre_%d' % i, z['titre'], debut + 0.6, z['y'], 2.05, '#d9d9d9', espacement=1.3, aligne='LEFT')
    for i, p in enumerate(G['impressions']):
        texte('TC_Impression_Legende_%d' % i, p['texte'], p['x'] + p['l'] / 2, p['y'] + p['h'] / 2, 2.05, ENCRE_CLAIRE,
              espacement=1.15)
    v = G['bascule_volume']
    texte('TC_Impression_VOL', 'VOL', v['x'] + v['l'] / 2, v['y'] + v['h'] / 2, 2.3, ENCRE_CLAIRE)
    return True


def symbole(nom, forme, cx, cy, taille, couleur, parent, nom_mat=None):
    """Pictogramme du magnétoscope, en surfaces planes (la police n'a pas ces signes). cx, cy, taille en mm (repère touche)."""
    me = bpy.data.meshes.new(nom)
    bm = bmesh.new()
    s = taille
    z = 0.03 * MM

    def tri(x0, y0, sens):
        a = bm.verts.new(((x0 - sens * s * 0.45) * MM, (y0 + s * 0.5) * MM, z))
        b = bm.verts.new(((x0 - sens * s * 0.45) * MM, (y0 - s * 0.5) * MM, z))
        c = bm.verts.new(((x0 + sens * s * 0.45) * MM, y0 * MM, z))
        bm.faces.new((a, b, c) if sens > 0 else (a, c, b))

    def barre(x0, y0, l, h):
        vs = [bm.verts.new(((x0 + dx) * MM, (y0 + dy) * MM, z)) for dx, dy in ((-l / 2, -h / 2), (l / 2, -h / 2), (l / 2, h / 2), (-l / 2, h / 2))]
        bm.faces.new(vs)

    if forme == 'play':
        tri(cx - s * 0.55, cy, 1)
        barre(cx + s * 0.45, cy, s * 0.22, s)
        barre(cx + s * 0.8, cy, s * 0.22, s)
    elif forme == 'ff':
        tri(cx - s * 0.47, cy, 1)
        tri(cx + s * 0.47, cy, 1)
    elif forme == 'back':
        tri(cx - s * 0.47, cy, -1)
        tri(cx + s * 0.47, cy, -1)
    elif forme == 'rew':
        # ⏮ : une barre puis deux triangles accolés (relecture de Rusmir le 15/12 : ils se chevauchaient)
        tri(cx - s * 0.2, cy, -1)
        tri(cx + s * 0.74, cy, -1)
        barre(cx - s * 0.77, cy, s * 0.14, s)
    elif forme == 'stop':
        barre(cx, cy, s * 0.8, s * 0.8)
    elif forme == 'haut':
        a = bm.verts.new(((cx - s * 0.5) * MM, (cy - s * 0.35) * MM, z))
        b = bm.verts.new(((cx + s * 0.5) * MM, (cy - s * 0.35) * MM, z))
        c = bm.verts.new((cx * MM, (cy + s * 0.45) * MM, z))
        bm.faces.new((a, b, c))
    elif forme == 'bas':
        a = bm.verts.new(((cx - s * 0.5) * MM, (cy + s * 0.35) * MM, z))
        b = bm.verts.new(((cx + s * 0.5) * MM, (cy + s * 0.35) * MM, z))
        c = bm.verts.new((cx * MM, (cy - s * 0.45) * MM, z))
        bm.faces.new((a, c, b))
    bm.to_mesh(me)
    bm.free()
    ob = lier(bpy.data.objects.new(nom, me))
    ob.parent = parent
    ob.data.materials.append(materiau(nom_mat or ('TC_Encre_' + couleur.lstrip('#')), srgb(couleur), 0.62, 0.2))
    return ob


ICONES = {'rew': ('rew', 'REW'), 'back': ('back', 'BACK'), 'ff': ('ff', 'FF'), 'stop': ('stop', 'STOP'),
          'play': ('play', 'PLAY / PAUSE'), 'vol-plus': ('haut', None), 'vol-moins': ('bas', None)}


def inscriptions(variante='TÉLÉPHONE'):
    """Inscriptions des touches, attachées à leur touche (elles s'enfoncent avec elle). `variante` : le texte de la
    touche TÉLÉPHONE (TÉLÉPHONE, ORDINATEUR ou TABLETTE, § 4 de la spec)."""
    retirer('TC_Inscription_')
    for nom, t in G['touches'].items():
        cle = bpy.data.objects.get('TC_Touche_' + nom)
        encre = ENCRE_SOMBRE if t['couleur'] == 'grise' else '#f1f1f1'
        if nom in ICONES:
            forme, mot = ICONES[nom]
            taille = 4.4 if nom == 'play' else (3.0 if mot else 2.8)
            dy = (1.9 if nom == 'play' else 1.6) if mot else 0
            symbole('TC_Inscription_Icone_' + nom, forme, 0, dy, taille, '#b3221b' if nom == 'stop' else encre, cle,
                    nom_mat='TC_Encre_stop' if nom == 'stop' else 'TC_Encre_touche_' + t['couleur'])
            if mot:
                texte('TC_Inscription_' + nom, mot, 0, -2.3 if nom != 'play' else -2.9, 3.4 if nom == 'play' else 2.9,
                      encre, z=0.03, parent=cle, nom_mat='TC_Encre_touche_' + t['couleur'])
        else:
            mot = variante if nom == 'telephone' else t['inscription']
            taille = 1.9 if nom in ('light',) else (3.0 if len(mot) > 6 else 3.5)
            texte('TC_Inscription_' + nom, mot, 0, 0, taille, encre, z=0.03, parent=cle, nom_mat='TC_Encre_touche_' + t['couleur'])
    return True


def voyants():
    """Les petits voyants verts sur les touches de réglage et de diffusion, éteints (la page les allume)."""
    retirer('TC_Voyant_')
    for nom, v in G['voyants'].items():
        cle = bpy.data.objects.get('TC_Touche_' + nom)
        t = G['touches'][nom]
        cx = v['x'] + v['l'] / 2 - (t['x'] + t['l'] / 2)
        cy = -((v['y'] + v['h'] / 2) - (t['y'] + t['h'] / 2))
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.55 * MM, location=(0, 0, 0))
        ob = bpy.context.active_object
        ob.name = 'TC_Voyant_' + nom
        for c in ob.users_collection:
            c.objects.unlink(ob)
        lier(ob)
        ob.parent = cle
        ob.location = (cx * MM, cy * MM, 0.0)
        ob.scale.z = 0.35
        bpy.ops.object.shade_smooth()
        ob.data.materials.append(materiau('TC_Voyant_eteint', srgb('#15201a'), 0.2, 0.6))
    return True


def aluminium():
    """L'embout d'aluminium brossé du bas (toute la largeur, flancs compris, comme la maquette v12 et la Philco), avec
    « ZONE CLUB » imprimé."""
    retirer('TC_Alu')
    ob = troncon('TC_Alu_Plaque', Y_ALU, H, JOINT, 1.0)
    lissage_par_angle(ob)
    # Carte UV à plat : elle donne au brossage sa direction.
    me = ob.data
    uv = me.uv_layers.new(name='UV')
    for boucle in me.loops:
        co = me.vertices[boucle.vertex_index].co
        uv.data[boucle.index].uv = (co.y / (L * MM) + 0.5, co.x / (L * MM) + 0.5)   # U = hauteur : stries verticales
    mat = bpy.data.materials.get('TC_Alu_Brosse')
    if mat is not None:
        bpy.data.materials.remove(mat)
    m = materiau('TC_Alu_Brosse', srgb('#b4b8be'), 0.3, 0.5, metal=0.7)   # 0,7 : garde sa teinte argent sous la lumière rasante
    nt = m.node_tree
    p = nt.nodes['Principled BSDF']
    # Brossage vertical (maquette v12) : reflets étirés le long des stries (anisotropie le long de U), stries fines contrastées.
    tan = nt.nodes.new('ShaderNodeTangent')
    tan.direction_type = 'UV_MAP'
    tan.uv_map = 'UV'
    nt.links.new(tan.outputs['Tangent'], p.inputs['Tangent'])
    p.inputs['Anisotropic'].default_value = 0.5
    coords = nt.nodes.new('ShaderNodeTexCoord')
    etire = nt.nodes.new('ShaderNodeMapping')
    etire.inputs['Scale'].default_value = (1.0, 0.004, 1.0)         # stries très longues dans la hauteur
    nt.links.new(coords.outputs['Object'], etire.inputs['Vector'])
    stries = nt.nodes.new('ShaderNodeTexNoise')
    stries.inputs['Scale'].default_value = 9000.0
    stries.inputs['Detail'].default_value = 10.0
    nt.links.new(etire.outputs['Vector'], stries.inputs['Vector'])
    teinte = nt.nodes.new('ShaderNodeValToRGB')                       # stries : plus claire / plus sombre
    teinte.color_ramp.elements[0].color = (*srgb('#7d8187'), 1)
    teinte.color_ramp.elements[1].color = (*srgb('#e2e5e8'), 1)
    teinte.color_ramp.elements[0].position = 0.42                    # contraste : les stries se voient
    teinte.color_ramp.elements[1].position = 0.58
    nt.links.new(stries.outputs['Fac'], teinte.inputs['Fac'])
    # Dégradé de la maquette : plus clair en haut de la plaque (#d2d5d9), plus sombre en bas (#a2a6ab).
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(coords.outputs['Generated'], sep.inputs['Vector'])
    degrade = nt.nodes.new('ShaderNodeValToRGB')
    degrade.color_ramp.elements[0].color = (*srgb('#a2a6ab'), 1)
    degrade.color_ramp.elements[1].color = (*srgb('#d2d5d9'), 1)
    nt.links.new(sep.outputs['Y'], degrade.inputs['Fac'])
    melange = nt.nodes.new('ShaderNodeMix')
    melange.data_type = 'RGBA'
    melange.blend_type = 'MULTIPLY'
    melange.inputs['Factor'].default_value = 0.8
    # Le nœud Mix a une prise A/B/Result par type de donnée : on vise celles des couleurs par leur identifiant.
    prise = lambda prises, ident: next(x for x in prises if x.identifier == ident)
    nt.links.new(degrade.outputs['Color'], prise(melange.inputs, 'A_Color'))
    nt.links.new(teinte.outputs['Color'], prise(melange.inputs, 'B_Color'))
    # La nuit : la couleur (reliée à des nœuds) ne se change pas par sa valeur ; nuit() pousse ce mélange vers le sombre.
    pour_nuit = nt.nodes.new('ShaderNodeMix')
    pour_nuit.name = 'TC_Nuit'
    pour_nuit.data_type = 'RGBA'
    pour_nuit.inputs['Factor'].default_value = 0.0
    nt.links.new(prise(melange.outputs, 'Result_Color'), prise(pour_nuit.inputs, 'A_Color'))
    nt.links.new(prise(pour_nuit.outputs, 'Result_Color'), p.inputs['Base Color'])
    rampe = nt.nodes.new('ShaderNodeMapRange')
    rampe.inputs['To Min'].default_value = 0.42   # satiné : l'aluminium prend la lumière de la pièce, comme la maquette
    rampe.inputs['To Max'].default_value = 0.58
    nt.links.new(stries.outputs['Fac'], rampe.inputs['Value'])
    nt.links.new(rampe.outputs['Result'], p.inputs['Roughness'])
    ob.data.materials.append(m)
    texte('TC_Alu_Marque', 'ZONE CLUB', L / 2, (Y_ALU + H) / 2, 4.4, '#16171a', z=0.02, espacement=1.35,
          fonte=POLICE_MARQUE)
    return True


INCLINAISON_CAMERA = 15.0  # degrés : la caméra regarde un peu depuis le bas ; une touche enfoncée descend à l'image (~7 px)
MARGE_MM = 2.0             # marge au-dessus du haut de la face (la page rogne, § 9.1)
MARGE_BAS_MM = 0.6         # sous le bas de la face : vue d'en dessous, le bout du boîtier ferait une bande sombre
MARGE_COTE_MM = 1.0        # à gauche et à droite
LARGEUR_PX = 1080


def camera():
    """Caméra orthographique de face, cadrée sur la largeur du boîtier, image 1 080 px de large (Pixel 9a)."""
    retirer('TC_Camera')
    cam = bpy.data.cameras.new('TC_Camera')
    cam.type = 'ORTHO'
    a = math.radians(INCLINAISON_CAMERA)
    # Hauteur vue : la face projetée (H·cos a) + les marges ; l'image suit la même proportion, sans déformation.
    haut, large = H * math.cos(a) + MARGE_MM + MARGE_BAS_MM, L + 2 * MARGE_COTE_MM
    cam.ortho_scale = max(haut, large) * MM
    cam.shift_y = (MARGE_MM - MARGE_BAS_MM) / 2 / max(haut, large)    # cadre décalé vers le haut : peu de marge en bas
    ob = lier(bpy.data.objects.new('TC_Camera', cam))
    d = 0.5
    ob.location = (0, -d * math.sin(a), d * math.cos(a))
    ob.rotation_euler = (a, 0, 0)
    cam.clip_start = 0.1
    cam.clip_end = 1.0
    sc = bpy.context.scene
    sc.camera = ob
    sc.render.resolution_x = LARGEUR_PX
    sc.render.resolution_y = round(LARGEUR_PX * haut / large)
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = True
    return True


# Lumières, une par Light Group de Cycles (§ 8 bis de la spec) : la télé est devant le visiteur, au-delà du haut du
# téléphone. Téléphone presque à plat : elle éclaire en rasant depuis le haut (un peu à gauche, un peu à droite) ;
# téléphone redressé : elle éclaire de face. L'ambiance est la lumière douce de la pièce.
TELE = (1.2, 0.7)   # taille de l'écran de télé (m)
LUMIERES = {
    'haut_gauche': {'pos': (-0.7, 2.4, 0.95), 'force': 90.0},   # ~21° au-dessus du plan : ombres deux fois plus courtes
    'haut_droite': {'pos': (0.7, 2.4, 0.95), 'force': 90.0},
    'face': {'pos': (0.0, 0.35, 2.5), 'force': 48.0},   # redressé aussi lisible qu'à plat (touche claire 178 contre 184)
}


def lumieres():
    retirer('TC_Lumiere_')
    vl = bpy.context.view_layer
    for nom in ('ambiance', *LUMIERES):
        if vl.lightgroups.get(nom) is None:
            vl.lightgroups.add(name=nom)
    for nom, l in LUMIERES.items():
        li = bpy.data.lights.new('TC_Lumiere_' + nom, 'AREA')
        li.shape = 'RECTANGLE'
        li.size, li.size_y = TELE
        li.energy = l['force']
        li.color = (0.92, 0.95, 1.0)          # lumière froide d'un écran
        ob = lier(bpy.data.objects.new('TC_Lumiere_' + nom, li))
        ob.location = l['pos']
        direction = -mathutils_vector(l['pos'])
        ob.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        ob.lightgroup = nom
    w = bpy.context.scene.world or bpy.data.worlds.new('World')
    bpy.context.scene.world = w
    w.use_nodes = True
    fond = w.node_tree.nodes.get('Background')
    fond.inputs['Color'].default_value = (0.32, 0.30, 0.28, 1)   # pièce un peu chaude
    fond.inputs['Strength'].default_value = FORCE_AMBIANCE
    w.lightgroup = 'ambiance'
    return True


def mathutils_vector(t):
    import mathutils
    return mathutils.Vector(t)


@contextlib.contextmanager
def lumieres_seules(groupes):
    """Le temps d'un rendu, ne garder que ces Light Groups : les autres lumières éteintes, l'ambiance (le monde) à 0 si
    elle n'en fait pas partie. `None` : tout reste comme avant. Tout est rétabli à la sortie.
    Ce qui luit de soi-même (encres de nuit, afficheur, liseré) appartient à l'ambiance : sans elle, ces émissions sont
    éteintes le temps du rendu — sinon chaque couche de la télé les compterait une fois de plus (la page additionne les
    couches). Le jour, rien ne luit : les couches du jour n'en changent pas."""
    sc = bpy.context.scene
    fond = sc.world.node_tree.nodes['Background'].inputs['Strength']
    force = fond.default_value
    eteints, emissions = [], []
    if groupes is not None:
        for ob in bpy.data.objects:
            if ob.type == 'LIGHT' and ob.lightgroup not in groupes and not ob.hide_render:
                ob.hide_render = True
                eteints.append(ob)
        if 'ambiance' not in groupes:
            fond.default_value = 0.0
            for ob in bpy.data.objects:
                if ob.name.startswith('TC_Fuite_') and not ob.hide_render:
                    ob.hide_render = True
                    eteints.append(ob)
            for m in bpy.data.materials:
                p = m.node_tree.nodes.get('Principled BSDF') if m.node_tree else None
                if p is not None and p.inputs['Emission Strength'].default_value > 0:
                    emissions.append((p, p.inputs['Emission Strength'].default_value))
                    p.inputs['Emission Strength'].default_value = 0.0
    try:
        yield
    finally:
        for ob in eteints:
            ob.hide_render = False
        for p, f in emissions:
            p.inputs['Emission Strength'].default_value = f
        fond.default_value = force


def essai(sortie, echantillons=64, groupes=None):
    """Rendu court (images clés) : Cycles, débruité. `groupes` : ne garder que ces Light Groups (les autres éteints)."""
    sc = bpy.context.scene
    sc.cycles.samples = echantillons
    sc.cycles.use_denoising = True
    sc.render.filepath = sortie
    sc.render.image_settings.file_format = 'PNG'
    with lumieres_seules(groupes):
        bpy.ops.render.render(write_still=True)
    return sortie


def poser(etat):
    """Toutes les touches relevées ('releve') ou enfoncées ('enfonce') : course + enfoncement de fin de course (§ 6.1)."""
    t0 = G['touche']
    descente = 0.0 if etat == 'releve' else t0['course'] + t0['enfoncement_fin_de_course']
    for ob in bpy.data.objects:
        if ob.name.startswith('TC_Touche_'):
            ob.location.z = (t0['hauteur_hors_boitier'] - descente) * MM
    return True


# La nuit (maquette v12, § 8 bis) : boîtier presque noir, toutes les touches sombres (celles du magnétoscope un peu
# moins), seules leurs inscriptions luisent d'un vert doux ; ■ de STOP et RETOUR d'un rouge atténué ; afficheur
# rétroéclairé vert atténué ; le reste imprimé à peine visible. La télé allumée éclaire encore de face, faiblement :
# ses trois lumières restent, à NUIT_TELE de leur force du jour (dosage A choisi par Rusmir le 15/12 au soir sur
# images clés), et l'inclinaison les fait bouger comme le jour.
VERT_NUIT = '#86cfa2'
ROUGE_NUIT = '#d9796d'
NUIT = {
    'TC_Plastique_boitier': {'base': '#0b0b0c'},
    'TC_Caoutchouc_noire': {'base': '#121314'},
    'TC_Caoutchouc_grise': {'base': '#1b1c1e'},
    'TC_Caoutchouc_rouge': {'base': '#2c0a08'},
    'TC_Encre_touche_noire': {'base': '#0e1a13', 'emission': VERT_NUIT, 'force': 1.1},
    'TC_Encre_touche_grise': {'base': '#0e1a13', 'emission': VERT_NUIT, 'force': 1.1},
    'TC_Encre_touche_rouge': {'base': '#1a0c0a', 'emission': ROUGE_NUIT, 'force': 2.2},
    'TC_Encre_stop': {'base': '#1a0c0a', 'emission': '#c8645a', 'force': 2.2},
    'TC_Encre_e4e4e4': {'base': '#3e3e3e'},
    'TC_Encre_d9d9d9': {'base': '#4a4a4a'},
    'TC_Encre_b9272e': {'base': '#7a1c20'},
    'TC_Encre_16171a': {'base': '#55585d'},   # « ZONE CLUB » un peu plus clair que l'aluminium éteint, comme la maquette
    'TC_Alu_Brosse': {'base': '#26282b'},   # rendu ~(22,24,25) comme la maquette de nuit
    'TC_IR_Plastique': {'base': '#0d0303'},
    'TC_Afficheur_Ecran': {'base': '#135f44', 'emission': '#1d7f5c', 'force': 0.3},
}


def nuit(active=True):
    """Bascule les matériaux et les lumières entre le jour et la nuit. Le jour est gardé sur chaque matériau."""
    for nom, n in NUIT.items():
        m = bpy.data.materials.get(nom)
        if m is None:
            continue
        p = m.node_tree.nodes['Principled BSDF']
        pour_nuit = m.node_tree.nodes.get('TC_Nuit')
        if pour_nuit is not None:                    # couleur reliée à des nœuds (l'aluminium) : on la mélange au sombre
            next(x for x in pour_nuit.inputs if x.identifier == 'B_Color').default_value = (*srgb(n['base']), 1)
            pour_nuit.inputs['Factor'].default_value = 1.0 if active else 0.0
            continue
        if 'jour' not in m:
            m['jour'] = {'base': list(p.inputs['Base Color'].default_value),
                         'emission': list(p.inputs['Emission Color'].default_value),
                         'force': p.inputs['Emission Strength'].default_value}
        if active:
            p.inputs['Base Color'].default_value = (*srgb(n['base']), 1)
            if 'emission' in n:
                p.inputs['Emission Color'].default_value = (*srgb(n['emission']), 1)
                p.inputs['Emission Strength'].default_value = n['force']
        else:
            j = m['jour']
            p.inputs['Base Color'].default_value = tuple(j['base'])
            p.inputs['Emission Color'].default_value = tuple(j['emission'])
            p.inputs['Emission Strength'].default_value = j['force']
    for ob in bpy.data.objects:
        if ob.name.startswith('TC_Lumiere_'):
            ob.hide_render = False
            ob.data.energy = LUMIERES[ob.lightgroup]['force'] * (NUIT_TELE if active else 1.0)
        elif ob.name.startswith('TC_Fuite_'):
            ob.hide_render = not active
    w = bpy.context.scene.world
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = AMBIANCE_NUIT if active else FORCE_AMBIANCE
    return True


FORCE_AMBIANCE = 0.15
FORCE_FUITE = 0.042       # liseré infime, choisi par Rusmir le 15/12 au même cadrage que 0,051 et 0,06 (0,12 et 0,3 trop vus)
AMBIANCE_NUIT = 0.8      # calée sur la maquette de nuit v12 : boîtier ~12, touches grises ~24, afficheur (20,89,63)
NUIT_TELE = 0.10         # la nuit, la télé éclaire à 10 % de sa force du jour (dosage A, Rusmir, 15/12 au soir ;
                         # B 0,20, C 0,35 et D 0,6 avec moins de pièce étaient plus marqués)


PIECES = {'reglages': reglages, 'boitier': boitier, 'touches': touches, 'bande_ir': bande_ir, 'afficheur': afficheur,
          'impressions': impressions, 'inscriptions': inscriptions, 'voyants': voyants, 'aluminium': aluminium,
          'camera': camera, 'lumieres': lumieres, 'fuites': fuites}


def construire(parties):
    return {p: (PIECES[p]() is not None) for p in parties}
