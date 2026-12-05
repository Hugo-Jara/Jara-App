-- Jara App · 0071 · Fotos del plantel en cada partido
--
-- Pedido del club: en cada partido, además de las fotos del fotógrafo de la
-- liga, los jugadores y el cuerpo técnico suben sus propias fotos.
--
-- Las fotos NO van a Supabase (el plan gratis se pasó de descarga en
-- noviembre): van al Drive del club, unidad compartida "Fotos y Videos",
-- carpeta "Fotos del plantel/<día> <plantel> vs <rival>". Las guarda un mini
-- programa de Apps Script publicado con la cuenta del club. La base solo
-- anota qué foto es de qué partido y quién la subió (unos pocos bytes).
--
-- Cómo se confía en el mini programa (sin llaves en el navegador):
--   1. La app pide permiso con fotos_plantel_permiso(partido). Si la persona
--      puede subir, la base le da un "ticket" firmado (HMAC-SHA256 con un
--      secreto que comparten la base y el mini programa) que vale 2 horas,
--      y la dirección del mini programa.
--   2. La app achica la foto en el teléfono y la manda al mini programa con
--      el ticket. Él revisa la firma, guarda la foto y devuelve el id del
--      archivo con otra firma.
--   3. La app anota la foto con fotos_plantel_guardar(...): la base revisa
--      esa firma, así nadie anota archivos que no subió el mini programa.
--   4. Para borrar, fotos_plantel_borrar(id) saca la foto de la app y
--      devuelve una firma para que el mini programa la mande a la papelera.
--   El secreto y la dirección se guardan con un SQL aparte
--   (fotos_plantel_config), nunca en GitHub.
--
-- Quién sube: los del plantel del partido (jugadores, capitanes, cuerpo
-- técnico), los refuerzos de ese partido y los administradores. Desde el día
-- del partido. Las cuentas de prueba no suben. Tope: 60 fotos por persona por
-- partido. Quién ve: todo el club con sesión.
-- Quién borra: quien la subió, el capitán del plantel y los administradores.
--
-- Aviso al teléfono: tipo 'fotos' (apagado por defecto, cada uno lo prende
-- en Ajustes), como mucho uno por partido cada 6 horas.
--
-- Revisión: no toca plata ni permisos de otras cosas. Necesita pgcrypto
-- (viene prendido en Supabase, esquema extensions). La revisa el
-- administrador de la app antes de correrla.

create table public.fotos_plantel_config (
  id      int primary key default 1 check (id = 1),
  url     text,
  secreto text
);
alter table public.fotos_plantel_config enable row level security;
-- Sin políticas ni grants: solo la leen las funciones de abajo.

create table public.fotos_plantel (
  id         uuid primary key default gen_random_uuid(),
  club_id    uuid not null references public.clubes(id) on delete cascade,
  partido_id uuid not null references public.partidos(id) on delete cascade,
  persona_id uuid not null references public.personas(id) on delete cascade,
  archivo_id text not null unique check (archivo_id ~ '^[A-Za-z0-9_-]{10,100}$'),
  ancho      int,
  alto       int,
  creado_en  timestamptz not null default now()
);
create index fotos_plantel_partido_idx on public.fotos_plantel (partido_id, creado_en);
alter table public.fotos_plantel enable row level security;
-- Sin políticas ni grants: solo se lee y escribe por las funciones de abajo.

create function public.fotos_plantel_tope()
returns int language sql immutable as $$ select 60 $$;

