// Inscripción de equipos a la Copa Jarita (migración 0069).
//   - /copa: página pública, sin cuenta. Un delegado inscribe a su equipo
//     completo (entre el mínimo y el máximo de jugadores, él incluido).
//   - /copa/equipo/<código>: el link del delegado para ver y corregir su lista.
//   - /organizar-copa: dentro de la app, para quienes organizan.
// Para apagar la tarjeta de Inicio: MOSTRAR_COPA = false.
import { useCallback, useEffect, useState } from 'react';
import { esDemo, llamar } from './supabase.js';
import { crearXlsx } from './xlsx.js';

export const COPA = 'jarita-2026';
export const MOSTRAR_COPA = true;
export const AÑO_CLUB = 2006; // el Jara cumple 20 años en 2026

// --- RUT ---------------------------------------------------------------------
export function rutNormal(texto) {
  const limpio = String(texto ?? '').toUpperCase().replace(/[^0-9K]/g, '');
  if (limpio.length < 8 || limpio.length > 9) return null;
  const num = limpio.slice(0, -1).replace(/^0+/, '');
  const dv = limpio.slice(-1);
  if (!/^\d{7,8}$/.test(num)) return null;
  return dv === digitoVerificador(num) ? `${num}-${dv}` : null;
}
export function digitoVerificador(num) {
  let s = 0, m = 2;
  for (const d of String(num).split('').reverse()) { s += Number(d) * m; m = m === 7 ? 2 : m + 1; }
  const r = 11 - (s % 11);
  return r === 11 ? '0' : r === 10 ? 'K' : String(r);
}
// 12.345.678-5, para mostrar.
export const rutBonito = (rut) => {
  const [num, dv] = String(rut ?? '').split('-');
  return num ? `${num.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${dv}` : '';
};

export const ESTADOS = { pendiente: 'Por revisar', aprobado: 'Aprobado', rechazado: 'Rechazado' };

export const jugadorVacio = (delegado = false) => ({ apellido: '', nombre: '', rut: '', anio: '', delegado });
export const equipoVacio = () => ({ nombre: '', camiseta: '', telefono: '', jugadores: [jugadorVacio(true)] });

// Revisa el formulario antes de mandarlo. Devuelve { general, campos } con los
// errores (vacío si está todo bien). La base vuelve a revisar todo igual.
export function revisarEquipo(e, min, max) {
  const campos = {};
  if ((e.nombre ?? '').trim().length < 2) campos.nombre = 'Escribe el nombre del equipo.';
  if ((e.camiseta ?? '').trim().length < 2) campos.camiseta = 'Escribe el color de la camiseta.';
  const digitos = String(e.telefono ?? '').replace(/\D/g, '');
  if (digitos.length < 8 || digitos.length > 12) campos.telefono = 'Escribe tu celular, por ejemplo +56 9 1234 5678.';
  const vistos = new Map();
  e.jugadores.forEach((j, i) => {
    if (!j.nombre.trim()) campos[`j${i}-nombre`] = 'Falta el nombre.';
    if (!j.apellido.trim()) campos[`j${i}-apellido`] = 'Falta el apellido.';
    const r = rutNormal(j.rut);
    if (!j.rut.trim()) campos[`j${i}-rut`] = 'Falta el RUT.';
    else if (!r) campos[`j${i}-rut`] = 'Este RUT no es válido. Revisa los números y el dígito verificador.';
    else if (vistos.has(r)) campos[`j${i}-rut`] = `Este RUT ya está en el jugador ${vistos.get(r) + 1}.`;
    else vistos.set(r, i);
  });
  let general = '';
  if (e.jugadores.length < min) {
    const n = min - e.jugadores.length;
    general = `${n === 1 ? 'Falta 1' : `Faltan ${n}`} para el mínimo de ${min} jugadores (contándote a ti).`;
  }
  else if (e.jugadores.length > max) general = `El máximo es ${max} jugadores.`;
  else if (Object.keys(campos).length) general = 'Revisa los datos marcados en rojo.';
  return { general, campos };
}

const paraEnviar = (e) => ({
  nombre: e.nombre.trim(), camiseta: e.camiseta.trim(), telefono: e.telefono.trim(),
  jugadores: e.jugadores.map((j) => ({
    apellido: j.apellido.trim(), nombre: j.nombre.trim(), rut: rutNormal(j.rut) ?? j.rut,
    anio: j.anio === '' ? null : Number(j.anio), delegado: !!j.delegado })),
});

// Lo que llega de la base, listo para el formulario.
export const aFormulario = (eq) => ({
  nombre: eq.nombre, camiseta: eq.camiseta, telefono: eq.telefono ?? '',
  jugadores: eq.jugadores.map((j) => ({ apellido: j.apellido, nombre: j.nombre, rut: rutBonito(j.rut),
    anio: j.anio ?? '', delegado: j.delegado })),
});

