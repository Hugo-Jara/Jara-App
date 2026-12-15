// Fotos y videos del plantel (0071 y 0074) en iPhone 13 y Pixel 7 emulados, modo demostración.
// Ejecutar con `vite preview` corriendo (sin credenciales) y Playwright + Chromium:
//   FOTOS_TEST_URL=http://127.0.0.1:4181 node tests/fotos-plantel-e2e.mjs <carpeta-capturas> <foto1.jpg> <foto2.jpg> <video.webm>
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const url = process.env.FOTOS_TEST_URL || 'http://127.0.0.1:4181';
const [destino, ...fotos] = process.argv.slice(2);
assert.ok(fotos.length >= 3, 'Faltan dos fotos y un video de prueba');
if (destino) await mkdir(destino, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });

async function probar(perfil) {
  const nombre = perfil.toLowerCase().replace(/\s+/g, '-');
  const context = await browser.newContext({ ...devices[perfil], timezoneId: 'America/Santiago', locale: 'es-CL' });
  const page = await context.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  const foto = async (n) => destino && page.screenshot({ path: join(destino, `${nombre}-${n}.png`) });
  const desborde = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

  // Partido con fotos de la liga: dos pestañas, parte en la liga.
  await page.goto(`${url}/partidos/p4`);
  const liga = page.getByRole('tab', { name: /De la liga/ });
  const plantel = page.getByRole('tab', { name: /Del plantel/ });
  await liga.waitFor();
  assert.equal(await liga.getAttribute('aria-selected'), 'true');
  await page.getByText('Fotos', { exact: true }).scrollIntoViewIfNeeded();
  await foto('1-pestana-liga');

  await plantel.click();
  await page.getByText('¿Sacaste fotos o videos?').waitFor();
  await foto('2-plantel-vacio');

  // Subir dos fotos.
  const [selector] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Subir fotos o videos' }).click()]);
  assert.match(await page.locator('input[type=file]').last().getAttribute('accept'), /video\/\*/);
  await selector.setFiles(fotos.slice(0, 3));
  await page.getByText('Subiendo 1 de 3').waitFor();
  await foto('3-subiendo');
  await page.getByText(/Subiendo 3 de 3 · \d+%/).waitFor({ timeout: 20000 });
  await foto('3b-subiendo-video');
  await page.getByText('¡Listo! 2 fotos subidas y 1 video subido').waitFor({ timeout: 20000 });
  await page.getByRole('tab', { name: 'Del plantel · 3' }).waitFor();
  await page.getByRole('button', { name: 'Ver video 3' }).waitFor();
  await foto('4-subidas');

  // El video se abre con reproductor.
  await page.getByRole('button', { name: 'Ver video 3' }).click();
  await page.getByRole('dialog').locator('video').waitFor();
  await page.getByText('Subido por').waitFor();
  await foto('4b-video-abierto');
  await page.getByRole('button', { name: 'Cerrar' }).click();
  assert.equal(await desborde(), false, 'desborde horizontal');

  // Visor con autor y borrar con confirmación.
  await page.getByRole('button', { name: 'Ver foto 1' }).last().click();
  await page.getByText(/Subida por/).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar' }).click();
  await foto('5-visor-confirmar');
  await page.getByRole('button', { name: 'Sí, borrarla' }).click();
  await page.getByRole('tab', { name: 'Del plantel · 2' }).waitFor();

  // Un partido de hoy en adelante no muestra fotos del plantel; uno jugado sin fotos de la liga sí.
  await page.goto(`${url}/partidos/p1`);
  await page.getByRole('heading', { name: /vs/ }).waitFor();
  assert.equal(await page.getByRole('tab', { name: /Del plantel/ }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Subir fotos o videos' }).count(), 0);
  await page.goto(`${url}/partidos/p6`);
  await page.getByRole('heading', { name: /vs/ }).waitFor();
  await page.getByRole('tab', { name: /Del plantel/ }).click();
  await page.getByRole('button', { name: 'Subir fotos o videos' }).scrollIntoViewIfNeeded();
  await foto('6-ayer-sin-liga');

  assert.deepEqual(errores, []);
  await context.close();
  console.log(`ok ${perfil}`);
}

try {
  await probar('iPhone 13');
  await probar('Pixel 7');
} finally { await browser.close(); }
