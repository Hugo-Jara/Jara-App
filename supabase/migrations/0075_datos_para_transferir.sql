-- 0075 · Datos para transferir en cada compra.
--
-- Cuando Hacienda tiene que transferirle a un proveedor (o a quien pidió la
-- compra), hasta ahora le mandaban una foto con los datos de la cuenta y había
-- que copiarlos a mano. Ahora quien pide la compra escribe los datos de la
-- cuenta (titular, RUT, banco, tipo, número y correo) y Hacienda los copia con
-- un botón para crear el destinatario en el banco del club.
--
-- Vale para todos los tópicos de Compras (20 años, Fondo Las Condes, etc.),
-- con la app y con el link público sin cuenta.
--
-- Son datos sensibles:
--   - Van en una tabla aparte, cerrada: nadie la lee ni la escribe directo.
--   - Los ven solo quien pidió la compra (con su cuenta) y Hacienda o los
--     administradores. No las cuentas de prueba, ni quien solo ve todas las
--     compras (ve_compras), ni los tesoreros de plantel, ni el link público.
--   - Los cambia quien pidió la compra mientras no le hayan entregado la plata
--     (por revisar, devuelta o aprobada), o Hacienda en cualquier momento.
--     Cada cambio queda en el historial de la compra, sin los datos.
--
-- Además, un comentario breve de quien pide (hasta 200 caracteres), al final
-- del formulario, como el comentario de una transferencia. Lo ve todo el que ve
-- la compra. Se cambia al corregir una compra devuelta.

