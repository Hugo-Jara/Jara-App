-- Jara App · 0069 · Inscripción de equipos a la Copa Jarita
--
-- El Ministerio de Deportes del club organiza una copa donde juegan socios y
-- gente de fuera del Jara. Se inscribe el EQUIPO, no la persona: un delegado
-- (que también juega) llena un solo formulario con toda su lista.
--   - Página pública, sin cuenta (igual que el link de Compras): cualquiera con
--     el link inscribe un equipo. Nadie de fuera ve datos del club.
--   - Reglas: entre min_jugadores y max_jugadores por equipo (5 a 10), un
--     delegado por equipo, RUT válido, un RUT en un solo equipo de la copa,
--     nombre de equipo único, tope de equipos por copa (contra el spam).
--   - Al inscribir, el delegado recibe un link propio (token) para ver y
--     corregir su lista hasta el cierre. Corregir deja el equipo pendiente de
--     nuevo para que lo revisen otra vez.
--   - El público ve solo nombres de equipos y cuántos jugadores tienen; nunca
--     RUT ni teléfonos.
--   - Organizadores: administradores o personas con personas.organiza_copa
--     (se da por SQL). Ven todo, aprueban o rechazan, marcan quién pagó y
--     pueden cambiar la fecha de cierre. Las cuentas de prueba no.
--   - copas.como_pagar: texto que ve el delegado al inscribir (a quién y cómo
--     se paga). Se llena por SQL, no va en el repo.
--
-- Revisión: crea tablas nuevas y un permiso nuevo (organiza_copa). No toca
-- plata del club (el pago de la inscripción se anota a mano). La revisa el
-- administrador de la app.

alter table public.personas add column if not exists organiza_copa boolean not null default false;

create table public.copas (
  id             uuid primary key default gen_random_uuid(),
  club_id        uuid not null references public.clubes(id) on delete cascade,
  slug           text not null unique,
  nombre         text not null,
  cierre         timestamptz not null,
  min_jugadores  int not null default 5 check (min_jugadores >= 1),
  max_jugadores  int not null default 10,
  max_equipos    int not null default 40,
  como_pagar     text,
  creado_en      timestamptz not null default now(),
  check (max_jugadores >= min_jugadores)
);

create table public.copa_equipos (
  id          uuid primary key default gen_random_uuid(),
  copa_id     uuid not null references public.copas(id) on delete cascade,
  nombre      text not null check (length(nombre) between 2 and 40),
  camiseta    text not null check (length(camiseta) between 2 and 30),
  telefono    text not null,
  token       text not null unique,
  estado      text not null default 'pendiente' check (estado in ('pendiente', 'aprobado', 'rechazado')),
  pagado      boolean not null default false,
  comentario  text,
  creado_en   timestamptz not null default now(),
  editado_en  timestamptz
);
create unique index copa_equipos_nombre_idx on public.copa_equipos (copa_id, lower(nombre)) where estado <> 'rechazado';

create table public.copa_jugadores (
  id           uuid primary key default gen_random_uuid(),
  equipo_id    uuid not null references public.copa_equipos(id) on delete cascade,
  copa_id      uuid not null references public.copas(id) on delete cascade,
  orden        int not null,
  apellido     text not null,
  nombre       text not null,
  rut          text not null,
  anio_ingreso int,              -- null = no es del Jara
  es_delegado  boolean not null default false,
  activo       boolean not null default true  -- false si el equipo fue rechazado
);
create unique index copa_jugadores_rut_idx on public.copa_jugadores (copa_id, rut) where activo;
create index copa_jugadores_equipo_idx on public.copa_jugadores (equipo_id, orden);

alter table public.copas enable row level security;
alter table public.copa_equipos enable row level security;
alter table public.copa_jugadores enable row level security;
-- Sin políticas ni grants: solo se lee y escribe por las funciones de abajo.

