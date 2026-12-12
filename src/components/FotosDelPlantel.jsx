import { useEffect, useRef, useState } from 'react';
import { useSesion } from '../lib/sesion.jsx';
import { useFotosPlantel, revisarFotos, subirFotosPlantel, borrarFotoPlantel } from '../lib/fotosPlantel.js';
import { Grilla, Visor } from './FotosDelPartido.jsx';
import { plural } from '../lib/texto.js';
import { esVideo } from '../lib/fiesta.js';

// Las fotos y videos que suben los jugadores (de cualquier plantel) y el cuerpo
// técnico (0071 y 0074). Se guardan en el Drive del club, no en Supabase.
// alCargar avisa si puedo subir y cuántas hay.
export default function FotosDelPlantel({ partido, alCargar }) {
  const { persona } = useSesion();
  const { cargando, error, datos, recargar } = useFotosPlantel(partido.id, true);
  const input = useRef(null);
  const [avance, setAvance] = useState(null); // { i, total, fraccion }
  const [resultado, setResultado] = useState(null);
  const [abierta, setAbierta] = useState(null);
  const [borrando, setBorrando] = useState(false);
  const [confirmar, setConfirmar] = useState(null); // id de la foto a confirmar

  const fotos = (datos?.fotos ?? []).map((f) => ({ ...f, id: f.archivoId, filaId: f.id }));
  useEffect(() => {
    if (datos) alCargar?.({ puedoSubir: datos.puedoSubir, cuantas: datos.fotos.length });
  }, [datos]);

  const elegir = async (e) => {
    const archivos = [...(e.target.files ?? [])];
    e.target.value = '';
    if (!archivos.length) return;
    setResultado(null);
    const { ok, fuera } = revisarFotos(archivos);
    let fallados = [];
    if (ok.length) fallados = await subirFotosPlantel(partido.id, persona, ok, (i, total, fraccion) => setAvance(i < total ? { i, total, fraccion } : null));
    setAvance(null);
    const malos = new Set(fallados.map((f) => f.nombre));
    const subidos = ok.filter((a) => !malos.has(a.name));
    setResultado({ fotos: subidos.filter((a) => !esVideo(a)).length, videos: subidos.filter(esVideo).length, fuera: [...fuera, ...fallados] });
    await recargar();
  };

  const borrar = async (foto) => {
    setBorrando(true);
    try {
      await borrarFotoPlantel(partido.id, { id: foto.filaId });
      setAbierta(null);
      await recargar();
    } catch (x) { setResultado({ fotos: 0, videos: 0, fuera: [{ nombre: foto.tipo === 'video' ? 'El video' : 'La foto', motivo: x.message }] }); }
    setBorrando(false);
  };

  if (cargando && !datos) return <p className="vacio">Cargando fotos…</p>;
  if (error && !datos) return <p className="error">{error}</p>;

  return (
    <div className="fotos-plantel">
      {fotos.length === 0 && (
        <p className="vacio">{datos?.puedoSubir ? '¿Sacaste fotos o videos? Súbelos para que los vea todo el club.' : 'Nadie ha subido fotos ni videos de este partido.'}</p>
      )}
      {fotos.length > 0 && <Grilla fotos={fotos} abrir={setAbierta} />}

      {datos?.puedoSubir && (
        <div className="fiesta-subir" style={{ marginTop: 12 }}>
          <input ref={input} type="file" accept="image/*,video/*" multiple hidden onChange={elegir} />
          <button className={`btn${fotos.length ? ' secundario' : ''}`} disabled={!!avance} onClick={() => input.current?.click()}>
            {avance ? `Subiendo ${avance.i + 1} de ${avance.total}${avance.fraccion != null ? ` · ${Math.round(avance.fraccion * 100)}%` : ''}…` : 'Subir fotos o videos'}
          </button>
          {avance && (
            <>
              <div className="fiesta-barra" role="progressbar" aria-valuemin={0} aria-valuemax={avance.total} aria-valuenow={avance.i + (avance.fraccion ?? 0)}>
                <span style={{ width: `${Math.round(((avance.i + (avance.fraccion ?? 0)) / avance.total) * 100)}%` }} />
              </div>
              <p className="nota" style={{ textAlign: 'left' }}>No cierres la app hasta que termine{avance.fraccion != null ? ': los videos se suben de a poco' : ''}.</p>
            </>
          )}
        </div>
      )}
      {resultado && (
        <div role="status" className="fiesta-resultado">
          {resultado.fotos + resultado.videos > 0 && (
            <p className="respuesta">
              ¡Listo! {[resultado.fotos && plural(resultado.fotos, 'foto subida', 'fotos subidas'),
                        resultado.videos && plural(resultado.videos, 'video subido', 'videos subidos')].filter(Boolean).join(' y ')}. Gracias por compartir.
              {resultado.videos > 0 && ' Los videos pueden tardar unos minutos en verse mientras el Drive los prepara.'}
            </p>
          )}
          {resultado.fuera.length > 0 && (
            <div className="error">
              {resultado.fuera.length === 1 ? 'Una no se pudo subir:' : `${resultado.fuera.length} no se pudieron subir:`}
              <ul>{resultado.fuera.slice(0, 6).map((f, i) => <li key={i}>{f.nombre}: {f.motivo}.</li>)}</ul>
              {resultado.fuera.length > 6 && <p>…y {resultado.fuera.length - 6} más.</p>}
            </div>
          )}
        </div>
      )}
      <p className="nota" style={{ textAlign: 'left' }}>
        Fotos y videos de los jugadores de cualquier plantel y el cuerpo técnico (videos de hasta 300 MB). Quedan guardados en el Drive del club.
      </p>

      {abierta != null && fotos[abierta] && (
        <Visor fotos={fotos} indice={abierta} cambiar={setAbierta} cerrar={() => setAbierta(null)}
               acciones={(f) => (
                 <>
                   <span className="visor-autor">{f.tipo === 'video' ? 'Subido' : 'Subida'} por {f.nombre}</span>
                   {f.puedoBorrar && (confirmar === f.filaId
                     ? <button className="btn chico" disabled={borrando} onClick={() => borrar(f)}>{borrando ? 'Borrando…' : f.tipo === 'video' ? 'Sí, borrarlo' : 'Sí, borrarla'}</button>
                     : <button className="btn secundario chico" onClick={() => setConfirmar(f.filaId)}>Borrar</button>)}
                 </>
               )} />
      )}
    </div>
  );
}
