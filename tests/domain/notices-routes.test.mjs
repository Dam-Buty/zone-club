import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const ROUTES = [
  'app/api/me/notices/route.ts',
  'app/api/me/notices/[id]/seen/route.ts',
  'app/api/me/notices/test/route.ts',
];

test('ROUTES AVIS: chaque route vérifie la session', () => {
  for (const p of [...ROUTES, 'app/api/push-subscribe/route.ts']) {
    const src = read(p);
    assert.match(src, /getUserFromSession\(/, `${p} : session non lue`);
    assert.match(src, /status:\s*401/, `${p} : pas de 401`);
  }
  const push = read('app/api/push-subscribe/route.ts');
  assert.equal((push.match(/getUserFromSession\(/g) || []).length, 2, 'POST et DELETE vérifient la session');
});

test("ROUTES AVIS: l'essai est limité à un par minute", () => {
  const src = read('app/api/me/notices/test/route.ts');
  assert.match(src, /checkRateLimit\(/);
  assert.match(src, /60_000/);
  assert.match(src, /Un essai par minute\./);
  assert.match(src, /status:\s*429/);
});

test("ROUTES AVIS: l'essai rend le nombre d'envois réussis", () => {
  assert.match(read('app/api/me/notices/test/route.ts'), /\{ ok: true, sent \}/);
  assert.match(read('src/api/index.ts'), /sendTestNotice\(\): Promise<\{ ok: boolean; sent: number \}>/);
  assert.match(read('lib/push.ts'), /Promise<number>/);
  assert.match(read('lib/push.ts'), /\[push\] envoi refusé/);
  assert.match(read('lib/push.ts'), /\[push\] clés VAPID absentes : aucune notification ne partira/);
  assert.match(read('instrumentation.ts'), /warnIfVapidMissing\(\)/);
  const env = read('.env.example');
  for (const k of ['VAPID_PUBLIC_KEY=', 'VAPID_PRIVATE_KEY=', 'NEXT_PUBLIC_VAPID_PUBLIC_KEY=', 'VAPID_SUBJECT=']) assert.ok(env.includes(k), k);
});

test('ROUTES AVIS: le désabonnement passe par removePushSubscription', () => {
  const src = read('app/api/push-subscribe/route.ts');
  assert.match(src, /export async function DELETE/);
  assert.match(src, /removePushSubscription\(/);
});

test('ROUTES AVIS: le client expose getNotices, markNoticeSeen, sendTestNotice, unsubscribe', () => {
  const src = read('src/api/index.ts');
  for (const name of ['getNotices', 'markNoticeSeen', 'sendTestNotice', 'unsubscribe']) {
    assert.match(src, new RegExp(`async ${name}\\(`), `${name} absent`);
  }
  assert.match(src, /export interface ApiNotice/);
});
