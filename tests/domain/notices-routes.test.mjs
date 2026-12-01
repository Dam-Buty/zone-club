import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const ROUTES = [
  'app/api/me/notices/route.ts',
  'app/api/me/notices/[id]/seen/route.ts',
];

test('ROUTES AVIS: chaque route vérifie la session', () => {
  for (const p of ROUTES) {
    const src = read(p);
    assert.match(src, /getUserFromSession\(/, `${p} : session non lue`);
    assert.match(src, /status:\s*401/, `${p} : pas de 401`);
  }
});

test('ROUTES AVIS: le client expose getNotices et markNoticeSeen', () => {
  const src = read('src/api/index.ts');
  for (const name of ['getNotices', 'markNoticeSeen']) {
    assert.match(src, new RegExp(`async ${name}\\(`), `${name} absent`);
  }
  assert.match(src, /export interface ApiNotice/);
});

// Décision du 30/11/2026 : on ne dépend de personne — ni Web Push, ni clés VAPID, ni essai de notification.
test("AVIS: plus rien ne passe par les serveurs de notification d'un tiers", () => {
  for (const p of ['lib/push.ts', 'app/api/push-subscribe/route.ts', 'app/api/me/notices/test/route.ts', 'src/utils/push-client.ts', 'src/utils/push-state.ts']) {
    assert.ok(!existsSync(resolve(root, p)), `${p} existe encore`);
  }
  const pkg = JSON.parse(read('package.json'));
  assert.ok(!pkg.dependencies?.['web-push'] && !pkg.devDependencies?.['@types/web-push'], 'dépendance web-push');
  assert.doesNotMatch(read('src/api/index.ts'), /pushSubscribe|sendTestNotice|push-subscribe/);
  assert.doesNotMatch(read('lib/notices.ts'), /sendPushNotification|from "\.\/push"|sent:/);
  assert.doesNotMatch(read('public/sw.js'), /addEventListener\('push'|notificationclick/);
  assert.doesNotMatch(read('instrumentation.ts'), /VAPID|lib\/push/);
  assert.doesNotMatch(read('.env.example'), /VAPID/);
});
