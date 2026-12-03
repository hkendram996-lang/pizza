import { buildPushPayload } from '@block65/webcrypto-web-push';

export function pilotoReparto() {
  if (process.env.REPARTO_PILOTO !== 'true') return null;
  const pago = Number(process.env.REPARTO_PAGO_BS);
  const ids = (process.env.REPARTO_REPARTIDORES || '').split(',')
    .map(Number).filter(id => Number.isSafeInteger(id) && id > 0);
  const { REPARTO_PUSH_PUBLICA: publicKey, REPARTO_PUSH_PRIVADA: privateKey, REPARTO_PUSH_CONTACTO: subject } = process.env;
  if (!Number.isFinite(pago) || pago <= 0 || pago >= 100000000 || !ids.length || !publicKey || !privateKey || !subject) return null;
  return { pago, ids, vapid: { publicKey, privateKey, subject } };
}

export function suscripcionValida(subscription) {
  try {
    const url = new URL(subscription.endpoint);
    const host = url.hostname;
    const permitido = host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com'
      || host === 'web.push.apple.com' || host.endsWith('.push.apple.com');
    const clave = /^[A-Za-z0-9_-]+$/;
    return url.protocol === 'https:' && permitido && !url.port && !url.username && !url.password
      && !url.hash && subscription.endpoint.length <= 2048
      && subscription.keys?.p256dh?.length === 87 && clave.test(subscription.keys.p256dh)
      && subscription.keys?.auth?.length === 22 && clave.test(subscription.keys.auth);
  } catch {
    return false;
  }
}

export async function avisarOferta(db, piloto, pedido) {
  const { data: libres, error: errorRiders } = await db.from('riders').select('id')
    .in('id', piloto.ids).eq('activo', true).eq('estado', 'libre');
  if (errorRiders) throw errorRiders;
  if (!libres.length) return;
  const { data: destinos, error } = await db.from('reparto_push').select('endpoint, subscription')
    .in('rider_id', libres.map(r => r.id));
  if (error) throw error;
  const ttl = Math.floor((Date.parse(pedido.oferta_reparto_hasta) - Date.now()) / 1000);
  if (ttl <= 0) return;
  await Promise.allSettled(destinos.filter(d => suscripcionValida(d.subscription)).map(async destino => {
    const payload = await buildPushPayload({
      data: JSON.stringify({ titulo: 'Nuevo reparto Manechi', texto: `Pedido #${pedido.id} · Bs ${piloto.pago}`, pedido: pedido.id }),
      options: { ttl, urgency: 'high' }
    }, destino.subscription, piloto.vapid);
    const res = await fetch(destino.subscription.endpoint, { ...payload, redirect: 'error', signal: AbortSignal.timeout(5000) });
    if ([404, 410].includes(res.status)) {
      await db.from('reparto_push').delete().eq('endpoint', destino.endpoint);
    } else if (!res.ok) {
      console.warn('Push de reparto no aceptado:', res.status);
    }
  }));
}
