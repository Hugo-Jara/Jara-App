import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ESTADOS, descargarExcel, useCopaOrganizar, usePuedoOrganizarCopa } from '../lib/copa.js';
import { ListaJugadores, cierreTexto } from './Copa.jsx';
import { plural } from '../lib/texto.js';

// Para quienes organizan la copa (administradores y personas con organiza_copa,
// migración 0069): ver los equipos con RUT y celular, aprobar o rechazar,
// marcar quién pagó, cambiar el cierre y bajar todo en Excel.
export default function CopaOrganizar() {
  const puede = usePuedoOrganizarCopa();
  const { cargando, error, copa, resolver, marcarPagado, cambiarCierre } = useCopaOrganizar();
  const [filtro, setFiltro] = useState('todos');

  if (cargando) return <div className="cargando">Cargando…</div>;
  if (!copa) return (<><h1 className="titulo display">Copa</h1><p className="vacio">{error || (puede ? '' : 'Solo los organizadores de la copa ven esta pantalla.')}</p></>);

  const vivos = copa.equipos.filter((e) => e.estado !== 'rechazado');
  const cuenta = {
    pendiente: copa.equipos.filter((e) => e.estado === 'pendiente').length,
    aprobado: copa.equipos.filter((e) => e.estado === 'aprobado').length,
    pagados: vivos.filter((e) => e.pagado).length,
    jugadores: vivos.reduce((t, e) => t + e.jugadores.length, 0),
  };
  const visibles = copa.equipos.filter((e) => (filtro === 'todos' ? e.estado !== 'rechazado' : e.estado === filtro));

  return (
    <>
      <h1 className="titulo display">{copa.nombre}</h1>
      <p className="subtitulo">
        {copa.abierta ? `Inscripciones abiertas hasta el ${cierreTexto(copa.cierre)}.` : `Inscripciones cerradas desde el ${cierreTexto(copa.cierre)}.`}
        {' '}{plural(vivos.length, 'equipo', 'equipos')}, {plural(cuenta.jugadores, 'jugador', 'jugadores')}.
      </p>

      <section className="card">
        <div className="copa-resumen">
          <div><strong>{cuenta.pendiente}</strong><span>Por revisar</span></div>
          <div><strong>{cuenta.aprobado}</strong><span>Aprobados</span></div>
          <div><strong>{cuenta.pagados}/{vivos.length}</strong><span>Pagaron</span></div>
        </div>
        <div className="botones chicos">
          <button className="btn chico" onClick={() => descargarExcel(copa)} disabled={!vivos.length}>Bajar Excel</button>
          <Link to="/copa" className="btn chico secundario">Ver el formulario</Link>
        </div>
        <p className="tenue copa-nota">El link para inscribirse es <strong>{`${window.location.host}/copa`}</strong>. Compártelo por WhatsApp a los delegados.</p>
        <Cierre copa={copa} cambiar={cambiarCierre} />
      </section>

      <div className="filtros" role="tablist" aria-label="Equipos">
        {[['todos', 'Todos'], ['pendiente', 'Por revisar'], ['aprobado', 'Aprobados'], ['rechazado', 'Rechazados']].map(([k, t]) => (
          <button key={k} role="tab" aria-selected={filtro === k} className={`filtro ${filtro === k ? 'activo' : ''}`} onClick={() => setFiltro(k)}>{t}</button>
        ))}
      </div>
      {visibles.length === 0 && <p className="vacio suelto">No hay equipos acá.</p>}
      {visibles.map((e) => <Equipo key={e.id} e={e} resolver={resolver} marcarPagado={marcarPagado} />)}
    </>
  );
}

