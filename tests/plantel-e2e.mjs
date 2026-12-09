// Sumar o sacar jugadores del plantel (0073) en iPhone 13 y Pixel 7 emulados,
// modo demostración. Con `vite preview` corriendo (sin credenciales):
//   PLANTEL_TEST_URL=http://127.0.0.1:4182 node tests/plantel-e2e.mjs <carpeta-capturas>
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const url = process.env.PLANTEL_TEST_URL || 'http://127.0.0.1:4182';
const [destino] = process.argv.slice(2);
if (destino) await mkdir(destino, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });

async function probar(perfil) {
  const nombre = perfil.toLowerCase().replace(/\s+/g, '-');
  const context = await browser.newContext({ ...devices[perfil], timezoneId: 'America/Santiago', locale: 'es-CL' });
  const page = await context.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  page.on('dialog', (d) => d.accept());
  const foto = async (n, completa = false) => destino && page.screenshot({ path: join(destino, `${nombre}-${n}.png`), fullPage: completa });
  const desborde = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

  await page.goto(`${url}/planteles`);
  await page.getByRole('link', { name: 'Sumar o sacar jugadores' }).click();
  await page.getByText('Falta en la planilla (1)').waitFor();
  await foto('1-gestionar');

  await page.getByRole('button', { name: '+ Sumar jugador' }).click();
  await page.getByRole('button', { name: 'Sumar al plantel' }).click();
  await page.getByText('Falta el apellido materno.').waitFor();
  await page.getByLabel('Nombre').fill('Lateral');
  await page.getByLabel('Apellido paterno').fill('Nuevo');
  await page.getByLabel('Apellido materno').fill('Inventado');
  await page.getByLabel('RUT').fill('12.345.678-0');
  await page.getByRole('button', { name: 'Sumar al plantel' }).click();
  await page.getByText(/Este RUT no es válido/).waitFor();
  await page.getByLabel('RUT').fill('12.345.678-5');
  await page.getByLabel(/Correo/).fill('lateral@ejemplo.cl');
  await foto('2-formulario', true);
  await page.getByRole('button', { name: 'Sumar al plantel' }).click();
  await page.getByText('Lateral Nuevo quedó en el plantel. Puede entrar a la app con su correo.').waitFor();
  await page.getByText('Falta en la planilla (2)').waitFor();
  await foto('3-sumado');
  assert.equal(await desborde(), false, 'desborde horizontal');

  await page.locator('.plantel-gestion-fila', { hasText: 'Arquero Inventado' }).getByRole('button', { name: 'Sacar' }).click();
  await page.getByText('Arquero Inventado salió del plantel.').waitFor();
  await page.getByText('Falta en la planilla (3)').waitFor();
  assert.equal(await page.locator('.plantel-gestion-fila', { hasText: 'Profe Inventado' }).getByRole('button', { name: 'Sacar' }).count(), 0,
    'al cuerpo técnico no se le ofrece sacar');
  await foto('4-sacado', true);

  // El tesorero lo ve en Tesorería.
  await page.goto(`${url}/tesoreria`);
  await page.getByText(/Falta en la planilla/).waitFor();
  await page.getByText(/Falta en la planilla/).scrollIntoViewIfNeeded();
  await foto('5-tesoreria');
  assert.equal(await desborde(), false, 'desborde horizontal en Tesorería');
  assert.deepEqual(errores, []);
  await context.close();
  console.log(`  ok    ${perfil}`);
}

for (const p of ['iPhone 13', 'Pixel 7']) await probar(p);
await browser.close();
