import { useEffect, useState } from 'react';
import NombreConApodo from './NombreConApodo.jsx';
import BuscarJugador from './BuscarJugador.jsx';
import { candidatosRefuerzo } from '../lib/partidos.js';

// Refuerzos de un partido (0068): un jugador de otro plantel o una "galleta"
// (alguien que no está en la app). Juegan SOLO este partido: no entran al
// plantel ni a la planilla de Tesorería. Sus números van a su perfil y a la
// tabla del club, no a la del plantel que reforzaron.
// Los suman y quitan el capitán, el cuerpo técnico del plantel y quien anota
// los partidos (el encargado de Estadísticas).

const detalle = (c) => (c.galleta ? 'Galleta' : c.planteles.length ? c.planteles.join(' · ') : 'Socio sin plantel');

function Agregar({ partido, sumar, cerrar }) {
  const [modo, setModo] = useState('club');
  const [candidatos, setCandidatos] = useState(null);
  const [texto, setTexto] = useState('');
  const [nombre, setNombre] = useState('');
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let vigente = true;
    candidatosRefuerzo(partido.id).then((c) => vigente && setCandidatos(c), (e) => vigente && setError(e.message));
    return () => { vigente = false; };
  }, [partido.id]);

  const agregar = async (personaId, nombreGalleta) => {
    setError(''); setGuardando(true);
    try { await sumar(partido.id, personaId, nombreGalleta); cerrar(); }
    catch (x) { setError(x.message); setGuardando(false); }
  };
  const galleta = (e) => {
    e.preventDefault();
    const limpio = nombre.trim().replace(/\s+/g, ' ');
    if (!/\S+\s+\S+/.test(limpio)) return setError('Escribe nombre y apellido.');
    agregar(null, limpio);
  };

  return (
    <div className="refuerzo-agregar">
      <div className="segmentos dos chicos" role="radiogroup" aria-label="¿Quién es el refuerzo?">
        {[['club', 'De otro plantel'], ['galleta', 'Galleta']].map(([clave, t]) => (
          <button key={clave} type="button" role="radio" aria-checked={modo === clave}
                  className={`segmento ${modo === clave ? 'activo voy' : ''}`}
                  onClick={() => { setModo(clave); setError(''); }}>{t}</button>
        ))}
      </div>
      {modo === 'club' ? (
        <>
          <p className="ayuda abajo">Búscalo por nombre o apodo. Salen los de otros planteles y las galletas que ya jugaron antes.</p>
          {candidatos === null && !error && <p className="vacio">Cargando…</p>}
          {candidatos && (
            <BuscarJugador personas={candidatos} detalle={detalle} texto={texto} setTexto={setTexto}
                           placeholder="Nombre, apellido o apodo" alElegir={(c) => !guardando && agregar(c.id)} />
          )}
        </>
      ) : (
        <form onSubmit={galleta}>
          <p className="ayuda abajo">Alguien que no está en la app. Queda anotado para este partido y, si vuelve a jugar, lo encuentras en «De otro plantel».</p>
          <label htmlFor="galleta-nombre">Nombre y apellido</label>
          <input id="galleta-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={60}
                 autoComplete="off" autoCapitalize="words" />
          <button className="btn chico" style={{ marginTop: 12 }} disabled={guardando}>{guardando ? 'Agregando…' : 'Agregar galleta'}</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="ayuda abajo"><button type="button" className="enlace" onClick={cerrar}>Cancelar</button></p>
    </div>
  );
}

function Fila({ r, partido, puede, quitar }) {
  const [seguro, setSeguro] = useState(false);
  const [error, setError] = useState('');
  const [quitando, setQuitando] = useState(false);
  const hacer = async () => {
    setError(''); setQuitando(true);
    try { await quitar(partido.id, r.personaId); }
    catch (x) { setError(x.message); setQuitando(false); setSeguro(false); }
  };
  return (
    <li>
      <span className="nombre"><NombreConApodo id={r.personaId} nombre={r.nombre} enlace /></span>
      <span className="marca">{r.galleta ? 'galleta' : r.de ? `del ${r.de}` : 'refuerzo'}</span>
      {puede && !seguro && <button type="button" className="enlace refuerzo-quitar" onClick={() => setSeguro(true)}>Quitar</button>}
      {puede && seguro && (
        <span className="refuerzo-seguro">
          ¿Quitarlo? Se borra lo que tenga anotado en este partido.{' '}
          <button type="button" className="enlace" onClick={hacer} disabled={quitando}>{quitando ? 'Quitando…' : 'Sí, quitar'}</button>
          {' · '}
          <button type="button" className="enlace" onClick={() => setSeguro(false)}>No</button>
        </span>
      )}
      {error && <span className="error chico" role="alert">{error}</span>}
    </li>
  );
}

export default function Refuerzos({ partido, sumar, quitar }) {
  const [agregando, setAgregando] = useState(false);
  const lista = partido.refuerzos ?? [];
  const puede = partido.puedoRefuerzos;
  if (!lista.length && !puede) return null;
  return (
    <div className="card">
      <section className="grupo">
        <h3 className="grupo-titulo voy">Refuerzos <span>{lista.length}</span></h3>
        <p className="ayuda">
          {lista.length
            ? `Juegan solo este partido y no son del ${partido.equipo}. Cuentan entre los que van; sus números van a su perfil, no a la tabla del plantel.`
            : `¿Falta gente? Suma a alguien de otro plantel o a una galleta solo para este partido, sin moverlo al ${partido.equipo}.`}
        </p>
        {lista.length > 0 && (
          <ol className="nombres">
            {lista.map((r) => <Fila key={r.personaId} r={r} partido={partido} puede={puede} quitar={quitar} />)}
          </ol>
        )}
      </section>
      {puede && (agregando
        ? <Agregar partido={partido} sumar={sumar} cerrar={() => setAgregando(false)} />
        : <button type="button" className="btn secundario chico" style={{ marginTop: 10 }} onClick={() => setAgregando(true)}>+ Agregar refuerzo</button>)}
    </div>
  );
}
