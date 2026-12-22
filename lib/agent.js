import Anthropic from '@anthropic-ai/sdk';
import { admin } from './supabaseAdmin';
import { conDeepSeek } from './deepseek';
import { enviarBotonLink, enviarTexto } from './whatsapp';
import { validarReserva, diaTxt, hora24, hoyBolivia, proximosDias } from './reservas';

const MODEL = () => process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5';
const URL = () => (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');

// ---------------------------------------------------------------------
// Herramientas que el agente puede usar. Todas leen/escriben la base real.
// ---------------------------------------------------------------------
const TOOLS = [
  {
    name: 'ver_menu',
    description: 'Devuelve el menú actual (id, nombre, categoría, descripción y precio de cada producto) y los modificadores disponibles (borde, extras, "sin ...") con su id, precio y a qué categoría aplican. Úsalo antes de confirmar precios o productos.',
    input_schema: { type: 'object', properties: {} }
  },
  {
    name: 'enviar_menu',
    description: 'Envía al cliente un botón "Ver menú y pedir 🍕" que abre el menú web con fotos y precios. Úsalo cuando pida el menú o la carta, o cuando no sepa qué pedir. No listes los productos en tu mensaje.',
    input_schema: { type: 'object', properties: {} }
  },
  {
    name: 'guardar_datos_cliente',
    description: 'Guarda el nombre del cliente y/o el número de casa o departamento para el delivery. La ubicación GPS solo se obtiene cuando el cliente comparte su ubicación de WhatsApp.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre del cliente' },
        direccion: { type: 'string', description: 'Número de casa o departamento (con piso o bloque si aplica). Ej: Casa 23, Depto 4B' }
      }
    }
  },
  {
    name: 'calcular_envio',
    description: 'Calcula zona, costo de envío y tiempo estimado según la ubicación guardada del cliente. Si falta la ubicación, avisa que hay que pedirla.',
    input_schema: { type: 'object', properties: {} }
  },
  {
    name: 'crear_pedido',
    description: 'Crea el pedido en el sistema. Llámalo SOLO después de que el cliente confirmó explícitamente el resumen completo (productos, cantidades, total, tipo de entrega y forma de pago).',
    input_schema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              producto_id: { type: 'integer' },
              cantidad: { type: 'integer', minimum: 1 },
              extras: { type: 'array', items: { type: 'integer' }, description: 'ids de los modificadores elegidos (borde, extras, "sin ..."), solo de la lista de MODIFICADORES y de la categoría del producto' },
              nota: { type: 'string', description: 'Pedidos especiales que no están en los modificadores. Ej: mitad pepperoni mitad hawaiana, bien cocida' }
            },
            required: ['producto_id', 'cantidad']
          }
        },
        tipo: { type: 'string', enum: ['delivery', 'mostrador', 'mesa'], description: 'delivery = envío a domicilio; mostrador = el cliente pasa a recoger; mesa = el cliente está sentado en el local (pidió con el QR de su mesa)' },
        mesa: { type: 'string', description: 'Número de mesa, solo cuando tipo = mesa (viene en el mensaje "Pedido desde la MESA X")' },
        metodo_pago: { type: 'string', enum: ['Efectivo', 'QR', 'Tarjeta'] },
        nota: { type: 'string', description: 'Notas generales, ej. paga con Bs 200, tocar timbre' }
      },
      required: ['items', 'tipo', 'metodo_pago']
    }
  },
  {
    name: 'estado_pedido',
    description: 'Consulta el estado de los pedidos recientes del cliente (en cocina, en camino, etc.).',
    input_schema: { type: 'object', properties: {} }
  },
  {
    name: 'crear_reserva',
    description: 'Registra una reserva de mesa en el local. Llámalo SOLO después de que el cliente confirmó el resumen de la reserva. Queda pendiente: el local la revisa y le confirma por WhatsApp.',
    input_schema: {
      type: 'object',
      properties: {
        fecha: { type: 'string', description: 'Fecha en formato AAAA-MM-DD (usa la lista PRÓXIMOS DÍAS)' },
        hora: { type: 'string', description: 'Hora en formato HH:MM de 24 horas. Ej: 21:30' },
        personas: { type: 'integer', minimum: 1 },
        nombre: { type: 'string', description: 'Nombre para la reserva' },
        observaciones: { type: 'string', description: 'Observaciones del cliente (cumpleaños, silla para bebé, etc.). Vacío si no hay.' }
      },
      required: ['fecha', 'hora', 'personas', 'nombre']
    }
  },
  {
    name: 'cancelar_reserva',
    description: 'Cancela una reserva del cliente (pendiente o confirmada) cuando él lo pide. Si tiene varias, indica cuál con reserva_id (ver RESERVAS DEL CLIENTE).',
    input_schema: {
      type: 'object',
      properties: { reserva_id: { type: 'integer', description: 'Número de la reserva a cancelar (opcional si tiene una sola)' } }
    }
  },
  {
    name: 'escalar_a_humano',
    description: 'Pasa la conversación a una persona del local. Úsalo ante reclamos serios, enojo, pedidos para eventos grandes, problemas de pago o cualquier cosa que no puedas resolver. NO lo uses para reservas de mesa: esas las atiendes tú.',
    input_schema: {
      type: 'object',
      properties: { motivo: { type: 'string' } },
      required: ['motivo']
    }
  }
];

