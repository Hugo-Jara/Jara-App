-- Jara App · 0068 · Refuerzos en un partido
--
-- Pedido del club: a veces a un plantel le falta gente y juega con refuerzos,
-- ya sea un jugador de otro plantel (por ejemplo, uno del Junior en el Senior)
-- o una "galleta", alguien que no está en la app. El refuerzo se suma SOLO a
-- ese partido: no entra al plantel (persona_equipos no cambia), así que no
-- ensucia la nómina ni la planilla de Tesorería y la importación no lo toca.
--
--   - partido_refuerzos: quién reforzó cada partido.
--   - personas.galleta: la persona se creó como galleta desde un partido. Queda
--     en el club, sin plantel, como las galletas que ya existían. Si vuelve a
--     jugar se elige de la lista, no se crea de nuevo.
--   - Quién suma y quita refuerzos (puedo_sumar_refuerzos):
--       el capitán (encargado), en su plantel;
--       el cuerpo técnico (personas.cuerpo_tecnico), en sus planteles;
--       quien anota los partidos (personas.anota_partidos), en todos. Es el
--       permiso del encargado de Estadísticas.
--     Las cuentas de prueba no pueden (salvo como capitán de prueba, igual que
--     al programar partidos).
--   - partido_json trae 'refuerzos' y 'puedo_refuerzos'. El resto, igual que 0062.
--   - En el partido, el refuerzo aparece entre los que van, se puede marcar en
--     "¿Quiénes jugaron?" y anotarle goles, asistencias y tarjetas (eso ya lo
--     aceptaba partido_resultado para cualquiera del club).
--   - estadisticas: sus números cuentan para él (tabla de todo el club y su
--     perfil), pero NO en la tabla del plantel que reforzó.
--   - Si el partido ya tiene resultado, al sumarlo queda como que jugó.
--   - Al quitar un refuerzo se borra también lo que tenía anotado en ese
--     partido (jugó, cifras y arco).
--
-- Revisión: cambia permisos (quién suma refuerzos) y crea personas (galletas).
-- No toca plata. La revisa el administrador de la app antes de correrla.

alter table public.personas add column if not exists galleta boolean not null default false;

create table if not exists public.partido_refuerzos (
  partido_id   uuid not null references public.partidos(id) on delete cascade,
  persona_id   uuid not null references public.personas(id) on delete cascade,
  agregado_por uuid references public.personas(id) on delete set null,
  creado_en    timestamptz not null default now(),
  primary key (partido_id, persona_id)
);
create index if not exists partido_refuerzos_persona_idx on public.partido_refuerzos (persona_id);
alter table public.partido_refuerzos enable row level security;
revoke all on public.partido_refuerzos from anon, authenticated;

-- ¿Puedo sumar o quitar refuerzos en los partidos de este plantel?
create or replace function public.puedo_sumar_refuerzos(p_equipo uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.soy_encargado(p_equipo)
      or (not public.soy_cuenta_de_prueba() and exists (
            select 1 from public.personas p join public.equipos e on e.id = p_equipo and e.club_id = p.club_id
             where p.id = public.mi_persona_id()
               and (p.anota_partidos
                    or (p.cuerpo_tecnico and exists (select 1 from public.persona_equipos pe
                                                       where pe.persona_id = p.id and pe.equipo_id = p_equipo)))));
$$;

-- Igual que en 0062, más 'refuerzos' y 'puedo_refuerzos'.
create or replace function public.partido_json(p public.partidos)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'equipo_id', p.equipo_id,
    'equipo', (select nombre from public.equipos where id = p.equipo_id),
    'rival', p.rival, 'torneo', p.torneo, 'fecha', p.fecha,
    'citacion', to_char(p.citacion, 'HH24:MI'), 'hora_inicio', to_char(p.hora_inicio, 'HH24:MI'), 'cancha', p.cancha, 'tercer_tiempo', p.tercer_tiempo,
    'goles_favor', p.goles_favor, 'goles_contra', p.goles_contra,
    'estadisticas', coalesce((
      select jsonb_agg(jsonb_build_object('persona_id', g.persona_id, 'nombre', pr.nombre, 'goles', g.goles,
                                          'asistencias', g.asistencias, 'amarillas', g.amarillas, 'rojas', g.rojas)
                       order by g.goles desc, g.asistencias desc, pr.nombre)
        from public.partido_estadisticas g join public.personas pr on pr.id = g.persona_id
       where g.partido_id = p.id), '[]'::jsonb),
    'jugaron', coalesce((
      select jsonb_agg(j.persona_id) from public.partido_jugadores j where j.partido_id = p.id), '[]'::jsonb),
    'es_mio', exists (select 1 from public.persona_equipos pe
                       where pe.persona_id = public.mi_persona_id() and pe.equipo_id = p.equipo_id),
    'puedo_editar', public.soy_encargado(p.equipo_id),
    'puedo_anotar', public.puedo_anotar(p.equipo_id),
    'puedo_refuerzos', public.puedo_sumar_refuerzos(p.equipo_id),
    'plantel', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'nombre', s.nombre) order by s.nombre)
        from (select distinct pr.id, pr.nombre
                from public.persona_equipos pe join public.personas pr on pr.id = pe.persona_id
               where pe.equipo_id = p.equipo_id and pr.estado = 'activo') s), '[]'::jsonb),
    'respuestas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'persona_id', r.persona_id, 'nombre', pr.nombre, 'estado', r.estado,
               'nota', r.nota, 'tercer_tiempo', r.tercer_tiempo,
               'tecnico', (pr.cuerpo_tecnico or pr.no_juega or coalesce(f.posicion in ('dt', 'ayudante'), false)),
               'arquero', coalesce(f.posicion = 'arquero', false)) order by r.actualizado_en)
        from public.partido_respuestas r join public.personas pr on pr.id = r.persona_id
        left join public.perfiles f on f.persona_id = r.persona_id
       where r.partido_id = p.id), '[]'::jsonb),
    -- 'de': los planteles del refuerzo (vacío si es galleta o socio sin plantel).
    'refuerzos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'persona_id', x.persona_id, 'nombre', pr.nombre, 'galleta', pr.galleta,
               'arquero', coalesce(f.posicion = 'arquero', false),
               'de', coalesce((select string_agg(e.nombre, ' · ' order by e.orden, e.nombre)
                                 from public.persona_equipos pe join public.equipos e on e.id = pe.equipo_id
                                where pe.persona_id = x.persona_id), ''))
             order by x.creado_en)
        from public.partido_refuerzos x join public.personas pr on pr.id = x.persona_id
        left join public.perfiles f on f.persona_id = x.persona_id
       where x.partido_id = p.id), '[]'::jsonb));