-- La copa de este año: cierra al terminar el sábado 12 de diciembre (hora de Chile).
insert into public.copas (club_id, slug, nombre, cierre, min_jugadores, max_jugadores)
select id, 'jarita-2026', 'Copa Jarita 2026 · 3ª edición', timestamptz '2026-12-13 00:00:00-03', 5, 10
  from public.clubes order by creado_en limit 1
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- Ayudantes
-- ---------------------------------------------------------------------------
create or replace function public.copa_buscar(p_slug text)
returns public.copas language plpgsql stable security definer set search_path = public as $$
declare v public.copas;
begin
  select * into v from public.copas where slug = p_slug;
  if v.id is null then raise exception 'Esta copa no existe. Pide el link de nuevo.'; end if;
  return v;
end;
$$;

create or replace function public.copa_abierta(v public.copas)
returns boolean language sql stable as $$ select now() < v.cierre $$;

-- Quien organiza: administradores o personas con organiza_copa. Nunca una
-- cuenta de prueba.
create or replace function public.copa_puedo_organizar()
returns boolean language sql stable security definer set search_path = public as $$
  select not public.soy_cuenta_de_prueba() and (public.soy_admin() or coalesce(
    (select p.organiza_copa from public.personas p where p.id = public.mi_persona_id()), false));
$$;

create or replace function public.copa_exigir_organizar(v public.copas)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.copa_puedo_organizar() or v.club_id is distinct from public.mi_club_id() then
    raise exception 'Solo los organizadores de la copa pueden hacer esto';
  end if;
end;
$$;

