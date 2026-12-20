"""Assemble les rendus de main/teintes_rendu.py.

    python3 main/teintes_images.py <dossier des rendus>      (depuis tools/devanture-borne/)

Écrit, dans le dossier des rendus : planche-six.png (les six mains côte à côte, numérotées : l'image de l'accord de
Rusmir) et planche-pres.png (le dos et la paume de chaque teinte, au plus près) ; et dans le site :
public/kiosk/mains/teinte-N.webp (360 × 360, fond transparent, réduits du rendu 720 × 720).
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

R = Path(sys.argv[1])
ICI = Path(__file__).resolve().parent
SITE = ICI.parents[2] / 'public' / 'kiosk' / 'mains'
SITE.mkdir(parents=True, exist_ok=True)
try:
    POLICE = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf', 28)
except OSError:
    POLICE = ImageFont.load_default()


def numero(img, texte, x, y):
    ImageDraw.Draw(img).text((x + 14, y + 10), texte, fill=(235, 225, 120), font=POLICE)


six = Image.new('RGB', (600 * 6, 600), (18, 18, 20))
for n in range(1, 7):
    six.paste(Image.open(R / f'planche_t{n}.png').convert('RGB'), ((n - 1) * 600, 0))
    numero(six, str(n), (n - 1) * 600, 0)
six.save(R / 'planche-six.png')

pres = Image.new('RGB', (600 * 6, 1200), (18, 18, 20))
for n in range(1, 7):
    for r, vue in enumerate(('dos', 'paume')):
        pres.paste(Image.open(R / f'{vue}_t{n}.png').convert('RGB'), ((n - 1) * 600, r * 600))
    numero(pres, str(n), (n - 1) * 600, 0)
pres.save(R / 'planche-pres.png')

for n in range(1, 7):
    img = Image.open(R / f'choix_t{n}.png').convert('RGBA').resize((360, 360), Image.LANCZOS)
    img.save(SITE / f'teinte-{n}.webp', 'WEBP', quality=90, method=6)
    print(f'teinte-{n}.webp', (SITE / f'teinte-{n}.webp').stat().st_size, 'octets')