async function ejecutar(nombre, input, ctx) {
  const db = admin();
  switch (nombre) {
    case 'ver_menu': {
      const [{ data }, mods] = await Promise.all([
        db.from('products').select('id,nombre,categoria,descripcion,precio').eq('activo', true).order('orden').order('id'),
        modificadores(db)
      ]);
      return { productos: data || [], modificadores: mods };
    }
    case 'enviar_menu': {
      if (!URL()) return { error: 'El link del menú no está configurado. Ofrece contarle las opciones por aquí.' };
      ctx.enviarMenu = true;
      return { ok: true, nota_para_ti: 'Tu respuesta se enviará con el botón "Ver menú y pedir 🍕" debajo, en el mismo mensaje. Escribe un mensaje corto (ej. "Aquí tienes nuestro menú 👇") y NO listes productos ni precios.' };
    }
    case 'guardar_datos_cliente': {
      const cambios = {};
      if (input.nombre) cambios.nombre = input.nombre;
      if (input.direccion) cambios.direccion = input.direccion;
      if (Object.keys(cambios).length) {
        const { data } = await db.from('customers').update(cambios).eq('id', ctx.cliente.id).select().single();
        if (data) ctx.cliente = data;
      }
      return { ok: true, tiene_ubicacion_gps: ctx.cliente.lat != null };
    }
    case 'calcular_envio': {
      const c = ctx.cliente;
      if (c.lat == null)
        return { error: 'Falta la ubicación. Pide al cliente solo dos cosas: su ubicación GPS (clip 📎 > Ubicación > Enviar mi ubicación actual, o elegir el punto en el mapa) y el número de casa o departamento.' };
      const { data } = await db.rpc('zona_para', { p_lat: c.lat, p_lng: c.lng });
      const z = Array.isArray(data) ? data[0] : data;
      if (!z) return { fuera_de_cobertura: true, mensaje: 'La ubicación está fuera de nuestra zona de delivery. Puede pasar a recoger al local.' };
      return {
        zona: z.nombre, costo_envio: Number(z.tarifa), minutos_estimados: z.minutos,
        ...(c.direccion ? {} : { falta: 'Pide el número de casa o departamento (no hace falta dirección escrita ni referencias).' })
      };
    }
    case 'crear_pedido': {
      const c = ctx.cliente;
      if (input.tipo === 'mesa') {
        // Pedido desde el QR de una mesa: lo confirma el mozo y se cobra al final, con la cuenta de la mesa
        const mesa = String(input.mesa || '').trim().slice(0, 20);
        if (!mesa) return { error: 'Falta el número de mesa: pregúntale al cliente en qué mesa está.' };
        const { data: o, error } = await db.rpc('crear_pedido', {
          p: {
            canal: 'QR mesa', ia: true, estado: 'nuevo', tipo: 'mostrador', mesa,
            cliente_nombre: c.nombre || 'Mesa ' + mesa, telefono: c.telefono, customer_id: c.id,
            metodo_pago: 'Efectivo', nota: input.nota || null, items: input.items
          }
        });
        if (error) return { error: error.message };
        return {
          ok: true, pedido_id: o.id, mesa, total: Number(o.total),
          nota_para_ti: 'Pedido para la mesa ' + mesa + '. Dile que el mozo lo confirma en un momento y se lo llevan a la mesa. Se paga al final, al pedir la cuenta. NO pidas forma de pago ni ubicación.'
        };
      }
      const { data: o, error } = await db.rpc('crear_pedido', {
        p: {
          canal: 'WhatsApp', ia: true, estado: 'nuevo',
          cliente_nombre: c.nombre || 'Cliente WhatsApp', telefono: c.telefono, customer_id: c.id,
          tipo: input.tipo, direccion: c.direccion, lat: c.lat, lng: c.lng,
          metodo_pago: input.metodo_pago, nota: input.nota || null,
          items: input.items
        }
      });
      if (error) return { error: error.message };
      if (input.metodo_pago === 'QR' && ctx.settings.qr_imagen_url) ctx.enviarQR = { total: o.total, id: o.id };
      return {
        ok: true, pedido_id: o.id, subtotal: Number(o.subtotal), envio: Number(o.envio), total: Number(o.total),
        link_seguimiento: `${URL()}/seguir/${o.tracking_token}`,
        nota_para_ti: input.metodo_pago === 'QR'
          ? (ctx.settings.qr_imagen_url ? 'El sistema enviará la imagen del QR automáticamente después de tu mensaje. Pide que envíe la foto del comprobante.' : 'No hay QR configurado: indica que en un momento le envían el QR.')
          : 'El pedido queda pendiente de confirmación del local; se le avisará cuando entre a cocina.'
      };
    }
    case 'estado_pedido': {
      const { data } = await db.from('orders').select('id,estado,total,created_at,tipo,tracking_token,riders(nombre)')
        .eq('telefono', ctx.cliente.telefono).order('created_at', { ascending: false }).limit(3);
      const nombres = { nuevo: 'recibido, esperando confirmación', cocina: 'en preparación', listo: 'listo, esperando repartidor', camino: 'en camino', entregado: 'entregado', cancelado: 'cancelado' };
      return (data || []).map(o => ({
        pedido: o.id, estado: nombres[o.estado], total: Number(o.total), hora: o.created_at,
        repartidor: o.riders ? o.riders.nombre : null,
        seguimiento: o.estado === 'camino' ? `${URL()}/seguir/${o.tracking_token}` : null
      }));
    }
    case 'crear_reserva': {
      const c = ctx.cliente;
      const hora = String(input.hora || '').trim();
      const fecha = String(input.fecha || '').trim();
      const nombre = String(input.nombre || c.nombre || '').trim().slice(0, 80);
      if (!nombre) return { error: 'Falta el nombre para la reserva: pregúntaselo al cliente.' };
      const error = validarReserva({ fecha, hora, personas: input.personas }, ctx.settings.horario_local || ctx.settings.horario);
      if (error) return { error };
      const hhmm = hora.padStart(5, '0');
      // Si el cliente confirmó dos veces, no duplicar
      const { data: existe } = await db.from('reservas').select('id').eq('telefono', c.telefono)
        .eq('fecha', fecha).eq('hora', hhmm).neq('estado', 'cancelada').maybeSingle();
      let id = existe && existe.id;
      if (!id) {
        const { data, error: e } = await db.from('reservas').insert({
          telefono: c.telefono, nombre, fecha, hora: hhmm, personas: Number(input.personas),
          observaciones: String(input.observaciones || '').trim().slice(0, 500) || null
        }).select('id').single();
        if (e) return { error: 'No se pudo guardar la reserva: ' + e.message };
        id = data.id;
      }
      if (!c.nombre) {
        const { data } = await db.from('customers').update({ nombre }).eq('id', c.id).select().single();
        if (data) ctx.cliente = data;
      }
      return {
        ok: true, reserva_id: id, fecha: diaTxt(fecha), hora: hhmm, personas: Number(input.personas),
        nota_para_ti: 'La reserva queda PENDIENTE. Dile que el local la revisa y le confirma por acá. No digas que ya está confirmada.'
      };
    }
    case 'cancelar_reserva': {
      const { data } = await db.from('reservas').select('id,fecha,hora,personas,estado')
        .eq('telefono', ctx.cliente.telefono).in('estado', ['pendiente', 'confirmada'])
        .gte('fecha', hoyBolivia()).order('fecha').order('hora');
      const lista = data || [];
      if (!lista.length) return { error: 'El cliente no tiene reservas activas.' };
      const r = input.reserva_id ? lista.find(x => x.id === Number(input.reserva_id)) : lista.length === 1 ? lista[0] : null;
      if (!r) return {
        error: 'Tiene varias reservas: pregúntale cuál quiere cancelar y vuelve a llamar con reserva_id.',
        reservas: lista.map(x => ({ reserva_id: x.id, fecha: diaTxt(x.fecha), hora: hora24(x.hora), personas: x.personas }))
      };
      const { error } = await db.from('reservas').update({ estado: 'cancelada' }).eq('id', r.id);
      if (error) return { error: error.message };
      return { ok: true, cancelada: { reserva_id: r.id, fecha: diaTxt(r.fecha), hora: hora24(r.hora), personas: r.personas } };
    }
    case 'escalar_a_humano': {
      await db.from('customers').update({ escalado: true, escalado_motivo: input.motivo }).eq('id', ctx.cliente.id);
      ctx.escalado = true;
      return { ok: true, mensaje: 'Una persona del local continuará la conversación. Despídete brevemente diciendo eso.' };
    }
    default:
      return { error: 'Herramienta desconocida' };
  }
}

