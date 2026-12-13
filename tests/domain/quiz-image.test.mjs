import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import sharp from 'sharp';
import { readText } from '../helpers/repo.mjs';

// Le Hess Quizz, tâche 4 : recadrage de l'image TMDB par sharp et octets TMDB partagés avec la route des affiches.

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (!specifier.startsWith('.')) throw err;
      for (const suffix of ['.ts', '/index.ts']) {
        try { return nextResolve(specifier + suffix, context); } catch { /* suivant */ }
      }
      throw err;
    }
  },
});

const I = await import('../../lib/quiz-image.ts');
const T = await import('../../lib/tmdb-image.ts');
const ROOT = process.cwd();
const source = () => sharp({ create: { width: 1280, height: 720, channels: 3, background: '#204060' } }).png().toBuffer();

test('IMAGE: le détail recadré fait 640 px de large, en JPEG', async () => {
  const out = await I.cropDetail(await source(), { x: 0.3, y: 0.2, w: 0.4, h: 0.5 });
  const m = await sharp(out).metadata();
  assert.equal(m.format, 'jpeg');
  assert.equal(m.width, 640);
});

test('IMAGE: une fenêtre qui déborde est ramenée dans l\'image', async () => {
  const out = await I.cropDetail(await source(), { x: 0.9, y: 0.8, w: 0.4, h: 0.5 });
  const m = await sharp(out).metadata();
  assert.equal(m.format, 'jpeg');
  assert.equal(m.width, 640);
});

test('IMAGE: l\'image révélée fait 960 px de large', async () => {
  const out = await I.revealImage(await source());
  const m = await sharp(out).metadata();
  assert.equal(m.format, 'jpeg');
  assert.equal(m.width, 960);
});

test('TMDB: taille et chemin invalides sont refusés en 400', async () => {
  for (const [size, p] of [['w999', '/abc.jpg'], ['w500', '/../etc.jpg']]) {
    await assert.rejects(T.getTmdbImageBytes(size, p), (e) => e instanceof T.TmdbImageError && e.status === 400);
  }
});

test('POSTER: la route passe par getTmdbImageBytes', () => {
  assert.match(readText(path.join(ROOT, 'app/api/poster/[...path]/route.ts')), /getTmdbImageBytes\(/);
});

test('SHARP: dépendance de production et paquet externe du serveur', () => {
  const pkg = JSON.parse(readText(path.join(ROOT, 'package.json')));
  assert.ok(pkg.dependencies.sharp);
  assert.ok(!pkg.devDependencies?.sharp);
  assert.match(readText(path.join(ROOT, 'next.config.ts')), /serverExternalPackages:[^\]]*'sharp'/);
});
