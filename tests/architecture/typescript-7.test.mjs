import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { readText } from '../helpers/repo.mjs';

const ROOT = process.cwd();

// Tout le dépôt se vérifie avec TypeScript 7, sauf ESLint : typescript-eslint a besoin de l'API de TypeScript 6 (voir
// tools/eslint-ts6/index.js). npm remonte volontiers une dépendance à la racine, où elle verrait le mauvais TypeScript.
const versionVueDe = (fichier) => createRequire(fichier)('typescript/package.json').version;

test('TYPESCRIPT: le site et les deux services demandent TypeScript 7, sans option retirée dans leur tsconfig', () => {
  for (const dossier of ['.', 'cinema-stream', 'zone-discord-bot']) {
    const { devDependencies } = JSON.parse(readText(join(dossier, 'package.json')));
    assert.match(devDependencies.typescript, /^~7\./, `${dossier}/package.json`);
    assert.doesNotMatch(readText(join(dossier, 'tsconfig.json')), /"baseUrl"/, `${dossier}/tsconfig.json : baseUrl n'existe plus`);
  }
  assert.match(versionVueDe(join(ROOT, 'package.json')), /^7\./, 'le typescript installé à la racine');
});

test('TYPESCRIPT: typescript-eslint et ses dépendances voient TypeScript 6, jamais le 7', () => {
  const paquet = createRequire(join(realpathSync(join(ROOT, 'node_modules/eslint-ts6')), 'index.js'));
  assert.match(paquet('typescript/package.json').version, /^6\./);
  const tseslint = createRequire(paquet.resolve('typescript-eslint'));
  const plugin = createRequire(tseslint.resolve('@typescript-eslint/eslint-plugin'));
  for (const [nom, depuis] of [['@typescript-eslint/parser', tseslint], ['@typescript-eslint/typescript-estree', tseslint],
    ['@typescript-eslint/type-utils', plugin], ['ts-api-utils', plugin]]) {
    assert.match(versionVueDe(depuis.resolve(nom)), /^6\./, nom);
  }
});
