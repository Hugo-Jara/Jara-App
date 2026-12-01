// Direcciones firmadas que duran una semana y quedan guardadas en el teléfono.
//
// Supabase cobra cada vez que alguien baja una foto. Antes cada dirección
// firmada duraba una hora: al volver a abrir la app la dirección era otra, el
// navegador no la reconocía y bajaba la foto de nuevo. Con la misma dirección
// durante una semana, el navegador la saca de su propia memoria (caché).
import { supabase } from './supabase.js';

const DURACION = 7 * 24 * 60 * 60; // segundos
const MARGEN = 12 * 60 * 60 * 1000; // se renueva medio día antes de vencer
const CLAVE = 'jara-urls-firmadas-v1';
const memoria = new Map(); // `${bucket}/${ruta}` → { url, vence }
let leido = false;

function leer() {
  leido = true;
  try {
    const guardadas = JSON.parse(localStorage.getItem(CLAVE) || '{}');
    for (const [k, v] of Object.entries(guardadas)) if (v?.url && v.vence > Date.now() + MARGEN) memoria.set(k, v);
  } catch { /* sin memoria del teléfono igual funciona */ }
}

function guardar() {
  try {
    const vigentes = {};
    for (const [k, v] of memoria) if (v.vence > Date.now() + MARGEN) vigentes[k] = v;
    localStorage.setItem(CLAVE, JSON.stringify(vigentes));
  } catch { /* sin memoria del teléfono igual funciona */ }
}

const vigente = (k) => memoria.get(k)?.vence > Date.now() + MARGEN;

// Devuelve { ruta: url } con las que se pudieron firmar.
export async function urlsFirmadas(bucket, rutas) {
  if (!leido) leer();
  const lista = [...new Set(rutas.filter(Boolean))];
  const faltan = lista.filter((r) => !vigente(`${bucket}/${r}`));
  if (faltan.length) {
    const almacen = supabase.storage.from(bucket);
    const vence = Date.now() + DURACION * 1000;
    for (let i = 0; i < faltan.length; i += 100) {
      const tanda = faltan.slice(i, i + 100);
      const firmadas = almacen.createSignedUrls && tanda.length > 1
        ? ((await almacen.createSignedUrls(tanda, DURACION)).data ?? []).map((d) => d?.signedUrl)
        : await Promise.all(tanda.map(async (r) => (await almacen.createSignedUrl(r, DURACION)).data?.signedUrl));
      tanda.forEach((r, j) => { if (firmadas[j]) memoria.set(`${bucket}/${r}`, { url: firmadas[j], vence }); });
    }
    guardar();
  }
  return Object.fromEntries(lista.map((r) => [r, memoria.get(`${bucket}/${r}`)?.url]).filter(([, u]) => u));
}

export async function urlFirmada(bucket, ruta) {
  return (await urlsFirmadas(bucket, [ruta]))[ruta] ?? null;
}

// Cuánto tiempo puede guardar el navegador lo que se sube de ahora en adelante.
export const CACHE_UNA_SEMANA = String(DURACION);
