-- Jara App · 0073 · El cuerpo técnico y el capitán suman y sacan jugadores
--
-- Pedido del club: los planteles dependían de que el tesorero actualizara la
-- planilla común e importara. Ahora quien arma el equipo lo hace desde la app,
-- en Planteles > "Sumar o sacar jugadores":
--
--   - Pueden: el capitán del plantel (rol encargado), el cuerpo técnico que
--     está en ese plantel (personas.cuerpo_tecnico), el tesorero del plantel
--     y los administradores. Las cuentas de prueba no.
--   - Sumar pide Nombre, Apellido paterno, Apellido materno y RUT (el RUT es
--     la llave, igual que en la planilla). Correo y celular son opcionales;
--     con el correo la persona entra directo a la app.
--       * Si el RUT ya es de alguien del club, se suma esa persona (no se
--         duplica ni se le cambia el nombre). Si estaba inactiva, vuelve.
--       * Si no hay RUT pero hay UNA persona con el mismo nombre y apellido
--         sin RUT, se usa esa y se le guarda el RUT.
--       * Si no, se crea la persona.
--   - Sacar quita el rol de jugador en ese plantel. No se puede sacar a uno
--     mismo, ni al capitán o al cuerpo técnico (eso lo cambia un administrador).
--
-- La plata la siguen llevando los tesoreros en la planilla: esto NO toca la
-- tesorería (ni cobros, ni pagos, ni tes_jugadores). Cada cambio queda anotado
-- en plantel_cambios y se muestra al tesorero como "Falta en la planilla"
-- hasta que la planilla calce:
--   - una alta queda pendiente mientras la persona no esté activa en la
--     tesorería de la temporada actual del plantel;
--   - una baja queda pendiente mientras siga activa ahí.
-- Al importar la planilla corregida (y dar de baja a quien "ya no está") el
-- aviso se va solo. Ojo: si el tesorero importa sin sacar a alguien de la
-- planilla, la importación lo vuelve a poner en el plantel (como siempre).
--
-- Revisión: permisos y datos personales de la nómina. No mueve plata.

create table public.plantel_cambios (
  id          bigint generated always as identity primary key,
  equipo_id   uuid not null references public.equipos(id) on delete cascade,
  persona_id  uuid not null references public.personas(id) on delete cascade,
  accion      text not null check (accion in ('alta', 'baja')),
  hecho_por   uuid references public.personas(id) on delete set null,
  hecho_en    timestamptz not null default now()
);
create index plantel_cambios_idx on public.plantel_cambios (equipo_id, hecho_en desc);
alter table public.plantel_cambios enable row level security;
revoke all on public.plantel_cambios from anon, authenticated;

-- ¿Puedo sumar y sacar jugadores de este plantel?
create or replace function public.plantel_puedo_gestionar(p_equipo uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.equipos e where e.id = p_equipo and e.club_id = public.mi_club_id())
     and not public.soy_cuenta_de_prueba()
     and (public.soy_encargado(p_equipo)
          or public.tes_soy_tesorero_de(p_equipo)
          or exists (select 1 from public.personas p
                      join public.persona_equipos pe on pe.persona_id = p.id and pe.equipo_id = p_equipo
                     where p.id = public.mi_persona_id() and p.cuerpo_tecnico));
$$;

-- Los planteles que puedo gestionar (para mostrar el botón en Planteles).
create or replace function public.plantel_gestionables()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(e.id order by e.orden, e.nombre), '[]'::jsonb)
    from public.equipos e
   where e.club_id = public.mi_club_id() and public.plantel_puedo_gestionar(e.id);
$$;

-- Temporada actual de la tesorería del plantel (la última con jugadores).
create or replace function public.plantel_temporada(p_equipo uuid)
returns int language sql stable security definer set search_path = public as $$
  select max(t.temporada) from public.tes_jugadores t where t.equipo_id = p_equipo;
$$;

