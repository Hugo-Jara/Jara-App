import { useState } from 'react';
import { BANCOS, OTRO_BANCO, TIPOS_CUENTA, filasCuenta, textoCuenta, cuentaEditable, revisarCuenta } from '../lib/cuentaBanco.js';

// Datos para transferir de una compra (0075).
//   CamposCuenta: los campos, dentro del formulario de la compra.
//   EditarCuenta: agregar o cambiar los datos de una compra ya enviada.
//   VerCuenta: los datos con un botón para copiar cada uno o todos juntos.

export function CamposCuenta({ valor, onCambio, prefijo = 'cta', abierto: abiertoInicial = false, sinCuenta = false }) {
  const [abierto, setAbierto] = useState(abiertoInicial || !!(valor.titular || valor.numero));
  const set = (campo) => (e) => onCambio({ ...valor, [campo]: e.target.value });
  const id = (c) => `${prefijo}-${c}`;
  if (!abierto) {
    return (
      <fieldset className="bloque">
        <legend>Datos para transferir (opcional)</legend>
        <p className="ayuda">Si Hacienda tiene que transferirle al proveedor (o a ti), deja aquí los datos de la cuenta. Así no hay que mandar una foto.</p>
        <button type="button" className="btn chico secundario cuenta-abrir" onClick={() => setAbierto(true)}>Agregar datos de la cuenta</button>
      </fieldset>
    );
  }
  return (
    <fieldset className="bloque">
      <legend>Datos para transferir (opcional)</legend>
      <p className="ayuda">{sinCuenta ? 'Los ve solo Hacienda.' : 'Los ven solo tú y Hacienda.'}</p>
      <label htmlFor={id('titular')}>Nombre o razón social del titular</label>
      <input id={id('titular')} maxLength={100} value={valor.titular} onChange={set('titular')} autoComplete="off"
             placeholder="Ej.: Comercial Los Aromos SpA" />
      <label htmlFor={id('rut')}>RUT del titular</label>
      <input id={id('rut')} maxLength={14} value={valor.rut} onChange={set('rut')} autoComplete="off" placeholder="76.123.456-7" />
      <label htmlFor={id('banco')}>Banco</label>
      <select id={id('banco')} value={valor.banco} onChange={set('banco')}>
        <option value="">Elige el banco</option>
        {BANCOS.map((b) => <option key={b} value={b}>{b}</option>)}
        <option value={OTRO_BANCO}>Otro banco</option>
      </select>
      {valor.banco === OTRO_BANCO && (
        <>
          <label htmlFor={id('banco-otro')}>Nombre del banco</label>
          <input id={id('banco-otro')} maxLength={60} value={valor.bancoOtro} onChange={set('bancoOtro')} />
        </>
      )}
      <label htmlFor={id('tipo')}>Tipo de cuenta</label>
      <select id={id('tipo')} value={valor.tipo} onChange={set('tipo')}>
        <option value="">Elige el tipo</option>
        {Object.entries(TIPOS_CUENTA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <label htmlFor={id('numero')}>Número de cuenta</label>
      <input id={id('numero')} inputMode="numeric" maxLength={30} value={valor.numero} onChange={set('numero')} autoComplete="off" />
      <label htmlFor={id('correo')}>Correo para el aviso de la transferencia (opcional)</label>
      <input id={id('correo')} type="email" maxLength={120} value={valor.correo} onChange={set('correo')} autoComplete="off" />
    </fieldset>
  );
}

// Agregar, cambiar o borrar los datos de una compra ya enviada.
export function EditarCuenta({ itemId, cuenta, onGuardar, onCancelar }) {
  const [valor, setValor] = useState(cuentaEditable(cuenta));
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [borrando, setBorrando] = useState(false);
  const hacer = async (datos) => {
    setError(''); setOcupado(true);
    try { await onGuardar(datos); } catch (e) { setError(e.message); setOcupado(false); }
  };
  const enviar = (e) => {
    e.preventDefault();
    const r = revisarCuenta(valor);
    if (r.error) return setError(r.error);
    if (!r.cuenta) return setError('Llena los datos de la cuenta, o cancela.');
    hacer(r.cuenta);
  };
  return (
    <form className="cuenta-editar" onSubmit={enviar}>
      <CamposCuenta valor={valor} onCambio={(v) => { setValor(v); setError(''); }} prefijo={`cta-e${itemId}`} abierto />
      {error && <p className="error" role="alert">{error}</p>}
      {borrando ? (
        <div className="item-comentario">
          ¿Borrar los datos para transferir de esta compra?
          <div className="botones chicos">
            <button type="button" className="btn chico" disabled={ocupado} onClick={() => hacer(null)}>{ocupado ? 'Borrando…' : 'Sí, borrar'}</button>
            <button type="button" className="btn chico secundario" disabled={ocupado} onClick={() => setBorrando(false)}>Cancelar</button>
          </div>
        </div>
      ) : (
        <div className="botones chicos">
          <button className="btn chico" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar datos'}</button>
          <button type="button" className="btn chico secundario" disabled={ocupado} onClick={onCancelar}>Cancelar</button>
          {cuenta && <button type="button" className="enlace" disabled={ocupado} onClick={() => setBorrando(true)}>Borrar datos</button>}
        </div>
      )}
    </form>
  );
}

async function copiarTexto(texto) {
  try { await navigator.clipboard.writeText(texto); return true; }
  catch { window.prompt('Copia el dato:', texto); return false; }
}

// Los datos con un botón para copiar cada uno y otro para copiar todo.
export function VerCuenta({ cuenta }) {
  const [copiado, setCopiado] = useState('');
  const copiar = async (id, texto) => {
    if (await copiarTexto(texto)) { setCopiado(id); setTimeout(() => setCopiado((c) => (c === id ? '' : c)), 1800); }
  };
  return (
    <div className="cuenta">
      <div className="cuenta-cabeza">
        <span className="cuenta-titulo">Datos para transferir</span>
        <button type="button" className="btn chico secundario cuenta-todo" onClick={() => copiar('todo', textoCuenta(cuenta))}>
          {copiado === 'todo' ? 'Copiados' : 'Copiar todo'}
        </button>
      </div>
      <dl className="cuenta-filas">
        {filasCuenta(cuenta).map((f) => (
          <div key={f.id} className="cuenta-fila">
            <dt>{f.etiqueta}</dt>
            <dd>
              <span className="cuenta-valor">{f.valor}</span>
              <button type="button" className="cuenta-copiar" aria-label={`Copiar ${f.etiqueta}`} onClick={() => copiar(f.id, f.copia)}>
                {copiado === f.id ? 'Copiado' : 'Copiar'}
              </button>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
