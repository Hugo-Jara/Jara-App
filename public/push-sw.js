// Notificaciones al teléfono. El service worker de la app (vite-plugin-pwa)
// carga este archivo con importScripts (ver vite.config.js).
// El mensaje llega cifrado desde hugojara.cl/api/push: { titulo, cuerpo, url, etiqueta }.

self.addEventListener('push', (evento) => {
  let m = {};
  try { m = evento.data ? evento.data.json() : {}; } catch { m = { cuerpo: evento.data && evento.data.text() }; }
  const escudo = new URL('icon-192.png', self.registration.scope).href;
  evento.waitUntil(self.registration.showNotification(m.titulo || 'Jara App', {
    body: m.cuerpo || '',
    icon: escudo,
    badge: escudo,
    tag: m.etiqueta || undefined,
    renotify: Boolean(m.etiqueta),
    data: { url: m.url || '/' },
  }));
});

// Al tocarla, abre la app en la pantalla que corresponde (o la trae al frente).
self.addEventListener('notificationclick', (evento) => {
  evento.notification.close();
  const destino = new URL((evento.notification.data && evento.notification.data.url) || '/', self.registration.scope).href;
  evento.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const v of ventanas) {
      if (new URL(v.url).origin === self.location.origin && 'focus' in v) {
        await v.focus();
        if ('navigate' in v) await v.navigate(destino);
        return;
      }
    }
    await self.clients.openWindow(destino);
  })());
});
