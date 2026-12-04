import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const base = 'http://127.0.0.1:4173/CERCADETI/';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const pageErrors = [];
await page.route('https://nominatim.openstreetmap.org/search**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ lat: '38.084', lon: '-0.944', display_name: 'Orihuela, Alicante, España' }]) }));
await page.route('https://overpass-api.de/api/interpreter', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ elements: [] }) }));
await page.route('https://overpass.kumi.systems/api/interpreter', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ elements: [] }) }));
page.on('pageerror', (error) => pageErrors.push(error.message));

try {
  const response = await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 });
  if (!response?.ok()) throw new Error(`La portada respondió ${response?.status()}`);
  await page.waitForFunction(() => !!window.cercaMap, { timeout: 15000 });

  const manifest = await page.evaluate(async () => {
    const response = await fetch('./manifest.webmanifest');
    if (!response.ok) throw new Error('No carga manifest.webmanifest');
    const data = await response.json();
    const start = new URL(data.start_url, location.href);
    const scope = new URL(data.scope, location.href);
    const icons = await Promise.all(data.icons.map(async (icon) => {
      const result = await fetch(icon.src);
      return { src: icon.src, ok: result.ok };
    }));
    return { data, start: start.pathname, scope: scope.pathname, icons };
  });
  if (manifest.data.display !== 'standalone') throw new Error('El manifest no declara display standalone');
  if (!manifest.start.startsWith('/CERCADETI/')) throw new Error('start_url sale del subdirectorio GitHub Pages');
  if (!manifest.scope.startsWith('/CERCADETI/')) throw new Error('scope sale del subdirectorio GitHub Pages');
  if (manifest.icons.some((icon) => !icon.ok)) throw new Error('Falta uno de los iconos PWA: ' + JSON.stringify(manifest.icons));

  const registration = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? { scope: reg.scope, active: !!reg.active } : null;
  });
  if (!registration?.active || !registration.scope.includes('/CERCADETI/')) {
    throw new Error('El Service Worker no está activo en el scope de Cerca de Ti: ' + JSON.stringify(registration));
  }

  const cookieBanner = page.locator('#cookieBanner');
  if (!(await cookieBanner.isHidden())) await page.getByRole('button', { name: 'Entendido' }).click();

  if ((await page.locator('#locationButton').innerText()).includes('Pilar')) {
    throw new Error('La ciudad inicial sigue fijada a Pilar.');
  }
  await page.locator('#locationButton').click();
  await page.locator('#localityInput').fill('Orihuela');
  await page.locator('#applyLocationBtn').click();
  await page.waitForFunction(() => document.getElementById('listingTitle')?.textContent.includes('Orihuela'), { timeout: 15000 });

  if (!(await page.locator('#adPhotos').evaluate((el) => el.multiple))) {
    throw new Error('El formulario no permite seleccionar varias fotografías.');
  }
  if (!(await page.locator('#adPhotos').getAttribute('accept')).includes('image/jpeg')) {
    throw new Error('El selector de fotografías no restringe los formatos permitidos.');
  }
  if (!(await page.locator('#adBanner').isHidden()) || !(await page.locator('#adFooter').isHidden())) {
    throw new Error('Hay un espacio de AdSense visible sin identificadores/CMP.');
  }
  if (await page.locator('#campaignForm, #cfgCampaignsEnabled, #cookieAds, [data-nav-tab="featured"]').count()) {
    throw new Error('Se ha encontrado una interfaz antigua de pagos, campañas o destacados.');
  }

  const widths = [320, 360, 375, 390, 430, 768, 820, 1024, 1280, 1440];
  const report = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    await page.waitForTimeout(120);
    const layout = await page.evaluate(() => {
      const results = document.querySelector('#cards') || document.querySelector('.results');
      const bottom = document.querySelector('.bottom-nav');
      const map = document.querySelector('#localMap');
      return {
        viewport: innerWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
        resultColumns: results ? getComputedStyle(results).gridTemplateColumns.split(' ').length : 0,
        bottomNav: bottom ? getComputedStyle(bottom).display !== 'none' : false,
        mapWidth: Math.round(map?.getBoundingClientRect().width || 0),
        mapHeight: Math.round(map?.getBoundingClientRect().height || 0),
        tileHosts: [...new Set([...document.querySelectorAll('#localMap img.leaflet-tile')].map((tile) => {
          try { return new URL(tile.src).hostname; } catch { return ''; }
        }).filter(Boolean))],
      };
    });
    if (layout.document > width + 2 || layout.body > width + 2) {
      throw new Error('Desbordamiento horizontal en ' + width + 'px: ' + JSON.stringify(layout));
    }
    if (width <= 767 && layout.resultColumns !== 1) {
      throw new Error('El directorio no queda en una columna a ' + width + 'px: ' + JSON.stringify(layout));
    }
    if (width <= 767 && !layout.bottomNav) throw new Error('No aparece la navegación móvil a ' + width + 'px');
    if (width >= 768 && layout.bottomNav) throw new Error('La navegación móvil aparece en escritorio/tablet a ' + width + 'px');
    if (layout.mapWidth < 200 || layout.mapHeight < 180) throw new Error('El mapa no tiene dimensiones útiles: ' + JSON.stringify(layout));
    if (layout.tileHosts.some((host) => host.includes('cartocdn.com') || host.includes('maptiler') || host.includes('mapbox'))) {
      throw new Error('Se ha detectado un proveedor de teselas que puede exigir clave API: ' + JSON.stringify(layout.tileHosts));
    }
    report.push(layout);
    await page.screenshot({ path: `repair-test-${width}.png`, fullPage: true });
  }

  if (pageErrors.length) throw new Error('Errores JavaScript de página: ' + pageErrors.join(' | '));

  await fs.writeFile('repair-test-report.json', JSON.stringify({
    base, manifest, registration, responsive: report, pageErrors
  }, null, 2));
  console.log('REPAIR_SMOKE_OK');
  console.log(JSON.stringify({ manifest, registration, responsive: report }, null, 2));
} finally {
  await browser.close();
}

// Responsive smoke test revision: 2026-12-04.

// Final smoke test version aligned with the repaired service worker.
