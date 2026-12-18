#!/usr/bin/env bash
# Fabrique les images de la télécommande rétro et leur fichier de suivi (tâche 8 du plan du 15/12/2026).
#   tools/telecommande/fabrique.sh [échantillons]      (128 par défaut ; 72 s mesurées sur le M4 Pro le 15/12)
# 1. rendu.py : Blender en tâche de fond reconstruit la scène (scene.py + geometrie.json) et rend chaque couche ;
# 2. sorties.py : WebP, image fixe à 40°, public/telecommande/suivi.json, bilan des poids.
set -euo pipefail
ICI="$(cd "$(dirname "$0")" && pwd)"
RACINE="$(cd "$ICI/../.." && pwd)"
BLENDER="${BLENDER:-/Applications/Blender 5.3.app/Contents/MacOS/Blender}"
RENDUS="$ICI/travail/rendu"
ECHANTILLONS="${1:-128}"

"$BLENDER" -b --factory-startup --python "$ICI/rendu.py" -- "$RENDUS" --echantillons "$ECHANTILLONS"
# Les sorties s'écrivent à côté puis remplacent le dossier du site d'un coup : un échec ne le laisse jamais vide.
NEUF="$RACINE/public/telecommande.neuf"
rm -rf "$NEUF"
python3 "$ICI/sorties.py" "$RENDUS" "$NEUF"
rm -rf "$RACINE/public/telecommande"
mv "$NEUF" "$RACINE/public/telecommande"
