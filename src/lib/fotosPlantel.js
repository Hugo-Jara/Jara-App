// Fotos del plantel en cada partido (migración 0071): las suben los jugadores
// y el cuerpo técnico. No pasan por Supabase: el teléfono achica la foto y la
// manda al mini programa de Apps Script del club, que la guarda en el Drive
// del club (unidad "Fotos y Videos"). La base solo anota qué foto es de qué
// partido, con un ticket firmado (ver la migración).
//
// Se muestran desde el Drive, igual que las fotos de la liga.
import { useCallback, useEffect, useState } from 'react';
import { esDemo, llamar } from './supabase.js';
import { aJpeg, esFoto } from './fiesta.js';

const LADO = 2048; // unos 300-900 KB por foto
export const TOPE = 60; // igual que fotos_plantel_tope() en la base

const filaAFoto = (f) => ({
  id: f.id, archivoId: f.archivo_id, ancho: f.ancho, alto: f.alto, creadoEn: f.creado_en,
  personaId: f.persona_id, nombre: f.nombre, puedoBorrar: !!f.puedo_borrar,
});

// Achica la foto a JPEG (sin recortar) y devuelve también su tamaño.
async function preparar(archivo) {
  const bmp = await createImageBitmap(archivo, { imageOrientation: 'from-image' }).catch(() => null)
    ?? await createImageBitmap(archivo).catch(() => { throw new Error('no pudimos abrir esa foto (prueba con una JPG o PNG)'); });
  try {
    const k = Math.min(1, LADO / Math.max(bmp.width, bmp.height));
    const blob = await aJpeg(bmp, bmp.width, bmp.height, LADO, 0.82);
    return { blob, ancho: Math.round(bmp.width * k), alto: Math.round(bmp.height * k) };
  } finally { bmp.close?.(); }
}

const aBase64 = (blob) => new Promise((ok, mal) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1] ?? '');
  r.onerror = () => mal(new Error('no pudimos leer la foto'));
  r.readAsDataURL(blob);
});

// Al mini programa: cuerpo en texto plano para que el navegador no pida
// permiso previo (CORS). Apps Script responde por una redirección que fetch sigue.
async function alDrive(url, cuerpo) {
  let r;
  try { r = await fetch(url, { method: 'POST', body: JSON.stringify(cuerpo), redirect: 'follow' }); }
  catch { throw new Error('no se pudo subir. Revisa tu señal e intenta de nuevo'); }
  let d = null;
  try { d = await r.json(); } catch { /* respuesta rara */ }
  if (!r.ok || !d) throw new Error('el Drive del club no respondió. Intenta de nuevo en un rato');
  if (!d.ok) throw new Error(String(d.error || 'el Drive del club no la aceptó').replace(/\.$/, ''));
  return d;
}

// --- Demostración (sin base): todo en memoria. ------------------------------
const DEMO = new Map(); // partidoId → fotos
const demoFotos = (id) => DEMO.get(id) ?? [];

export async function leerFotosPlantel(partidoId) {
  if (esDemo) return { puedoSubir: true, fotos: demoFotos(partidoId).map((f) => ({ ...f })) };
  const r = await llamar('fotos_plantel_de_partido', { p_partido: partidoId });
  return { puedoSubir: !!r.puedo_subir, fotos: (r.fotos ?? []).map(filaAFoto) };
}

// Revisa la lista antes de subir: solo fotos.
export function revisarFotos(archivos) {
  const ok = [], fuera = [];
  for (const a of archivos) {
    if (esFoto(a)) ok.push(a);
    else fuera.push({ nombre: a.name, motivo: 'no es una foto (los videos no se suben acá)' });
  }
  return { ok, fuera };
}

// Sube varias, de a una, y va avisando. Devuelve las que fallaron.
export async function subirFotosPlantel(partidoId, persona, archivos, avance) {
  const fallados = [];
  let permiso = null, pedido = 0;
  const pedirPermiso = async () => {
    permiso = esDemo ? { url: 'demo', ticket: 'demo', quedan: TOPE - demoFotos(partidoId).filter((f) => f.personaId === persona.id).length }
                     : await llamar('fotos_plantel_permiso', { p_partido: partidoId });
    pedido = Date.now();
  };
  for (let i = 0; i < archivos.length; i++) {
    avance?.(i, archivos.length);
    try {
      // El ticket vale 2 horas: se pide de nuevo cada hora por si acaso.
      if (!permiso || Date.now() - pedido > 60 * 60 * 1000) await pedirPermiso();
      const { blob, ancho, alto } = await preparar(archivos[i]);
      if (esDemo) {
        if (permiso.quedan-- <= 0) throw new Error(`ya subiste ${TOPE} fotos de este partido, que es el máximo`);
        await new Promise((r) => setTimeout(r, 400));
        const url = URL.createObjectURL(blob);
        DEMO.set(partidoId, [...demoFotos(partidoId), { id: url, archivoId: url, ancho, alto, creadoEn: new Date().toISOString(),
          personaId: persona.id, nombre: persona.nombre, puedoBorrar: true }]);
        continue;
      }
      const d = await alDrive(permiso.url, { accion: 'subir', ticket: permiso.ticket, foto: await aBase64(blob) });
      await llamar('fotos_plantel_guardar', { p_partido: partidoId, p_archivo: d.archivo, p_firma: d.firma, p_ancho: ancho, p_alto: alto });
    } catch (x) {
      const motivo = String(x.message || 'no se pudo subir').replace(/^./, (c) => c.toLowerCase());
      fallados.push({ nombre: archivos[i].name, motivo });
      // Sin permiso, sin Drive conectado o en el tope: no tiene sentido seguir.
      if (/máximo|solo suben|conectado|nómina|desde el día/i.test(motivo)) {
        archivos.slice(i + 1).forEach((a) => fallados.push({ nombre: a.name, motivo }));
        break;
      }
    }
  }
  avance?.(archivos.length, archivos.length);
  return fallados;
}

export async function borrarFotoPlantel(partidoId, foto) {
  if (esDemo) {
    DEMO.set(partidoId, demoFotos(partidoId).filter((f) => f.id !== foto.id));
    return;
  }
  const r = await llamar('fotos_plantel_borrar', { p_id: foto.id });
  // A la papelera del Drive. Si falla, la foto igual ya no se ve en la app.
  if (r?.url) alDrive(r.url, { accion: 'borrar', archivo: r.archivo, firma: r.firma }).catch(() => {});
}

export function useFotosPlantel(partidoId, activo) {
  const [estado, setEstado] = useState({ cargando: true, error: '', datos: null });
  const recargar = useCallback(async () => {
    try { setEstado({ cargando: false, error: '', datos: await leerFotosPlantel(partidoId) }); }
    catch (x) { setEstado((e) => ({ ...e, cargando: false, error: x.message })); }
  }, [partidoId]);
  useEffect(() => {
    setEstado({ cargando: true, error: '', datos: null });
    if (activo) recargar();
  }, [recargar, activo]);
  return { ...estado, recargar };
}
