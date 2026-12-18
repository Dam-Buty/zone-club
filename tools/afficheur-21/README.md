# Afficheur 21 — la police de l'afficheur de la télécommande

Police à 21 segments faite pour la télécommande du Cast (décision de Rusmir du 17/12/2026, spec
`docs/superpowers/specs/2026-12-15-telecommande-retro-design.md`, § 8.1 ; maquette validée
`docs/superpowers/specs/2026-12-15-telecommande-retro/maquette-afficheur-21.webp`).

```bash
python3 tools/afficheur-21/fabrique.py public/fonts/afficheur-21.woff2
```

- Dépendances : Python 3, `fontTools` et `brotli`.
- Le script écrit aussi `couverture.txt` : la liste des caractères dessinés. Elle sert aux tests de la page : aucun
  caractère hors de cette liste n'atteint l'afficheur. Ce fichier ne doit pas changer sans que les tests le suivent.
- Les mesures et les choix de dessin sont décrits en tête de `fabrique.py` : « 1 », « ? » et « ! » avec leur point,
  « Y », « V », « X » avec ses quatre coins, pas d'accents, et « : », « . », « ' », « , » étroits (0,3 em). Ils ont été tranchés à la loupe sur la maquette, à la densité du
  Pixel 9a : ne pas les défaire sans refaire une maquette.
- Les largeurs que compte la page (`lcdWidthEm`, dans `src/components/player/remote/lcd-font.ts`) sont vérifiées
  par un test contre la police elle-même (`tests/domain/afficheur-21.test.mjs`) : une chasse changée ici doit l'être
  là aussi.
- Topologie d'après le brevet US 683,133 de George L. Mason (1898, domaine public). Le dessin et le code sont à nous,
  sans licence tierce.
