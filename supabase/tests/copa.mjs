// Prueba la inscripción de equipos a la Copa Jarita (0069) en un Postgres en
// memoria (PGlite), con todas las migraciones en orden.
//   npm run test:copa (también corre con npm run test:db)
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const mig = (f) => readFileSync(join(here, '..', 'migrations', f), 'utf8');
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok   ', name); }
  else { fail++; console.log('  FALLA', name, extra); }
};

await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant usage on schema auth, public to anon, authenticated;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  grant usage on schema storage to anon, authenticated;
  grant select, insert on storage.objects to anon, authenticated;
`);
// La extensión http de Supabase, de mentira: responde según la dirección
// (tabla extensions.paginas) y anota cada pedido.
await db.exec(`
  create schema extensions;
  create table extensions.paginas (patron text, status int, content text);
  create table extensions.pedidas (uri text);
  create type extensions.http_response as (status int, content_type varchar, content varchar);
  create function extensions.http_set_curlopt(curlopt varchar, value varchar) returns boolean language sql as $$ select true $$;
  create function extensions.urlencode(s varchar) returns varchar language sql as $$ select s $$;
  create function extensions.http_get(uri varchar) returns extensions.http_response language plpgsql as $$
  declare r extensions.http_response;
  begin
    insert into extensions.pedidas values (uri);
    select status, 'text/html', content into r from extensions.paginas where uri like patron limit 1;
    if r.status is null then r.status := 404; end if;
    return r;
  end $$;
`);
const CLUB = '10000000-0000-0000-0000-000000000001';
const migs = readdirSync(join(here, '..', 'migrations')).filter((f) => f.endsWith('.sql')).sort();
for (const f of migs) {
  await db.exec(mig(f));
  if (f.startsWith('0001_')) await db.exec(`insert into clubes (id, nombre, slug) values ('${CLUB}', 'Hugo Jara', 'hugo-jara')`);
}
console.log(`Migraciones 0001 a ${migs.at(-1).slice(0, 4)}, aplicadas en orden`);

const U = { jugador: '00000000-0000-0000-0000-0000000000c1', organiza: '00000000-0000-0000-0000-0000000000c2',
            admin: '00000000-0000-0000-0000-0000000000c3', prueba: '00000000-0000-0000-0000-0000000000c4' };
const PER = { jugador: '20000000-0000-0000-0000-0000000000c1', organiza: '20000000-0000-0000-0000-0000000000c2',
              admin: '20000000-0000-0000-0000-0000000000c3', prueba: '20000000-0000-0000-0000-0000000000c4' };
await db.exec(`
  insert into auth.users (id, email) values ${Object.entries(U).map(([k, id]) => `('${id}', '${k}@correo.cl')`).join(', ')};
  insert into personas (id, club_id, nombre, user_id, es_admin, estado) values
    ('${PER.jugador}', '${CLUB}', 'Jugador Inventado', '${U.jugador}', false, 'activo'),
    ('${PER.organiza}', '${CLUB}', 'Organiza Inventado', '${U.organiza}', false, 'activo'),
    ('${PER.admin}', '${CLUB}', 'Admin Inventado', '${U.admin}', true, 'activo'),
    ('${PER.prueba}', '${CLUB}', 'Prueba Inventada', '${U.prueba}', false, 'activo');
  update personas set organiza_copa = true where id in ('${PER.organiza}', '${PER.prueba}');
  update personas set prueba_roles = array['socio']::text[] where id = '${PER.prueba}';
`);

async function como(quien, sql, params = []) {
  await db.exec('set role authenticated');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`,
                 [U[quien], JSON.stringify({ email: `${quien}@correo.cl` })]);
  try { const r = await db.query(sql, params); return { rows: r.rows, error: null }; }
  catch (e) { return { rows: [], error: e.message }; }
  finally { await db.exec('reset role'); }
}
async function anon(sql, params = []) {
  await db.exec('set role anon');
  try { const r = await db.query(sql, params); return { rows: r.rows, error: null }; }
  catch (e) { return { rows: [], error: e.message }; }
  finally { await db.exec('reset role'); }
}

// RUT inventado con su dígito verificador correcto.
function rut(n) {
  let s = 0, m = 2;
  for (const d of String(n).split('').reverse()) { s += Number(d) * m; m = m === 7 ? 2 : m + 1; }
  const r = 11 - (s % 11);
  return `${n}-${r === 11 ? '0' : r === 10 ? 'K' : r}`;
}
const jugadores = (base, n) => Array.from({ length: n }, (_, i) => ({
  apellido: `Apellido${i + 1}`, nombre: `Nombre${i + 1}`, rut: rut(base + i), anio: i % 2 ? null : 2015, delegado: i === 0 }));
