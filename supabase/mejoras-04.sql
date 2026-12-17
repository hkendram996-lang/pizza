-- =====================================================================
--  Mejoras 04 · Agente de WhatsApp: instrucciones, horarios y zonas
--  Pega TODO este archivo en Supabase > SQL Editor > New query > Run
--  (se puede ejecutar más de una vez sin romper nada)
--
--  1. Límite de 4000 caracteres en las instrucciones del agente
--  2. Horario del local, horario de delivery y link de Google Maps
--  3. Factor de ruta para calcular la zona de envío
--  4. Zonas nuevas por km (hasta 15 km)
--
--  Al guardar settings, instrucciones_agente se recorta a 4000 caracteres.
--  Solo actúa cuando el guardado incluye esa columna (Ajustes > Guardar):
--  encender o apagar el agente no toca un texto largo que ya exista.
-- =====================================================================

-- ---------- 1. Instrucciones del agente ----------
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

-- ---------- 2. Horarios y link de Google Maps ----------
alter table settings add column if not exists horario_local text;
alter table settings add column if not exists horario_delivery text;
alter table settings add column if not exists link_maps text;
-- El horario actual pasa a ser el del local (solo la primera vez)
update settings set horario_local = horario
  where horario_local is null and horario is not null;

-- ---------- 3. Factor de ruta ----------
-- La distancia en línea recta se multiplica por este factor para estimar la distancia por calle
alter table settings add column if not exists factor_ruta numeric not null default 1.3;

create or replace function zona_para(p_lat float8, p_lng float8)
returns setof zones language sql stable as $$
  select z.* from zones z, settings s
  where s.id = 1 and z.activo
    and distancia_km(s.local_lat, s.local_lng, p_lat, p_lng) * coalesce(s.factor_ruta, 1.3) <= z.radio_km
  order by z.radio_km
  limit 1;
$$;

-- ---------- 4. Zonas de envío ----------
-- Se activan (o crean) estas zonas y se desactivan las demás. Las zonas viejas no se
-- borran porque los pedidos anteriores las usan. Más de 15 km queda fuera de cobertura.
do $$
declare
  t int[];
  zid int;
begin
  foreach t slice 1 in array array[
    [1, 11], [3, 14], [4, 16], [5, 18], [6, 20], [7, 22], [8, 24],
    [9, 26], [10, 28], [11, 31], [12, 34], [13, 36], [14, 38], [15, 41]
  ] loop
    select id into zid from zones
      where nombre = 'Hasta ' || t[1] || ' km' and radio_km = t[1]
      order by id limit 1;
    if zid is null then
      insert into zones (nombre, radio_km, tarifa, minutos, activo)
      values ('Hasta ' || t[1] || ' km', t[1], t[2], 20 + 2 * t[1], true);
    else
      update zones set tarifa = t[2], minutos = 20 + 2 * t[1], activo = true where id = zid;
    end if;
    zid := null;
  end loop;

  update zones set activo = false
  where activo and not (radio_km in (1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15)
                        and nombre = 'Hasta ' || radio_km::int || ' km');
end $$;
