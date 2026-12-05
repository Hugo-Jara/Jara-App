// Prueba las fotos del plantel (0071) en PGlite, con el mini programa de Apps
// Script de verdad (scripts/apps-script/fotos-del-plantel.gs) corriendo con un
// Drive de mentira: así se comprueba que las firmas de la base y del mini
// programa calzan.
//   npm run test:fotos-plantel (también corre con npm run test:db)
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createHmac } from 'node:crypto';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const mig = (f) => readFileSync(join(here, '..', 'migrations', f), 'utf8');
const db = new PGlite({ extensions: { pgcrypto } });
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
  create schema extensions;
  create extension pgcrypto schema extensions;
`);
const CLUB = '10000000-0000-0000-0000-000000000001';
const migs = readdirSync(join(here, '..', 'migrations')).filter((f) => f.endsWith('.sql')).sort();
for (const f of migs) {
  await db.exec(mig(f));
  if (f.startsWith('0001_')) await db.exec(`insert into clubes (id, nombre, slug) values ('${CLUB}', 'Hugo Jara', 'hugo-jara')`);
}
console.log(`Migraciones 0001 a ${migs.at(-1).slice(0, 4)}, aplicadas en orden`);

// cap: capitán del Senior. dt: cuerpo técnico del Senior. jug y jug2: jugadores
// del Senior. jr: jugador del Junior (refuerzo en un partido). admin. prueba:
// cuenta de prueba del Senior. baja: dado de baja.
const ids = ['cap', 'dt', 'jug', 'jug2', 'jr', 'admin', 'prueba', 'baja'];
const U = Object.fromEntries(ids.map((k, i) => [k, `00000000-0000-0000-0000-0000000003${(0xa1 + i).toString(16)}`]));
const PER = Object.fromEntries(ids.map((k, i) => [k, `20000000-0000-0000-0000-0000000003${(0xa1 + i).toString(16)}`]));
const SENIOR = '40000000-0000-0000-0000-000000000031';
const JUNIOR = '40000000-0000-0000-0000-000000000032';
const JUGADO = '50000000-0000-0000-0000-000000000031';
const HOY = '50000000-0000-0000-0000-000000000032';
const PROXIMO = '50000000-0000-0000-0000-000000000033';
const DEL_JUNIOR = '50000000-0000-0000-0000-000000000034';
await db.exec(`
  insert into auth.users (id, email) values ${ids.map((k) => `('${U[k]}', '${k}@correo.cl')`).join(', ')};
  insert into equipos (id, club_id, nombre, orden) values ('${SENIOR}', '${CLUB}', 'Senior Inventado', 1), ('${JUNIOR}', '${CLUB}', 'Junior Inventado', 2);
  insert into personas (id, club_id, nombre, user_id) values
    ${ids.map((k) => `('${PER[k]}', '${CLUB}', 'Persona${k} Inventada', '${U[k]}')`).join(', ')};
  update personas set cuerpo_tecnico = true where id = '${PER.dt}';
  update personas set es_admin = true where id = '${PER.admin}';
  update personas set estado = 'inactivo' where id = '${PER.baja}';
  update personas set prueba_roles = '{socio}', prueba_rol = 'socio' where id = '${PER.prueba}';
  insert into persona_equipos (persona_id, equipo_id, rol) values
    ('${PER.cap}', '${SENIOR}', 'encargado'), ('${PER.dt}', '${SENIOR}', 'jugador'), ('${PER.jug}', '${SENIOR}', 'jugador'),
    ('${PER.jug2}', '${SENIOR}', 'jugador'), ('${PER.jr}', '${JUNIOR}', 'jugador'), ('${PER.prueba}', '${SENIOR}', 'jugador'),
    ('${PER.baja}', '${SENIOR}', 'jugador');
  insert into partidos (id, club_id, equipo_id, rival, fecha) values
    ('${JUGADO}', '${CLUB}', '${SENIOR}', 'Rival Ñandú', hoy() - 2),
    ('${HOY}', '${CLUB}', '${SENIOR}', 'Rival de Hoy', hoy()),
    ('${PROXIMO}', '${CLUB}', '${SENIOR}', 'Rival Próximo', hoy() + 4),
    ('${DEL_JUNIOR}', '${CLUB}', '${JUNIOR}', 'Rival Junior', hoy() - 2);
  insert into partido_refuerzos (partido_id, persona_id) values ('${JUGADO}', '${PER.jr}');
