"""Police « Afficheur 21 » de la télécommande du Cast : un afficheur à cristaux liquides à 21 segments par caractère.

Décision de Rusmir (17/12/2026) : un afficheur à 21 segments, plus gras, défilement des annonces par cases ;
spec `docs/superpowers/specs/2026-12-15-telecommande-retro-design.md`, § 8.

Topologie du brevet de George L. Mason (US 683,133, 1898, domaine public) : la croix à 16 segments (barres du haut
et du bas coupées en deux, quatre montants, barre du milieu en deux, montant central en deux, quatre diagonales),
plus 4 coins et une pièce centrale = 21. Dessin droit d'afficheur LCD des années 90 : bandes à pointes à 45° vers les
coins (un coin éteint = coin biseauté, « arrondi » ; allumé = coin carré), fentes régulières entre segments.

Choix faits à la loupe sur la maquette (densité du Pixel 9a, 2,625) :
- « 1 » centré, avec drapeau et pied : collé à droite (7 segments), il se lisait comme une espace (« 0:42: 10 ») ;
- « ? » : le crochet et un point dessous ; avec un jambage, il se lisait « 7 » ;
- « ! » : le trait du haut jusqu'au centre, puis le même point que le « ? » ; sans point, « MERCI ! » se lisait
  « MERCI ' », et le trait court seul se lisait « : » (captures de la tâche 13e, 17/12) ;
- « Y » en segments droits : à diagonales, il devenait un petit « y » dès que le trait s'épaissit ;
- « X » avec ses quatre coins allumés : ses seules diagonales ne touchaient ni le haut ni le bas, il paraissait un
  petit « x » (« FABULEUx », captures de la télécommande du 17/12) ;
- « V » en « |/ » : aucune combinaison des 21 segments ne dessine un vrai V ; le « U » se lisait « UOL » ;
- pas d'accents (un afficheur à segments n'en a pas) : la table des caractères envoie É, È, À, Ç… sur la lettre de
  base ; les minuscules sur les majuscules ;
- « : » et « . » étroits (0,3 em), deux et un carrés ; l'espace occupe une case entière ;
- « ' » et « , » étroits aussi (0,3 em, précision de la spec du 17/12 après les captures de la télécommande) : dans
  une case entière, l'apostrophe se lisait comme une espace (« L 'ÉTÉ »). Une barre de la largeur des carrés de « : »,
  un peu penchée, la tête vers la droite : en haut de la cellule pour l'apostrophe, en bas pour la virgule (la queue
  vers la gauche).

Usage : python3 fabrique.py <sortie.woff2> [W T GAP WD TI]
  W cellule (660), T cadre (124), GAP fente (18), WD diagonales (104), TI barres intérieures et centre (100),
  en unités de 1/1000 em ; hauteur du dessin = 1 em, chasse = (W + 120) / 1000 = 0,78 em.
Écrit aussi `couverture.txt` (les caractères dessinés, sans les minuscules ni les lettres accentuées) à côté de ce
fichier. Dépendances : fontTools et brotli (Python 3).
"""
import sys, json, unicodedata, pathlib
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

out = sys.argv[1]
W, T, GAP, WD, TI = (float(v) for v in (sys.argv[2:7] if len(sys.argv) >= 7 else (660, 124, 18, 104, 100)))
H, M, C, S, U = 1000.0, 500.0, W / 2, T / 2, TI / 2
SB = 60  # approche de chaque côté de la cellule
ADV = int(W + 2 * SB)

def area(p):
    return sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p))) / 2

def ccw(p):
    return p if area(p) > 0 else p[::-1]

def inset(p, d):
    """Rétrécit un polygone convexe (sens trigonométrique) de d sur chaque bord."""
    p = ccw(p); n = len(p); lines = []
    for i in range(n):
        (x0, y0), (x1, y1) = p[i], p[(i + 1) % n]
        dx, dy = x1 - x0, y1 - y0; L = (dx * dx + dy * dy) ** 0.5
        nx, ny = -dy / L, dx / L  # normale intérieure
        lines.append(((x0 + nx * d, y0 + ny * d), (dx, dy)))
    q = []
    for i in range(n):
        (a, u), (b, v) = lines[i - 1], lines[i]
        den = u[0] * v[1] - u[1] * v[0]
        if abs(den) < 1e-9: continue
        tt = ((b[0] - a[0]) * v[1] - (b[1] - a[1]) * v[0]) / den
        q.append((a[0] + u[0] * tt, a[1] + u[1] * tt))
    assert area(q) > 0, ('segment retourné', p)
    return q

