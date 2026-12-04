import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ESCUDO } from '../lib/base.js';
import { SIN_CONEXION, esDemo } from '../lib/supabase.js';
import {
  AÑO_CLUB, ESTADOS, aFormulario, borrador, editar, equipoVacio, inscribir, jugadorVacio, linkDelEquipo,
  miLink, revisarEquipo, rutBonito, useCopaPublica, useMiEquipo,
} from '../lib/copa.js';
import { plural } from '../lib/texto.js';

// Inscripción a la Copa Jarita (0069). Página suelta, sin cuenta: la abre igual
// un socio desde Inicio que alguien de fuera con el link. Inscribe el delegado,
// con su equipo completo; nadie se inscribe solo.
//   /copa                 la copa, los equipos inscritos y el formulario
//   /copa/equipo/<código> el link del delegado: ver y corregir su lista

const HORA_CHILE = { timeZone: 'America/Santiago' };
// El cierre se guarda como la medianoche: se muestra el día anterior.
export function cierreTexto(cierre) {
  const d = new Date(new Date(cierre).getTime() - 60000);
  const t = d.toLocaleDateString('es-CL', { ...HORA_CHILE, weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '');
  const h = d.toLocaleTimeString('es-CL', { ...HORA_CHILE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return h === '23:59' ? t : `${t}, ${h}`;
}

function Cabecera({ nombre, conSesion }) {
  return (
    <>
      {conSesion && <Link to="/" className="copa-volver">← Volver a la app</Link>}
      <header className="barra">
        <img src={ESCUDO} alt="Escudo del Club Hugo Jara" />
        <div className="barra-texto">
          <div className="barra-nombre display">{nombre ?? 'Copa Jarita'}</div>
          <div className="barra-sub">Club Deportivo Hugo Jara · Ministerio de Deportes</div>
        </div>
      </header>
      {esDemo && <div className="aviso-demo">Modo demostración: los equipos son de ejemplo y nada se guarda.</div>}
    </>
  );
}

function SinCargar({ error, recargar }) {
  return (
    <div className="pagina suelta">
      <Cabecera />
      {error === SIN_CONEXION
        ? (<><p className="vacio" role="alert">{error}</p><button className="btn" onClick={recargar}>Reintentar</button></>)
        : <p className="vacio" role="alert">{error}</p>}
    </div>
  );
}

export default function Copa({ conSesion = false }) {
  const { pathname } = useLocation();
  const partes = pathname.split('/').filter(Boolean);
  if (partes[1] === 'equipo' && partes[2]) return <MiEquipo token={partes[2]} conSesion={conSesion} />;
  return <CopaPublica conSesion={conSesion} />;
}

// ---------------------------------------------------------------------------
function CopaPublica({ conSesion }) {
  const { cargando, error, copa, recargar } = useCopaPublica();
  const [paso, setPaso] = useState(() => (borrador.leer() ? 'form' : 'inicio'));
  const navegar = useNavigate();
  const mio = miLink.leer();

  if (cargando) return <div className="cargando">Cargando…</div>;
  if (!copa) return <SinCargar error={error} recargar={recargar} />;

  const enviar = async (e) => {
    const token = await inscribir(e);
    miLink.guardar({ token, nombre: e.nombre.trim() });
    borrador.guardar(null);
    navegar(`/copa/equipo/${token}?nuevo=1`);
  };

  return (
    <div className="pagina suelta copa">
      <Cabecera nombre={copa.nombre} conSesion={conSesion} />

      {mio && (
        <Link to={`/copa/equipo/${mio.token}`} className="card copa-mio">
          <div className="sobretitulo">Tu equipo</div>
          <strong>{mio.nombre}</strong> ya está inscrito desde este teléfono. Toca para verlo o corregirlo →
        </Link>
      )}

      {paso !== 'form' && (
        <section className="card">
          <div className="sobretitulo">{copa.abierta ? 'Inscripciones abiertas' : 'Inscripciones cerradas'}</div>
          <h1 className="accion-titulo display">Inscribe a tu equipo</h1>
          <ul className="copa-reglas">
            <li>Juegan socios del Jara y también gente de fuera.</li>
            <li>Se inscribe <strong>el equipo completo</strong>: de {copa.min} a {copa.max} jugadores, contando al delegado.</li>
            <li>Lo llena <strong>solo el delegado</strong>, una vez por equipo.</li>
            <li>{copa.abierta ? `Plazo: hasta el ${cierreTexto(copa.cierre)}.` : `Cerró el ${cierreTexto(copa.cierre)}.`}</li>
          </ul>
          {copa.abierta && paso === 'inicio' && (
            <div className="copa-quien">
              <button className="btn" onClick={() => setPaso('form')}>Soy el delegado: inscribir mi equipo</button>
              <button className="btn secundario" onClick={() => setPaso('jugador')}>Soy jugador, ¿qué hago?</button>
            </div>
          )}
          {paso === 'jugador' && (
            <div className="copa-jugador" role="status">
              <p><strong>No te inscribas solo.</strong> Pídele al delegado de tu equipo que te agregue a la lista; él necesita tu nombre, apellido, RUT y, si eres del Jara, el año en que entraste.</p>
              <p className="tenue">Si tu equipo ya está inscrito, aparece abajo. Si no tienes equipo, habla con los organizadores.</p>
              <button className="btn secundario" onClick={() => setPaso('inicio')}>Volver</button>
            </div>
          )}
        </section>
      )}

      {paso === 'form' && copa.abierta && (
        <FormEquipo min={copa.min} max={copa.max} inicial={borrador.leer()} recordar
                    textoEnviar="Inscribir equipo" onGuardar={enviar}
                    onCancelar={() => { borrador.guardar(null); setPaso('inicio'); }} />
      )}

      <section className="card">
        <div className="sobretitulo">Equipos inscritos ({copa.equipos.length})</div>
        {copa.equipos.length === 0 && <p className="tenue">Todavía no hay equipos. ¡Sé el primero!</p>}
        <ul className="copa-equipos">
          {copa.equipos.map((e) => (
            <li key={e.nombre}>
              <span className="copa-equipo-nombre">{e.nombre}</span>
              <span className="tenue">{e.camiseta} · {plural(e.jugadores, 'jugador', 'jugadores')}</span>
              <span className={`estado ${e.estado}`}>{ESTADOS[e.estado]}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
function MiEquipo({ token, conSesion }) {
  const { cargando, error, datos, recargar } = useMiEquipo(token);
  const nuevo = new URLSearchParams(useLocation().search).has('nuevo');
  const [editando, setEditando] = useState(false);
  const [guardado, setGuardado] = useState(false);

  useEffect(() => {
    if (datos) miLink.guardar({ token, nombre: datos.equipo.nombre });
  }, [datos, token]);

  if (cargando) return <div className="cargando">Cargando…</div>;
  if (!datos) return <SinCargar error={error} recargar={recargar} />;
  const { copa, equipo, puede_editar: puedeEditar } = datos;

  return (
    <div className="pagina suelta copa">
      <Cabecera nombre={copa.nombre} conSesion={conSesion} />

      {nuevo && !guardado && (
        <section className="card copa-listo" role="status">
          <div className="sobretitulo">Equipo inscrito</div>
          <h1 className="accion-titulo display">¡Listo, {equipo.nombre} está inscrito!</h1>
          <p>Los organizadores lo van a revisar. <strong>Guarda este link</strong>: con él ves cómo va tu equipo y corriges la lista hasta el {cierreTexto(copa.cierre)}.</p>
        </section>
      )}
      {guardado && <p className="copa-ok" role="status">Cambios guardados. Tu equipo vuelve a quedar por revisar.</p>}

      <CopiarLink token={token} />

      {copa.como_pagar && (
        <section className="card">
          <div className="sobretitulo">Cómo pagar la inscripción</div>
          <p className="copa-pagar">{copa.como_pagar}</p>
          <p className={`estado ${equipo.pagado ? 'aprobado' : 'pendiente'}`}>{equipo.pagado ? 'Pago recibido' : 'Pago pendiente'}</p>
        </section>
      )}

      {editando ? (
        <FormEquipo min={copa.min} max={copa.max} inicial={aFormulario(equipo)} textoEnviar="Guardar cambios"
                    onCancelar={() => setEditando(false)}
                    onGuardar={async (e) => { await editar(token, e); setEditando(false); setGuardado(true); await recargar(); }} />
      ) : (
        <section className="card">
          <div className="copa-cabeza">
            <div>
              <div className="sobretitulo">Tu equipo</div>
              <h2 className="accion-titulo">{equipo.nombre}</h2>
              <p className="tenue">Camiseta {equipo.camiseta} · celular del delegado {equipo.telefono}</p>
            </div>
            <span className={`estado ${equipo.estado}`}>{ESTADOS[equipo.estado]}</span>
          </div>
          {equipo.estado === 'rechazado' && equipo.comentario && <p className="copa-comentario">Los organizadores dicen: {equipo.comentario}</p>}
          <ListaJugadores jugadores={equipo.jugadores} />
          {puedeEditar
            ? <button className="btn secundario" style={{ marginTop: 16 }} onClick={() => { setEditando(true); setGuardado(false); }}>Corregir la lista</button>
            : <p className="tenue copa-nota">{copa.abierta ? 'Este equipo no se puede corregir. Habla con los organizadores.' : 'Las inscripciones cerraron. Para cambios, habla con los organizadores.'}</p>}
        </section>
      )}
      <Link to="/copa" className="ver-mas">Ver todos los equipos inscritos</Link>
    </div>
  );
}

export function ListaJugadores({ jugadores, conRut = true }) {
  return (
    <ol className="copa-lista">
      {jugadores.map((j, i) => (
        <li key={`${j.rut}-${i}`}>
          <span className="copa-num">{i + 1}</span>
          <span className="copa-persona">
            <strong>{j.apellido}, {j.nombre}</strong>{j.delegado && <span className="etiqueta">Delegado</span>}
            <span className="tenue">{conRut && j.rut ? `${rutBonito(j.rut)} · ` : ''}{j.anio ? `En el Jara desde ${j.anio}` : 'No es del Jara'}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function CopiarLink({ token }) {
  const [copiado, setCopiado] = useState(false);
  const link = linkDelEquipo(token);
  const copiar = async () => {
    try { await navigator.clipboard.writeText(link); setCopiado(true); setTimeout(() => setCopiado(false), 2500); }
    catch { /* se puede copiar a mano */ }
  };
  return (
    <section className="card copa-link">
      <div className="sobretitulo">Tu link de delegado</div>
      <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Link del equipo" />
      <button type="button" className="btn chico" onClick={copiar}>{copiado ? 'Link copiado' : 'Copiar link'}</button>
      <p className="tenue">Mándatelo por WhatsApp para no perderlo. No lo compartas con el resto: con él se corrige la lista.</p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Formulario del equipo: datos del equipo, el delegado (jugador 1) y el resto.
function FormEquipo({ min, max, inicial, textoEnviar, onGuardar, onCancelar, recordar = false }) {
  const [e, setE] = useState(() => inicial ?? equipoVacio());
  const [mostrar, setMostrar] = useState(false);
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);
  const revision = useMemo(() => revisarEquipo(e, min, max), [e, min, max]);
  const anios = useMemo(() => {
    const hoy = new Date().getFullYear();
    return Array.from({ length: hoy - AÑO_CLUB + 1 }, (_, i) => hoy - i);
  }, []);

  useEffect(() => { if (recordar) borrador.guardar(e); }, [e, recordar]);

  const set = (campo) => (ev) => setE({ ...e, [campo]: ev.target.value });
  const setJ = (i, campo) => (ev) => setE({ ...e, jugadores: e.jugadores.map((j, k) => (k === i ? { ...j, [campo]: ev.target.value } : j)) });
  const agregar = () => setE({ ...e, jugadores: [...e.jugadores, jugadorVacio()] });
  const quitar = (i) => setE({ ...e, jugadores: e.jugadores.filter((_, k) => k !== i) });
  const err = (k) => (mostrar ? revision.campos[k] : '');
  const faltan = Math.max(0, min - e.jugadores.length);

  const enviar = async (ev) => {
    ev.preventDefault();
    setMostrar(true);
    if (revision.general) { setError(revision.general); return; }
    setError(''); setGuardando(true);
    try { await onGuardar(e); }
    catch (x) { setError(x.message); setGuardando(false); }
  };

  const Campo = ({ id, etiqueta, valor, onChange, error: msg, ...resto }) => (
    <div className="copa-campo">
      <label htmlFor={id}>{etiqueta}</label>
      <input id={id} value={valor} onChange={onChange} aria-invalid={!!msg} {...resto} />
      {msg && <span className="copa-error">{msg}</span>}
    </div>
  );

  const jugador = (j, i) => (
    <fieldset key={i} className={`bloque copa-jugador-form ${j.delegado ? 'delegado' : ''}`}>
      <legend>{j.delegado ? 'Tú, el delegado (también juegas)' : `Jugador ${i + 1}`}</legend>
      <div className="copa-dos">
        {Campo({ id: `j${i}-nombre`, etiqueta: 'Nombre', valor: j.nombre, onChange: setJ(i, 'nombre'), error: err(`j${i}-nombre`), maxLength: 60, autoComplete: j.delegado ? 'given-name' : 'off' })}
        {Campo({ id: `j${i}-apellido`, etiqueta: 'Apellido', valor: j.apellido, onChange: setJ(i, 'apellido'), error: err(`j${i}-apellido`), maxLength: 60, autoComplete: j.delegado ? 'family-name' : 'off' })}
      </div>
      <div className="copa-dos">
        {Campo({ id: `j${i}-rut`, etiqueta: 'RUT', valor: j.rut, onChange: setJ(i, 'rut'), error: err(`j${i}-rut`), placeholder: '12.345.678-5', maxLength: 12, autoComplete: 'off' })}
        <div className="copa-campo">
          <label htmlFor={`j${i}-anio`}>Año de ingreso al Jara</label>
          <select id={`j${i}-anio`} value={j.anio} onChange={setJ(i, 'anio')}>
            <option value="">No es del Jara</option>
            {anios.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
      </div>
      {j.delegado && Campo({ id: 'telefono', etiqueta: 'Tu celular (para que te contacten los organizadores)', valor: e.telefono, onChange: set('telefono'), error: err('telefono'), inputMode: 'tel', autoComplete: 'tel', placeholder: '+56 9 1234 5678', maxLength: 20 })}
      {!j.delegado && <button type="button" className="copa-quitar" onClick={() => quitar(i)}>Quitar jugador {i + 1}</button>}
    </fieldset>
  );

  return (
    <form className="card copa-form" onSubmit={enviar} noValidate>
      <div className="sobretitulo">{inicial?.nombre && !recordar ? 'Corregir equipo' : 'Inscripción del equipo'}</div>
      <div className="copa-dos">
        {Campo({ id: 'nombre-equipo', etiqueta: 'Nombre del equipo', valor: e.nombre, onChange: set('nombre'), error: err('nombre'), maxLength: 40 })}
        {Campo({ id: 'camiseta', etiqueta: 'Color de camiseta', valor: e.camiseta, onChange: set('camiseta'), error: err('camiseta'), maxLength: 30, placeholder: 'Ej.: roja con negro' })}
      </div>

      {e.jugadores.map(jugador)}

      <div className="copa-contador" aria-live="polite">
        <strong>{plural(e.jugadores.length, 'jugador', 'jugadores')}</strong>
        <span className="tenue">{faltan ? ` · ${faltan === 1 ? 'falta 1' : `faltan ${faltan}`} para el mínimo de ${min}` : ` · mínimo ${min}, máximo ${max}`}</span>
      </div>
      {e.jugadores.length < max && (
        <button type="button" className="btn secundario" onClick={agregar}>+ Agregar jugador</button>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      <div className="botones">
        {onCancelar && <button type="button" className="btn secundario" onClick={onCancelar} disabled={guardando}>Cancelar</button>}
        <button className="btn" disabled={guardando || faltan > 0}>
          {guardando ? 'Guardando…' : faltan ? (faltan === 1 ? 'Falta 1 jugador' : `Faltan ${faltan} jugadores`) : textoEnviar}
        </button>
      </div>
    </form>
  );
}
