// Nunca guardar pedidos, sesiones ni respuestas del servidor en la caché.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (event) => {
  if (event.request.mode === 'navigate' && new URL(event.request.url).pathname === '/equipo')
    event.respondWith(
      fetch(event.request).catch(
        () =>
          new Response(
            '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pedidos</title><style>body{padding:10%;font:18px system-ui;color:#153329}a{color:#b34712}</style><h1>Sin conexión</h1><p>Reconectate para ver los pedidos actualizados.</p><a href="/equipo">Volver a intentar</a></html>',
            { headers: { 'Content-Type': 'text/html;charset=utf-8' } },
          ),
      ),
    )
})
self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification('Nuevo pedido', {
      body: 'Tocá para ver los pedidos de cocina y salón.',
      icon: '/equipo192.png',
      vibrate: [150, 70, 150],
    }),
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    (async () => {
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const tab of tabs)
        if (new URL(tab.url).pathname === '/equipo') {
          tab.postMessage('reload')
          return tab.focus()
        }
      return self.clients.openWindow('/equipo')
    })(),
  )
})
