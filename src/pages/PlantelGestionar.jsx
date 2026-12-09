import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useGestionPlantel, personaVacia, revisarPersona } from '../lib/plantel.js';
import FaltaEnPlanilla from '../components/FaltaEnPlanilla.jsx';
import NombreConApodo from '../components/NombreConApodo.jsx';

// Para el capitán, el cuerpo técnico y el tesorero: sumar a alguien que falta en
// el plantel o sacar a quien ya no juega. La plata sigue en la planilla común:
// lo que cambia acá le aparece al tesorero como "Falta en la planilla".
export default function PlantelGestionar() {
  const { id } = useParams();
  const g = useGestionPlantel(id);
  const [abierto, setAbierto] = useState(false);
  const [listo, setListo] = useState('');
  const d = g.datos;

  return (
    <>
      <Link to="/planteles" className="volver">‹ Planteles</Link>
      <h1 className="titulo display">Sumar o sacar jugadores</h1>
      {d && <p className="subtitulo">{d.nombre}</p>}
      {g.error && <p className="error" role="alert">{g.error}</p>}
      {g.cargando && <p className="vacio suelto">Cargando…</p>}
      {listo && <p className="exito" role="status">{listo}</p>}
      {d && (
        <>
          {d.puedo && (abierto
            ? <FormSumar sumar={g.sumar} cerrar={(msg) => { setAbierto(false); setListo(msg ?? ''); }} />
            : <button type="button" className="btn" onClick={() => { setAbierto(true); setListo(''); }}>+ Sumar jugador</button>)}
          <FaltaEnPlanilla pendientes={d.pendientes} />
          <section className="card lista plantel-gestion">
            <div className="sobretitulo">En el plantel ({d.jugadores.length})</div>
            {d.jugadores.map((j) => <Fila key={j.id} j={j} puedo={d.puedo} sacar={g.sacar} avisar={setListo} />)}
          </section>
          <p className="nota">Los cobros y pagos los sigue llevando el tesorero en la planilla común.</p>
        </>
      )}
    </>
  );
}

function Fila({ j, puedo, sacar, avisar }) {
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const fijo = j.soy_yo || j.cuerpo_tecnico || j.capitan;
  const quitar = async () => {
    if (!window.confirm(`¿Sacar a ${j.nombre} del plantel? Deja de aparecer en la lista y en las convocatorias. Al tesorero le llega el aviso para sacarlo de la planilla.`)) return;
    setError(''); setOcupado(true);
    try { await sacar(j.id); avisar(`${j.nombre} salió del plantel.`); }
    catch (e) { setError(e.message); setOcupado(false); }
  };
  return (
    <div className="fila plantel-gestion-fila">
      <div className="modulo-cuerpo">
        <div className="modulo-nombre"><NombreConApodo id={j.id} nombre={j.nombre} apodo={j.apodo} /></div>
        {(j.cuerpo_tecnico || j.capitan) && <div className="modulo-desc">{j.cuerpo_tecnico ? 'Cuerpo técnico' : 'Capitán'}</div>}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      {puedo && !fijo && (
        <button type="button" className="btn chico secundario" disabled={ocupado} onClick={quitar}>Sacar</button>
      )}
    </div>
  );
}

const CAMPOS = [
  ['nombres', 'Nombre', { autoComplete: 'off', maxLength: 60 }],
  ['apellido_paterno', 'Apellido paterno', { autoComplete: 'off', maxLength: 60 }],
  ['apellido_materno', 'Apellido materno', { autoComplete: 'off', maxLength: 60 }],
  ['rut', 'RUT', { placeholder: '12.345.678-5', maxLength: 12, autoComplete: 'off' }],
  ['correo', 'Correo (opcional: con él entra directo a la app)', { type: 'email', inputMode: 'email', autoComplete: 'off', maxLength: 120 }],
  ['telefono', 'Celular (opcional)', { inputMode: 'tel', placeholder: '+56 9 1234 5678', maxLength: 20, autoComplete: 'off' }],
];

function FormSumar({ sumar, cerrar }) {
  const [p, setP] = useState(personaVacia);
  const [mostrar, setMostrar] = useState(false);
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);
  const campos = revisarPersona(p);
  const enviar = async (ev) => {
    ev.preventDefault();
    setMostrar(true);
    if (Object.keys(campos).length) return;
    setError(''); setGuardando(true);
    try {
      const r = await sumar(p);
      const ya = r.como === 'nueva' ? '' : ' Ya estaba en el club, así que no quedó repetido.';
      const entrar = r.con_cuenta ? '' : r.con_correo ? ' Puede entrar a la app con su correo.' : ' Cuando entre a la app, que busque su nombre.';
      cerrar(`${r.nombre} quedó en el plantel.${ya}${entrar}`);
    } catch (x) { setError(x.message); setGuardando(false); }
  };
  return (
    <form className="card copa-form" onSubmit={enviar} noValidate>
      <div className="sobretitulo">Sumar jugador</div>
      {CAMPOS.map(([k, etiqueta, extra]) => {
        const msg = mostrar ? campos[k] : '';
        return (
          <div key={k} className="copa-campo">
            <label htmlFor={`sumar-${k}`}>{etiqueta}</label>
            <input id={`sumar-${k}`} value={p[k]} aria-invalid={!!msg}
                   onChange={(e) => setP((x) => ({ ...x, [k]: e.target.value }))} {...extra} />
            {msg && <span className="copa-error">{msg}</span>}
          </div>
        );
      })}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="botones">
        <button type="button" className="btn secundario" onClick={() => cerrar()} disabled={guardando}>Cancelar</button>
        <button type="submit" className="btn" disabled={guardando}>{guardando ? 'Guardando…' : 'Sumar al plantel'}</button>
      </div>
    </form>
  );
}
