-- Jara App · 0074 · Videos en los partidos, y suben jugadores de cualquier plantel
--
-- Pedido del club (12 dic): en "Del plantel" de cada partido (0071) también
-- se pueden subir videos, y no solo el plantel del partido: cualquier jugador
-- del club (de cualquier plantel) puede subir fotos y videos a cualquier
-- partido, desde el día del partido.
--
-- Los videos tampoco pasan por Supabase: el mini programa de Apps Script del
-- club abre una subida "reanudable" en el Drive (unidad "Fotos y Videos") y el
-- teléfono le manda el video en trozos de 5 MB. Al terminar, el mini programa
-- devuelve el id del archivo con una firma 'video:<archivo>:<partido>:<persona>'
-- y la base lo anota igual que una foto.
--
-- Quién sube: cualquier persona activa que esté en algún plantel del club
-- (jugador, capitán, tesorero o cuerpo técnico), los refuerzos del partido y
-- los administradores. Las cuentas de prueba no. Desde el día del partido.
-- Topes por persona y partido: 60 fotos y 10 videos (de hasta 300 MB cada uno,
-- lo revisa el teléfono y el mini programa).
-- Quién borra: igual que antes (quien la subió, el capitán del plantel del
-- partido y los administradores).
--
-- Revisión: no toca plata. Cambia quién puede subir fotos (permiso de 0071).
-- La revisa el administrador de la app antes de correrla.

alter table public.fotos_plantel
  add column tipo text not null default 'foto' check (tipo in ('foto', 'video'));

create function public.fotos_plantel_tope_videos()
returns int language sql immutable as $$ select 10 $$;

-- ¿Puedo subir fotos y videos a este partido? Ahora: cualquiera de un plantel del club.
create or replace function public.fotos_plantel_puedo_subir(p_partido uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.partidos p
     where p.id = p_partido and p.club_id = public.mi_club_id()
       and p.fecha <= public.hoy()
       and public.mi_persona_id() is not null
       and not public.soy_cuenta_de_prueba()
       and (public.soy_admin()
            or exists (select 1 from public.persona_equipos pe
                         join public.equipos e on e.id = pe.equipo_id
                        where pe.persona_id = public.mi_persona_id() and e.club_id = p.club_id)
            or exists (select 1 from public.partido_refuerzos r
                        where r.partido_id = p.id and r.persona_id = public.mi_persona_id())));
$$;