-- Firma HMAC-SHA256 en hexadecimal (la misma que calcula el mini programa).
create function public.fotos_plantel_firma(p_texto text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_secreto text;
begin
  select secreto into v_secreto from public.fotos_plantel_config where id = 1;
  if v_secreto is null or length(v_secreto) < 20 then return null; end if;
  return encode(extensions.hmac(p_texto, v_secreto, 'sha256'), 'hex');
end;
$$;

-- ¿Puedo subir fotos a este partido?
create function public.fotos_plantel_puedo_subir(p_partido uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.partidos p
     where p.id = p_partido and p.club_id = public.mi_club_id()
       and p.fecha <= public.hoy()
       and public.mi_persona_id() is not null
       and not public.soy_cuenta_de_prueba()
       and (public.soy_admin()
            or exists (select 1 from public.persona_equipos pe
                        where pe.persona_id = public.mi_persona_id() and pe.equipo_id = p.equipo_id)
            or exists (select 1 from public.partido_refuerzos r
                        where r.partido_id = p.id and r.persona_id = public.mi_persona_id())));
$$;

-- El ticket para subir: dirección del mini programa + permiso firmado.
create function public.fotos_plantel_permiso(p_partido uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p record;
  c public.fotos_plantel_config;
  v_yo uuid := public.mi_persona_id();
  v_ya int;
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
    raise exception 'Solo suben fotos los del plantel, sus refuerzos y el cuerpo técnico';
  end if;
  select * into c from public.fotos_plantel_config where id = 1;
  if c.url is null or c.secreto is null then
    raise exception 'Todavía no está conectado el Drive de fotos. Avísale a un administrador.';
  end if;
  select count(*) into v_ya from public.fotos_plantel where partido_id = p_partido and persona_id = v_yo;
  if v_ya >= public.fotos_plantel_tope() then
    raise exception 'Ya subiste % fotos de este partido, que es el máximo', public.fotos_plantel_tope();
  end if;
  v_carpeta := to_char(p.fecha, 'YYYY-MM-DD') || ' ' || p.equipo || ' vs ' || p.rival;
  v_datos := translate(encode(convert_to(jsonb_build_object(
               'p', p_partido, 'q', v_yo, 'c', left(v_carpeta, 90),
               'v', extract(epoch from now() + interval '2 hours')::bigint)::text, 'UTF8'), 'base64'),
             E'\n\r', '');
  v_firma := public.fotos_plantel_firma(v_datos);
  return jsonb_build_object('url', c.url, 'ticket', v_datos || '.' || v_firma,
                            'quedan', public.fotos_plantel_tope() - v_ya);
end;
$$;

-- Anota una foto que el mini programa acaba de guardar. p_firma es la que
-- devolvió el mini programa: 'subida:<archivo>:<partido>:<persona>'.
create function public.fotos_plantel_guardar(p_partido uuid, p_archivo text, p_firma text,
                                             p_ancho int default null, p_alto int default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_yo uuid := public.mi_persona_id();
  v_esperada text;
  v_id uuid;
begin
  if v_yo is null then raise exception 'Tu cuenta no está en la nómina del club'; end if;
  if not public.fotos_plantel_puedo_subir(p_partido) then
    raise exception 'Solo suben fotos los del plantel, sus refuerzos y el cuerpo técnico';
  end if;
  if p_archivo is null or p_archivo !~ '^[A-Za-z0-9_-]{10,100}$' then raise exception 'Foto no válida'; end if;
  v_esperada := public.fotos_plantel_firma('subida:' || p_archivo || ':' || p_partido || ':' || v_yo);
  if v_esperada is null or p_firma is distinct from v_esperada then
    raise exception 'Esa foto no la guardó el Drive del club';
  end if;
  -- Candado por persona y partido para que el tope no se pase con dos subidas a la vez.
  perform pg_advisory_xact_lock(hashtext('fotos-plantel-' || p_partido || v_yo));
  if (select count(*) from public.fotos_plantel where partido_id = p_partido and persona_id = v_yo)
     >= public.fotos_plantel_tope() then
    raise exception 'Ya subiste % fotos de este partido, que es el máximo', public.fotos_plantel_tope();
  end if;
  insert into public.fotos_plantel (club_id, partido_id, persona_id, archivo_id, ancho, alto)
  values (public.mi_club_id(), p_partido, v_yo, p_archivo,
          case when p_ancho between 1 and 20000 then p_ancho end,
          case when p_alto between 1 and 20000 then p_alto end)
  on conflict (archivo_id) do nothing
  returning id into v_id;
  return v_id;
end;
$$;

-- Las fotos del plantel de un partido (las más antiguas primero) y si puedo subir.
create function public.fotos_plantel_de_partido(p_partido uuid)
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
               'id', f.id, 'archivo_id', f.archivo_id, 'ancho', f.ancho, 'alto', f.alto,
               'creado_en', f.creado_en, 'persona_id', f.persona_id, 'nombre', pr.nombre,
               'puedo_borrar', f.persona_id = public.mi_persona_id() or public.soy_admin()
                               or public.soy_encargado(v_equipo))
             order by f.creado_en, f.id)
        from public.fotos_plantel f
        join public.personas pr on pr.id = f.persona_id
       where f.partido_id = p_partido), '[]'::jsonb));
end;
$$;

-- Saca una foto de la app. Devuelve lo que el mini programa necesita para
-- mandarla a la papelera del Drive (o null si no está conectado).
create function public.fotos_plantel_borrar(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  f public.fotos_plantel;
  v_equipo uuid;
  v_url text;
  v_firma text;
begin
  if public.mi_persona_id() is null then raise exception 'Tu cuenta no está en la nómina del club'; end if;
  select * into f from public.fotos_plantel where id = p_id and club_id = public.mi_club_id();
  if not found then return null; end if;
  select equipo_id into v_equipo from public.partidos where id = f.partido_id;
  if f.persona_id <> public.mi_persona_id() and not public.soy_admin() and not public.soy_encargado(v_equipo) then
    raise exception 'Solo puedes borrar las fotos que subiste tú';
  end if;
  if public.soy_cuenta_de_prueba() and f.persona_id <> public.mi_persona_id() then
    raise exception 'Las cuentas de prueba no borran fotos de otros';
  end if;
  delete from public.fotos_plantel where id = p_id;
  select url into v_url from public.fotos_plantel_config where id = 1;
  v_firma := public.fotos_plantel_firma('borrar:' || f.archivo_id);
  if v_url is null or v_firma is null then return null; end if;
  return jsonb_build_object('url', v_url, 'archivo', f.archivo_id, 'firma', v_firma);
end;
$$;

-- Aviso al teléfono (tipo 'fotos'): como mucho uno por partido cada 6 horas.
create function public.push_fotos_plantel()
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
      'Fotos nuevas del plantel vs ' || p.rival,
      coalesce(v_nombre, 'Alguien del plantel') || ' subió fotos del partido.',
      '/partidos/' || p.id, 'fotos-plantel-' || p.id);
  end if;
  return null;
exception when others then
  return null; -- un aviso que falla nunca impide guardar la foto
end;
$$;
create trigger push_fotos_plantel after insert on public.fotos_plantel
  for each row execute function public.push_fotos_plantel();

revoke all on function public.fotos_plantel_tope(), public.fotos_plantel_firma(text),
  public.fotos_plantel_puedo_subir(uuid), public.push_fotos_plantel() from public, anon, authenticated;
revoke all on function public.fotos_plantel_permiso(uuid), public.fotos_plantel_guardar(uuid, text, text, int, int),
  public.fotos_plantel_de_partido(uuid), public.fotos_plantel_borrar(uuid) from public, anon;
grant execute on function public.fotos_plantel_permiso(uuid), public.fotos_plantel_guardar(uuid, text, text, int, int),
  public.fotos_plantel_de_partido(uuid), public.fotos_plantel_borrar(uuid) to authenticated;
