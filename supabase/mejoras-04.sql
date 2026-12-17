-- =====================================================================
--  Mejoras 04 · Límite de las instrucciones extra del agente IA
--  Pega TODO este archivo en Supabase > SQL Editor > New query > Run
--  (se puede ejecutar más de una vez sin romper nada)
--
--  Al guardar settings, instrucciones_agente se recorta a 4000 caracteres.
--  Solo actúa cuando el guardado incluye esa columna (Ajustes > Guardar):
--  encender o apagar el agente no toca un texto largo que ya exista.
-- =====================================================================

create or replace function settings_recortar_instrucciones() returns trigger
language plpgsql as $$
begin
  if new.instrucciones_agente is not null and char_length(new.instrucciones_agente) > 4000 then
    new.instrucciones_agente := left(new.instrucciones_agente, 4000);
  end if;
  return new;
end $$;

drop trigger if exists trg_settings_instrucciones on settings;
create trigger trg_settings_instrucciones
  before insert or update of instrucciones_agente on settings
  for each row execute function settings_recortar_instrucciones();
