const zona = 'America/La_Paz';

const fechaLocal = new Intl.DateTimeFormat('es-BO', {
  timeZone: zona, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
});

const unaLinea = (valor, limite) =>
  typeof valor === 'string' ? valor.replace(/\s+/g, ' ').trim().slice(0, limite) : '';

export function validarReserva(input, ahora = Date.now()) {
  const { fecha, hora, personas } = input;
  const nombre = unaLinea(input.nombre, 100);
  const observaciones = unaLinea(input.observaciones, 300);
  if (!nombre || !Number.isSafeInteger(personas) || personas < 1) {
    return { error: 'Verificá el nombre de la reserva y la cantidad de personas.' };
  }
  if (typeof fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)
    || typeof hora !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) {
    return { error: 'Pedí la fecha y la hora que faltan o que no estén claras.' };
  }
  const dia = new Date(fecha + 'T12:00:00Z');
  if (!Number.isFinite(dia.getTime()) || dia.toISOString().slice(0, 10) !== fecha) {
    return { error: 'La fecha no es válida. Pedile al cliente que la aclare.' };
  }
  const turno = Date.parse(fecha + 'T' + hora + ':00-04:00');
  if (turno - ahora < 60 * 60 * 1000) {
    return { error: 'Las reservas se solicitan con al menos una hora de anticipación. Ofrecé pedir otra hora.' };
  }
  return { reserva: { fecha, hora, nombre, personas, observaciones } };
}

export function textoReserva(reserva, confirmada = false) {
  const { fecha, hora, nombre, personas, observaciones } = reserva;
  return [
    confirmada ? '¡Tu reserva en Manechi está confirmada! 🐒' : '¡Recibimos tu solicitud de reserva! 🐒',
    '',
    '📅 ' + fechaLocal.format(new Date(fecha + 'T12:00:00Z')),
    '🕒 ' + hora,
    '👥 ' + personas + (personas === 1 ? ' persona' : ' personas'),
    '👤 A nombre de ' + nombre,
    observaciones ? '📝 Observaciones: ' + observaciones : null,
    '',
    confirmada
      ? 'Tenés 15 minutos de tolerancia desde la hora reservada. ¡Te esperamos!'
      : 'El equipo va a revisar disponibilidad y te confirma por acá. Si necesitás corregir un dato, respondé a este mensaje.'
  ].filter(linea => linea !== null).join('\n');
}