`);

async function como(quien, sql, params = []) {
  await db.exec('set role authenticated');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`,
                 [U[quien], JSON.stringify({ email: `${quien}@correo.cl` })]);
  try { const r = await db.query(sql, params); return { rows: r.rows, error: null }; }
  catch (e) { return { rows: [], error: e.message }; }
  finally { await db.exec('reset role'); }
}
const permiso = (quien, partido) => como(quien, 'select fotos_plantel_permiso($1) as r', [partido]);
const guardar = (quien, partido, archivo, firma) =>
  como(quien, 'select fotos_plantel_guardar($1, $2, $3, 1600, 1200) as id', [partido, archivo, firma]);
const ver = async (quien, partido) => {
  const r = await como(quien, 'select fotos_plantel_de_partido($1) as r', [partido]);
  return r.error ? { error: r.error } : r.rows[0].r;
};

// --- El mini programa de Apps Script, con Google de mentira. ----------------
const SECRETO = 'secreto-de-prueba-0123456789abcdef';
const firmados = (buf) => [...buf].map((b) => (b > 127 ? b - 256 : b));
const drive = { archivos: new Map(), carpetas: new Map(), n: 0 };
const carpetaFalsa = (nombre) => {
  const hijas = new Map();
  const c = {
    nombre, hijas,
    getFoldersByName: (n) => { const h = hijas.get(n); let dado = false; return { hasNext: () => !!h && !dado, next: () => { dado = true; return h; } }; },
    createFolder: (n) => { const h = carpetaFalsa(n); hijas.set(n, h); drive.carpetas.set(n, h); return h; },
    setSharing: () => {}, setTrashed: () => {},
    createFile: (blob) => {
      const id = `ArchivoDrive${String(++drive.n).padStart(4, '0')}`;
      const a = { id, nombre: blob.nombre, carpeta: nombre, bytes: blob.bytes, papelera: false,
                  getId: () => id, setSharing: () => {}, setTrashed: (v) => { a.papelera = v; } };
      drive.archivos.set(id, a);
      return a;
    },
  };
  return c;
};
const unidad = carpetaFalsa('Fotos y Videos');
const google = {
  Utilities: {
    Charset: { UTF_8: 'utf8' },
    computeHmacSha256Signature: (texto, clave) => firmados(createHmac('sha256', clave).update(texto, 'utf8').digest()),
    base64Decode: (s) => { if (!/^[A-Za-z0-9+/=]*$/.test(s)) throw new Error('base64'); return firmados(Buffer.from(s, 'base64')); },
    newBlob: (bytes, tipo, nombre) => ({ bytes, tipo, nombre, getDataAsString: () => Buffer.from(bytes.map((b) => b & 0xff)).toString('utf8') }),
    formatDate: () => '120000',
  },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ texto: t, setMimeType() { return this; } }) },
  DriveApp: {
    Access: {}, Permission: {},
    getFolderById: () => unidad,
    getFileById: (id) => { const a = drive.archivos.get(id); if (!a) throw new Error('no está'); return a; },
  },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  Logger: { log() {} },
};
const codigo = readFileSync(join(here, '..', '..', 'scripts', 'apps-script', 'fotos-del-plantel.gs'), 'utf8')
  .replace("'PEGAR_AQUI_EL_SECRETO'", JSON.stringify(SECRETO));
const script = vm.createContext({ ...google, JSON, Date, Math, String });
vm.runInContext(codigo, script);
const alScript = (cuerpo) => JSON.parse(script.doPost({ postData: { contents: JSON.stringify(cuerpo) } }).texto);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]).toString('base64');
const subirFoto = (ticket, foto = JPEG) => alScript({ accion: 'subir', ticket, foto });

let r, x;
console.log('\nSin conectar el Drive');
r = await permiso('jug', JUGADO);
ok('Sin configurar, avisa que falta conectar el Drive', /no está conectado/.test(r.error ?? ''), r.error);
x = await ver('jug', JUGADO);
ok('Sin configurar, no ofrece subir', x.puedo_subir === false && x.fotos.length === 0, JSON.stringify(x));
await db.query(`insert into fotos_plantel_config (url, secreto) values ('https://script.google.com/macros/s/prueba/exec', $1)`, [SECRETO]);

