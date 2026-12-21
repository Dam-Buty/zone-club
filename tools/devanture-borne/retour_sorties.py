"""Le retour de la K7 : ce que le site reçoit. python3 retour_sorties.py

Après retour_rendu.py (le film, puis SUIVI=1 et PASSES=1 dans travail/retour/), FILM=retour distribution_planches.py
(LUMIERE_DE : la lumière du film de location) et la bande-son (sh ../../sons/mixe-retour.sh depuis travail/sons/).
Encode le film en 720 × 1290 avec sa bande-son, en H.264 et en AV1 (encodage.py), et écrit
public/kiosk-retour-tN.mp4 et public/kiosk-retour-tN.av1.mp4 ; src/data/kiosk-retour.json est réécrit par
retour_donnees.py, son seul écrivain, d'après les films présents dans public/.

TEINTE=N (1 à 6, obligatoire) : le film de cette teinte de la main (retour_teintes.sh), dont les images sont dans
travail/retour/tN/film/. Le suivi et les planches (public/kiosk-retour-{suivi.json,caches.webp,ombres.webp}) sont
communs aux six teintes : recopiés de travail/retour/site/ à chaque passage.
SON=<fichier> : une autre bande-son ; un .m4a (la piste d'un film publié) est recopié sans être réencodé.
"""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from encodage import deux_films
from variante import D, ICI

LARGEUR, HAUTEUR, IPS = 720, 1290, 24
IMAGES_FILM = 143                                  # main/retour-anim.blend, images 0 à 142
DUREE_MS = round(IMAGES_FILM / IPS * 1000)         # 5958 ms
PLAFOND = 2_800_000                                # octets : le plafond du H.264 du film de location
DEBIT_VIDEO = '2300k'                              # le débit du film de location, à qualité égale
RACINE = ICI.parents[1]
R = D / 'retour'
TEINTE = int(os.environ['TEINTE'])
assert 1 <= TEINTE <= 6, TEINTE
T = R / f't{TEINTE}'                                # le dossier des images et des films de cette teinte
IMAGES = T / 'film' / 'img_%04d.png'
SON = Path(os.environ['SON']) if os.environ.get('SON') else D / 'sons' / 'bande-son-retour.wav'
SORTIE, SORTIE_AV1 = T / 'film-retour.mp4', T / 'film-retour.av1.mp4'
assert SON.exists(), f'bande-son absente : {SON} (sh ../../sons/mixe-retour.sh depuis travail/sons/)'
n = len(list(IMAGES.parent.glob('img_*.png')))
assert n == IMAGES_FILM, f'{n} images rendues, il en faut {IMAGES_FILM}'
suivi = json.loads((R / 'site' / 'suivi.json').read_text())
assert suivi['images'] == IMAGES_FILM, suivi['images']

films = deux_films(IMAGES, SORTIE, SORTIE_AV1, LARGEUR, HAUTEUR, IPS, debit=DEBIT_VIDEO, son=SON, duree_s=DUREE_MS / 1000)
octets = SORTIE.stat().st_size
if octets > PLAFOND:
    raise SystemExit(f'vidéo de retour : {octets} octets pour un plafond de {PLAFOND} — baisser DEBIT_VIDEO')
shutil.copyfile(SORTIE, RACINE / 'public' / f'kiosk-retour-t{TEINTE}.mp4')
shutil.copyfile(SORTIE_AV1, RACINE / 'public' / f'kiosk-retour-t{TEINTE}.av1.mp4')
for source, cible in (('suivi.json', 'kiosk-retour-suivi.json'), ('caches.webp', 'kiosk-retour-caches.webp'), ('ombres.webp', 'kiosk-retour-ombres.webp')):
    shutil.copyfile(R / 'site' / source, RACINE / 'public' / cible)
print(f'kiosk-retour-t{TEINTE}.mp4 et .av1.mp4 : {films["journal"]}')
subprocess.run([sys.executable, str(ICI / 'retour_donnees.py')], check=True)
