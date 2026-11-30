import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Routes des commandes (livraison 2, tâche 2) : analyse statique, comme notices-routes.test.mjs. Le comportement de
// lib/requests.ts est couvert par requests.test.mjs.

const root = resolve(import.meta.dirname, '../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const VISITOR = ['app/api/requests/route.ts', 'app/api/requests/lookup/route.ts'];
const ADMIN = ['app/api/admin/requests/route.ts', 'app/api/admin/requests/[id]/route.ts'];

test('ROUTES COMMANDES: session lue et 401 côté visiteur', () => {
  for (const p of VISITOR) {
    const src = read(p);
    assert.match(src, /getUserFromSession\(/, `${p} : session non lue`);
    assert.match(src, /status:\s*401/, `${p} : pas de 401`);
  }
});

test('ROUTES COMMANDES: is_admin vérifié et 403 côté administration', () => {
  for (const p of [...ADMIN, 'app/api/admin/films/[filmId]/availability/route.ts']) {
    const src = read(p);
    assert.match(src, /user\?\.is_admin/, `${p} : is_admin non vérifié`);
    assert.match(src, /status:\s*403/, `${p} : pas de 403`);
  }
});

test('ROUTES COMMANDES: POST traduit chaque RequestError en 409 ou 429 avec son code', () => {
  const src = read('app/api/requests/route.ts');
  assert.match(src, /requestFilm\(/);
  assert.match(src, /getMyRequests\(/);
  assert.match(src, /instanceof RequestError/);
  assert.match(src, /'in-catalogue'/);
  assert.match(src, /filmId:\s*err\.filmId/);
  assert.match(src, /'limit' \? 429 : 409/);
  assert.match(src, /code:\s*err\.code/);
});

test('ROUTES COMMANDES: lookup refuse plus de 20 identifiants', () => {
  const src = read('app/api/requests/lookup/route.ts');
  assert.match(src, /searchParams\.get\('ids'\)/);
  assert.match(src, /MAX_LOOKUP_IDS\s*=\s*20/);
  assert.match(src, /status:\s*400/);
});

test('ROUTES COMMANDES: PATCH admin — added, rejected (300 caractères), approved gardé pour la télé', () => {
  const src = read('app/api/admin/requests/[id]/route.ts');
  assert.match(src, /acceptRequest\(/);
  assert.match(src, /rejectRequest\(/);
  assert.match(src, /MAX_REASON_LENGTH\s*=\s*300/);
  assert.match(src, /slice\(0,\s*MAX_REASON_LENGTH\)/);
  assert.match(src, /updateRequestStatus\(/);
  assert.match(src, /status:\s*409/);
  assert.match(src, /status:\s*502/);
  assert.match(src, /SQLITE_CONSTRAINT_UNIQUE/);
  assert.match(src, /films\.tmdb_id/);
  assert.doesNotMatch(src, /includes\('UNIQUE'\)/, 'détection trop large');
  assert.match(src, /code === 'not-found'/);
  assert.doesNotMatch(src, /Demande introuvable/, 'comparaison de message');
  assert.doesNotMatch(src, /message\.includes\('UNIQUE'\)/, 'détection trop large');
  const rejected = src.slice(src.indexOf("status === 'rejected'"));
  assert.match(rejected, /not-pending/, 'refus : 409 not-pending');
  assert.match(rejected, /not-found/, 'refus : 404 par code');
  assert.match(src, /TMDB ne répond pas : le film n'a pas été ajouté\. Réessayez\./);
});

test('ROUTES COMMANDES: PATCH admin — un refus en échec imprévu rend un 500 JSON avec son message, jamais un 500 nu', () => {
  const src = read('app/api/admin/requests/[id]/route.ts');
  const rejected = src.slice(src.indexOf("if (status === 'rejected')"), src.indexOf('`approved`'));
  assert.ok(rejected.length > 0, 'branche « rejected » introuvable');
  assert.doesNotMatch(rejected, /throw err/, 'plus de nouvelle levée : la borne recevrait un 500 sans message');
  assert.match(rejected, /NextResponse\.json\(\s*\{ error: "Le refus n'a pas pu être enregistré\." \},\s*\{ status: 500 \}/);
});

test('ROUTES COMMANDES: la disponibilité ne prévient les demandeurs que pour available === true', () => {
  const src = read('app/api/admin/films/[filmId]/availability/route.ts');
  assert.match(src, /available === true/);
  assert.match(src, /notifyRequestersOfFilm\(filmId\)/);
  assert.ok(src.indexOf('setFilmAvailability(') < src.indexOf('notifyRequestersOfFilm('), 'prévenir après le changement');
});

test('ROUTES COMMANDES: un avis qui échoue ne fait pas échouer la route de disponibilité (journalisé)', () => {
  const src = read('app/api/admin/films/[filmId]/availability/route.ts');
  const call = src.indexOf('notifyRequestersOfFilm(filmId)');
  const tryAt = src.lastIndexOf('try {', call);
  assert.ok(tryAt > src.indexOf('setFilmAvailability(') && tryAt < call, 'l\'appel est dans un try, après le changement');
  assert.match(src.slice(call, call + 300), /catch \((\w+)\) \{\s*console\.warn\('\[commandes\] avis non créés', \(\1 as Error\)\.message\);\s*\}/);
  assert.ok(src.indexOf('return NextResponse.json({ success: true })') > call, 'la route répond toujours 200');
});

test('ROUTES COMMANDES: un film ajouté par l\'administration passe ses demandes à added (markRequestsAdded)', () => {
  const src = read('app/api/admin/films/route.ts');
  assert.match(src, /import \{ markRequestsAdded \} from '@\/lib\/requests';/);
  const add = src.indexOf('await addFilmFromTmdb(');
  const mark = src.indexOf('markRequestsAdded(film.tmdb_id)');
  assert.ok(add > 0 && mark > add, 'après l\'ajout, par le tmdb_id du film ajouté');
  assert.match(src.slice(mark, mark + 200), /catch[\s\S]*console\.warn\('\[commandes\]/, 'son échec ne fait pas échouer l\'ajout');
});

test('ROUTES COMMANDES: POST valide le corps — tmdb_id entier strictement positif, titre non vide coupé à 200', () => {
  const src = read('app/api/requests/route.ts');
  assert.match(src, /MAX_TITLE_LENGTH\s*=\s*200/);
  assert.match(src, /Number\.isInteger\(tmdb_id\) \|\| tmdb_id <= 0/);
  assert.match(src, /\{ error: 'Film inconnu\.' \},\s*\{ status: 400 \}/);
  assert.match(src, /typeof title === 'string' \? title\.trim\(\)\.slice\(0, MAX_TITLE_LENGTH\) : ''/);
  assert.match(src, /if \(!cleanTitle\)[\s\S]{0,120}status: 400/);
  assert.match(src, /requestFilm\(user, \{ tmdbId: tmdb_id, title: cleanTitle,/);
  assert.match(src, /request\.json\(\)\.catch\(\(\) => null\)/, 'un corps illisible est un 400, pas un 500');
});

test('ROUTES COMMANDES: le client expose mine, order, lookup, acceptRequest, rejectRequest et le corps des erreurs', () => {
  const src = read('src/api/index.ts');
  for (const name of ['mine', 'order', 'lookup', 'acceptRequest', 'rejectRequest']) {
    assert.match(src, new RegExp(`async ${name}\\(`), `${name} absent`);
  }
  assert.match(src, /export interface ApiMyRequest/);
  assert.match(src, /requesters: number;[^}]*first_at: string;/);
  assert.match(src, /code\?: string;[^}]*filmId\?: number;/, 'ApiError sans code ni filmId');
  assert.match(src, /new ApiError\(response\.status, msg, errorData\)/);
});

test('PROCESS FILM: les demandeurs sont prévenus juste après la mise à disponibilité, sans faire échouer le traitement', () => {
  const src = read('lib/media/process-film.ts');
  const up = src.indexOf('UPDATE films SET is_available = 1');
  const call = src.indexOf('notifyRequestersOfFilm(filmId)');
  assert.ok(up > 0 && call > up, 'notifyRequestersOfFilm doit suivre la mise à disponibilité');
  assert.ok(call - up < 400, 'appel juste après la mise à disponibilité');
  assert.ok(src.slice(up, call).includes('try'), 'dans un try');
  assert.match(src.slice(call, call + 300), /catch[\s\S]*console\.warn\('\[commandes\] avis non créés'/);
  assert.match(src, /import \{ notifyRequestersOfFilm \} from '@\/lib\/requests'|from '\.\.\/requests'/);
});

test('MINITEL: commander gère already-mine (marqué commandé) et limit (message affiché), sans avaler', () => {
  const src = read('src/components/minitel/MinitelOverlay.tsx');
  assert.match(src, /code === 'already-mine'/);
  assert.match(src, /code === 'limit'/);
  assert.match(src, /already-mine'[\s\S]{0,160}setRequestedIds\(next\)/);
  assert.match(src, /code === 'limit'\) \{\s*setTmdbState\('limit'\)/);
  assert.doesNotMatch(src, /order\([\s\S]{0,300}\.catch\(\(\) => \{\}\)/, 'plus d\'avalement muet');
  assert.match(read('src/components/interior/MinitelScreen.tsx'), /tmdbState === 'limit'/);
});

