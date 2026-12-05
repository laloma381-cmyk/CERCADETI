import { DEFAULT_CENTER, DEFAULT_LOCALITY, DEFAULT_RADIUS_KM } from './app-config.js';
import { isOpenNow } from './search-utils.js';

export const GOOGLE_PLACES_ENABLED = false;

const OVERPASS_LOCAL_CACHE_PREFIX = 'cerca_osm_cache_v2_';
const OVERPASS_LOCAL_TTL_MS = 10 * 60_000;
const GEOCODE_CACHE_PREFIX = 'cerca_geocode_v1_';
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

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
let radiusCircle = null;
let baseMapLayer = null;
let activeMapStyle = 'liberty';
let mapCenter = [...DEFAULT_CENTER];
let activePlace = DEFAULT_LOCALITY;
let activeRadiusKm = DEFAULT_RADIUS_KM;
let activeMapFilter = 'Todos';
let activeMapSearch = '';
let currentOwnListings = [];
let currentOsmPois = [];
let osmAbort = null;
let osmTimer = null;
let lastBoundsKey = '';

function poiCategoryInfo(tags) {
  const shop = tags.shop || '';
  const amenity = tags.amenity || '';
  const highway = tags.highway || '';
  if (highway === 'bus_stop' || tags.public_transport === 'platform') return { emoji: '🚌', group: 'Transporte', label: 'Transporte público' };
  if (tags.tourism) return { emoji: '📸', group: 'Turismo', label: 'Lugar de interés turístico' };
  if (tags.historic) return { emoji: '🏛️', group: 'Cultura', label: 'Lugar histórico' };
  if (tags.leisure) return { emoji: '🌳', group: 'Ocio', label: 'Ocio y espacios verdes' };
  if (tags.natural) return { emoji: '🏞️', group: 'Naturaleza', label: 'Lugar natural' };
  if (tags.railway || tags.aeroway) return { emoji: '🚉', group: 'Transporte', label: 'Estación / transporte' };
  if (/restaurant|cafe|bar|fast_food|pub|ice_cream/.test(amenity)) {
    return { emoji: '🍽️', group: 'Comer', label: 'Hostelería' };
  }
  if (/pharmacy|doctors|dentist|clinic|hospital|veterinary/.test(amenity)) {
    return { emoji: '💊', group: 'Salud', label: 'Salud / Farmacia' };
  }
  if (/school|university|college|library|theatre|cinema|museum|arts_centre|community_centre|place_of_worship/.test(amenity)) return { emoji: '🎭', group: 'Cultura', label: 'Cultura y educación' };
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
  if (/herbalist|health_food|chemist/.test(shop)) return { emoji: '🌿', group: 'Remedios', label: 'Herbolario / salud natural' };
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
  if (activeMapFilter === 'Remedios') return /remedios/i.test(group);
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

function setMapStatus(message = '') {
  const status = $('mapStatus');
  if (!status) return;
  status.textContent = message;
  status.hidden = !message;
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
    badge.className = 'ad-badge';
    badge.style.background = 'var(--primary-soft)';
    badge.style.color = 'var(--primary-dark)';
    badge.textContent = '✓ Negocio en Cerca de Ti';
    title.textContent = item.title;
    const st = isOpenNow(item.opening_hours);
    const openStr = st === true ? ' · Abierto ahora' : st === false ? ' · Cerrado' : '';
    meta.textContent = `${item.category} · ${[item.address, item.locality].filter(Boolean).join(', ')}${openStr}`;

    const phone = String(item.contact_phone || '').replace(/[^0-9]/g, '');
    const tel = String(item.contact_phone || '').trim();
    const gmaps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${item.latitude},${item.longitude}`)}`;

    actions.innerHTML =
      (tel ? `<a class="btn btn-call" href="tel:${esc(tel)}" data-track="call_click" data-id="${esc(item.id)}">📞 Llamar</a>` : '') +
      (phone ? `<a class="btn btn-whatsapp" href="https://wa.me/${phone}" target="_blank" rel="noopener" data-track="whatsapp_click" data-id="${esc(item.id)}">💬 WhatsApp</a>` : '') +
      `<button type="button" class="btn btn-outline" id="poiOpenDetailBtn">Ver ficha</button>` +
      `<a class="btn btn-outline" href="${gmaps}" target="_blank" rel="noopener noreferrer">🗺️ Abrir en Google Maps</a>`;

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
    const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${poi.lat},${poi.lon}`)}`;

    actions.innerHTML =
      `<a class="btn btn-outline" href="${googleMapsUrl}" target="_blank" rel="noopener noreferrer">📍 Abrir en Google Maps</a>` +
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
    const featured = item.created_by_admin === true || item.plan === 'admin';
    const marker = window.L.marker([Number(item.latitude), Number(item.longitude)], {
      zIndexOffset: featured ? 1100 : 600,
      icon: window.L.divIcon({
        className: featured ? 'cerca-marker featured-marker' : 'cerca-marker',
        html: featured
          ? `<div class="cerca-pin own featured"><span>★</span></div>`
          : `<div class="cerca-pin own"><span>📍</span></div>`,
        iconSize: featured ? [42, 48] : [36, 42],
        iconAnchor: featured ? [21, 46] : [18, 40],
      }),
    });
    marker.on('click', () => { window.focusBusinessCard?.(item.id); openPoiSheet({ type: 'own', item }); });
    ownCluster.addLayer(marker);
  }
}

