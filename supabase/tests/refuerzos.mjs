// Prueba los refuerzos de un partido (0068): quién los suma, galletas, y que
// sus números no cuentan en la tabla del plantel que reforzaron. PGlite.
//   npm run test:db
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
  create role anon nologin; create role authenticated nologin;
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
const CLUB = '10000000-0000-0000-0000-000000000001';
const migs = readdirSync(join(here, '..', 'migrations')).filter((f) => f.endsWith('.sql')).sort();
for (const f of migs) {
  await db.exec(mig(f));
  if (f.startsWith('0001_')) await db.exec(`insert into clubes (id, nombre, slug) values ('${CLUB}', 'Hugo Jara', 'hugo-jara')`);
}

// cap: capitán del Senior. dt: cuerpo técnico del Senior. stats: anota partidos
// (encargado de Estadísticas), sin plantel. dtjr: cuerpo técnico del Junior.
// jug: jugador del Senior. jr: jugador del Junior. prueba: cuenta de prueba que anota.
const ids = ['cap', 'dt', 'stats', 'dtjr', 'jug', 'jr', 'prueba'];
const U = Object.fromEntries(ids.map((k, i) => [k, `00000000-0000-0000-0000-0000000002${(0xa1 + i).toString(16)}`]));
const PER = Object.fromEntries(ids.map((k, i) => [k, `20000000-0000-0000-0000-0000000002${(0xa1 + i).toString(16)}`]));
const SENIOR = '40000000-0000-0000-0000-000000000021';
const JUNIOR = '40000000-0000-0000-0000-000000000022';
const JUGADO = '50000000-0000-0000-0000-000000000021';
const PROXIMO = '50000000-0000-0000-0000-000000000022';
const DEL_JUNIOR = '50000000-0000-0000-0000-000000000023';
await db.exec(`
  insert into auth.users (id, email) values ${ids.map((k) => `('${U[k]}', '${k}@correo.cl')`).join(', ')};
  insert into equipos (id, club_id, nombre, orden) values ('${SENIOR}', '${CLUB}', 'Senior Inventado', 1), ('${JUNIOR}', '${CLUB}', 'Junior Inventado', 2);
  insert into personas (id, club_id, nombre, user_id) values
    ${ids.map((k) => `('${PER[k]}', '${CLUB}', 'Persona ${k} Inventada', '${U[k]}')`).join(', ')};
  update personas set cuerpo_tecnico = true where id in ('${PER.dt}', '${PER.dtjr}');
  update personas set anota_partidos = true where id in ('${PER.stats}', '${PER.prueba}');
  update personas set prueba_roles = '{comunicaciones}', prueba_rol = 'comunicaciones' where id = '${PER.prueba}';
  insert into persona_equipos (persona_id, equipo_id, rol) values
    ('${PER.cap}', '${SENIOR}', 'encargado'), ('${PER.dt}', '${SENIOR}', 'jugador'),
    ('${PER.jug}', '${SENIOR}', 'jugador'), ('${PER.jr}', '${JUNIOR}', 'jugador'), ('${PER.dtjr}', '${JUNIOR}', 'jugador');
  insert into partidos (id, club_id, equipo_id, rival, fecha) values
    ('${JUGADO}', '${CLUB}', '${SENIOR}', 'Rival Inventado', hoy() - 2),
    ('${PROXIMO}', '${CLUB}', '${SENIOR}', 'Otro Rival Inventado', hoy() + 4),
    ('${DEL_JUNIOR}', '${CLUB}', '${JUNIOR}', 'Rival Junior Inventado', hoy() - 2);
`);

