"""Les données du film de retour : le SEUL écrivain de src/data/kiosk-retour.json. python3 retour_donnees.py

Le film de retour est rangé par teinte de la main (spec mains-teinte, § 6.4). Ce script parcourt public/ : pour chaque
teinte N de 1 à 6 et chaque variante (téléphone, PC), une entrée est écrite si kiosk-retour[-pc]-tN.mp4 ET
kiosk-retour[-pc]-tN.av1.mp4 existent ; un seul des deux est une erreur. La taille vient du fichier, la chaîne `codecs`
est lue dans le fichier (encodage.codecs_av1), les dimensions et la durée sont celles que la fabrique livre (retour_sorties.py,
retour_pc_sorties.py). N'importe pas variante.py, qui crée des dossiers de travail.
"""
import json
import sys
from pathlib import Path

from encodage import codecs_av1

RACINE = Path(__file__).resolve().parents[2]
PUBLIC = RACINE / 'public'
SORTIE = RACINE / 'src' / 'data' / 'kiosk-retour.json'
DUREE_MS = 5958                                    # 143 images à 24 par seconde, les deux variantes
# (préfixe des fichiers, largeur, hauteur) de chaque variante.
TELEPHONE = ('kiosk-retour', 720, 1290)
PC = ('kiosk-retour-pc', 1920, 1020)


def films(prefixe, largeur, hauteur):
    """{ 'N': entrée } pour chaque teinte dont le film H.264 et le film AV1 sont dans public/."""
    trouves = {}
    for n in range(1, 7):
        h264, av1 = PUBLIC / f'{prefixe}-t{n}.mp4', PUBLIC / f'{prefixe}-t{n}.av1.mp4'
        if h264.exists() != av1.exists():
            raise SystemExit(f'teinte {n} de {prefixe} : un seul des deux fichiers existe ({h264.name} : {h264.exists()}, {av1.name} : {av1.exists()})')
        if not h264.exists():
            continue
        trouves[str(n)] = {'src': f'/{h264.name}', 'largeur': largeur, 'hauteur': hauteur, 'dureeMs': DUREE_MS,
                           'octets': h264.stat().st_size,
                           'av1': {'src': f'/{av1.name}', 'codecs': codecs_av1(av1), 'octets': av1.stat().st_size}}
    return trouves


def variante(prefixe, largeur, hauteur):
    return {'films': films(prefixe, largeur, hauteur), 'suivi': f'/{prefixe}-suivi.json',
            'caches': f'/{prefixe}-caches.webp', 'ombres': f'/{prefixe}-ombres.webp'}


def main():
    donnees = variante(*TELEPHONE)
    pc = variante(*PC)
    if pc['films']:
        donnees['pc'] = pc
    SORTIE.write_text(json.dumps(donnees, indent=2) + '\n')
    print(f'{SORTIE.relative_to(RACINE)} : téléphone {sorted(donnees["films"])}, PC {sorted(pc["films"])}')


if __name__ == '__main__':
    sys.exit(main())
