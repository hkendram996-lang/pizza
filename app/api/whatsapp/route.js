import { after, NextResponse } from 'next/server';
import { admin } from '@/lib/supabaseAdmin';
import { responder, enviarMenu, limpiarRespuesta } from '@/lib/agent';
import { enviarTexto, enviarImagen, marcarLeido, firmaValida, mensajesEntrantes, usaKapso, whatsappConfigurado } from '@/lib/whatsapp';
import { bs } from '@/lib/format';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Meta llama a este GET una sola vez para verificar el webhook
export async function GET(req) {
  const p = new URL(req.url).searchParams;
  if (!usaKapso() && process.env.WHATSAPP_VERIFY_TOKEN && p.get('hub.mode') === 'subscribe' && p.get('hub.verify_token') === process.env.WHATSAPP_VERIFY_TOKEN) {
    return new Response(p.get('hub.challenge') || '', { status: 200 });
  }
  return new Response('Token inválido', { status: 403 });
}

// Cada mensaje que llega a tu número de WhatsApp entra por aquí
export async function POST(req) {
  const raw = Buffer.from(await req.arrayBuffer());
  if (!firmaValida(raw, req.headers)) {
    return new Response('Firma inválida', { status: 401 });
  }
  if (usaKapso() && !whatsappConfigurado()) {
    return new Response('WhatsApp no configurado', { status: 503 });
  }
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch {
    return new Response('JSON inválido', { status: 400 });
  }
  const mensajes = mensajesEntrantes(body);
  if (usaKapso() && mensajes.length) {
    // Kapso requiere acuse rápido. El agente continúa con el contexto del Worker.
    after(async () => {
      for (const { mensaje, nombre } of mensajes) {
        await procesar(mensaje, nombre).catch(error =>
          console.error('Error procesando mensaje de Kapso:', error.code || error.name));
      }
    });
  } else {
    await Promise.allSettled(mensajes.map(({ mensaje, nombre }) => procesar(mensaje, nombre)));
  }
  return NextResponse.json({ ok: true });
}

async function procesar(m, nombrePerfil) {
  const db = admin();
  const tel = m.from;

  // 1) Traducir el mensaje a texto
  let texto = '';
  let ubicacion = null;
  if (m.type === 'text') texto = m.text.body;
  else if (m.type === 'location') {
    ubicacion = { lat: m.location.latitude, lng: m.location.longitude };
    texto = '[Compartí mi ubicación' + (m.location.address ? ': ' + m.location.address : '') + ']';
  } else if (m.type === 'image') texto = '[Envié una imagen' + (m.image && m.image.caption ? ': ' + m.image.caption : '') + ' — posiblemente el comprobante de pago]';
  else if (m.type === 'audio') texto = '[Envié un audio. Aún no puedes escucharlo: pide amablemente que lo escriba]';
  else if (m.type === 'interactive') texto = (m.interactive.button_reply || m.interactive.list_reply || {}).title || '';
  else if (m.type === 'button') texto = m.button.text;
  else texto = '[Mensaje de tipo ' + m.type + ']';

  // 2) Guardar el mensaje (si ya existe, es un reintento de Meta: ignorar)
  const { error: dup } = await db.from('messages').insert({ telefono: tel, rol: 'cliente', texto, wa_id: m.id });
  if (dup?.code === '23505') return;
  if (dup) throw dup;
  marcarLeido(m.id).catch(() => {});

  // 3) Cliente (crear si es nuevo) y ubicación
  let { data: cliente } = await db.from('customers').select('*').eq('telefono', tel).maybeSingle();
  if (!cliente) {
    const { data } = await db.from('customers').insert({ telefono: tel, nombre: nombrePerfil || null }).select().single();
    cliente = data;
    if (!cliente) {
      const existente = await db.from('customers').select('*').eq('telefono', tel).maybeSingle();
      cliente = existente.data;
    }
  }
  if (!cliente) return;
  if (ubicacion) {
    const { data } = await db.from('customers').update(ubicacion).eq('id', cliente.id).select().single();
    cliente = data;
  }

  // 4) Si una persona está atendiendo o el agente está apagado, no responder
  const { data: settings } = await db.from('settings').select('agente_activo').eq('id', 1).single();
  if (!cliente || cliente.escalado || settings?.agente_activo === false) return;
  if (usaKapso() && settings?.agente_activo !== true) return;

  // 5) Respuesta del agente
  let r;
  try {
    r = await responder(cliente);
  } catch (e) {
    console.error('Error del agente:', e);
    r = { texto: 'Disculpa, tuve un problema técnico 🙏 En un momento te atiende una persona del local.' };
    await db.from('customers').update({ escalado: true, escalado_motivo: 'Error técnico del agente' }).eq('id', cliente.id);
  }
  // Seguro: nunca mandar al cliente notas del sistema tipo "[… enviado] …"
  r.texto = limpiarRespuesta(r.texto);
  if (r.enviarMenu) {
    // Un solo mensaje: la respuesta del agente con el botón del menú
    const enviado = await enviarMenu(tel, r.texto);
    if (enviado.agente) await db.from('messages').insert({ telefono: tel, rol: 'agente', texto: r.texto });
    if (enviado.sistema) await db.from('messages').insert({ telefono: tel, rol: 'sistema', texto: enviado.sistema });
  } else if (r.texto && await enviarTexto(tel, r.texto)) {
    await db.from('messages').insert({ telefono: tel, rol: 'agente', texto: r.texto });
  }
  if (r.enviarQR && r.settings && r.settings.qr_imagen_url) {
    const caption = `QR de pago · Pedido #${r.enviarQR.id} · Total ${bs(r.enviarQR.total)}`;
    if (await enviarImagen(tel, r.settings.qr_imagen_url, caption)) {
      await db.from('messages').insert({ telefono: tel, rol: 'sistema', texto: '[Imagen del QR enviada] ' + caption });
    }
  }
}
