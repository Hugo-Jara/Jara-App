import { useState } from 'react';
import { rutBonito } from '../lib/copa.js';

const dia = (iso) => new Date(iso).toLocaleDateString('es-CL', { day: 'numeric', month: 'long' });

// Lo que el capitán o el cuerpo técnico cambiaron en el plantel y todavía no
// está en la planilla de tesorería. Se va solo cuando la planilla calza.
export default function FaltaEnPlanilla({ pendientes, paraTesorero = false }) {
  const [copiado, setCopiado] = useState(null);
  if (!pendientes?.length) return null;
  const copiar = async (p) => {
    const fila = [p.nombres, p.apellido_paterno, p.apellido_materno, p.rut ? rutBonito(p.rut) : '', p.telefono ?? '', p.correo ?? ''].join('\t');
    try { await navigator.clipboard.writeText(fila); setCopiado(p.id); } catch { setCopiado(null); }
  };
  return (
    <section className="card plantel-falta">
      <div className="sobretitulo">Falta en la planilla ({pendientes.length})</div>
      <p className="item-meta" style={{ marginTop: 0 }}>
        {paraTesorero
          ? 'El capitán o el cuerpo técnico cambiaron el plantel en la app. Pásalo a la planilla común y vuelve a importar: el aviso se va solo.'
          : 'El tesorero del plantel lo ve en Tesorería. Cuando lo pase a la planilla e importe, el aviso se va solo.'}
      </p>
      <ul className="items">
        {pendientes.map((p) => (
          <li key={p.id} className="item">
            <div className="item-cabeza">
              <span className="item-que">{p.nombre}</span>
              <span className={`etiqueta ${p.accion === 'baja' ? 'plantel-baja' : ''}`}>{p.accion === 'alta' ? 'Entra' : 'Sale'}</span>
            </div>
            {p.accion === 'alta' && (
              <div className="item-meta">
                {[p.apellido_materno && `${p.nombres} ${p.apellido_paterno} ${p.apellido_materno}`, p.rut && `RUT ${rutBonito(p.rut)}`,
                  p.correo, p.telefono].filter(Boolean).join(' · ')}
              </div>
            )}
            <div className="item-meta">{p.accion === 'alta' ? 'Lo sumó' : 'Lo sacó'} {p.hecho_por ?? 'alguien'} el {dia(p.hecho_en)}</div>
            {paraTesorero && p.accion === 'alta' && (
              <button type="button" className="enlace plantel-copiar" onClick={() => copiar(p)}>
                {copiado === p.id ? 'Copiado: pégalo en la planilla' : 'Copiar fila para la planilla'}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
