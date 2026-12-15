#!/usr/bin/env bash
# Fabrique les images de la télécommande rétro et leur fichier de suivi (tâche 8 du plan du 15/12/2026).
#   tools/telecommande/fabrique.sh [échantillons]      (128 par défaut, ~20 min sur le M4 Pro)
# 1. rendu.py : Blender en tâche de fond reconstruit la scène (scene.py + geometrie.json) et rend chaque couche ;
# 2. sorties.py : WebP, image fixe à 40°, public/telecommande/suivi.json, bilan des poids.
set -euo pipefail
ICI="$(cd "$(dirname "$0")" && pwd)"
RACINE="$(cd "$ICI/../.." && pwd)"
BLENDER="${BLENDER:-/Applications/Blender 5.3.app/Contents/MacOS/Blender}"
RENDUS="$ICI/travail/rendu"
ECHANTILLONS="${1:-128}"

"$BLENDER" -b --factory-startup --python "$ICI/rendu.py" -- "$RENDUS" --echantillons "$ECHANTILLONS"
rm -rf "$RACINE/public/telecommande"
python3 "$ICI/sorties.py" "$RENDUS" "$RACINE/public/telecommande"
