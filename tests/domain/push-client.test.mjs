import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

// Abonnement aux notifications dans le navigateur (src/utils/push-client.ts). pushState vit dans un fichier sans
// import (push-state.ts) pour se charger tel quel sous node ; push-client.ts le ré-exporte.
const { pushState } = await import('../../src/utils/push-state.ts');

const base = {
  hasKey: true, hasServiceWorker: true, hasPushManager: true, isIos: false, standalone: false,
  permission: 'default', subscribed: false,
};

test('PUSH: états', () => {
  const cas = [
    [{ hasKey: false }, 'indisponible'],
    [{ hasKey: false, isIos: true, standalone: false }, 'indisponible'],
    [{ isIos: true, standalone: false }, 'ecran-accueil'],
    [{ isIos: true, standalone: true }, 'desactivees'],
    [{ hasServiceWorker: false }, 'non-pris-en-charge'],
    [{ hasPushManager: false }, 'non-pris-en-charge'],
    [{ isIos: true, standalone: false, hasPushManager: false }, 'ecran-accueil'],
    [{ permission: 'denied' }, 'refusees'],
    [{ permission: 'denied', subscribed: true }, 'refusees'],
    [{ permission: 'granted', subscribed: true }, 'activees'],
    [{ permission: 'granted', subscribed: false }, 'desactivees'],
    [{ permission: 'default', subscribed: true }, 'desactivees'],
    [{}, 'desactivees'],
  ];
  for (const [delta, attendu] of cas) {
    assert.equal(pushState({ ...base, ...delta }), attendu, JSON.stringify(delta));
  }
});

function sources(dir) {
  const out = [];
  for (const nom of readdirSync(dir)) {
    const p = path.join(dir, nom);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.(ts|tsx)$/.test(nom)) out.push(p);
  }
  return out;
}

test('PUSH: aucune demande de permission hors enablePush', () => {
  const fichiers = sources('src').filter(f => readFileSync(f, 'utf8').includes('requestPermission'));
  assert.deepEqual(fichiers, ['src/utils/push-client.ts']);
  const src = readFileSync('src/utils/push-client.ts', 'utf8');
  assert.equal(src.split('requestPermission').length - 1, 1);
  const debut = src.indexOf('export async function enablePush');
  const fin = src.indexOf('export async function', debut + 1);
  const corps = src.slice(debut, fin === -1 ? undefined : fin);
  assert.ok(corps.includes('requestPermission'));
});

test('PUSH: la déconnexion désabonne avant la requête de déconnexion', () => {
  const src = readFileSync('src/store/index.ts', 'utf8');
  const a = src.indexOf('await detachPushForLogout()');
  const b = src.indexOf('await api.auth.logout()');
  assert.ok(a > 0 && b > 0 && a < b);
  assert.ok(src.indexOf('get().castLoggedOut()') < a);
});

test('PUSH: réabonnement à chaque compte connecté', () => {
  const src = readFileSync('src/App.tsx', 'utf8');
  assert.match(src, /useStore\(state => state\.authUser\?\.id\)/);
  assert.match(src, /void resyncPush\(\)/);
  assert.match(src, /\[authUserId\]/);
});

test("PUSH: un échec d'envoi au serveur défait l'abonnement du navigateur", () => {
  const src = readFileSync('src/utils/push-client.ts', 'utf8');
  const debut = src.indexOf('export async function enablePush');
  const corps = src.slice(debut, src.indexOf('export async function', debut + 1));
  const envoi = corps.indexOf('await pushSubscribe.subscribe(');
  const catchEnvoi = corps.indexOf('catch', envoi);
  const defait = corps.indexOf('subscription.unsubscribe()', catchEnvoi);
  const rend = corps.indexOf("return 'desactivees'", defait);
  assert.ok(envoi > 0 && catchEnvoi > envoi && defait > catchEnvoi && rend > defait);
});

test("PUSH: enablePush attend le service worker (ready) derrière une garde !reg.active, avec un délai", () => {
  const src = readFileSync('src/utils/push-client.ts', 'utf8');
  const debut = src.indexOf('export async function enablePush');
  const corps = src.slice(debut, src.indexOf('export async function', debut + 1));
  const garde = corps.indexOf('!reg.active');
  const ready = corps.indexOf('serviceWorker.ready');
  const subscribe = corps.indexOf('pushManager.subscribe(');
  assert.ok(garde > 0 && ready > garde && subscribe > ready, 'ready derrière la garde, avant subscribe');
  assert.equal(corps.split('serviceWorker.ready').length - 1, 1);
  assert.match(corps, /Promise\.race\(/);
  assert.match(corps, /15_?000/);
});

test("PUSH: une déconnexion qui échoue (réseau) réabonne l'appareil avant de rendre false", () => {
  const src = readFileSync('src/store/index.ts', 'utf8');
  assert.match(src, /import \{ detachPushForLogout, resyncPush \} from '..\/utils\/push-client'/);
  const a = src.indexOf('await api.auth.logout()');
  const b = src.indexOf('void resyncPush()', a);
  const c = src.indexOf('return false', b);
  assert.ok(a > 0 && b > a && c > b && c - b < 80);
});
