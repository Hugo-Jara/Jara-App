-- 0067 · Quien pidió una compra ve el comprobante de su transferencia.
--
-- Hasta ahora el comprobante de transferencia (bucket privado 'comprobantes',
-- 0017) solo lo abrían Hacienda, los administradores, los tesoreros de plantel
-- y quien tiene el permiso 've_comprobantes'. Quien pidió la compra solo veía
-- "Transferencia con comprobante", sin poder abrirlo, aunque la plata era para él.
--
-- Ahora:
--   - Quien pidió la compra (pedido_items.persona_id) abre el comprobante de
--     ESA compra, y solo de esa. No ve los de otras personas.
--   - Hacienda, administradores, tesoreros y 've_comprobantes' siguen igual.
--   - Ninguna cuenta de prueba abre comprobantes (igual que en 0022).
--   - El link público sin cuenta sigue sin abrirlos.

-- ¿Puedo abrir el comprobante que está en esta ruta?
create or replace function public.puedo_abrir_comprobante(p_ruta text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.puedo_ver_comprobantes()
      or (not public.soy_cuenta_de_prueba()
          and public.mi_persona_id() is not null
          and exists (select 1
                        from public.pedido_items i
                        join public.pedidos p on p.id = i.pedido_id
                       where i.comprobante_ruta = p_ruta
                         and i.persona_id = public.mi_persona_id()
                         and p.club_id = public.mi_club_id()
                         and i.estado <> 'eliminado'));
$$;

revoke execute on function public.puedo_abrir_comprobante(text) from public, anon;
grant execute on function public.puedo_abrir_comprobante(text) to authenticated;

-- Ver: el permiso general de antes, o ser quien pidió esa compra.
drop policy if exists "ver comprobantes con permiso" on storage.objects;
create policy "ver comprobantes con permiso" on storage.objects
  for select to authenticated
  using (bucket_id = 'comprobantes' and public.puedo_abrir_comprobante(name));

-- Igual que en 0022, pero la ruta del comprobante también le llega a quien
-- pidió la compra (si no es cuenta de prueba).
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
               -- La carpeta sirve para subir archivos a la lista abierta del tópico.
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
               'referencia', i.referencia,
               'referencia_ruta', i.referencia_ruta, 'referencia_nombre', i.referencia_nombre,
               'estado', i.estado, 'comentario', i.comentario,
               'boleta_ruta', i.boleta_ruta, 'boleta_nombre', i.boleta_nombre,
               'con_comprobante', i.comprobante_ruta is not null,
               'comprobante_ruta', case when v_ve or (not v_prueba and i.persona_id = v_yo) then i.comprobante_ruta end,
               'comprobante_nombre', case when v_ve or (not v_prueba and i.persona_id = v_yo) then i.comprobante_nombre end,
               'creado_en', i.creado_en) order by i.creado_en desc)
        from public.pedido_items i join public.pedidos p on p.id = i.pedido_id
       where p.club_id = public.mi_club_id() and not p.archivado and i.estado <> 'eliminado'
         and (v_todas or i.persona_id = v_yo)), '[]'::jsonb));
end;
$$;
