// B3: permisos y comportamiento de las RPC con una base y cuentas ficticias.
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';

const db = new PGlite();
const migrations = new URL('../migrations/', import.meta.url);
const mig = (f) => readFileSync(new URL(f, migrations), 'utf8');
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
const migs = readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort();
for (const f of migs) {
  await db.exec(mig(f));
  if (f.startsWith('0001_')) await db.exec(`insert into clubes (id, nombre, slug) values ('${CLUB}', 'Club de prueba', 'hugo-jara')`);
}



// 0070 · Notificaciones push: suscripción, cola, a quién llega y secreto.
const uuid = (i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`;
const [sabado, jueves, otroClub, plantelAjeno] = [1, 2, 4, 5].map(uuid);
const actores = {
  com: [10, CLUB, true, false, []],
  prueba: [11, CLUB, true, true, [sabado]],
  jugadorSabado: [14, CLUB, false, false, [sabado]],
  jugadorJueves: [15, CLUB, false, false, [jueves]],
  ajeno: [17, otroClub, false, false, [plantelAjeno]],
  bajado: [18, CLUB, false, false, [sabado]],
};
await db.query("insert into clubes(id, nombre, slug) values ($1, 'Otro club ficticio', 'otro-club-ficticio')", [otroClub]);
for (const [id, club, nombre] of [[sabado, CLUB, 'Senior Sábado'], [jueves, CLUB, 'Senior Jueves'], [plantelAjeno, otroClub, 'Senior Sábado']]) {
  await db.query('insert into equipos(id, club_id, nombre) values ($1,$2,$3)', [id, club, nombre]);
}
for (const [nombre, [numero, club, com, prueba, equipos]] of Object.entries(actores)) {
  const user = uuid(numero + 100);
  await db.query('insert into auth.users(id) values ($1)', [user]);
  await db.query(`insert into personas(id, user_id, club_id, nombre, edita_comunicaciones, prueba_roles)
                  values ($1,$2,$3,$4,$5,$6)`, [uuid(numero), user, club, nombre, com, prueba ? ['comunicaciones'] : null]);
  for (const equipo of equipos) await db.query('insert into persona_equipos(persona_id, equipo_id) values ($1,$2)', [uuid(numero), equipo]);
}
async function como(actor, sql, params = [], rol = 'authenticated') {
  await db.exec(`set role ${rol}`);
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [actor ? uuid(actores[actor][0] + 100) : '']);
    return (await db.query(sql, params)).rows[0]?.resultado;
  } finally {
    await db.exec('reset role');
  }
}
const rpc = (actor, llamada, params) => como(actor, `select ${llamada} as resultado`, params);
const P256 = 'B' + 'x'.repeat(86);
const AUTH = 'a'.repeat(22);
const ep = (actor, n = 1) => `https://push.ejemplo.cl/${actor}/${n}`;
const suscribir = (actor, prefs = {}, n = 1) =>
  rpc(actor, 'push_guardar($1,$2,$3,$4)', [ep(actor, n), P256, AUTH, prefs]);
const SECRETO = 's'.repeat(40);
const tomar = async () => {
  await db.exec('set role anon');
  try { return (await db.query('select push_tomar($1) as r', [SECRETO])).rows[0].r; } finally { await db.exec('reset role'); }
};
const quienes = (envios) => envios.map((e) => e.endpoint.split('/')[3]).sort();

// Suscripción
for (const a of ['com', 'jugadorSabado', 'jugadorJueves', 'ajeno', 'bajado']) await suscribir(a);
await suscribir('jugadorSabado', { resultados: true, tabla: true, fotos: true, entrenamientos: true }, 2); // segundo teléfono, todo
await suscribir('jugadorJueves', { partidos: false, recordatorios: false, multas: false }); // solo comunicaciones
await assert.rejects(suscribir('prueba'), /cuentas de prueba/);
await assert.rejects(suscribir(null), /Primero entra/);
await assert.rejects(rpc('com', 'push_guardar($1,$2,$3,null)', ['http://inseguro.cl/x', P256, AUTH]), /check/);
assert.deepEqual(await rpc('jugadorJueves', 'push_mis_avisos($1)', [ep('jugadorJueves')]),
  { partidos: false, recordatorios: false, comunicaciones: true, multas: false, bajas: true, mvp: true, resultados: false, tabla: false, fotos: false, entrenamientos: false });
assert.deepEqual(await rpc('com', 'push_mis_avisos($1)', [ep('com')]),
  { partidos: true, recordatorios: true, comunicaciones: true, multas: true, bajas: true, mvp: true, resultados: false, tabla: false, fotos: false, entrenamientos: false });
// Cambiar una sola preferencia no toca las otras.
await suscribir('jugadorJueves', { tabla: true });
assert.equal((await rpc('jugadorJueves', 'push_mis_avisos($1)', [ep('jugadorJueves')])).comunicaciones, true);
await suscribir('jugadorJueves', { tabla: false });
assert.equal(await rpc('com', 'push_mis_avisos($1)', [ep('jugadorJueves')]), null);
await rpc('com', 'push_quitar($1)', [ep('jugadorJueves')]); // no es suyo: no borra
assert.equal((await db.query('select count(*)::int n from push_suscripciones')).rows[0].n, 6);
await assert.rejects(como('com', 'select * from push_suscripciones'), /permission denied/);
await assert.rejects(como('com', 'select * from push_config'), /permission denied/);
await assert.rejects(rpc('com', 'push_encolar(null,null,null,null,null,null,null,null,null)'), /permission denied/);
await assert.rejects(rpc('com', 'push_recordar_partidos()'), /permission denied/);
console.log('OK · Suscribirse, preferencias, cuentas de prueba fuera y tablas cerradas');

// Sin secreto configurado nadie puede tomar la cola.
await assert.rejects(tomar(), /No/);
await db.query('update push_config set url = $1, secreto = $2', ['https://hugojara.cl/api/push', SECRETO]);
await assert.rejects(como(null, "select push_tomar('otro') as resultado", [], 'anon'), /No/);
await assert.rejects(rpc('com', 'push_tomar($1)', [SECRETO]), /permission denied/);
assert.deepEqual(await tomar(), []);

// Aviso para todo el club y aviso del Sábado.
await db.query(`insert into avisos(club_id, equipo_id, autor_nombre, titulo, mensaje, tipo, publicado_en)
                values ($1, null, 'com', 'Asamblea', 'El lunes', 'informativo', now())`, [CLUB]);
let envios = await tomar();
assert.deepEqual(quienes(envios), ['bajado', 'com', 'jugadorJueves', 'jugadorSabado', 'jugadorSabado']);
assert.equal(envios[0].mensaje.titulo, 'Asamblea');
assert.equal(envios[0].mensaje.url, '/noticias?tab=aviso');
assert.deepEqual(await tomar(), [], 'lo tomado no se repite');
const { rows: [aviso] } = await db.query(`insert into avisos(club_id, equipo_id, autor_nombre, titulo, mensaje, tipo, publicado_en)
                values ($1, $2, 'com', 'Cambio de cancha', 'Cancha 3', 'horario', now()) returning id`, [CLUB, sabado]);
assert.deepEqual(quienes(await tomar()), ['bajado', 'jugadorSabado', 'jugadorSabado']);
await db.query('update avisos set titulo = $2 where id = $1', [aviso.id, 'Sin volver a notificar']);
assert.deepEqual(await tomar(), []);
await db.query('update avisos set version = version + 1 where id = $1', [aviso.id]);
assert.equal((await tomar()).length, 3);
console.log('OK · Avisos: club entero, por plantel, otro club fuera, preferencias y volver a notificar');

// Partidos nuevos: a mano siempre; de la liga solo si son dentro de 14 días; pasados no.
const dia = async (n) => (await db.query(`select hoy() + ${n} as d`)).rows[0].d;
const nuevo = async (rival, fecha, { liga = null, equipo = sabado } = {}) => (await db.query(
  `insert into partidos(club_id, equipo_id, rival, fecha, citacion, cancha, creado_por, liga_partido)
   values ($1,$2,$3,$4,'10:30','Cancha 2',$5,$6) returning id`, [CLUB, equipo, rival, fecha, liga ? null : uuid(10), liga])).rows[0].id;
const partido = await nuevo('Los Ficticios', await dia(4));
envios = await tomar();
assert.deepEqual(quienes(envios), ['bajado', 'jugadorSabado', 'jugadorSabado']);
assert.match(envios[0].mensaje.cuerpo, /citación 10:30 · Cancha 2/);
assert.equal(envios[0].mensaje.url, `/partidos/${partido}`);
await nuevo('Liga lejos', await dia(30), { liga: 1 });
await nuevo('Pasado', '2020-01-01');
assert.deepEqual(await tomar(), []);
const deLaLiga = await nuevo('Liga cerca', await dia(2), { liga: 2 });
assert.equal((await tomar()).length, 3);
// Recordatorios: 4 y 2 días antes, solo a quien no ha respondido (ni voy, ni duda, ni baja).
await db.query("insert into partido_respuestas(partido_id, persona_id, estado) values ($1,$2,'baja')", [partido, uuid(18)]);
await db.query("insert into partido_respuestas(partido_id, persona_id, estado) values ($1,$2,'voy')", [deLaLiga, uuid(18)]);
assert.equal((await db.query('select push_recordar_partidos() as n')).rows[0].n, 2);
envios = await tomar();
assert.deepEqual(quienes(envios), ['jugadorSabado', 'jugadorSabado', 'jugadorSabado', 'jugadorSabado']);
assert.ok(envios.some((e) => /^En 4 días juegas vs Los Ficticios/.test(e.mensaje.titulo)));
assert.ok(envios.some((e) => /^En 2 días juegas vs Liga cerca/.test(e.mensaje.titulo)));
await nuevo('Mañana', await dia(1));
await tomar();
await db.query('select push_recordar_partidos()');
assert.ok((await tomar()).some((e) => /^Mañana juegas vs Mañana y no te has inscrito/.test(e.mensaje.titulo)));
console.log('OK · Partidos nuevos (liga solo cercanos) y recordatorios 4, 2 y 1 día antes solo a quien no respondió');

// Bajas: solo al cuerpo técnico del plantel, no al que se baja, y solo partidos que vienen.
await db.query('update personas set cuerpo_tecnico = true where id = $1', [uuid(14)]);
await db.query("insert into perfiles(persona_id, posicion) values ($1, 'dt') on conflict (persona_id) do update set posicion = 'dt'", [uuid(15)]);
await db.query("insert into partido_respuestas(partido_id, persona_id, estado) values ($1,$2,'voy')", [partido, uuid(10)]);
assert.deepEqual(await tomar(), []);
await db.query("update partido_respuestas set estado = 'baja', nota = 'Viaje' where partido_id = $1 and persona_id = $2", [partido, uuid(10)]);
envios = await tomar();
assert.deepEqual(quienes(envios), ['jugadorSabado', 'jugadorSabado'], 'el DT del jueves no; el técnico del sábado sí');
assert.equal(envios[0].mensaje.titulo, 'com se bajó vs Los Ficticios');
assert.match(envios[0].mensaje.cuerpo, /Nota: Viaje$/);
await db.query("update partido_respuestas set nota = 'otra' where partido_id = $1 and persona_id = $2", [partido, uuid(10)]);
assert.deepEqual(await tomar(), []);
// El técnico que se baja no se avisa a sí mismo.
await db.query("insert into partido_respuestas(partido_id, persona_id, estado) values ($1,$2,'baja')", [partido, uuid(14)]);
assert.deepEqual(await tomar(), []);
console.log('OK · Bajas: al cuerpo técnico del plantel, menos a quien se bajó');

// Votar al jugador del partido: al abrirse (resultado + quién jugó), solo a quien puede votar.
const { rows: [jugado] } = await db.query(`insert into partidos(club_id, equipo_id, rival, fecha, liga_partido)
  values ($1,$2,'Votación ficticia', hoy() - 2, 99) returning *`, [CLUB, sabado]);
await db.query('update partidos set goles_favor = 1, goles_contra = 0 where id = $1', [jugado.id]);
envios = await tomar();
assert.deepEqual(quienes(envios), ['jugadorSabado'], 'sin quién jugó: solo el aviso opcional de resultado');
await db.query('insert into partido_jugadores(partido_id, persona_id) values ($1,$2),($1,$3)', [jugado.id, uuid(18), uuid(10)]);
envios = await tomar();
// Votan: los que jugaron (bajado, com) y el cuerpo técnico del plantel (jugadorSabado, 2 teléfonos).
assert.deepEqual(quienes(envios), ['bajado', 'com', 'jugadorSabado', 'jugadorSabado']);
assert.match(envios[0].mensaje.titulo, /^¿Quién fue el mejor vs Votación ficticia\?/);
await db.query(`insert into partido_votos(partido_id, votante_id, elegido_id) values ($1,$2,$3)`, [jugado.id, uuid(18), uuid(10)]);
await db.query("update push_cola set creado_en = now() - interval '1 day' where etiqueta = $1", ['mvp-' + jugado.id]);
await db.query('select push_recordar_partidos()');
envios = (await tomar()).filter((e) => /Todavía no votas/.test(e.mensaje.titulo));
assert.deepEqual(quienes(envios), ['com', 'jugadorSabado', 'jugadorSabado'], 'el que ya votó no recibe el recordatorio');
console.log('OK · Votar al jugador del partido: al abrirse y 2 días después, solo a quien no ha votado');

// Opcionales (apagados por defecto): solo el teléfono que los encendió.
await db.query('update partidos set goles_favor = 3, goles_contra = 1 where id = $1', [partido]);
envios = await tomar();
assert.deepEqual(quienes(envios), ['jugadorSabado']);
assert.equal(envios[0].mensaje.titulo, 'Ganamos 3-1 vs Los Ficticios');
await db.query('update partidos set goles_favor = 3, goles_contra = 2 where id = $1', [partido]);
assert.deepEqual(await tomar(), [], 'corregir el marcador no vuelve a avisar');
await db.query(`insert into tablas_posiciones(equipo_id, club_id, filas) values ($1,$2,'[{"equipo":"Jara"}]')`, [sabado, CLUB]);
assert.deepEqual(quienes(await tomar()), ['jugadorSabado']);
await db.query(`update tablas_posiciones set filas = '[{"equipo":"Otro"}]' where equipo_id = $1`, [sabado]);
assert.deepEqual(await tomar(), [], 'tabla: máximo uno cada 6 horas');
await db.query(`insert into fotos_carpetas(carpeta_id, club_id, nombre) values ('carpetaFicticia01', $1, 'x')`, [CLUB]);
await db.query(`insert into partido_fotos(partido_id, carpeta_id) values ($1, 'carpetaFicticia01')`, [partido]);
assert.match((await tomar())[0].mensaje.titulo, /^Llegaron las fotos vs Los Ficticios/);
const { rows: [ent] } = await db.query(`insert into entrenamientos(club_id, fecha, hora_inicio, lugar, cupo, multa)
  values ($1, hoy() + 3, '20:00', 'Cancha ficticia', 20, 5000) returning id`, [CLUB]);
envios = await tomar();
assert.deepEqual(quienes(envios), ['jugadorSabado']);
assert.match(envios[0].mensaje.cuerpo, /20:00 · Cancha ficticia\. Cupo 20\./);
console.log('OK · Resultado, tabla, fotos y entrenamiento: solo a quien los encendió');

// Multas: solo a quien la debe.
const { rows: [ins] } = await db.query(`insert into entrenamiento_inscritos(entrenamiento_id, persona_id, monto)
  values ($1, $2, 3000) returning id`, [ent.id, uuid(10)]);
await db.query(`insert into entrenamiento_inscritos(entrenamiento_id, invitado_nombre, invitado_por, monto) values ($1, 'Invitado ficticio', $2, 3000)`, [ent.id, uuid(18)]);
await db.query("update entrenamiento_inscritos set estado = 'baja_tarde', monto = 5000 where id = $1", [ins.id]);
envios = await tomar();
assert.deepEqual(quienes(envios), ['com']);
assert.equal(envios[0].mensaje.titulo, 'Tienes una multa de $5.000');
await db.query("update entrenamiento_inscritos set estado = 'baja_tarde', monto = 5000 where invitado_por = $1", [uuid(18)]);
assert.deepEqual(quienes(await tomar()), ['bajado']);
const { rows: [pagado] } = await db.query(`insert into entrenamiento_inscritos(entrenamiento_id, persona_id, monto, pagado)
  values ($1, $2, 3000, true) returning id`, [ent.id, uuid(14)]);
await db.query("update entrenamiento_inscritos set estado = 'baja_tarde' where id = $1", [pagado.id]);
assert.deepEqual(await tomar(), [], 'si ya había pagado, no debe multa');
console.log('OK · Multas: solo a quien la debe (o a quien anotó al invitado)');

// Boletín: solo la primera publicación de una edición del editor.
const { rows: [ed] } = await db.query(`insert into boletin_ediciones(club_id, numero, titulo) values ($1, 9, 'Especial') returning id`, [CLUB]);
await db.query("update boletin_ediciones set estado = 'publicada', publicada_en = now() where id = $1", [ed.id]);
envios = await tomar();
assert.deepEqual(quienes(envios), ['bajado', 'com', 'jugadorJueves', 'jugadorSabado', 'jugadorSabado']);
assert.equal(envios[0].mensaje.titulo, 'Salió El Jara Informa N° 9');
await db.query("update boletin_ediciones set estado = 'retirada' where id = $1", [ed.id]);
await db.query("update boletin_ediciones set estado = 'publicada' where id = $1", [ed.id]);
assert.deepEqual(await tomar(), []);
const { rows: [vieja] } = await db.query(`insert into boletin_ediciones(club_id, numero, origen) values ($1, 1, 'historica') returning id`, [CLUB]);
await db.query("update boletin_ediciones set estado = 'publicada', publicada_en = now() where id = $1", [vieja.id]);
assert.deepEqual(await tomar(), []);
console.log('OK · Boletín: avisa la primera vez, no al republicar ni al subir ediciones antiguas');

// Limpieza de teléfonos que ya no existen.
await db.exec('set role anon');
try {
  assert.equal((await db.query('select push_limpiar($1,$2) as n', [SECRETO, [ep('jugadorSabado', 2)]])).rows[0].n, 1);
  await assert.rejects(db.query('select push_limpiar($1,$2)', ['malo', [ep('com')]]), /No/);
} finally { await db.exec('reset role'); }
await db.query("update personas set estado = 'inactivo' where id = $1", [uuid(14)]);
await db.query(`insert into avisos(club_id, equipo_id, autor_nombre, titulo, mensaje, tipo, publicado_en)
                values ($1, null, 'com', 'Otro', 'x', 'informativo', now())`, [CLUB]);
assert.deepEqual(quienes(await tomar()), ['bajado', 'com', 'jugadorJueves']);
console.log('OK · Limpieza con secreto y personas inactivas fuera');
