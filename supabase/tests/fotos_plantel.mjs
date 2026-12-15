// Prueba las fotos y videos del plantel (0071 y 0074) en PGlite, con el mini programa de Apps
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
// cuenta de prueba del Senior. baja: dado de baja. socio: sin plantel.
const ids = ['cap', 'dt', 'jug', 'jug2', 'jr', 'admin', 'prueba', 'baja', 'socio'];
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
const drive = { archivos: new Map(), carpetas: new Map(), porId: new Map(), subidas: new Map(), n: 0, pedidos: 0 };
const carpetaFalsa = (nombre) => {
  const hijas = new Map();
  const idCarpeta = `CarpetaDrive${String(drive.porId.size + 1).padStart(4, '0')}`;
  const c = {
    nombre, hijas, getId: () => idCarpeta,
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
  drive.porId.set(idCarpeta, c);
  return c;
};
const unidad = carpetaFalsa('Fotos y Videos');
// La subida reanudable del Drive, de mentira: exige trozos en orden.
const respuesta = (codigo, cabeceras = {}, texto = '') => ({ getResponseCode: () => codigo, getHeaders: () => cabeceras, getContentText: () => texto });
const UrlFetchApp = {
  fetch(url, o) {
    drive.pedidos++;
    if (url.includes('uploadType=resumable') && !url.includes('upload_id=') && o.method === 'post') {
      if (o.headers.Authorization !== 'Bearer token-del-club') return respuesta(401);
      const meta = JSON.parse(o.payload);
      const id = `sesion${drive.subidas.size + 1}`;
      drive.subidas.set(id, { meta, n: Number(o.headers['X-Upload-Content-Length']), tipo: o.headers['X-Upload-Content-Type'], bytes: [] });
      return respuesta(200, { Location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${id}` });
    }
    const id = (url.match(/upload_id=(\w+)/) ?? [])[1];
    const sub = drive.subidas.get(id);
    if (!sub || o.method !== 'put') return respuesta(404);
    const rango = o.headers['Content-Range'];
    const sigue = () => respuesta(308, sub.bytes.length ? { Range: `bytes=0-${sub.bytes.length - 1}` } : {});
    if (rango === `bytes */${sub.n}`) return sigue();
    const m = rango.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
    if (!m || Number(m[1]) !== sub.bytes.length || Number(m[2]) - Number(m[1]) + 1 !== o.payload.length) return respuesta(400);
    for (const b of o.payload) sub.bytes.push(b);
    if (sub.bytes.length < sub.n) return sigue();
    const carpeta = drive.porId.get(sub.meta.parents[0]);
    const archivo = carpeta.createFile({ nombre: sub.meta.name, bytes: sub.bytes });
    return respuesta(200, {}, JSON.stringify({ id: archivo.getId(), name: sub.meta.name }));
  },
};
const cache = new Map();
const google = {
  Utilities: {
    Charset: { UTF_8: 'utf8' },
    computeHmacSha256Signature: (texto, clave) => firmados(createHmac('sha256', clave).update(texto, 'utf8').digest()),
    base64Decode: (s) => { if (!/^[A-Za-z0-9+/=]*$/.test(s)) throw new Error('base64'); return firmados(Buffer.from(s, 'base64')); },
    newBlob: (bytes, tipo, nombre) => ({ bytes, tipo, nombre, getDataAsString: () => Buffer.from(bytes.map((b) => b & 0xff)).toString('utf8') }),
    formatDate: () => '120000',
    getUuid: () => crypto.randomUUID(),
  },
  UrlFetchApp,
  ScriptApp: { getOAuthToken: () => 'token-del-club' },
  CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k) }) },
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
const script = vm.createContext({ ...google, JSON, Date, Math, String, Number });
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
  ['jug', DEL_JUNIOR, true, 'Un jugador de otro plantel (0074)'],
  ['jr', HOY, true, 'Un jugador del Junior en un partido del Senior (0074)'],
  ['socio', JUGADO, false, 'Alguien sin plantel no'],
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
ok('Otro no se apropia de la foto con esa firma', /no lo guardó/.test(r.error ?? ''), r.error);
r = await guardar('jug', JUGADO, 'ArchivoInventado123', s.firma);
ok('Una firma no sirve para otro archivo', /no lo guardó/.test(r.error ?? ''), r.error);
r = await guardar('jug', JUGADO, 'ArchivoInventado123', 'f'.repeat(64));
ok('Una firma inventada no sirve', /no lo guardó/.test(r.error ?? ''), r.error);
r = await guardar('jug', DEL_JUNIOR, s.archivo, s.firma);
ok('La firma de un partido no sirve en otro', /no lo guardó/.test(r.error ?? ''), r.error);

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
ok('Alguien de otro plantel mira y puede subir (0074)', x.puedo_subir === true && Array.isArray(x.fotos));
x = await ver('socio', JUGADO);
ok('Alguien sin plantel mira, sin poder subir', x.puedo_subir === false && x.fotos.length === 3);
x = await ver('cap', JUGADO);
ok('El capitán puede borrar cualquiera de su plantel', x.fotos.every((f) => f.puedo_borrar === true));
x = await ver('jr', JUGADO);
ok('El refuerzo solo borra la suya', x.fotos.filter((f) => f.puedo_borrar).length === 1);
ok('Cada una dice que es foto', x.fotos.every((f) => f.tipo === 'foto'));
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

console.log('\nVideos (0074)');
const MB = 1024 * 1024;
const bytesVideo = (n) => Buffer.from(Array.from({ length: n }, (_, i) => i % 251));
// Sube un video como la app: abre la subida y manda trozos de 5 MB.
function subirVideo(ticket, buf, tipo = 'video/mp4') {
  const ini = alScript({ accion: 'video', ticket, tamano: buf.length, tipo });
  if (!ini.ok) return ini;
  let desde = 0, d;
  for (let vueltas = 0; vueltas < 50; vueltas++) {
    d = alScript({ accion: 'trozo', sesion: ini.sesion, desde, trozo: buf.subarray(desde, desde + ini.trozo).toString('base64') });
    if (!d.ok || d.archivo) return d;
    desde = d.siguiente;
  }
  return d;
}
const guardarVideo = (quien, partido, archivo, firma) =>
  como(quien, `select fotos_plantel_guardar(p_partido => $1, p_archivo => $2, p_firma => $3, p_tipo => 'video') as id`, [partido, archivo, firma]);
r = await permiso('jr', JUGADO);
const tv = r.rows[0].r;
ok('El permiso dice cuántos videos quedan', tv.quedan_videos === 10, JSON.stringify(tv));
const video = bytesVideo(12 * MB + 123);
s = subirVideo(tv.ticket, video);
ok('Un video de 12 MB sube en trozos y vuelve con su firma', s.ok && s.archivo && s.firma, JSON.stringify(s));
const enDrive = drive.archivos.get(s.archivo);
ok('Queda entero en la carpeta del partido, como .mp4', enDrive && enDrive.bytes.length === video.length
   && Buffer.from(enDrive.bytes.map((b) => b & 0xff)).equals(video) && /\.mp4$/.test(enDrive.nombre)
   && /Senior Inventado vs Rival Ñandú$/.test(enDrive.carpeta), JSON.stringify({ n: enDrive?.bytes.length, nombre: enDrive?.nombre, c: enDrive?.carpeta }));
r = await guardar('jr', JUGADO, s.archivo, s.firma);
ok('La firma de un video no sirve para anotarlo como foto', /no lo guardó/.test(r.error ?? ''), r.error);
r = await guardarVideo('jr', JUGADO, s.archivo, s.firma);
ok('Un jugador de otro plantel anota su video', !r.error && r.rows[0].id, r.error);
x = await ver('jug', JUGADO);
ok('Se ve como video en el partido', x.fotos.some((f) => f.archivo_id === s.archivo && f.tipo === 'video'), JSON.stringify(x.fotos));
r = await guardarVideo('jr', JUGADO, 'ArchivoInventado123', s.firma);
ok('Una firma de video no sirve para otro archivo', /no lo guardó/.test(r.error ?? ''), r.error);

s = alScript({ accion: 'video', ticket: tv.ticket, tamano: 301 * MB, tipo: 'video/mp4' });
ok('Un video de más de 300 MB no entra', !s.ok && /demasiado/.test(s.error), JSON.stringify(s));
s = alScript({ accion: 'video', ticket: tv.ticket, tamano: 1000, tipo: 'application/pdf' });
ok('Solo formatos de video', !s.ok && /formato/.test(s.error), JSON.stringify(s));
s = alScript({ accion: 'video', ticket: tv.ticket.replace(/.$/, (c) => (c === '0' ? '1' : '0')), tamano: 1000, tipo: 'video/mp4' });
ok('Sin ticket válido no abre la subida', !s.ok && /venció/.test(s.error), JSON.stringify(s));
s = alScript({ accion: 'trozo', sesion: crypto.randomUUID(), desde: 0, trozo: 'AAAA' });
ok('Una sesión inventada no sirve', !s.ok && /venció/.test(s.error), JSON.stringify(s));

// Se corta la señal: la app pregunta hasta dónde llegó y sigue.
const ini = alScript({ accion: 'video', ticket: tv.ticket, tamano: 7 * MB, tipo: 'video/quicktime' });
const otro = bytesVideo(7 * MB);
s = alScript({ accion: 'trozo', sesion: ini.sesion, desde: 0, trozo: otro.subarray(0, 5 * MB).toString('base64') });
ok('Tras el primer trozo pide seguir desde 5 MB', s.ok && s.siguiente === 5 * MB, JSON.stringify(s));
s = alScript({ accion: 'estado', sesion: ini.sesion });
ok('Preguntar el estado dice lo mismo', s.ok && s.siguiente === 5 * MB, JSON.stringify(s));
s = alScript({ accion: 'trozo', sesion: ini.sesion, desde: 5 * MB, trozo: otro.subarray(5 * MB, 5 * MB + 1000).toString('base64') });
ok('Un trozo a medias que no es el último se rechaza', !s.ok, JSON.stringify(s));
s = alScript({ accion: 'trozo', sesion: ini.sesion, desde: 5 * MB, trozo: otro.subarray(5 * MB).toString('base64') });
ok('El último trozo termina el video (.mov)', s.ok && s.archivo && /\.mov$/.test(drive.archivos.get(s.archivo).nombre), JSON.stringify(s));
s = alScript({ accion: 'trozo', sesion: ini.sesion, desde: 0, trozo: 'AAAA' });
ok('La sesión ya terminada no recibe más', !s.ok && /venció/.test(s.error), JSON.stringify(s));

console.log('\nTope y aviso');
await db.exec(`create or replace function public.fotos_plantel_tope() returns int language sql immutable as $$ select 2 $$`);
r = await permiso('dt', JUGADO);
ok('Con el tope, quedan las justas', r.rows[0]?.r.quedan === 1, JSON.stringify(r));
const p2 = r.rows[0].r;
const z = subirFoto(p2.ticket);
r = await guardar('dt', JUGADO, z.archivo, z.firma);
ok('Se anota hasta el tope', !r.error, r.error);
r = await permiso('dt', JUGADO);
ok('Pasado el tope de fotos, el permiso dice que no quedan fotos (pero sí videos)', r.rows[0]?.r.quedan === 0 && r.rows[0]?.r.quedan_videos === 10, r.error ?? JSON.stringify(r.rows[0]?.r));
const z2 = subirFoto(p2.ticket);
r = await guardar('dt', JUGADO, z2.archivo, z2.firma);
ok('Ni deja anotar otra foto con un ticket viejo', /máximo/.test(r.error ?? ''), r.error);
await db.exec(`create or replace function public.fotos_plantel_tope_videos() returns int language sql immutable as $$ select 1 $$`);
r = await permiso('jr', JUGADO);
ok('Con fotos libres y videos en el tope, igual da permiso', r.rows[0]?.r.quedan_videos === 0 && r.rows[0]?.r.quedan > 0, r.error ?? JSON.stringify(r.rows[0]?.r));
const v2 = subirVideo(r.rows[0].r.ticket, bytesVideo(1000));
r = await guardarVideo('jr', JUGADO, v2.archivo, v2.firma);
ok('Pasado el tope de videos no anota otro', /1 videos de este partido/.test(r.error ?? ''), r.error);
await db.exec(`create or replace function public.fotos_plantel_tope_videos() returns int language sql immutable as $$ select 0 $$`);
r = await permiso('dt', JUGADO);
ok('Con fotos y videos en el tope no da permiso', /máximo de fotos y videos/.test(r.error ?? ''), r.error);
const avisos = (await db.query(`select tipo, titulo, cuerpo, etiqueta from push_cola where etiqueta like 'fotos-plantel-%'`)).rows;
ok('Un solo aviso de fotos por partido aunque suban varias', avisos.length === 1 && avisos[0].tipo === 'fotos'
   && /Rival Ñandú/.test(avisos[0].titulo) && /^Personajug subió/.test(avisos[0].cuerpo), JSON.stringify(avisos));

console.log(`\n${pass} ok, ${fail} fallas`);
if (fail) process.exit(1);
