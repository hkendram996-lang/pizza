-- Aplicar antes de publicar el flujo de reservas.
alter table public.customers add column if not exists reserva_pendiente jsonb;
