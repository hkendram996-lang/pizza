import { NextResponse } from 'next/server';
import { admin, requireStaff } from '@/lib/supabaseAdmin';
import { pilotoReparto, suscripcionValida } from '@/lib/repartoPush';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  const staff = await requireStaff(req);
  if (staff?.rol !== 'repartidor') return NextResponse.json({ error: 'Sin acceso' }, { status: 403 });
  const piloto = pilotoReparto();
  if (!piloto) return NextResponse.json({ activo: false });
  const db = admin();
  const { data: rider, error } = await db.from('riders').select('id, estado')
    .eq('user_id', staff.id).eq('activo', true).maybeSingle();
  if (error) return NextResponse.json({ error: 'No se pudo consultar el repartidor' }, { status: 500 });
  if (!rider || !piloto.ids.includes(rider.id)) return NextResponse.json({ activo: false });

  const body = await req.json().catch(() => null);
  switch (body?.accion) {
    case 'listar': {
      const datos = { activo: true, clave: piloto.vapid.publicKey, ofertas: [] };
      if (rider.estado !== 'libre') return NextResponse.json(datos);
      const { data, error } = await db.from('orders')
        .select('id, oferta_reparto_hasta, oferta_reparto_pago, zones(nombre)')
        .eq('tipo', 'delivery').eq('estado', 'listo').eq('pagado', true).eq('metodo_pago', 'QR')
        .is('rider_id', null).gt('oferta_reparto_hasta', new Date().toISOString()).order('oferta_reparto_hasta');
      if (error) return NextResponse.json({ error: 'No se pudieron consultar las ofertas' }, { status: 500 });
      return NextResponse.json({ ...datos, ofertas: data });
    }
    case 'suscribir': {
      if (!suscripcionValida(body.subscription)) return NextResponse.json({ error: 'Suscripción inválida' }, { status: 400 });
      const { endpoint, keys } = body.subscription;
      const { error } = await db.from('reparto_push').upsert({
        endpoint, rider_id: rider.id, subscription: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
      });
      if (error) return NextResponse.json({ error: 'No se pudieron activar los avisos' }, { status: 500 });
      return NextResponse.json({ ok: true });
    }
    case 'aceptar': {
      if (!Number.isSafeInteger(body.orderId) || body.orderId < 1 || body.orderId > 2147483647) {
        return NextResponse.json({ error: 'Pedido inválido' }, { status: 400 });
      }
      const { data, error } = await db.rpc('aceptar_oferta_reparto', {
        p_order: body.orderId, p_rider: rider.id, p_user: staff.id,
      });
      if (error) return NextResponse.json({ error: 'No se pudo aceptar el viaje' }, { status: 500 });
      if (!data) return NextResponse.json({ error: 'El viaje ya no está disponible' }, { status: 409 });
      return NextResponse.json({ ok: true });
    }
    default:
      return NextResponse.json({ error: 'Acción inválida' }, { status: 400 });
  }
}
