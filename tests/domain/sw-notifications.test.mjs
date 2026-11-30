import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')

// Extrait le texte complet de `function notificationTarget(data) { … }` (accolades équilibrées).
function extraireFonction(texte, signature) {
  const debut = texte.indexOf(signature)
  assert.ok(debut >= 0, `${signature} introuvable dans public/sw.js`)
  let profondeur = 0
  for (let i = texte.indexOf('{', debut); i < texte.length; i++) {
    if (texte[i] === '{') profondeur++
    else if (texte[i] === '}' && --profondeur === 0) return texte.slice(debut, i + 1)
  }
  throw new Error('accolades non équilibrées')
}

const notificationTarget = new Function(
  `${extraireFonction(source, 'function notificationTarget(data) {')}\nreturn notificationTarget`,
)()

test('cible du clic par sorte de notification', () => {
  assert.equal(notificationTarget({ kind: 'essai', filmId: null }), '/?borne')
  assert.equal(notificationTarget({ kind: 'commande-dispo', filmId: 42 }), '/?film=42')
  assert.equal(notificationTarget({ kind: 'commande-refusee', filmId: 5 }), '/?film=5')
  assert.equal(notificationTarget({ kind: 'reservation-prete', filmId: 9 }), '/?film=9')
  assert.equal(notificationTarget({ filmId: 7, action: 'castEnded' }), '/?castEnded=7')
  assert.equal(notificationTarget({ kind: 'cast-fin', filmId: 7 }), '/?castEnded=7')
  assert.equal(notificationTarget({ filmId: 7 }), '/?castEnded=7')
  assert.equal(notificationTarget({ kind: 'futur', filmId: 5 }), '/?film=5')
  assert.equal(notificationTarget({ kind: 'futur' }), '/?borne')
  assert.equal(notificationTarget({ kind: 'reservation-prete', filmId: null }), '/?borne')
  assert.equal(notificationTarget({}), '/')
  assert.equal(notificationTarget(undefined), '/')
})

test("l'icône et le badge pointent un fichier existant", () => {
  assert.ok(source.includes("icon: '/icons/icon-192.png'"))
  assert.ok(source.includes("badge: '/icons/icon-192.png'"))
  assert.ok(!source.includes("'/icon-192.png'"))
})

test('notificationclick : cible par notificationTarget, repli openWindow si navigate est rejeté', () => {
  const debut = source.indexOf("self.addEventListener('notificationclick'")
  assert.ok(debut >= 0)
  const corps = source.slice(debut)
  assert.ok(corps.includes('notificationTarget('))
  const nav = corps.indexOf('.navigate(')
  const repli = corps.indexOf('openWindow(', nav)
  assert.ok(nav > 0 && repli > nav, 'openWindow après navigate')
  assert.match(corps.slice(nav, repli), /catch/)
})
