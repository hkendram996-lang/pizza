'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiPost } from '@/lib/supabaseClient';
import { bs } from '@/lib/format';

const pedir = (accion, datos = {}) => apiPost('/api/reparto/ofertas', { accion, ...datos });

export default function OfertasReparto({ rider, alAceptar }) {
  const [datos, setDatos] = useState(null);
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [avisosActivos, setAvisosActivos] = useState(false);

  const cargar = useCallback(async () => setDatos(await pedir('listar')), []);

  useEffect(() => {
    const actualizar = () => cargar().catch(() => {});
    actualizar();
    window.addEventListener('focus', actualizar);
    const intervalo = setInterval(actualizar, 10000);
    return () => {
      clearInterval(intervalo);
      window.removeEventListener('focus', actualizar);
    };
  }, [cargar, rider.estado]);

  async function activarAvisos() {
    setAviso('');
    setOcupado(true);
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        throw new Error('Guardá esta web en la pantalla de inicio y abrila desde el ícono para activar avisos.');
      }
      if (await Notification.requestPermission() !== 'granted') {
        throw new Error('Habilitá las notificaciones para Manechi en los ajustes del teléfono.');
      }
      await navigator.serviceWorker.register('/repartidor-sw.js', { scope: '/repartidor' });
      const registro = await navigator.serviceWorker.ready;
      const clave = Uint8Array.from(atob(datos.clave.replace(/-/g, '+').replace(/_/g, '/')), letra => letra.charCodeAt(0));
      const suscripcion = await registro.pushManager.getSubscription()
        || await registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: clave });
      await pedir('suscribir', { subscription: suscripcion.toJSON() });
      setAvisosActivos(true);
    } catch (error) {
      setAviso(error.message);
    } finally {
      setOcupado(false);
    }
  }

  async function aceptar(orderId) {
    setAviso('');
    setOcupado(true);
    try {
      await pedir('aceptar', { orderId });
      setDatos(anterior => ({ ...anterior, ofertas: [] }));
      await alAceptar();
    } catch (error) {
      setAviso(error.message);
      await cargar().catch(() => {});
    } finally {
      setOcupado(false);
    }
  }

  if (!datos?.activo) return null;
  const ofertas = datos.ofertas.filter(o => Date.parse(o.oferta_reparto_hasta) > Date.now());
  return (
    <section className="card" style={{ marginBottom: 14 }}>
      <h3>Viajes disponibles</h3>
      <button type="button" className="btn sm" onClick={activarAvisos} disabled={ocupado || avisosActivos}>
        {avisosActivos ? 'Avisos activados' : 'Activar avisos'}
      </button>
      {aviso && <p role="status">{aviso}</p>}
      {rider.estado === 'libre' && ofertas.map(o => (
        <div className="sumrow" key={o.id}>
          <span>#{o.id} · {o.zones?.nombre || 'Santa Cruz'} · {bs(o.oferta_reparto_pago)}</span>
          <button type="button" className="btn ok sm" onClick={() => aceptar(o.id)} disabled={ocupado}>Aceptar viaje</button>
        </div>
      ))}
      {rider.estado === 'libre' && !ofertas.length && <p className="mute">Por ahora no hay ofertas.</p>}
    </section>
  );
}
