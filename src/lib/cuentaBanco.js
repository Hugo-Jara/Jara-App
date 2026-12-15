// Datos para transferir de una compra (migración 0075): quien pide la compra
// escribe la cuenta del proveedor (o la suya) y Hacienda la copia para crear el
// destinatario en el banco del club. Los ven solo quien pidió y Hacienda.
import { rutNormal, rutBonito } from './copa.js';

export const TIPOS_CUENTA = {
  corriente: 'Cuenta corriente',
  vista: 'Cuenta vista',
  rut: 'CuentaRUT',
  ahorro: 'Cuenta de ahorro',
  chequera: 'Chequera electrónica',
};

// Los bancos más comunes, para elegir rápido; "Otro" deja escribirlo.
export const BANCOS = [
  'BancoEstado', 'Banco de Chile / Edwards', 'Santander', 'BCI / MACH', 'Scotiabank', 'Itaú', 'Banco BICE',
  'Banco Security', 'Banco Falabella', 'Banco Ripley', 'Banco Consorcio', 'Banco Internacional',
  'Coopeuch', 'Tenpo', 'Mercado Pago', 'Prepago Los Héroes',
];
export const OTRO_BANCO = 'Otro';

export const cuentaVacia = () => ({ titular: '', rut: '', banco: '', bancoOtro: '', tipo: '', numero: '', correo: '' });

// Para editar una cuenta guardada: si el banco no está en la lista, va en "Otro".
export function cuentaEditable(c) {
  if (!c) return cuentaVacia();
  const enLista = BANCOS.includes(c.banco);
  return {
    titular: c.titular ?? '', rut: c.rut ? rutBonito(c.rut) : '',
    banco: enLista ? c.banco : (c.banco ? OTRO_BANCO : ''), bancoOtro: enLista ? '' : (c.banco ?? ''),
    tipo: c.tipo ?? '', numero: c.numero ?? '', correo: c.correo ?? '',
  };
}

export const cuentaEstaVacia = (c) =>
  !c || !['titular', 'rut', 'banco', 'bancoOtro', 'numero', 'correo'].some((k) => (c[k] ?? '').trim());

// Revisa lo escrito. Devuelve { error, cuenta }: cuenta es null si no se llenó
// nada (los datos son opcionales). La base vuelve a revisar todo igual.
export function revisarCuenta(c) {
  if (cuentaEstaVacia(c)) return { error: '', cuenta: null };
  const banco = (c.banco === OTRO_BANCO ? c.bancoOtro : c.banco).trim();
  const numero = (c.numero ?? '').replace(/[\s.-]/g, '');
  const correo = (c.correo ?? '').trim();
  const rut = rutNormal(c.rut);
  if ((c.titular ?? '').trim().length < 2) return { error: 'Datos para transferir: falta el nombre o razón social del titular.' };
  if (!(c.rut ?? '').trim()) return { error: 'Datos para transferir: falta el RUT del titular.' };
  if (!rut) return { error: 'Datos para transferir: el RUT no es válido. Revisa el dígito verificador.' };
  if (!banco) return { error: c.banco === OTRO_BANCO ? 'Datos para transferir: escribe el nombre del banco.' : 'Datos para transferir: elige el banco.' };
  if (!TIPOS_CUENTA[c.tipo]) return { error: 'Datos para transferir: elige el tipo de cuenta.' };
  if (!numero) return { error: 'Datos para transferir: falta el número de cuenta.' };
  if (!/^\d{4,20}$/.test(numero)) return { error: 'Datos para transferir: el número de cuenta lleva solo números.' };
  if (correo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) return { error: 'Datos para transferir: el correo no parece válido.' };
  return {
    error: '',
    cuenta: { titular: c.titular.trim().replace(/\s+/g, ' '), rut, banco, tipo: c.tipo, numero, correo: correo.toLowerCase() || null },
  };
}

// Las filas que se muestran y se copian. El RUT se copia sin puntos y con
// guion, que es lo que aceptan los formularios de los bancos.
export function filasCuenta(c) {
  return [
    { id: 'titular', etiqueta: 'Nombre o razón social', valor: c.titular, copia: c.titular },
    { id: 'rut', etiqueta: 'RUT', valor: rutBonito(c.rut), copia: c.rut },
    { id: 'banco', etiqueta: 'Banco', valor: c.banco, copia: c.banco },
    { id: 'tipo', etiqueta: 'Tipo de cuenta', valor: TIPOS_CUENTA[c.tipo] ?? c.tipo, copia: TIPOS_CUENTA[c.tipo] ?? c.tipo },
    { id: 'numero', etiqueta: 'N° de cuenta', valor: c.numero, copia: c.numero },
    ...(c.correo ? [{ id: 'correo', etiqueta: 'Correo', valor: c.correo, copia: c.correo }] : []),
  ];
}

export const textoCuenta = (c) => filasCuenta(c).map((f) => `${f.etiqueta}: ${f.copia}`).join('\n');
