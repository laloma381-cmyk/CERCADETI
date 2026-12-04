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
let editCampaignId = null;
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
  try {
    const [latitude, longitude] = await geocodeLocality(`${address}, ${locality}`);
    return { latitude, longitude };
  } catch {
    return null;
  }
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
      'id,title,category,locality,address,publication_status,payment_status,is_featured,created_by_admin,source,osm_id,rejection_reason,created_at'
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
    box.textContent = 'Error cargando negocios: ' + error.message;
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
          <button type="button" data-adm-feat="${esc(x.id)}" data-val="${!x.is_featured}">${x.is_featured ? 'Quitar destacado' : '★ Destacar'}</button>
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

async function loadAdminCampaigns() {
  const box = $('adminCampaignsList');
  if (!box) return;
  box.textContent = 'Cargando campañas y configuración…';

  try {
    const { data: settings } = await supabase
      .from('cerca_app_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    if (settings) {
      if ($('cfgAdsenseEnabled')) $('cfgAdsenseEnabled').checked = Boolean(settings.adsense_enabled);
      if ($('cfgCampaignsEnabled')) $('cfgCampaignsEnabled').checked = settings.campaigns_enabled !== false;
      if ($('cfgAdsenseClient')) $('cfgAdsenseClient').value = settings.adsense_client || '';
      if ($('cfgAdsenseSlot')) $('cfgAdsenseSlot').value = settings.adsense_slot || '';
    }

    const { data, error } = await supabase.rpc('cerca_admin_list_campaigns');
    if (error) throw error;

    if (!data?.length) {
      box.innerHTML = '<p class="message">Aún no hay campañas publicitarias creadas.</p>';
      return;
    }

    box.innerHTML = data
      .map(
        (c) => `<article class="admin-row">
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <strong>${esc(c.advertiser)} — ${esc(c.title)}</strong>
            <span class="ad-badge">${esc(c.status)}</span>
          </div>
          <span class="business-meta">Tipo: ${esc(c.campaign_type)} · Precio acordado: <b>${Number(c.agreed_price_eur || 0).toFixed(2)} €</b> (${esc(c.payment_method || 'bizum')})</span>
          <span class="business-meta">Impresiones: <b>${Number(c.impressions || 0)}</b> · Clics: <b>${Number(c.clicks || 0)}</b></span>
          <span class="business-meta">Vigencia: ${c.starts_at ? new Date(c.starts_at).toLocaleDateString('es-ES') : '—'} → ${c.expires_at ? new Date(c.expires_at).toLocaleDateString('es-ES') : '—'}</span>
          <div class="admin-actions">
            <button type="button" data-camp-edit="${esc(c.id)}">Editar</button>
            <button type="button" data-camp-status="${esc(c.id)}" data-val="${c.status === 'active' ? 'paused' : 'active'}">${c.status === 'active' ? 'Pausar' : 'Activar'}</button>
            <button type="button" class="danger" data-camp-status="${esc(c.id)}" data-val="finished">Finalizar</button>
          </div>
        </article>`
      )
      .join('');
  } catch {
    box.innerHTML = '<p class="message">Aplica la migración SQL del Supergestor para gestionar campañas y AdSense.</p>';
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
  try {
    const { data } = await supabase
      .from('cerca_app_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (!data) return;
    if ($('setDefaultLocality')) $('setDefaultLocality').value = data.default_locality || 'Pilar de la Horadada';
    if ($('setDefaultRadius')) $('setDefaultRadius').value = data.default_radius_km || 5;
    if ($('setHeroTitle')) $('setHeroTitle').value = data.hero_title || 'Negocios cerca de ti';
    if ($('setLegalOwner')) $('setLegalOwner').value = data.legal_owner_name || '';
    if ($('setLegalAddress')) $('setLegalAddress').value = data.legal_address || '';
  } catch {
    // ignore
  }
}

async function loadDiagnostics() {
  const box = $('adminDiagnosticsBox');
  if (!box) return;
  box.textContent = 'Comprobando el entorno del navegador y Supabase…';
  let databaseLabel = '⚠️ No comprobado';
  try {
    const { error } = await supabase
      .from('cerca_app_settings')
      .select('id')
      .limit(1);
    databaseLabel = error
      ? '❌ ' + esc(error.message)
      : '✅ Conectado';
  } catch (err) {
    databaseLabel = '❌ ' + esc(err.message || 'Sin conexión');
  }

  const leafletLabel = window.L ? '✅ Leaflet cargado' : '❌ Leaflet no disponible';
  const mapLabel = window.cercaMap ? '✅ Mapa inicializado' : '⚠️ Mapa pendiente de inicializar';
  const pwaLabel = 'serviceWorker' in navigator
    ? '✅ Service Worker compatible'
    : '⚠️ Este navegador no admite Service Worker';
  box.innerHTML = `
    <div class="admin-row"><strong>Hosting estático GitHub Pages</strong><span class="business-meta">✅ Sin dependencia de servidor Node</span></div>
    <div class="admin-row"><strong>Supabase Base de datos</strong><span class="business-meta">${databaseLabel}</span></div>
    <div class="admin-row"><strong>Leaflet</strong><span class="business-meta">${leafletLabel}</span></div>
    <div class="admin-row"><strong>OpenStreetMap</strong><span class="business-meta">${mapLabel} · Teselas OSM configuradas</span></div>
    <div class="admin-row"><strong>Overpass y Nominatim</strong><span class="business-meta">✅ Consultas directas con caché y limitación de frecuencia</span></div>
    <div class="admin-row"><strong>Asistente IA</strong><span class="business-meta">ℹ️ Desactivado en hosting estático hasta disponer de backend seguro</span></div>
    <div class="admin-row"><strong>PWA</strong><span class="business-meta">${pwaLabel}</span></div>
  `;
}
async function exportData(format) {
  if (!isAdmin) return;
  const { data: listings } = await supabase
    .from('cerca_listings')
    .select('id,title,category,locality,address,contact_phone,opening_hours,publication_status,source,is_featured,created_at')
    .order('created_at', { ascending: false });

  let campaigns = [];
  try {
    const { data: c } = await supabase.rpc('cerca_admin_list_campaigns');
    campaigns = c || [];
  } catch {
    campaigns = [];
  }

  if (format === 'json') {
    downloadBlob(
      'cerca-de-ti-export.json',
      JSON.stringify({ exportedAt: new Date().toISOString(), listings, campaigns }, null, 2),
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
  if (tabId === 'campaigns') loadAdminCampaigns();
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
    $('adminLocality').value = 'Pilar de la Horadada';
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
        is_featured: $('adminFeatured').checked,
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
      $('adminFeatured').checked = Boolean(data.is_featured);
      $('adminPhotoUrl').value = data.photo_url || '';
      $('adminEditPanel')?.classList.add('show');
    } else if (t.dataset.admFeat) {
      await supabase.rpc('cerca_admin_update_listing', {
        p_listing_id: t.dataset.admFeat,
        p_listing: { is_featured: t.dataset.val === 'true' },
      });
      await loadAdminListings();
      await window.loadListings?.();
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

  // AdSense & Campaigns toggles + Campaign form
  $('saveMonetizationSettingsBtn')?.addEventListener('click', async () => {
    const payload = {
      adsense_enabled: Boolean($('cfgAdsenseEnabled')?.checked),
      campaigns_enabled: Boolean($('cfgCampaignsEnabled')?.checked),
      adsense_client: $('cfgAdsenseClient')?.value.trim() || '',
      adsense_slot: $('cfgAdsenseSlot')?.value.trim() || '',
    };
    const { error } = await supabase.rpc('cerca_admin_update_settings', { p_settings: payload });
    if (error) alert(error.message);
    else alert('Configuración publicitaria guardada.');
  });

  $('campaignForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      id: editCampaignId,
      advertiser: $('campAdvertiser').value.trim(),
      campaign_type: $('campType').value,
      title: $('campTitle').value.trim(),
      short_text: $('campText').value.trim(),
      image_url: $('campImage').value.trim(),
      target_url: $('campUrl').value.trim(),
      category: $('campCategory').value,
      locality: $('campLocality').value.trim(),
      device_target: $('campDevice').value,
      agreed_price_eur: Number($('campPrice').value || 0),
      payment_method: $('campPayment').value,
      internal_notes: $('campNotes').value.trim(),
      starts_at: $('campStart').value ? new Date($('campStart').value).toISOString() : new Date().toISOString(),
      expires_at: $('campEnd').value ? new Date($('campEnd').value).toISOString() : new Date(Date.now() + 30 * 86400_000).toISOString(),
      status: 'active',
    };
    const { error } = await supabase.rpc('cerca_admin_upsert_campaign', { p_campaign: payload });
    if (error) {
      alert(error.message);
      return;
    }
    editCampaignId = null;
    $('campaignForm').reset();
    await loadAdminCampaigns();
  });

  $('adminCampaignsList')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.campStatus) {
      await supabase.rpc('cerca_admin_set_campaign_status', {
        p_campaign_id: btn.dataset.campStatus,
        p_status: btn.dataset.val,
      });
      await loadAdminCampaigns();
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

  // App Settings Form
  $('adminSettingsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      default_locality: $('setDefaultLocality').value.trim(),
      default_radius_km: Number($('setDefaultRadius').value || 5),
      hero_title: $('setHeroTitle').value.trim(),
      legal_owner_name: $('setLegalOwner').value.trim(),
      legal_address: $('setLegalAddress').value.trim(),
    };
    const { error } = await supabase.rpc('cerca_admin_update_settings', { p_settings: payload });
    if (error) alert(error.message);
    else alert('Configuración guardada.');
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
