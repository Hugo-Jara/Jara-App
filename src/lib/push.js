// Notificaciones al teléfono: activar, elegir cuáles y apagar.
// Cada teléfono se suscribe por separado. Lo que eligió queda en la base
// (push_guardar), junto a la dirección del servicio de push del teléfono.
import { llamar, esDemo } from './supabase.js';
import { VAPID_PUBLICA } from '../../compartido/push-config.js';

// Encendidas por defecto las primeras; las de "opcional" vienen apagadas.
export const TIPOS = [
  { clave: 'partidos', nombre: 'Partido nuevo', desc: 'Cuando hay un partido de tu plantel' },
  { clave: 'recordatorios', nombre: 'Inscribirme al partido', desc: '4, 2 y 1 día antes, si no has dicho si vas' },
  { clave: 'comunicaciones', nombre: 'Avisos y boletín', desc: 'Avisos del club y cada El Jara Informa nuevo' },
  { clave: 'mvp', nombre: 'Votar al mejor del partido', desc: 'Cuando se abre la votación, si jugaste o eres del cuerpo técnico' },
  { clave: 'multas', nombre: 'Multas', desc: 'Si te queda una multa por pagar' },
  { clave: 'bajas', nombre: 'Bajas del partido', desc: 'Solo cuerpo técnico: cuando un jugador se baja' },
  { clave: 'resultados', nombre: 'Resultados', desc: 'Cuando se anota el marcador de un partido', opcional: true },
  { clave: 'tabla', nombre: 'Tabla de la liga', desc: 'Cuando se actualiza la tabla de tu plantel', opcional: true },
  { clave: 'fotos', nombre: 'Fotos', desc: 'Cuando llegan las fotos de un partido de tu plantel', opcional: true },
  { clave: 'entrenamientos', nombre: 'Entrenamiento nuevo', desc: 'Cuando se abre un entrenamiento', opcional: true },
];

export const esIphone = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const instalada = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

// 'lista' | 'instalar' (iPhone sin la app en la pantalla de inicio) | 'no' (navegador sin push)
export function soporte() {
  if (esIphone() && !instalada()) return 'instalar';
  if (esDemo) return 'lista';
  const tiene = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  return tiene ? 'lista' : 'no';
}

export const permiso = () => (!esDemo && 'Notification' in window ? Notification.permission : 'default');

const aBytes = (b64) => {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
const aB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Modo demostración: se prueba el interruptor sin pedir permiso ni guardar nada.
const PREDETERMINADAS = Object.fromEntries(TIPOS.map((t) => [t.clave, !t.opcional]));
let demo = null;

async function registro() {
  // El service worker lo registra src/lib/actualizar.js al abrir la app.
  return navigator.serviceWorker.ready;
}

async function suscripcionActual() {
  if (soporte() !== 'lista') return null;
  return (await registro()).pushManager.getSubscription();
}

// Qué tiene elegido este teléfono, o null si no tiene notificaciones activas.
export async function leer() {
  if (esDemo) return demo;
  const sub = await suscripcionActual();
  if (!sub || permiso() !== 'granted') return null;
  const elegidas = await llamar('push_mis_avisos', { p_endpoint: sub.endpoint });
  if (elegidas) return elegidas;
  // El teléfono está suscrito pero la base no lo tiene (otra cuenta, o se
  // borró): se vuelve a guardar con lo predeterminado.
  return guardar(sub, {});
}

async function guardar(sub, cambios) {
  await llamar('push_guardar', {
    p_endpoint: sub.endpoint,
    p_p256dh: aB64(sub.getKey('p256dh')),
    p_auth: aB64(sub.getKey('auth')),
    p_avisos: cambios,
  });
  return llamar('push_mis_avisos', { p_endpoint: sub.endpoint });
}

// Pide permiso y suscribe el teléfono. Tiene que llamarse desde un toque.
export async function activar() {
  if (esDemo) { demo = { ...PREDETERMINADAS }; return demo; }
  const respuesta = await Notification.requestPermission();
  if (respuesta !== 'granted') {
    throw new Error(respuesta === 'denied'
      ? 'El teléfono tiene bloqueadas las notificaciones de la app. Actívalas en los ajustes del teléfono y vuelve a intentar.'
      : 'Para recibir avisos tienes que tocar "Permitir".');
  }
  const reg = await registro();
  const sub = (await reg.pushManager.getSubscription())
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: aBytes(VAPID_PUBLICA) });
  return guardar(sub, {});
}

export async function cambiar(clave, valor) {
  if (esDemo) { demo = { ...demo, [clave]: valor }; return demo; }
  const sub = await suscripcionActual();
  if (!sub) throw new Error('Primero activa las notificaciones');
  return guardar(sub, { [clave]: valor });
}

export async function desactivar() {
  if (esDemo) { demo = null; return; }
  const sub = await suscripcionActual();
  if (!sub) return;
  try { await llamar('push_quitar', { p_endpoint: sub.endpoint }); } finally { await sub.unsubscribe(); }
}