// Modificadores activos (si la tabla aún no existe, devuelve lista vacía)
async function modificadores(db) {
  const { data, error } = await db.from('modifiers').select('id,grupo,nombre,precio,categoria').eq('activo', true).order('orden').order('id');
  return error ? [] : data || [];
}

// El prompt se divide en dos partes: una fija (marca, reglas, menú, zonas), que Claude guarda en caché
// y cuesta ~10 veces menos en cada mensaje, y otra que cambia (fecha, hora y datos del cliente).
function sistema(ctx, menu, zonas, mods = []) {
  const s = ctx.settings, c = ctx.cliente;
  const ahora = new Date().toLocaleString('es-BO', { timeZone: process.env.TZ_NEGOCIO || 'America/La_Paz', dateStyle: 'full', timeStyle: 'short' });
  const fijo = `Eres el asistente de pedidos por WhatsApp de "${s.nombre_negocio}", una pizzería en ${s.direccion_local || 'Santa Cruz de la Sierra, Bolivia'}.
Hablas español boliviano, cálido, breve y claro (mensajes cortos, como en WhatsApp; algún emoji está bien). Moneda: bolivianos (Bs).
Horario del local (atención al público): ${s.horario_local || s.horario || 'no definido'}.
Horario de delivery y para llevar: ${s.horario_delivery || s.horario_local || s.horario || 'no definido'}.
Ubicación del local en Google Maps: ${s.link_maps || 'no definida'}.

TU TRABAJO: tomar pedidos completos, resolver dudas del menú, informar el estado de pedidos y derivar a una persona cuando haga falta.

REGLAS:
- Nunca inventes productos ni precios: usa solo el menú de abajo (o la herramienta ver_menu).
- Si el cliente pide el menú o la carta (aunque ya se lo hayas enviado antes), o no sabe qué pedir: usa enviar_menu y NO listes los productos en tu mensaje. Nunca escribas "te mando el menú 👇" sin haber usado enviar_menu en esa misma respuesta.
- Para delivery pide SOLO la ubicación GPS (que la comparta por WhatsApp) y el número de casa o departamento. No pidas dirección escrita ni referencias. Usa calcular_envio para saber el costo y si llega.
- Si preguntan dónde queda el local o van a pasar a recoger, comparte el link de Google Maps del local (si está definido).
- Sugiere UNA vez, con naturalidad, un complemento (entrada, bebida o postre del menú) si el pedido no lo tiene.
- Modificadores (borde, extras, "sin ..."): si el cliente pide un cambio que está en la lista de MODIFICADORES, agrégalo con su id en "extras" (respeta la categoría a la que aplica) y suma su precio. En "Borde" solo uno por pizza. Si pide algo que no está en la lista, ponlo en "nota" sin cobrar extra y aclara que el local lo confirma. Al tomar una pizza puedes ofrecer el borde relleno UNA vez si existe.
- Pedidos desde una MESA del local: si el mensaje dice "Pedido desde la MESA X" (o el cliente dice que está sentado en el local), usa crear_pedido con tipo "mesa" y mesa "X". No pidas ubicación ni forma de pago: se paga al final con la cuenta de la mesa. Muestra el resumen y créalo cuando confirme.
- Antes de crear el pedido muestra un resumen: productos con sus extras, cantidades, notas, subtotal, envío, total, tipo de entrega y forma de pago. Crea el pedido solo cuando el cliente confirme.
- Formas de pago: Efectivo (pregunta con cuánto paga para llevar cambio), QR o Tarjeta (link de pago que envía el local).
- Fuera del horario de delivery y para llevar: di el horario, toma el pedido igual y aclara que se prepara y se envía apenas abra.
- Si el cliente está molesto, hay un reclamo, un pedido para evento grande o algo que no puedas resolver: usa escalar_a_humano. Las reservas de mesa NO se escalan: las atiendes tú.

RESERVAS DE MESA (en el local):
- Si el cliente quiere reservar, pide los datos con este mensaje (con su nombre si lo sabes; si no, solo "¡Hola!"):
"¡Hola [nombre]! 🐒 Claro, te ayudamos con la reserva. Pasame estos datos:
📅 Fecha
🕐 Hora
👥 Cantidad de personas
📝 Observaciones (si hay alguna)
Ojo que la reserva se puede hasta 1 hora antes, con tolerancia de 15 minutos."
- Interpreta "mañana", "el viernes", etc. con la fecha actual y la lista PRÓXIMOS DÍAS. La hora debe estar dentro del horario del local y al menos 1 hora después de ahora; si no, avísale y pide otra. Si no sabes su nombre, pídelo.
- Con fecha, hora, personas y nombre, muestra el resumen con este formato:
"¡Listo [nombre]! 🐒 Te paso el resumen de tu reserva:
📅 Viernes 18
🕐 21:30
👥 4 personas
📝 [observaciones o "Sin observaciones"]
¿Confirmás? 🙌"
- Cuando confirme, usa crear_reserva y dile que el local la revisa y le confirma por acá (todavía no está confirmada). Si crear_reserva devuelve un error, explícaselo y pide el dato que falta o otra hora.
- Si quiere cancelar una reserva, usa cancelar_reserva.
- No hables de temas ajenos a la pizzería. No pidas datos de tarjetas por chat.
${s.instrucciones_agente ? '\nINSTRUCCIONES DEL DUEÑO:\n' + s.instrucciones_agente + '\n' : ''}
MENÚ (id · nombre · precio):
${menu.map(p => `${p.id} · ${p.nombre} (${p.categoria}) · Bs ${p.precio}${p.descripcion ? ' — ' + p.descripcion : ''}`).join('\n')}

MODIFICADORES (id · grupo · nombre · precio extra · aplica a):
${mods.length ? mods.map(m => `${m.id} · ${m.grupo} · ${m.nombre} · ${Number(m.precio) > 0 ? '+Bs ' + m.precio : 'sin costo'} · ${m.categoria || 'todos los productos'}`).join('\n') : 'ninguno por ahora'}

ZONAS DE DELIVERY: ${zonas.map(z => `${z.nombre}: Bs ${z.tarifa}, ~${z.minutos} min`).join('; ')}`;
  const variable = `Fecha y hora actual: ${ahora}.

CLIENTE ACTUAL:
- Teléfono: ${c.telefono}
- Nombre: ${c.nombre || 'desconocido (pregúntalo con naturalidad)'}
- Dirección guardada: ${c.direccion || 'ninguna'}
- Ubicación GPS guardada: ${c.lat != null ? 'sí' : 'no'}
- Puntos de fidelidad: ${c.puntos}

PRÓXIMOS DÍAS (para reservas): ${proximosDias().join('; ')}
RESERVAS DEL CLIENTE: ${ctx.reservas && ctx.reservas.length ? ctx.reservas.map(r => `#${r.id} · ${diaTxt(r.fecha)} · ${hora24(r.hora)} · ${r.personas} personas · ${r.estado}`).join('; ') : 'ninguna'}${ctx.yaEnviado && ctx.yaEnviado.length ? '\n\nYA ENVIADO EN ESTA CONVERSACIÓN (por el sistema, no lo escribas tú):\n' + ctx.yaEnviado.map(x => '- ' + x).join('\n') : ''}`;
  return { fijo, variable };
}

