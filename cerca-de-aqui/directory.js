import { supabase } from './supabase-client.js';
import {
  APP_VERSION,
  CATEGORIES,
  DEFAULT_RADIUS_KM,
  DEFAULT_LOCALITY,
  EMPTY_QUICK_ACCESS,
  PRIVACY_VERSION,
  TERMS_VERSION,
} from './app-config.js';
import { mountAdBanner, withAds } from './ads.js';
import {
  catMatch,
  distanceKm,
  fmtDistance,
  isOpenNow,
  norm,
  parseSearch,
  scoreListing,
} from './search-utils.js';
import {
  centerMapOnPlace,
  centerOnUserGps,
  geocodeLocality,
  reverseGeocode,
  initMap,
  setMapSearchQuery,
  setOwnMapListings,
  focusMapListing,
} from './map.js';
import { initCookieBanner } from './cookies-banner.js';
import { initPWA } from './pwa.js';

const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));

function bindPhotoFallbacks(root = document) {
  root.querySelectorAll('img[data-photo-fallback]').forEach((img) => {
    if (img.dataset.fallbackBound) return;
    img.dataset.fallbackBound = '1';
    img.addEventListener('error', () => {
      const fallback = document.createElement('div');
      fallback.className = img.dataset.fallbackClass || 'business-photo business-fallback';
      fallback.setAttribute('aria-label', 'Imagen no disponible');
      fallback.textContent = img.dataset.fallbackIcon || '🏪';
      img.replaceWith(fallback);
    }, { once: true });
  });
}

function photoPathFromPublicUrl(value) {
  const marker = '/storage/v1/object/public/cerca-business-photos/';
  const source = String(value || '');
  const index = source.indexOf(marker);
  if (index < 0) return null;
  try {
    return decodeURIComponent(source.slice(index + marker.length).split('?')[0]);
  } catch {
    return null;
  }
}

const RECENT_CACHE_KEY = 'cerca_recent_listings_v2';
const THEME_STORAGE_KEY = 'cerca_theme_v2';
const PAGE_SIZE = 20;

let currentUser = null;
let currentConsent = false;
let isAdmin = false;
let listings = [];
let filtered = [];
let activeCategory = 'Todos';
let activeTab = 'explore';
let openNowOnly = false;
let nearMeOnly = false;
let userPos = null;
let activeLocality = '';
let activeRadiusKm = DEFAULT_RADIUS_KM;
let page = 0;
let authMode = 'signin';
let recoveryMode = false;
let pendingOpenAfterAuth = null;
let editingListingId = null;
let editingPhotoUrls = [];
let searchTimer = null;

function iconFor(cat) {
  const c = norm(cat);
  if (/hostel|rest|cafe|bar|panader/.test(c)) return '🍽️';
  if (/belleza|pelu|estet/.test(c)) return '💇';
  if (/salud|farm|med|dent/.test(c)) return '💊';
  if (/comerc|tiend|super/.test(c)) return '🛍️';
  if (/hogar|repar|fontan/.test(c)) return '🛠️';
  if (/motor|taller|gasolin/.test(c)) return '🚗';
  return '🧑‍💼';
}

function isActiveDate(x) {
  const now = Date.now();
  if (x.starts_at && new Date(x.starts_at).getTime() > now) return false;
  if (x.expires_at && new Date(x.expires_at).getTime() <= now) return false;
  return true;
}

function isFeaturedListing(x) {
  return x?.created_by_admin === true || x?.plan === 'admin';
}

function localityKey(value) {
  return norm(String(value || '').split(',')[0]);
}

function trackEvent() {
  // No se recopilan eventos de analítica en la versión actual.
}

function applyTheme(theme) {
  const target = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', target);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, target);
  } catch {
    // ignore
  }
  document.querySelectorAll('[data-toggle-theme]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(target === 'dark'));
    btn.textContent = target === 'dark' ? '☀️ Claro' : '🌙 Oscuro';
  });
}

function showSkeletons() {
  const cards = $('cards');
  if (!cards) return;
  cards.innerHTML = Array.from({ length: 4 })
    .map(
      () => `<div class="skeleton-card" aria-hidden="true">
        <div class="skeleton-box skeleton-img"></div>
        <div class="skeleton-box skeleton-line"></div>
        <div class="skeleton-box skeleton-line short"></div>
      </div>`
    )
    .join('');
}

function renderCategoriesUI() {
  const chipsHost = $('quickCategories');
  if (chipsHost) {
    chipsHost.innerHTML = CATEGORIES.map(
      (c) =>
        `<button type="button" class="chip${c.id === activeCategory ? ' active' : ''}" data-cat="${esc(c.id)}">${c.emoji} ${esc(c.label)}</button>`
    ).join('');
  }
}

function applyDistances() {
  listings.forEach((x) => {
    x._d =
      userPos && x.latitude != null && x.longitude != null
        ? distanceKm(userPos.lat, userPos.lon, Number(x.latitude), Number(x.longitude))
        : null;
  });
}

