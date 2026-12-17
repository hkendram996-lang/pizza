-- =====================================================================
--  Mejoras 03 · Motorizados externos (grupo de WhatsApp, sin app)
--  Pega TODO este archivo en Supabase > SQL Editor > New query > Run
--  (se puede ejecutar más de una vez sin romper nada)
--
--  asignar_a(p_order, p_rider) solo la llama caja/admin (la API lo
--  verifica). Desde ahora solo exige que el repartidor esté activo:
--  ya no hace falta que esté conectado a la app.
--  El despacho automático (despachar / asignar_pedidos) NO cambia.
--
--  Un repartidor externo (desconectado al asignarlo) queda marcado con
--  asignacion = 'externo'. Al entregar, un trigger en riders impide que
--  pase a 'libre', así el despacho automático no lo elige.
--  finalizar_entrega y despachar NO se modifican.
-- =====================================================================

-- Columna que ya usa el panel de Delivery ('manual', 'agrupado', …)
alter table orders add column if not exists asignacion text;

-- Si la columna tiene una lista cerrada de valores, se le suma 'externo'
do $$
declare c record; nueva text;
begin
  for c in select conname, pg_get_constraintdef(oid) as def from pg_constraint
           where conrelid = 'public.orders'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%asignacion%'
  loop
    continue when c.def like '%''externo''%';
    if c.def like '%ARRAY[%' then
      nueva := replace(c.def, 'ARRAY[', 'ARRAY[''externo''::text, ');
      execute format('alter table orders drop constraint %I', c.conname);
      execute format('alter table orders add constraint %I %s', c.conname, nueva);
    else
      raise notice 'Revisa a mano la restricción % (no admite ''externo''): %', c.conname, c.def;
    end if;
  end loop;
end $$;

-- Respaldo de la versión anterior de la función, por si hay que volver atrás
create table if not exists respaldo_funciones (
  id serial primary key,
  nombre text not null,
  definicion text not null,
  guardado_at timestamptz not null default now()
);
alter table respaldo_funciones enable row level security;

do $$
declare f record;
begin
  for f in
    select p.oid, p.oid::regprocedure::text as firma, pg_get_functiondef(p.oid) as def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'asignar_a'
  loop
    if not exists (select 1 from respaldo_funciones where nombre = f.firma and definicion = f.def) then
      insert into respaldo_funciones (nombre, definicion) values (f.firma, f.def);
    end if;
    -- Se borra para poder recrearla aunque cambie el tipo de retorno o los argumentos
    execute 'drop function ' || f.firma;
  end loop;
end $$;

-- Asignación manual desde caja: sirve para repartidores con app y para externos sin app
create or replace function asignar_a(p_order int, p_rider int) returns void
language plpgsql security definer set search_path = public as $$
declare
  o orders;
  r riders;
  anterior int;
begin
  select * into r from riders where id = p_rider for update;
  if not found then raise exception 'Repartidor no encontrado'; end if;
  if not r.activo then raise exception 'El repartidor % está inactivo', r.nombre; end if;

  select * into o from orders where id = p_order for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if o.tipo <> 'delivery' then raise exception 'Solo se asignan pedidos de delivery'; end if;
  if o.estado not in ('nuevo', 'cocina', 'listo') then
    raise exception 'El pedido #% ya salió o está cerrado', p_order;
  end if;
  if o.rider_id = p_rider then return; end if;

  anterior := o.rider_id;
  update orders
     set rider_id = p_rider,
         asignacion = case when r.estado = 'desconectado' then 'externo' else 'manual' end
   where id = p_order;

  -- Si tiene la app y estaba libre, queda ocupado. Un externo (desconectado)
  -- sigue desconectado, así el despacho automático nunca lo elige.
  if r.estado = 'libre' then
    update riders set estado = 'ocupado' where id = p_rider;
  end if;

  -- El repartidor anterior queda libre si ya no le quedan pedidos
  if anterior is not null and not exists (
    select 1 from orders
    where rider_id = anterior and estado in ('nuevo', 'cocina', 'listo', 'camino')
  ) then
    update riders set estado = 'libre', libre_desde = now()
    where id = anterior and estado = 'ocupado';
  end if;
end $$;

revoke all on function asignar_a(int, int) from public, anon, authenticated;
grant execute on function asignar_a(int, int) to service_role;

-- Un externo no pasa a 'libre' al terminar su entrega (finalizar_entrega lo libera)
create or replace function riders_externo_sigue_desconectado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.estado = 'desconectado' and new.estado = 'libre' and exists (
    select 1 from orders
    where rider_id = new.id and asignacion = 'externo' and estado = 'entregado'
      and entregado_at >= now() - interval '2 minutes'
  ) then
    new.estado := 'desconectado';
  end if;
  return new;
end $$;

revoke all on function riders_externo_sigue_desconectado() from public, anon, authenticated;

drop trigger if exists trg_riders_externo on riders;
create trigger trg_riders_externo before update of estado on riders
  for each row execute function riders_externo_sigue_desconectado();
