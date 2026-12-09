// Prueba que el capitán, el cuerpo técnico y el tesorero sumen y saquen
// jugadores de su plantel (0073), en un Postgres en memoria (PGlite).
//   npm run test:plantel (también corre con npm run test:db)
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
// (igual que en copa.mjs)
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


// RUT inventado con su dígito verificador correcto.
function rut(n) {
  let s = 0, m = 2;
  for (const d of String(n).split('').reverse()) { s += Number(d) * m; m = m === 7 ? 2 : m + 1; }
  const r = 11 - (s % 11);
  return `${n}-${r === 11 ? '0' : r === 10 ? 'K' : r}`;
}

const A = '30000000-0000-0000-0000-00000000000a';
const B = '30000000-0000-0000-0000-00000000000b';
const quienes = ['capitan', 'tecnico', 'tecnicoB', 'tesorero', 'jugador', 'jugador2', 'admin', 'prueba', 'hacienda'];
const U = Object.fromEntries(quienes.map((k, i) => [k, `00000000-0000-0000-0000-0000000001${String(i).padStart(2, '0')}`]));
const PER = Object.fromEntries(quienes.map((k, i) => [k, `20000000-0000-0000-0000-0000000001${String(i).padStart(2, '0')}`]));
await db.exec(`
  insert into equipos (id, club_id, nombre, orden) values ('${A}', '${CLUB}', 'Plantel A', 1), ('${B}', '${CLUB}', 'Plantel B', 2);
  insert into auth.users (id, email) values ${quienes.map((k) => `('${U[k]}', '${k}@correo.cl')`).join(', ')};
  insert into personas (id, club_id, nombre, user_id, es_admin) values
    ${quienes.map((k) => `('${PER[k]}', '${CLUB}', '${k} Inventado', '${U[k]}', ${k === 'admin'})`).join(', ')};
  update personas set cuerpo_tecnico = true where id in ('${PER.tecnico}', '${PER.tecnicoB}');
  update personas set prueba_roles = array['socio']::text[] where id = '${PER.prueba}';
  insert into persona_equipos (persona_id, equipo_id, rol) values
    ('${PER.capitan}', '${A}', 'encargado'), ('${PER.capitan}', '${A}', 'jugador'),
    ('${PER.tecnico}', '${A}', 'jugador'), ('${PER.tecnicoB}', '${B}', 'jugador'),
    ('${PER.tesorero}', '${A}', 'tesorero'), ('${PER.jugador}', '${A}', 'jugador'),
    ('${PER.jugador2}', '${A}', 'jugador'), ('${PER.prueba}', '${A}', 'encargado');
  -- Tesorería de la temporada 2026 del plantel A (lo que vino de la planilla).
  insert into tes_jugadores (equipo_id, temporada, persona_id) values
    ('${A}', 2026, '${PER.capitan}'), ('${A}', 2026, '${PER.jugador}'), ('${A}', 2026, '${PER.jugador2}');
  -- Alguien sin RUT que ya está en la nómina (como antes de la planilla).
  insert into personas (id, club_id, nombre, nombres, apellido_paterno) values
    ('20000000-0000-0000-0000-0000000002aa', '${CLUB}', 'Pancho Sinrut', 'Pancho', 'Sinrut');
  -- Alguien con RUT, inactivo, de otro plantel.
  insert into personas (id, club_id, nombre, estado) values ('20000000-0000-0000-0000-0000000002bb', '${CLUB}', 'Vuelve Inventado', 'inactivo');
`);
await db.query(`insert into persona_contactos (persona_id, rut) values ('20000000-0000-0000-0000-0000000002bb', $1)`, [rut(15000000)]);

