"""Les six teintes de peau de la main (spec docs/superpowers/specs/2026-12-20-mains-design.md, § 7).

    python3 main/teintes.py            (depuis tools/devanture-borne/)

Entrées : main/textures/hand_Co.jpeg (la couleur d'origine de la « Rigged hand » d'Elena FF, CC BY-SA 4.0),
main/teintes.json (les cibles de couleur), travail/teintes/maillage.npz (le maillage de main_peau, exporté par
main/teintes_maillage.py dans Blender).
Sorties : main/textures/masques-peau.png et main/textures/teintes/hand_Co_tN.jpeg (N de 1 à 6).

Pas d'assombrissement d'une même texture (spec § 2, « À éviter ») : chaque zone de la peau reçoit sa propre cible
L*a*b*, le dos, la paume (bien plus claire que le dos sur une peau foncée) et l'ongle, qui garde sa couleur. Le
passage du dos à la paume est calculé sur le MAILLAGE, pas sur la texture : la valeur « paume » de chaque sommet
(1 dans l'îlot de la paume, 0 ailleurs, entre les deux sur une couture) est adoucie de voisin en voisin, puis
peinte dans la texture. Les deux bords d'une couture reçoivent donc la même couleur, et la limite tombe sur les côtés
des doigts, comme sur une vraie main.

Le détail de l'original est gardé : sa variation fine (plis, pores, ombre cuite) relativement à la clarté, comme une
ombre ; sa variation moyenne (taches, articulations plus sombres) réduite sur les peaux claires, qui ont moins de
mélanine à répartir (facteur « variation » de teintes.json).

La teinte du film actuel (« film_actuel ») est la texture d'origine, recopiée octet pour octet : le film de retour
publié aujourd'hui est celui de cette teinte.

masques-peau.png : R = paume (0 à 255), G = ongle (la plaque de l'ongle, qui garde sa couleur), B = peau (ce que la
texture couvre). Mêmes entrées, mêmes sorties : le script est déterministe.
"""
import json
import shutil
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ICI = Path(__file__).resolve().parent
TEX = ICI / 'textures'
CONFIG = json.loads((ICI / 'teintes.json').read_text())
MAILLAGE = ICI.parent / 'travail' / 'teintes' / 'maillage.npz'

_M = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
_BLANC = np.array([0.95047, 1.0, 1.08883])


def srgb_vers_lab(rgb):
    c = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    xyz = c @ _M.T / _BLANC
    f = np.where(xyz > (6 / 29) ** 3, np.cbrt(xyz), xyz / (3 * (6 / 29) ** 2) + 4 / 29)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def lab_vers_srgb(lab):
    fy = (lab[..., 0] + 16) / 116
    f = np.stack([fy + lab[..., 1] / 500, fy, fy - lab[..., 2] / 200], -1)
    xyz = np.where(f > 6 / 29, f ** 3, 3 * (6 / 29) ** 2 * (f - 4 / 29)) * _BLANC
    c = np.clip(xyz @ np.linalg.inv(_M).T, 0, 1)
    return np.where(c <= 0.0031308, 12.92 * c, 1.055 * c ** (1 / 2.4) - 0.055)


def ita(lab):
    """L'angle typologique individuel, en degrés : arctan((L* − 50) / b*) (Kinyanjui et al. 2019, § 4.1.2)."""
    return float(np.degrees(np.arctan2(lab[0] - 50, lab[2])))


def flou_masque(v, masque, sigma):
    """Flou gaussien qui ne mélange que les pixels du masque (le fond noir n'entre pas dans les moyennes)."""
    m = masque.astype(np.float64)
    num = ndi.gaussian_filter(v * m[..., None] if v.ndim == 3 else v * m, (sigma, sigma, 0) if v.ndim == 3 else sigma)
    den = ndi.gaussian_filter(m, sigma)
    den = den[..., None] if v.ndim == 3 else den
    return num / np.maximum(den, 1e-6)