function renderFeatured() {
  const section = $('featuredSection');
  const host = $('featuredCards');
  const note = $('featuredNote');
  if (!section || !host) return;

  // Solo los negocios seleccionados/gestionados por el propietario son destacados.
  // Nunca convertir automáticamente cualquier negocio local en destacado.
  const available = listings.filter(isActiveDate);
  const curated = available.filter(isFeaturedListing);
  const localMatches = activeLocality && activeLocality !== 'Mi ubicación'
    ? curated.filter((x) => localityKey(x.locality) === localityKey(activeLocality))
    : [];
  const source = localMatches.length ? localMatches : curated;
  const ordered = [...source].sort((a, b) => {
    if (userPos) return (a._d ?? Infinity) - (b._d ?? Infinity);
    return 0;
  }).slice(0, 8);

  if (!ordered.length) {
    section.hidden = true;
    host.innerHTML = '';
    if (note) note.textContent = '';
    return;
  }

  section.hidden = false;
  if (note) {
    note.textContent = localMatches.length
      ? `Selección oficial de Cerca de Ti en ${activeLocality}`
      : activeLocality
        ? `Destacados oficiales de Cerca de Ti · otras localidades`
        : 'Selección oficial de Cerca de Ti · disponibles aunque aún no elijas localidad';
  }
  host.innerHTML = ordered.map((x) => {
    const phoneDigits = String(x.contact_phone || '').replace(/[^0-9]/g, '');
    const telHref = String(x.contact_phone || '').trim();
    const photo = x.photo_url
      ? `<img class="business-photo" data-photo-fallback data-fallback-icon="${esc(iconFor(x.category))}" src="${esc(x.photo_url)}" alt="Foto de ${esc(x.title)}" loading="lazy" decoding="async">`
      : `<div class="business-photo business-fallback" aria-hidden="true">${iconFor(x.category)}</div>`;
    const canFocus = Boolean(x.locality);
    return `<article class="business-card featured-business-card" data-business-card="${esc(x.id)}">
      <div class="business-photo-wrap">${photo}<span class="business-ribbon sponsored">★ Destacado oficial</span></div>
      <div class="business-card-content">
        <h3>${esc(x.title)}</h3>
        <span class="business-tag">${esc(x.category || 'Negocio local')}</span>
        <p class="business-meta">📍 ${esc([x.address, x.locality].filter(Boolean).join(', ') || 'Ubicación local')}</p>
      </div>
      <div class="business-actions">
        ${telHref ? `<a class="btn btn-call" href="tel:${esc(telHref)}">📞 Llamar</a>` : ''}
        ${phoneDigits ? `<a class="btn btn-whatsapp" href="https://wa.me/${phoneDigits}" target="_blank" rel="noopener noreferrer">💬 WhatsApp</a>` : ''}
        ${canFocus ? `<button type="button" class="btn btn-outline" data-focus-map="${esc(x.id)}">📍 Ver en mapa</button>` : ''}
        <button type="button" class="btn btn-outline" data-open-detail="${esc(x.id)}">Ver ficha</button>
      </div>
    </article>`;
  }).join('');
  bindPhotoFallbacks(host);
}
function refreshFiltered() {
  setMapSearchQuery($('q')?.value || '');
  renderFeatured();
  if (!activeLocality) {
    filtered = [];
    page = 0;
    renderListings();
    setOwnMapListings(listings.filter(isFeaturedListing));
    if ($('listingTitle')) $('listingTitle').textContent = 'Elige tu ciudad';
    if ($('resultCount')) $('resultCount').textContent = 'Pulsa «Elegir ciudad» para buscar negocios en tu zona';
    return;
  }
  if ($('listingTitle')) $('listingTitle').textContent = `Negocios cerca de ${activeLocality}`;
  const queryText = $('q')?.value || '';
  const parsed = parseSearch(queryText);
  const now = new Date();

  let rows = listings
    .map((x) => ({ x, score: scoreListing(x, parsed) }))
    .filter((row) => {
      if (row.score <= 0) return false;
      if (!catMatch(row.x, activeCategory)) return false;
      if (openNowOnly && isOpenNow(row.x.opening_hours, now) !== true) return false;
      if (nearMeOnly && userPos && activeRadiusKm > 0) {
        if (row.x._d != null && row.x._d > activeRadiusKm) return false;
        if (row.x._d == null) {
          const selectedTown = localityKey(activeLocality);
          const listingTown = localityKey(row.x.locality);
          if (!selectedTown || selectedTown === 'mi ubicacion' || listingTown !== selectedTown) return false;
        }
      }
      return true;
    });

  if (nearMeOnly && userPos) {
    rows.sort((a, b) => (a.x._d ?? Infinity) - (b.x._d ?? Infinity));
  } else {
    rows.sort(
      (a, b) =>
        b.score - a.score
    );
  }

  filtered = rows.map((r) => r.x);
  const maxPage = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1);
  page = Math.min(page, maxPage);

  renderListings();
  setOwnMapListings([...new Map([...filtered, ...listings.filter(isFeaturedListing)].map((item) => [String(item.id), item])).values()]);
}

