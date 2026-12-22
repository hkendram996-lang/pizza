// Reservas de mesa: formatos, horario y validación.
// Sin dependencias del servidor: lo usan el agente, la API y el panel.

// Bolivia no tiene horario de verano: siempre UTC-4
const OFFSET = '-04:00';
const OFFSET_MS = 4 * 60 * 60 * 1000;
export const ANTICIPACION_MIN = 60; // la reserva se puede hasta 1 hora antes

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const sinTildes = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const DIAS_SIN = DIAS.map(sinTildes);

// Fecha de hoy en Bolivia: "2026-12-18"
export const hoyBolivia = (ms = Date.now()) => new Date(ms - OFFSET_MS).toISOString().slice(0, 10);

const diaSemana = fecha => new Date(fecha + 'T12:00:00Z').getUTCDay();
const numDia = fecha => Number(String(fecha).slice(8, 10));

// "Viernes 18"
export const diaTxt = fecha => {
  const d = DIAS[diaSemana(fecha)];
  return d[0].toUpperCase() + d.slice(1) + ' ' + numDia(fecha);
};
// "21:30" (la base guarda "21:30:00")
export const hora24 = hora => String(hora || '').slice(0, 5);
// "9:30 pm"
export const hora12 = hora => {
  const [h, m] = hora24(hora).split(':').map(Number);
  return ((h % 12) || 12) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' am' : ' pm');
};
const personasTxt = n => n + (Number(n) === 1 ? ' persona' : ' personas');

// Mensaje al cliente cuando la caja confirma
export const mensajeConfirmada = r =>
  `¡Tu reserva está confirmada, ${r.nombre}! ✅ 🐒\n📅 ${diaTxt(r.fecha)}\n🕐 ${hora24(r.hora)}\n👥 ${personasTxt(r.personas)}\nTe esperamos en la selva 🌿 (tolerancia de 15 minutos)`;

// Aviso para el grupo de WhatsApp del local
export const mensajeGrupoReserva = r =>
  `RESERVA CONFIRMADA ✅\n${diaTxt(r.fecha).toUpperCase()}\n${r.nombre}\n${hora12(r.hora)}\n${personasTxt(r.personas)}`;

// Próximos días para el agente: "viernes 18 = 2026-12-18"
export function proximosDias(n = 14, ms = Date.now()) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const f = hoyBolivia(ms + i * 86400000);
    out.push(`${i === 0 ? 'hoy ' : i === 1 ? 'mañana ' : ''}${DIAS[diaSemana(f)]} ${numDia(f)} = ${f}`);
  }
  return out;
}

/**
 * Lee un horario escrito, ej. "Jueves a domingo de 18:30 a 22:30" o "Todos los días de 11:00 a 23:00".
 * Devuelve { dias: [0..6], abre, cierra } en minutos, o null si no se entiende (entonces no se valida).
 */
export function leerHorario(texto) {
  const t = sinTildes(texto);
  if (!t) return null;
  const horas = [...t.matchAll(/(\d{1,2})[:.h](\d{2})/g)].map(m => Number(m[1]) * 60 + Number(m[2]));
  if (horas.length !== 2) return null; // varios tramos: no se adivina
  let [abre, cierra] = horas;
  if (cierra <= abre) cierra += 24 * 60; // cierra pasada la medianoche
  let dias = null;
  if (/todos los dias|todos los días|diario|lunes a domingo/.test(t)) dias = [0, 1, 2, 3, 4, 5, 6];
  else {
    const nombre = DIAS_SIN.join('|');
    const rango = t.match(new RegExp(`(${nombre})\\s*(?:a|al|-|hasta)\\s*(${nombre})`));
    if (rango) {
      dias = [];
      for (let d = DIAS_SIN.indexOf(rango[1]); ; d = (d + 1) % 7) {
        dias.push(d);
        if (d === DIAS_SIN.indexOf(rango[2])) break;
      }
    } else {
      dias = DIAS_SIN.map((d, i) => (t.includes(d) ? i : -1)).filter(i => i >= 0);
    }
  }
  return dias && dias.length ? { dias, abre, cierra } : null;
}

/**
 * Revisa una reserva antes de guardarla. Devuelve un texto de error o null si está bien.
 */
export function validarReserva({ fecha, hora, personas }, horarioTexto, ms = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) return 'Fecha inválida: usa el formato AAAA-MM-DD.';
  if (!/^\d{1,2}:\d{2}$/.test(String(hora || ''))) return 'Hora inválida: usa el formato HH:MM (24 horas).';
  const n = Number(personas);
  if (!Number.isInteger(n) || n < 1 || n > 100) return 'Cantidad de personas inválida.';
  const [h, m] = hora.split(':').map(Number);
  if (h > 23 || m > 59) return 'Hora inválida.';
  const cuando = Date.parse(`${fecha}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00${OFFSET}`);
  if (Number.isNaN(cuando)) return 'Fecha inválida.';
  if (cuando - ms < ANTICIPACION_MIN * 60000)
    return 'La reserva se puede hacer hasta 1 hora antes. Pide al cliente otra hora o fecha.';
  if (cuando - ms > 120 * 86400000) return 'Solo se reserva con hasta 4 meses de anticipación.';
  const hor = leerHorario(horarioTexto);
  if (hor) {
    const min = h * 60 + m;
    if (!hor.dias.includes(diaSemana(fecha)) || min < hor.abre || min >= hor.cierra)
      return `Ese día u hora el local está cerrado (horario: ${horarioTexto}). Pide otra fecha u hora.`;
  }
  return null;
}
