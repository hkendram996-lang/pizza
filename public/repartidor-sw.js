self.addEventListener('push', event => {
  const aviso = event.data?.json() || {};
  event.waitUntil(self.registration.showNotification(aviso.titulo || 'Manechi', {
    body: aviso.texto || 'Abrí Repartidor para ver la oferta.',
    tag: 'reparto-' + (aviso.pedido || 'nuevo'),
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const paginas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const repartidor = paginas.find(p => new URL(p.url).pathname === '/repartidor');
    if (repartidor) return repartidor.focus();
    return self.clients.openWindow('/repartidor');
  })());
});
