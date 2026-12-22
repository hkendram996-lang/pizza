-- =====================================================================
--  Mejoras 06 · Reservas de mesa
--  Pega TODO este archivo en Supabase > SQL Editor > New query > Run
--  (se puede ejecutar más de una vez sin romper nada)
--
--  El agente de WhatsApp crea las reservas (quedan 'pendiente') y la caja
--  las confirma desde Pedidos → 📅 Reservas.
-- =====================================================================

create table if not exists reservas (
  id serial primary key,
  telefono text not null,
  nombre text not null,
  fecha date not null,
  hora time not null,
  personas int not null check (personas > 0),
  observaciones text,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'confirmada', 'cancelada')),
  created_at timestamptz not null default now(),
  confirmada_at timestamptz
);
create index if not exists reservas_fecha_idx on reservas (fecha, hora) where estado <> 'cancelada';
create index if not exists reservas_tel_idx on reservas (telefono, fecha);

-- El servidor (agente y API) usa la clave service_role
grant all on table reservas to service_role;
grant usage, select on sequence reservas_id_seq to service_role;

-- El panel solo lee (las escrituras pasan por la API): solo el personal aprobado
alter table reservas enable row level security;
grant select on table reservas to authenticated;
drop policy if exists "personal" on reservas;
create policy "personal" on reservas for select to authenticated using (es_staff());

-- Tiempo real: el panel se actualiza solo
do $$
begin
  alter publication supabase_realtime add table reservas;
exception when duplicate_object or undefined_object then null;
end $$;
