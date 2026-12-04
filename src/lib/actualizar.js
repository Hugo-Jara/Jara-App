// La app se actualiza sola, sin que nadie tenga que cerrarla.
//
// Antes el teléfono solo revisaba si había versión nueva al abrir la app desde
// cero: quien la tenía en segundo plano seguía viendo la vieja por horas.
// Ahora la app revisa al volver a primer plano y cada una hora. Si hay versión
// nueva, el service worker la baja y toma el control (skipWaiting y
// clientsClaim, por registerType 'autoUpdate' en vite.config.js), y la app se
// recarga en un momento seguro:
//   - al cambiar de pantalla, o
//   - al volver a primer plano, o de inmediato, si no hay nada escrito a medias.
// Si la persona escribió algo en un campo de esta pantalla, se espera a que
// cambie de pantalla para no borrarle lo que estaba llenando.
import { BASE } from './base.js';

const UNA_HORA = 60 * 60 * 1000;
let pendiente = false;   // hay versión nueva esperando
let sucio = false;       // escribió algo en esta pantalla
let recargando = false;

function recargar() {
  if (recargando) return;
  recargando = true;
  window.location.reload();
}

// Recarga si hay versión nueva y no se pierde nada.
function intentar() {
  if (pendiente && !sucio) recargar();
}

// Lo llama la app cada vez que cambia de pantalla: lo escrito ya quedó atrás.
export function cambioDePantalla() {
  sucio = false;
  intentar();
}

export function actualizarSola() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;

  // Lo que se escribe en cualquier campo marca la pantalla como "a medias".
  document.addEventListener('input', () => { sucio = true; }, true);

  let teniaControl = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // La primera instalación también toma el control: ahí no hay nada que recargar.
    if (!teniaControl) { teniaControl = true; return; }
    pendiente = true;
    intentar();
  });

  const registrar = () => navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE }).then((reg) => {
    const revisar = () => reg.update().catch(() => { /* sin señal: se revisa la próxima vez */ });
    setInterval(revisar, UNA_HORA);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      intentar();
      revisar();
    });
  }).catch(() => { /* sin service worker la app igual funciona */ });

  if (document.readyState === 'complete') registrar();
  else window.addEventListener('load', registrar, { once: true });
}
