import { DEFAULT_CENTER, DEFAULT_LOCALITY, DEFAULT_RADIUS_KM } from './app-config.js';
import { isOpenNow } from './search-utils.js';

export const GOOGLE_PLACES_ENABLED = false;

const OVERPASS_LOCAL_CACHE_PREFIX = 'cerca_osm_cache_v3_';
const OVERPASS_LOCAL_TTL_MS = 10 * 60_000;
const GEOCODE_CACHE_PREFIX = 'cerca_nominatim_cache_v1_';
const GEOCODE_CACHE_TTL_MS = 30 * 24 * 60 * 60_000;

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));

let localMap = null;
let ownCluster = null;
let osmCluster = null;
let locationMarker = null;
let mapCenter = [...DEFAULT_CENTER];
let activePlace = DEFAULT_LOCALITY;
let activeRadiusKm = DEFAULT_RADIUS_KM;
let activeMapFilter = 'Todos';
let currentOwnListings = [];
let currentOsmPois = [];
let osmAbort = null;
let osmTimer = null;
let lastBoundsKey = '';
let nominatimQueue = Promise.resolve();
let lastNominatimRequestAt = 0;

function poiCategoryInfo(tags) {
  const shop = tags.shop || '';
  const amenity = tags.amenity || '';
  const highway = tags.highway || '';
  if (highway === 'bus_stop') return { emoji: '🚌', group: 'Servicios', label: 'Parada de autobús' };
  if (/restaurant|cafe|bar|fast_food|pub|ice_cream/.test(amenity)) {
    return { emoji: '🍽️', group: 'Comer', label: 'Hostelería' };
  }
  if (/pharmacy|doctors|dentist|clinic|hospital/.test(amenity)) {
    return { emoji: '💊', group: 'Salud', label: 'Salud / Farmacia' };
  }
  if (amenity === 'fuel') return { emoji: '⛽', group: 'Motor', label: 'Gasolinera' };
  if (/atm|bank/.test(amenity)) return { emoji: '🏦', group: 'Servicios', label: 'Cajero / Banco' };
  if (/car|tyres|motorcycle/.test(shop) || /car_repair/.test(tags.craft || '')) {
    return { emoji: '🚗', group: 'Motor', label: 'Motor / Taller' };
  }
  if (/hairdresser|beauty/.test(shop)) {
    return { emoji: '💇', group: 'Servicios', label: 'Peluquería / Belleza' };
  }
  if (/hardware|doityourself|furniture|garden_centre/.test(shop) || /plumber|electrician|carpenter/.test(tags.craft || '')) {
    return { emoji: '🛠️', group: 'Hogar', label: 'Hogar / Reformas' };
  }
  if (/supermarket|convenience|mall|bakery|butcher|greengrocer|clothes|shoes/.test(shop)) {
    return { emoji: '🛍️', group: 'Tiendas', label: 'Comercio / Tienda' };
  }
  if (shop) return { emoji: '🏪', group: 'Tiendas', label: 'Comercio local' };
  if (tags.craft || tags.office) return { emoji: '💼', group: 'Hogar', label: 'Profesional / Servicios' };
  return { emoji: '📍', group: 'Servicios', label: 'Lugar cercano' };
}

function matchesMapFilter(group) {
  if (activeMapFilter === 'Todos') return true;
  if (activeMapFilter === 'Comer') return /comer|hostel|rest|bar|cafe/i.test(group);
  if (activeMapFilter === 'Salud') return /salud|farm|clin/i.test(group);
  if (activeMapFilter === 'Tiendas') return /tiend|comerc|super/i.test(group);
  if (activeMapFilter === 'Hogar') return /hogar|repar|craft|fontan/i.test(group);
  if (activeMapFilter === 'Motor') return /motor|taller|gasolin/i.test(group);
  return true;
}

function getCachedOverpass(key) {
  try {
    const raw = localStorage.getItem(OVERPASS_LOCAL_CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.ts > OVERPASS_LOCAL_TTL_MS) {
      localStorage.removeItem(OVERPASS_LOCAL_CACHE_PREFIX + key);
      return null;
    }
    return parsed.elements || [];
  } catch {
    return null;
  }
}

function saveCachedOverpass(key, elements) {
  try {
    const payload = JSON.stringify({ ts: Date.now(), elements });
    localStorage.setItem(OVERPASS_LOCAL_CACHE_PREFIX + key, payload);
  } catch {
    // ignore storage quota errors
  }
}

function showSearchAreaButton(visible) {
  const btn = $('mapSearchAreaBtn');
  if (btn) btn.hidden = !visible;
}