function Equipo({ e, resolver, marcarPagado }) {
  const [abierto, setAbierto] = useState(e.estado === 'pendiente');
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const hacer = async (fn) => {
    setError(''); setOcupado(true);
    try { await fn(); setRechazando(false); } catch (x) { setError(x.message); }
    setOcupado(false);
  };
  const delegado = e.jugadores.find((j) => j.delegado);
  const celular = (e.telefono ?? '').replace(/[^0-9+]/g, '');

  return (
    <section className="card copa-org">
      <button type="button" className="copa-cabeza copa-toque" onClick={() => setAbierto(!abierto)} aria-expanded={abierto}>
        <div>
          <h2 className="accion-titulo">{e.nombre}</h2>
          <p className="tenue">{e.camiseta} · {plural(e.jugadores.length, 'jugador', 'jugadores')} · {e.pagado ? 'pagó' : 'no ha pagado'}</p>
        </div>
        <span className={`estado ${e.estado}`}>{ESTADOS[e.estado]}</span>
      </button>
      {abierto && (
        <>
          <p className="copa-delegado">
            Delegado: <strong>{delegado ? `${delegado.nombre} ${delegado.apellido}` : '—'}</strong>
            {celular && <> · <a href={`https://wa.me/${celular.replace('+', '')}`} target="_blank" rel="noreferrer">{e.telefono}</a></>}
          </p>
          {e.editado_en && <p className="tenue copa-nota">El delegado corrigió la lista el {new Date(e.editado_en).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.</p>}
          {e.comentario && <p className="copa-comentario">Motivo: {e.comentario}</p>}
          <ListaJugadores jugadores={e.jugadores} />
          <label className="copa-check">
            <input type="checkbox" checked={e.pagado} disabled={ocupado || e.estado === 'rechazado'}
                   onChange={(ev) => hacer(() => marcarPagado(e.id, ev.target.checked))} />
            Pagó la inscripción
          </label>
          {rechazando ? (
            <div className="copa-rechazo">
              <label htmlFor={`motivo-${e.id}`}>Motivo (lo ve el delegado)</label>
              <input id={`motivo-${e.id}`} value={motivo} maxLength={200} onChange={(ev) => setMotivo(ev.target.value)} placeholder="Ej.: equipo repetido" />
              <div className="botones chicos">
                <button className="btn chico secundario" onClick={() => setRechazando(false)} disabled={ocupado}>Cancelar</button>
                <button className="btn chico" onClick={() => hacer(() => resolver(e.id, 'rechazado', motivo))} disabled={ocupado}>Rechazar equipo</button>
              </div>
            </div>
          ) : (
            <div className="botones chicos">
              {e.estado !== 'aprobado' && <button className="btn chico" disabled={ocupado} onClick={() => hacer(() => resolver(e.id, 'aprobado'))}>Aprobar</button>}
              {e.estado === 'aprobado' && <button className="btn chico secundario" disabled={ocupado} onClick={() => hacer(() => resolver(e.id, 'pendiente'))}>Volver a revisar</button>}
              {e.estado !== 'rechazado' && <button className="btn chico secundario" disabled={ocupado} onClick={() => setRechazando(true)}>Rechazar</button>}
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}

function Cierre({ copa, cambiar }) {
  const [editando, setEditando] = useState(false);
  const [fecha, setFecha] = useState('');
  const [error, setError] = useState('');
  if (!editando) return <button type="button" className="enlace copa-enlace" onClick={() => setEditando(true)}>Cambiar la fecha de cierre</button>;
  const guardar = async () => {
    if (!fecha) return setError('Elige un día.');
    try {
      // Cierra al terminar ese día, hora de Chile.
      const [a, m, d] = fecha.split('-').map(Number);
      const fin = new Date(Date.UTC(a, m - 1, d + 1, 3, 0));
      await cambiar(fin);
      setEditando(false); setError('');
    } catch (x) { setError(x.message); }
  };
  return (
    <div className="copa-rechazo">
      <label htmlFor="cierre-copa">Último día para inscribirse</label>
      <input id="cierre-copa" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
      <div className="botones chicos">
        <button className="btn chico secundario" onClick={() => setEditando(false)}>Cancelar</button>
        <button className="btn chico" onClick={guardar}>Guardar</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
