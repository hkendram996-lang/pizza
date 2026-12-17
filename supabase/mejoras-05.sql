-- =====================================================================
--  Mejoras 05 · Textos del menú web
--  Pega TODO este archivo en Supabase > SQL Editor > New query > Run
--  (se puede ejecutar más de una vez sin romper nada)
--
--  Columnas para editar desde Ajustes → Negocio y agente → Menú web.
--  Arrancan con los textos que el menú muestra hoy.
--  En menu_tip: *texto* va en negrita y {recomendada} es la pizza sugerida.
-- =====================================================================

alter table settings add column if not exists menu_etiqueta text
  default 'Pizzas salvajes 🐒🍕';
alter table settings add column if not exists menu_titulo text
  default 'Una selva en plena ciudad';
alter table settings add column if not exists menu_subtitulo text
  default 'Pizzas de autor con hongos, frutos y esencias de nuestra tierra. Mirá el menú, armá tu pedido y mandalo por WhatsApp en 3 toques.';
alter table settings add column if not exists menu_tip text
  default 'Si te gusta lo intenso, probá la *{recomendada}* 🔥 Y si buscás algo diferente, la *Motojobobo* no se parece a nada que hayas probado.';

-- Por si alguna quedó vacía: se completa con el texto inicial
update settings set
  menu_etiqueta  = coalesce(nullif(trim(menu_etiqueta), ''),  'Pizzas salvajes 🐒🍕'),
  menu_titulo    = coalesce(nullif(trim(menu_titulo), ''),    'Una selva en plena ciudad'),
  menu_subtitulo = coalesce(nullif(trim(menu_subtitulo), ''), 'Pizzas de autor con hongos, frutos y esencias de nuestra tierra. Mirá el menú, armá tu pedido y mandalo por WhatsApp en 3 toques.'),
  menu_tip       = coalesce(nullif(trim(menu_tip), ''),       'Si te gusta lo intenso, probá la *{recomendada}* 🔥 Y si buscás algo diferente, la *Motojobobo* no se parece a nada que hayas probado.')
where id = 1;
