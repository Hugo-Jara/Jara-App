// Datos para transferir en Compras (0075) en iPhone 13 y Pixel 7 emulados,
// modo demostración. Con `vite preview` corriendo (sin credenciales):
//   CUENTA_TEST_URL=http://127.0.0.1:4183 node tests/compras-cuenta-e2e.mjs <carpeta-capturas>
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const url = process.env.CUENTA_TEST_URL || 'http://127.0.0.1:4183';
const [destino] = process.argv.slice(2);
if (destino) await mkdir(destino, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
const cotizacion = { name: 'cotizacion.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 cotización inventada') };

async function probar(perfil) {
  const nombre = perfil.toLowerCase().replace(/\s+/g, '-');
  const context = await browser.newContext({ ...devices[perfil], timezoneId: 'America/Santiago', locale: 'es-CL' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url });
  const page = await context.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  page.on('dialog', (d) => d.accept());
  const foto = async (n, completa = false) => destino && page.screenshot({ path: join(destino, `${nombre}-${n}.png`), fullPage: completa });
  const desborde = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  const portapapeles = () => page.evaluate(() => navigator.clipboard.readText());

  // Hacienda ve los datos de una compra aprobada y los copia.
  await page.goto(`${url}/compras`);
  const carne = page.locator('.item', { hasText: 'Carne para el asado' });
  await carne.locator('.cuenta').waitFor();
  await carne.scrollIntoViewIfNeeded();
  await foto('1-hacienda-ve-datos');
  await carne.getByRole('button', { name: 'Copiar N° de cuenta' }).click();
  await carne.getByRole('button', { name: 'Copiar N° de cuenta' }).getByText('Copiado').waitFor();
  assert.equal(await portapapeles(), '29012345678');
  await carne.getByRole('button', { name: 'Copiar RUT' }).click();
  assert.equal(await portapapeles(), '76123456-0', 'el RUT se copia sin puntos');
  await carne.getByRole('button', { name: 'Copiar todo' }).click();
  await carne.getByRole('button', { name: 'Copiados' }).waitFor();
  const todo = await portapapeles();
  assert.match(todo, /Nombre o razón social: Carnicería El Novillo Inventado SpA\nRUT: 76123456-0\nBanco: BancoEstado\nTipo de cuenta: Cuenta corriente\nN° de cuenta: 29012345678\nCorreo: pagos@novillo-inventado.cl/);
  await foto('2-copiado');
  assert.equal(await desborde(), false, 'desborde horizontal');

  // Pedir una compra con los datos de la cuenta del proveedor.
  await page.getByRole('button', { name: 'Pedir una compra' }).click();
  await page.getByLabel('Qué quieres comprar').fill('Arriendo de toldo');
  await page.getByLabel('Cuánto sale (en pesos)').fill('120000');
  await page.getByLabel(/Cotización/).setInputFiles(cotizacion);
  await page.getByRole('button', { name: 'Agregar datos de la cuenta' }).click();
  await page.getByLabel('Nombre o razón social del titular').fill('Toldos Inventados Ltda.');
  await page.getByLabel('RUT del titular').fill('76.123.456-1');
  await page.getByLabel('Banco', { exact: true }).selectOption('Santander');
  await page.getByLabel('Tipo de cuenta', { exact: true }).selectOption('vista');
  await page.getByLabel('Número de cuenta').fill('7001-2345-67');
  await page.getByRole('button', { name: 'Enviar solicitud' }).click();
  await page.getByText(/el RUT no es válido/).waitFor();
  await page.getByLabel('RUT del titular').fill('76.123.456-0');
  await page.getByLabel('Correo para el aviso de la transferencia (opcional)').fill('toldos@inventado.cl');
  const nota = page.getByLabel('Comentario para Hacienda (opcional)');
  await nota.fill('x'.repeat(250));
  assert.equal((await nota.inputValue()).length, 200, 'el comentario tiene tope de 200');
  await nota.fill('El toldo se arma el viernes: transferir antes del jueves.');
  await page.getByText('57/200').waitFor();
  await nota.scrollIntoViewIfNeeded();
  await foto('3-formulario-con-cuenta');
  assert.equal(await desborde(), false, 'desborde horizontal en el formulario');
  await page.getByRole('button', { name: 'Enviar solicitud' }).click();
  const toldo = page.locator('.item', { hasText: 'Arriendo de toldo' });
  await toldo.locator('.cuenta').waitFor();
  assert.equal(await toldo.locator('.item-nota').textContent(), '“El toldo se arma el viernes: transferir antes del jueves.”');
  assert.equal(await toldo.locator('.cuenta-fila', { hasText: 'N° de cuenta' }).locator('.cuenta-valor').textContent(), '7001234567');
  assert.equal(await toldo.locator('.cuenta-fila', { hasText: 'RUT' }).locator('.cuenta-valor').textContent(), '76.123.456-0');
  await toldo.scrollIntoViewIfNeeded();
  await foto('4-pedida-con-cuenta');

  // Agregar los datos a una compra ya enviada.
  const conos = page.locator('.item', { hasText: 'Conos y petos' });
  await conos.getByText('Sin datos para transferir').waitFor();
  await conos.getByRole('button', { name: 'Agregar datos para transferir' }).click();
  await conos.getByLabel('Nombre o razón social del titular').fill('Jugador de Ejemplo');
  await conos.getByLabel('RUT del titular').fill('12.345.678-5');
  await conos.getByLabel('Banco', { exact: true }).selectOption('Otro');
  await conos.getByLabel('Nombre del banco').fill('Banco Inventado');
  await conos.getByLabel('Tipo de cuenta', { exact: true }).selectOption('rut');
  await conos.getByLabel('Número de cuenta').fill('12345678');
  await conos.scrollIntoViewIfNeeded();
  await foto('5-agregar-despues', true);
  await conos.getByRole('button', { name: 'Guardar datos' }).click();
  await conos.locator('.cuenta').waitFor();
  assert.equal(await conos.locator('.cuenta-fila', { hasText: 'Banco' }).locator('.cuenta-valor').textContent(), 'Banco Inventado');
  assert.equal(await conos.locator('.cuenta-fila', { hasText: 'Tipo de cuenta' }).locator('.cuenta-valor').textContent(), 'CuentaRUT');

  // Link público sin cuenta: el mismo formulario.
  await page.goto(`${url}/solicitar/demo-20-anos`);
  await page.getByRole('button', { name: 'Agregar datos de la cuenta' }).click();
  await page.getByLabel('Nombre o razón social del titular').waitFor();
  await page.getByText('Datos para transferir (opcional)').scrollIntoViewIfNeeded();
  await foto('6-link-publico');
  assert.equal(await desborde(), false, 'desborde horizontal en el link público');

  assert.deepEqual(errores, []);
  await context.close();
  console.log(`  ok    ${perfil}`);
}

for (const p of ['iPhone 13', 'Pixel 7']) await probar(p);
await browser.close();