-- Cambios del plantel que todavía no calzan con la tesorería (planilla).
create or replace function public.plantel_pendientes_json(p_equipo uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with temporada as (select public.plantel_temporada(p_equipo) as t),
  ultimo as (
    select distinct on (c.persona_id) c.*
      from public.plantel_cambios c
     where c.equipo_id = p_equipo
     order by c.persona_id, c.hecho_en desc, c.id desc)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id, 'accion', u.accion, 'persona_id', p.id, 'nombre', p.nombre,
           'nombres', p.nombres, 'apellido_paterno', p.apellido_paterno, 'apellido_materno', p.apellido_materno,
           'rut', pc.rut, 'correo', pc.email, 'telefono', pc.telefono,
           'hecho_por', q.nombre, 'hecho_en', u.hecho_en) order by u.hecho_en desc), '[]'::jsonb)
    from ultimo u
    cross join temporada
    join public.personas p on p.id = u.persona_id
    left join public.persona_contactos pc on pc.persona_id = p.id
    left join public.personas q on q.id = u.hecho_por
   where case u.accion
           when 'alta' then exists (select 1 from public.persona_equipos pe
                                     where pe.persona_id = u.persona_id and pe.equipo_id = p_equipo and pe.rol = 'jugador')
                        and not exists (select 1 from public.tes_jugadores t
                                         where t.equipo_id = p_equipo and t.temporada = temporada.t
                                           and t.persona_id = u.persona_id and t.activo)
           else not exists (select 1 from public.persona_equipos pe
                             where pe.persona_id = u.persona_id and pe.equipo_id = p_equipo and pe.rol = 'jugador')
                and exists (select 1 from public.tes_jugadores t
                             where t.equipo_id = p_equipo and t.temporada = temporada.t
                               and t.persona_id = u.persona_id and t.activo)
         end;
$$;

-- La pantalla "Sumar o sacar jugadores": el plantel y lo que falta en la planilla.
create or replace function public.plantel_gestion(p_equipo uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_puedo boolean := public.plantel_puedo_gestionar(p_equipo);
begin
  if not v_puedo and not public.tes_puedo_ver(p_equipo) then
    raise exception 'Solo el capitán, el cuerpo técnico, el tesorero del plantel o un administrador pueden hacer esto';
  end if;
  return jsonb_build_object(
    'id', p_equipo,
    'nombre', (select e.nombre from public.equipos e where e.id = p_equipo),
    'puedo', v_puedo,
    'temporada', public.plantel_temporada(p_equipo),
    'jugadores', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'nombre', p.nombre, 'apodo', p.apodo,
               'cuerpo_tecnico', p.cuerpo_tecnico,
               'capitan', exists (select 1 from public.persona_equipos x
                                   where x.persona_id = p.id and x.equipo_id = p_equipo and x.rol = 'encargado'),
               'soy_yo', p.id = public.mi_persona_id())
             order by p.cuerpo_tecnico, p.nombre)
        from public.persona_equipos pe
        join public.personas p on p.id = pe.persona_id and p.estado = 'activo'
       where pe.equipo_id = p_equipo and pe.rol = 'jugador'), '[]'::jsonb),
    'pendientes', public.plantel_pendientes_json(p_equipo));
end;
$$;