def clip(poly, x0, y0, x1, y1):
    """Sutherland-Hodgman sur un rectangle."""
    def cut(pts, inside, inter):
        res = []
        for i in range(len(pts)):
            cur, prev = pts[i], pts[i - 1]
            if inside(cur):
                if not inside(prev): res.append(inter(prev, cur))
                res.append(cur)
            elif inside(prev): res.append(inter(prev, cur))
        return res
    def ix(xc):
        return lambda p, q: (xc, p[1] + (q[1] - p[1]) * (xc - p[0]) / (q[0] - p[0]))
    def iy(yc):
        return lambda p, q: (p[0] + (q[0] - p[0]) * (yc - p[1]) / (q[1] - p[1]), yc)
    pts = cut(poly, lambda p: p[0] >= x0, ix(x0))
    pts = cut(pts, lambda p: p[0] <= x1, ix(x1))
    pts = cut(pts, lambda p: p[1] >= y0, iy(y0))
    pts = cut(pts, lambda p: p[1] <= y1, iy(y1))
    return pts

def band(p0, p1, w, rect):
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]; L = (dx * dx + dy * dy) ** 0.5
    ux, uy = dx / L, dy / L; nx, ny = -uy * w / 2, ux * w / 2; e = 400
    a = (p0[0] - ux * e, p0[1] - uy * e); b = (p1[0] + ux * e, p1[1] + uy * e)
    quad = [(a[0] + nx, a[1] + ny), (b[0] + nx, b[1] + ny), (b[0] - nx, b[1] - ny), (a[0] - nx, a[1] - ny)]
    return clip(ccw(quad), *rect)

mx = lambda p: [(W - x, y) for x, y in p]
SEG = {
    'TL': [(0, H - T), (0, H), (T, H)],
    'BL': [(0, T), (0, 0), (T, 0)],
    'a1': [(S, H - S), (T, H), (C, H), (C, H - T), (T, H - T)],
    'd1': [(S, S), (T, T), (C, T), (C, 0), (T, 0)],
    'f': [(0, H - T), (S, H - S), (T, H - T), (T, M + U), (S, M), (0, M + S)],
    'e': [(0, M - S), (S, M), (T, M - U), (T, T), (S, S), (0, T)],
    'g1': [(S, M), (T, M + U), (C - U, M + U), (C - U, M - U), (T, M - U)],
    'i': [(C - U, H - T), (C + U, H - T), (C + U, M + U), (C - U, M + U)],
    'l': [(C - U, M - U), (C + U, M - U), (C + U, T), (C - U, T)],
    'x': [(C - U, M - U), (C - U, M + U), (C + U, M + U), (C + U, M - U)],
}
# Les diagonales : une bande de largeur visible WD, coupée par le rectangle du quart rétréci de la demi-fente
# (seuls leurs bords contre un voisin reculent ; leurs flancs bordent un vide).
G2 = GAP / 2
DIAG = {
    'h': band((T, H - T), (C - U, M + U), WD, (T + G2, M + U + G2, C - U - G2, H - T - G2)),
    'm': band((T, T), (C - U, M - U), WD, (T + G2, T + G2, C - U - G2, M - U - G2)),
}
for a, b in (('TL', 'TR'), ('BL', 'BR'), ('a1', 'a2'), ('d1', 'd2'), ('f', 'b'), ('e', 'c'), ('g1', 'g2'), ('h', 'j'), ('m', 'k')):
    if a in SEG: SEG[b] = mx(SEG[a])
SEG = {k: inset(v, GAP / 2) for k, v in SEG.items()}
SEG.update(DIAG); SEG['j'] = mx(DIAG['h']); SEG['k'] = mx(DIAG['m'])
assert len(SEG) == 21

