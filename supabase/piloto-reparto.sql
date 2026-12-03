begin;

alter table public.orders
  add column if not exists oferta_reparto_hasta timestamptz,
  add column if not exists oferta_reparto_pago numeric(10,2);

create index if not exists orders_oferta_reparto_idx
  on public.orders (oferta_reparto_hasta)
  where rider_id is null and estado = 'listo';

create table if not exists public.reparto_push (
  endpoint text primary key,
  rider_id integer not null references public.riders(id) on delete cascade,
  subscription jsonb not null
);

alter table public.reparto_push enable row level security;
revoke all on public.reparto_push from public, anon, authenticated;
grant select, insert, update, delete on public.reparto_push to service_role;

-- Bloquear al repartidor evita que acepte dos viajes a la vez.
-- La actualización condicional del pedido permite un solo ganador por oferta.
create or replace function public.aceptar_oferta_reparto(p_order integer, p_rider integer, p_user uuid)
returns boolean language plpgsql set search_path = public, pg_temp as $$
begin
  perform id from public.riders
    where id = p_rider and user_id = p_user and activo and estado = 'libre'
    for update;
  if not found then return false; end if;

  update public.orders
     set rider_id = p_rider
   where id = p_order and rider_id is null and tipo = 'delivery'
     and estado = 'listo' and pagado and metodo_pago = 'QR'
     and oferta_reparto_hasta > clock_timestamp();
  if not found then return false; end if;

  update public.riders set estado = 'ocupado' where id = p_rider;
  return true;
end;
$$;

revoke all on function public.aceptar_oferta_reparto(integer, integer, uuid)
  from public, anon, authenticated;
grant execute on function public.aceptar_oferta_reparto(integer, integer, uuid) to service_role;

commit;