function renderListings() {
  const cards = $('cards');
  if (!cards) return;

  const now = new Date();
  const slice = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  if ($('resultCount')) {
    $('resultCount').textContent =
      `${filtered.length} ${filtered.length === 1 ? 'negocio encontrado' : 'negocios encontrados'}` +
      (nearMeOnly && userPos ? ' · ordenados por distancia' : '');
  }

  mountAdBanner('#adBanner', 'top');
  mountAdBanner('#adFooter', 'footer');

  if (!slice.length) {
    if (!activeLocality) {
      cards.innerHTML = `<div class="empty">
        <b>Elige una localidad para explorar el directorio</b>
        <span>Mientras tanto, puedes descubrir los negocios destacados que aparecen arriba. Selecciona «Elegir ciudad» para consultar todos los negocios de tu zona.</span>
      </div>`;
    } else {
      cards.innerHTML = `<div class="empty">
      <b>No hemos encontrado fichas con ese filtro</b>
      <span>Prueba con otra palabra, desactiva algún filtro o explora directamente estas categorías populares:</span>
      <div class="empty-shortcuts">
        ${EMPTY_QUICK_ACCESS.map(
          (s) =>
            `<button type="button" class="chip" data-empty-cat="${esc(s.cat)}">${s.emoji} ${esc(s.label)}</button>`
        ).join('')}
      </div>
      <button type="button" class="action" data-open-register>＋ Registrar mi negocio gratis</button>
    </div>`;
    }
  } else {
    const htmlCards = slice.map((x) => {
      const phoneDigits = String(x.contact_phone || '').replace(/[^0-9]/g, '');
      const telHref = String(x.contact_phone || '').trim();
      const openState = isOpenNow(x.opening_hours, now);
      const statusBadge =
        openState === true
          ? `<span class="status-pill open">● Abierto ahora</span>`
          : openState === false
            ? `<span class="status-pill closed">● Cerrado</span>`
            : '';
      const distText = x._d != null ? ` · <strong>${esc(fmtDistance(x._d))}</strong>` : '';
      const photo = x.photo_url
        ? `<img class="business-photo" data-photo-fallback data-fallback-icon="${esc(iconFor(x.category))}" src="${esc(x.photo_url)}" alt="Foto de ${esc(x.title)}" loading="lazy" decoding="async">`
        : `<div class="business-photo business-fallback" aria-hidden="true">${iconFor(x.category)}</div>`;
      const isFeatured = x.created_by_admin === true || x.plan === 'admin';
      const ribbon = `<span class="business-ribbon${isFeatured ? ' sponsored' : ''}">${isFeatured ? '★ Destacado oficial' : esc(x.category || 'Negocio local')}</span>`;

      return `<article class="business-card" data-business-card="${esc(x.id)}">
        <div class="business-photo-wrap">${photo}${ribbon}</div>
        <div class="business-card-content">
          <div class="business-card-top">
            <h3>${esc(x.title)}</h3>
            ${statusBadge}
          </div>
          <span class="business-tag">${esc(x.category)}</span>
          <p class="business-meta">📍 ${esc([x.address, x.locality].filter(Boolean).join(', ') || 'Ubicación local')}${distText}</p>
          ${x.opening_hours ? `<p class="business-meta">🕒 ${esc(x.opening_hours)}</p>` : ''}
        </div>
        <div class="business-actions">
          ${telHref ? `<a class="btn btn-call" href="tel:${esc(telHref)}" data-track="call_click" data-id="${esc(x.id)}">📞 Llamar</a>` : `<button type="button" class="btn btn-outline" disabled>Sin teléfono</button>`}
          ${phoneDigits ? `<a class="btn btn-whatsapp" href="https://wa.me/${phoneDigits}" target="_blank" rel="noopener noreferrer" data-track="whatsapp_click" data-id="${esc(x.id)}">💬 WhatsApp</a>` : `<button type="button" class="btn btn-outline" disabled>Sin WhatsApp</button>`}
          <button type="button" class="btn btn-outline" data-focus-map="${esc(x.id)}">📍 Ver en mapa</button>
          <button type="button" class="btn btn-outline" data-open-detail="${esc(x.id)}">Ver ficha</button>
        </div>
      </article>`;
    });

    cards.innerHTML = withAds(htmlCards);
    bindPhotoFallbacks(cards);
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if ($('pageInfo')) $('pageInfo').textContent = `Página ${page + 1} de ${totalPages}`;
  if ($('prevPage')) $('prevPage').disabled = page === 0;
  if ($('nextPage')) $('nextPage').disabled = page >= totalPages - 1;
  if ($('listingPagination')) $('listingPagination').hidden = totalPages <= 1;
}

export async function loadListings() {
  showSkeletons();
  try {
    const { data, error } = await supabase
      .from('cerca_listings')
      .select(
        'id,title,category,locality,address,description,contact_phone,plan,starts_at,expires_at,latitude,longitude,photo_url,photo_urls,opening_hours,created_by_admin,publication_status'
      )
      .eq('publication_status', 'published')
      .order('created_at', { ascending: false })
      .order('starts_at', { ascending: false })
      .range(0, 499);

    if (error) throw error;
    listings = (data || []).filter((item) => item.publication_status === 'published' && isActiveDate(item));
    try {
      localStorage.setItem(RECENT_CACHE_KEY, JSON.stringify(listings.slice(0, 80)));
    } catch {
      // ignore
    }
  } catch (err) {
    console.error('Cerca de Ti · error cargando el directorio:', err);
    try {
      const cached = localStorage.getItem(RECENT_CACHE_KEY);
      listings = cached ? JSON.parse(cached).filter((item) => item.publication_status === 'published' && isActiveDate(item)) : [];
    } catch {
      listings = [];
    }
    if ($('resultCount')) $('resultCount').textContent = listings.length
      ? `Mostrando ${listings.length} fichas guardadas sin conexión. Error del servidor: ${err.message || 'desconocido'}`
      : `No se pudo conectar con el directorio: ${err.message || 'comprueba la conexión y los permisos de lectura'}`;
  }
  applyDistances();
  refreshFiltered();
}

window.loadListings = loadListings;
window.cercaGetContextListings = () => filtered;
window.cercaGetActiveLocality = () => activeLocality;
window.cercaGetActiveCategory = () => activeCategory;

window.openBusinessDetail = (id) => {
  const item = listings.find((x) => x.id === id);
  if (!item) return;
  trackEvent('listing_view', item.id);

  const phoneDigits = String(item.contact_phone || '').replace(/[^0-9]/g, '');
  const telHref = String(item.contact_phone || '').trim();
  const hasCoordinates = item.latitude != null && item.longitude != null &&
    Number.isFinite(Number(item.latitude)) && Number.isFinite(Number(item.longitude));
  const mapUrl = hasCoordinates
    ? `https://www.openstreetmap.org/?mlat=${Number(item.latitude)}&mlon=${Number(item.longitude)}#map=17/${Number(item.latitude)}/${Number(item.longitude)}`
    : `https://www.openstreetmap.org/search?query=${encodeURIComponent([item.address, item.locality].filter(Boolean).join(', '))}`;

  $('detailTitle').textContent = item.title;
  $('detailBody').innerHTML = `
    ${(Array.isArray(item.photo_urls) && item.photo_urls.length ? item.photo_urls : (item.photo_url ? [item.photo_url] : [])).slice(0, 3).length ? `<div class="detail-photo-gallery" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:8px;margin-bottom:14px">${(Array.isArray(item.photo_urls) && item.photo_urls.length ? item.photo_urls : (item.photo_url ? [item.photo_url] : [])).slice(0, 3).map((url, index) => `<img data-photo-fallback data-fallback-class="detail-photo-fallback" data-fallback-icon="${esc(iconFor(item.category))}" src="${esc(url)}" alt="Foto ${index + 1} de ${esc(item.title)}" style="width:100%;height:116px;object-fit:cover;border-radius:12px" loading="lazy" decoding="async">`).join('')}</div>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
      <span class="business-tag">${esc(item.category)}</span>
      <span class="ad-badge" style="background:var(--primary-soft);color:var(--primary-dark)">✓ Ficha verificada</span>
    </div>
    <p class="business-meta" style="font-size:14px;margin-bottom:8px">📍 ${esc([item.address, item.locality].filter(Boolean).join(', '))}</p>
    ${item.opening_hours ? `<p class="business-meta" style="font-size:14px;margin-bottom:8px">🕒 ${esc(item.opening_hours)}</p>` : ''}
    <p style="font-size:15px;line-height:1.6;margin:10px 0 16px">${esc(item.description || 'Comercio o servicio local en Cerca de Ti.')}</p>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px">
      ${telHref ? `<a class="btn btn-call" href="tel:${esc(telHref)}" data-track="call_click" data-id="${esc(item.id)}">📞 Llamar</a>` : ''}
      ${phoneDigits ? `<a class="btn btn-whatsapp" href="https://wa.me/${phoneDigits}" target="_blank" rel="noopener noreferrer" data-track="whatsapp_click" data-id="${esc(item.id)}">💬 WhatsApp</a>` : ''}
      <a class="btn btn-outline" href="${mapUrl}" target="_blank" rel="noopener noreferrer">🗺️ Ver en mapa</a>
    </div>
  `;
  bindPhotoFallbacks($('detailBody'));
  $('detailPanel')?.classList.add('show');
};

window.openClaimModal = (prefill = {}) => {
  if (!currentUser) {
    pendingOpenAfterAuth = () => window.openClaimModal(prefill);
    openAuthModal('signin', 'Inicia sesión o crea una cuenta gratuita para registrar o reclamar tu ficha.');
    return;
  }
  if (!currentConsent) {
    pendingOpenAfterAuth = () => window.openClaimModal(prefill);
    $('consentModal')?.classList.add('show');
    return;
  }

  editingListingId = null;
  editingPhotoUrls = [];
  $('adForm')?.reset();
  $('adModalHeading').textContent = prefill.osm_id ? 'Reclamar ficha gratuita de negocio' : 'Publicar negocio gratis';
  $('submitAdButton').textContent = 'Enviar ficha gratuita';
  $('adPhotoPreview').textContent = 'No has seleccionado imágenes.';
  $('adTitle').value = prefill.title || '';
  if (prefill.category && [...$('category').options].some((o) => o.value === prefill.category)) {
    $('category').value = prefill.category;
  }
  $('locality').value = prefill.locality || activeLocality;
  $('adAddress').value = prefill.address || '';
  $('adHours').value = '';
  $('adLat').value = prefill.latitude != null ? String(prefill.latitude) : '';
  $('adLon').value = prefill.longitude != null ? String(prefill.longitude) : '';
  $('adOsmId').value = prefill.osm_id || '';
  $('adSource').value = prefill.osm_id ? 'osm_claim' : 'own';
  $('adModalHeading').textContent = prefill.osm_id
    ? 'Reclamar ficha gratuita de negocio'
    : 'Publicar negocio gratis';
  $('adMessage').hidden = true;
  $('adModal')?.classList.add('show');
};

function openAuthModal(mode = 'signin', note = '') {
  authMode = mode;
  $('authModal')?.classList.add('show');
  updateAuthUI(note);
}

function updateAuthUI(note = '') {
  const signedIn = Boolean(currentUser);
  $('signOut').hidden = !signedIn;
  $('accountDashboardBox').hidden = !signedIn;
  $('authForm').hidden = signedIn || recoveryMode;
  $('googleSignInBtn').hidden = signedIn || recoveryMode;
  $('recoveryForm').hidden = !recoveryMode;
  $('authActions').hidden = signedIn || recoveryMode;

  $('nameField').hidden = authMode !== 'signup';
  $('signupConfirmField').hidden = authMode !== 'signup';
  $('signupConfirmPassword').required = authMode === 'signup';
  $('password').autocomplete = authMode === 'signup' ? 'new-password' : 'current-password';
  $('signupConfirmPassword').autocomplete = 'new-password';
  $('termsField').hidden = authMode !== 'signup';
  $('privacyField').hidden = authMode !== 'signup';
  $('termsAccepted').disabled = authMode !== 'signup';
  $('privacyAccepted').disabled = authMode !== 'signup';

  $('authTitle').textContent = recoveryMode
    ? 'Nueva contraseña'
    : signedIn
      ? 'Mi cuenta gratuita'
      : authMode === 'signup'
        ? 'Crear cuenta gratis'
        : 'Iniciar sesión';
  $('authSubmit').textContent = authMode === 'signup' ? 'Crear cuenta gratis' : 'Entrar';

  if (signedIn) {
    $('accountUserEmail').textContent = currentUser.email || '';
    loadMySubmittedListings();
  }

  if (note) {
    $('authMessage').textContent = note;
    $('authMessage').className = 'message';
    $('authMessage').hidden = false;
  } else {
    $('authMessage').hidden = true;
  }

  // Admin buttons (server-verified RPC cerca_is_admin)
  document.querySelectorAll('[data-admin-only]').forEach((el) => {
    el.hidden = !isAdmin;
  });
}

async function loadMySubmittedListings() {
  const box = $('myListingsList');
  if (!box || !currentUser) return;
  box.textContent = 'Cargando tus fichas…';
  try {
    const { data, error } = await supabase
      .from('cerca_listings')
      .select('id,title,category,locality,publication_status,rejection_reason,created_at')
      .eq('owner_id', currentUser.id)
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) throw error;
    if (!data?.length) {
      box.innerHTML = '<p class="message">Todavía no has enviado ninguna ficha de negocio.</p>';
      return;
    }
    const labels = {
      pending: '⏳ En revisión',
      published: '✅ Publicada',
      rejected: '❌ Rechazada',
      blocked: '⏸ Pausada',
      expired: '⌛ Finalizada',
    };
    box.innerHTML = data.map((row) => `<article class="admin-row">
      <strong>${esc(row.title)}</strong>
      <span class="business-meta">${esc(row.locality)} · ${esc(row.category)} · ${labels[row.publication_status] || esc(row.publication_status)}</span>
      ${row.rejection_reason ? `<span class="field-error">Motivo: ${esc(row.rejection_reason)}</span>` : ''}
      <div class="admin-actions">
        <button type="button" data-edit-own="${esc(row.id)}">Editar ficha</button>
        <button type="button" class="danger" data-delete-own="${esc(row.id)}">Eliminar</button>
      </div>
    </article>`).join('');
  } catch {
    box.innerHTML = '<p class="message">No se pudieron cargar tus fichas ahora mismo.</p>';
  }
}

async function openOwnerListingEdit(id) {
  if (!currentUser || !currentConsent) return;
  try {
    const { data, error } = await supabase
      .from('cerca_listings')
      .select('id,title,category,locality,address,opening_hours,description,contact_phone,latitude,longitude,photo_url,photo_urls')
      .eq('id', id)
      .eq('owner_id', currentUser.id)
      .single();
    if (error) throw error;

    editingListingId = data.id;
    editingPhotoUrls = Array.isArray(data.photo_urls) && data.photo_urls.length
      ? data.photo_urls.slice(0, 3)
      : (data.photo_url ? [data.photo_url] : []);
    $('adForm')?.reset();
    $('adTitle').value = data.title || '';
    $('category').value = data.category || 'Servicios';
    $('locality').value = data.locality || '';
    $('adAddress').value = data.address || '';
    $('phone').value = data.contact_phone || '';
    $('adHours').value = data.opening_hours || '';
    $('description').value = data.description || '';
    $('adLat').value = data.latitude ?? '';
    $('adLon').value = data.longitude ?? '';
    $('adOsmId').value = '';
    $('adSource').value = 'own';
    $('adPhotoPreview').textContent = editingPhotoUrls.length
      ? `Se conservarán las ${editingPhotoUrls.length} fotografías actuales si no seleccionas otras.`
      : 'Esta ficha todavía no tiene fotografías.';
    $('adModalHeading').textContent = 'Editar mi ficha gratuita';
    $('submitAdButton').textContent = 'Guardar cambios';
    $('adMessage').hidden = true;
    $('adModal')?.classList.add('show');
  } catch (err) {
    alert(err.message || 'No se pudo abrir la ficha para editarla.');
  }
}

async function ensureConsent(user) {
  // A prior acceptance is not enough after the legal documents have changed.
  const { data, error } = await supabase
    .from('cerca_user_consents')
    .select('id')
    .eq('user_id', user.id)
    .eq('terms_version', TERMS_VERSION)
    .eq('privacy_version', PRIVACY_VERSION)
    .order('accepted_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (data) return true;

  // Migrate signup metadata only when it explicitly records these exact versions.
  const meta = user.user_metadata || {};
  if (
    meta.cerca_terms_accepted === true &&
    meta.cerca_privacy_acknowledged === true &&
    meta.cerca_terms_version === TERMS_VERSION &&
    meta.cerca_privacy_version === PRIVACY_VERSION
  ) {
    await storeConsent(user.id, false);
    return true;
  }
  return false;
}

async function storeConsent(userId, marketingOptIn = false) {
  const { error } = await supabase.from('cerca_user_consents').insert({
    user_id: userId,
    terms_version: TERMS_VERSION,
    privacy_version: PRIVACY_VERSION,
    accepted_at: new Date().toISOString(),
    marketing_opt_in: marketingOptIn,
    app_version: APP_VERSION,
  });
  if (error && !String(error.message || '').includes('duplicate')) {
    throw error;
  }
}

async function refreshSession() {
  const { data } = await supabase.auth.getSession();
  currentUser = data.session?.user || null;
  isAdmin = false;
  let hasConsent = false;

  if (currentUser) {
    try {
      hasConsent = await ensureConsent(currentUser);
    } catch {
      hasConsent = false;
    }
    if (hasConsent) {
      const { data: adminFlag, error } = await supabase.rpc('cerca_is_admin');
      isAdmin = !error && adminFlag === true;
    }
  }

  currentConsent = Boolean(currentUser && hasConsent);
  updateAuthUI();

  if (currentUser && !hasConsent) {
    $('consentModal')?.classList.add('show');
  } else {
    $('consentModal')?.classList.remove('show');
  }

  if (currentUser && hasConsent && typeof pendingOpenAfterAuth === 'function') {
    const fn = pendingOpenAfterAuth;
    pendingOpenAfterAuth = null;
    $('authModal')?.classList.remove('show');
    fn();
  }

  window.cercaOnAdminState?.(isAdmin, currentUser);
}

function wirePasswordVisibility() {
  ['password', 'signupConfirmPassword', 'newPassword', 'confirmPassword'].forEach((id) => {
    const input = $(id);
    if (!input || input.dataset.visibilityReady) return;
    input.dataset.visibilityReady = 'true';
    const wrap = document.createElement('span');
    wrap.className = 'password-input-wrap';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'password-visibility-btn';
    toggle.textContent = '👁';
    toggle.setAttribute('aria-label', 'Mostrar contraseña');
    toggle.setAttribute('aria-pressed', 'false');
    toggle.addEventListener('click', () => {
      const visible = input.type === 'password';
      input.type = visible ? 'text' : 'password';
      toggle.textContent = visible ? '🙈' : '👁';
      toggle.setAttribute('aria-label', visible ? 'Ocultar contraseña' : 'Mostrar contraseña');
      toggle.setAttribute('aria-pressed', String(visible));
    });
    wrap.appendChild(toggle);
  });
}

function wireAuthForms() {
  wirePasswordVisibility();
  $('googleSignInBtn')?.addEventListener('click', async () => {
    const button = $('googleSignInBtn');
    button.disabled = true;
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: location.origin + location.pathname },
      });
      if (error) throw error;
    } catch (err) {
      $('authMessage').textContent = err.message || 'No se pudo iniciar sesión con Google.';
      $('authMessage').className = 'message error';
      $('authMessage').hidden = false;
      button.disabled = false;
    }
  });
  $('authForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('authSubmit');
    btn.disabled = true;
    try {
      const email = $('email').value.trim();
      const password = $('password').value;
      if (authMode === 'signup') {
        if (password !== $('signupConfirmPassword').value) {
          throw new Error('Las contraseñas no coinciden.');
        }
        if (!$('termsAccepted').checked || !$('privacyAccepted').checked) {
          throw new Error('Debes aceptar los términos y la política de privacidad.');
        }
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              display_name: $('displayName').value.trim(),
              cerca_terms_accepted: true,
              cerca_privacy_acknowledged: true,
              cerca_terms_version: TERMS_VERSION,
              cerca_privacy_version: PRIVACY_VERSION,
            },
          },
        });
        if (error) throw error;
        if (data.session) await supabase.auth.signOut();
        $('authMessage').textContent =
          'Cuenta creada. Revisa tu correo y confirma el enlace antes de iniciar sesión.';
        $('authMessage').className = 'message ok';
        $('authMessage').hidden = false;
        return;
      }

      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        if (error.message === 'Invalid login credentials') {
          throw new Error('El correo o la contraseña no coinciden. La cuenta de administrador existe y está confirmada; utiliza «He olvidado mi contraseña» para crear una nueva.');
        }
        if (/email not confirmed/i.test(error.message || '')) throw new Error('Tu correo todavía no está confirmado. Abre el último mensaje de confirmación de Supabase.');
        throw error;
      }
      if (!data.user?.email_confirmed_at) {
        await supabase.auth.signOut();
        throw new Error('Confirma primero tu correo electrónico desde el enlace recibido.');
      }
      await refreshSession();
      $('authModal')?.classList.remove('show');
    } catch (err) {
      $('authMessage').textContent = err.message || 'No se pudo completar el acceso.';
      $('authMessage').className = 'message error';
      $('authMessage').hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  $('toggleSignupBtn')?.addEventListener('click', () => {
    authMode = authMode === 'signup' ? 'signin' : 'signup';
    $('toggleSignupBtn').textContent =
      authMode === 'signup' ? 'Ya tengo cuenta · Entrar' : 'Crear cuenta gratis';
    updateAuthUI();
  });

  $('resetPwdBtn')?.addEventListener('click', async () => {
    const email = $('email').value.trim();
    if (!email) {
      $('authMessage').textContent = 'Escribe primero tu correo electrónico.';
      $('authMessage').className = 'message error';
      $('authMessage').hidden = false;
      return;
    }
    try {
      const redirectTo = new URL('./index.html', location.href).href;
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) throw error;
      $('authMessage').textContent = 'Te hemos enviado un enlace de recuperación si el correo está registrado. Ábrelo en este mismo dispositivo para establecer la nueva contraseña.';
      $('authMessage').className = 'message ok';
    } catch (error) {
      $('authMessage').textContent = `No se pudo enviar el enlace: ${error.message || 'comprueba la conexión y Redirect URLs de Supabase'}`;
      $('authMessage').className = 'message error';
    }
    $('authMessage').hidden = false;
  });

  $('recoveryForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const p1 = $('newPassword').value;
    if (p1 !== $('confirmPassword').value) {
      $('authMessage').textContent = 'Las contraseñas no coinciden.';
      $('authMessage').className = 'message error';
      $('authMessage').hidden = false;
      return;
    }
    const saveButton = $('recoveryForm').querySelector('button[type="submit"]');
    saveButton.disabled = true;
    try {
      const { error } = await supabase.auth.updateUser({ password: p1 });
      if (error) throw error;
      recoveryMode = false;
      $('newPassword').value = '';
      $('confirmPassword').value = '';
      $('authMessage').textContent = 'Contraseña actualizada correctamente. Ya puedes iniciar sesión con la nueva contraseña.';
      $('authMessage').className = 'message ok';
      $('authMessage').hidden = false;
      await supabase.auth.signOut();
      await refreshSession();
    } catch (error) {
      $('authMessage').textContent = `No se pudo cambiar la contraseña: ${error.message || 'el enlace puede haber caducado; solicita otro'}`;
      $('authMessage').className = 'message error';
      $('authMessage').hidden = false;
    } finally { saveButton.disabled = false; }
  });

  $('signOut')?.addEventListener('click', async () => {
    await supabase.auth.signOut();
    await refreshSession();
  });

  $('consentForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentUser) return;
    try {
      await storeConsent(currentUser.id, false);
      $('consentModal')?.classList.remove('show');
      await refreshSession();
    } catch (err) {
      alert(err.message || 'No se pudo guardar tu aceptación.');
    }
  });

  // RGPD Export Own Data
  $('rgpdExportBtn')?.addEventListener('click', async () => {
    if (!currentUser) return;
    try {
      const { data, error } = await supabase.rpc('cerca_export_own_data');
      const payload = error
        ? { user: { id: currentUser.id, email: currentUser.email }, exportedAt: new Date().toISOString() }
        : data;
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mis-datos-cerca-de-ti.json';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert(err.message || 'No se pudieron exportar los datos.');
    }
  });

  // RGPD Delete Account
  $('rgpdDeleteAccountBtn')?.addEventListener('click', async () => {
    if (!currentUser) return;
    const confirmed = window.confirm(
      '¿Seguro que quieres borrar permanentemente tu cuenta y tus fichas asociadas? Esta acción no se puede deshacer.'
    );
    if (!confirmed) return;
    try {
      const { error } = await supabase.rpc('cerca_delete_own_account');
      if (error) throw error;
      await supabase.auth.signOut();
      await refreshSession();
      $('authModal')?.classList.remove('show');
    } catch (err) {
      const reason = String(err.message || '');
      alert(reason.includes('owner_account_transfer_required')
        ? 'La cuenta propietaria no puede eliminarse hasta transferir la titularidad del proyecto.'
        : (err.message || 'No se pudo eliminar la cuenta. Contacta con cercadetiapp2026@gmail.com.'));
    }
  });
}

function wireFreeBusinessForm() {
  $('adPhotos')?.addEventListener('change', () => {
    const files = [...($('adPhotos').files || [])];
    const preview = $('adPhotoPreview');
    if (!preview) return;
    if (files.length > 3) {
      $('adPhotos').value = '';
      preview.textContent = 'Puedes seleccionar un máximo de 3 imágenes.';
      return;
    }
    preview.replaceChildren();
    if (!files.length) {
      preview.textContent = 'No has seleccionado imágenes.';
      return;
    }
    for (const file of files) {
      const tile = document.createElement('div');
      tile.style.cssText = 'display:inline-flex;flex-direction:column;gap:4px;width:92px;margin:4px;vertical-align:top';
      const image = document.createElement('img');
      image.src = URL.createObjectURL(file);
      image.alt = file.name;
      image.style.cssText = 'width:92px;height:76px;object-fit:cover;border-radius:10px;border:1px solid var(--border)';
      image.onload = () => URL.revokeObjectURL(image.src);
      const caption = document.createElement('small');
      caption.textContent = file.name;
      caption.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:92px';
      tile.append(image, caption);
      preview.append(tile);
    }
  });

  $('adForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('adMessage');
    const btn = $('submitAdButton');
    if (!currentUser || !currentConsent) {
      msg.textContent = 'Inicia sesión y acepta las condiciones antes de enviar.';
      msg.className = 'message error';
      msg.hidden = false;
      return;
    }

    const title = $('adTitle').value.trim();
    const description = $('description').value.trim();
    const phone = $('phone').value.trim();
    const address = $('adAddress').value.trim();
    const locality = $('locality').value.trim();

    // Anti-spam & malicious link / PII check
    if (/https?:\/\/|www\./i.test(description) || /https?:\/\/|www\./i.test(title)) {
      msg.textContent = 'No incluyas enlaces externos en el título o la descripción.';
      msg.className = 'message error';
      msg.hidden = false;
      return;
    }
    if (/\b[XYZxyz]?\d{7,8}[A-Za-z]\b/.test(description)) {
      msg.textContent = 'Por privacidad, no escribas ningún DNI/NIE en la ficha pública.';
      msg.className = 'message error';
      msg.hidden = false;
      return;
    }

    btn.disabled = true;
    btn.textContent = editingListingId ? 'Guardando cambios…' : 'Enviando ficha…';
    msg.hidden = true;
    const uploadedPhotoPaths = [];
    let listingSaved = false;

    try {
      let lat = $('adLat').value ? Number($('adLat').value) : null;
      let lon = $('adLon').value ? Number($('adLon').value) : null;
      if ((lat == null || lon == null) && address) {
        try {
          const [gLat, gLon] = await geocodeLocality(`${address}, ${locality}`);
          lat = gLat;
          lon = gLon;
        } catch {
          lat = null;
          lon = null;
        }
      }

      const photoFiles = [...($('adPhotos')?.files || [])];
      if (photoFiles.length > 3) throw new Error('Puedes adjuntar un máximo de 3 imágenes.');
      const photoUrls = editingListingId && photoFiles.length === 0 ? [...editingPhotoUrls] : [];
      for (const file of photoFiles) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
          throw new Error('Las imágenes deben estar en formato JPG, PNG o WebP.');
        }
        if (file.size > 5 * 1024 * 1024) {
          throw new Error(`La imagen "${file.name}" supera el máximo de 5 MB.`);
        }
        const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
        const filePath = `${currentUser.id}/listings/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
        const { error: uploadError } = await supabase.storage
          .from('cerca-business-photos')
          .upload(filePath, file, { contentType: file.type, upsert: false });
        if (uploadError) throw uploadError;
        uploadedPhotoPaths.push(filePath);
        photoUrls.push(supabase.storage.from('cerca-business-photos').getPublicUrl(filePath).data.publicUrl);
      }

      const payload = {
        title,
        photo_url: photoUrls[0] || '',
        photo_urls: photoUrls,
        category: $('category').value,
        locality,
        address,
        opening_hours: $('adHours').value.trim(),
        description,
        contact_phone: phone,
        plan: 'directory_free',
        latitude: lat,
        longitude: lon,
        osm_id: $('adOsmId').value || null,
        source: $('adSource').value || 'own',
      };

      if (editingListingId) {
        const previousPhotoUrls = [...editingPhotoUrls];
        const { error } = await supabase
          .from('cerca_listings')
          .update({
            title: payload.title,
            category: payload.category,
            locality: payload.locality,
            address: payload.address,
            opening_hours: payload.opening_hours,
            description: payload.description,
            contact_phone: payload.contact_phone,
            photo_url: payload.photo_url,
            photo_urls: payload.photo_urls,
            latitude: payload.latitude,
            longitude: payload.longitude,
            publication_status: 'pending',
            plan: 'directory_free',
            price_cents: 0,
            payment_status: 'not_required',
            starts_at: null,
            expires_at: null,
            rejection_reason: null,
          })
          .eq('id', editingListingId)
          .eq('owner_id', currentUser.id);
        if (error) throw error;
        listingSaved = true;
        if (photoFiles.length > 0) {
          const oldPaths = previousPhotoUrls.map(photoPathFromPublicUrl).filter(Boolean);
          const newPaths = photoUrls.map(photoPathFromPublicUrl).filter(Boolean);
          const obsolete = oldPaths.filter((path) => !newPaths.includes(path));
          if (obsolete.length) {
            const { error: cleanupError } = await supabase.storage.from('cerca-business-photos').remove(obsolete);
            if (cleanupError) console.warn('No se pudieron retirar todas las fotos sustituidas:', cleanupError.message);
          }
        }
        msg.textContent = 'Cambios enviados. La ficha volverá a revisión antes de publicarse.';
        editingListingId = null;
        editingPhotoUrls = [];
      } else {
        const { error } = await supabase.rpc('cerca_submit_listing', {
          p_listing: payload,
          p_method: null,
          p_reference_note: '',
        });
        if (error) throw error;
        listingSaved = true;
        msg.textContent = '¡Ficha gratuita recibida! El equipo la revisará antes de publicarla.';
      }
      msg.className = 'message ok';
      msg.hidden = false;
      $('adForm').reset();
      if ($('adPhotoPreview')) $('adPhotoPreview').textContent = 'No has seleccionado imágenes.';
      await loadMySubmittedListings();
    } catch (err) {
      if (!listingSaved && uploadedPhotoPaths.length) {
        await supabase.storage.from('cerca-business-photos').remove(uploadedPhotoPaths).catch(() => {});
      }
      msg.textContent = err.message || 'No se pudo enviar la ficha. Inténtalo de nuevo.';
      msg.className = 'message error';
      msg.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = editingListingId ? 'Guardar cambios' : 'Enviar ficha gratuita';
    }
  });
}

