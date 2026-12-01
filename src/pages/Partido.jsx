import Icono from '../components/Icono.jsx';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useProgramar } from '../lib/partidos.js';
import { useSesion } from '../lib/sesion.jsx';
import { usePartidos, porEstado, convocados, sinResponder, recordatorioPartido, tieneResultado, textoResultado, leerArco, guardarArco, leerBanca, guardarBanca } from '../lib/partidos.js';
import { fechaLarga, hoyIso } from '../lib/fechas.js';
import RecordarPorWhatsApp from '../components/RecordarPorWhatsApp.jsx';
import { complejoDe } from '../lib/complejos.js';
import NombreConApodo from '../components/NombreConApodo.jsx';
import EsquemaCanchas from '../components/EsquemaCanchas.jsx';
import { JugadorDelPartido, Reacciones, Comentarios } from '../components/DespuesDelPartido.jsx';
import { useCharla } from '../lib/charla.js';
import FotosDelPartido from '../components/FotosDelPartido.jsx';
import Refuerzos from '../components/Refuerzos.jsx';

const OPCIONES = [['voy', 'Voy'], ['duda', 'Duda'], ['baja', 'No voy']];
const TEXTO = { voy: 'Confirmaste que vas.', duda: 'Quedaste en duda.', baja: 'Avisaste que no vas.' };

function MiRespuesta({ partido, responder }) {
  const mia = partido.miRespuesta;
  const [estado, setEstado] = useState(mia?.estado ?? null);
  const [nota, setNota] = useState(mia?.nota ?? '');
  const [asado, setAsado] = useState(mia?.asado ?? true);
  const [editando, setEditando] = useState(!mia);
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);

  if (!editando) {
    return (
      <p className="respuesta sin-margen" role="status">
        {TEXTO[mia.estado]} <button className="enlace" onClick={() => setEditando(true)}>Cambiar</button>
      </p>
    );
  }
  const guardar = async (e) => {
    e.preventDefault();
    setError(''); setGuardando(true);
    try {
      await responder(partido.id, { estado, nota: nota.trim() || undefined, asado: estado === 'voy' ? asado : false });
      setEditando(false);
    } catch (x) { setError(x.message); }
    setGuardando(false);
  };
  return (
    <form onSubmit={guardar}>
      <div className="segmentos" role="radiogroup" aria-label="¿Vas al partido?">
        {OPCIONES.map(([clave, texto]) => (
          <button type="button" key={clave} role="radio" aria-checked={estado === clave}
                  className={`segmento ${estado === clave ? `activo ${clave}` : ''}`}
                  onClick={() => { if (clave === 'voy' && estado !== 'voy') setAsado(true); setEstado(clave); }}>
            {texto}
          </button>
        ))}
      </div>
      {estado && (
        <>
          {estado === 'voy' && partido.tercerTiempo && (
            <label className="casilla">
              <input type="checkbox" checked={asado} onChange={(e) => setAsado(e.target.checked)} />
              Me quedo al tercer tiempo
            </label>
          )}
          <label htmlFor="nota">
            {estado === 'voy' ? 'Comentario (opcional): qué llevas, si llegas justo…' : 'Motivo (opcional)'}
          </label>
          <input id="nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={60} />
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn" style={{ marginTop: 14 }} disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
        </>
      )}
    </form>
  );
}

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// Las cifras de cada jugador en el partido: goles, asistencias y tarjetas.
function Estadisticas({ partido }) {
  if (!partido.estadisticas?.length) return null;
  const sueltos = partido.golesFavor - partido.estadisticas.reduce((t, g) => t + g.goles, 0);
  return (
    <ul className="goleadores">
      {partido.estadisticas.map((g) => (
        <li key={g.personaId}>
          <span><NombreConApodo id={g.personaId} nombre={g.nombre} enlace /></span>
          <span className="cifras">
            {g.goles > 0 && <strong>{plural(g.goles, 'gol', 'goles')}</strong>}
            {g.asistencias > 0 && <em>{plural(g.asistencias, 'asistencia', 'asistencias')}</em>}
            {g.amarillas > 0 && <span className="tarjeta amarilla">{g.amarillas === 1 ? 'Amarilla' : '2 amarillas'}</span>}
            {g.rojas > 0 && <span className="tarjeta roja">Roja</span>}
          </span>
        </li>
      ))}
      {sueltos > 0 && <li className="suelto"><span>Goles sin asignar</span><strong>{sueltos}</strong></li>}
    </ul>
  );
}