console.log('\nQuién sube');
for (const [quien, partido, puede, nombre] of [
  ['jug', JUGADO, true, 'Un jugador del plantel'],
  ['dt', JUGADO, true, 'El cuerpo técnico del plantel'],
  ['cap', JUGADO, true, 'El capitán'],
  ['jr', JUGADO, true, 'Un refuerzo de ese partido'],
  ['admin', JUGADO, true, 'Un administrador'],
  ['jug', HOY, true, 'El mismo día del partido'],
  ['jug', PROXIMO, false, 'Antes del partido no'],
  ['jug', DEL_JUNIOR, false, 'Uno de otro plantel no'],
  ['jr', HOY, false, 'Un refuerzo en un partido que no reforzó no'],
  ['prueba', JUGADO, false, 'Una cuenta de prueba no'],
  ['baja', JUGADO, false, 'Un dado de baja no'],
]) {
  r = await permiso(quien, partido);
  ok(`${nombre}${puede ? ' sube' : ''}`, puede ? !r.error && r.rows[0].r.ticket : !!r.error, r.error ?? '');
}
r = await permiso('jug', PROXIMO);
ok('Antes del partido explica desde cuándo', /desde el día del partido/.test(r.error ?? ''), r.error);
r = await como('jug', 'select * from fotos_plantel_config');
ok('La configuración (secreto) no se lee directo', !!r.error);
r = await como('jug', 'select fotos_plantel_firma($1)', ['x']);
ok('Nadie pide firmas a la base', !!r.error);

console.log('\nSubir con el mini programa');
r = await permiso('jug', JUGADO);
const t = r.rows[0].r;
ok('El permiso trae la dirección y cuántas quedan', t.url.startsWith('https://script.google.com/') && t.quedan === 60, JSON.stringify(t));
let s = subirFoto(t.ticket);
ok('El mini programa acepta el ticket de la base', s.ok && s.archivo && s.firma, JSON.stringify(s));
const carpeta = [...drive.carpetas.keys()].find((k) => k !== 'Fotos del plantel');
ok('Guarda en "Fotos del plantel/<día> <plantel> vs <rival>" (con ñ)', drive.carpetas.has('Fotos del plantel') && /^\d{4}-\d\d-\d\d Senior Inventado vs Rival Ñandú$/.test(carpeta), carpeta);
r = await guardar('jug', JUGADO, s.archivo, s.firma);
ok('La base anota la foto con la firma del mini programa', !r.error && r.rows[0].id, r.error);
const primera = r.rows[0]?.id;
r = await guardar('jug', JUGADO, s.archivo, s.firma);
ok('Anotar dos veces la misma no la duplica', !r.error && r.rows[0].id === null, r.error);
r = await guardar('jug2', JUGADO, s.archivo, s.firma);
ok('Otro no se apropia de la foto con esa firma', /no la guardó/.test(r.error ?? ''), r.error);
r = await guardar('jug', JUGADO, 'ArchivoInventado123', s.firma);
ok('Una firma no sirve para otro archivo', /no la guardó/.test(r.error ?? ''), r.error);
r = await guardar('jug', JUGADO, 'ArchivoInventado123', 'f'.repeat(64));
ok('Una firma inventada no sirve', /no la guardó/.test(r.error ?? ''), r.error);
r = await guardar('jug', DEL_JUNIOR, s.archivo, s.firma);
ok('No se anota en un partido de otro plantel', /Solo suben/.test(r.error ?? ''), r.error);

s = subirFoto(t.ticket.replace(/.$/, (c) => (c === '0' ? '1' : '0')));
ok('El mini programa rechaza un ticket alterado', !s.ok && /venció/.test(s.error), JSON.stringify(s));
const [datos] = t.ticket.split('.');
const falso = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(datos, 'base64').toString()), q: PER.jug2 })).toString('base64');
s = subirFoto(`${falso}.${t.ticket.split('.')[1]}`);
ok('Cambiar la persona del ticket lo invalida', !s.ok, JSON.stringify(s));
const vencido = Buffer.from(JSON.stringify({ p: JUGADO, q: PER.jug, c: 'x', v: Math.floor(Date.now() / 1000) - 10 })).toString('base64');
s = subirFoto(`${vencido}.${createHmac('sha256', SECRETO).update(vencido).digest('hex')}`);
ok('Un ticket vencido no sirve', !s.ok && /venció/.test(s.error), JSON.stringify(s));
s = subirFoto(t.ticket, Buffer.from('<html>no soy foto</html>').toString('base64'));
ok('Solo acepta JPEG', !s.ok && /no es una foto/.test(s.error), JSON.stringify(s));
s = subirFoto(t.ticket, Buffer.alloc(9 * 1024 * 1024, 0xff).toString('base64'));
ok('Una foto de más de 8 MB no entra', !s.ok && /demasiado/.test(s.error), JSON.stringify(s));
ok('Sin ticket no guarda nada en el Drive', drive.archivos.size === 1, drive.archivos.size);