const equipo = (nombre, base, n = 6) => ({ nombre, camiseta: 'Azul', telefono: '+56 9 1111 2222', jugadores: jugadores(base, n) });
const inscribir = (e) => anon(`select copa_inscribir('jarita-2026', $1::jsonb) as t`, [JSON.stringify(e)]);
const publica = async () => (await anon(`select copa_publica('jarita-2026') as r`)).rows[0]?.r;

console.log('\nLa copa');
let p = await publica();
ok('Existe la Copa Jarita 2026, de 5 a 10 jugadores', p && /Jarita 2026/.test(p.nombre) && p.min === 5 && p.max === 10, JSON.stringify(p));
ok('Cierra el viernes 12 de diciembre a medianoche', new Date(p.cierre).toISOString() === '2026-12-13T03:00:00.000Z', p.cierre);
// La prueba no depende de la fecha real: la copa se deja abierta y más abajo se cierra.
await db.exec(`update copas set cierre = now() + interval '30 days' where slug = 'jarita-2026'`);
let r = await anon(`select count(*) from copa_equipos`);
ok('Sin cuenta no se leen las tablas', !!r.error);

console.log('\nInscribir (sin cuenta)');
r = await inscribir(equipo('Los Inventados', 11111111));
ok('Un delegado inscribe su equipo y recibe su link', !r.error && r.rows[0].t.length >= 32, r.error);
const token = r.rows[0]?.t;
r = await inscribir(equipo('Solito', 12000000, 1));
ok('Uno solo no se puede inscribir', /al menos 5/.test(r.error ?? ''), r.error);
r = await inscribir(equipo('Muchos', 12000000, 11));
ok('Más de 10 no', /máximo 10/.test(r.error ?? ''), r.error);
r = await inscribir(equipo('los inventados', 13000000));
ok('Nombre de equipo repetido no', /Ya hay un equipo/.test(r.error ?? ''), r.error);
r = await inscribir(equipo('Otros', 11111113));
ok('Un jugador no puede estar en dos equipos', /ya está inscrito en el equipo "Los Inventados"/.test(r.error ?? ''), r.error);
let e = equipo('Malos', 14000000); e.jugadores[2].rut = '14000002-0';
if (rut(14000002) === '14000002-0') e.jugadores[2].rut = '14000002-1';
r = await inscribir(e);
ok('RUT con dígito malo no', /Jugador 3.*RUT no es válido/.test(r.error ?? ''), r.error);
e = equipo('Dos delegados', 15000000); e.jugadores[1].delegado = true;
r = await inscribir(e);
ok('Un solo delegado', /un solo jugador como delegado/.test(r.error ?? ''), r.error);
e = equipo('Repetido adentro', 16000000); e.jugadores[1].rut = e.jugadores[0].rut;
r = await inscribir(e);
ok('El mismo RUT dos veces en la lista no', /ya está en tu lista/.test(r.error ?? ''), r.error);
e = equipo('Sin celular', 17000000); e.telefono = '12';
r = await inscribir(e);
ok('Pide el celular del delegado', /celular/.test(r.error ?? ''), r.error);
r = await inscribir(equipo('Segundo Equipo', 18000000, 5));
ok('Con 5 justos se inscribe', !r.error, r.error);

p = await publica();
ok('El público ve los equipos inscritos', p.equipos.length === 2 && p.equipos[0].jugadores === 6);
ok('El público no ve RUT ni teléfonos', !JSON.stringify(p).includes('11111111') && !JSON.stringify(p).includes('2222'));

console.log('\nEl link del delegado');
r = await anon(`select copa_mi_equipo($1) as r`, [token]);
let mi = r.rows[0]?.r;
ok('Con su link ve su equipo completo, con RUT', mi && mi.equipo.jugadores.length === 6 && mi.equipo.jugadores[0].rut === rut(11111111) && mi.puede_editar, r.error);
r = await anon(`select copa_mi_equipo($1) as r`, ['x'.repeat(40)]);
ok('Un link inventado no sirve', /no es válido/.test(r.error ?? ''), r.error);
r = await anon(`select copa_mi_equipo($1) as r`, ['']);
ok('Un link vacío no sirve', /no es válido/.test(r.error ?? ''), r.error);
e = equipo('Los Inventados FC', 11111111, 7);
r = await anon(`select copa_editar($1, $2::jsonb)`, [token, JSON.stringify(e)]);
ok('Corrige su lista (sus mismos jugadores no chocan consigo mismos)', !r.error, r.error);
mi = (await anon(`select copa_mi_equipo($1) as r`, [token])).rows[0].r;
ok('Queda con el cambio y pendiente', mi.equipo.nombre === 'Los Inventados FC' && mi.equipo.jugadores.length === 7 && mi.equipo.estado === 'pendiente');