// ¿Quién atajó? (0046). Uno: se lleva todos los goles en contra. Dos (un tiempo
// cada uno, o uno entró por el otro): se anota cuántos recibió cada uno.
// ¿Quién dirigió? (0048): viene marcado con el cuerpo técnico del plantel.
function QuienDirigio({ banca, tecnicos, setTecnicos }) {
  const lista = banca.sugeridos;
  if (!lista.length) return null;
  const alternar = (id) => setTecnicos(tecnicos.includes(id) ? tecnicos.filter((x) => x !== id) : [...tecnicos, id]);
  return (
    <fieldset className="jugaron">
      <legend className="sobretitulo">¿Quién dirigió?</legend>
      <p className="ayuda">Viene marcado el cuerpo técnico del plantel. Desmarca al que no estuvo: cuenta para los partidos dirigidos de su perfil.</p>
      <div className="jugaron-lista">
        {lista.map((t) => (
          <label key={t.id} className={`jugaron-item ${tecnicos.includes(t.id) ? 'si' : ''}`}>
            <input type="checkbox" checked={tecnicos.includes(t.id)} onChange={() => alternar(t.id)} />
            <NombreConApodo id={t.id} nombre={t.nombre} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function QuienAtajo({ arco, arqueros, setArqueros, contra, candidatos }) {
  const marcado = (id) => arqueros.some((a) => a.personaId === id);
  const alternar = (id) => setArqueros(marcado(id) ? arqueros.filter((a) => a.personaId !== id)
    : arqueros.length >= 3 ? arqueros : [...arqueros, { personaId: id, recibidos: arqueros.length ? 0 : Number(contra || 0) }]);
  const poner = (id, v) => setArqueros(arqueros.map((a) => (a.personaId === id ? { ...a, recibidos: v } : a)));
  // Primero los que tienen "Arquero" en su perfil.
  const lista = [...candidatos].sort((a, b) => arco.sugeridos.includes(b.id) - arco.sugeridos.includes(a.id));
  const suma = arqueros.reduce((t, a) => t + Number(a.recibidos || 0), 0);
  if (!lista.length) return null;
  return (
    <fieldset className="jugaron">
      <legend className="sobretitulo">¿Quién atajó?</legend>
      <p className="ayuda">Marca al arquero. Si atajaron dos (un tiempo cada uno, o uno entró por el otro), marca a los dos y pon cuántos goles recibió cada uno.</p>
      <div className="jugaron-lista">
        {lista.map((j) => (
          <label key={j.id} className={`jugaron-item ${marcado(j.id) ? 'si' : ''}`}>
            <input type="checkbox" checked={marcado(j.id)} onChange={() => alternar(j.id)} />
            <NombreConApodo id={j.id} nombre={j.nombre} />
            {arco.sugeridos.includes(j.id) && <span className="arco-marca" title="Arquero en su perfil">🧤</span>}
          </label>
        ))}
      </div>
      {arqueros.length === 1 && contra !== '' && (
        <p className="ayuda abajo">{Number(contra) === 0 ? 'Valla invicta.' : `Se lleva los ${contra} ${Number(contra) === 1 ? 'gol' : 'goles'} en contra.`}</p>
      )}
      {arqueros.length > 1 && (
        <div className="arco-recibidos">
          {arqueros.map((a) => (
            <label key={a.personaId}>
              <span>{candidatos.find((j) => j.id === a.personaId)?.nombre} recibió</span>
              <input type="number" inputMode="numeric" min="0" max="99" value={a.recibidos}
                     onChange={(e) => poner(a.personaId, e.target.value)} aria-label="Goles que recibió" />
            </label>
          ))}
          <p className={`ayuda ${contra !== '' && suma !== Number(contra) ? 'error' : ''}`}>Suman {suma} de {contra || 0} goles en contra.</p>
        </div>
      )}
    </fieldset>
  );
}

const CAMPOS = [['goles', 'Goles', 99], ['asistencias', 'Asist.', 99], ['amarillas', 'Amarillas', 2], ['rojas', 'Rojas', 1]];

// Anotar o corregir el marcador y las cifras de cada jugador: solo quien anota
// los partidos del plantel, desde el día en que se juega.
function Resultado({ partido, anotar }) {
  const hay = tieneResultado(partido);
  const [editando, setEditando] = useState(false);
  const [favor, setFavor] = useState(partido.golesFavor ?? '');
  const [contra, setContra] = useState(partido.golesContra ?? '');
  const [filas, setFilas] = useState((partido.estadisticas ?? []).map((g) => ({ ...g })));
  // Quiénes jugaron (para PJ): lo ya anotado o, la primera vez, los que dijeron "voy".
  // Los refuerzos vienen siempre marcados: se suman para jugar (si no jugó, se quita de Refuerzos).
  const [jugaron, setJugaron] = useState(() => new Set([
    ...(hay && partido.jugaron?.length ? partido.jugaron : convocados(partido).jugadores.map((r) => r.personaId)),
    ...(partido.refuerzos ?? []).map((r) => r.personaId)]));
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);
  const puede = partido.puedoAnotar && partido.fecha <= hoyIso();
  // ¿Quién atajó? (0046). Si la base todavía no lo tiene, queda nulo y no se muestra.
  const [arco, setArco] = useState(null);
  const [arqueros, setArqueros] = useState([]);
  useEffect(() => {
    let vigente = true;
    leerArco(partido.id).then((a) => { if (vigente) { setArco(a); setArqueros(a.arqueros); } }, () => {});
    return () => { vigente = false; };
  }, [partido.id]);
  // ¿Quién dirigió? (0048). Igual: sin la migración, no se muestra.
  const [banca, setBanca] = useState(null);
  const [tecnicos, setTecnicos] = useState([]);
  useEffect(() => {
    let vigente = true;
    leerBanca(partido.id).then((b) => { if (vigente) { setBanca(b); setTecnicos(b.tecnicos); } }, () => {});
    return () => { vigente = false; };
  }, [partido.id]);
  const abrir = () => {
    if (banca) {
      const ids = banca.sugeridos.map((t) => t.id);
      // La primera vez viene marcado todo el cuerpo técnico, y no cuenta como que jugó.
      setTecnicos(banca.tecnicos.length ? banca.tecnicos : ids);
      if (!hay) setJugaron(new Set([...jugaron].filter((id) => !ids.includes(id))));
    }
    // Si nadie está marcado y jugó un solo arquero (por su perfil), viene marcado.
    if (arco && !arco.arqueros.length) {
      const jugo = arco.sugeridos.filter((id) => jugaron.has(id));
      setArqueros(jugo.length === 1 ? [{ personaId: jugo[0], recibidos: Number(contra || 0) }] : []);
    } else if (arco) setArqueros(arco.arqueros);
    setEditando(true);
  };
  // Los refuerzos del partido (0068), con su marca.
  const refuerzos = (partido.refuerzos ?? []).map((r) => ({ id: r.personaId, nombre: r.nombre, refuerzo: true }));
  const sumarSinRepetir = (lista, mas) => [...lista, ...mas.filter((m) => !lista.some((j) => j.id === m.id))];
  // Quienes pueden aparecer: el plantel y los refuerzos, más quien ya estaba anotado.
  const opciones = sumarSinRepetir(sumarSinRepetir(partido.plantel, refuerzos),
    (partido.estadisticas ?? []).map((g) => ({ id: g.personaId, nombre: g.nombre })));

  // Para marcar quién jugó: el plantel, los refuerzos y quien dijo "voy" sin ser del plantel.
  const convocables = sumarSinRepetir(sumarSinRepetir(partido.plantel, refuerzos),
    partido.respuestas.map((r) => ({ id: r.personaId, nombre: r.nombre })));
  const marcar = (id) => { const n = new Set(jugaron); if (n.has(id)) n.delete(id); else n.add(id); setJugaron(n); };
  const cambiarFila = (i, campo, valor) => setFilas(filas.map((f, k) => (k === i ? { ...f, [campo]: valor } : f)));
  const num = (v) => Number(v || 0);
  const guardar = async (e) => {
    e.preventDefault();
    if (favor === '' || contra === '') return setError('Pon los goles de los dos equipos.');
    const elegidas = filas.filter((f) => f.personaId);
    if (new Set(elegidas.map((f) => f.personaId)).size !== elegidas.length) return setError('Un jugador está repetido.');
    const goles = elegidas.reduce((t, f) => t + num(f.goles), 0);
    const asist = elegidas.reduce((t, f) => t + num(f.asistencias), 0);
    if (goles > Number(favor)) return setError(`Los goles de los jugadores suman ${goles} y el marcador dice ${favor}.`);
    if (asist > Number(favor)) return setError(`Las asistencias suman ${asist} y el equipo hizo ${favor} goles.`);
    const recibidos = arqueros.reduce((t, a) => t + num(a.recibidos), 0);
    if (arqueros.length > 1 && recibidos !== Number(contra)) {
      return setError(`Los goles que recibió cada arquero suman ${recibidos} y el rival hizo ${contra}.`);
    }
    setError(''); setGuardando(true);
    try {
      await anotar(partido.id, Number(favor), Number(contra), elegidas.map((f) => ({
        personaId: f.personaId, goles: num(f.goles), asistencias: num(f.asistencias), amarillas: num(f.amarillas), rojas: num(f.rojas),
      })), [...new Set([...jugaron, ...elegidas.map((f) => f.personaId), ...arqueros.map((a) => a.personaId)])]);
      if (arco) {
        const marcados = arqueros.map((a) => ({ personaId: a.personaId, recibidos: arqueros.length === 1 ? Number(contra) : num(a.recibidos) }));
        await guardarArco(partido.id, marcados);
        setArco({ ...arco, arqueros: marcados });
      }
      if (banca) { await guardarBanca(partido.id, tecnicos); setBanca({ ...banca, tecnicos }); }
      setEditando(false);
    } catch (x) { setError(x.message); }
    setGuardando(false);
  };
  const quitar = async () => {
    setError(''); setGuardando(true);
    try {
      await anotar(partido.id, null, null, []);
      if (arco) { await guardarArco(partido.id, []); setArco({ ...arco, arqueros: [] }); setArqueros([]); }
      if (banca) { await guardarBanca(partido.id, []); setBanca({ ...banca, tecnicos: [] }); setTecnicos([]); }
      setFavor(''); setContra(''); setFilas([]); setEditando(false);
    }
    catch (x) { setError(x.message); }
    setGuardando(false);
  };

  if (!editando) {
    if (!hay && !puede) return null;
    return (
      <div className="card">
        <div className="sobretitulo">Resultado</div>
        {hay ? (
          <>
            <div className="marcador">
              <span className="marcador-goles display">{partido.golesFavor} – {partido.golesContra}</span>
              <span className="marcador-texto">{textoResultado(partido)} contra {partido.rival}</span>
            </div>
            <Estadisticas partido={partido} />
            {arco?.arqueros.length > 0 && (
              <p className="ayuda abajo">Al arco: {arco.arqueros.map((a, i) => (
                <span key={a.personaId}>{i > 0 && (i === arco.arqueros.length - 1 ? ' y ' : ', ')}
                  <NombreConApodo id={a.personaId} nombre={convocables.find((j) => j.id === a.personaId)?.nombre ?? ''} enlace />
                  {arco.arqueros.length > 1 && ` (${a.recibidos === 0 ? 'valla invicta' : `recibió ${a.recibidos}`})`}
                </span>
              ))}.</p>
            )}
            {banca?.tecnicos.length > 0 && (
              <p className="ayuda abajo">Dirigió: {banca.tecnicos.map((id, i) => (
                <span key={id}>{i > 0 && (i === banca.tecnicos.length - 1 ? ' y ' : ', ')}
                  <NombreConApodo id={id} nombre={banca.sugeridos.find((t) => t.id === id)?.nombre ?? convocables.find((j) => j.id === id)?.nombre ?? ''} enlace />
                </span>
              ))}.</p>
            )}
            {partido.jugaron?.length > 0 && <p className="ayuda abajo">Jugaron {partido.jugaron.length}.</p>}
            {!partido.estadisticas.length && partido.golesFavor > 0 && <p className="ayuda abajo">Todavía no se anota quién hizo los goles.</p>}
          </>
        ) : <p className="vacio">Todavía no se anota el resultado.</p>}
        {puede && (
          <button className="btn secundario" style={{ marginTop: 14 }} onClick={abrir}>
            {hay ? 'Corregir resultado y estadísticas' : 'Poner resultado y estadísticas'}
          </button>
        )}
      </div>
    );
  }
  const asignados = filas.reduce((t, f) => t + num(f.goles), 0);
  return (
    <form className="card" onSubmit={guardar}>
      <div className="sobretitulo">Resultado</div>
      <label htmlFor="gf" style={{ marginTop: 0 }}>Goles del {partido.equipo}</label>
      <input id="gf" type="number" inputMode="numeric" min="0" max="99" required value={favor} onChange={(e) => setFavor(e.target.value)} />
      <label htmlFor="gc">Goles de {partido.rival}</label>
      <input id="gc" type="number" inputMode="numeric" min="0" max="99" required value={contra} onChange={(e) => setContra(e.target.value)} />

      {convocables.length > 0 && (
        <fieldset className="jugaron">
          <legend className="sobretitulo">¿Quiénes jugaron? <span className="jugaron-cuenta">{convocables.filter((j) => jugaron.has(j.id)).length}</span></legend>
          <p className="ayuda">Parte con los que dijeron que iban. Corrige si alguien no llegó o jugó sin avisar: cuenta para los partidos jugados de cada uno.</p>
          <div className="jugaron-lista">
            {convocables.map((j) => (
              <label key={j.id} className={`jugaron-item ${jugaron.has(j.id) ? 'si' : ''}`}>
                <input type="checkbox" checked={jugaron.has(j.id)} onChange={() => marcar(j.id)} />
                <NombreConApodo id={j.id} nombre={j.nombre} />
                {j.refuerzo && <span className="marca">refuerzo</span>}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {banca && <QuienDirigio banca={banca} tecnicos={tecnicos} setTecnicos={setTecnicos} />}

      {arco && <QuienAtajo arco={arco} arqueros={arqueros} setArqueros={setArqueros} contra={contra}
                           candidatos={convocables.filter((j) => jugaron.has(j.id) || arqueros.some((a) => a.personaId === j.id))} />}

      <div className="sobretitulo" style={{ marginTop: 18 }}>Goles, asistencias y tarjetas</div>
      {filas.map((f, i) => (
        <div className="fila-jugador" key={i}>
          <div className="fila-jugador-cabeza">
            <select aria-label="Jugador" value={f.personaId} onChange={(e) => cambiarFila(i, 'personaId', e.target.value)}>
              <option value="">Elige…</option>
              {opciones.map((j) => <option key={j.id} value={j.id}>{j.nombre}{j.refuerzo ? ' (refuerzo)' : ''}</option>)}
            </select>
            <button type="button" className="enlace" aria-label="Quitar jugador" onClick={() => setFilas(filas.filter((_, k) => k !== i))}>Quitar</button>
          </div>
          <div className="cifras-campos">
            {CAMPOS.map(([campo, texto, max]) => (
              <label key={campo}>{texto}
                <input type="number" inputMode="numeric" min="0" max={max} aria-label={`${texto} de este jugador`}
                       value={f[campo] ?? 0} onChange={(e) => cambiarFila(i, campo, e.target.value)} />
              </label>
            ))}
          </div>
        </div>
      ))}
      <button type="button" className="btn secundario chico" style={{ marginTop: 10 }}
              onClick={() => setFilas([...filas, { personaId: '', goles: 0, asistencias: 0, amarillas: 0, rojas: 0 }])}>
        + Agregar jugador
      </button>
      {favor !== '' && <p className="ayuda abajo">Goles asignados: {asignados} de {favor}. Si falta alguno (autogol del rival, por ejemplo), queda como "sin asignar". Agrega solo a quienes tuvieron algo que anotar.</p>}

      {error && <p className="error" role="alert">{error}</p>}
      <div className="botones">
        <button className="btn" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
        <button type="button" className="btn secundario" onClick={() => setEditando(false)}>Cancelar</button>
      </div>
      {hay && <p className="ayuda abajo"><button type="button" className="enlace" onClick={quitar}>Borrar el resultado</button></p>}
    </form>
  );
}

// Después del partido: jugador del partido (MVP), reacciones y comentarios (0027).
function DespuesDelPartido({ partido, yo }) {
  const charla = useCharla(partido, yo);
  if (charla.error) return <p className="ayuda abajo">No pudimos cargar los comentarios: {charla.error}</p>;
  if (!charla.datos) return null;
  const { mvp, reacciones, comentarios } = charla.datos;
  return (
    <>
      <JugadorDelPartido partido={partido} yo={yo} mvp={mvp} votar={charla.votar} />
      <div className="card charla-partido">
        <div className="sobretitulo">¿Qué te pareció el partido?</div>
        <Reacciones lista={reacciones} reaccionar={charla.reaccionarPartido} etiqueta="Reacciones al partido" siempreAbiertas />
      </div>
      <Comentarios comentarios={comentarios} acciones={charla} />
    </>
  );
}

function Fila({ r }) {
  return (
    <>
      <span className="nombre"><NombreConApodo id={r.personaId} nombre={r.nombre} enlace /></span>
      {r.asado && <span className="marca">tercer tiempo</span>}
      {r.nota && <span className="comentario">{r.nota}</span>}
    </>
  );
}

// arqueros: en "Voy" van juntos en una sola fila numerada, con el guante,
// porque cuentan como uno aunque vayan dos. Así el último número de la lista
// coincide con el total del título (el cuerpo técnico va en su propio grupo).
function Grupo({ titulo, clase, lista, arqueros = [], nota }) {
  if (!lista.length && !arqueros.length) return null;
  return (
    <section className="grupo">
      <h3 className={`grupo-titulo ${clase}`}>{titulo} <span>{lista.length + (arqueros.length ? 1 : 0)}</span></h3>
      {nota && <p className="ayuda">{nota}</p>}
      <ol className="nombres">
        {lista.map((r) => <li key={r.personaId ?? r.id}><Fila r={r} /></li>)}
        {arqueros.length > 0 && (
          <li className="arqueros">
            <span className="marca con-icono"><Icono nombre="guantes" size={14} />{arqueros.length > 1 ? `${arqueros.length} arqueros, cuentan como uno` : 'arquero'}</span>
            {arqueros.map((r) => <span key={r.personaId} className="arquero-fila"><Fila r={r} /></span>)}
          </li>
        )}
      </ol>
    </section>
  );
}

export default function Partido() {
  const { id } = useParams();
  const { persona } = useSesion();
  const { cargando, error, recargar, todos, responder, anotarResultado, sumarRefuerzo, quitarRefuerzo } = usePartidos(persona);
  const programar = useProgramar(persona);
  const partido = todos.find((p) => p.id === id);
  const jugado = partido ? partido.fecha < hoyIso() : false;

  if (cargando) return <p className="vacio suelto">Cargando…</p>;
  if (!partido && error) {
    return (
      <>
        <Link to="/partidos" className="volver">‹ Partidos</Link>
        <p className="error" role="alert">{error}</p>
        <button className="btn secundario" onClick={recargar}>Reintentar</button>
      </>
    );
  }
  if (!partido) {
    return (
      <>
        <Link to="/partidos" className="volver">‹ Partidos</Link>
        <p className="vacio suelto">No encontramos ese partido; puede que lo hayan quitado del calendario.</p>
      </>
    );
  }
  const voy = porEstado(partido, 'voy');
  const van = convocados(partido);
  const complejo = complejoDe(partido.equipo);
  return (
    <>
      <Link to="/partidos" className="volver">‹ Partidos</Link>
      <div className="sobretitulo">{partido.equipo}{partido.torneo ? ` · ${partido.torneo}` : ''}</div>
      <h1 className="titulo display">vs {partido.rival}</h1>
      <dl className="datos">
        <div><dt>Día</dt><dd>{fechaLarga(partido.fecha)}</dd></div>
        {partido.citacion && <div><dt>Citación</dt><dd>{partido.citacion}</dd></div>}
        {partido.horaInicio && <div><dt>Parte</dt><dd>{partido.horaInicio}</dd></div>}
        {partido.cancha && (
          <div><dt>Cancha</dt><dd>{complejo ? <EsquemaCanchas esquema={complejo.esquema} cancha={partido.cancha} /> : partido.cancha}</dd></div>
        )}
        {partido.tercerTiempo && <div><dt>Tercer tiempo</dt><dd>{partido.tercerTiempo}</dd></div>}
        {complejo && (
          <div style={{ gridColumn: '1 / -1' }}>
            <dt>Cómo llegar</dt>
            <dd>
              {complejo.waze && (
                <>
                  <a className="enlace" href={complejo.waze} target="_blank" rel="noreferrer">Waze</a>
                  {' · '}
                </>
              )}
              <a className="enlace" href={complejo.mapas} target="_blank" rel="noreferrer">Google Maps</a>
            </dd>
          </div>
        )}
      </dl>

      <Resultado key={`${partido.golesFavor}-${partido.golesContra}-${(partido.jugaron ?? []).join()}-${(partido.refuerzos ?? []).map((r) => r.personaId).join()}-${(partido.estadisticas ?? []).map((g) => `${g.personaId}.${g.goles}.${g.asistencias}.${g.amarillas}.${g.rojas}`).join()}`} partido={partido} anotar={anotarResultado} />

      {(jugado || tieneResultado(partido)) && <DespuesDelPartido partido={partido} yo={persona} />}

      <FotosDelPartido partido={partido} jugado={jugado} />

      {!jugado && (
        <div className="card">
          <div className="sobretitulo">¿Vas?</div>
          {partido.esMio
            ? <MiRespuesta key={partido.miRespuesta?.estado ?? 'sin'} partido={partido} responder={responder} />
            : <p className="vacio">Este partido es del {partido.equipo}. Responden los jugadores de ese plantel.</p>}
        </div>
      )}

      {/* Un partido ya jugado al que nadie respondió no deja una tarjeta vacía. */}
      {(!jugado || voy.length + porEstado(partido, 'duda').length + porEstado(partido, 'baja').length > 0) && (
      <div className="card">
        <Grupo titulo={jugado ? 'Dijeron que iban' : 'Voy'} clase="voy"
               lista={van.jugadores.filter((r) => !r.arquero)} arqueros={van.arqueros} />
        <Grupo titulo="Cuerpo técnico" clase="voy" lista={van.tecnicos} nota="Van, pero no cuentan como convocados." />
        <Grupo titulo="Dudas" clase="duda" lista={porEstado(partido, 'duda')} />
        <Grupo titulo="Bajas" clase="baja" lista={porEstado(partido, 'baja')} />
        {!jugado && <Grupo titulo="Sin responder" clase="pendiente" lista={sinResponder(partido)} />}
        {partido.plantel.length === 0 && voy.length === 0 && <p className="vacio">Este plantel todavía no tiene jugadores cargados.</p>}
        {partido.tercerTiempo && (
          <p className="conteo">{voy.filter((r) => r.asado).length} se quedan al tercer tiempo</p>
        )}
      </div>
      )}
      <Refuerzos partido={partido} sumar={sumarRefuerzo} quitar={quitarRefuerzo} />

      {programar.puedoCambiar(partido) && (
        <>
          {!jugado && <RecordarPorWhatsApp mensaje={(url) => recordatorioPartido(partido, url)} />}
          <Link to={`/partidos/${partido.id}/editar`} className="btn secundario" style={{ marginTop: 10 }}>Editar el partido</Link>
        </>
      )}
    </>
  );
}