// --- Recordar en este teléfono ------------------------------------------------
// El borrador del formulario y el link del equipo inscrito (así el delegado
// encuentra su equipo aunque pierda el link).
const leer = (k) => { try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; } };
const guardar = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin espacio */ } };
export const borrador = { leer: () => leer(`copa-borrador-${COPA}`), guardar: (v) => guardar(`copa-borrador-${COPA}`, v) };
export const miLink = { leer: () => leer(`copa-mi-equipo-${COPA}`), guardar: (v) => guardar(`copa-mi-equipo-${COPA}`, v) };
export const linkDelEquipo = (token) => `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}/copa/equipo/${token}`;

// --- Demostración (sin base): todo en memoria ----------------------------------
const demoJug = (ape, nom, num, anio, delegado = false) =>
  ({ apellido: ape, nombre: nom, rut: `${num}-${digitoVerificador(num)}`, anio, delegado });
const DEMO = {
  copa: { slug: COPA, nombre: 'Copa Jarita 2026 · 3ª edición', cierre: '2026-12-13T03:00:00.000Z', min: 5, max: 10,
          como_pagar: 'Ejemplo: la inscripción se paga a los organizadores antes del primer partido.' },
  equipos: [
    { id: 'd1', token: 'demo-equipo-1', nombre: 'Los Inventados', camiseta: 'Azul', telefono: '+56911112222',
      estado: 'aprobado', pagado: true, comentario: null, creado_en: '2026-12-04T15:00:00Z',
      jugadores: [demoJug('Pérez', 'Juan', 11111111, 2015, true), demoJug('Soto', 'Diego', 11111112, null),
        demoJug('Rojas', 'Matías', 11111113, 2019), demoJug('Muñoz', 'Pablo', 11111114, null), demoJug('Díaz', 'Tomás', 11111115, 2010),
        demoJug('Vera', 'Ignacio', 11111116, null)] },
    { id: 'd2', token: 'demo-equipo-2', nombre: 'Atlético Ejemplo', camiseta: 'Verde', telefono: '+56933334444',
      estado: 'pendiente', pagado: false, comentario: null, creado_en: '2026-12-04T16:00:00Z',
      jugadores: [demoJug('Silva', 'Andrés', 12111111, null, true), demoJug('Castro', 'Felipe', 12111112, null),
        demoJug('Reyes', 'Cristóbal', 12111113, 2008), demoJug('Lagos', 'Martín', 12111114, null), demoJug('Fuentes', 'José', 12111115, null)] },
  ],
};
const demoAbierta = () => Date.now() < new Date(DEMO.copa.cierre).getTime();
const demoPublica = () => ({ ...DEMO.copa, como_pagar: undefined, abierta: demoAbierta(),
  equipos: DEMO.equipos.filter((e) => e.estado !== 'rechazado')
    .map((e) => ({ nombre: e.nombre, camiseta: e.camiseta, estado: e.estado, jugadores: e.jugadores.length })) });
const sinToken = ({ token, ...e }) => ({ ...e, jugadores: e.jugadores.map((j) => ({ ...j })) });
function demoGuardar(datos, id) {
  const otro = DEMO.equipos.find((e) => e.id !== id && e.estado !== 'rechazado' && e.nombre.toLowerCase() === datos.nombre.toLowerCase());
  if (otro) throw new Error(`Ya hay un equipo inscrito con el nombre "${datos.nombre}". Elige otro.`);
  for (const j of datos.jugadores) {
    const choca = DEMO.equipos.find((e) => e.id !== id && e.estado !== 'rechazado' && e.jugadores.some((x) => x.rut === j.rut));
    if (choca) throw new Error(`${j.nombre} ${j.apellido} ya está inscrito en el equipo "${choca.nombre}". Un jugador puede estar en un solo equipo.`);
  }
}

