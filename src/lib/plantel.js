// Sumar y sacar jugadores de un plantel desde la app (migración 0073).
// Pueden el capitán, el cuerpo técnico del plantel, su tesorero y los
// administradores. La plata sigue en la planilla de los tesoreros: cada cambio
// queda como "Falta en la planilla" hasta que la planilla calce.
import { useCallback, useEffect, useState } from 'react';
import { esDemo, llamar } from './supabase.js';
import { rutNormal } from './copa.js';

export const personaVacia = () => ({ nombres: '', apellido_paterno: '', apellido_materno: '', rut: '', correo: '', telefono: '' });

// Revisa el formulario antes de mandarlo (la base vuelve a revisar todo).
export function revisarPersona(p) {
  const campos = {};
  if (!p.nombres.trim()) campos.nombres = 'Falta el nombre.';
  if (!p.apellido_paterno.trim()) campos.apellido_paterno = 'Falta el apellido paterno.';
  if (!p.apellido_materno.trim()) campos.apellido_materno = 'Falta el apellido materno.';
  if (!p.rut.trim()) campos.rut = 'Falta el RUT.';
  else if (!rutNormal(p.rut)) campos.rut = 'Este RUT no es válido. Revisa los números y el dígito verificador.';
  const correo = p.correo.trim();
  if (correo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) campos.correo = 'Este correo no parece válido.';
  const digitos = p.telefono.replace(/\D/g, '');
  if (p.telefono.trim() && (digitos.length < 8 || digitos.length > 12)) campos.telefono = 'Escribe el celular, por ejemplo +56 9 1234 5678.';
  return campos;
}

// --- Demostración --------------------------------------------------------------
const sabadoDemo = {
  id: 'e-sabado', nombre: 'Senior Sábado', puedo: true, temporada: 2026,
  jugadores: [
    { id: 'demo', nombre: 'Seba', soy_yo: true },
    { id: 'd2', nombre: 'Jugador Inventado', apodo: 'el Muro' },
    { id: 'd3', nombre: 'Arquero Inventado' },
    { id: 'd-Profe', nombre: 'Profe Inventado', cuerpo_tecnico: true },
  ],
  pendientes: [
    { id: 1, accion: 'alta', persona_id: 'd9', nombre: 'Volante Inventado', nombres: 'Volante', apellido_paterno: 'Inventado',
      apellido_materno: 'Ficticio', rut: '11111111-1', correo: 'volante@ejemplo.cl', hecho_por: 'Profe Inventado',
      hecho_en: new Date(Date.now() - 864e5).toISOString() },
  ],
};
// Un Map (no un objeto) para que el id que viene en la dirección no pueda tocar el prototipo.
const DEMO = new Map([
  ['e-sabado', sabadoDemo],
  ['e-junior', { ...structuredClone(sabadoDemo), id: 'e-junior', nombre: 'Junior Sábado (demo)' }],
]);
let demoId = 100;
const esperar = () => new Promise((r) => setTimeout(r, 250));

export async function plantelesGestionables() {
  return esDemo ? ['e-sabado'] : llamar('plantel_gestionables');
}

export function useGestionPlantel(equipo) {
  const [estado, setEstado] = useState({ cargando: true, error: '', datos: null });
  const cargar = useCallback(async () => {
    try {
      const datos = esDemo ? structuredClone(DEMO.get(equipo) ?? null) : await llamar('plantel_gestion', { p_equipo: equipo });
      if (!datos) throw new Error('No encontramos ese plantel');
      setEstado({ cargando: false, error: '', datos });
    } catch (e) {
      setEstado({ cargando: false, error: e.message, datos: null });
    }
  }, [equipo]);
  useEffect(() => { if (equipo) cargar(); }, [cargar, equipo]);

  const sumar = async (p) => {
    let r;
    if (esDemo) {
      await esperar();
      const d = DEMO.get(equipo);
      const nombre = `${p.nombres.trim()} ${p.apellido_paterno.trim()}`;
      if (d.jugadores.some((j) => j.nombre === nombre)) throw new Error(`${nombre} ya está en este plantel`);
      const id = `n${demoId++}`;
      d.jugadores.push({ id, nombre });
      d.pendientes.unshift({ id: demoId, accion: 'alta', persona_id: id, nombre, ...p, rut: rutNormal(p.rut),
                             hecho_por: 'Seba', hecho_en: new Date().toISOString() });
      r = { id, nombre, como: 'nueva', con_correo: !!p.correo.trim(), con_cuenta: false };
    } else {
      r = await llamar('plantel_sumar_jugador', { p_equipo: equipo, p: p });
    }
    await cargar();
    return r;
  };
  const sacar = async (persona) => {
    if (esDemo) {
      await esperar();
      const d = DEMO.get(equipo);
      const j = d.jugadores.find((x) => x.id === persona);
      d.jugadores = d.jugadores.filter((x) => x.id !== persona);
      const alta = d.pendientes.find((x) => x.persona_id === persona);
      if (alta) d.pendientes = d.pendientes.filter((x) => x !== alta);
      else d.pendientes.unshift({ id: demoId++, accion: 'baja', persona_id: persona, nombre: j?.nombre, hecho_por: 'Seba', hecho_en: new Date().toISOString() });
    } else {
      await llamar('plantel_sacar_jugador', { p_equipo: equipo, p_persona: persona });
    }
    await cargar();
  };
  return { ...estado, recargar: cargar, sumar, sacar };
}