O = 'a1 a2 b c d1 d2 e f'
GLYPHS = {
    'A': 'a1 a2 b c e f g1 g2 x BL BR',
    'B': O + ' g1 g2 x TL BL',
    'C': 'a1 a2 d1 d2 e f',
    'D': O + ' TL BL',
    'E': 'a1 a2 d1 d2 e f g1 x TL TR BL BR',
    'F': 'a1 a2 e f g1 x TL TR BL',
    'G': 'a1 a2 c d1 d2 e f g2 x TR',
    'H': 'b c e f g1 g2 x TL TR BL BR',
    'I': 'a1 a2 d1 d2 i l x',
    'J': 'b c d1 d2 e TR',
    'K': 'e f g1 x j k TL BL',
    'L': 'e f d1 d2 TL BL BR',
    'M': 'b c e f h j x TL TR BL BR',
    'N': 'b c e f h k x TL TR BL BR',
    'O': O,
    'P': 'a1 a2 b e f g1 g2 x TL BL',
    'Q': O + ' k BR',
    'R': 'a1 a2 b e f g1 g2 x k TL BL',
    'S': 'a1 a2 f g1 g2 x c d1 d2 TR BL',
    'T': 'a1 a2 i l x TL TR',
    'U': 'b c e f d1 d2 TL TR',
    'V': 'e f m x j TL BL',
    'W': 'b c e f m k x TL TR BL BR',
    'X': 'h j m k x TL TR BL BR',  # les quatre coins : sans eux, il paraissait un petit « x » (« FABULEUx »)
    'Y': 'f b g1 g2 x l TL TR',  # droit : à diagonales, il devenait un petit « y » dès que le trait s'épaissit
    'Z': 'a1 a2 j x m d1 d2 TL TR BL BR',
    '0': O + ' TL TR BL BR',
    '1': 'a1 i x l d1 d2',  # centré, drapeau et pied : collé à droite, il se lisait comme une espace
    '2': 'a1 a2 b g1 g2 x e d1 d2 TL TR BL BR',
    '3': 'a1 a2 b c g1 g2 x d1 d2 TL TR BL BR',
    '4': 'f b g1 g2 x c TL TR BR',
    '5': 'a1 a2 f g1 g2 x c d1 d2 TL TR BL BR',
    '6': 'a1 a2 f e g1 g2 x c d1 d2 TL TR BL BR',
    '7': 'a1 a2 b c TL TR BR',
    '8': O + ' g1 g2 x TL TR BL BR',
    '9': 'a1 a2 b c f g1 g2 x d1 d2 TL TR BL BR',
    ' ': '',
    '-': 'g1 g2 x', '+': 'g1 g2 i l x', '/': 'j x m', '·': 'x',
    '(': 'j k', ')': 'h m', '<': 'j k', '>': 'h m', '«': 'j k', '»': 'h m',
    '=': 'g1 g2 x d1 d2 BL BR', '_': 'd1 d2 BL BR', '*': 'h j m k i l g1 g2 x', '×': 'h j m k x',
}
# « ? » : le crochet et un point dessous (comme le point décimal des afficheurs) ; avec un jambage, il se lisait « 7 ».
# « ! » : le trait du haut jusqu'au centre, et le même point ; sans lui, « MERCI ! » se lisait « MERCI ' ».
DP = {'?': 'a1 a2 b g2 x TR', '!': 'i x'}

def draw(segs, pen, dx=SB):
    for name in segs.split():
        poly = SEG[name][::-1]  # TrueType : contours extérieurs dans le sens horaire
        pen.moveTo((round(poly[0][0] + dx), round(poly[0][1])))
        for x, y in poly[1:]: pen.lineTo((round(x + dx), round(y)))
        pen.closePath()

NARROW = 300
def narrow(squares):
    pen = TTGlyphPen(None); q = T * 1.05
    for cy in squares:
        pts = [(NARROW / 2 - q / 2, cy - q / 2), (NARROW / 2 - q / 2, cy + q / 2), (NARROW / 2 + q / 2, cy + q / 2), (NARROW / 2 + q / 2, cy - q / 2)]
        pen.moveTo(tuple(map(round, pts[0])))
        for p in pts[1:]: pen.lineTo(tuple(map(round, p)))
        pen.closePath()
    return pen.glyph()