$$;

-- A quién se puede sumar como refuerzo en este partido: todos los del club que
-- no son del plantel (de otros planteles, galletas de antes y socios sin
-- plantel), menos los que ya están sumados.
--   [{ "id", "nombre", "apodo", "galleta", "planteles": ["Junior Sábado"] }]
create or replace function public.refuerzos_candidatos(p_partido uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  p public.partidos;
begin
  select * into p from public.partidos where id = p_partido and club_id = public.mi_club_id();
  if p.id is null then raise exception 'Ese partido no existe'; end if;
  if not public.puedo_sumar_refuerzos(p.equipo_id) then
    raise exception 'Solo el capitán, el cuerpo técnico o quien anota los partidos puede sumar refuerzos';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', pr.id, 'nombre', pr.nombre, 'apodo', pr.apodo, 'galleta', pr.galleta,
             'planteles', coalesce((select jsonb_agg(e.nombre order by e.orden, e.nombre)
                                      from public.persona_equipos pe join public.equipos e on e.id = pe.equipo_id
                                     where pe.persona_id = pr.id), '[]'::jsonb))
           order by pr.nombre)
      from public.personas pr
     where pr.club_id = p.club_id and pr.estado = 'activo' and pr.prueba_roles is null
       and not exists (select 1 from public.persona_equipos pe where pe.persona_id = pr.id and pe.equipo_id = p.equipo_id)
       and not exists (select 1 from public.partido_refuerzos x where x.partido_id = p.id and x.persona_id = pr.id)),
    '[]'::jsonb);
end;
$$;

-- Sumar un refuerzo a un partido. Devuelve el id de la persona.
--   p_persona: alguien del club que no es del plantel.
--   p_nombre:  si p_persona es nulo, una galleta nueva ("Nombre Apellido"). Si
--              ya hay una galleta con ese nombre (sin mirar tildes ni
--              mayúsculas), se usa esa.
create or replace function public.refuerzo_agregar(p_partido uuid, p_persona uuid default null, p_nombre text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  p public.partidos;
  v_persona uuid := p_persona;
  v_nombre text := nullif(regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), '');
begin
  select * into p from public.partidos where id = p_partido and club_id = public.mi_club_id();
  if p.id is null then raise exception 'Ese partido no existe'; end if;
  if not public.puedo_sumar_refuerzos(p.equipo_id) then
    raise exception 'Solo el capitán, el cuerpo técnico o quien anota los partidos puede sumar refuerzos';
  end if;

  if v_persona is null then
    if v_nombre is null then raise exception 'Escribe el nombre del refuerzo'; end if;
    if length(v_nombre) > 60 then raise exception 'El nombre es muy largo'; end if;
    if v_nombre !~ '\S+\s+\S+' then raise exception 'Escribe nombre y apellido de la galleta'; end if;
    select id into v_persona from public.personas
     where club_id = p.club_id and galleta and estado <> 'inactivo'
       and lower(public.sin_tildes(nombre)) = lower(public.sin_tildes(v_nombre))
     order by creado_en limit 1;
    if v_persona is null then
      insert into public.personas (club_id, nombre, galleta) values (p.club_id, v_nombre, true)
      returning id into v_persona;
    end if;
  elsif not exists (select 1 from public.personas
                     where id = v_persona and club_id = p.club_id and estado = 'activo' and prueba_roles is null) then
    raise exception 'Esa persona no está en la nómina del club';
  end if;

  if exists (select 1 from public.persona_equipos where persona_id = v_persona and equipo_id = p.equipo_id) then
    raise exception 'Ya es del plantel: responde en el partido como cualquier jugador';
  end if;
  if (select count(*) from public.partido_refuerzos where partido_id = p.id) >= 11 then
    raise exception 'Ya hay 11 refuerzos en este partido';
  end if;
  insert into public.partido_refuerzos (partido_id, persona_id, agregado_por)
  values (p.id, v_persona, public.mi_persona_id())
  on conflict do nothing;
  -- Si el partido ya tiene resultado, queda como que jugó (cuenta su PJ).
  if p.goles_favor is not null then
    insert into public.partido_jugadores (partido_id, persona_id) values (p.id, v_persona) on conflict do nothing;
  end if;
  return v_persona;
