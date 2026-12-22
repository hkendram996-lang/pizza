import { NextResponse } from 'next/server';
import { admin, requireStaff } from '@/lib/supabaseAdmin';
import { enviarTexto } from '@/lib/whatsapp';
import { mensajeConfirmada } from '@/lib/reservas';

export const dynamic = 'force-dynamic';

const err = (msg, status = 400) => NextResponse.json({ error: msg }, { status });

// Reservas desde el panel (Pedidos → 📅 Reservas): solo caja y administración
export async function POST(req) {
  const staff = await requireStaff(req);
  if (!staff) return err('No autorizado', 401);
  if (staff.rol !== 'admin' && staff.rol !== 'cajero') return err('Solo caja o administración', 403);
  const db = admin();
  const b = await req.json().catch(() => ({}));
  const id = Number(b.id);
  if (!id) return err('Falta la reserva');

  try {
    if (b.accion === 'corregir') {
      const personas = Number(b.personas);
      const hora = String(b.hora || '').trim();
      if (!Number.isInteger(personas) || personas < 1 || personas > 100) return err('Cantidad de personas inválida');
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(hora)) return err('Hora inválida (usa HH:MM)');
      const { data, error } = await db.from('reservas').update({ personas, hora: hora.padStart(5, '0') })
        .eq('id', id).eq('estado', 'pendiente').select().maybeSingle();
      if (error) throw error;
      if (!data) return err('La reserva ya no está pendiente');
      return NextResponse.json({ ok: true, reserva: data });
    }

    if (b.accion === 'confirmar') {
      const { data: r, error } = await db.from('reservas').update({ estado: 'confirmada', confirmada_at: new Date().toISOString() })
        .eq('id', id).eq('estado', 'pendiente').select().maybeSingle();
      if (error) throw error;
      if (!r) return err('La reserva ya no está pendiente');
      // Aviso al cliente. Si WhatsApp lo rechaza (más de 24 h sin que el cliente escriba), la reserva queda confirmada igual
      const texto = mensajeConfirmada(r);
      const whatsapp = await enviarTexto(r.telefono, texto).catch(() => false);
      if (whatsapp) await db.from('messages').insert({ telefono: r.telefono, rol: 'humano', texto });
      return NextResponse.json({ ok: true, reserva: r, whatsapp });
    }

    return err('Acción desconocida');
  } catch (e) {
    console.error(e);
    return err(e.message || 'Error interno', 500);
  }
}
