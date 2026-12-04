// El Excel que bajan los organizadores de la copa (src/lib/xlsx.js).
//   node --test tests/xlsx.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { crearXlsxBytes, nombresDeHoja } from '../src/lib/xlsx.js';

// Lee el zip (sin comprimir) y devuelve { nombre: texto }.
function leerZip(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const fuera = {};
  let p = 0;
  while (v.getUint32(p, true) === 0x04034b50) {
    const metodo = v.getUint16(p + 8, true);
    const tam = v.getUint32(p + 18, true);
    const ln = v.getUint16(p + 26, true), lx = v.getUint16(p + 28, true);
    const nombre = new TextDecoder().decode(b.subarray(p + 30, p + 30 + ln));
    const datos = b.subarray(p + 30 + ln + lx, p + 30 + ln + lx + tam);
    fuera[nombre] = new TextDecoder().decode(metodo ? inflateRawSync(datos) : datos);
    p += 30 + ln + lx + tam;
  }
  return fuera;
}

test('arma un zip con las hojas y escapa el texto', () => {
  const b = crearXlsxBytes([
    { nombre: 'Resumen', filas: [['Equipo', 'Jugadores'], ['Los <Inventados> & Cía', 7]], negritas: [0] },
    { nombre: 'Ñuñoa FC', filas: [['', 'Apellido'], [1, 'Pérez']] },
  ]);
  const z = leerZip(b);
  assert.ok(z['xl/workbook.xml'].includes('name="Ñuñoa FC"'));
  assert.ok(z['xl/worksheets/sheet1.xml'].includes('Los &lt;Inventados&gt; &amp; Cía'));
  assert.ok(z['xl/worksheets/sheet1.xml'].includes('<v>7</v>'));
  assert.ok(z['xl/worksheets/sheet2.xml'].includes('Pérez'));
  assert.ok(z['[Content_Types].xml'].includes('sheet2.xml'));
});

test('nombres de hoja válidos para Excel y sin repetirse', () => {
  const n = nombresDeHoja(['A/B', 'Un nombre de equipo larguísimo que no cabe', 'a/b', '']);
  assert.equal(n[0], 'A B');
  assert.ok(n[1].length <= 31);
  assert.equal(n[2], 'a b 2');
  assert.equal(n[3], 'Hoja');
});