// --- Público -------------------------------------------------------------------
export function useCopaPublica() {
  const [estado, setEstado] = useState({ cargando: true, error: '', copa: null });
  const cargar = useCallback(async () => {
    try {
      const copa = esDemo ? demoPublica() : await llamar('copa_publica', { p_slug: COPA });
      setEstado({ cargando: false, error: '', copa });
    } catch (e) { setEstado({ cargando: false, error: e.message, copa: null }); }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);
  return { ...estado, recargar: cargar };
}

export async function inscribir(e) {
  const datos = paraEnviar(e);
  if (esDemo) {
    demoGuardar(datos);
    const token = `demo-${Date.now().toString(36)}`;
    DEMO.equipos.push({ ...datos, id: token, token, estado: 'pendiente', pagado: false, comentario: null, creado_en: new Date().toISOString() });
    return token;
  }
  return llamar('copa_inscribir', { p_slug: COPA, p_equipo: datos });
}

export function useMiEquipo(token) {
  const [estado, setEstado] = useState({ cargando: true, error: '', datos: null });
  const cargar = useCallback(async () => {
    try {
      let datos;
      if (esDemo) {
        const e = DEMO.equipos.find((x) => x.token === token);
        if (!e) throw new Error('Este link no es válido. Pídeselo de nuevo a los organizadores.');
        datos = { copa: { ...DEMO.copa, abierta: demoAbierta() }, equipo: sinToken(e), puede_editar: demoAbierta() && e.estado !== 'rechazado' };
      } else datos = await llamar('copa_mi_equipo', { p_token: token });
      setEstado({ cargando: false, error: '', datos });
    } catch (e) { setEstado({ cargando: false, error: e.message, datos: null }); }
  }, [token]);
  useEffect(() => { cargar(); }, [cargar]);
  return { ...estado, recargar: cargar };
}

export async function editar(token, e) {
  const datos = paraEnviar(e);
  if (esDemo) {
    const eq = DEMO.equipos.find((x) => x.token === token);
    demoGuardar(datos, eq.id);
    Object.assign(eq, datos, { estado: 'pendiente', editado_en: new Date().toISOString() });
    return;
  }
  await llamar('copa_editar', { p_token: token, p_equipo: datos });
}

// --- Organizadores ---------------------------------------------------------------
let permiso;
export function usePuedoOrganizarCopa() {
  const [puede, setPuede] = useState(esDemo);
  useEffect(() => {
    if (esDemo) return undefined;
    let vigente = true;
    permiso ??= llamar('copa_puedo_organizar').catch(() => false);
    permiso.then((v) => { if (vigente) setPuede(v === true); });
    return () => { vigente = false; };
  }, []);
  return puede;
}

export function useCopaOrganizar() {
  const [estado, setEstado] = useState({ cargando: true, error: '', copa: null });
  const cargar = useCallback(async () => {
    try {
      const copa = esDemo
        ? { ...DEMO.copa, abierta: demoAbierta(), equipos: DEMO.equipos.map(sinToken) }
        : await llamar('copa_organizar', { p_slug: COPA });
      setEstado({ cargando: false, error: '', copa });
    } catch (e) { setEstado((s) => ({ ...s, cargando: false, error: e.message })); }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const accion = (fn) => async (...args) => { await fn(...args); await cargar(); };
  return {
    ...estado, recargar: cargar,
    resolver: accion(async (id, est, comentario = null) => {
      if (esDemo) { Object.assign(DEMO.equipos.find((e) => e.id === id), { estado: est, comentario }); return; }
      await llamar('copa_resolver', { p_equipo: id, p_estado: est, p_comentario: comentario });
    }),
    marcarPagado: accion(async (id, pagado) => {
      if (esDemo) { DEMO.equipos.find((e) => e.id === id).pagado = pagado; return; }
      await llamar('copa_marcar_pagado', { p_equipo: id, p_pagado: pagado });
    }),
    cambiarCierre: accion(async (fecha) => {
      if (esDemo) { DEMO.copa.cierre = fecha.toISOString(); return; }
      await llamar('copa_cambiar_cierre', { p_slug: COPA, p_cierre: fecha.toISOString() });
    }),
  };
}

// --- Excel para los organizadores ---------------------------------------------------
// Una hoja de resumen y una por equipo, con las columnas de la planilla original.
export function hojasCopa(copa) {
  const equipos = copa.equipos.filter((e) => e.estado !== 'rechazado');
  const anio = (j) => (j.anio ? j.anio : 'No es del Jara');
  const resumen = {
    nombre: 'Resumen', anchos: [28, 16, 11, 13, 9, 30, 18],
    negritas: [0, 2],
    filas: [
      [copa.nombre],
      [],
      ['Equipo', 'Camiseta', 'Jugadores', 'Estado', 'Pagó', 'Delegado', 'Celular delegado'],
      ...equipos.map((e) => {
        const d = e.jugadores.find((j) => j.delegado);
        return [e.nombre, e.camiseta, e.jugadores.length, ESTADOS[e.estado], e.pagado ? 'Sí' : 'No',
                d ? `${d.nombre} ${d.apellido}` : '', e.telefono ?? ''];
      }),
    ],
  };
  const porEquipo = equipos.map((e) => ({
    nombre: e.nombre, anchos: [5, 22, 22, 14, 26, 11], negritas: [0, 1],
    filas: [
      ['', 'Nombre de equipo', e.nombre, '', 'Color de camiseta', e.camiseta],
      ['', 'Apellido', 'Nombre', 'Rut', 'Año de ingreso a Hugo Jara', 'Delegado'],
      ...e.jugadores.map((j, i) => [i + 1, j.apellido, j.nombre, rutBonito(j.rut), anio(j), j.delegado ? 'Sí' : '']),
    ],
  }));
  return [resumen, ...porEquipo];
}

export function descargarExcel(copa) {
  const url = URL.createObjectURL(crearXlsx(hojasCopa(copa)));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${copa.nombre.replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim()}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
