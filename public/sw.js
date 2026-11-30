// Service Worker — cache-first pour les assets 3D immuables, network-only pour
// tout le reste (catalogue, posters, auth, locations…).
//
// Les posters sont servis par /api/poster avec un Cache-Control max-age=2592000
// immutable : le cache HTTP du navigateur suffit, les dupliquer ici coûtait
// ~58 Mo sur mobile.
//
// ⚠️ BUMPER VERSION À CHAQUE MODIFICATION D'UN ASSET 3D (/models, /textures,
// /basis). Ces URLs ne sont pas content-hashées : sans bump, un visiteur déjà
// venu garde l'ancien fichier indéfiniment. La sélection cache-first se fait par
// chemin, donc tous les GLB et toutes les textures sont concernés, pas seulement
// PRECACHE_URLS. L'`activate` supprime les caches dont le nom ne correspond pas.
//
// Le catalogue, lui, est network-only : c'est de la donnée mutable, sa fraîcheur
// est pilotée par le Cache-Control des routes (voir app/api/films/*).
const VERSION = 'v7'
const CACHE_NAME = `zone-club-${VERSION}`

// Assets to pre-cache on install (critical path)
const PRECACHE_URLS = [
  '/textures/env/indoor_night.hdr',
  '/models/shelf.glb',
  '/models/vhs_cassette_tape.glb',
  '/basis/basis_transcoder.wasm',
  '/textures/wall/color.ktx2',
  '/textures/wall/normal.ktx2',
  '/textures/wall/roughness.ktx2',
  '/textures/wall/ao.ktx2',
  '/textures/wood/color.ktx2',
  '/textures/wood/normal.ktx2',
  '/textures/wood/roughness.ktx2',
  '/textures/storefront/color.ktx2',
  '/textures/storefront/normal.ktx2',
  '/textures/storefront/roughness.ktx2',
  '/textures/storefront/ao.ktx2',
  '/textures/floor/color.ktx2',
  '/textures/floor/normal.ktx2',
  '/textures/floor/roughness.ktx2',
]

// URL patterns and their caching strategies
function getStrategy(url) {
  const path = new URL(url).pathname

  // Immutable 3D assets — cache-first (never changes between deploys)
  if (
    path.startsWith('/models/') ||
    path.startsWith('/textures/') ||
    path.startsWith('/basis/') ||
    path.endsWith('.glb') ||
    path.endsWith('.ktx2') ||
    path.endsWith('.hdr') ||
    path.endsWith('.wasm')
  ) {
    return 'cache-first'
  }

  // Next.js static bundles — cache-first (content-hashed filenames = immutable)
  if (path.startsWith('/_next/static/')) {
    return 'cache-first'
  }

  // Tout le reste — catalogue, proxy poster, auth, locations, critiques, admin.
  // Le catalogue compris : c'est de la donnée mutable, son cache est celui du
  // navigateur, piloté par le Cache-Control des routes (voir l'en-tête de ce
  // fichier).
  return 'network-only'
}

// Install: pre-cache critical assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(PRECACHE_URLS).catch(() => {
        // Non-fatal: some assets may not exist yet in dev
      })
    )
  )
  self.skipWaiting()
})

// Activate: clean up old cache versions
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  )
  self.clients.claim()
})

// Fetch: apply strategy based on URL
self.addEventListener('fetch', (event) => {
  const { request } = event

  // Only handle GET requests
  if (request.method !== 'GET') return

  const strategy = getStrategy(request.url)

  if (strategy === 'network-only') return // let browser handle normally

  if (strategy === 'cache-first') {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached
          return fetch(request).then((response) => {
            if (response.ok) {
              cache.put(request, response.clone())
            }
            return response
          })
        })
      )
    )
    return
  }
})

// ===== Push Notifications (Chromecast film ended) =====
self.addEventListener('push', (event) => {
  if (!event.data) return

  let payload
  try {
    payload = event.data.json()
  } catch {
    payload = { title: 'Zone Club', body: event.data.text() }
  }

  const title = payload.title || 'Zone Club'
  const options = {
    body: payload.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: payload.data || {},
    vibrate: [200, 100, 200],
  }

  event.waitUntil(self.registration.showNotification(title, options))
})

// Cible du clic selon la sorte de notification (texte autonome : le test
// tests/domain/sw-notifications.test.mjs l'extrait et l'évalue seul).
//  - kind présent et ≠ 'cast-fin' (essai, commande-*, reservation-prete, futur…)
//    → fiche du film (?film=<id>) si filmId, sinon la borne (?borne) : on n'en sort pas
//  - Cast (kind 'cast-fin', action 'castEnded', ou ancien payload sans kind
//    avec un filmId)                            → ?castEnded=<id>
function notificationTarget(data) {
  const d = data || {}
  const filmId = d.filmId
  // Sorte connue ou future, hors Cast : fiche du film si on en a un, sinon la borne elle-même.
  if (d.kind && d.kind !== 'cast-fin') return filmId ? `/?film=${filmId}` : '/?borne'
  // Cast : kind 'cast-fin', ou ancien payload sans kind (action 'castEnded' ou rien).
  return filmId ? `/?castEnded=${filmId}` : '/'
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()

  const targetUrl = notificationTarget(event.notification.data)

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // Focus existing tab if available
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          client.focus()
          // navigate() est rejeté sur un onglet que ce worker ne contrôle pas : on ouvre alors une fenêtre.
          return client.navigate(targetUrl).catch(() => self.clients.openWindow(targetUrl))
        }
      }
      // No existing tab — open new window
      return self.clients.openWindow(targetUrl)
    })
  )
})