function wireNavigationAndFilters() {
  // Search input
  const searchInput = $('q');
  const clearBtn = $('searchClearBtn');
  searchInput?.addEventListener('input', () => {
    if (clearBtn) clearBtn.hidden = !searchInput.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      page = 0;
      if (searchInput.value.trim().length >= 3) {
        trackEvent('search', null, { q: searchInput.value.trim().slice(0, 60) });
      }
      refreshFiltered();
    }, 220);
  });
  clearBtn?.addEventListener('click', () => {
    searchInput.value = '';
    clearBtn.hidden = true;
    page = 0;
    refreshFiltered();
  });

  // Category chips & empty-state shortcuts
  document.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-cat], [data-empty-cat]');
    if (chip) {
      activeCategory = chip.dataset.cat || chip.dataset.emptyCat || 'Todos';
      activeTab = 'explore';
      page = 0;
      renderCategoriesUI();
      updateTabStates();
      if ($('listingTitle')) {
        $('listingTitle').textContent =
          activeCategory === 'Todos' ? 'Negocios cerca de ti' : `${activeCategory} cerca de ti`;
      }
      refreshFiltered();
      return;
    }

    const editOwnBtn = e.target.closest('[data-edit-own]');
    if (editOwnBtn) {
      openOwnerListingEdit(editOwnBtn.dataset.editOwn);
      return;
    }

    const deleteOwnBtn = e.target.closest('[data-delete-own]');
    if (deleteOwnBtn) {
      if (!currentUser || !confirm('¿Eliminar definitivamente tu ficha de negocio?')) return;
      (async () => {
        try {
          const { data: listing, error: readError } = await supabase
            .from('cerca_listings')
            .select('photo_url,photo_urls')
            .eq('id', deleteOwnBtn.dataset.deleteOwn)
            .eq('owner_id', currentUser.id)
            .single();
          if (readError) throw readError;
          const { error: deleteError } = await supabase.from('cerca_listings')
            .delete().eq('id', deleteOwnBtn.dataset.deleteOwn).eq('owner_id', currentUser.id);
          if (deleteError) throw deleteError;
          const urls = Array.isArray(listing.photo_urls) && listing.photo_urls.length
            ? listing.photo_urls : (listing.photo_url ? [listing.photo_url] : []);
          const paths = urls.map(photoPathFromPublicUrl).filter(Boolean);
          if (paths.length) {
            const { error: photoError } = await supabase.storage.from('cerca-business-photos').remove(paths);
            if (photoError) console.warn('La ficha se eliminó, pero alguna fotografía no pudo retirarse:', photoError.message);
          }
          await loadMySubmittedListings();
          await loadListings();
        } catch (error) {
          alert(error.message || 'No se pudo eliminar la ficha.');
        }
      })();
      return;
    }

    const detailBtn = e.target.closest('[data-open-detail]');
    if (detailBtn) {
      window.openBusinessDetail(detailBtn.dataset.openDetail);
      return;
    }

    const trackBtn = e.target.closest('[data-track]');
    if (trackBtn) {
      trackEvent(trackBtn.dataset.track, trackBtn.dataset.id || null);
      return;
    }

    if (e.target.closest('[data-open-register]')) {
      window.openClaimModal({});
      return;
    }

    if (e.target.closest('[data-open-account]')) {
      openAuthModal('signin');
      return;
    }
  });

  window.focusBusinessCard = (id) => {
    const rowIndex = filtered.findIndex((row) => String(row.id) === String(id));
    if (rowIndex >= 0 && Math.floor(rowIndex / PAGE_SIZE) !== page) {
      page = Math.floor(rowIndex / PAGE_SIZE);
      renderListings();
    }
    const cards = [...document.querySelectorAll('[data-business-card]')];
    cards.forEach((card) => card.classList.toggle('map-selected', card.dataset.businessCard === String(id)));
    const target = cards.find((card) => card.dataset.businessCard === String(id));
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  document.addEventListener('click', async (event) => {
    const mapButton = event.target.closest('[data-focus-map]');
    if (!mapButton) return;
    const id = mapButton.dataset.focusMap;
    const item = listings.find((row) => String(row.id) === String(id));
    if (!item) return;
    if (item.latitude == null || item.longitude == null) {
      try {
        const [lat, lon] = await geocodeLocality(`${item.address ? item.address + ', ' : ''}${item.locality}, España`);
        item.latitude = lat;
        item.longitude = lon;
      } catch {
        window.openBusinessDetail?.(item.id);
        return;
      }
    }
    if (focusMapListing(id, item)) $('localMap')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  // Quick filters
  $('btnNear')?.addEventListener('click', async () => {
    if (nearMeOnly) {
      nearMeOnly = false;
      userPos = null;
      $('btnNear').setAttribute('aria-pressed', 'false');
      applyDistances();
      page = 0;
      refreshFiltered();
      return;
    }
    try {
      const pos = await centerOnUserGps();
      userPos = pos;
      nearMeOnly = true;
      $('btnNear').setAttribute('aria-pressed', 'true');
      applyDistances();
      page = 0;
      refreshFiltered();
    } catch (err) {
      alert(err.message);
    }
  });

  $('btnOpen')?.addEventListener('click', () => {
    openNowOnly = !openNowOnly;
    $('btnOpen').setAttribute('aria-pressed', String(openNowOnly));
    page = 0;
    refreshFiltered();
  });

  // Main navigation tabs
  const updateTabStates = () => {
    document.querySelectorAll('[data-nav-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.navTab === activeTab);
    });
    if ($('listingTitle')) {
      $('listingTitle').textContent = activeCategory === 'Todos'
        ? 'Negocios cerca de ti'
        : `${activeCategory} cerca de ti`;
    }
  };

  document.querySelectorAll('[data-nav-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.navTab || 'explore';
      updateTabStates();
      page = 0;
      refreshFiltered();
    });
  });

  // Pagination
  $('prevPage')?.addEventListener('click', () => {
    page = Math.max(0, page - 1);
    renderListings();
  });
  $('nextPage')?.addEventListener('click', () => {
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    page = Math.min(totalPages - 1, page + 1);
    renderListings();
  });

  // Location Panel
  $('locationButton')?.addEventListener('click', () => {
    $('locationPanel')?.classList.add('show');
  });
  $('useGpsPanelBtn')?.addEventListener('click', async () => {
    const msg = $('gpsMessage');
    msg.textContent = 'Buscando tu ubicación…';
    try {
      const pos = await centerOnUserGps();
      userPos = pos;
      activeLocality = await reverseGeocode(pos.lat, pos.lon).catch(() => 'Mi ubicación');
      activeRadiusKm = Number($('radiusRange').value) || DEFAULT_RADIUS_KM;
      nearMeOnly = true;
      $('btnNear')?.setAttribute('aria-pressed', 'true');
      $('localityInput').value = activeLocality;
      $('locationButton').textContent = `📍 ${activeLocality} · ${activeRadiusKm} km`;
      $('locationPanel')?.classList.remove('show');
      msg.textContent = 'Ubicación aplicada correctamente.';
      applyDistances();
      refreshFiltered();
    } catch (err) {
      msg.textContent = err.message;
    }
  });
  $('applyLocationBtn')?.addEventListener('click', async () => {
    const chosenPlace = $('localityInput').value.trim();
    const msg = $('gpsMessage');
    if (!chosenPlace) {
      msg.textContent = 'Escribe primero una ciudad o un código postal de España.';
      $('localityInput')?.focus();
      return;
    }
    activeRadiusKm = Number($('radiusRange').value) || DEFAULT_RADIUS_KM;
    msg.textContent = 'Buscando esa localidad…';
    try {
      const center = await centerMapOnPlace(chosenPlace, activeRadiusKm);
      try { localStorage.setItem('cerca_map_locality_v1', chosenPlace); } catch { /* almacenamiento opcional */ }
      activeLocality = await reverseGeocode(center[0], center[1]).catch(() => chosenPlace);
      userPos = { lat: center[0], lon: center[1] };
      nearMeOnly = true;
      $('btnNear')?.setAttribute('aria-pressed', 'true');
      $('locationButton').textContent = `📍 ${activeLocality} · ${activeRadiusKm} km`;
      $('locationPanel')?.classList.remove('show');
      msg.textContent = 'Zona aplicada correctamente.';
      applyDistances();
      refreshFiltered();
    } catch (err) {
      msg.textContent = err.message || 'No se ha podido localizar esa ciudad. Comprueba el nombre e inténtalo de nuevo.';
    }
  });

  // Theme toggle
  document.querySelectorAll('[data-toggle-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      applyTheme(current === 'dark' ? 'light' : 'dark');
    });
  });

  // Modals close on backdrop or close button
  document.querySelectorAll('.panel').forEach((panel) => {
    panel.addEventListener('click', (e) => {
      if (e.target === panel) panel.classList.remove('show');
    });
  });
  document.querySelectorAll('[data-close-panel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $(btn.dataset.closePanel)?.classList.remove('show');
    });
  });
  $('menuOpenBtn')?.addEventListener('click', () => {
    $('menuPanel')?.classList.add('show');
  });

  window.cercaOnCookieChange = () => {
    mountAdBanner('#adBanner', 'top');
    mountAdBanner('#adFooter', 'footer');
  };
}

