import crypto from 'node:crypto';

export const usaKapso = () => process.env.WHATSAPP_PROVIDER === 'kapso';

export function telefonoPermitido(telefono) {
  if (!usaKapso()) return true;
  if (process.env.KAPSO_ACTIVACION_PUBLICA === 'true') return true;
  return Boolean(telefono) && (process.env.KAPSO_TELEFONOS_PRUEBA || '')
    .split(',').map(numero => numero.trim().replace(/^\+/, '')).includes(telefono.replace(/^\+/, ''));
}

export function whatsappConfigurado() {
  return Boolean(usaKapso()
    ? process.env.KAPSO_PHONE_NUMBER_ID && process.env.KAPSO_API_KEY
    : process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_TOKEN);
}

async function enviar(payload) {
  if (!whatsappConfigurado() || (payload.to && !telefonoPermitido(payload.to))) return false;

  const kapso = usaKapso();
  const api = kapso ? 'https://api.kapso.ai/meta/whatsapp/v23.0' : 'https://graph.facebook.com/v21.0';
  const phoneId = kapso ? process.env.KAPSO_PHONE_NUMBER_ID : process.env.WHATSAPP_PHONE_NUMBER_ID;
  const auth = kapso
    ? { 'X-API-Key': process.env.KAPSO_API_KEY }
    : { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` };
  const res = await fetch(`${api}/${encodeURIComponent(phoneId)}/messages`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', ...payload })
  });
  if (!res.ok) {
    console.error('Error enviando WhatsApp:', res.status);
    return false;
  }
  return true;
}

export const enviarTexto = (to, body) =>
  enviar({ to, type: 'text', text: { body: body.slice(0, 4000), preview_url: true } });

// Mensaje de sesión con botón que abre un link (no necesita plantilla)
export const enviarBotonLink = (to, body, boton, url) =>
  enviar({
    to, type: 'interactive',
    interactive: { type: 'cta_url', body: { text: body.slice(0, 1024) }, action: { name: 'cta_url', parameters: { display_text: boton.slice(0, 20), url } } }
  });

export const enviarImagen = (to, link, caption) =>
  enviar({ to, type: 'image', image: { link, caption } });

export const marcarLeido = messageId =>
  enviar({ status: 'read', message_id: messageId });

export function firmaValida(rawBody, headers) {
  const kapso = usaKapso();
  const secret = kapso ? process.env.KAPSO_WEBHOOK_SECRET : process.env.WHATSAPP_APP_SECRET;
  const firma = headers.get(kapso ? 'x-webhook-signature' : 'x-hub-signature-256');
  if (!secret || !firma) return false;

  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const esperado = Buffer.from(kapso ? digest : 'sha256=' + digest);
  const recibido = Buffer.from(firma);
  return esperado.length === recibido.length && crypto.timingSafeEqual(esperado, recibido);
}

export function mensajesEntrantes(body) {
  const mensajes = [];
  const kapso = usaKapso();
  const phoneId = kapso ? process.env.KAPSO_PHONE_NUMBER_ID : process.env.WHATSAPP_PHONE_NUMBER_ID;
  for (const entry of body?.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      if (change.field !== 'messages') continue;
      if (kapso && (!phoneId || value.metadata?.phone_number_id !== phoneId)) continue;
      for (const mensaje of value.messages || []) {
        if (!mensaje.id || !/^\d+$/.test(mensaje.from || '') || !telefonoPermitido(mensaje.from)) continue;
        if (mensaje.kapso?.direction === 'outbound' || mensaje.type === 'reaction') continue;
        const contacto = (value.contacts || []).find(c => c.wa_id === mensaje.from);
        mensajes.push({ mensaje, nombre: contacto?.profile?.name });
      }
    }
  }
  return mensajes;
}
