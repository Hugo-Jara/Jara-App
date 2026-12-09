-- Jara App · 0072 · Arreglo: inscribir equipo en la Copa Jarita
--
-- Problema: al apretar "Inscribir equipo" salía "DELETE requires a WHERE
-- clause" y no se podía inscribir ni corregir un equipo.
--
-- Causa: copa_guardar (0069) vacía una tabla temporal con "delete from
-- _copa_lista;". Supabase tiene activo pg_safeupdate en las llamadas que
-- llegan desde la app, y esa extensión rechaza todo DELETE sin WHERE. Las
-- pruebas locales no la tienen, por eso no se vio antes.
--
-- Arreglo: la misma función, idéntica, con "where true" en ese DELETE.
-- No cambia datos ni permisos (create or replace conserva los grants).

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
  delete from _copa_lista where true;  -- Supabase bloquea DELETE sin WHERE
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

revoke execute on function public.copa_guardar(public.copas, uuid, jsonb) from public, anon, authenticated;
