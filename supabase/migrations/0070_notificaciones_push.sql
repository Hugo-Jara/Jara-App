-- Jara App · 0070 · Notificaciones al teléfono (push)
--
-- Cada persona activa las notificaciones en Ajustes, en cada teléfono, y elige
-- cuáles quiere. Vienen encendidas: partido nuevo, recordatorio de inscribirse,
-- comunicaciones (avisos y boletín), votar al jugador del partido, multas y,
-- para el cuerpo técnico, bajas de jugadores. Vienen apagadas: resultados,
-- tabla, fotos y entrenamiento nuevo.
--   - push_suscripciones: un teléfono por fila (la dirección del servicio de
--     push y sus llaves públicas). Cerrada a la app: solo RPC.
--   - push_cola: lo que hay que avisar. La llenan solos unos triggers:
--       · partido nuevo de tu plantel (de la liga, solo si es dentro de 14 días,
--         porque la liga trae el fixture entero de una),
--       · recordatorio de inscribirse 4, 2 y 1 día antes, solo a quien no ha
--         respondido (pg_cron, se programa aparte),
--       · aviso de Comunicaciones nuevo o "volver a notificar",
--       · boletín publicado por primera vez,
--       · votar al jugador del partido: al abrirse la votación y 2 días
--         después del partido, solo a quien puede votar y no ha votado,
--       · resultado nuevo, tabla actualizada, fotos del partido,
--       · entrenamiento nuevo,
--       · multa por bajarse tarde de un entrenamiento (solo a quien la debe),
--       · al cuerpo técnico, cuando un jugador se baja de un partido que viene.
--   - push_config: dirección de la función que manda (hugojara.cl/api/push) y
--     un secreto compartido con ella. Se llena aparte (no va en el repo).
-- Al dejar algo en la cola, la base llama a la función con pg_net. La función
-- pide con push_tomar los teléfonos que corresponden y borra con push_limpiar
-- los que ya no existen. Ambas exigen el secreto.
--
-- Las cuentas de prueba no reciben notificaciones.
-- Revisión: no toca plata ni permisos existentes. La revisa el administrador.

create table public.push_suscripciones (
  endpoint    text primary key check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
  persona_id  uuid not null references public.personas(id) on delete cascade,
  p256dh      text not null check (char_length(p256dh) between 80 and 100),
  auth        text not null check (char_length(auth) between 16 and 30),
  partidos       boolean not null default true,
  recordatorios  boolean not null default true,
  comunicaciones boolean not null default true,
  multas         boolean not null default true,
  bajas          boolean not null default true,
  mvp            boolean not null default true,
  resultados     boolean not null default false,
  tabla          boolean not null default false,
  fotos          boolean not null default false,
  entrenamientos boolean not null default false,
  creada_en   timestamptz not null default now(),
  cambiada_en timestamptz not null default now()
);
create index push_suscripciones_persona_idx on public.push_suscripciones (persona_id);

create table public.push_cola (
  id          bigint generated always as identity primary key,
  club_id     uuid not null references public.clubes(id) on delete cascade,
  equipo_id   uuid references public.equipos(id) on delete cascade,  -- null = todo el club
  persona_id  uuid references public.personas(id) on delete cascade,     -- solo a esta persona
  partido_id  uuid references public.partidos(id) on delete cascade,
  solo_sin_respuesta boolean not null default false,  -- recordatorio: solo a quien no ha respondido
  solo_tecnicos boolean not null default false,       -- solo al cuerpo técnico del plantel
  sin_persona uuid,                                   -- a todos menos a esta persona
  solo_votantes boolean not null default false,       -- MVP: solo a quien puede votar y no ha votado
  tipo        text not null check (tipo in ('partidos', 'recordatorios', 'comunicaciones', 'multas', 'bajas', 'mvp',
                                            'resultados', 'tabla', 'fotos', 'entrenamientos')),
  titulo      text not null,
  cuerpo      text not null,
  url         text not null,
  etiqueta    text not null,
  creado_en   timestamptz not null default now(),
  tomado_en   timestamptz
);
create index push_cola_pendientes_idx on public.push_cola (creado_en) where tomado_en is null;