export function closePoiSheet() {
  const sheet = $('mapPoiSheet');
  if (sheet) sheet.hidden = true;
}

export function openPoiSheet(data) {
  const sheet = $('mapPoiSheet');
  if (!sheet) return;
  const badge = $('mapPoiBadge');
  const title = $('mapPoiTitle');
  const meta = $('mapPoiMeta');
  const actions = $('mapPoiActions');

  if (data.type === 'own') {
    const item = data.item;
    const isFeat = !!(item.is_featured || item.plan === 'featured');
    badge.className = 'ad-badge';
    badge.style.background = isFeat ? 'var(--accent-soft)' : 'var(--primary-soft)';
    badge.style.color = isFeat ? 'var(--accent-ink)' : 'var(--primary-dark)';
    badge.textContent = isFeat ? '⭐ Destacado · Ficha verificada' : '✓ Negocio en Cerca de Ti';
    title.textContent = item.title;
    const st = isOpenNow(item.opening_hours);
    const openStr = st === true ? ' · Abierto ahora' : st === false ? ' · Cerrado' : '';
    meta.textContent = `${item.category} · ${[item.address, item.locality].filter(Boolean).join(', ')}${openStr}`;

    const phone = String(item.contact_phone || '').replace(/[^0-9]/g, '');
    const tel = String(item.contact_phone || '').trim();
    const gmaps = `https://www.openstreetmap.org/?mlat=${item.latitude}&mlon=${item.longitude}#map=18/${item.latitude}/${item.longitude}`;

    actions.innerHTML =
      (tel ? `<a class="btn btn-call" href="tel:${esc(tel)}" data-track="call_click" data-id="${esc(item.id)}">📞 Llamar</a>` : '') +
      (phone ? `<a class="btn btn-whatsapp" href="https://wa.me/${phone}" target="_blank" rel="noopener" data-track="whatsapp_click" data-id="${esc(item.id)}">💬 WhatsApp</a>` : '') +
      `<button type="button" class="btn btn-outline" id="poiOpenDetailBtn">Ver ficha</button>` +
      `<a class="btn btn-outline" href="${gmaps}" target="_blank" rel="noopener">🗺️ Mapa</a>`;

    const detailBtn = $('poiOpenDetailBtn');
    if (detailBtn) {
      detailBtn.addEventListener('click', () => {
        window.openBusinessDetail?.(item.id);
      });
    }
  } else {
    const poi = data.poi;
    badge.className = 'ad-badge';
    badge.style.background = 'var(--surface-alt)';
    badge.style.color = 'var(--muted)';
    badge.textContent = `${poi.emoji} ${poi.label} · OpenStreetMap`;
    title.textContent = poi.name;
    meta.textContent = poi.address || 'Ubicación aproximada en OpenStreetMap';
    const osmUrl = `https://www.openstreetmap.org/?mlat=${poi.lat}&mlon=${poi.lon}#map=18/${poi.lat}/${poi.lon}`;

    actions.innerHTML =
      `<a class="btn btn-outline" href="${osmUrl}" target="_blank" rel="noopener">📍 Ver en el mapa</a>` +
      `<button type="button" class="btn btn-primary" id="poiClaimBtn">¿Es tu negocio? Reclámalo gratis</button>`;

    const claimBtn = $('poiClaimBtn');
    if (claimBtn) {
      claimBtn.addEventListener('click', () => {
        closePoiSheet();
        window.openClaimModal?.({
          title: poi.name,
          category: poi.group === 'Comer' ? 'Hostelería' : poi.group,
          locality: poi.city || activePlace,
          address: poi.address,
          latitude: poi.lat,
          longitude: poi.lon,
          osm_id: poi.osmId,
        });
      });
    }
  }

  sheet.hidden = false;
}

function renderOwnMarkers() {
  if (!localMap || !ownCluster) return;
  ownCluster.clearLayers();
  for (const item of currentOwnListings) {
    if (item.latitude == null || item.longitude == null) continue;
    if (!matchesMapFilter(item.category)) continue;
    const isFeat = !!(item.is_featured || item.plan === 'featured');
    const marker = window.L.marker([Number(item.latitude), Number(item.longitude)], {
      zIndexOffset: isFeat ? 900 : 600,
      icon: window.L.divIcon({
        className: 'cerca-marker',
        html: `<div class="cerca-pin ${isFeat ? 'featured' : 'own'}"><span>${isFeat ? '★' : '📍'}</span></div>`,
        iconSize: [36, 42],
        iconAnchor: [18, 40],
      }),
    });
    marker.on('click', () => openPoiSheet({ type: 'own', item }));
    ownCluster.addLayer(marker);
  }
}