function renderOsmMarkers() {
  if (!localMap || !osmCluster) return;
  osmCluster.clearLayers();
  const terms = activeMapSearch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/\s+/).filter(Boolean);
  for (const poi of currentOsmPois) {
    if (!matchesMapFilter(poi.group)) continue;
    const haystack = `${poi.name} ${poi.label} ${poi.address} ${poi.city}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (terms.length && !terms.every((term) => haystack.includes(term))) continue;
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

let ownGeocodeRunning = false;

export function setOwnMapListings(rows) {
  currentOwnListings = Array.isArray(rows) ? rows : [];
  renderOwnMarkers();
  if (!ownGeocodeRunning) void geocodeMissingOwnListingCoordinates();
}

async function geocodeMissingOwnListingCoordinates() {
  ownGeocodeRunning = true;
  try {
    const pending = currentOwnListings.filter((item) =>
      (item.latitude == null || item.longitude == null) && item.address && item.locality
    ).slice(0, 20);
    for (const item of pending) {
      if (!currentOwnListings.includes(item)) continue;
      try {
        const [lat, lon] = await geocodeLocality(`${item.address}, ${item.locality}`);
        item.latitude = lat;
        item.longitude = lon;
        renderOwnMarkers();
      } catch (error) {
        console.info('Cerca de Ti · ficha sin coordenadas:', item.title, error.message);
      }
    }
  } finally {
    ownGeocodeRunning = false;
  }
}

export function focusMapListing(id, itemOverride = null) {
  const item = currentOwnListings.find((row) => String(row.id) === String(id)) || itemOverride;
  if (!item || item.latitude == null || item.longitude == null || !localMap) return false;
  if (!currentOwnListings.some((row) => String(row.id) === String(id))) {
    currentOwnListings.push(item);
    renderOwnMarkers();
  }
  localMap.setView([Number(item.latitude), Number(item.longitude)], Math.max(16, localMap.getZoom()), { animate: true });
  requestAnimationFrame(() => localMap?.invalidateSize({ pan: false }));
  openPoiSheet({ type: 'own', item });
  return true;
}

export function setMapSearchQuery(query = '') {
  activeMapSearch = String(query || '').trim();
  renderOsmMarkers();
}

export async function loadOsmPlaces(force = false) {
  if (!localMap || !activePlace || localMap.getZoom() < 11) return;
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
    setMapStatus(currentOsmPois.length ? '' : 'No hay puntos de interés guardados en esta zona.');
    return;
  }

  if (osmAbort) osmAbort.abort();
  osmAbort = new AbortController();
  setMapStatus('Buscando comercios y puntos de interés de OpenStreetMap…');

  try {
    const bbox = `${south},${west},${north},${east}`;
    const query = `[out:json][timeout:25];(
      node["name"]["shop"](${bbox});way["name"]["shop"](${bbox});
      node["name"]["amenity"~"restaurant|cafe|bar|fast_food|pub|ice_cream|pharmacy|doctors|dentist|clinic|hospital|veterinary|school|university|college|library|theatre|cinema|museum|arts_centre|community_centre|place_of_worship|fuel|atm|bank"](${bbox});
      way["name"]["amenity"~"restaurant|cafe|bar|fast_food|pub|ice_cream|pharmacy|doctors|dentist|clinic|hospital|veterinary|school|university|college|library|theatre|cinema|museum|arts_centre|community_centre|place_of_worship|fuel|atm|bank"](${bbox});
      node["highway"="bus_stop"]["name"](${bbox});way["highway"="bus_stop"]["name"](${bbox});
      node["name"]["craft"](${bbox});way["name"]["craft"](${bbox});
      node["name"]["office"](${bbox});way["name"]["office"](${bbox});
      node["name"]["tourism"](${bbox});way["name"]["tourism"](${bbox});
      node["name"]["historic"](${bbox});way["name"]["historic"](${bbox});
      node["name"]["leisure"](${bbox});way["name"]["leisure"](${bbox});
      node["name"]["natural"](${bbox});way["name"]["natural"](${bbox});
      node["name"]["public_transport"](${bbox});way["name"]["public_transport"](${bbox});
      node["name"]["railway"~"station|halt|tram_stop"](${bbox});way["name"]["railway"~"station|halt|tram_stop"](${bbox});
    );out center 500;`;

    let data = null;
    let lastError = null;
    for (const endpoint of OVERPASS_ENDPOINTS) {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          mode: 'cors',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'Accept': 'application/json' },
          body: 'data=' + encodeURIComponent(query),
          signal: osmAbort.signal,
        });
        if (!response.ok) throw new Error(`Servicio cartográfico temporalmente no disponible (HTTP ${response.status})`);
        const bodyText = await response.text();
        if (!bodyText.trimStart().startsWith('{')) throw new Error('El proveedor cartográfico ha devuelto XML/HTML en lugar de JSON');
        const parsed = JSON.parse(bodyText);
        if (!Array.isArray(parsed?.elements)) throw new Error('Respuesta cartográfica no válida');
        data = parsed;
        break;
      } catch (error) {
        if (error.name === 'AbortError') throw error;
        lastError = error;
      }
    }
    if (!data) throw (lastError || new Error('No se pudo consultar OpenStreetMap'));
    const elements = data.elements.slice(0, 500);
    saveCachedOverpass(key, elements);
    currentOsmPois = parseOsmElements(elements);
    renderOsmMarkers();
    setMapStatus(elements.length ? '' : 'No hay puntos de interés en esta zona. Prueba a acercar el mapa.');
  } catch (err) {
    if (err.name !== 'AbortError') {
      const reason = err?.message || 'servicio cartográfico no disponible';
      setMapStatus(`OpenStreetMap no respondió (${reason}). Los negocios de Cerca de Ti siguen disponibles; pulsa «Buscar en esta zona» para reintentar.`);
    }
  }
}

function parseOsmElements(elements) {
  const out = [];
  for (const el of elements) {
    const lat = Number(el.lat ?? el.center?.lat);
    const lon = Number(el.lon ?? el.center?.lon);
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

export async function geocodeLocality(queryText) {
  const coords = String(queryText || '').match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (coords) return [Number(coords[1]), Number(coords[2])];
  const cacheKey = GEOCODE_CACHE_PREFIX + encodeURIComponent(queryText.trim().toLowerCase());
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null');
    if (cached && Date.now() - cached.ts < 7 * 24 * 60 * 60_000 &&
        Number.isFinite(cached.lat) && Number.isFinite(cached.lon)) {
      return [cached.lat, cached.lon];
    }
  } catch { /* cache unavailable */ }

  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.search = new URLSearchParams({
    format: 'jsonv2',
    addressdetails: '1',
    limit: '5',
    q: String(queryText).trim().slice(0, 140),
  }).toString();
  const response = await fetch(url, {
    mode: 'cors',
    headers: { 'Accept-Language': 'es' },
  });
  if (!response.ok) throw new Error('No se pudo localizar esa zona. Inténtalo de nuevo más tarde.');
  const data = await response.json();
  const first = data?.[0];
  if (!first) throw new Error('No se encontró la localidad en España.');
  const lat = Number(first.lat);
  const lon = Number(first.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('La ubicación recibida no es válida.');
  try { localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), lat, lon })); } catch { /* ignore */ }
  return [lat, lon];
}

export async function reverseGeocode(lat, lon) {
  const latitude = Number(lat), longitude = Number(lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error('Las coordenadas recibidas no son válidas.');
  const cacheKey = GEOCODE_CACHE_PREFIX + 'reverse_' + latitude.toFixed(3) + '_' + longitude.toFixed(3);
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null');
    if (cached?.label && Date.now() - cached.ts < 7 * 24 * 60 * 60_000) return cached.label;
  } catch { /* cache unavailable */ }
  const url = new URL('https://nominatim.openstreetmap.org/reverse');
  url.search = new URLSearchParams({ format:'jsonv2', addressdetails:'1', zoom:'10', lat:String(latitude), lon:String(longitude) }).toString();
  const response = await fetch(url, { mode:'cors', headers:{ 'Accept-Language':'es' } });
  if (!response.ok) throw new Error('No se pudo convertir la ubicación en municipio y provincia.');
  const result = await response.json(), address = result?.address || {};
  const municipality = address.city || address.town || address.village || address.municipality || address.county || address.city_district || '';
  const province = address.province || address.state || address.region || '';
  const label = [municipality, province].filter(Boolean).join(', ') || result?.name || '';
  if (!label) throw new Error('OpenStreetMap no ha devuelto el municipio de esta ubicación.');
  try { localStorage.setItem(cacheKey, JSON.stringify({ ts:Date.now(), label })); } catch { /* ignore */ }
  return label;
}

export async function centerMapOnPlace(placeName, radiusKm = activeRadiusKm) {
  const requestedPlace = String(placeName || '').trim();
  if (!requestedPlace) throw new Error('Escribe una ciudad o un código postal para buscar.');
  activePlace = requestedPlace;
  activeRadiusKm = Number(radiusKm) || DEFAULT_RADIUS_KM;
  const center = await geocodeLocality(activePlace);
  mapCenter = center;
  if (localMap) {
    const zoom = Math.max(12, Math.min(14, Math.round(14 - Math.log2(Math.max(1, activeRadiusKm)))));
    localMap.setView(center, zoom);
    if (radiusCircle) radiusCircle.setLatLng(center).setRadius(activeRadiusKm * 1000);
    else radiusCircle = window.L.circle(center, { radius: activeRadiusKm * 1000, color: '#1a73e8', weight: 1.5, opacity: .8, fillColor: '#1a73e8', fillOpacity: .07, interactive: false }).addTo(localMap);
    requestAnimationFrame(() => localMap?.invalidateSize({ pan: false }));
    if (locationMarker) {
      locationMarker.setLatLng(center).setPopupContent(`<b>${esc(activePlace)}</b> · Radio ${activeRadiusKm} km`);
    } else {
      locationMarker = window.L.circleMarker(center, {
        radius: 8, color: '#fff', weight: 3, fillColor: '#0E7C86', fillOpacity: 1,
      }).addTo(localMap).bindPopup(`<b>${esc(activePlace)}</b> · Radio ${activeRadiusKm} km`);
    }
    loadOsmPlaces(true);
  }
  return center;
}

export function centerOnUserGps(onLocate) {
  if (!navigator.geolocation) {
    return Promise.reject(new Error('Tu navegador no admite geolocalización.'));
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const here = [pos.coords.latitude, pos.coords.longitude];
        activePlace = 'Mi ubicación';
        mapCenter = here;
        if (localMap) {
          if (radiusCircle) { localMap.removeLayer(radiusCircle); radiusCircle = null; }
          localMap.setView(here, 16);
          if (locationMarker) {
            locationMarker.setLatLng(here).setPopupContent('<b>Tu ubicación actual</b>');
          } else {
            locationMarker = window.L.circleMarker(here, {
              radius: 8, color: '#fff', weight: 3, fillColor: '#0E7C86', fillOpacity: 1,
            }).addTo(localMap).bindPopup('<b>Tu ubicación actual</b>');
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
  if (!container) return;
  if (!L) {
    setMapStatus('El mapa no se ha podido iniciar. Comprueba tu conexión e inténtalo de nuevo.');
    return;
  }

  localMap = L.map(container, {
    zoomControl: false,
    scrollWheelZoom: true,
    preferCanvas: true,
    minZoom: 1,
    maxZoom: 19,
  }).setView(DEFAULT_CENTER, DEFAULT_LOCALITY ? 13 : 2);
  window.cercaMap = localMap;

  // Base vectorial mundial OpenFreeMap (datos OpenStreetMap), sin clave ni facturación.
  // Respaldo raster mundial si MapLibre no está disponible.
  if (typeof L.maplibreGL === 'function') {
    baseMapLayer = L.maplibreGL({ style: 'https://tiles.openfreemap.org/styles/liberty' }).addTo(localMap);
  } else {
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    }).addTo(localMap);
  }

  L.control.zoom({ position: 'bottomright' }).addTo(localMap);

  const createCluster = (opts) =>
    typeof L.markerClusterGroup === 'function'
      ? L.markerClusterGroup(opts)
      : L.layerGroup();

  osmCluster = createCluster({ maxClusterRadius: 42, disableClusteringAtZoom: 17 });
  ownCluster = createCluster({ maxClusterRadius: 34, disableClusteringAtZoom: 16 });
  localMap.addLayer(osmCluster);
  localMap.addLayer(ownCluster);

  // No fijar una ciudad ni mostrar un marcador hasta que el usuario elija zona.

  localMap.on('moveend', () => {
    if (!activePlace) return;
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
  $('mapLayerBtn')?.addEventListener('click', () => {
    const menu = $('mapLayerMenu');
    if (menu) menu.hidden = !menu.hidden;
  });
  document.querySelectorAll('[data-map-style]').forEach((btn) => btn.addEventListener('click', () => {
    const styleName = btn.dataset.mapStyle === 'dark' ? 'dark' : 'liberty';
    if (baseMapLayer?.getMaplibreMap) {
      activeMapStyle = styleName;
      baseMapLayer.getMaplibreMap().setStyle(styleName === 'dark'
        ? 'https://tiles.openfreemap.org/styles/dark'
        : 'https://tiles.openfreemap.org/styles/liberty');
      document.querySelectorAll('[data-map-style]').forEach((item) => item.classList.toggle('active', item === btn));
    }
    $('mapLayerMenu').hidden = true;
  }));
  $('mapCenterGpsBtn')?.addEventListener('click', () => {
    centerOnUserGps().catch((e) => alert(e.message));
  });
  $('closePoiSheetBtn')?.addEventListener('click', closePoiSheet);
  $('mapOpenFullBtn')?.addEventListener('click', () => {
    const container = localMap.getContainer();
    if (!container.requestFullscreen) {
      setMapStatus('La pantalla completa no está disponible en este navegador.');
      return;
    }
    container.requestFullscreen().then(() => {
      requestAnimationFrame(() => localMap?.invalidateSize({ pan: false }));
    }).catch(() => setMapStatus('No se pudo abrir el mapa a pantalla completa en este navegador.'));
  });
  document.addEventListener('fullscreenchange', () => {
    requestAnimationFrame(() => localMap?.invalidateSize({ pan: false }));
  });

  if (activePlace) loadOsmPlaces(true);

  requestAnimationFrame(() => localMap.invalidateSize({ pan: false }));
  window.addEventListener('resize', () => {
    requestAnimationFrame(() => localMap?.invalidateSize({ pan: false }));
  }, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) requestAnimationFrame(() => localMap?.invalidateSize({ pan: false }));
  });
}