create table public.push_config (
  id       boolean primary key default true check (id),
  url      text,
  secreto  text
);
insert into public.push_config (id) values (true) on conflict do nothing;

alter table public.push_suscripciones enable row level security;
alter table public.push_cola enable row level security;
alter table public.push_config enable row level security;
revoke all on public.push_suscripciones, public.push_cola, public.push_config from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Desde la app (Ajustes)

-- p_avisos: {"partidos": true, "tabla": false, ...}; lo que no venga queda como estaba
-- (o como viene por defecto, si el teléfono es nuevo).
create function public.push_guardar(p_endpoint text, p_p256dh text, p_auth text, p_avisos jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_persona uuid := public.mi_persona_id();
  v public.push_suscripciones;
  a jsonb := coalesce(p_avisos, '{}'::jsonb);
begin
  if v_persona is null then raise exception 'Primero entra a la app' using errcode = '42501'; end if;
  if public.soy_cuenta_de_prueba() then
    raise exception 'Las cuentas de prueba no reciben notificaciones' using errcode = '42501';
  end if;
  -- Si otra persona entra en el mismo teléfono, el teléfono pasa a ser suyo.
  insert into public.push_suscripciones (endpoint, persona_id, p256dh, auth)
  values (p_endpoint, v_persona, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set persona_id = excluded.persona_id, p256dh = excluded.p256dh, auth = excluded.auth
  returning * into v;
  update public.push_suscripciones set
    partidos       = coalesce((a->>'partidos')::boolean, v.partidos),
    recordatorios  = coalesce((a->>'recordatorios')::boolean, v.recordatorios),
    comunicaciones = coalesce((a->>'comunicaciones')::boolean, v.comunicaciones),
    multas         = coalesce((a->>'multas')::boolean, v.multas),
    bajas          = coalesce((a->>'bajas')::boolean, v.bajas),
    mvp            = coalesce((a->>'mvp')::boolean, v.mvp),
    resultados     = coalesce((a->>'resultados')::boolean, v.resultados),
    tabla          = coalesce((a->>'tabla')::boolean, v.tabla),
    fotos          = coalesce((a->>'fotos')::boolean, v.fotos),
    entrenamientos = coalesce((a->>'entrenamientos')::boolean, v.entrenamientos),
    cambiada_en    = now()
  where endpoint = p_endpoint;
end;
$$;

create function public.push_quitar(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from public.push_suscripciones
   where endpoint = p_endpoint and persona_id = public.mi_persona_id();
$$;

-- Qué tiene elegido este teléfono (null si no tiene notificaciones activas).
create function public.push_mis_avisos(p_endpoint text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('partidos', s.partidos, 'recordatorios', s.recordatorios,
           'comunicaciones', s.comunicaciones, 'multas', s.multas, 'bajas', s.bajas, 'mvp', s.mvp, 'resultados', s.resultados,
           'tabla', s.tabla, 'fotos', s.fotos, 'entrenamientos', s.entrenamientos)
    from public.push_suscripciones s
   where s.endpoint = p_endpoint and s.persona_id = public.mi_persona_id();
$$;

-- ---------------------------------------------------------------------------
-- La cola

-- Le avisa a hugojara.cl/api/push que hay algo nuevo. Si pg_net no está o falta
-- la configuración, no hace nada (y nunca hace fallar lo que se estaba guardando).
create function public.push_despertar()
returns void language plpgsql security definer set search_path = public as $$
declare
  c public.push_config;
begin
  select * into c from public.push_config where id;
  if c.url is null or c.secreto is null then return; end if;
  begin
    execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := $2, timeout_milliseconds := 10000)'
      using c.url, jsonb_build_object('Content-Type', 'application/json', 'x-push-secreto', c.secreto);
  exception when others then
    null;
  end;
end;
$$;

create function public.push_encolar(p_club uuid, p_equipo uuid, p_persona uuid, p_partido uuid,
                                    p_tipo text, p_titulo text, p_cuerpo text, p_url text, p_etiqueta text,
                                    p_solo_sin_respuesta boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.push_cola (club_id, equipo_id, persona_id, partido_id, solo_sin_respuesta,
                                tipo, titulo, cuerpo, url, etiqueta)
  values (p_club, p_equipo, p_persona, p_partido, p_solo_sin_respuesta,
          p_tipo, left(p_titulo, 120), left(p_cuerpo, 240), p_url, p_etiqueta);
  perform public.push_despertar();
end;
$$;

-- "sáb 6 dic"
create function public.push_dia(d date)
returns text language sql immutable set search_path = public as $$
  select (array['dom','lun','mar','mié','jue','vie','sáb'])[extract(dow from d)::int + 1] || ' '
      || extract(day from d)::int || ' '
      || (array['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'])[extract(month from d)::int];
$$;

-- "sáb 6 dic · citación 10:30 · Cancha 2"
create function public.push_cuando(p public.partidos)
returns text language sql stable set search_path = public as $$
  select concat_ws(' · ', public.push_dia(p.fecha),
    case when p.citacion is not null then 'citación ' || to_char(p.citacion, 'HH24:MI')
         when p.hora_inicio is not null then to_char(p.hora_inicio, 'HH24:MI') end,
    nullif(btrim(p.cancha), ''));
$$;

-- Partido nuevo del plantel. Los de la liga llegan con el fixture entero:
-- esos avisan solo si son dentro de 14 días (los demás, con el recordatorio).
create function public.push_partido_nuevo()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.fecha >= public.hoy()
     and (new.liga_partido is null or new.fecha <= public.hoy() + 14) then
    perform public.push_encolar(new.club_id, new.equipo_id, null, new.id, 'partidos',
      'Partido nuevo: vs ' || new.rival, public.push_cuando(new) || '. ¿Vas?',
      '/partidos/' || new.id, 'partido-' || new.id);
  end if;
  return null;
end;
$$;
create trigger push_partido_nuevo after insert on public.partidos
  for each row execute function public.push_partido_nuevo();

-- Recordatorio de inscribirse: 4, 2 y 1 día antes, solo a quien no ha
-- respondido (y el de votar al jugador del partido). Lo corre pg_cron una vez al día (se programa aparte).
create function public.push_recordar_partidos()
returns int language plpgsql security definer set search_path = public as $$
declare
  p public.partidos;
  v_dias int;
  n int := 0;
begin
  for p in select * from public.partidos
            where fecha in (public.hoy() + 1, public.hoy() + 2, public.hoy() + 4)
              and goles_favor is null loop
    v_dias := p.fecha - public.hoy();
    perform public.push_encolar(p.club_id, p.equipo_id, null, p.id, 'recordatorios',
      case v_dias when 1 then 'Mañana juegas vs ' || p.rival || ' y no te has inscrito'
                  else 'En ' || v_dias || ' días juegas vs ' || p.rival || '. ¿Vas?' end,
      public.push_cuando(p) || '. Dinos si vas, si tienes duda o si no puedes.',
      '/partidos/' || p.id, 'partido-' || p.id, true);
    n := n + 1;
  end loop;
  -- Votar al jugador del partido: recordatorio 2 días después.
  for p in select * from public.partidos where fecha = public.hoy() - 2 and goles_favor is not null loop
    perform public.push_mvp(p, true);
  end loop;
  return n;
end;
$$;

-- Resultado nuevo (la primera vez que se anota el marcador).
create function public.push_resultado()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.goles_favor is not null and old.goles_favor is null then
    perform public.push_encolar(new.club_id, new.equipo_id, null, new.id, 'resultados',
      case when new.goles_favor > new.goles_contra then 'Ganamos ' when new.goles_favor < new.goles_contra then 'Perdimos '
           else 'Empatamos ' end || new.goles_favor || '-' || new.goles_contra || ' vs ' || new.rival,
      'Mira el resultado y las estadísticas del partido.', '/partidos/' || new.id, 'resultado-' || new.id);
    perform public.push_mvp(new);
  end if;
  return null;
end;
$$;
create trigger push_resultado after update of goles_favor on public.partidos
  for each row execute function public.push_resultado();

-- Votar al jugador del partido: cuando la votación se abre (hay resultado y
-- se anotó quién jugó, en cualquier orden) y, en el recordatorio diario, 2
-- días después del partido. Solo a quien puede votar y todavía no vota.
create function public.push_mvp(p public.partidos, p_recordatorio boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.mvp_abierta(p)
     and not exists (select 1 from public.push_cola
                      where etiqueta = 'mvp-' || p.id and creado_en > now() - interval '12 hours') then
    insert into public.push_cola (club_id, equipo_id, partido_id, solo_votantes, tipo, titulo, cuerpo, url, etiqueta)
    values (p.club_id, p.equipo_id, p.id, true, 'mvp',
            left(case when p_recordatorio then 'Todavía no votas al mejor vs ' || p.rival
                      else '¿Quién fue el mejor vs ' || p.rival || '?' end, 120),
            'Vota por el jugador del partido. Tienes hasta el ' || public.push_dia(p.fecha + 6) || '.',
            '/partidos/' || p.id, 'mvp-' || p.id);
    perform public.push_despertar();
  end if;
end;
$$;

create function public.push_mvp_jugadores()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p public.partidos;
begin
  select * into p from public.partidos where id = new.partido_id;
  if found then perform public.push_mvp(p); end if;
  return null;
end;
$$;
create trigger push_mvp_jugadores after insert on public.partido_jugadores
  for each row execute function public.push_mvp_jugadores();

-- Tabla actualizada (como mucho un aviso por plantel cada 6 horas: la liga
-- puede traer varias tablas por plantel de una vez).
create function public.push_tabla()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if jsonb_array_length(new.filas) > 0
     and (tg_op = 'INSERT' or new.filas is distinct from old.filas)
     and not exists (select 1 from public.push_cola
                      where etiqueta = 'tabla-' || new.equipo_id and creado_en > now() - interval '6 hours') then
    perform public.push_encolar(new.club_id, new.equipo_id, null, null, 'tabla',
      'Se actualizó la tabla', 'Mira cómo va el plantel en la liga.', '/partidos?v=tabla', 'tabla-' || new.equipo_id);
  end if;
  return null;
end;
$$;
create trigger push_tabla after insert or update of filas on public.tablas_posiciones
  for each row execute function public.push_tabla();

-- Llegaron las fotos de un partido.
create function public.push_fotos()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p public.partidos;
begin
  select * into p from public.partidos where id = new.partido_id;
  if found then
    perform public.push_encolar(p.club_id, p.equipo_id, null, p.id, 'fotos',
      'Llegaron las fotos vs ' || p.rival, 'Búscate en las fotos del partido.',
      '/partidos/' || p.id, 'fotos-' || p.id);
  end if;
  return null;
end;
$$;
create trigger push_fotos after insert on public.partido_fotos
  for each row execute function public.push_fotos();

-- Entrenamiento nuevo (para todo el club).
create function public.push_entrenamiento()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.fecha >= public.hoy() then
    perform public.push_encolar(new.club_id, null, null, null, 'entrenamientos',
      'Entrenamiento nuevo',
      concat_ws(' · ', public.push_dia(new.fecha), to_char(new.hora_inicio, 'HH24:MI'), nullif(btrim(new.lugar), ''))
        || '. Cupo ' || new.cupo || '.',
      '/entrenar', 'entrenamiento-' || new.id);
  end if;
  return null;
end;
$$;
create trigger push_entrenamiento after insert on public.entrenamientos
  for each row execute function public.push_entrenamiento();

-- Multa por bajarse tarde de un entrenamiento: solo a quien la tiene que pagar
-- (la persona, o quien anotó al invitado).
create function public.push_multa()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  e public.entrenamientos;
begin
  if new.estado = 'baja_tarde' and old.estado <> 'baja_tarde' and not new.pagado and new.monto > 0
     and coalesce(new.persona_id, new.invitado_por) is not null then
    select * into e from public.entrenamientos where id = new.entrenamiento_id;
    perform public.push_encolar(e.club_id, null, coalesce(new.persona_id, new.invitado_por), null, 'multas',
      'Tienes una multa de $' || replace(to_char(new.monto, 'FM999G999G999'), ',', '.'),
      'Por bajarte el mismo día del entrenamiento del ' || public.push_dia(e.fecha) || '.',
      '/entrenar', 'multa-' || new.id);
  end if;
  return null;
end;
$$;
create trigger push_multa after update of estado on public.entrenamiento_inscritos
  for each row execute function public.push_multa();

-- Aviso de Comunicaciones nuevo, o editado con "volver a notificar" (sube la versión).
create function public.push_aviso()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.retirado_en is null and (tg_op = 'INSERT' or new.version > old.version) then
    perform public.push_encolar(new.club_id, new.equipo_id, null, null, 'comunicaciones',
      new.titulo, new.mensaje, '/noticias?tab=aviso', 'aviso-' || new.id);
  end if;
  return null;
end;
$$;
create trigger push_aviso after insert or update of version on public.avisos
  for each row execute function public.push_aviso();

-- Boletín publicado por primera vez (no al subir ediciones antiguas ni al corregir).
create function public.push_boletin()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.estado = 'publicada' and old.publicada_en is null and new.origen = 'editor' then
    perform public.push_encolar(new.club_id, null, null, null, 'comunicaciones',
      'Salió El Jara Informa N° ' || new.numero,
      coalesce(nullif(btrim(new.titulo), ''), 'Ya puedes leer la edición nueva.'),
      '/noticias?edicion=' || new.id, 'boletin-' || new.id);
  end if;
  return null;
end;
$$;
create trigger push_boletin after update of estado on public.boletin_ediciones
  for each row execute function public.push_boletin();

-- Al cuerpo técnico: un jugador se bajó de un partido que viene (pedido de los
-- cuerpos técnicos). Solo cuando cambia a "baja", no si ya estaba de baja.
create function public.push_baja()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p public.partidos;
  v_nombre text;
begin
  if new.estado = 'baja' and (tg_op = 'INSERT' or old.estado <> 'baja') then
    select * into p from public.partidos where id = new.partido_id;
    if p.fecha >= public.hoy() and p.goles_favor is null then
      select nombre into v_nombre from public.personas where id = new.persona_id;
      insert into public.push_cola (club_id, equipo_id, partido_id, solo_tecnicos, sin_persona,
                                    tipo, titulo, cuerpo, url, etiqueta)
      values (p.club_id, p.equipo_id, p.id, true, new.persona_id, 'bajas',
              left(coalesce(v_nombre, 'Un jugador') || ' se bajó vs ' || p.rival, 120),
              left(public.push_cuando(p) || coalesce('. Nota: ' || nullif(btrim(new.nota), ''), '.'), 240),
              '/partidos/' || p.id, 'baja-' || p.id || '-' || new.persona_id);
      perform public.push_despertar();
    end if;
  end if;
  return null;
end;
$$;
create trigger push_baja after insert or update of estado on public.partido_respuestas
  for each row execute function public.push_baja();

-- ---------------------------------------------------------------------------
-- Para la función que manda (hugojara.cl/api/push), con el secreto

create function public.push_secreto_ok(p_secreto text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.push_config
                  where id and secreto is not null and char_length(secreto) >= 32 and secreto = p_secreto);
$$;

-- Toma lo pendiente (del último día) y devuelve un envío por teléfono.
create function public.push_tomar(p_secreto text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ids bigint[];
begin
  if not public.push_secreto_ok(p_secreto) then raise exception 'No' using errcode = '42501'; end if;
  with tomados as (
    update public.push_cola set tomado_en = now()
     where id in (select id from public.push_cola
                   where tomado_en is null and creado_en > now() - interval '1 day'
                   for update skip locked)
    returning id)
  select array_agg(id) into v_ids from tomados;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth,
             'mensaje', jsonb_build_object('titulo', c.titulo, 'cuerpo', c.cuerpo,
                                           'url', c.url, 'etiqueta', c.etiqueta)))
      from public.push_cola c
      join public.personas p on p.club_id = c.club_id and p.estado <> 'inactivo' and p.prueba_roles is null
      join public.push_suscripciones s on s.persona_id = p.id
     where c.id = any(v_ids)
       and case c.tipo when 'partidos' then s.partidos when 'recordatorios' then s.recordatorios
                       when 'comunicaciones' then s.comunicaciones when 'multas' then s.multas
                       when 'bajas' then s.bajas when 'mvp' then s.mvp
                       when 'resultados' then s.resultados when 'tabla' then s.tabla
                       when 'fotos' then s.fotos when 'entrenamientos' then s.entrenamientos end
       and (c.persona_id is null or c.persona_id = p.id)
       and (c.sin_persona is null or c.sin_persona <> p.id)
       and (not c.solo_tecnicos or public.es_tecnico_de(p.id, c.equipo_id))
       -- MVP: también votan los refuerzos de otro plantel que jugaron.
       and (c.equipo_id is null or c.solo_votantes or exists (select 1 from public.persona_equipos pe
                                            where pe.persona_id = p.id and pe.equipo_id = c.equipo_id))
       and (not c.solo_votantes or (
             exists (select 1 from public.partidos pa, public.mvp_votantes(pa) v(id)
                      where pa.id = c.partido_id and v.id = p.id)
             and not exists (select 1 from public.partido_votos pv
                              where pv.partido_id = c.partido_id and pv.votante_id = p.id)))
       and (not c.solo_sin_respuesta or not exists (select 1 from public.partido_respuestas r
                                                     where r.partido_id = c.partido_id and r.persona_id = p.id))
     ), '[]'::jsonb);
end;
$$;

create function public.push_limpiar(p_secreto text, p_endpoints text[])
returns int language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  if not public.push_secreto_ok(p_secreto) then raise exception 'No' using errcode = '42501'; end if;
  delete from public.push_suscripciones where endpoint = any(p_endpoints);
  get diagnostics n = row_count;
  -- De paso, la cola no crece para siempre.
  delete from public.push_cola where creado_en < now() - interval '30 days';
  return n;
end;
$$;

revoke all on function
  public.push_guardar(text, text, text, jsonb), public.push_quitar(text),
  public.push_mis_avisos(text), public.push_despertar(),
  public.push_encolar(uuid, uuid, uuid, uuid, text, text, text, text, text, boolean),
  public.push_dia(date), public.push_cuando(public.partidos),
  public.push_partido_nuevo(), public.push_recordar_partidos(), public.push_resultado(), public.push_tabla(),
  public.push_mvp(public.partidos, boolean), public.push_mvp_jugadores(),
  public.push_fotos(), public.push_entrenamiento(), public.push_multa(), public.push_baja(), public.push_aviso(), public.push_boletin(),
  public.push_secreto_ok(text), public.push_tomar(text), public.push_limpiar(text, text[])
  from public, anon, authenticated;
grant execute on function public.push_guardar(text, text, text, jsonb),
  public.push_quitar(text), public.push_mis_avisos(text) to authenticated;
-- La función de Cloudflare entra con la llave pública (anon) y el secreto.
grant execute on function public.push_tomar(text), public.push_limpiar(text, text[]) to anon;