create table if not exists public.compra_cuentas (
  item_id         uuid primary key references public.pedido_items(id) on delete cascade,
  titular         text not null check (length(titular) between 2 and 100),
  rut             text not null check (rut ~ '^[0-9]{7,8}-[0-9K]$'),
  banco           text not null check (length(banco) between 2 and 60),
  tipo            text not null check (tipo in ('corriente', 'vista', 'rut', 'ahorro', 'chequera')),
  numero          text not null check (numero ~ '^[0-9]{4,20}$'),
  correo          text check (correo is null or (length(correo) <= 120 and correo ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  actualizado_por uuid references public.personas(id) on delete set null,
  actualizado_en  timestamptz not null default now()
);
alter table public.compra_cuentas enable row level security;
revoke all on public.compra_cuentas from public, anon, authenticated;

alter table public.pedido_items add column if not exists nota text check (nota is null or length(nota) <= 200);

-- El comentario de quien pide, sin espacios de más; null si viene vacío.
create or replace function public.compra_nota_limpia(p_nota text)
returns text language plpgsql immutable set search_path = public as $$
declare
  v text := nullif(btrim(regexp_replace(coalesce(p_nota, ''), '\s+', ' ', 'g')), '');
begin
  if length(v) > 200 then raise exception 'El comentario puede tener hasta 200 caracteres'; end if;
  return v;
end;
$$;

-- Revisa y ordena los datos que llegan de la app. Devuelve null si no vino
-- nada (todos los campos vacíos).
--   p: {titular, rut, banco, tipo, numero, correo}
create or replace function public.compra_cuenta_limpia(p jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  v_titular text := nullif(btrim(regexp_replace(coalesce(p->>'titular', ''), '\s+', ' ', 'g')), '');
  v_rut     text := nullif(btrim(coalesce(p->>'rut', '')), '');
  v_banco   text := nullif(btrim(regexp_replace(coalesce(p->>'banco', ''), '\s+', ' ', 'g')), '');
  v_tipo    text := nullif(btrim(coalesce(p->>'tipo', '')), '');
  v_numero  text := nullif(btrim(coalesce(p->>'numero', '')), '');
  v_correo  text := nullif(lower(btrim(coalesce(p->>'correo', ''))), '');
begin
  if p is null or jsonb_typeof(p) <> 'object' then return null; end if;
  if v_titular is null and v_rut is null and v_banco is null and v_numero is null and v_correo is null then
    return null;
  end if;
  if v_titular is null or length(v_titular) < 2 then raise exception 'Datos para transferir: falta el nombre o razón social del titular'; end if;
  if length(v_titular) > 100 then raise exception 'Datos para transferir: el nombre del titular es demasiado largo'; end if;
  if v_rut is null then raise exception 'Datos para transferir: falta el RUT del titular'; end if;
  v_rut := public.rut_normalizar(v_rut);
  if v_banco is null or length(v_banco) < 2 then raise exception 'Datos para transferir: falta el banco'; end if;
  if length(v_banco) > 60 then raise exception 'Datos para transferir: el nombre del banco es demasiado largo'; end if;
  if v_tipo is null or v_tipo not in ('corriente', 'vista', 'rut', 'ahorro', 'chequera') then
    raise exception 'Datos para transferir: elige el tipo de cuenta';
  end if;
  if v_numero is null then raise exception 'Datos para transferir: falta el número de cuenta'; end if;
  if v_numero ~ '[^0-9\s.-]' then raise exception 'Datos para transferir: el número de cuenta lleva solo números'; end if;
  v_numero := regexp_replace(v_numero, '[^0-9]', '', 'g');
  if length(v_numero) not between 4 and 20 then raise exception 'Datos para transferir: el número de cuenta no parece válido'; end if;
  if v_correo is not null and (length(v_correo) > 120 or v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'Datos para transferir: el correo no parece válido';
  end if;
  return jsonb_build_object('titular', v_titular, 'rut', v_rut, 'banco', v_banco, 'tipo', v_tipo,
                            'numero', v_numero, 'correo', v_correo);
end;
$$;

-- Guarda (o borra, con null) los datos de una compra y lo anota en su historial.
create or replace function public.compra_cuenta_poner(p_item uuid, p_cuenta jsonb, p_por text, p_persona uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v jsonb := public.compra_cuenta_limpia(p_cuenta);
  v_estado text := (select estado from public.pedido_items where id = p_item);
  v_habia boolean := exists (select 1 from public.compra_cuentas where item_id = p_item);
begin
  if v is null then
    if not v_habia then return; end if;
    delete from public.compra_cuentas where item_id = p_item;
  else
    insert into public.compra_cuentas (item_id, titular, rut, banco, tipo, numero, correo, actualizado_por, actualizado_en)
    values (p_item, v->>'titular', v->>'rut', v->>'banco', v->>'tipo', v->>'numero', v->>'correo', p_persona, now())
    on conflict (item_id) do update
       set titular = excluded.titular, rut = excluded.rut, banco = excluded.banco, tipo = excluded.tipo,
           numero = excluded.numero, correo = excluded.correo,
           actualizado_por = excluded.actualizado_por, actualizado_en = now();
  end if;
  insert into public.pedido_item_eventos (item_id, de_estado, a_estado, por, comentario, persona_id)
  values (p_item, v_estado, v_estado, p_por,
          case when v is null then 'Datos para transferir borrados'
               when v_habia then 'Datos para transferir cambiados'
               else 'Datos para transferir agregados' end,
          p_persona);
end;
$$;

-- Los datos de una compra, para quien puede verlos (o null).
create or replace function public.compra_cuenta_de(p_item uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('titular', c.titular, 'rut', c.rut, 'banco', c.banco, 'tipo', c.tipo,
                            'numero', c.numero, 'correo', c.correo, 'actualizado_en', c.actualizado_en)
    from public.compra_cuentas c where c.item_id = p_item;
$$;

-- Quien pidió la compra (mientras no le entreguen la plata) o Hacienda.
create or replace function public.compra_cuenta_guardar(p_item uuid, p_cuenta jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  c record;
  v_yo uuid := public.mi_persona_id();
  v_hacienda boolean := public.puedo_aprobar_compras();
  v_mia boolean;
begin
  select * into c from public.compra_buscar(p_item);
  v_mia := coalesce((c.i).persona_id = v_yo, false) and not public.soy_cuenta_de_prueba();
  if not (v_mia or v_hacienda) then
    raise exception 'Solo quien pidió la compra o Hacienda puede poner los datos para transferir';
  end if;
  if not v_hacienda and (c.i).estado not in ('pendiente', 'devuelto', 'aprobado') then
    raise exception 'La plata de esta compra ya se entregó: si hay que cambiar la cuenta, habla con Hacienda';
  end if;
  perform public.compra_cuenta_poner(p_item, p_cuenta, case when v_hacienda and not v_mia then 'hacienda' else 'solicitante' end, v_yo);
end;
$$;

-- Igual que en 0020, con los datos para transferir (opcionales).
drop function if exists public.compra_agregar(text, text, integer, text, text, text, text, text);
-- (y la versión del primer borrador de esta migración, por si ya se corrió)
drop function if exists public.compra_agregar(text, text, integer, text, text, text, text, text, jsonb);
create or replace function public.compra_agregar(
  p_topico text, p_que text, p_monto integer,
  p_cotizacion_ruta text, p_cotizacion_nombre text,
  p_referencia text default null, p_referencia_ruta text default null, p_referencia_nombre text default null,
  p_cuenta jsonb default null, p_nota text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v public.pedidos;
  v_yo uuid := public.mi_persona_id();
  v_id uuid;
begin
  if v_yo is null then raise exception 'Tu cuenta no está en la nómina del club'; end if;
  select p.* into v
    from public.pedidos p join public.topicos t on t.club_id = p.club_id and t.slug = p.topico
   where p.club_id = public.mi_club_id() and p.topico = p_topico and p.abierto and t.activo;
  if v.id is null then raise exception 'Ese tópico no recibe solicitudes'; end if;
  -- Se revisan antes de crear la compra, para no dejarla a medias.
  perform public.compra_cuenta_limpia(p_cuenta);
  perform public.compra_nota_limpia(p_nota);
  v_id := public.pedido_agregar(v.token_hacienda, (select nombre from public.personas where id = v_yo), p_que, p_monto,
                                p_cotizacion_ruta, p_cotizacion_nombre, p_referencia, p_referencia_ruta, p_referencia_nombre);
  update public.pedido_items set persona_id = v_yo, nota = public.compra_nota_limpia(p_nota) where id = v_id;
  perform public.compra_firmar(v_id);
  if public.compra_cuenta_limpia(p_cuenta) is not null then
    perform public.compra_cuenta_poner(v_id, p_cuenta, 'solicitante', v_yo);
  end if;
  return v_id;
end;
$$;

-- Igual que en 0020, con los datos para transferir (opcionales). Quien usa el
-- link no los vuelve a ver.
drop function if exists public.topico_enviar(text, text, text, integer, text, text, text, text, text);
drop function if exists public.topico_enviar(text, text, text, integer, text, text, text, text, text, jsonb);
create or replace function public.topico_enviar(
  p_token text, p_quien text, p_que text, p_monto integer,
  p_cotizacion_ruta text, p_cotizacion_nombre text,
  p_referencia text default null, p_referencia_ruta text default null, p_referencia_nombre text default null,
  p_cuenta jsonb default null, p_nota text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v public.pedidos := public.topico_abierto(p_token);
  v_id uuid;
begin
  perform public.compra_cuenta_limpia(p_cuenta);
  perform public.compra_nota_limpia(p_nota);
  v_id := public.pedido_agregar(v.token_hacienda, p_quien, p_que, p_monto,
                                p_cotizacion_ruta, p_cotizacion_nombre, p_referencia, p_referencia_ruta, p_referencia_nombre);
  update public.pedido_items set nota = public.compra_nota_limpia(p_nota) where id = v_id;
  if public.compra_cuenta_limpia(p_cuenta) is not null then
    perform public.compra_cuenta_poner(v_id, p_cuenta, 'solicitante', null);
  end if;
end;
$$;

-- Igual que en 0020, con el comentario: null lo deja como estaba y '' lo borra.
drop function if exists public.compra_corregir(uuid, text, integer, text, text, text, text, text);
create or replace function public.compra_corregir(
  p_item uuid, p_que text, p_monto integer,
  p_cotizacion_ruta text, p_cotizacion_nombre text,
  p_referencia text default null, p_referencia_ruta text default null, p_referencia_nombre text default null,
  p_nota text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  c record;
begin
  select * into c from public.compra_buscar(p_item);
  if not (coalesce((c.i).persona_id = public.mi_persona_id(), false) or public.puedo_aprobar_compras()) then
    raise exception 'Solo quien pidió la compra o Hacienda puede corregirla';
  end if;
  perform public.compra_nota_limpia(p_nota);
  perform public.pedido_corregir((c.v).token_hacienda, p_item, (c.i).quien, p_que, p_monto,
                                 p_cotizacion_ruta, p_cotizacion_nombre, p_referencia, p_referencia_ruta, p_referencia_nombre);
  if p_nota is not null then
    update public.pedido_items set nota = public.compra_nota_limpia(p_nota) where id = p_item;
  end if;
  perform public.compra_firmar(p_item);
end;
$$;

-- Igual que en 0067, más:
--   'con_cuenta': si la compra tiene datos para transferir (lo ven todos los que ven la compra).
--   'cuenta': los datos, solo para quien pidió la compra o Hacienda (sin cuentas de prueba).
--   'nota': el comentario de quien pidió.
create or replace function public.compras_ver()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_yo uuid := public.mi_persona_id();
  v_todas boolean := public.puedo_ver_todas_las_compras();
  v_hacienda boolean := public.puedo_aprobar_compras();
  v_mira boolean := public.puedo_mirar_hacienda();
  v_ve boolean := public.puedo_ver_comprobantes();
  v_prueba boolean := public.soy_cuenta_de_prueba();
begin
  if v_yo is null then raise exception 'Tu cuenta no está en la nómina del club'; end if;
  return jsonb_build_object(
    've_todas', v_todas, 'es_hacienda', v_mira, 'hacienda_solo_mirar', v_mira and not v_hacienda, 'puedo_ver_comprobantes', v_ve,
    'topicos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'slug', t.slug, 'nombre', t.nombre, 'activo', t.activo,
               'carpeta', case when t.activo then (select p.carpeta from public.pedidos p
                                                    where p.club_id = t.club_id and p.topico = t.slug and p.abierto) end,
               'token_envio', case when v_hacienda then t.token_envio end)
             order by t.activo desc, t.nombre)
        from public.topicos t
       where t.club_id = public.mi_club_id() and (t.activo or v_mira)), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', i.id, 'pedido_id', i.pedido_id, 'topico', p.topico, 'carpeta', p.carpeta,
               'quien', i.quien, 'que', i.que, 'monto', i.monto,
               'es_mia', coalesce(i.persona_id = v_yo, false),
               'cotizacion_ruta', i.cotizacion_ruta, 'cotizacion_nombre', i.cotizacion_nombre,
               'referencia', i.referencia, 'nota', i.nota,
               'referencia_ruta', i.referencia_ruta, 'referencia_nombre', i.referencia_nombre,
               'estado', i.estado, 'comentario', i.comentario,
               'boleta_ruta', i.boleta_ruta, 'boleta_nombre', i.boleta_nombre,
               'con_comprobante', i.comprobante_ruta is not null,
               'comprobante_ruta', case when v_ve or (not v_prueba and i.persona_id = v_yo) then i.comprobante_ruta end,
               'comprobante_nombre', case when v_ve or (not v_prueba and i.persona_id = v_yo) then i.comprobante_nombre end,
               'con_cuenta', exists (select 1 from public.compra_cuentas cc where cc.item_id = i.id),
               'cuenta', case when v_hacienda or (not v_prueba and i.persona_id = v_yo) then public.compra_cuenta_de(i.id) end,
               'creado_en', i.creado_en) order by i.creado_en desc)
        from public.pedido_items i join public.pedidos p on p.id = i.pedido_id
       where p.club_id = public.mi_club_id() and not p.archivado and i.estado <> 'eliminado'
         and (v_todas or i.persona_id = v_yo)), '[]'::jsonb));
end;
$$;

revoke execute on function public.compra_cuenta_limpia(jsonb) from public, anon, authenticated;
revoke execute on function public.compra_nota_limpia(text) from public, anon, authenticated;
revoke execute on function public.compra_cuenta_poner(uuid, jsonb, text, uuid) from public, anon, authenticated;
revoke execute on function public.compra_cuenta_de(uuid) from public, anon, authenticated;
revoke execute on function public.compra_cuenta_guardar(uuid, jsonb) from public, anon;
grant execute on function public.compra_cuenta_guardar(uuid, jsonb) to authenticated;
revoke execute on function public.compra_agregar(text, text, integer, text, text, text, text, text, jsonb, text) from public, anon;
grant execute on function public.compra_agregar(text, text, integer, text, text, text, text, text, jsonb, text) to authenticated;
revoke execute on function public.compra_corregir(uuid, text, integer, text, text, text, text, text, text) from public, anon;
grant execute on function public.compra_corregir(uuid, text, integer, text, text, text, text, text, text) to authenticated;
revoke execute on function public.topico_enviar(text, text, text, integer, text, text, text, text, text, jsonb, text) from public;
grant execute on function public.topico_enviar(text, text, text, integer, text, text, text, text, text, jsonb, text) to anon, authenticated;