# « ' » et « , » : une barre de la largeur des carrés de « : », de y0 à y1, penchée de LEAN (la tête vers la droite).
LEAN = 40
def bar(y0, y1):
    pen = TTGlyphPen(None); q = T * 1.05; cx = NARROW / 2
    pts = [(cx - q / 2 - LEAN / 2, y0), (cx - q / 2 + LEAN / 2, y1), (cx + q / 2 + LEAN / 2, y1), (cx + q / 2 - LEAN / 2, y0)]
    pen.moveTo(tuple(map(round, pts[0])))
    for p in pts[1:]: pen.lineTo(tuple(map(round, p)))
    pen.closePath()
    return pen.glyph()

names = {}; glyf = {}; metrics = {}
def add(ch, glyph, adv):
    n = 'g%04X' % ord(ch); names[ch] = n; glyf[n] = glyph; metrics[n] = (adv, glyph.xMin if hasattr(glyph, 'xMin') and glyph.numberOfContours else 0)

empty = TTGlyphPen(None).glyph()
glyf['.notdef'] = empty; metrics['.notdef'] = (ADV, 0)
for ch, segs in GLYPHS.items():
    pen = TTGlyphPen(None); draw(segs, pen); g = pen.glyph(); add(ch, g, ADV)
for ch, segs in DP.items():
    pen = TTGlyphPen(None); draw(segs, pen)
    q = T * 1.05; cx = SB + C
    pts = [(cx - q / 2, GAP), (cx - q / 2, GAP + q), (cx + q / 2, GAP + q), (cx + q / 2, GAP)]
    pen.moveTo(tuple(map(round, pts[0])))
    for pt in pts[1:]: pen.lineTo(tuple(map(round, pt)))
    pen.closePath(); add(ch, pen.glyph(), ADV)
add(':', narrow([M - 210, M + 210]), NARROW)
add('.', narrow([T * 0.55]), NARROW)
# Le haut et le bas des lettres (leurs bords, à une demi-fente de la cellule) : l'apostrophe en haut, la virgule en bas.
add("'", bar(700, H - GAP / 2), NARROW)
add(',', bar(GAP / 2, 300), NARROW)

cmap = {ord(ch): n for ch, n in names.items()}
for cp in list(range(0x61, 0x7B)) + list(range(0xC0, 0x180)):
    base = unicodedata.normalize('NFD', chr(cp))[0].upper()
    if base in names and cp not in cmap: cmap[cp] = names[base]
cmap[0xA0] = names[' ']; cmap[0x202F] = names[' ']

order = ['.notdef'] + sorted(n for n in glyf if n != '.notdef')
fb = FontBuilder(1000, isTTF=True)
fb.setupGlyphOrder(order); fb.setupCharacterMap(cmap); fb.setupGlyf(glyf)
for n, g in glyf.items():
    g.recalcBounds(fb.font['glyf']) if g.numberOfContours else None
fb.setupHorizontalMetrics({n: (metrics[n][0], getattr(glyf[n], 'xMin', 0) if glyf[n].numberOfContours else 0) for n in order})
fb.setupHorizontalHeader(ascent=1000, descent=0)
fb.setupNameTable({'familyName': 'Afficheur 21', 'styleName': 'Regular', 'psName': 'Afficheur21-Regular',
                   'copyright': 'Zone Club, 2026 — topologie à 21 segments d’après le brevet US 683,133 (G. L. Mason, 1898, domaine public).'})
fb.setupOS2(version=4, sTypoAscender=1000, sTypoDescender=0, sTypoLineGap=0, usWinAscent=1000, usWinDescent=0, fsSelection=0x80)
fb.setupPost()
fb.font.flavor = 'woff2'
fb.save(out)
couverture = ''.join(sorted(names))
(pathlib.Path(__file__).parent / 'couverture.txt').write_text(couverture + '\n', encoding='utf-8')
print(json.dumps({'sortie': out, 'couverture': couverture, 'glyphes': len(order), 'chasse': ADV / 1000, 'deux_points': NARROW / 1000, 'cmap': len(cmap)}))