async function como(quien, sql, params = []) {
  await db.exec('set role authenticated');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`,
                 [U[quien], JSON.stringify({ email: `${quien}@correo.cl` })]);
  try { const r = await db.query(sql, params); return { rows: r.rows, error: null }; }
  catch (e) { return { rows: [], error: e.message }; }
  finally { await db.exec('reset role'); }
}
const sumar = (quien, equipo, p) => como(quien, `select plantel_sumar_jugador($1, $2::jsonb) as r`, [equipo, JSON.stringify(p)]);
const sacar = (quien, equipo, persona) => como(quien, `select plantel_sacar_jugador($1, $2)`, [equipo, persona]);
const gestion = async (quien, equipo) => {
  const r = await como(quien, `select plantel_gestion($1) as r`, [equipo]);
  return r.error ? { error: r.error } : r.rows[0].r;
};
const nuevo = (n, extra = {}) => ({ nombres: `Nuevo${n}`, apellido_paterno: `Paterno${n}`, apellido_materno: `Materno${n}`, rut: rut(16000000 + n), ...extra });
const enPlantel = async (persona, equipo) => (await db.query(
  `select 1 from persona_equipos where persona_id = $1 and equipo_id = $2 and rol = 'jugador'`, [persona, equipo])).rows.length === 1;

console.log('\nQuién puede');
let r = await como('tecnico', `select plantel_gestionables() as r`);
ok('El cuerpo técnico gestiona su plantel', JSON.stringify(r.rows[0]?.r) === JSON.stringify([A]), JSON.stringify(r));
r = await como('tecnicoB', `select plantel_gestionables() as r`);
ok('El cuerpo técnico de otro plantel no gestiona el A', JSON.stringify(r.rows[0]?.r) === JSON.stringify([B]), JSON.stringify(r));
r = await como('admin', `select plantel_gestionables() as r`);
ok('Un administrador gestiona todos', r.rows[0]?.r.length === 2);
r = await como('jugador', `select plantel_gestionables() as r`);
ok('Un jugador no gestiona ninguno', r.rows[0]?.r.length === 0);
r = await sumar('jugador', A, nuevo(1));
ok('Un jugador no puede sumar', /Solo el capitán/.test(r.error ?? ''), r.error);
r = await sumar('tecnicoB', A, nuevo(1));
ok('El cuerpo técnico del B no suma en el A', /Solo el capitán/.test(r.error ?? ''), r.error);
r = await sumar('prueba', A, nuevo(1));
ok('Una cuenta de prueba no suma (aunque sea capitán de prueba)', !!r.error, r.error);
let g = await gestion('jugador', A);
ok('Un jugador no ve la gestión', /Solo el capitán/.test(g.error ?? ''), g.error);

console.log('\nSumar');
r = await sumar('tecnico', A, nuevo(1, { rut: '12.345.678-0' }));
ok('RUT con dígito malo se rechaza', /RUT no es válido/.test(r.error ?? ''), r.error);
r = await sumar('tecnico', A, nuevo(1, { apellido_materno: '' }));
ok('Pide apellido materno', /apellido materno/.test(r.error ?? ''), r.error);
r = await sumar('tecnico', A, nuevo(1, { rut: '' }));
ok('Pide RUT', /Escribe el RUT/.test(r.error ?? ''), r.error);
r = await sumar('tecnico', A, nuevo(1, { correo: 'Nuevo1@Correo.cl', telefono: '+56 9 1111 2222' }));
const n1 = r.rows[0]?.r;
ok('El cuerpo técnico suma a alguien nuevo', n1?.como === 'nueva' && n1?.nombre === 'Nuevo1 Paterno1' && n1?.con_correo, r.error ?? JSON.stringify(n1));
ok('Queda en el plantel como jugador', await enPlantel(n1.id, A));
let c = (await db.query(`select rut, email, telefono from persona_contactos where persona_id = $1`, [n1.id])).rows[0];
ok('Guarda RUT, correo en minúsculas y celular', c.rut === rut(16000001) && c.email === 'nuevo1@correo.cl' && c.telefono === '+56911112222', JSON.stringify(c));
ok('No toca la tesorería', (await db.query(`select 1 from tes_jugadores where persona_id = $1`, [n1.id])).rows.length === 0);
r = await sumar('capitan', A, nuevo(1));
ok('El mismo RUT otra vez no se duplica: avisa que ya está', /ya está en este plantel/.test(r.error ?? ''), r.error);
r = await sumar('tecnico', A, nuevo(2, { correo: 'nuevo1@correo.cl' }));
ok('Un correo de otra persona se rechaza', /ya lo usa otra persona/.test(r.error ?? ''), r.error);
r = await sumar('admin', B, { nombres: 'Otro', apellido_paterno: 'Nombre', apellido_materno: 'Cualquiera', rut: rut(16000001) });
ok('Mismo RUT en otro plantel: suma a la misma persona sin cambiarle el nombre',
   r.rows[0]?.r.id === n1.id && r.rows[0]?.r.como === 'rut' && r.rows[0]?.r.nombre === 'Nuevo1 Paterno1', r.error ?? JSON.stringify(r.rows[0]?.r));
r = await sumar('capitan', A, { nombres: 'Pancho', apellido_paterno: 'Sinrut', apellido_materno: 'Tal', rut: rut(16000003) });
ok('Mismo nombre sin RUT: usa a esa persona y le guarda el RUT',
   r.rows[0]?.r.id === '20000000-0000-0000-0000-0000000002aa' && r.rows[0]?.r.como === 'nombre', r.error ?? JSON.stringify(r.rows[0]?.r));
c = (await db.query(`select pc.rut, p.apellido_materno from personas p join persona_contactos pc on pc.persona_id = p.id where p.id = '20000000-0000-0000-0000-0000000002aa'`)).rows[0];
ok('…con su RUT y apellido materno', c?.rut === rut(16000003) && c?.apellido_materno === 'Tal', JSON.stringify(c));
r = await sumar('tesorero', A, { nombres: 'Vuelve', apellido_paterno: 'Inventado', apellido_materno: 'X', rut: rut(15000000) });
ok('El tesorero también suma; un inactivo con ese RUT vuelve a estar activo',
   r.rows[0]?.r.como === 'rut' && (await db.query(`select estado from personas where id = '20000000-0000-0000-0000-0000000002bb'`)).rows[0].estado === 'activo', r.error);

console.log('\nSacar');
r = await sacar('tecnico', A, PER.tecnico);
ok('No se saca a sí mismo', /a ti mismo/.test(r.error ?? ''), r.error);
r = await sacar('tesorero', A, PER.capitan);
ok('Al capitán no lo saca el cuerpo técnico ni el tesorero', /administrador/.test(r.error ?? ''), r.error);
r = await sacar('capitan', A, PER.tecnico);
ok('Al cuerpo técnico tampoco', /administrador/.test(r.error ?? ''), r.error);
r = await sacar('tecnicoB', A, PER.jugador);
ok('Desde otro plantel no se saca', /Solo el capitán/.test(r.error ?? ''), r.error);
r = await sacar('tecnico', A, PER.jugador);
ok('El cuerpo técnico saca a un jugador', !r.error && !(await enPlantel(PER.jugador, A)), r.error);
ok('…y su tesorería sigue igual', (await db.query(`select activo from tes_jugadores where persona_id = $1`, [PER.jugador])).rows[0].activo === true);
r = await sacar('tecnico', A, PER.jugador);
ok('Sacarlo de nuevo avisa que no está', /no está en este plantel/.test(r.error ?? ''), r.error);

console.log('\nFalta en la planilla');
g = await gestion('tesorero', A);
const pend = Object.fromEntries(g.pendientes.map((p) => [p.nombre, p.accion]));
ok('El tesorero ve las altas y la baja pendientes',
   pend['Nuevo1 Paterno1'] === 'alta' && pend['Pancho Sinrut'] === 'alta' && pend['Vuelve Inventado'] === 'alta' && pend['jugador Inventado'] === 'baja'
   && g.pendientes.length === 4, JSON.stringify(pend));
ok('Con los datos para copiarlos a la planilla', g.pendientes.find((p) => p.nombre === 'Nuevo1 Paterno1')?.rut === rut(16000001)
   && g.pendientes.find((p) => p.nombre === 'Nuevo1 Paterno1')?.hecho_por === 'tecnico Inventado');
ok('La lista del plantel marca quién es técnico, capitán y uno mismo',
   g.jugadores.find((j) => j.id === PER.tecnico)?.cuerpo_tecnico && g.jugadores.find((j) => j.id === PER.capitan)?.capitan && g.puedo === true);
// El tesorero pone la planilla al día e importa: entra Nuevo1, sale el jugador.
await db.exec(`insert into tes_jugadores (equipo_id, temporada, persona_id) values ('${A}', 2026, '${n1.id}');
               update tes_jugadores set activo = false where persona_id = '${PER.jugador}'`);
g = await gestion('tecnico', A);
ok('Cuando la planilla calza, el aviso se va solo', !g.pendientes.some((p) => p.nombre === 'Nuevo1 Paterno1' || p.nombre === 'jugador Inventado')
   && g.pendientes.length === 2, JSON.stringify(g.pendientes.map((p) => p.nombre)));
r = await sumar('tecnico', A, { nombres: 'jugador', apellido_paterno: 'Vuelve', apellido_materno: 'Z', rut: rut(16000009) });
r = await sacar('tecnico', A, r.rows[0]?.r.id);
g = await gestion('tecnico', A);
ok('Sumado y sacado sin pasar por la planilla: no queda aviso', g.pendientes.length === 2, JSON.stringify(g.pendientes.map((p) => p.nombre)));
g = await gestion('hacienda', A);
ok('Alguien sin permiso no ve los datos', !!g.error);

console.log(`\n${pass} pruebas pasaron, ${fail} fallaron.`);
process.exit(fail ? 1 : 0);