-- Revisa el equipo que manda el formulario y lo guarda (nuevo o corregido).
-- p: {nombre, camiseta, telefono, jugadores: [{apellido, nombre, rut, anio, delegado}]}
create or replace function public.copa_guardar(v public.copas, p_equipo_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_nombre   text := regexp_replace(trim(coalesce(p->>'nombre', '')), '\s+', ' ', 'g');
  v_camiseta text := regexp_replace(trim(coalesce(p->>'camiseta', '')), '\s+', ' ', 'g');
  v_tel      text := regexp_replace(coalesce(p->>'telefono', ''), '[^0-9+]', '', 'g');
  v_lista    jsonb := coalesce(p->'jugadores', '[]'::jsonb);
  v_n        int;
  v_j        jsonb;
  v_i        int := 0;
  v_rut      text;
  v_ape      text;
  v_nom      text;
  v_anio     int;
  v_ruts     text[] := '{}';
  v_deleg    int := 0;
  v_otro     text;
  v_id       uuid := p_equipo_id;
begin
  if jsonb_typeof(v_lista) <> 'array' then raise exception 'Falta la lista de jugadores'; end if;
  v_n := jsonb_array_length(v_lista);
  if length(v_nombre) < 2 then raise exception 'Escribe el nombre del equipo'; end if;
  if length(v_nombre) > 40 then raise exception 'El nombre del equipo es muy largo (máximo 40 letras)'; end if;
  if length(v_camiseta) < 2 then raise exception 'Escribe el color de la camiseta'; end if;
  if length(v_camiseta) > 30 then raise exception 'El color de la camiseta es muy largo (máximo 30 letras)'; end if;
  if length(regexp_replace(v_tel, '[^0-9]', '', 'g')) not between 8 and 12 then
    raise exception 'Escribe un celular del delegado para contactarlo (por ejemplo +56 9 1234 5678)';
  end if;
  if v_n < v.min_jugadores then
    raise exception 'Un equipo necesita al menos % jugadores (contando al delegado). Tienes %.', v.min_jugadores, v_n;
  end if;
  if v_n > v.max_jugadores then
    raise exception 'Un equipo puede tener como máximo % jugadores. Tienes %.', v.max_jugadores, v_n;
  end if;
  if exists (select 1 from public.copa_equipos e
              where e.copa_id = v.id and e.estado <> 'rechazado' and lower(e.nombre) = lower(v_nombre)
                and e.id is distinct from v_id) then
    raise exception 'Ya hay un equipo inscrito con el nombre "%". Elige otro.', v_nombre;
  end if;

  create temp table if not exists _copa_lista (orden int, apellido text, nombre text, rut text, anio int, delegado boolean) on commit drop;
  delete from _copa_lista;
  for v_j in select * from jsonb_array_elements(v_lista) loop
    v_i := v_i + 1;
    v_ape := regexp_replace(trim(coalesce(v_j->>'apellido', '')), '\s+', ' ', 'g');
    v_nom := regexp_replace(trim(coalesce(v_j->>'nombre', '')), '\s+', ' ', 'g');
    if v_ape = '' or v_nom = '' then raise exception 'Jugador %: falta el nombre o el apellido', v_i; end if;
    if length(v_ape) > 60 or length(v_nom) > 60 then raise exception 'Jugador %: el nombre es muy largo', v_i; end if;
    begin
      v_rut := public.rut_normalizar(v_j->>'rut');
    exception when others then
      raise exception 'Jugador % (% %): el RUT no es válido. Revisa los números y el dígito verificador.', v_i, v_nom, v_ape;
    end;
    if v_rut is null then raise exception 'Jugador % (% %): falta el RUT', v_i, v_nom, v_ape; end if;
    if v_rut = any(v_ruts) then raise exception 'Jugador % (% %): ese RUT ya está en tu lista', v_i, v_nom, v_ape; end if;
    v_ruts := v_ruts || v_rut;
    v_anio := nullif(v_j->>'anio', '')::int;
    if v_anio is not null and v_anio not between 1990 and extract(year from now())::int then
      raise exception 'Jugador % (% %): el año de ingreso al Jara no calza', v_i, v_nom, v_ape;
    end if;
    if coalesce((v_j->>'delegado')::boolean, false) then v_deleg := v_deleg + 1; end if;
    insert into _copa_lista values (v_i, v_ape, v_nom, v_rut, v_anio, coalesce((v_j->>'delegado')::boolean, false));
  end loop;
  if v_deleg <> 1 then raise exception 'Marca a un solo jugador como delegado'; end if;

  select format('%s %s ya está inscrito en el equipo "%s"', l.nombre, l.apellido, e.nombre) into v_otro
    from _copa_lista l
    join public.copa_jugadores j on j.copa_id = v.id and j.activo and j.rut = l.rut
    join public.copa_equipos e on e.id = j.equipo_id
   where e.id is distinct from v_id
   limit 1;
  if v_otro is not null then raise exception '%. Un jugador puede estar en un solo equipo.', v_otro; end if;

  if v_id is null then
    insert into public.copa_equipos (copa_id, nombre, camiseta, telefono, token)
    values (v.id, v_nombre, v_camiseta, v_tel,
            replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
    returning id into v_id;
  else
    update public.copa_equipos
       set nombre = v_nombre, camiseta = v_camiseta, telefono = v_tel,
           estado = 'pendiente', editado_en = now()
     where id = v_id;
    delete from public.copa_jugadores where equipo_id = v_id;
  end if;
  insert into public.copa_jugadores (equipo_id, copa_id, orden, apellido, nombre, rut, anio_ingreso, es_delegado)
  select v_id, v.id, orden, apellido, nombre, rut, anio, delegado from _copa_lista;
  return v_id;
end;
$$;

create or replace function public.copa_equipo_json(p_id uuid, p_con_datos boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', e.id, 'nombre', e.nombre, 'camiseta', e.camiseta, 'estado', e.estado,
    'pagado', e.pagado, 'comentario', e.comentario, 'creado_en', e.creado_en, 'editado_en', e.editado_en,
    'telefono', case when p_con_datos then e.telefono end,
    'jugadores', coalesce((select jsonb_agg(jsonb_build_object(
        'apellido', j.apellido, 'nombre', j.nombre,
        'rut', case when p_con_datos then j.rut end,
        'anio', j.anio_ingreso, 'delegado', j.es_delegado) order by j.orden)
      from public.copa_jugadores j where j.equipo_id = e.id), '[]'::jsonb))
  from public.copa_equipos e where e.id = p_id;
$$;

-- ---------------------------------------------------------------------------
-- Público (sin cuenta)
-- ---------------------------------------------------------------------------
-- La copa y los equipos inscritos (solo nombre, camiseta, estado y cuántos son).
create or replace function public.copa_publica(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v public.copas := public.copa_buscar(p_slug);
begin
  return jsonb_build_object(
    'slug', v.slug, 'nombre', v.nombre, 'cierre', v.cierre, 'abierta', public.copa_abierta(v),
    'min', v.min_jugadores, 'max', v.max_jugadores,
    'equipos', coalesce((select jsonb_agg(jsonb_build_object(
        'nombre', e.nombre, 'camiseta', e.camiseta, 'estado', e.estado,
        'jugadores', (select count(*) from public.copa_jugadores j where j.equipo_id = e.id)) order by e.creado_en)
      from public.copa_equipos e where e.copa_id = v.id and e.estado <> 'rechazado'), '[]'::jsonb));
end;
$$;

-- Inscribe un equipo. Devuelve el código del link del delegado.
create or replace function public.copa_inscribir(p_slug text, p_equipo jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  v public.copas := public.copa_buscar(p_slug);
  v_id uuid;
begin
  if not public.copa_abierta(v) then raise exception 'Las inscripciones de la copa ya cerraron'; end if;
  if (select count(*) from public.copa_equipos e where e.copa_id = v.id and e.estado <> 'rechazado') >= v.max_equipos then
    raise exception 'La copa ya llegó al máximo de equipos. Habla con los organizadores.';
  end if;
  v_id := public.copa_guardar(v, null, p_equipo);
  return (select token from public.copa_equipos where id = v_id);
end;
$$;

-- Lo que ve el delegado con su link: su equipo completo y cómo pagar.
create or replace function public.copa_mi_equipo(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  e public.copa_equipos;
  v public.copas;
begin
  select * into e from public.copa_equipos where token = p_token and length(coalesce(p_token, '')) >= 32;
  if e.id is null then raise exception 'Este link no es válido. Pídeselo de nuevo a los organizadores.'; end if;
  select * into v from public.copas where id = e.copa_id;
  return jsonb_build_object(
    'copa', jsonb_build_object('slug', v.slug, 'nombre', v.nombre, 'cierre', v.cierre, 'abierta', public.copa_abierta(v),
                               'min', v.min_jugadores, 'max', v.max_jugadores, 'como_pagar', v.como_pagar),
    'equipo', public.copa_equipo_json(e.id, true),
    'puede_editar', public.copa_abierta(v) and e.estado <> 'rechazado');
end;
$$;

-- El delegado corrige su equipo (hasta el cierre). Vuelve a quedar pendiente.
create or replace function public.copa_editar(p_token text, p_equipo jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  e public.copa_equipos;
  v public.copas;
begin
  select * into e from public.copa_equipos where token = p_token and length(coalesce(p_token, '')) >= 32;
  if e.id is null then raise exception 'Este link no es válido. Pídeselo de nuevo a los organizadores.'; end if;
  select * into v from public.copas where id = e.copa_id;
  if not public.copa_abierta(v) then raise exception 'Las inscripciones ya cerraron: para cambios habla con los organizadores'; end if;
  if e.estado = 'rechazado' then raise exception 'Este equipo fue rechazado: habla con los organizadores'; end if;
  perform public.copa_guardar(v, e.id, p_equipo);
end;
$$;

-- ---------------------------------------------------------------------------
-- Organizadores (con cuenta)
-- ---------------------------------------------------------------------------
create or replace function public.copa_organizar(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v public.copas := public.copa_buscar(p_slug);
begin
  perform public.copa_exigir_organizar(v);
  return jsonb_build_object(
    'slug', v.slug, 'nombre', v.nombre, 'cierre', v.cierre, 'abierta', public.copa_abierta(v),
    'min', v.min_jugadores, 'max', v.max_jugadores, 'como_pagar', v.como_pagar,
    'equipos', coalesce((select jsonb_agg(public.copa_equipo_json(e.id, true) order by e.creado_en)
                           from public.copa_equipos e where e.copa_id = v.id), '[]'::jsonb));
end;
$$;

-- Aprobar, rechazar o volver a pendiente. Al rechazar, sus jugadores quedan
-- libres para inscribirse en otro equipo.
create or replace function public.copa_resolver(p_equipo uuid, p_estado text, p_comentario text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  e public.copa_equipos;
  v public.copas;
  v_otro text;
begin
  select * into e from public.copa_equipos where id = p_equipo;
  if e.id is null then raise exception 'Ese equipo no existe'; end if;
  select * into v from public.copas where id = e.copa_id;
  perform public.copa_exigir_organizar(v);
  if p_estado not in ('pendiente', 'aprobado', 'rechazado') then raise exception 'Estado no válido'; end if;
  if p_estado <> 'rechazado' and e.estado = 'rechazado' then
    select format('%s %s ya está en el equipo "%s"', j.nombre, j.apellido, o.nombre) into v_otro
      from public.copa_jugadores j
      join public.copa_jugadores k on k.copa_id = j.copa_id and k.rut = j.rut and k.activo and k.equipo_id <> e.id
      join public.copa_equipos o on o.id = k.equipo_id
     where j.equipo_id = e.id limit 1;
    if v_otro is not null then raise exception 'No se puede recuperar: %', v_otro; end if;
    if exists (select 1 from public.copa_equipos o where o.copa_id = e.copa_id and o.id <> e.id
                 and o.estado <> 'rechazado' and lower(o.nombre) = lower(e.nombre)) then
      raise exception 'No se puede recuperar: ya hay otro equipo con ese nombre';
    end if;
  end if;
  update public.copa_equipos
     set estado = p_estado, comentario = nullif(trim(coalesce(p_comentario, '')), '')
   where id = e.id;
  update public.copa_jugadores set activo = (p_estado <> 'rechazado') where equipo_id = e.id;
end;
$$;

create or replace function public.copa_marcar_pagado(p_equipo uuid, p_pagado boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  e public.copa_equipos;
  v public.copas;
begin
  select * into e from public.copa_equipos where id = p_equipo;
  if e.id is null then raise exception 'Ese equipo no existe'; end if;
  select * into v from public.copas where id = e.copa_id;
  perform public.copa_exigir_organizar(v);
  update public.copa_equipos set pagado = coalesce(p_pagado, false) where id = e.id;
end;
$$;

create or replace function public.copa_cambiar_cierre(p_slug text, p_cierre timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare v public.copas := public.copa_buscar(p_slug);
begin
  perform public.copa_exigir_organizar(v);
  if p_cierre is null then raise exception 'Elige la fecha de cierre'; end if;
  update public.copas set cierre = p_cierre where id = v.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
revoke execute on function public.copa_buscar(text) from public, anon, authenticated;
revoke execute on function public.copa_abierta(public.copas) from public, anon, authenticated;
revoke execute on function public.copa_exigir_organizar(public.copas) from public, anon, authenticated;
revoke execute on function public.copa_guardar(public.copas, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.copa_equipo_json(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.copa_puedo_organizar() from public, anon;
revoke execute on function public.copa_publica(text) from public;
revoke execute on function public.copa_inscribir(text, jsonb) from public;
revoke execute on function public.copa_mi_equipo(text) from public;
revoke execute on function public.copa_editar(text, jsonb) from public;
revoke execute on function public.copa_organizar(text) from public, anon;
revoke execute on function public.copa_resolver(uuid, text, text) from public, anon;
revoke execute on function public.copa_marcar_pagado(uuid, boolean) from public, anon;
revoke execute on function public.copa_cambiar_cierre(text, timestamptz) from public, anon;

grant execute on function public.copa_publica(text) to anon, authenticated;
grant execute on function public.copa_inscribir(text, jsonb) to anon, authenticated;
grant execute on function public.copa_mi_equipo(text) to anon, authenticated;
grant execute on function public.copa_editar(text, jsonb) to anon, authenticated;
grant execute on function public.copa_puedo_organizar() to authenticated;
grant execute on function public.copa_organizar(text) to authenticated;
grant execute on function public.copa_resolver(uuid, text, text) to authenticated;
grant execute on function public.copa_marcar_pagado(uuid, boolean) to authenticated;
grant execute on function public.copa_cambiar_cierre(text, timestamptz) to authenticated;
