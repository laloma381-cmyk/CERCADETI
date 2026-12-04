import { supabase } from './supabase-client.js';
import { geocodeLocality } from './map.js';

const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));

let isAdmin = false;
let isOwner = false;
let currentUser = null;
let editListingId = null;
let listingFilterSource = 'all';

function downloadBlob(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function toCSV(rows) {
  if (!rows?.length) return '';
  const headers = Object.keys(rows[0]);
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [
    headers.map(cell).join(','),
    ...rows.map((r) => headers.map((h) => cell(r[h])).join(',')),
  ].join('\n');
}

async function geocodeAddress(address, locality) {
  const [latitude, longitude] = await geocodeLocality(`${address}, ${locality}`);
  return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
}

async function uploadPhoto(file) {
  if (!file) return $('adminPhotoUrl').value || '';
  if (file.size > 5 * 1024 * 1024) throw new Error('La foto supera el máximo de 5 MB.');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Formato permitido: JPG, PNG o WebP.');
  }
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const filePath = `${currentUser.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const { error } = await supabase.storage
    .from('cerca-business-photos')
    .upload(filePath, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  return supabase.storage.from('cerca-business-photos').getPublicUrl(filePath).data.publicUrl;
}

export async function loadAdminStats() {
  if (!isAdmin) return;
  const host = $('adminStats');
  if (!host) return;
  try {
    const [{ data: base }, { data: analytics }] = await Promise.all([
      supabase.rpc('cerca_admin_dashboard_stats'),
      supabase.rpc('cerca_admin_analytics_summary'),
    ]);
    const s = base || {};
    const a = analytics || {};
    host.innerHTML = `
      <div class="admin-stat"><b>${Number(s.active_listings || 0)}</b><span>Negocios activos</span></div>
      <div class="admin-stat"><b>${Number(s.pending_listings || 0)}</b><span>Pendientes revisión</span></div>
      <div class="admin-stat"><b>${Number(s.registered_users || 0)}</b><span>Usuarios totales</span></div>
      <div class="admin-stat"><b>${Number(a.page_views || 0)}</b><span>Visitas registradas</span></div>
      <div class="admin-stat"><b>${Number(a.searches || 0)}</b><span>Búsquedas</span></div>
      <div class="admin-stat"><b>${Number(a.call_clicks || 0) + Number(a.whatsapp_clicks || 0)}</b><span>Clics Llamar / WA</span></div>
    `;
  } catch {
    const { data: base } = await supabase.rpc('cerca_admin_dashboard_stats');
    const s = base || {};
    host.innerHTML = `
      <div class="admin-stat"><b>${Number(s.active_listings || 0)}</b><span>Negocios activos</span></div>
      <div class="admin-stat"><b>${Number(s.pending_listings || 0)}</b><span>Pendientes revisión</span></div>
      <div class="admin-stat"><b>${Number(s.registered_users || 0)}</b><span>Usuarios totales</span></div>
    `;
  }
}

async function loadAdminListings() {
  if (!isAdmin) return;
  const box = $('adminListings');
  if (!box) return;
  box.textContent = 'Cargando negocios…';

  let query = supabase
    .from('cerca_listings')
    .select(
      'id,title,category,locality,address,publication_status,created_by_admin,source,osm_id,rejection_reason,created_at'
    )
    .order('created_at', { ascending: false })
    .limit(120);

  if (listingFilterSource === 'pending') {
    query = query.eq('publication_status', 'pending');
  } else if (listingFilterSource === 'osm_claim') {
    query = query.eq('source', 'osm_claim');
  } else if (listingFilterSource === 'own') {
    query = query.neq('source', 'osm_claim');
  }

  const { data, error } = await query;
  if (error) {
    console.error('Cerca de Ti · carga del gestor:', error);
    box.textContent = 'No se han podido cargar los negocios. Actualiza la página e inténtalo de nuevo.';
    return;
  }

  if (!data?.length) {
    box.innerHTML = '<p class="message">No hay negocios en este filtro.</p>';
    return;
  }

  box.innerHTML = data
    .map((x) => {
      const pending = x.publication_status === 'pending';
      const active = x.publication_status === 'published';
      const sourceLabel =
        x.source === 'osm_claim'
          ? '🗺️ Reclamación OSM'
          : x.created_by_admin
            ? '🛡️ Alta propietario'
            : '🏪 Ficha usuario';

      return `<article class="admin-row">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <strong>${esc(x.title)}</strong>
          <span class="ad-badge" style="background:var(--primary-soft);color:var(--primary-dark)">${sourceLabel}</span>
        </div>
        <span class="business-meta">${esc(x.locality)} · ${esc(x.category)}${x.address ? ' · ' + esc(x.address) : ''}</span>
        <span class="business-meta">Estado: <b>${esc(x.publication_status)}</b>${x.is_featured ? ' · ★ Destacado' : ''}</span>
        ${x.rejection_reason ? `<span class="field-error">Motivo rechazo: ${esc(x.rejection_reason)}</span>` : ''}
        <div class="admin-actions">
          ${pending ? `<button type="button" class="primary" data-adm-approve="${esc(x.id)}">Aprobar</button><button type="button" class="danger" data-adm-reject="${esc(x.id)}">Rechazar</button>` : ''}
          <button type="button" data-adm-edit="${esc(x.id)}">Editar</button>
          <button type="button" data-adm-status="${esc(x.id)}" data-val="${active ? 'blocked' : 'published'}">${active ? 'Pausar' : 'Activar'}</button>
          <button type="button" class="danger" data-adm-del="${esc(x.id)}">Eliminar</button>
        </div>
      </article>`;
    })
    .join('');
}

async function loadModerationHistory() {
  const box = $('adminModerationList');
  if (!box) return;
  box.textContent = 'Cargando historial de moderación…';
  try {
    const { data, error } = await supabase.rpc('cerca_admin_moderation_history', {
      p_limit: 60,
    });
    if (error) throw error;
    if (!data?.length) {
      box.innerHTML = '<p class="message">Todavía no hay registros en el historial.</p>';
      return;
    }
    box.innerHTML = data
      .map(
        (h) => `<article class="admin-row">
          <strong>${esc(h.listing_title || 'Ficha')} · ${esc(h.action)}</strong>
          <span class="business-meta">Por: ${esc(h.actor_email || 'Sistema')} · ${new Date(h.created_at).toLocaleString('es-ES')}</span>
          ${h.reason ? `<span class="business-meta">Motivo: ${esc(h.reason)}</span>` : ''}
        </article>`
      )
      .join('');
  } catch {
    box.innerHTML = '<p class="message">Aplica la migración SQL del Supergestor para activar el historial de moderación.</p>';
  }
}

async function loadAdminUsersAndAdmins() {
  if (!isAdmin) return;
  const usersBox = $('adminUsersList');
  if (usersBox) {
    usersBox.textContent = 'Cargando usuarios…';
    const { data, error } = await supabase.rpc('cerca_admin_list_users', {
      p_search: $('adminUsersSearch')?.value.trim() || '',
      p_limit: 50,
      p_offset: 0,
    });
    if (error) {
      usersBox.textContent = 'Error: ' + error.message;
    } else if (!data?.length) {
      usersBox.innerHTML = '<p class="message">Sin usuarios coincidentes.</p>';
    } else {
      usersBox.innerHTML = data
        .map(
          (u) => `<article class="admin-row">
            <strong>${esc(u.display_name || 'Usuario')}</strong>
            <span class="business-meta">${esc(u.email || '')}</span>
            <span class="business-meta">${u.is_blocked ? '⛔ Suspendido' : '✓ Activo'}${u.blocked_reason ? ' · ' + esc(u.blocked_reason) : ''}</span>
            <div class="admin-actions">
              <button type="button" class="${u.is_blocked ? 'primary' : 'danger'}" data-user-block="${esc(u.user_id)}" data-val="${!u.is_blocked}">
                ${u.is_blocked ? 'Reactivar cuenta' : 'Suspender cuenta'}
              </button>
            </div>
          </article>`
        )
        .join('');
    }
  }

  const adminsSection = $('ownerManageAdminsBox');
  if (adminsSection) {
    adminsSection.hidden = !isOwner;
    if (isOwner) {
      try {
        const { data: admRows } = await supabase.rpc('cerca_admin_list_admins');
        $('ownerAdminsList').innerHTML = (admRows || [])
          .map(
            (a) => `<article class="admin-row">
              <strong>${esc(a.email || a.user_id)} · ${a.role === 'owner' ? '👑 Propietario' : '🛡️ Admin'}</strong>
              <span class="business-meta">Estado: ${a.active ? 'Activo' : 'Desactivado'}</span>
              ${
                a.role !== 'owner'
                  ? `<div class="admin-actions"><button type="button" data-toggle-admin="${esc(a.user_id)}" data-val="${!a.active}">${a.active ? 'Desactivar admin' : 'Activar admin'}</button></div>`
                  : ''
              }
            </article>`
          )
          .join('');
      } catch {
        $('ownerAdminsList').innerHTML = '';
      }
    }
  }
}

async function loadAdminSettingsForm() {
  const box = $('adminSettingsInfo');
  if (box) box.textContent = 'Cada visitante elige su propia ciudad y radio. No existe una localidad predeterminada ni se guardan datos legales ficticios.';
}

async function loadDiagnostics() {
  const box = $('adminDiagnosticsBox');
  if (!box) return;
  box.textContent = 'Comprobando servicios reales…';
  try {
    const [dbResult, sessionResult] = await Promise.all([
      supabase.from('cerca_listings').select('id', { count: 'exact', head: true }),
      supabase.auth.getSession(),
    ]);
    const databaseOk = !dbResult.error;
    const sessionOk = !sessionResult.error;
    const mapOk = Boolean(window.L && document.getElementById('localMap'));
    const pwaOk = 'serviceWorker' in navigator;
    const photosOk = Boolean(supabase.storage && supabase.storage.from('cerca-business-photos'));
    box.innerHTML = `
      <div class="admin-row"><strong>Supabase · directorio</strong><span class="business-meta">${databaseOk ? '✅ Conectado' : '❌ ' + esc(dbResult.error.message)}</span></div>
      <div class="admin-row"><strong>Supabase Auth</strong><span class="business-meta">${sessionOk ? '✅ Disponible' : '❌ Error de sesión'}</span></div>
      <div class="admin-row"><strong>Mapa Leaflet / OpenStreetMap</strong><span class="business-meta">${mapOk ? '✅ Cargado' : '⚠️ No disponible en este momento'}</span></div>
      <div class="admin-row"><strong>Almacenamiento de fotografías</strong><span class="business-meta">${photosOk ? '✅ Cliente conectado · bucket protegido para subida' : '❌ No disponible'}</span></div>
      <div class="admin-row"><strong>Instalación PWA</strong><span class="business-meta">${pwaOk ? '✅ Service Worker compatible' : '⚠️ Navegador sin soporte'}</span></div>
      <div class="admin-row"><strong>Google AdSense</strong><span class="business-meta">⏸ Preparado, no activo: faltan ID de editor y CMP certificada</span></div>
      <div class="admin-row"><strong>Pagos</strong><span class="business-meta">✅ Desactivados · usuarios y negocios no pagan</span></div>
    `;
  } catch (err) {
    box.textContent = 'No se pudo completar el diagnóstico: ' + (err.message || 'error desconocido');
  }
}

async function exportData(format) {
  if (!isAdmin) return;
  const { data: listings } = await supabase
    .from('cerca_listings')
    .select('id,title,category,locality,address,contact_phone,opening_hours,publication_status,source,is_featured,created_at')
    .order('created_at', { ascending: false });

  if (format === 'json') {
    downloadBlob(
      'cerca-de-ti-export.json',
      JSON.stringify({ exportedAt: new Date().toISOString(), listings }, null, 2),
      'application/json'
    );
  } else {
    downloadBlob('cerca-de-ti-negocios.csv', toCSV(listings || []), 'text/csv;charset=utf-8');
  }
}

function showAdminTab(tabId) {
  document.querySelectorAll('[data-admin-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.adminTab === tabId);
  });
  document.querySelectorAll('[data-admin-section]').forEach((sec) => {
    sec.hidden = sec.dataset.adminSection !== tabId;
  });

  if (tabId === 'listings') loadAdminListings();
  if (tabId === 'moderation') loadModerationHistory();
  if (tabId === 'users') loadAdminUsersAndAdmins();
  if (tabId === 'settings') loadAdminSettingsForm();
  if (tabId === 'diagnostics') loadDiagnostics();
}

function wireAdminUI() {
  document.querySelectorAll('[data-open-admin]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!isAdmin) return;
      $('menuPanel')?.classList.remove('show');
      $('adminPanel')?.classList.add('show');
      await loadAdminStats();
      showAdminTab('listings');
    });
  });

  document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.addEventListener('click', () => showAdminTab(btn.dataset.adminTab));
  });

  document.querySelectorAll('[data-adm-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      listingFilterSource = btn.dataset.admFilter || 'all';
      document.querySelectorAll('[data-adm-filter]').forEach((b) => b.classList.toggle('active', b === btn));
      loadAdminListings();
    });
  });

  $('adminOpenCreateBtn')?.addEventListener('click', () => {
    editListingId = null;
    $('adminBusinessForm')?.reset();
    $('adminEditTitle').textContent = 'Añadir negocio';
    $('adminLocality').value = '';
    $('adminPhotoUrl').value = '';
    $('adminFormMessage').hidden = true;
    $('adminEditPanel')?.classList.add('show');
  });

  $('adminBusinessForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('adminSaveButton');
    const msg = $('adminFormMessage');
    btn.disabled = true;
    msg.hidden = true;
    try {
      const photoUrl = await uploadPhoto($('adminPhoto').files[0]);
      const addr = $('adminAddress').value.trim();
      const loc = $('adminLocality').value.trim();
      const coords = addr ? await geocodeAddress(addr, loc).catch(() => null) : null;
      const payload = {
        title: $('adminTitle').value.trim(),
        category: $('adminCategory').value,
        locality: loc,
        address: addr,
        contact_phone: $('adminPhone').value.trim(),
        opening_hours: $('adminHours').value.trim(),
        description: $('adminDescription').value.trim() || 'Negocio local en Cerca de Ti.',
        photo_url: photoUrl || '',
        latitude: coords ? coords.latitude : null,
        longitude: coords ? coords.longitude : null,
      };
      const res = editListingId
        ? await supabase.rpc('cerca_admin_update_listing', { p_listing_id: editListingId, p_listing: payload })
        : await supabase.rpc('cerca_admin_create_listing', { p_listing: payload });
      if (res.error) throw res.error;
      $('adminEditPanel')?.classList.remove('show');
      await loadAdminStats();
      await loadAdminListings();
      await window.loadListings?.();
    } catch (err) {
      msg.textContent = err.message || 'No se pudo guardar el negocio.';
      msg.className = 'message error';
      msg.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  $('adminListings')?.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t || !isAdmin) return;
    if (t.dataset.admApprove) {
      await supabase.rpc('cerca_admin_review_listing', { p_listing_id: t.dataset.admApprove, p_approve: true });
      await loadAdminStats();
      await loadAdminListings();
      await window.loadListings?.();
    } else if (t.dataset.admReject) {
      const reason = prompt('Motivo del rechazo (visible para el usuario y el historial):') || '';
      if (!reason.trim()) return;
      await supabase.rpc('cerca_admin_review_listing', {
        p_listing_id: t.dataset.admReject,
        p_approve: false,
        p_reason: reason.trim(),
      });
      await loadAdminStats();
      await loadAdminListings();
    } else if (t.dataset.admEdit) {
      const { data } = await supabase
        .from('cerca_listings')
        .select('*')
        .eq('id', t.dataset.admEdit)
        .single();
      if (!data) return;
      editListingId = data.id;
      $('adminEditTitle').textContent = 'Editar negocio';
      $('adminTitle').value = data.title || '';
      $('adminCategory').value = data.category || 'Servicios';
      $('adminLocality').value = data.locality || '';
      $('adminAddress').value = data.address || '';
      $('adminPhone').value = data.contact_phone || '';
      $('adminHours').value = data.opening_hours || '';
      $('adminDescription').value = data.description || '';
      $('adminPhotoUrl').value = data.photo_url || '';
      $('adminEditPanel')?.classList.add('show');
    } else if (t.dataset.admStatus) {
      await supabase.rpc('cerca_admin_set_listing_status', {
        p_listing_id: t.dataset.admStatus,
        p_status: t.dataset.val,
      });
      await loadAdminStats();
      await loadAdminListings();
      await window.loadListings?.();
    } else if (t.dataset.admDel) {
      if (!confirm('¿Eliminar definitivamente este negocio?')) return;
      await supabase.rpc('cerca_admin_delete_listing', { p_listing_id: t.dataset.admDel });
      await loadAdminStats();
      await loadAdminListings();
      await window.loadListings?.();
    }
  });

  // Users search & block
  $('adminUsersSearchBtn')?.addEventListener('click', loadAdminUsersAndAdmins);
  $('adminUsersList')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-user-block]');
    if (!btn) return;
    const blocked = btn.dataset.val === 'true';
    let reason = '';
    if (blocked) {
      reason = prompt('Motivo de suspensión:') || '';
      if (!reason.trim()) return;
    }
    const { error } = await supabase.rpc('cerca_admin_set_user_block', {
      p_user_id: btn.dataset.userBlock,
      p_blocked: blocked,
      p_reason: reason,
    });
    if (error) alert(error.message);
    await loadAdminUsersAndAdmins();
  });

  // Owner add/toggle admins
  $('ownerAddAdminForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!isOwner) return;
    const email = $('ownerAdminEmail').value.trim();
    const { error } = await supabase.rpc('cerca_admin_manage_admins', {
      p_email: email,
      p_active: true,
    });
    if (error) alert(error.message);
    else {
      $('ownerAdminEmail').value = '';
      await loadAdminUsersAndAdmins();
    }
  });

  $('ownerAdminsList')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-toggle-admin]');
    if (!btn || !isOwner) return;
    const { error } = await supabase.rpc('cerca_admin_manage_admins', {
      p_user_id: btn.dataset.toggleAdmin,
      p_active: btn.dataset.val === 'true',
    });
    if (error) alert(error.message);
    await loadAdminUsersAndAdmins();
  });

  // Export CSV / JSON
  $('exportCsvBtn')?.addEventListener('click', () => exportData('csv'));
  $('exportJsonBtn')?.addEventListener('click', () => exportData('json'));
  $('refreshDiagBtn')?.addEventListener('click', loadDiagnostics);
}

window.cercaOnAdminState = async (adminFlag, user) => {
  isAdmin = adminFlag;
  currentUser = user;
  isOwner = false;
  if (isAdmin) {
    try {
      const { data } = await supabase.rpc('cerca_is_owner');
      isOwner = data === true;
    } catch {
      isOwner = false;
    }
  }
};

wireAdminUI();
