import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readText } from '../helpers/repo.mjs';

// La tranche « Mains » du magasin (src/store/slices/hands.ts) : la teinte de peau des mains du visiteur. Gardes
// statiques, sur le modèle de version-store.test.mjs : la tranche tire l'API du navigateur, absente de Node. La
// validation de la valeur (parseHandTone) est testée avec src/utils/hand-tones.ts, la route avec ses propres tests.

const ROOT = process.cwd();
const read = (rel) => readText(path.join(ROOT, rel));
const SLICE = 'src/store/slices/hands.ts';
const STORE = 'src/store/index.ts';

/** Le texte entre deux repères (le premier trouvé après `start`). */
function between(src, start, end) {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `repère introuvable : ${start}`);
  const j = src.indexOf(end, i + start.length);
  assert.ok(j > i, `repère introuvable après ${start} : ${end}`);
  return src.slice(i, j);
}

test('MAINS MAGASIN: la tranche existe, est fusionnée, et VideoClubState porte son type', () => {
  const slice = read(SLICE);
  assert.ok(slice.includes('export const createHandsSlice'), 'la tranche exporte son créateur');
  assert.ok(slice.includes('export interface HandsSlice'), 'et son type');
  const iface = between(slice, 'export interface HandsSlice', '\n}');
  assert.match(iface, /handTone: HandTone \| null/);
  assert.match(iface, /setHandTone: \(tone: HandTone\) => Promise<boolean>/);
  const store = read(STORE);
  assert.ok(store.includes("from './slices/hands'"), 'le magasin importe la tranche');
  assert.ok(store.includes('...createHandsSlice(set, get, store)'), 'le magasin la fusionne comme les autres');
  assert.ok(/interface VideoClubState extends CastSlice, VersionSlice, HandsSlice\b/.test(store), 'VideoClubState porte le type de la tranche');
});

test('MAINS MAGASIN: setHandTone n\'écrit qu\'après le oui du serveur, pour le même compte', () => {
  const body = between(read(SLICE), 'setHandTone: async (tone) => {', '\n  },');
  const account = body.indexOf('const account = get().authUser?.id ?? null');
  const call = body.indexOf('await api.me.setHandTone(');
  const guard = body.indexOf('!== account) return false');
  const write = body.indexOf('set({ handTone: parseHandTone(');
  assert.ok(account >= 0 && call > account, 'le compte est relevé AVANT l\'appel au serveur');
  assert.ok(guard > call, 'le compte est revérifié APRÈS la réponse');
  assert.ok(write > guard, 'l\'écriture vient après la garde');
  assert.match(body, /set\(\{ handTone: parseHandTone\(hand_tone\) \}\)/, 'la valeur lue par parseHandTone, jamais telle quelle');
  assert.equal((body.match(/\bset\(/g) ?? []).length, 1, 'une seule écriture');
  const failure = body.slice(body.indexOf('catch'));
  assert.match(failure, /return false/, 'un refus ou une panne rend faux');
  assert.ok(!failure.includes('set('), 'rien n\'est écrit sur un échec');
  assert.match(body.slice(write), /return true/, 'vrai seulement après l\'écriture');
});

test('MAINS MAGASIN: fetchMe lit hand_tone par parseHandTone ; register, logout et le 401 la remettent à null', () => {
  const store = read(STORE);
  assert.match(store, /import \{ parseHandTone \} from '\.\.\/utils\/hand-tones'/);
  const fetchMe = between(store, 'fetchMe: async () => {', '// User local (fallback)');
  const success = fetchMe.slice(0, fetchMe.indexOf('catch'));
  assert.match(success, /handTone: parseHandTone\(data\.user\.hand_tone\)/, 'la teinte lue sur /api/me');
  const failure = fetchMe.slice(fetchMe.indexOf('catch'));
  const at401 = failure.slice(failure.indexOf('set({'));
  assert.match(at401, /handTone: null/, 'le 401 remet la teinte à null');
  assert.equal((failure.match(/handTone/g) ?? []).length, 1, 'une panne ne touche pas la teinte');

  const logout = between(store, 'logout: async () => {', 'clearAuthError:');
  assert.match(logout.slice(logout.indexOf('set({')), /handTone: null/, 'logout remet la teinte à null');

  const register = between(store, 'register: async (username, password) => {', 'logout: async');
  const from = register.indexOf('set({', register.indexOf('api.auth.register('));
  const set = register.slice(from, register.indexOf('});', from));
  assert.match(set, /handTone: null/, 'un compte créé part sans teinte');
});

test('MAINS MAGASIN: la teinte n\'est pas persistée sur l\'appareil', () => {
  const partialize = between(read(STORE), 'partialize:', '}),');
  assert.ok(!partialize.includes('handTone'), 'handTone n\'est pas dans partialize : le serveur la tient');
});

test('MAINS MAGASIN: api.me.setHandTone envoie PATCH /api/me/hands avec { tone }', () => {
  const src = read('src/api/index.ts');
  const user = between(src, 'export interface ApiUser {', '\n}');
  assert.match(user, /hand_tone\?: number \| null;/, 'ApiUser.hand_tone');
  const me = between(src, 'export const me = {', '\n};');
  const fn = between(me, 'async setHandTone(tone: HandTone): Promise<{ hand_tone: HandTone }>', '},');
  assert.match(fn, /'\/api\/me\/hands'/);
  assert.match(fn, /method: 'PATCH'/);
  assert.match(fn, /body: JSON\.stringify\(\{ tone \}\)/);
});