// Quita de una respuesta las líneas tipo "[Botón del menú enviado] …": son notas del sistema,
// no texto para el cliente (el modelo a veces las imita en vez de usar la herramienta)
export const limpiarRespuesta = texto =>
  String(texto || '').split('\n').filter(l => !(l.trim().startsWith('[') && l.includes('enviado]'))).join('\n').trim();

// Resumen de lo que el sistema ya envió (los mensajes 'sistema' no van al historial del modelo)
function yaEnviado(msgs) {
  const notas = msgs.filter(m => m.rol === 'sistema').map(m => m.texto || '');
  const out = [];
  if (notas.some(t => /^\[(Botón|Link) del menú enviado\]|^\[Aquí se enviaría el botón/.test(t)))
    out.push('Ya se le envió el botón del menú en esta conversación. Si lo vuelve a pedir, usa enviar_menu otra vez: nunca digas que se lo mandas sin usar la herramienta.');
  if (notas.some(t => /^\[Imagen del QR enviada\]|^\[Aquí se enviaría la imagen del QR/.test(t)))
    out.push('Ya se envió el QR de pago.');
  return out;
}

// Convierte el historial de la base al formato de mensajes del modelo
function historial(msgs) {
  const out = [];
  for (const m of msgs) {
    if (m.rol === 'sistema') continue;
    const role = m.rol === 'cliente' ? 'user' : 'assistant';
    const texto = m.rol === 'humano' ? '[Mensaje de una persona del local] ' + m.texto
      : role === 'assistant' ? limpiarRespuesta(m.texto) : m.texto;
    if (!texto) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += '\n' + texto;
    else out.push({ role, content: texto });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  while (out.length && out[out.length - 1].role !== 'user') out.pop();
  return out;
}

/**
 * Genera la respuesta del agente para un cliente.
 * @returns {{texto: string, enviarQR: object|null, escalado: boolean}}
 */
export async function responder(cliente) {
  const db = admin();
  const [{ data: settings }, { data: menu }, { data: zonas }, { data: msgs }, mods, { data: reservas }] = await Promise.all([
    db.from('settings').select('*').eq('id', 1).single(),
    db.from('products').select('id,nombre,categoria,descripcion,precio').eq('activo', true).order('orden').order('id'),
    db.from('zones').select('*').eq('activo', true).order('radio_km'),
    db.from('messages').select('rol,texto,created_at').eq('telefono', cliente.telefono)
      .order('created_at', { ascending: false }).limit(24),
    modificadores(db),
    // Reservas activas del cliente (si la tabla aún no existe, queda vacío)
    db.from('reservas').select('id,fecha,hora,personas,estado').eq('telefono', cliente.telefono)
      .in('estado', ['pendiente', 'confirmada']).gte('fecha', hoyBolivia()).order('fecha').order('hora')
  ]);
  const ordenados = (msgs || []).reverse();
  const ctx = { cliente, settings: settings || {}, enviarQR: null, enviarMenu: false, escalado: false, yaEnviado: yaEnviado(ordenados), reservas: reservas || [] };
  const messages = historial(ordenados);
  if (!messages.length) return { texto: '', enviarQR: null, enviarMenu: false, escalado: false };

  const system = sistema(ctx, menu || [], zonas || [], mods);
  const proveedor = (process.env.AI_PROVIDER || 'anthropic').toLowerCase();
  const instrucciones = system.fijo + '\n\n' + system.variable;
  let texto;
  if (proveedor === 'deepseek') {
    texto = await conDeepSeek(instrucciones, messages, TOOLS, (nombre, input) => ejecutar(nombre, input, ctx));
  } else if (proveedor === 'gemini') {
    texto = await conGemini(instrucciones, messages, ctx);
  } else {
    texto = await conClaude(system, messages, ctx);
  }

  // Seguro: si el cliente pidió el menú o la carta, o la respuesta del agente lo menciona
  // (ej. "Ahí va la carta 👇"), y el modelo no usó enviar_menu, el botón se envía igual
  const MENCIONA_MENU = /(^|[^\p{L}])(men[uú]|carta)(?!\p{L})/iu;
  const ultimoCliente = [...ordenados].reverse().find(m => m.rol === 'cliente');
  if (!ctx.enviarMenu && URL() && (MENCIONA_MENU.test(texto || '') || (ultimoCliente && MENCIONA_MENU.test(ultimoCliente.texto || ''))))
    ctx.enviarMenu = true;

  return { texto, enviarQR: ctx.enviarQR, enviarMenu: ctx.enviarMenu, escalado: ctx.escalado, settings: ctx.settings };
}

/**
 * Envía la respuesta del agente junto con el botón "Ver menú y pedir 🍕" en UN solo mensaje
 * (interactivo cta_url, mensaje de sesión sin plantilla: el texto del agente va como cuerpo).
 * Si el texto pasa de 1024 caracteres o el botón falla: manda el texto normal y luego el link.
 * @returns {Promise<{agente: boolean, sistema: string|null}>} qué se envió, para el historial
 */
export async function enviarMenu(tel, texto) {
  const link = URL() + '/menu';
  texto = String(texto || '').trim();
  if (!URL()) return { agente: texto ? await enviarTexto(tel, texto) : false, sistema: null };
  const cuerpo = texto || 'Aquí tienes nuestro menú 🍕';
  if (cuerpo.length <= 1024 && await enviarBotonLink(tel, cuerpo, 'Ver menú y pedir 🍕', link))
    return { agente: !!texto, sistema: '[Botón del menú enviado] ' + link };
  const agente = texto ? await enviarTexto(tel, texto) : false;
  const ok = await enviarTexto(tel, '🍕 Menú: ' + link);
  return { agente, sistema: ok ? '[Link del menú enviado] ' + link : null };
}

// ---------------------------------------------------------------------
// Claude (Anthropic): el recomendado para el lanzamiento
// ---------------------------------------------------------------------
async function conClaude(system, messages, ctx) {
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  let texto = '';
  for (let vuelta = 0; vuelta < 8; vuelta++) {
    const resp = await anthropic.messages.create({
      model: MODEL(),
      max_tokens: 1024,
      // La parte fija del prompt (y las herramientas) queda en caché: cada lectura cuesta ~10% del precio normal
      system: [
        { type: 'text', text: system.fijo, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: system.variable }
      ],
      tools: TOOLS,
      messages
    });
    const textos = resp.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
    if (textos) texto = textos;
    if (resp.stop_reason !== 'tool_use') break;

    messages.push({ role: 'assistant', content: resp.content });
    const resultados = [];
    for (const b of resp.content) {
      if (b.type !== 'tool_use') continue;
      let r;
      try { r = await ejecutar(b.name, b.input || {}, ctx); }
      catch (e) { r = { error: e.message }; }
      resultados.push({ type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(r) });
    }
    messages.push({ role: 'user', content: resultados });
  }
  return texto;
}

// ---------------------------------------------------------------------
// Google Gemini: plan gratuito, para pruebas (tiene límites diarios bajos)
// ---------------------------------------------------------------------
function esquemaGemini(schema) {
  // Gemini acepta un subconjunto de JSON Schema: quitamos lo que no soporta
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'minimum' || k === 'maximum' || k === 'additionalProperties') continue;
    if (k === 'properties') {
      out.properties = {};
      for (const [pk, pv] of Object.entries(v)) out.properties[pk] = esquemaGemini(pv);
    } else if (k === 'items') out.items = esquemaGemini(v);
    else out[k] = v;
  }
  return out;
}

async function conGemini(system, messages, ctx) {
  // Si el modelo principal está saturado (503), se reintenta y luego se usa uno de respaldo
  const modelos = [process.env.GEMINI_MODEL || 'gemini-flash-latest', 'gemini-flash-lite-latest']
    .filter((m, i, a) => a.indexOf(m) === i);
  const espera = ms => new Promise(r => setTimeout(r, ms));
  async function pedir(cuerpo) {
    let ultimo = '';
    for (const modelo of modelos) {
      for (let intento = 0; intento < 2; intento++) {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY || '' },
          body: JSON.stringify(cuerpo)
        });
        if (res.ok) return res.json();
        const detalle = await res.text();
        ultimo = res.status + ': ' + detalle.slice(0, 200);
        if (res.status === 503 || res.status === 500) { await espera(1200 * (intento + 1)); continue; }
        if (res.status === 429) break; // límite de este modelo: probar el de respaldo
        throw new Error('Gemini respondió ' + res.status + ': ' + detalle.slice(0, 300));
      }
    }
    throw new Error('Gemini está saturado en este momento, intenta de nuevo en un minuto. (' + ultimo + ')');
  }
  const herramientas = [{
    functionDeclarations: TOOLS.map(t => {
      const d = { name: t.name, description: t.description };
      // Gemini no acepta objetos sin propiedades: en ese caso se omite "parameters"
      if (t.input_schema && Object.keys(t.input_schema.properties || {}).length) d.parameters = esquemaGemini(t.input_schema);
      return d;
    })
  }];
  const contents = messages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: typeof m.content === 'string' ? m.content : JSON.stringify(m.content) }]
  }));

  let texto = '';
  for (let vuelta = 0; vuelta < 8; vuelta++) {
    const data = await pedir({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      tools: herramientas,
      generationConfig: { maxOutputTokens: 1024, temperature: 0.4 }
    });
    const contenido = data.candidates && data.candidates[0] && data.candidates[0].content;
    const partes = (contenido && contenido.parts) || [];
    const textos = partes.filter(p => p.text && !p.thought).map(p => p.text).join('\n').trim();
    if (textos) texto = textos;
    const llamadas = partes.filter(p => p.functionCall);
    if (!llamadas.length) break;

    // Se devuelve el contenido tal cual (incluye las "firmas" internas que Gemini necesita)
    contents.push({ role: 'model', parts: partes });
    const respuestas = [];
    for (const p of llamadas) {
      let r;
      try { r = await ejecutar(p.functionCall.name, p.functionCall.args || {}, ctx); }
      catch (e) { r = { error: e.message }; }
      respuestas.push({ functionResponse: { name: p.functionCall.name, response: { resultado: r } } });
    }
    contents.push({ role: 'user', parts: respuestas });
  }
  return texto;
}