async function boot() {
  try {
    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    if (savedTheme) applyTheme(savedTheme);
  } catch {
    // ignore
  }

  renderCategoriesUI();
  wireNavigationAndFilters();
  wireAuthForms();
  wireFreeBusinessForm();
  initCookieBanner();
  initPWA();
  initMap();

  trackEvent('page_view');

  // Listen before restoring the session so PASSWORD_RECOVERY cannot be missed.
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') {
      recoveryMode = true;
      openAuthModal('signin', 'Enlace de recuperación validado. Escribe y confirma tu nueva contraseña.');
      $('recoveryForm').hidden = false;
      $('authForm').hidden = true;
      $('googleSignInBtn').hidden = true;
      $('authActions').hidden = true;
    }
    setTimeout(() => refreshSession(), 120);
  });
  await refreshSession();
  await loadListings();

  // Zona inicial solicitada para la primera visita; las siguientes respetan la zona guardada.
  const mapParams = new URLSearchParams(window.location.search);
  let firstMapPlace = mapParams.get('lugar') || '';
  try { firstMapPlace = firstMapPlace || localStorage.getItem('cerca_map_locality_v1') || DEFAULT_LOCALITY; } catch { /* almacenamiento opcional */ }
  const requestedRadius = Number(mapParams.get('radio'));
  const initialRadius = Number.isFinite(requestedRadius) && requestedRadius >= 1 && requestedRadius <= 30
    ? requestedRadius : DEFAULT_RADIUS_KM;
  if (firstMapPlace) {
    activeRadiusKm = initialRadius;
    if ($('localityInput')) $('localityInput').value = firstMapPlace;
    if ($('radiusRange')) $('radiusRange').value = String(initialRadius);
    if ($('radiusValue')) $('radiusValue').textContent = `${initialRadius} km`;
    if ($('locationButton')) $('locationButton').textContent = `📍 ${firstMapPlace} · ${initialRadius} km`;
    try {
      const center = await centerMapOnPlace(firstMapPlace, initialRadius);
      activeLocality = firstMapPlace;
      userPos = { lat: center[0], lon: center[1] };
      nearMeOnly = true;
      applyDistances();
      refreshFiltered();
    } catch (error) {
      console.warn('No se pudo cargar la zona inicial del mapa:', error);
    }
  }
}

boot();
