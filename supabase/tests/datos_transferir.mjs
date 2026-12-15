// Prueba los datos para transferir de cada compra (0075): quién los pone, quién
// los ve y qué se revisa. PGlite, con todas las migraciones en orden.
//   npm run test:transferir (también corre con npm run test:db)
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
console.log(`Migraciones 0001 a ${migs.at(-1).slice(0, 4)}, aplicadas en orden`);

// hacienda: ministro de Hacienda. admin: administrador. socio y socio2: socios.
// vecompras: ve todas las compras. teso: tesorero de plantel. prueba: cuenta de prueba.
const ids = ['hacienda', 'admin', 'socio', 'socio2', 'vecompras', 'teso', 'prueba'];
const U = Object.fromEntries(ids.map((k, i) => [k, `00000000-0000-0000-0000-0000000003${(0xa1 + i).toString(16)}`]));
const PER = Object.fromEntries(ids.map((k, i) => [k, `20000000-0000-0000-0000-0000000003${(0xa1 + i).toString(16)}`]));
const PLANTEL = '40000000-0000-0000-0000-000000000031';
const AREA = '30000000-0000-0000-0000-000000000031';
await db.exec(`
  insert into auth.users (id, email) values ${ids.map((k) => `('${U[k]}', '${k}@correo.cl')`).join(', ')};
  insert into equipos (id, club_id, nombre, orden) values ('${PLANTEL}', '${CLUB}', 'Plantel Inventado', 1);
  insert into personas (id, club_id, nombre, user_id) values
    ${ids.filter((k) => k !== 'prueba').map((k) => `('${PER[k]}', '${CLUB}', 'Persona ${k} Inventada', '${U[k]}')`).join(', ')};
  insert into personas (id, club_id, nombre, user_id, prueba_roles) values
    ('${PER.prueba}', '${CLUB}', 'Cuenta de Prueba Inventada', '${U.prueba}', array['socio', 'hacienda']);
  update personas set es_admin = true where id = '${PER.admin}';
  update personas set ve_compras = true where id = '${PER.vecompras}';
  update personas set ve_comprobantes = true where id = '${PER.teso}';
  insert into persona_equipos (persona_id, equipo_id, rol) values ('${PER.teso}', '${PLANTEL}', 'tesorero');
  insert into areas (id, club_id, nombre, aprueba_compras) values ('${AREA}', '${CLUB}', 'Hacienda', true);
  insert into persona_areas (persona_id, area_id, rol) values ('${PER.hacienda}', '${AREA}', 'ministro');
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
const obj = (nombre) => db.query(`insert into storage.objects (bucket_id, name, metadata) values ('pedidos', $1, $2::jsonb)`,
                                 [nombre, JSON.stringify({ mimetype: 'application/pdf', size: 1000 })]);
const dv = (num) => {
  let s = 0, m = 2;
  for (const d of String(num).split('').reverse()) { s += Number(d) * m; m = m === 7 ? 2 : m + 1; }
  const r = 11 - (s % 11);
  return r === 11 ? '0' : r === 10 ? 'K' : String(r);
};
const RUT_EMPRESA = `76.123.456-${dv('76123456')}`;
const RUT_PERSONA = `12345678-${dv('12345678')}`;
const RUT_MALO = `12.345.678-${dv('12345678') === '1' ? '2' : '1'}`;

await db.query(`update topicos set activo = true where slug in ('veinte_anos', 'fondo')`);
const carpeta = async (slug) => (await db.query(`select carpeta from pedidos where topico = $1 and abierto`, [slug])).rows[0].carpeta;
const carpetaV = await carpeta('veinte_anos');
const carpetaF = await carpeta('fondo');
await obj(`${carpetaV}/cot.pdf`);
await obj(`${carpetaF}/cot.pdf`);
const token = (await db.query(`select token_envio from topicos where slug = 'veinte_anos'`)).rows[0].token_envio;

const cuenta = (o = {}) => JSON.stringify({
  titular: 'Comercial Inventada SpA', rut: RUT_EMPRESA, banco: 'Banco Inventado', tipo: 'corriente',
  numero: '00-123-45678-9', correo: 'Pagos@Inventada.cl', ...o,
});
const pedir = (quien, topico, c = null, que = 'Petos nuevos') => como(quien,
  `select compra_agregar($1, $2, 15000, $3, 'cot.pdf', null, null, null, $4::jsonb) as id`,
  [topico, que, `${topico === 'fondo' ? carpetaF : carpetaV}/cot.pdf`, c]);
const compras = async (quien) => { const x = await como(quien, 'select compras_ver() as c'); return x.error ? { error: x.error } : x.rows[0].c; };
const itemDe = async (quien, id) => (await compras(quien)).items?.find((i) => i.id === id);
const guardar = (quien, id, c) => como(quien, `select compra_cuenta_guardar($1, $2::jsonb)`, [id, c]);

console.log('\nPedir con datos para transferir');
let r = await pedir('socio', 'veinte_anos', cuenta());
const petos = r.rows[0]?.id;
ok('Un socio pide una compra con los datos de la cuenta del proveedor', !!petos, r.error);
let x = await db.query(`select * from compra_cuentas where item_id = $1`, [petos]);
ok('Se guardan ordenados: RUT sin puntos, número solo dígitos, correo en minúscula',
   x.rows[0]?.rut === RUT_EMPRESA.replace(/\./g, '') && x.rows[0].numero === '00123456789' && x.rows[0].correo === 'pagos@inventada.cl'
   && x.rows[0].actualizado_por === PER.socio, JSON.stringify(x.rows[0]));
r = await pedir('socio', 'fondo', cuenta({ titular: 'Persona Inventada', rut: RUT_PERSONA, tipo: 'rut', numero: '12345678', correo: '' }), 'Balones');
const balones = r.rows[0]?.id;
ok('…también en el Fondo, y el correo es opcional', !!balones && (await db.query(`select correo from compra_cuentas where item_id = $1`, [balones])).rows[0]?.correo === null, r.error);
r = await pedir('socio2', 'veinte_anos', null, 'Hielo');
const hielo = r.rows[0]?.id;
ok('Pedir sin datos para transferir sigue funcionando', !!hielo && (await db.query(`select 1 from compra_cuentas where item_id = $1`, [hielo])).rows.length === 0, r.error);
r = await pedir('socio2', 'veinte_anos', JSON.stringify({ titular: ' ', rut: '', banco: '', tipo: '', numero: '', correo: '' }), 'Vasos');
ok('…y con todos los campos vacíos tampoco guarda nada', !!r.rows[0]?.id && (await db.query(`select 1 from compra_cuentas where item_id = $1`, [r.rows[0]?.id])).rows.length === 0, r.error);
r = await como('socio', `select compra_agregar('veinte_anos', 'Conos', 15000, $1, 'cot.pdf') as id`, [`${carpetaV}/cot.pdf`]);
ok('La llamada vieja, sin el parámetro nuevo, sigue sirviendo', !!r.rows[0]?.id, r.error);

console.log('\nLo que se revisa');
const antes = (await db.query(`select count(*)::int n from pedido_items`)).rows[0].n;
for (const [caso, c, re] of [
  ['sin titular', cuenta({ titular: '' }), /falta el nombre/],
  ['RUT con dígito verificador malo', cuenta({ rut: RUT_MALO }), /dígito verificador/],
  ['sin RUT', cuenta({ rut: '' }), /falta el RUT/],
  ['sin banco', cuenta({ banco: '' }), /falta el banco/],
  ['tipo de cuenta inventado', cuenta({ tipo: 'bitcoin' }), /tipo de cuenta/],
  ['número con letras', cuenta({ numero: '12AB34' }), /solo números/],
  ['número muy corto', cuenta({ numero: '12' }), /no parece válido/],
  ['correo malo', cuenta({ correo: 'pagos-arroba' }), /correo no parece válido/],
]) {
  r = await pedir('socio', 'veinte_anos', c, 'Algo');
  ok(`Se rechaza: ${caso}`, re.test(r.error ?? ''), r.error);
}
ok('…y no queda ninguna compra a medias', (await db.query(`select count(*)::int n from pedido_items`)).rows[0].n === antes);

console.log('\nQuién los ve');
let it = await itemDe('socio', petos);
ok('Quien pidió la compra ve sus datos', it?.cuenta?.numero === '00123456789' && it.con_cuenta === true, JSON.stringify(it));
it = await itemDe('hacienda', petos);
ok('Hacienda los ve', it?.cuenta?.titular === 'Comercial Inventada SpA', JSON.stringify(it));
it = await itemDe('admin', balones);
ok('Un administrador los ve', it?.cuenta?.tipo === 'rut', JSON.stringify(it));
it = await itemDe('vecompras', petos);
ok('Quien solo ve todas las compras sabe que hay datos, pero no los ve', it && it.con_cuenta === true && it.cuenta === null, JSON.stringify(it));
it = await itemDe('teso', petos);
ok('Un tesorero de plantel con ve_comprobantes no ve la compra ajena', it === undefined, JSON.stringify(it));
ok('Otro socio no ve la compra', (await itemDe('socio2', petos)) === undefined);
r = await como('prueba', `select prueba_ver_como('hacienda')`);
it = await itemDe('prueba', petos);
ok('Una cuenta de prueba como Hacienda ve la compra, pero no los datos', !r.error && it && it.con_cuenta && it.cuenta === null, r.error ?? JSON.stringify(it));
r = await como('socio', `select * from compra_cuentas`);
ok('Nadie lee la tabla directo', /permission denied/.test(r.error ?? ''), r.error);
r = await anon(`select * from compra_cuentas`);
ok('…ni sin cuenta', /permission denied/.test(r.error ?? ''), r.error);
r = await como('socio', `select compra_cuenta_de($1)`, [petos]);
ok('…ni con la función interna', /permission denied/.test(r.error ?? ''), r.error);
r = await como('socio', `select compra_cuenta_poner($1, $2::jsonb, 'hacienda', null)`, [hielo, cuenta()]);
ok('…ni se escribe con la función interna', /permission denied/.test(r.error ?? ''), r.error);

console.log('\nCambiar los datos');
r = await guardar('socio', hielo, cuenta());
ok('Un socio no pone datos en una compra ajena', /Solo quien pidió la compra o Hacienda/.test(r.error ?? ''), r.error);
r = await guardar('vecompras', hielo, cuenta());
ok('…ni quien solo ve todas', /Solo quien pidió la compra o Hacienda/.test(r.error ?? ''), r.error);
r = await guardar('prueba', hielo, cuenta());
ok('…ni una cuenta de prueba como Hacienda', /Solo quien pidió la compra o Hacienda/.test(r.error ?? ''), r.error);
r = await anon(`select compra_cuenta_guardar($1, $2::jsonb)`, [hielo, cuenta()]);
ok('…ni alguien sin cuenta', /permission denied/.test(r.error ?? ''), r.error);
r = await guardar('socio2', hielo, cuenta({ titular: 'Proveedor de Hielo Inventado' }));
ok('Quien pidió la compra agrega los datos después', !r.error && (await itemDe('socio2', hielo))?.cuenta?.titular === 'Proveedor de Hielo Inventado', r.error);
r = await guardar('socio2', hielo, cuenta({ banco: 'Otro Banco Inventado' }));
ok('…y los cambia', !r.error && (await itemDe('socio2', hielo))?.cuenta?.banco === 'Otro Banco Inventado', r.error);
x = await db.query(`select comentario, por, persona_id from pedido_item_eventos where item_id = $1 order by id`, [hielo]);
ok('Cada cambio queda en el historial, sin los datos', x.rows.slice(-2).map((e) => e.comentario).join() === 'Datos para transferir agregados,Datos para transferir cambiados'
   && x.rows.at(-1).persona_id === PER.socio2 && !JSON.stringify(x.rows).includes('Banco'), JSON.stringify(x.rows));
r = await guardar('socio2', hielo, cuenta({ rut: RUT_MALO }));
ok('Al cambiar también se revisa el RUT', /dígito verificador/.test(r.error ?? ''), r.error);
r = await como('hacienda', `select compra_revisar($1, 'aprobar')`, [hielo]);
r = await guardar('socio2', hielo, cuenta({ numero: '987654321' }));
ok('Con la compra aprobada (aún sin plata) todavía los cambia', !r.error, r.error);
r = await como('hacienda', `select compra_revisar($1, 'entregar')`, [hielo]);
r = await guardar('socio2', hielo, cuenta({ numero: '11111111' }));
ok('Con la plata entregada ya no los cambia quien pidió', /ya se entregó/.test(r.error ?? ''), r.error);
r = await guardar('hacienda', hielo, cuenta({ numero: '11111111' }));
x = await db.query(`select por, persona_id from pedido_item_eventos where item_id = $1 order by id desc limit 1`, [hielo]);
ok('Hacienda sí, y queda anotado como Hacienda', !r.error && (await itemDe('hacienda', hielo))?.cuenta?.numero === '11111111'
   && x.rows[0].por === 'hacienda' && x.rows[0].persona_id === PER.hacienda, r.error ?? JSON.stringify(x.rows));
r = await guardar('socio', petos, null);
ok('Quien pidió la compra puede borrarlos', !r.error && (await itemDe('socio', petos))?.con_cuenta === false, r.error);
r = await guardar('socio', '00000000-0000-0000-0000-000000000000', cuenta());
ok('Una compra que no existe no recibe datos', /no existe/.test(r.error ?? ''), r.error);

console.log('\nLink público sin cuenta');
const enviar = (c) => anon(`select topico_enviar($1, 'Visita Inventada', 'Bolsas', 9000, $2, 'cot.pdf', null, null, null, $3::jsonb)`,
                           [token, `${carpetaV}/cot.pdf`, c]);
r = await enviar(cuenta({ titular: 'Bolsas Inventadas Ltda.' }));
x = await db.query(`select c.titular, c.actualizado_por from compra_cuentas c join pedido_items i on i.id = c.item_id where i.que = 'Bolsas'`);
ok('Sin cuenta también se mandan los datos', !r.error && x.rows[0]?.titular === 'Bolsas Inventadas Ltda.' && x.rows[0].actualizado_por === null, r.error);
r = await enviar(cuenta({ numero: 'abc' }));
ok('…y se revisan igual', /solo números/.test(r.error ?? ''), r.error);
r = await anon(`select topico_enviar($1, 'Visita Inventada', 'Cinta', 9000, $2, 'cot.pdf')`, [token, `${carpetaV}/cot.pdf`]);
ok('El link sin los datos sigue funcionando (teléfonos con la app vieja)', !r.error, r.error);
const bolsas = (await db.query(`select id from pedido_items where que = 'Bolsas'`)).rows[0].id;
it = await itemDe('hacienda', bolsas);
ok('Hacienda ve los datos de lo enviado con el link', it?.cuenta?.titular === 'Bolsas Inventadas Ltda.', JSON.stringify(it));

console.log('\nComentario de quien pide');
r = await como('socio', `select compra_agregar('veinte_anos', 'Malla', 15000, $1, 'cot.pdf', null, null, null, null, $2) as id`,
               [`${carpetaV}/cot.pdf`, '  Pagar antes del viernes,\n por favor  ']);
const malla = r.rows[0]?.id;
it = await itemDe('socio', malla);
ok('Un socio deja un comentario al pedir, ordenado', !r.error && it?.nota === 'Pagar antes del viernes, por favor', r.error ?? JSON.stringify(it));
ok('…y Hacienda lo ve', (await itemDe('hacienda', malla))?.nota === 'Pagar antes del viernes, por favor');
ok('…y quien ve todas también', (await itemDe('vecompras', malla))?.nota === 'Pagar antes del viernes, por favor');
r = await como('socio', `select compra_agregar('veinte_anos', 'Malla', 15000, $1, 'cot.pdf', null, null, null, null, $2) as id`,
               [`${carpetaV}/cot.pdf`, 'x'.repeat(201)]);
ok('Más de 200 caracteres se rechaza', /hasta 200 caracteres/.test(r.error ?? ''), r.error);
await como('hacienda', `select compra_revisar($1, 'devolver', 'Falta algo')`, [malla]);
r = await como('socio', `select compra_corregir($1, 'Malla', 15000, $2, 'cot.pdf')`, [malla, `${carpetaV}/cot.pdf`]);
ok('Corregir sin el comentario lo deja como estaba', !r.error && (await itemDe('socio', malla))?.nota === 'Pagar antes del viernes, por favor', r.error);
await como('hacienda', `select compra_revisar($1, 'devolver', 'Falta algo')`, [malla]);
r = await como('socio', `select compra_corregir($1, 'Malla', 15000, $2, 'cot.pdf', null, null, null, 'Ya no hay apuro')`, [malla, `${carpetaV}/cot.pdf`]);
ok('Al corregir se cambia', !r.error && (await itemDe('socio', malla))?.nota === 'Ya no hay apuro', r.error);
await como('hacienda', `select compra_revisar($1, 'devolver', 'Falta algo')`, [malla]);
r = await como('socio', `select compra_corregir($1, 'Malla', 15000, $2, 'cot.pdf', null, null, null, '')`, [malla, `${carpetaV}/cot.pdf`]);
ok('…y vacío lo borra', !r.error && (await itemDe('socio', malla))?.nota === null, r.error);
r = await anon(`select topico_enviar($1, 'Visita Inventada', 'Globos', 9000, $2, 'cot.pdf', null, null, null, null, 'Comentario del link')`,
               [token, `${carpetaV}/cot.pdf`]);
x = await db.query(`select nota from pedido_items where que = 'Globos'`);
ok('Con el link público también se deja', !r.error && x.rows[0]?.nota === 'Comentario del link', r.error);

console.log(`\n${pass} pruebas pasaron, ${fail} fallaron.`);
process.exit(fail ? 1 : 0);