-- Suma un jugador al plantel.
-- p: {nombres, apellido_paterno, apellido_materno, rut, correo, telefono}
create or replace function public.plantel_sumar_jugador(p_equipo uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_club    uuid := public.mi_club_id();
  v_nom     text := nullif(regexp_replace(trim(coalesce(p->>'nombres', '')), '\s+', ' ', 'g'), '');
  v_pat     text := nullif(regexp_replace(trim(coalesce(p->>'apellido_paterno', '')), '\s+', ' ', 'g'), '');
  v_mat     text := nullif(regexp_replace(trim(coalesce(p->>'apellido_materno', '')), '\s+', ' ', 'g'), '');
  v_correo  text := nullif(lower(trim(coalesce(p->>'correo', ''))), '');
  v_tel     text := nullif(regexp_replace(coalesce(p->>'telefono', ''), '[^0-9+]', '', 'g'), '');
  v_rut     text;
  v_id      uuid;
  v_n       int;
  v_como    text;
  v_estado  text;
  v_otro    text;
begin
  if not public.plantel_puedo_gestionar(p_equipo) then
    raise exception 'Solo el capitán, el cuerpo técnico, el tesorero del plantel o un administrador pueden sumar jugadores';
  end if;
  if v_nom is null then raise exception 'Escribe el nombre'; end if;
  if v_pat is null then raise exception 'Escribe el apellido paterno'; end if;
  if v_mat is null then raise exception 'Escribe el apellido materno'; end if;
  if length(v_nom) > 60 or length(v_pat) > 60 or length(v_mat) > 60 then raise exception 'El nombre es muy largo'; end if;
  begin
    v_rut := public.rut_normalizar(p->>'rut');
  exception when others then
    raise exception 'El RUT no es válido. Revisa los números y el dígito verificador.';
  end;
  if v_rut is null then raise exception 'Escribe el RUT (evita que la persona quede repetida)'; end if;
  if v_correo is not null and v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'El correo no parece válido'; end if;
  if v_correo is not null and length(v_correo) > 120 then raise exception 'El correo es muy largo'; end if;
  if v_tel is not null and length(regexp_replace(v_tel, '[^0-9]', '', 'g')) not between 8 and 12 then
    raise exception 'El celular no parece válido (por ejemplo +56 9 1234 5678)';
  end if;

  -- 1. ¿El RUT ya es de alguien del club?
  select p2.id, p2.estado into v_id, v_estado
    from public.persona_contactos pc join public.personas p2 on p2.id = pc.persona_id
   where pc.rut = v_rut and p2.club_id = v_club;
  if v_id is not null then
    v_como := 'rut';
  elsif exists (select 1 from public.persona_contactos pc where pc.rut = v_rut) then
    raise exception 'Ese RUT ya está registrado. Habla con un administrador.';
  else
    -- 2. ¿Una sola persona con el mismo nombre y apellido, sin RUT?
    select count(*), min(p2.id::text)::uuid into v_n, v_id
      from public.personas p2
      left join public.persona_contactos pc on pc.persona_id = p2.id
     where p2.club_id = v_club and pc.rut is null
       and public.tes_palabras(coalesce(p2.nombres || ' ' || p2.apellido_paterno, p2.nombre))
           = public.tes_palabras(v_nom || ' ' || v_pat);
    if v_n = 1 then
      v_como := 'nombre';
      select estado into v_estado from public.personas where id = v_id;
    else
      v_id := null;
    end if;
  end if;

  if v_correo is not null then
    select p2.nombre into v_otro from public.persona_contactos pc join public.personas p2 on p2.id = pc.persona_id
     where pc.email = v_correo and pc.persona_id is distinct from v_id;
    if v_otro is not null then raise exception 'Ese correo ya lo usa otra persona del club (%)', v_otro; end if;
  end if;

  if v_id is null then
    insert into public.personas (club_id, nombre, nombres, apellido_paterno, apellido_materno)
    values (v_club, v_nom || ' ' || v_pat, v_nom, v_pat, v_mat)
    returning id into v_id;
    v_como := 'nueva';
  else
    if exists (select 1 from public.persona_equipos pe
                where pe.persona_id = v_id and pe.equipo_id = p_equipo and pe.rol = 'jugador')
       and v_estado = 'activo' then
      raise exception '% ya está en este plantel', (select nombre from public.personas where id = v_id);
    end if;
    if v_estado <> 'activo' then
      update public.personas set estado = 'activo' where id = v_id;
    end if;
    -- Apellido materno: solo si faltaba.
    update public.personas set apellido_materno = v_mat
     where id = v_id and apellido_materno is null and nombres is not null and apellido_paterno is not null;
  end if;

  -- RUT y celular: solo si estaban vacíos.
  insert into public.persona_contactos (persona_id, rut, telefono) values (v_id, v_rut, v_tel)
  on conflict (persona_id) do update
     set rut = coalesce(public.persona_contactos.rut, excluded.rut),
         telefono = coalesce(public.persona_contactos.telefono, excluded.telefono);
  -- Correo para entrar: solo si no tenía.
  if v_correo is not null then
    perform set_config('jara.enlazando_ingreso', '1', true);
    update public.persona_contactos set email = v_correo where persona_id = v_id and email is null;
    perform set_config('jara.enlazando_ingreso', '', true);
  end if;

  insert into public.persona_equipos (persona_id, equipo_id, rol)
  values (v_id, p_equipo, 'jugador') on conflict do nothing;
  insert into public.plantel_cambios (equipo_id, persona_id, accion, hecho_por)
  values (p_equipo, v_id, 'alta', public.mi_persona_id());

  return jsonb_build_object('id', v_id, 'nombre', (select nombre from public.personas where id = v_id), 'como', v_como,
                            'con_correo', exists (select 1 from public.persona_contactos pc
                                                   where pc.persona_id = v_id and pc.email is not null),
                            'con_cuenta', exists (select 1 from public.personas p2 where p2.id = v_id and p2.user_id is not null));
end;
$$;

-- Saca a un jugador del plantel (solo el rol de jugador en ese plantel).
create or replace function public.plantel_sacar_jugador(p_equipo uuid, p_persona uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.personas;
begin
  if not public.plantel_puedo_gestionar(p_equipo) then
    raise exception 'Solo el capitán, el cuerpo técnico, el tesorero del plantel o un administrador pueden sacar jugadores';
  end if;
  select * into r from public.personas where id = p_persona and club_id = public.mi_club_id();
  if r.id is null or not exists (select 1 from public.persona_equipos pe
                                  where pe.persona_id = p_persona and pe.equipo_id = p_equipo and pe.rol = 'jugador') then
    raise exception 'Esa persona no está en este plantel';
  end if;
  if p_persona = public.mi_persona_id() then raise exception 'No puedes sacarte a ti mismo del plantel'; end if;
  if not public.soy_admin() and (r.cuerpo_tecnico or exists (
       select 1 from public.persona_equipos pe where pe.persona_id = p_persona and pe.equipo_id = p_equipo and pe.rol = 'encargado')) then
    raise exception '% es del cuerpo técnico o capitán: eso lo cambia un administrador', r.nombre;
  end if;
  delete from public.persona_equipos where persona_id = p_persona and equipo_id = p_equipo and rol = 'jugador';
  insert into public.plantel_cambios (equipo_id, persona_id, accion, hecho_por)
  values (p_equipo, p_persona, 'baja', public.mi_persona_id());
end;
$$;

revoke execute on function public.plantel_puedo_gestionar(uuid) from public, anon, authenticated;
revoke execute on function public.plantel_temporada(uuid) from public, anon, authenticated;
revoke execute on function public.plantel_pendientes_json(uuid) from public, anon, authenticated;
revoke execute on function public.plantel_gestionables() from public, anon;
revoke execute on function public.plantel_gestion(uuid) from public, anon;
revoke execute on function public.plantel_sumar_jugador(uuid, jsonb) from public, anon;
revoke execute on function public.plantel_sacar_jugador(uuid, uuid) from public, anon;
grant execute on function public.plantel_gestionables() to authenticated;
grant execute on function public.plantel_gestion(uuid) to authenticated;
grant execute on function public.plantel_sumar_jugador(uuid, jsonb) to authenticated;
grant execute on function public.plantel_sacar_jugador(uuid, uuid) to authenticated;