async function como(quien, sql, params = []) {
  await db.exec('set role authenticated');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`,
                 [U[quien], JSON.stringify({ email: `${quien}@correo.cl` })]);
  try { const r = await db.query(sql, params); return { rows: r.rows, error: null }; }
  catch (e) { return { rows: [], error: e.message }; }
  finally { await db.exec('reset role'); }
}
const sumar = (quien, partido, persona, nombre = null) =>
  como(quien, 'select refuerzo_agregar($1, $2, $3) as id', [partido, persona, nombre]);
const quitar = (quien, partido, persona) => como(quien, 'select refuerzo_quitar($1, $2)', [partido, persona]);
const partido = async (quien, id) => {
  const r = await como(quien, 'select partidos_jugados() as j, partidos_proximos() as p');
  return [...(r.rows[0]?.j ?? []), ...(r.rows[0]?.p ?? [])].find((x) => x.id === id);
};
const tabla = async (quien, equipos = null) =>
  (await como(quien, 'select estadisticas(null, null, $1) as x', [equipos])).rows[0].x;
let r, x;

console.log('\nQuién suma refuerzos');
r = await sumar('jug', JUGADO, PER.jr);
ok('Un jugador no suma refuerzos', /Solo el capitán/.test(r.error ?? ''), r.error);
r = await sumar('dtjr', JUGADO, PER.jr);
ok('El cuerpo técnico de otro plantel no suma refuerzos', /Solo el capitán/.test(r.error ?? ''), r.error);
r = await sumar('prueba', JUGADO, PER.jr);
ok('Una cuenta de prueba no suma refuerzos', /Solo el capitán/.test(r.error ?? ''), r.error);
r = await sumar('cap', DEL_JUNIOR, PER.jug);
ok('El capitán no suma refuerzos en otro plantel', /Solo el capitán/.test(r.error ?? ''), r.error);
r = await sumar('cap', JUGADO, PER.jr);
ok('El capitán suma un jugador del Junior', r.rows[0]?.id === PER.jr, r.error);
r = await sumar('dt', PROXIMO, PER.jr);
ok('El cuerpo técnico suma en su plantel', !r.error, r.error);
r = await sumar('stats', DEL_JUNIOR, PER.jug);
ok('Quien anota los partidos suma en cualquier plantel', !r.error, r.error);
r = await sumar('cap', JUGADO, PER.jug);
ok('No se suma como refuerzo a alguien del plantel', /Ya es del plantel/.test(r.error ?? ''), r.error);
r = await como('jug', 'select puedo_sumar_refuerzos($1)', [SENIOR]);
ok('La función interna no se llama desde afuera', /permission denied/.test(r.error ?? ''), r.error);

console.log('\nGalletas');
r = await sumar('cap', JUGADO, null, 'Galleta');
ok('Una galleta necesita nombre y apellido', /nombre y apellido/.test(r.error ?? ''), r.error);
r = await sumar('cap', JUGADO, null, '  Galleta   Inventada ');
const galleta = r.rows[0]?.id;
ok('El capitán suma una galleta nueva', !!galleta, r.error);
x = (await db.query('select nombre, galleta, estado from personas where id = $1', [galleta])).rows[0];
ok('La galleta queda en el club, marcada y sin plantel', x?.nombre === 'Galleta Inventada' && x.galleta && x.estado === 'activo', JSON.stringify(x));
x = (await db.query('select count(*)::int n from persona_equipos where persona_id = $1', [galleta])).rows[0].n;
ok('La galleta no entra a ningún plantel', x === 0);
r = await sumar('dt', PROXIMO, null, 'galleta inventada');
ok('La misma galleta en otro partido no se crea de nuevo', r.rows[0]?.id === galleta, r.error);
x = (await como('cap', 'select refuerzos_candidatos($1) as x', [PROXIMO])).rows[0]?.x ?? [];
ok('Los candidatos no traen ni al plantel ni a los ya sumados ni a cuentas de prueba',
   !x.some((c) => [PER.cap, PER.dt, PER.jug, PER.jr, galleta, PER.prueba].includes(c.id)) && x.some((c) => c.id === PER.stats), JSON.stringify(x));
r = await como('jug', 'select refuerzos_candidatos($1) as x', [PROXIMO]);
ok('Un jugador no ve la lista de candidatos', /Solo el capitán/.test(r.error ?? ''), r.error);

console.log('\nLo que ve la app');
x = await partido('jug', JUGADO);
ok('El partido trae los refuerzos', x.refuerzos.length === 2 && x.refuerzos.some((f) => f.persona_id === PER.jr && f.de === 'Junior Inventado' && !f.galleta)
   && x.refuerzos.some((f) => f.persona_id === galleta && f.galleta && f.de === ''), JSON.stringify(x.refuerzos));
ok('Un jugador no ve el botón de refuerzos', x.puedo_refuerzos === false);
ok('El capitán sí', (await partido('cap', JUGADO)).puedo_refuerzos === true);
ok('Quien anota los partidos también, en cualquier plantel', (await partido('stats', DEL_JUNIOR)).puedo_refuerzos === true);

console.log('\nEstadísticas');
r = await como('cap', `select partido_resultado($1, 3, 1, $2::jsonb, $3::jsonb)`, [JUGADO,
  JSON.stringify([{ persona_id: PER.jr, goles: 2 }, { persona_id: galleta, goles: 1 }]), JSON.stringify([PER.jug, PER.jr, galleta])]);
ok('Se anotan goles a los refuerzos', !r.error, r.error);
x = await tabla('jug', [SENIOR]);
ok('En la tabla del Senior no aparecen los refuerzos', !x.some((g) => [PER.jr, galleta].includes(g.persona_id)) && x.some((g) => g.persona_id === PER.jug), JSON.stringify(x));
x = await tabla('jug');
ok('En la tabla del club sí, con sus goles', x.find((g) => g.persona_id === PER.jr)?.goles === 2 && x.find((g) => g.persona_id === galleta)?.goles === 1, JSON.stringify(x));
x = await tabla('jug', [JUNIOR]);
ok('Tampoco suman en la tabla de su propio plantel (no jugó por el Junior)', !x.some((g) => g.persona_id === PER.jr), JSON.stringify(x));

r = await sumar('stats', JUGADO, PER.dtjr);
x = await partido('cap', JUGADO);
ok('Sumado a un partido con resultado, queda como que jugó', x.jugaron.includes(PER.dtjr), JSON.stringify(x.jugaron));
r = await quitar('stats', JUGADO, PER.dtjr);

console.log('\nQuitar');
r = await quitar('jug', JUGADO, PER.jr);
ok('Un jugador no quita refuerzos', /Solo el capitán/.test(r.error ?? ''), r.error);
r = await quitar('cap', JUGADO, PER.jug);
ok('No se quita a alguien que no es refuerzo', /no es refuerzo/.test(r.error ?? ''), r.error);
r = await quitar('cap', JUGADO, PER.jr);
ok('El capitán quita un refuerzo', !r.error, r.error);
x = await partido('cap', JUGADO);
ok('Se borra lo que tenía anotado en ese partido', !x.jugaron.includes(PER.jr) && !x.estadisticas.some((g) => g.persona_id === PER.jr) && x.refuerzos.length === 1, JSON.stringify(x));
x = (await db.query('select count(*)::int n from persona_equipos where persona_id = $1', [PER.jr])).rows[0].n;
ok('Sigue en su plantel', x === 1);

console.log(`\n${pass} pasaron, ${fail} fallaron.`);
if (fail) process.exit(1);