function renderOsmMarkers() {
  if (!localMap || !osmCluster) return;
  osmCluster.clearLayers();
  for (const poi of currentOsmPois) {
    if (!matchesMapFilter(poi.group)) continue;
    const marker = window.L.marker([poi.lat, poi.lon], {
      icon: window.L.divIcon({
        className: 'osm-place-marker',
        html: `<span>${poi.emoji}</span>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      }),
    });
    marker.on('click', () => openPoiSheet({ type: 'osm', poi }));
    osmCluster.addLayer(marker);
  }
}

export function setOwnMapListings(rows) {
  currentOwnListings = Array.isArray(rows) ? rows : [];
  renderOwnMarkers();
}

export async function loadOsmPlaces(force = false) {
  if (!localMap || localMap.getZoom() < 13) return;
  const b = localMap.getBounds();
  const south = b.getSouth();
  const west = b.getWest();
  const north = b.getNorth();
  const east = b.getEast();
  const key = [south, west, north, east].map((v) => v.toFixed(3)).join(',');
  if (!force && key === lastBoundsKey) return;
  lastBoundsKey = key;
  showSearchAreaButton(false);

  const cached = getCachedOverpass(key);
  if (cached) {
    currentOsmPois = parseOsmElements(cached);
    renderOsmMarkers();
    return;
  }

  if (osmAbort) osmAbort.abort();
  osmAbort = new AbortController();

  try {
    const bbox = [south, west, north, east].join(',');
    const query = '[out:json][timeout:25];(' +
      'node["name"]["shop"](' + bbox + ');' +
      'way["name"]["shop"](' + bbox + ');' +
      'relation["name"]["shop"](' + bbox + ');' +
      'node["name"]["amenity"](' + bbox + ');' +
      'way["name"]["amenity"](' + bbox + ');' +
      'relation["name"]["amenity"](' + bbox + ');' +
      'node["name"]["craft"](' + bbox + ');' +
      'way["name"]["craft"](' + bbox + ');' +
      'relation["name"]["craft"](' + bbox + ');' +
      ');out center tags;';
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        Accept: 'application/json',
      },
      body: 'data=' + encodeURIComponent(query),
      signal: osmAbort.signal,
    });
    if (!res.ok) return;
    const data = await res.json();
    const elements = Array.isArray(data?.elements) ? data.elements : [];
    saveCachedOverpass(key, elements);
    currentOsmPois = parseOsmElements(elements);
    renderOsmMarkers();
  } catch (err) {
    if (err.name !== 'AbortError') {
      console.warn('Overpass en espera:', err.message);
    }
  }
}

function parseOsmElements(elements) {
  const out = [];
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    const tags = el.tags || {};
    const name = tags.name;
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const info = poiCategoryInfo(tags);
    const city = tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || '';
    const address = [tags['addr:street'], tags['addr:housenumber'], city].filter(Boolean).join(', ');
    out.push({
      osmId: `${el.type || 'node'}/${el.id}`,
      name,
      lat,
      lon,
      city,
      address,
      emoji: info.emoji,
      group: info.group,
      label: info.label,
    });
  }
  return out;
}

function getCachedGeocode(query) {
  try {
    const raw = localStorage.getItem(GEOCODE_CACHE_PREFIX + query.toLowerCase());
    if (!raw) return null;
    const cached = JSON.parse(raw);
    if (Date.now() - cached.ts > GEOCODE_CACHE_TTL_MS || !Array.isArray(cached.coords)) {
      localStorage.removeItem(GEOCODE_CACHE_PREFIX + query.toLowerCase());
      return null;
    }
    return cached.coords;
  } catch {
    return null;
  }
}

function saveCachedGeocode(query, coords) {
  try {
    localStorage.setItem(
      GEOCODE_CACHE_PREFIX + query.toLowerCase(),
      JSON.stringify({ ts: Date.now(), coords })
    );
  } catch {
    // ignore storage quota errors
  }
}

export async function geocodeLocality(queryText) {
  const query = String(queryText || '').trim();
  const coords = query.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (coords) return [Number(coords[1]), Number(coords[2])];
  if (query.toLowerCase() === 'pilar de la horadada') return [...DEFAULT_CENTER];
  if (!query) throw new Error('Escribe una localidad para buscarla.');

  const cached = getCachedGeocode(query);
  if (cached) return cached;

  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.search = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    limit: '1',
    countrycodes: 'es',
    addressdetails: '1',
  }).toString();

  const request = nominatimQueue.then(async () => {
    const delay = Math.max(0, 1100 - (Date.now() - lastNominatimRequestAt));
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    lastNominatimRequestAt = Date.now();

    const response = await fetch(url.toString(), {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error('No se pudo localizar esa zona.');
    const results = await response.json();
    const first = Array.isArray(results) ? results[0] : null;
    if (!first) throw new Error('No se encontró la localidad en España.');

    const result = [Number(first.lat), Number(first.lon)];
    if (!result.every(Number.isFinite)) throw new Error('La ubicación recibida no es válida.');
    saveCachedGeocode(query, result);
    return result;
  });
  nominatimQueue = request.then(() => undefined, () => undefined);
  return request;
}

export async function centerMapOnPlace(placeName, radiusKm = activeRadiusKm) {
  activePlace = placeName || DEFAULT_LOCALITY;
  activeRadiusKm = Number(radiusKm) || DEFAULT_RADIUS_KM;
  if (!localMap) return;
  try {
    const center = await geocodeLocality(activePlace);
    mapCenter = center;
    const zoom = Math.max(12, Math.min(16, Math.round(16 - Math.log2(Math.max(1, activeRadiusKm)))));
    localMap.setView(center, zoom);
    if (locationMarker) {
      locationMarker.setLatLng(center).setPopupContent(`<b>${esc(activePlace)}</b> · Radio ${activeRadiusKm} km`);
    }
    loadOsmPlaces(true);
  } catch (err) {
    console.warn(err.message);
  }
}

export function centerOnUserGps(onLocate) {
  if (!navigator.geolocation) {
    return Promise.reject(new Error('Tu navegador no admite geolocalización.'));
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const here = [pos.coords.latitude, pos.coords.longitude];
        mapCenter = here;
        if (localMap) {
          localMap.setView(here, 16);
          if (locationMarker) {
            locationMarker.setLatLng(here).setPopupContent('<b>Tu ubicación actual</b>');
          }
          loadOsmPlaces(true);
        }
        onLocate?.({ lat: here[0], lon: here[1] });
        resolve({ lat: here[0], lon: here[1] });
      },
      () => reject(new Error('No se pudo obtener tu ubicación. Revisa el permiso GPS del navegador.')),
      { enableHighAccuracy: true, timeout: 12_000 }
    );
  });
}

export function initMap() {
  const L = window.L;
  const container = $('localMap');
  if (!L || !container) return;

  localMap = L.map(container, {
    zoomControl: false,
    scrollWheelZoom: true,
    preferCanvas: true,
  }).setView(DEFAULT_CENTER, 15);
  window.cercaMap = localMap;

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    subdomains: ['a', 'b', 'c'],
    maxZoom: 19,
    maxNativeZoom: 19,
    updateWhenIdle: true,
    keepBuffer: 2,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  }).addTo(localMap);

  L.control.zoom({ position: 'bottomright' }).addTo(localMap);

  const createCluster = (opts) =>
    typeof L.markerClusterGroup === 'function'
      ? L.markerClusterGroup(opts)
      : L.layerGroup();

  osmCluster = createCluster({ maxClusterRadius: 42, disableClusteringAtZoom: 17 });
  ownCluster = createCluster({ maxClusterRadius: 34, disableClusteringAtZoom: 16 });
  localMap.addLayer(osmCluster);
  localMap.addLayer(ownCluster);

  locationMarker = L.circleMarker(DEFAULT_CENTER, {
    radius: 8,
    color: '#fff',
    weight: 3,
    fillColor: '#0E7C86',
    fillOpacity: 1,
  })
    .addTo(localMap)
    .bindPopup('<b>Explorando Cerca de Ti</b>');

  localMap.on('moveend', () => {
    showSearchAreaButton(true);
    clearTimeout(osmTimer);
    osmTimer = setTimeout(() => loadOsmPlaces(false), 750);
  });

  // Wire map UI buttons
  document.querySelectorAll('[data-map-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeMapFilter = btn.dataset.mapFilter || 'Todos';
      document.querySelectorAll('[data-map-filter]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderOwnMarkers();
      renderOsmMarkers();
    });
  });

  $('mapSearchAreaBtn')?.addEventListener('click', () => loadOsmPlaces(true));
  $('mapCenterGpsBtn')?.addEventListener('click', () => {
    centerOnUserGps().catch((e) => alert(e.message));
  });
  $('closePoiSheetBtn')?.addEventListener('click', closePoiSheet);
  $('mapOpenFullBtn')?.addEventListener('click', () => {
    const c = localMap.getCenter();
    window.open(
      `https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lng}#map=${localMap.getZoom()}/${c.lat}/${c.lng}`,
      '_blank',
      'noopener,noreferrer'
    );
  });

  loadOsmPlaces(true);
  setTimeout(() => localMap.invalidateSize(), 180);
}
