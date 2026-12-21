#!/bin/sh
# Le film de retour de la K7 dans les six teintes de la main, téléphone puis PC. Spec
# docs/superpowers/specs/2026-12-20-mains-design.md, § 7.
#   sh tools/devanture-borne/retour_teintes.sh                    tout, jusqu'aux films de public/ (environ 15 h sur le Mac mini)
#   TEINTES="1 6" sh tools/devanture-borne/retour_teintes.sh      ces teintes seulement
#   CLES_TEL=70 CLES_PC=44,60,76 sh tools/devanture-borne/retour_teintes.sh
#                                    seulement ces images (à montrer AVANT le rendu complet) : ni caches, ni encodage, rien
#                                    dans public/ ; images dans travail/retour/tN/film/ et travail-bureau/retour/pc-tN/
# Il faut les intermédiaires du film de novembre : ses images du téléphone (travail/retour/film/), le trajet du PC, les
# textures (…/tex/), le décor du PC, le relevé de la lumière du film de location (travail/distribution/site/suivi.json).
#
# Le geste a changé le 20/12/2026 (main/pouce_a_plat.py : le pouce à plat sur la K7) : les six teintes sont rendues,
# celle du film de novembre comprise, et les caches de la K7 (ce que le pouce en cache) sont refaits.
# Quelles images refaire — mesuré le 20/12/2026 (la même graine : deux rendus ne diffèrent que là où un rayon a touché
# la peau) :
#   - PC : TOUTES. La main se reflète sur la borne même hors du cadre (4 223 points à plus de 8 niveaux à l'image 0,
#     1 793 à l'image 142, sur 1 958 400, entre la teinte 1 et l'image de novembre) ; seul le mur de la photo ne dépend
#     pas d'elle.
#   - téléphone : les images TEL_DE à TEL_A (36 à 111), le geste et ses abords. Avant et après, la main ne déplace que
#     quelques points épars (au plus 53 à plus de 8 niveaux sur 3 715 200) : ces images-là sont celles du film de
#     novembre. La main n'a de sommet dans le cadre que de l'image 45 à l'image 95, mais son flou et son reflet dans les
#     touches du clavier débordent (2 508 points à l'image 97).
# Le relevé, les caches et la lumière de la K7 ne dépendent pas de la teinte : faits une fois, communs aux six. La
# bande-son est la piste du film de novembre, recopiée sans réencodage.
# Reprise : relancé après une interruption, le script ne refait que les images qui manquent (pas les caches : CACHES=0
# pour les sauter s'ils sont déjà faits).
# CI_JOBS=<dossier> : avant chaque rendu Blender, attend que ce dossier soit vide (le Mac mini sert aussi la CI).
set -e
cd "$(dirname "$0")"
B=${BLENDER:-/Applications/Blender 5.3.app/Contents/MacOS/Blender}
PY=${PYTHON:-python3}
TEINTES=${TEINTES:-1 2 3 4 5 6}
TEL_DE=${TEL_DE:-36}
TEL_A=${TEL_A:-111}
R=travail/retour
RB=travail-bureau/retour
J=travail/teintes/journaux
SON=$PWD/travail/sons/bande-son-retour.m4a
LUMIERE_DE=$PWD/travail/distribution/site/suivi.json
mkdir -p "$J" travail/sons
etape() { echo "$(date +%H:%M:%S) $1"; }

libre() {   # le Mac mini sert aussi la CI : un rendu ne part pas tant qu'un job y tourne
    [ -n "$CI_JOBS" ] || return 0
    while [ -n "$(ls "$CI_JOBS" 2>/dev/null)" ]; do etape "un job de CI tourne : attente"; sleep 60; done
}

a_rendre() {   # a_rendre <dossier> <de> <à> [<clés>] : les images de <de> à <à> qui manquent dans <dossier>, « 36,37,… »
    $PY -c "
import sys
from pathlib import Path
images = range(int(sys.argv[2]), int(sys.argv[3]) + 1)
if sys.argv[4]:
    images = [i for i in images if i in {int(v) for v in sys.argv[4].split(',')}]
print(','.join(str(i) for i in images if not (Path(sys.argv[1]) / ('img_%04d.png' % i)).exists()))
" "$1" "$2" "$3" "$4"
}

gardees() {   # gardees <dossier du film de novembre> <dossier de la teinte> <de> <à> : ses images hors de <de>…<à>, telles quelles
    $PY -c "
import os, shutil, sys
from pathlib import Path
source, cible = Path(sys.argv[1]), Path(sys.argv[2])
for i in range(143):
    if int(sys.argv[3]) <= i <= int(sys.argv[4]):
        continue
    a, b = source / ('img_%04d.png' % i), cible / ('img_%04d.png' % i)
    if not b.exists():
        try:
            os.link(a, b)               # même fichier, sans le recopier
        except OSError:
            shutil.copyfile(a, b)
" "$1" "$2" "$3" "$4"
}