// El refuerzo y el cuerpo técnico suben una cada uno.
for (const quien of ['jr', 'dt']) {
  const p = (await permiso(quien, JUGADO)).rows[0].r;
  const z = subirFoto(p.ticket);
  await guardar(quien, JUGADO, z.archivo, z.firma);
}

console.log('\nVer y borrar');
x = await ver('jug2', JUGADO);
ok('Todo el plantel ve las 3 fotos, la más antigua primero', x.fotos?.length === 3 && x.fotos[0].id === primera, JSON.stringify(x));
ok('Con quién la subió y su tamaño', x.fotos[0].nombre === 'Personajug Inventada' && x.fotos[0].ancho === 1600);
ok('Un jugador del plantel puede subir', x.puedo_subir === true);
ok('No puede borrar las de otros', x.fotos.every((f) => f.puedo_borrar === false));
x = await ver('jug', DEL_JUNIOR);
ok('Alguien de otro plantel mira, sin poder subir', x.puedo_subir === false && Array.isArray(x.fotos));
x = await ver('cap', JUGADO);
ok('El capitán puede borrar cualquiera de su plantel', x.fotos.every((f) => f.puedo_borrar === true));
x = await ver('jr', JUGADO);
ok('El refuerzo solo borra la suya', x.fotos.filter((f) => f.puedo_borrar).length === 1);
r = await como('jug2', 'select * from fotos_plantel');
ok('La tabla no se lee directo', !!r.error);

r = await como('jug2', 'select fotos_plantel_borrar($1) as r', [primera]);
ok('Un jugador no borra la foto de otro', /Solo puedes borrar/.test(r.error ?? ''), r.error);
r = await como('jug', 'select fotos_plantel_borrar($1) as r', [primera]);
const b = r.rows[0]?.r;
ok('Quien la subió la borra y recibe la firma para la papelera', !r.error && b?.archivo && b?.firma, r.error ?? JSON.stringify(b));
s = alScript({ accion: 'borrar', archivo: b.archivo, firma: b.firma });
ok('El mini programa la manda a la papelera del Drive', s.ok && drive.archivos.get(b.archivo).papelera === true, JSON.stringify(s));
const otra = [...drive.archivos.keys()].find((k) => k !== b.archivo);
s = alScript({ accion: 'borrar', archivo: otra, firma: b.firma });
ok('Con una firma ajena no borra otra foto', !s.ok && drive.archivos.get(otra).papelera === false, JSON.stringify(s));
x = await ver('jug', JUGADO);
ok('Ya no aparece en la app', x.fotos.length === 2);

console.log('\nTope y aviso');
await db.exec(`create or replace function public.fotos_plantel_tope() returns int language sql immutable as $$ select 2 $$`);
r = await permiso('dt', JUGADO);
ok('Con el tope, quedan las justas', r.rows[0]?.r.quedan === 1, JSON.stringify(r));
const p2 = r.rows[0].r;
const z = subirFoto(p2.ticket);
r = await guardar('dt', JUGADO, z.archivo, z.firma);
ok('Se anota hasta el tope', !r.error, r.error);
r = await permiso('dt', JUGADO);
ok('Pasado el tope no da permiso', /máximo/.test(r.error ?? ''), r.error);
const z2 = subirFoto(p2.ticket);
r = await guardar('dt', JUGADO, z2.archivo, z2.firma);
ok('Ni deja anotar con un ticket viejo', /máximo/.test(r.error ?? ''), r.error);
const avisos = (await db.query(`select tipo, titulo, cuerpo, etiqueta from push_cola where etiqueta like 'fotos-plantel-%'`)).rows;
ok('Un solo aviso de fotos por partido aunque suban varias', avisos.length === 1 && avisos[0].tipo === 'fotos'
   && /Rival Ñandú/.test(avisos[0].titulo) && /^Personajug subió/.test(avisos[0].cuerpo), JSON.stringify(avisos));

console.log(`\n${pass} ok, ${fail} fallas`);
if (fail) process.exit(1);
