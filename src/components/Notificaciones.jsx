import { useEffect, useState } from 'react';
import { TIPOS, soporte, permiso, leer, activar, cambiar, desactivar, esIphone } from '../lib/push.js';

// Ajustes > Notificaciones: activar en este teléfono y elegir cuáles.
export default function Notificaciones() {
  const [elegidas, setElegidas] = useState(null);   // null = apagadas en este teléfono
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState('');
  const [error, setError] = useState('');
  const estado = soporte();

  useEffect(() => {
    if (estado !== 'lista') { setCargando(false); return; }
    let vivo = true;
    leer().then((e) => vivo && setElegidas(e)).catch((e) => vivo && setError(e.message))
      .finally(() => vivo && setCargando(false));
    return () => { vivo = false; };
  }, [estado]);

  const hacer = (que, fn) => async () => {
    setOcupado(que); setError('');
    try { setElegidas(await fn()); } catch (e) { setError(e.message); } finally { setOcupado(''); }
  };

  if (estado === 'instalar') {
    return (
      <div className="card ajustes-push">
        <p className="ajustes-push-texto">
          En iPhone los avisos llegan solo si la app está en tu pantalla de inicio.
        </p>
        <ol className="ajustes-push-pasos">
          <li>Abre hugojara.cl en <strong>Safari</strong>.</li>
          <li>Toca <strong>Compartir</strong> (el cuadrado con la flecha hacia arriba).</li>
          <li>Elige <strong>Agregar a inicio</strong>.</li>
          <li>Abre la app desde el ícono del Jara y vuelve a Ajustes.</li>
        </ol>
        <p className="ajustes-ayuda">Necesitas iOS 16.4 o más nuevo.</p>
      </div>
    );
  }
  if (estado === 'no') {
    return <div className="card"><p className="ajustes-push-texto" style={{ margin: 0 }}>Este navegador no puede recibir notificaciones. Prueba con Chrome en Android o con la app instalada en iPhone.</p></div>;
  }

  const bloqueadas = permiso() === 'denied';
  const activas = Boolean(elegidas);

  return (
    <div className="card ajustes-avisos">
      <label className="ajustes-aviso ajustes-push-principal">
        <span className="modulo-cuerpo">
          <span className="modulo-nombre">Notificaciones en este teléfono</span>
          <span className="modulo-desc">{activas ? 'Activas. Elige abajo cuáles quieres.' : 'Apagadas'}</span>
        </span>
        <input type="checkbox" role="switch" className="interruptor" checked={activas}
               disabled={cargando || Boolean(ocupado)}
               onChange={activas ? hacer('todo', async () => { await desactivar(); return null; }) : hacer('todo', activar)} />
      </label>
      {bloqueadas && !activas && (
        <p className="ajustes-ayuda">
          Las bloqueaste antes. {esIphone()
            ? 'Ve a Ajustes del iPhone > Notificaciones > Jara App y actívalas.'
            : 'Toca el candado junto a la dirección (o los ajustes de la app en Android) y permite las notificaciones.'}
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {activas && TIPOS.map((t, i) => (
        <div key={t.clave}>
          {t.opcional && !TIPOS[i - 1]?.opcional && <div className="ajustes-rotulo ajustes-push-opcional">Opcionales</div>}
          <label className="ajustes-aviso activo">
            <span className="modulo-cuerpo">
              <span className="modulo-nombre">{t.nombre}</span>
              <span className="modulo-desc">{t.desc}</span>
            </span>
            <input type="checkbox" role="switch" className="interruptor" checked={Boolean(elegidas[t.clave])}
                   disabled={Boolean(ocupado)}
                   onChange={(e) => hacer(t.clave, () => cambiar(t.clave, e.target.checked))()} />
          </label>
        </div>
      ))}
    </div>
  );
}