end;
$$;

-- Quitar un refuerzo de un partido, con lo que tenía anotado en ese partido.
create or replace function public.refuerzo_quitar(p_partido uuid, p_persona uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  p public.partidos;
begin
  select * into p from public.partidos where id = p_partido and club_id = public.mi_club_id();
  if p.id is null then raise exception 'Ese partido no existe'; end if;
  if not public.puedo_sumar_refuerzos(p.equipo_id) then
    raise exception 'Solo el capitán, el cuerpo técnico o quien anota los partidos puede quitar refuerzos';
  end if;
  if not exists (select 1 from public.partido_refuerzos where partido_id = p.id and persona_id = p_persona) then
    raise exception 'Esa persona no es refuerzo de este partido';
  end if;
  delete from public.partido_refuerzos where partido_id = p.id and persona_id = p_persona;
  delete from public.partido_jugadores where partido_id = p.id and persona_id = p_persona;
  delete from public.partido_estadisticas where partido_id = p.id and persona_id = p_persona;
  delete from public.partido_arqueros where partido_id = p.id and persona_id = p_persona;
end;
$$;

-- Igual que en 0025, pero en la tabla de uno o varios planteles no cuentan los
-- refuerzos: sus números son suyos, no del plantel que reforzaron. En la
-- tabla de todo el club (y en su perfil) sí cuentan.
create or replace function public.estadisticas(
  p_equipo uuid default null, p_anio int default null, p_equipos uuid[] default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_por_plantel boolean := p_equipo is not null or p_equipos is not null;
begin
  if public.mi_persona_id() is null then raise exception 'Tu cuenta no está en la nómina del club'; end if;
  return coalesce((
    with ps as (
      select p.id from public.partidos p
       where p.club_id = public.mi_club_id()
         and p.goles_favor is not null
         and (p_equipo is null or p.equipo_id = p_equipo)
         and (p_equipos is null or p.equipo_id = any (p_equipos))
         and (p_anio is null or extract(year from p.fecha) = p_anio)
    ), filas as (
      select j.partido_id, j.persona_id, 0 as goles, 0 as asistencias, 0 as amarillas, 0 as rojas
        from public.partido_jugadores j where j.partido_id in (select id from ps)
      union all
      select g.partido_id, g.persona_id, g.goles, g.asistencias, g.amarillas, g.rojas
        from public.partido_estadisticas g where g.partido_id in (select id from ps)
    ), contadas as (
      select f.* from filas f
       where not v_por_plantel
          or not exists (select 1 from public.partido_refuerzos x
                          where x.partido_id = f.partido_id and x.persona_id = f.persona_id)
    )
    select jsonb_agg(jsonb_build_object('persona_id', t.persona_id, 'nombre', t.nombre, 'pj', t.pj, 'goles', t.goles,
                                        'asistencias', t.asistencias, 'amarillas', t.amarillas, 'rojas', t.rojas)
                     order by t.goles desc, t.asistencias desc, t.nombre)
      from (select f.persona_id, pr.nombre, count(distinct f.partido_id)::int as pj,
                   sum(f.goles)::int as goles, sum(f.asistencias)::int as asistencias,
                   sum(f.amarillas)::int as amarillas, sum(f.rojas)::int as rojas
              from contadas f join public.personas pr on pr.id = f.persona_id
             group by f.persona_id, pr.nombre) t), '[]'::jsonb);
end;
$$;

revoke execute on function public.puedo_sumar_refuerzos(uuid) from public, anon, authenticated;
revoke execute on function public.refuerzos_candidatos(uuid) from public, anon;
revoke execute on function public.refuerzo_agregar(uuid, uuid, text) from public, anon;
revoke execute on function public.refuerzo_quitar(uuid, uuid) from public, anon;
revoke execute on function public.estadisticas(uuid, int, uuid[]) from public, anon;
grant execute on function public.refuerzos_candidatos(uuid) to authenticated;
grant execute on function public.refuerzo_agregar(uuid, uuid, text) to authenticated;
grant execute on function public.refuerzo_quitar(uuid, uuid) to authenticated;
grant execute on function public.estadisticas(uuid, int, uuid[]) to authenticated;
