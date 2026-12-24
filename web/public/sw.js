// Lets the app open without a network, and shows wicket alerts. The saved score itself is kept by the page.
// shortcut: files from old releases stay cached, clear them by renaming CACHE if that ever takes much space.
const CACHE = 'krikbuzz-1'

async function saveApp() {
  const cache = await caches.open(CACHE)
  const page = await fetch('/')
  const files = (await page.clone().text()).match(/\/assets\/[^"]+/g) ?? []
  const styles = await Promise.all(files.filter((file) => file.endsWith('.css')).map(async (file) => (await fetch(file)).text()))
  const fonts = styles.join().match(/\/assets\/[\w.-]+\.woff2/g) ?? []
  await cache.addAll([...files, ...fonts, '/ball.svg', '/icon-192.png', '/manifest.webmanifest'])
  await cache.put('/', page)
}

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(saveApp())
})
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

async function fetchAndSave(request, key = request) {
  const response = await fetch(request)
  if (response.ok) await (await caches.open(CACHE)).put(key, response.clone())
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return
  if (request.mode === 'navigate') {
    // The newest page if there is a network, so a new release shows up straight away.
    if (url.pathname === '/') event.respondWith(fetchAndSave(request, '/').catch(() => caches.match('/')))
  } else if (url.pathname.startsWith('/assets/')) {
    // These file names change whenever their content does.
    event.respondWith(caches.match(request).then((saved) => saved ?? fetchAndSave(request)))
  } else {
    event.respondWith(fetchAndSave(request).catch(async () => (await caches.match(request)) ?? Response.error()))
  }
})

self.addEventListener('push', (event) => {
  const { title, body } = event.data.json()
  // The same tag replaces the last alert instead of piling up.
  event.waitUntil(self.registration.showNotification(title, { body, tag: 'wicket', renotify: true, icon: '/icon-192.png' }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((pages) => (pages[0] ? pages[0].focus() : self.clients.openWindow('/'))),
  )
})