-- El ticket para subir: sirve para fotos y para videos. Dice cuántas de cada una quedan.
create or replace function public.fotos_plantel_permiso(p_partido uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p record;
  c public.fotos_plantel_config;
  v_yo uuid := public.mi_persona_id();
  v_fotos int;
  v_videos int;
  v_carpeta text;
  v_datos text;
  v_firma text;
begin
  if v_yo is null then raise exception 'Tu cuenta no está en la nómina del club'; end if;
  select pa.*, e.nombre as equipo into p
    from public.partidos pa join public.equipos e on e.id = pa.equipo_id
   where pa.id = p_partido and pa.club_id = public.mi_club_id();
  if not found then raise exception 'No encontramos ese partido'; end if;
  if not public.fotos_plantel_puedo_subir(p_partido) then
    if p.fecha > public.hoy() then raise exception 'Las fotos se suben desde el día del partido'; end if;
    raise exception 'Solo suben fotos y videos los jugadores y el cuerpo técnico del club';
  end if;
  select * into c from public.fotos_plantel_config where id = 1;
  if c.url is null or c.secreto is null then
    raise exception 'Todavía no está conectado el Drive de fotos. Avísale a un administrador.';
  end if;
  select count(*) filter (where tipo = 'foto'), count(*) filter (where tipo = 'video')
    into v_fotos, v_videos
    from public.fotos_plantel where partido_id = p_partido and persona_id = v_yo;
  if v_fotos >= public.fotos_plantel_tope() and v_videos >= public.fotos_plantel_tope_videos() then
    raise exception 'Ya subiste el máximo de fotos y videos de este partido';
  end if;
  v_carpeta := to_char(p.fecha, 'YYYY-MM-DD') || ' ' || p.equipo || ' vs ' || p.rival;
  v_datos := translate(encode(convert_to(jsonb_build_object(
               'p', p_partido, 'q', v_yo, 'c', left(v_carpeta, 90),
               'v', extract(epoch from now() + interval '2 hours')::bigint)::text, 'UTF8'), 'base64'),
             E'\n\r', '');
  v_firma := public.fotos_plantel_firma(v_datos);
  return jsonb_build_object('url', c.url, 'ticket', v_datos || '.' || v_firma,
                            'quedan', greatest(public.fotos_plantel_tope() - v_fotos, 0),
                            'quedan_videos', greatest(public.fotos_plantel_tope_videos() - v_videos, 0));
end;
$$;

-- Anota una foto o un video que el mini programa acaba de guardar.
-- Foto: firma 'subida:<archivo>:<partido>:<persona>'. Video: 'video:...'.
drop function public.fotos_plantel_guardar(uuid, text, text, int, int);
create function public.fotos_plantel_guardar(p_partido uuid, p_archivo text, p_firma text,
                                             p_ancho int default null, p_alto int default null,
                                             p_tipo text default 'foto')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_yo uuid := public.mi_persona_id();
  v_tipo text := coalesce(p_tipo, 'foto');
  v_esperada text;
  v_tope int;
  v_id uuid;
begin
  if v_yo is null then raise exception 'Tu cuenta no está en la nómina del club'; end if;
  if v_tipo not in ('foto', 'video') then raise exception 'Archivo no válido'; end if;
  if not public.fotos_plantel_puedo_subir(p_partido) then
    raise exception 'Solo suben fotos y videos los jugadores y el cuerpo técnico del club';
  end if;
  if p_archivo is null or p_archivo !~ '^[A-Za-z0-9_-]{10,100}$' then raise exception 'Archivo no válido'; end if;
  v_esperada := public.fotos_plantel_firma(case v_tipo when 'video' then 'video:' else 'subida:' end
                                           || p_archivo || ':' || p_partido || ':' || v_yo);
  if v_esperada is null or p_firma is distinct from v_esperada then
    raise exception 'Ese archivo no lo guardó el Drive del club';
  end if;
  -- Candado por persona y partido para que el tope no se pase con dos subidas a la vez.
  perform pg_advisory_xact_lock(hashtext('fotos-plantel-' || p_partido || v_yo));
  v_tope := case v_tipo when 'video' then public.fotos_plantel_tope_videos() else public.fotos_plantel_tope() end;
  if (select count(*) from public.fotos_plantel
       where partido_id = p_partido and persona_id = v_yo and tipo = v_tipo) >= v_tope then
    if v_tipo = 'video' then
      raise exception 'Ya subiste % videos de este partido, que es el máximo', v_tope;
    end if;
    raise exception 'Ya subiste % fotos de este partido, que es el máximo', v_tope;
  end if;
  insert into public.fotos_plantel (club_id, partido_id, persona_id, archivo_id, ancho, alto, tipo)
  values (public.mi_club_id(), p_partido, v_yo, p_archivo,
          case when p_ancho between 1 and 20000 then p_ancho end,
          case when p_alto between 1 and 20000 then p_alto end,
          v_tipo)
  on conflict (archivo_id) do nothing
  returning id into v_id;
  return v_id;
end;
$$;

-- Las fotos y videos de un partido (los más antiguos primero) y si puedo subir.
create or replace function public.fotos_plantel_de_partido(p_partido uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_equipo uuid;
begin
  if public.mi_persona_id() is null then raise exception 'Tu cuenta no está en la nómina del club'; end if;
  select equipo_id into v_equipo from public.partidos where id = p_partido and club_id = public.mi_club_id();
  if not found then raise exception 'No encontramos ese partido'; end if;
  return jsonb_build_object(
    'puedo_subir', public.fotos_plantel_puedo_subir(p_partido)
                   and exists (select 1 from public.fotos_plantel_config where id = 1 and url is not null and secreto is not null),
    'fotos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', f.id, 'archivo_id', f.archivo_id, 'ancho', f.ancho, 'alto', f.alto, 'tipo', f.tipo,
               'creado_en', f.creado_en, 'persona_id', f.persona_id, 'nombre', pr.nombre,
               'puedo_borrar', f.persona_id = public.mi_persona_id() or public.soy_admin()
                               or public.soy_encargado(v_equipo))
             order by f.creado_en, f.id)
        from public.fotos_plantel f
        join public.personas pr on pr.id = f.persona_id
       where f.partido_id = p_partido), '[]'::jsonb));
end;
$$;

-- Aviso al teléfono: ahora dice si subieron fotos o un video.
create or replace function public.push_fotos_plantel()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p public.partidos;
  v_nombre text;
begin
  select * into p from public.partidos where id = new.partido_id;
  if found and not exists (select 1 from public.push_cola
                            where etiqueta = 'fotos-plantel-' || p.id and creado_en > now() - interval '6 hours') then
    select split_part(nombre, ' ', 1) into v_nombre from public.personas where id = new.persona_id;
    perform public.push_encolar(p.club_id, p.equipo_id, null, p.id, 'fotos',
      case new.tipo when 'video' then 'Video nuevo del partido vs ' else 'Fotos nuevas del plantel vs ' end || p.rival,
      coalesce(v_nombre, 'Alguien del club') || case new.tipo when 'video' then ' subió un video del partido.'
                                                               else ' subió fotos del partido.' end,
      '/partidos/' || p.id, 'fotos-plantel-' || p.id);
  end if;
  return null;
exception when others then
  return null; -- un aviso que falla nunca impide guardar la foto
end;
$$;

revoke all on function public.fotos_plantel_tope_videos() from public, anon, authenticated;
revoke all on function public.fotos_plantel_guardar(uuid, text, text, int, int, text) from public, anon;
grant execute on function public.fotos_plantel_guardar(uuid, text, text, int, int, text) to authenticated;