caches() {   # caches <scène> <dossier> [TRAJET] : relevé, passes et planches de la K7 (commandes du film de novembre)
    scene=$1; dossier=$2; trajet=$3; nom=$(basename "$dossier")
    # Les caches de novembre sont gardés à côté, une fois, pour comparer (hors du cadre du pouce, rien ne doit changer).
    [ -d "$dossier/passes-novembre" ] || { mv "$dossier/passes" "$dossier/passes-novembre"; cp -R "$dossier/site" "$dossier/site-novembre"; }
    rm -rf "$dossier/passes"
    etape "caches de la K7 ($scene) : relevé"
    libre
    TRAJET=$trajet SUIVI=1 "$B" -b "$scene" --python-exit-code 1 -P retour_rendu.py -- 16 100 "$dossier" > "$J/suivi-$nom.log" 2>&1 \
        || { echo "échec du relevé, fin de $J/suivi-$nom.log :"; tail -12 "$J/suivi-$nom.log"; exit 1; }
    etape "caches de la K7 ($scene) : passes"
    libre
    TRAJET=$trajet PASSES=1 "$B" -b "$scene" --python-exit-code 1 -P retour_rendu.py -- 96 100 "$dossier" > "$J/passes-$nom.log" 2>&1 \
        || { echo "échec des passes, fin de $J/passes-$nom.log :"; tail -12 "$J/passes-$nom.log"; exit 1; }
}

if [ -z "$CLES_TEL$CLES_PC" ] && [ "${CACHES:-1}" = 1 ]; then
    caches main/retour-anim.blend $R ""
    etape "caches de la K7 (téléphone) : planches"
    FILM=retour ARRET=77,84 LUMIERE_DE=$LUMIERE_DE $PY distribution_planches.py | tail -1
    caches main/retour-anim-pc.blend $RB "$PWD/$RB/pc/trajet.json"
    etape "caches de la K7 (PC) : planches"
    DEVANTURE=bureau FILM=retour ARRET=77,84 LUMIERE_DE=$LUMIERE_DE $PY distribution_planches.py | tail -1
fi

[ -f "$SON" ] || ffmpeg -v error -y -i "../../public/kiosk-retour-t5.mp4" -vn -c:a copy "$SON"

for N in $TEINTES; do
    T=$R/t$N/film
    mkdir -p "$T"
    LISTE=$(a_rendre "$T" "$TEL_DE" "$TEL_A" "$CLES_TEL")
    if [ -n "$LISTE" ]; then
        etape "téléphone, teinte $N : images $LISTE"
        libre
        TEINTE=$N "$B" -b main/retour-anim.blend --python-exit-code 1 -P retour_rendu.py -- 128 200 "$T" "$LISTE" > "$J/tel-t$N.log" 2>&1 \
            || { echo "échec du rendu, fin de $J/tel-t$N.log :"; tail -12 "$J/tel-t$N.log"; exit 1; }
    fi
    [ -n "$CLES_TEL" ] || gardees $R/film "$T" "$TEL_DE" "$TEL_A"
done

# La lumière du mur ne dépend pas de la main : rendue une fois, pour toutes les teintes.
MUR=$($PY -c "
import os, sys
cles = [int(v) for v in sys.argv[1].split(',')] if sys.argv[1] else range(143)
print(','.join(str(i) for i in cles if not os.path.exists('$RB/pc/mur_%04d.npy' % i)))" "$CLES_PC")
if [ -n "$MUR" ]; then
    etape "PC : la lumière du mur, images $MUR"
    libre
    DEVANTURE=bureau ANIM=retour/pc "$B" -b --factory-startup --python-exit-code 1 -P approche_rendu.py -- mur "$MUR" > $J/pc-mur.log 2>&1 \
        || { echo "échec du rendu, fin de $J/pc-mur.log :"; tail -12 $J/pc-mur.log; exit 1; }
fi
for N in $TEINTES; do
    T=$RB/pc-t$N
    mkdir -p "$T"
    cp $RB/pc/trajet.json "$T/"
    LISTE=$(a_rendre "$T" 0 142 "$CLES_PC")
    if [ -n "$LISTE" ]; then
        etape "PC, teinte $N : la borne et la main, images $LISTE"
        libre
        TEINTE=$N TRAJET=$PWD/$RB/pc/trajet.json "$B" -b main/retour-anim-pc.blend --python-exit-code 1 -P retour_rendu.py -- 128 100 "$T" "$LISTE" > "$J/pc-t$N.log" 2>&1 \
            || { echo "échec du rendu, fin de $J/pc-t$N.log :"; tail -12 "$J/pc-t$N.log"; exit 1; }
    fi
    for f in $RB/pc/mur_*.npy; do ln -sf "$PWD/$f" "$T/"; done
    etape "PC, teinte $N : assemblage avec la photo, flou de l'appareil, pluie"
    # BOUGE_TOUJOURS : toutes les images par le chemin qu'a pris le décor de la page (voir approche_compo.py).
    DEVANTURE=bureau ANIM=retour/pc-t$N BOUGE_TOUJOURS=1 $PY approche_compo.py $CLES_PC | tail -1
done
if [ -n "$CLES_TEL$CLES_PC" ]; then etape "images choisies : $R/tN/film/img_NNNN.png, $RB/pc-tN/film_NNNN.png"; exit 0; fi

for N in $TEINTES; do
    etape "sorties du site, teinte $N"
    TEINTE=$N SON=$SON $PY retour_sorties.py
    TEINTE=$N SON=$SON DEVANTURE=bureau $PY retour_pc_sorties.py
done
for N in $TEINTES; do rm -f $RB/pc-t$N/mur_*.npy; done
etape "FINI"