console.log('\nOrganizadores');
r = await anon(`select copa_organizar('jarita-2026') as r`);
ok('Sin cuenta no se ve el panel', !!r.error);
r = await como('jugador', `select copa_organizar('jarita-2026') as r`);
ok('Un socio cualquiera no ve el panel', /organizadores/.test(r.error ?? ''), r.error);
r = await como('prueba', `select copa_organizar('jarita-2026') as r`);
ok('Una cuenta de prueba no ve el panel', /organizadores/.test(r.error ?? ''), r.error);
r = await como('organiza', `select copa_puedo_organizar() as r`);
ok('Quien organiza tiene permiso', r.rows[0]?.r === true, r.error);
r = await como('organiza', `select copa_organizar('jarita-2026') as r`);
let panel = r.rows[0]?.r;
ok('Quien organiza ve todo, con RUT y celular', panel && panel.equipos.length === 2 && panel.equipos[0].telefono && panel.equipos[0].jugadores[0].rut, r.error);
const idEq = panel.equipos[0].id, idEq2 = panel.equipos[1].id;
r = await como('organiza', `select copa_resolver($1, 'aprobado', null)`, [idEq]);
ok('Aprueba un equipo', !r.error, r.error);
r = await como('organiza', `select copa_marcar_pagado($1, true)`, [idEq]);
ok('Marca que pagó', !r.error, r.error);
r = await como('jugador', `select copa_marcar_pagado($1, true)`, [idEq2]);
ok('Un socio cualquiera no marca pagos', !!r.error);
r = await como('admin', `select copa_resolver($1, 'rechazado', 'Equipo de prueba')`, [idEq2]);
ok('Un administrador rechaza', !r.error, r.error);
r = await inscribir(equipo('Tercero', 18000000, 5));
ok('Los jugadores de un equipo rechazado quedan libres', !r.error, r.error);
r = await como('admin', `select copa_resolver($1, 'pendiente', null)`, [idEq2]);
ok('No se recupera un rechazado si sus jugadores ya están en otro', /No se puede recuperar/.test(r.error ?? ''), r.error);
p = await publica();
ok('El rechazado no sale en la lista pública', !p.equipos.some((x) => x.nombre === 'Segundo Equipo'));
mi = (await anon(`select copa_mi_equipo($1) as r`, [token])).rows[0].r;
ok('El delegado ve que está aprobado y pagado', mi.equipo.estado === 'aprobado' && mi.equipo.pagado === true);

console.log('\nCierre');
r = await como('organiza', `select copa_cambiar_cierre('jarita-2026', now() - interval '1 minute')`);
ok('Quien organiza cambia el cierre', !r.error, r.error);
r = await inscribir(equipo('Tarde', 19000000));
ok('Cerrada, no se inscribe', /cerraron/.test(r.error ?? ''), r.error);
r = await anon(`select copa_editar($1, $2::jsonb)`, [token, JSON.stringify(e)]);
ok('Cerrada, el delegado no corrige', /cerraron/.test(r.error ?? ''), r.error);
mi = (await anon(`select copa_mi_equipo($1) as r`, [token])).rows[0].r;
ok('Cerrada, el delegado igual ve su equipo', mi.puede_editar === false && mi.equipo.jugadores.length === 7);


console.log('\nRegla de Supabase (pg_safeupdate)');
// En Supabase, un DELETE o UPDATE sin WHERE se rechaza en las llamadas de la app.
// PGlite no trae esa extensión, así que se revisa el texto de las funciones.
{
  const fns = (await db.query(`select p.proname, pg_get_functiondef(p.oid) as def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'`)).rows;
  const malas = fns.filter((f) => /\bdelete\s+from\s+[\w."]+\s*;/i.test(f.def)).map((f) => f.proname);
  ok('Ninguna función hace DELETE sin WHERE', malas.length === 0, malas.join(', '));
}

console.log(`\n${pass} pruebas pasaron, ${fail} fallaron.`);
process.exit(fail ? 1 : 0);