def masques(img):
    """Les trois zones, d'après les îlots de la texture et le maillage (voir l'en-tête)."""
    h, w = img.shape[:2]
    peau = img.max(-1) >= 15
    lbl, n = ndi.label(peau)
    tailles = ndi.sum(np.ones_like(lbl), lbl, range(1, n + 1))
    grands = np.argsort(tailles)[::-1][:7] + 1                      # dos, paume, cinq ongles
    deux = grands[:2]
    centres = [np.nonzero(lbl == k) for k in deux]
    # Le dos est l'îlot du haut à droite, la paume celui du bas à gauche (disposition de la texture d'origine).
    dos, paume = (deux[0], deux[1]) if centres[0][1].mean() - centres[0][0].mean() > centres[1][1].mean() - centres[1][0].mean() else (deux[1], deux[0])
    ongles = [k for k in grands[2:]]

    z = np.load(MAILLAGE)
    tri, cs, cuv, ar = z['tri_coins'], z['coin_sommet'], z['coin_uv'], z['aretes']
    c = cuv[tri].mean(1)
    px = np.clip(c[:, 0] * w, 0, w - 1).astype(int)
    py = np.clip((1 - c[:, 1]) * h, 0, h - 1).astype(int)
    est_paume = (lbl[py, px] == paume).astype(np.float64)
    # Valeur « paume » de chaque sommet : moyenne sur les triangles qui le touchent (une couture donne entre 0 et 1).
    nv = int(cs.max()) + 1
    somme, compte = np.zeros(nv), np.zeros(nv)
    for j in range(3):
        np.add.at(somme, cs[tri[:, j]], est_paume)
        np.add.at(compte, cs[tri[:, j]], 1)
    v = somme / np.maximum(compte, 1)
    # Adoucie de voisin en voisin sur le maillage (Jacobi) : la transition dépend des arêtes, pas des coutures.
    voisins = np.concatenate([ar, ar[:, ::-1]])
    degre = np.bincount(voisins[:, 0], minlength=nv)
    for _ in range(CONFIG['zones']['lissage_iterations']):
        moy = np.bincount(voisins[:, 0], weights=v[voisins[:, 1]], minlength=nv) / np.maximum(degre, 1)
        v = 0.5 * v + 0.5 * moy
    # Peinte dans la texture : interpolation barycentrique dans chaque triangle.
    carte = np.full((h, w), np.nan)
    uvp = np.stack([cuv[:, 0] * w - 0.5, (1 - cuv[:, 1]) * h - 0.5], -1)
    for t in tri:
        p = uvp[t]
        vals = v[cs[t]]
        x0, y0 = np.floor(p.min(0)).astype(int)
        x1, y1 = np.ceil(p.max(0)).astype(int)
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, w - 1), min(y1, h - 1)
        if x1 < x0 or y1 < y0:
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        d = (p[1, 1] - p[2, 1]) * (p[0, 0] - p[2, 0]) + (p[2, 0] - p[1, 0]) * (p[0, 1] - p[2, 1])
        if abs(d) < 1e-12:
            continue
        l0 = ((p[1, 1] - p[2, 1]) * (gx - p[2, 0]) + (p[2, 0] - p[1, 0]) * (gy - p[2, 1])) / d
        l1 = ((p[2, 1] - p[0, 1]) * (gx - p[2, 0]) + (p[0, 0] - p[2, 0]) * (gy - p[2, 1])) / d
        l2 = 1 - l0 - l1
        dedans = (l0 >= -1e-6) & (l1 >= -1e-6) & (l2 >= -1e-6)
        carte[gy[dedans], gx[dedans]] = (l0 * vals[0] + l1 * vals[1] + l2 * vals[2])[dedans]
    # Les pixels de peau que la rastérisation a manqués (bords des îlots) prennent la valeur la plus proche.
    vide = np.isnan(carte)
    _, (iy, ix) = ndi.distance_transform_edt(vide, return_indices=True)
    carte = carte[iy, ix]
    # La plaque de l'ongle : l'intérieur des îlots d'ongle, loin de leur bord (le bord est la peau autour de l'ongle).
    de, a = CONFIG['zones']['ongle_px']
    ongle = np.zeros((h, w))
    for k in ongles:
        m = lbl == k
        dist = ndi.distance_transform_edt(m)
        t = np.clip((dist - de) / (a - de), 0, 1)
        ongle = np.maximum(ongle, np.where(m, t * t * (3 - 2 * t), 0))
    return np.clip(carte, 0, 1), ongle, peau


def teinte(lab, paume, ongle, peau, cible, orig):
    """La texture d'une teinte : cibles du dos et de la paume, détail de l'original (voir l'en-tête)."""
    p = paume[..., None]
    lm = (1 - p) * orig['dos'] + p * orig['paume']                 # moyenne d'origine, sur le dos et la paume
    lt = (1 - p) * np.array(cible['dos']) + p * np.array(cible['paume'])
    ecart = lab - lm
    moyen = flou_masque(ecart, peau, CONFIG['zones']['flou_fin_px'])
    fin = ecart - moyen
    rel = lt[..., 0:1] / lm[..., 0:1]                               # le détail garde sa part de la clarté (une ombre)
    k = cible['variation']
    out = lt + np.concatenate([fin[..., 0:1] * rel + moyen[..., 0:1] * rel * k, fin[..., 1:] + moyen[..., 1:] * k], -1)
    o = ongle[..., None]
    out = (1 - o) * out + o * lab                                   # l'ongle garde sa couleur
    return np.where(peau[..., None], out, lab)


def main():
    source = TEX / 'hand_Co.jpeg'
    img = np.asarray(Image.open(source).convert('RGB'))
    lab = srgb_vers_lab(img.astype(np.float64) / 255)
    paume, ongle, peau = masques(img)
    Image.fromarray(np.stack([paume * 255, ongle * 255, peau * 255.0], -1).round().astype(np.uint8)).save(TEX / 'masques-peau.png')
    dos_seul = peau & (paume < 0.05) & (ongle < 0.05)
    paume_seule = peau & (paume > 0.95)
    orig = {'dos': lab[dos_seul].mean(0), 'paume': lab[paume_seule].mean(0)}
    print('original : dos', orig['dos'].round(1), f'ITA {ita(orig["dos"]):.1f}°', '| paume', orig['paume'].round(1), f'ITA {ita(orig["paume"]):.1f}°')
    sortie = TEX / 'teintes'
    sortie.mkdir(exist_ok=True)
    actuel = CONFIG['film_actuel']
    for n in range(1, 7):
        fichier = sortie / f'hand_Co_t{n}.jpeg'
        if n == actuel:
            shutil.copyfile(source, fichier)
            print(f't{n} : la texture d\'origine (film actuel)')
            continue
        cible = CONFIG['teintes'][str(n)]
        out = teinte(lab, paume, ongle, peau, cible, orig)
        rgb = (lab_vers_srgb(out) * 255).round().clip(0, 255).astype(np.uint8)
        Image.fromarray(rgb).save(fichier, quality=98, subsampling=0)
        mesure = srgb_vers_lab(rgb.astype(np.float64) / 255)
        d, pa = mesure[dos_seul].mean(0), mesure[paume_seule].mean(0)
        print(f't{n} : dos {d.round(1)} ITA {ita(d):.1f}° (cible {cible["ita_dos"]}°) | paume {pa.round(1)}')


if __name__ == '__main__':
    main()
