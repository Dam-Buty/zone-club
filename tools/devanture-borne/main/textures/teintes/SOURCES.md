# Les six teintes de la main — sources

Fabriquées le 20/12/2026 par `main/teintes.py` (cibles dans `main/teintes.json`), rendues par `main/teintes_rendu.py`.

## Le modèle

« Rigged hand » par **Elena FF**, licence **CC BY-SA 4.0**,
https://sketchfab.com/3d-models/eae97cc2a742413cb5338ab942b12c1e. `hand_Co_t5.jpeg` est sa texture de couleur d'origine,
recopiée telle quelle ; les cinq autres en dérivent et restent sous CC BY-SA 4.0, avec ce crédit.

## Les mesures qui fixent les cibles

Les couleurs viennent de mesures colorimétriques publiées plutôt que de photos : la balance des blancs et l'exposition
d'une photo déplacent sa couleur bien plus que l'écart entre deux teintes voisines.

- **L'angle typologique individuel (ITA°) et ses classes.** Kinyanjui N. M. et al., « Estimating Skin Tone and Effects
  on Classification Performance in Dermatology Datasets », NeurIPS 2019 Workshop on Fair ML for Health,
  https://arxiv.org/abs/1910.13268, § 4.1.2 et table 1 (lus à la source le 20/12/2026) :
  ITA = arctan((L* − 50) / b*) × 180/π ; très claire > 55°, claire 41-55°, intermédiaire 28-41°, hâlée 10-28°,
  foncée ≤ 10°. La coupure à −30° qui sépare souvent deux classes foncées (Del Bino et Bernerd, 2013) n'a pas été
  lue à la source.
- **La paume plus claire que le dos sur les peaux foncées.** Phan T. et al., J. Biomed. Opt. 27(3) 036002, 2022,
  https://pmc.ncbi.nlm.nih.gov/articles/PMC8942554/, table 1 et § 3.1 (lus à la source le 20/12/2026) : L* de
  l'avant-bras et de la paume de 15 sujets (chromamètre Konica Minolta CR-400) ; la paume est presque aussi claire que
  l'avant-bras chez les sujets clairs, et bien plus claire chez les sujets foncés (36,7 contre 52,5 chez le plus foncé).

## Les six teintes (dos de la main, couleur de base mesurée sur la texture)

| Teinte | L* | a* | b* | ITA° | Classe |
|---|---|---|---|---|---|
| 1 | 74,0 | 10,9 | 14,0 | 59,8 | très claire |
| 2 | 67,1 | 12,0 | 16,0 | 46,8 | claire |
| 3 | 62,0 | 13,0 | 18,0 | 33,6 | intermédiaire |
| 4 | 56,8 | 14,0 | 20,0 | 18,8 | hâlée |
| 5 | 44,1 | 16,0 | 20,5 | −16,1 | foncée (la texture d'origine) |
| 6 | 30,1 | 11,0 | 12,1 | −58,8 | foncée, la plus foncée |

Les a* et b* sont des choix, jugés sur l'image. Les paumes vont de L* 72 (teinte 1) à L* 50 (teinte 6).
