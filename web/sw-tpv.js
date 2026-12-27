/**
 * SW TPV: pass-through. Sin sondeo de versión (el HTML ya hace poll lento).
 * Evita gastar cuota CDN Hobby.
 */
const SW_VERSION = '2026-12-27-tpv-gestion-usuarios-sebas'

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        await self.clients.claim()
      } catch {}
      try {
        const clients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        })
        for (const client of clients) {
          client.postMessage?.({
            type: 'tpv-sw-updated',
            required: SW_VERSION,
            message: 'Actualiza para seguir',
          })
        }
      } catch {}
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  event.respondWith(fetch(event.request))
})

self.addEventListener('message', (event) => {
  if (event?.data?.type === 'skip-waiting') {
    self.skipWaiting()
  }
})
