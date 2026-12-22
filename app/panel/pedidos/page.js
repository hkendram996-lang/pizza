'use client';
import { useEffect, useRef, useState } from 'react';
import { useDatos, useReloj, useToast } from '@/components/Datos';
import { Header, Canal, Modal } from '@/components/UI';
import Chat from '@/components/Chat';
import { ElegirExtras, extrasPara, claveLinea, precioLinea, nombresExtras } from '@/components/Extras';
import { accion, supabase, apiPost } from '@/lib/supabaseClient';
import { diaTxt, hora24, hoyBolivia, mensajeGrupoReserva } from '@/lib/reservas';
import { bs, since, itemsTxt, extrasTxt, ESTADOS, minutos, etaMin, leerUbicacion } from '@/lib/format';

export default function Pedidos() {
  useReloj();
  const { orders, riders, escalados, products, modifiers, perfil } = useDatos();
  const esCaja = perfil && (perfil.rol === 'admin' || perfil.rol === 'cajero');
  const [sel, setSel] = useState(null);
  const [telChat, setTelChat] = useState(null);
  const [nuevo, setNuevo] = useState(false);
  const [estadoMovil, setEstadoMovil] = useState('nuevo');
  const detalleRef = useRef(null);

  function abrirDetalle(id, telefono = null) {
    setSel(id);
    setTelChat(telefono);
  }

  useEffect(() => {
    if ((sel !== null || telChat) && window.matchMedia('(max-width: 860px)').matches) {
      detalleRef.current?.focus({ preventScroll: true });
      detalleRef.current?.scrollIntoView({ block: 'start' });
    }
  }, [sel, telChat]);
  const { toast, Toasts } = useToast();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('tel')) setTelChat(params.get('tel'));
    if (params.get('nuevo') === '1') setNuevo(true);
  }, []);

  const pedido = orders.find(o => o.id === sel);
  const [cliente, setCliente] = useState(null);
  const tel = pedido ? pedido.telefono : telChat;
  useEffect(() => {
    if (!tel) { setCliente(null); return; }
    supabase.from('customers').select('*').eq('telefono', tel).maybeSingle().then(({ data }) => setCliente(data));
  }, [tel, escalados]);

  async function hacer(nombre, orderId, extra) {
    try {
      const r = await accion(nombre, { orderId, ...extra });
      if (nombre === 'listo' && r.asignados && r.asignados.length) toast('🛵 Repartidor asignado al pedido #' + r.asignados.join(', #'));
      else if (nombre === 'listo' && r.oferta) toast('Buscando motorizado disponible');
      else if (nombre === 'listo') toast('Listo. Se asignará cuando haya un repartidor libre');
    } catch (e) { toast('⚠️ ' + e.message); }
  }

  function Tarjeta({ o }) {
    const r = riders.find(x => x.id === o.rider_id);
    let act = null;
    if (o.estado === 'nuevo') act = (
      <button className="btn sm pri" onClick={e => {
        e.stopPropagation();
        const pagado = o.mesa ? false : o.metodo_pago !== 'Efectivo' && o.tipo === 'delivery' ? window.confirm('¿Ya verificaste el pago por ' + o.metodo_pago + '? (Aceptar = sí, cobrado)') : o.tipo === 'mostrador';
        hacer('cocina', o.id, { pagado });
      }}>A cocina</button>
    );
    else if (o.estado === 'cocina') act = <button className="btn sm" onClick={e => { e.stopPropagation(); hacer('listo', o.id); }}>Listo</button>;
    else if (o.estado === 'listo' && o.mesa && !o.pagado) act = <button className="btn sm ok" onClick={e => { e.stopPropagation(); hacer('servir', o.id); }}>Servido</button>;
    else if (o.estado === 'listo' && o.tipo === 'mostrador') act = <button className="btn sm ok" onClick={e => { e.stopPropagation(); hacer('entregar', o.id); }}>Entregar</button>;
    else if (o.estado === 'listo') {
      const vencido = o.oferta_reparto_hasta && !o.rider_id && Date.parse(o.oferta_reparto_hasta) <= Date.now();
      act = vencido
        ? <a className="btn sm" href="/panel/delivery">Sin aceptación · Asignar</a>
        : <span className="since">{o.oferta_reparto_hasta && !o.rider_id ? 'Buscando motorizado' : 'Esperando repartidor'}</span>;
    }
    else if (o.estado === 'camino') act = <span className="since">🛵 {r ? r.nombre : ''}{r && etaMin(r, o) ? ' · ~' + etaMin(r, o) + ' min' : ''}</span>;
    else if (o.estado === 'entregado') act = <span className="since">{o.tipo === 'delivery' ? minutos(o.created_at, o.entregado_at) + ' min' : ''}</span>;
    return (
      <div className={'oc' + (sel === o.id ? ' sel' : '')} onClick={() => abrirDetalle(o.id)}>
        <div className="h"><button type="button" className="numero-pedido" aria-label={'Ver pedido #' + o.id}
          onClick={() => abrirDetalle(o.id)}>#{o.id}</button><span className="since">{since(o.created_at)}</span></div>
        <div className="chips">
          <Canal c={o.canal} />
          {o.ia && <span className="chip ia">IA</span>}
          <span className="chip pay">{o.metodo_pago}{o.pagado ? ' ✓' : ''}</span>
        </div>
        <div className="who">{o.cliente_nombre}{o.mesa ? ' · Mesa ' + o.mesa : ''}</div>
        <div className="it">{itemsTxt(o)}{o.nota && <><br /><b style={{ color: 'var(--amber)' }}>{o.nota}</b></>}</div>
        <div className="f"><span className="tot">{bs(o.total)}</span>{act}</div>
        {o.tipo === 'delivery' && (['nuevo', 'cocina', 'listo'].includes(o.estado) || (esCaja && r && sinApp(r) && o.estado === 'camino')) && (
          <div className="row" style={{ gap: 6, marginTop: 6 }} onClick={e => e.stopPropagation()}>
            {['nuevo', 'cocina', 'listo'].includes(o.estado) && (
              <a className="btn sm" href={'https://wa.me/?text=' + encodeURIComponent(mensajeGrupo(o))} target="_blank" rel="noreferrer">📲 Enviar al grupo</a>
            )}
            {esCaja && r && sinApp(r) && o.estado === 'listo' && (
              <button className="btn sm" onClick={() => hacer('salir', null, { riderId: r.id })}>En camino</button>
            )}
            {esCaja && r && sinApp(r) && ['listo', 'camino'].includes(o.estado) && (
              <button className="btn sm ok" onClick={() => window.confirm('¿Marcar entregado el pedido #' + o.id + '?') && hacer('entregar', o.id)}>Entregado</button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <Header titulo="Pedidos" sub="Todos los canales en una sola bandeja">
        <button className="btn pri" onClick={() => setNuevo(true)}>+ Pedido manual</button>
      </Header>
      {escalados.length > 0 && (
        <div className="card" style={{ marginBottom: 14, borderColor: 'var(--red)' }}>
          <h3>🙋 Clientes esperando a una persona</h3>
          <div className="row">
            {escalados.map(c => (
              <button key={c.id} className="btn sm" onClick={() => abrirDetalle(null, c.telefono)}>
                {c.nombre || c.telefono} — {c.escalado_motivo}
              </button>
            ))}
          </div>
        </div>
      )}
      {esCaja && <Reservas toast={toast} />}
      <div className="tabs estados-movil" role="group" aria-label="Filtrar pedidos por estado">
        {ESTADOS.map(([estado, etiqueta]) => (
          <button key={estado} type="button" aria-pressed={estadoMovil === estado}
            className={estadoMovil === estado ? 'on' : ''} onClick={() => setEstadoMovil(estado)}>
            {etiqueta} · {orders.filter(o => o.estado === estado).length}
          </button>
        ))}
      </div>
      <div className={'split pedidos-layout' + (pedido || tel ? ' con-detalle' : '')}>
        <div className="kanban pedidos-tablero">
          {ESTADOS.map(([e, l]) => {
            let lista = orders.filter(o => o.estado === e);
            const total = lista.length;
            if (e === 'entregado') lista = lista.slice(-8).reverse();
            return (
              <div key={e} className="col" data-estado-visible={estadoMovil === e}>
                <h4>{l}<span>{total}</span></h4>
                {lista.length ? lista.map(o => <Tarjeta key={o.id} o={o} />) : <div className="empty">Sin pedidos</div>}
              </div>
            );
          })}
        </div>
        {(pedido || tel) && <section className="card detalle-pedido" ref={detalleRef} tabIndex={-1} aria-label="Detalle del pedido">
          <button type="button" className="btn sm cerrar-detalle" onClick={() => abrirDetalle(null)}>Cerrar detalle</button>
          {pedido ? <Detalle o={pedido} hacer={hacer} /> : <h3>Conversación · {telChat}</h3>}
          {tel && <><h3 style={{ marginTop: 18 }}>💬 WhatsApp</h3><Chat telefono={tel} cliente={cliente} /></>}
        </section>}
      </div>
      {nuevo && <NuevoPedido productos={products.filter(p => p.activo)} modifiers={modifiers} cerrar={() => setNuevo(false)} toast={toast} />}
      <Toasts />
    </>
  );
}

// Repartidor externo (sin cuenta en la app) o que no está conectado
const sinApp = r => !r.user_id || r.estado === 'desconectado';

// Mensaje para el grupo de WhatsApp de motorizados
function mensajeGrupo(o) {
  return [
    '🛵 PEDIDO #' + o.id,
    '📍 ' + (o.direccion || ''),
    o.lat != null && o.lng != null ? '🗺️ https://maps.google.com/?q=' + o.lat + ',' + o.lng : null,
    '🍕 ' + itemsTxt(o),
    o.pagado ? '💵 YA PAGADO' : '💵 Cobrar: Bs ' + Math.round(Number(o.total) || 0) + ' (' + o.metodo_pago + ')',
    o.telefono ? '📞 Cliente: +' + o.telefono : null,
    'Responde "yo" si lo llevás.'
  ].filter(Boolean).join('\n');
}

// Reservas de mesa: pendientes y confirmadas de hoy en adelante (solo caja y administración)
const linkGrupo = r => 'https://wa.me/?text=' + encodeURIComponent(mensajeGrupoReserva(r));

function Reservas({ toast }) {
  const [lista, setLista] = useState([]);
  const [editando, setEditando] = useState(null); // { id, personas, hora }
  const [ocupado, setOcupado] = useState(null);

  async function cargar() {
    const { data, error } = await supabase.from('reservas').select('*')
      .in('estado', ['pendiente', 'confirmada']).gte('fecha', hoyBolivia())
      .order('fecha').order('hora');
    if (!error) setLista(data || []);
  }
  useEffect(() => {
    cargar();
    const canal = supabase.channel('reservas-panel')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reservas' }, () => cargar()).subscribe();
    const iv = setInterval(cargar, 30000);
    return () => { supabase.removeChannel(canal); clearInterval(iv); };
  }, []);

  async function corregir() {
    setOcupado(editando.id);
    try {
      await apiPost('/api/reservas', { accion: 'corregir', ...editando });
      toast('Reserva corregida');
      setEditando(null);
      cargar();
    } catch (e) { toast('⚠️ ' + e.message); }
    setOcupado(null);
  }
  async function confirmar(r) {
    // La ventana del grupo se abre antes de esperar al servidor (si no, el navegador la bloquea)
    const ventana = window.open('', '_blank');
    setOcupado(r.id);
    try {
      const res = await apiPost('/api/reservas', { accion: 'confirmar', id: r.id });
      if (ventana) ventana.location.href = linkGrupo(res.reserva); else window.open(linkGrupo(res.reserva), '_blank');
      toast(res.whatsapp ? 'Reserva confirmada y avisada al cliente' : '⚠️ Reserva confirmada, pero WhatsApp no aceptó el aviso al cliente: escríbele a mano');
      cargar();
    } catch (e) {
      if (ventana) ventana.close();
      toast('⚠️ ' + e.message);
    }
    setOcupado(null);
  }

  if (!lista.length) return null;
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <h3>📅 Reservas</h3>
      {lista.map(r => {
        const ed = editando && editando.id === r.id;
        return (
          <div key={r.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
            <div className="sumrow" style={{ border: 0, padding: 0 }}>
              <span><b>{diaTxt(r.fecha)} · {hora24(r.hora)}</b> · {r.nombre} · 👥 {r.personas}</span>
              <span className={'chip' + (r.estado === 'confirmada' ? ' pay' : '')}>{r.estado === 'confirmada' ? '✅ Confirmada' : 'Pendiente'}</span>
            </div>
            <div className="mute" style={{ fontSize: 12.5 }}>+{r.telefono}{r.observaciones ? ' · 📝 ' + r.observaciones : ''}</div>
            {ed ? (
              <div className="row" style={{ gap: 6, marginTop: 6, alignItems: 'center' }}>
                <label className="mute" style={{ fontSize: 12.5 }}>👥</label>
                <input className="inp" type="number" min={1} max={100} style={{ width: 80 }} value={editando.personas}
                  onChange={e => setEditando({ ...editando, personas: e.target.value })} />
                <label className="mute" style={{ fontSize: 12.5 }}>🕐</label>
                <input className="inp" type="time" style={{ width: 120 }} value={editando.hora}
                  onChange={e => setEditando({ ...editando, hora: e.target.value })} />
                <button className="btn sm pri" disabled={ocupado === r.id} onClick={corregir}>Guardar</button>
                <button className="btn sm" onClick={() => setEditando(null)}>Cancelar</button>
              </div>
            ) : (
              <div className="row" style={{ gap: 6, marginTop: 6 }}>
                {r.estado === 'pendiente' ? <>
                  <button className="btn sm" onClick={() => setEditando({ id: r.id, personas: r.personas, hora: hora24(r.hora) })}>✏️ Corregir</button>
                  <button className="btn sm ok" disabled={ocupado === r.id} onClick={() => confirmar(r)}>✅ Confirmar</button>
                </> : (
                  <a className="btn sm" href={linkGrupo(r)} target="_blank" rel="noreferrer">📲 Reenviar al grupo</a>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Detalle({ o, hacer }) {
  return (
    <>
      <h3>Pedido #{o.id} <Canal c={o.canal} /></h3>
      <div className="sumrow"><span className="mute">Cliente</span><b>{o.cliente_nombre}</b></div>
      {o.mesa && <div className="sumrow"><span className="mute">Mesa</span><b>{o.mesa}</b></div>}
      {o.telefono && <div className="sumrow"><span className="mute">Teléfono</span><span>+{o.telefono}</span></div>}
      {o.direccion && <div className="sumrow"><span className="mute">Dirección</span><span style={{ textAlign: 'right' }}>{o.direccion}</span></div>}
      {o.lat != null && <div className="sumrow"><span className="mute">Mapa</span><a href={`https://www.google.com/maps?q=${o.lat},${o.lng}`} target="_blank" rel="noreferrer">Ver ubicación ↗</a></div>}
      {(o.order_items || []).map(i => (
        <div key={i.id} className="sumrow"><span>{i.cantidad}× {i.nombre}{extrasTxt(i) ? <span className="ext">+ {extrasTxt(i)}</span> : null}{i.nota ? <em className="mute"> ({i.nota})</em> : null}</span><span>{bs(i.precio * i.cantidad)}</span></div>
      ))}
      {Number(o.envio) > 0 && <div className="sumrow"><span>Envío</span><span>{bs(o.envio)}</span></div>}
      <div className="bigtot" style={{ fontSize: 17 }}><span>Total</span><span>{bs(o.total)}</span></div>
      <div className="row" style={{ marginTop: 12 }}>
        {!o.pagado && o.estado !== 'cancelado' && <button className="btn sm" onClick={() => hacer('cobrar', o.id)}>Marcar cobrado ({o.metodo_pago})</button>}
        {!['entregado', 'cancelado'].includes(o.estado) && (
          <button className="btn sm" style={{ color: 'var(--red)' }} onClick={() => window.confirm('¿Cancelar el pedido #' + o.id + '?') && hacer('cancelar', o.id)}>Cancelar pedido</button>
        )}
      </div>
    </>
  );
}

function NuevoPedido({ productos, modifiers, cerrar, toast }) {
  const [f, setF] = useState({ canal: 'Teléfono', tipo: 'delivery', cliente_nombre: '', telefono: '', direccion: '', ubic: '', metodo_pago: 'Efectivo', nota: '' });
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [elegir, setElegir] = useState(null);
  const pr = id => productos.find(p => p.id === id);
  const sub = items.reduce((s, i) => s + precioLinea(pr(i.producto_id), i.extras, modifiers) * i.cantidad, 0);
  const sumar = (id, extras = [], nota = '') => {
    const k = claveLinea(id, extras, nota);
    setItems(l => l.find(i => i.k === k) ? l.map(i => i.k === k ? { ...i, cantidad: i.cantidad + 1 } : i) : [...l, { k, producto_id: id, cantidad: 1, extras, nota }]);
  };
  const add = id => { const p = pr(id); if (extrasPara(p, modifiers).length) setElegir(p); else sumar(id); };
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));

  async function guardar() {
    setError('');
    const u = leerUbicacion(f.ubic);
    if (!f.cliente_nombre) return setError('Escribe el nombre del cliente');
    if (!items.length) return setError('Agrega al menos un producto');
    if (f.tipo === 'delivery' && !u) return setError('Para delivery pega la ubicación (link de Google Maps o "lat, lng")');
    try {
      const r = await accion('crear_manual', {
        ...f, ...(u || {}), metodo_pago: f.canal === 'PedidosYa' ? 'App' : f.metodo_pago,
        items: items.map(i => ({ producto_id: i.producto_id, cantidad: i.cantidad, extras: i.extras, nota: i.nota }))
      });
      toast('Pedido #' + r.pedido.id + ' creado');
      cerrar();
    } catch (e) { setError(e.message); }
  }

  return (
    <Modal titulo="Pedido manual" onClose={cerrar}>
      {error && <div className="error">{error}</div>}
      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <select className="inp" value={f.canal} onChange={e => set('canal', e.target.value)}>
          {['Teléfono', 'PedidosYa', 'Instagram', 'Web'].map(c => <option key={c}>{c}</option>)}
        </select>
        <select className="inp" value={f.tipo} onChange={e => set('tipo', e.target.value)}>
          <option value="delivery">Delivery</option><option value="mostrador">Recoge en local</option>
        </select>
        <input className="inp" placeholder="Nombre del cliente" value={f.cliente_nombre} onChange={e => set('cliente_nombre', e.target.value)} />
        <input className="inp" placeholder="WhatsApp (ej. 59170000000)" value={f.telefono} onChange={e => set('telefono', e.target.value.replace(/\D/g, ''))} />
      </div>
      {f.tipo === 'delivery' && <>
        <input className="inp" style={{ marginTop: 8 }} placeholder="Dirección y referencias" value={f.direccion} onChange={e => set('direccion', e.target.value)} />
        <input className="inp" style={{ marginTop: 8 }} placeholder="Ubicación: link de Google Maps o -17.78, -63.18" value={f.ubic} onChange={e => set('ubic', e.target.value)} />
      </>}
      <select className="inp" style={{ marginTop: 8 }} value="" onChange={e => e.target.value && add(+e.target.value)}>
        <option value="">+ Agregar producto…</option>
        {productos.map(p => <option key={p.id} value={p.id}>{p.nombre} — {bs(p.precio)}</option>)}
      </select>
      <div style={{ margin: '8px 0' }}>
        {items.map(i => {
          const p = pr(i.producto_id);
          return <div key={i.k} className="sumrow"><span>{i.cantidad}× {p.nombre}{i.extras.length > 0 && <span className="ext">+ {nombresExtras(i.extras, modifiers)}</span>}{i.nota && <span className="ext">📝 {i.nota}</span>}</span><span>{bs(precioLinea(p, i.extras, modifiers) * i.cantidad)} <button className="btn sm" onClick={() => setItems(l => l.filter(x => x !== i))}>✕</button></span></div>;
        })}
      </div>
      {f.canal !== 'PedidosYa' && (
        <div className="methods">{['Efectivo', 'QR', 'Tarjeta'].map(m => <button key={m} className={f.metodo_pago === m ? 'on' : ''} onClick={() => set('metodo_pago', m)}>{m}</button>)}</div>
      )}
      <input className="inp" placeholder="Nota (opcional)" value={f.nota} onChange={e => set('nota', e.target.value)} />
      <div className="bigtot" style={{ fontSize: 16 }}><span>Subtotal</span><span>{bs(sub)}</span></div>
      <div className="mute" style={{ fontSize: 12 }}>El envío se calcula automáticamente según la zona.</div>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn" onClick={cerrar}>Cancelar</button>
        <button className="btn pri" onClick={guardar}>Crear pedido</button>
      </div>
      {elegir && (
        <ElegirExtras producto={elegir} modifiers={modifiers} onClose={() => setElegir(null)}
          onOk={({ extras, nota }) => { sumar(elegir.id, extras, nota); setElegir(null); }} />
      )}
    </Modal>
  );
}
