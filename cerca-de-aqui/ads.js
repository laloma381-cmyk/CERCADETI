import { ADS_CONFIG } from './ads-config.js';
import { supabase } from './supabase-client.js';
import { hasAdConsent } from './cookies-banner.js';

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));

let liveCampaigns = [];
let runtimeSettings = {
  adsense_enabled: ADS_CONFIG.adsenseEnabled,
  adsense_client: ADS_CONFIG.adsenseClient,
  adsense_slot: ADS_CONFIG.adsenseSlot,
  campaigns_enabled: ADS_CONFIG.enabled,
};

const trackedImpressions = new Set();

export function setAdRuntimeSettings(settings) {
  if (!settings) return;
  runtimeSettings = {
    adsense_enabled: Boolean(settings.adsense_enabled),
    adsense_client: String(settings.adsense_client || ''),
    adsense_slot: String(settings.adsense_slot || ''),
    campaigns_enabled: settings.campaigns_enabled !== false,
  };
}

export async function loadActiveCampaigns() {
  try {
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('cerca_ad_campaigns')
      .select('id,advertiser,campaign_type,title,short_text,image_url,target_url,category,locality,device_target,starts_at,expires_at,status')
      .eq('status', 'active')
      .lte('starts_at', nowIso)
      .gte('expires_at', nowIso)
      .limit(40);
    if (!error && Array.isArray(data)) {
      liveCampaigns = data;
    }
  } catch {
    // Table may not yet exist before latest SQL migration; degrade gracefully
  }
  return liveCampaigns;
}

function deviceMatches(c) {
  const d = c.device_target || 'all';
  if (d === 'all') return true;
  const isMobile = window.innerWidth < 768;
  return d === 'mobile' ? isMobile : !isMobile;
}

function filterCampaigns(type, category = 'Todos', locality = '') {
  if (!runtimeSettings.campaigns_enabled) return [];
  const catLower = String(category || '').toLowerCase();
  const locLower = String(locality || '').toLowerCase();

  return liveCampaigns.filter((c) => {
    if (c.campaign_type !== type) return false;
    if (!deviceMatches(c)) return false;
    if (c.category && catLower && catLower !== 'todos' && c.category.toLowerCase() !== catLower) {
      return false;
    }
    if (c.locality && locLower && !locLower.includes(c.locality.toLowerCase())) {
      return false;
    }
    return /^https?:\/\//i.test(String(c.target_url || ''));
  });
}

function recordCampaignEvent(campaignId, eventType) {
  if (!campaignId) return;
  if (eventType === 'ad_impression') {
    if (trackedImpressions.has(campaignId)) return;
    trackedImpressions.add(campaignId);
  }
  supabase.rpc('cerca_track_event', {
    p_event_type: eventType,
    p_listing_id: null,
    p_campaign_id: campaignId,
    p_meta: {},
  }).then(() => {}, () => {});
}

function adCardHtml(ad) {
  const img = /^https:\/\//i.test(String(ad.image_url || ''))
    ? `<div class="business-photo-wrap"><img class="business-photo" src="${esc(ad.image_url)}" alt="${esc(ad.title)}" loading="lazy"><span class="business-ribbon ad-label">Publicidad</span></div>`
    : `<div class="business-photo-wrap"><div class="business-fallback">📣</div><span class="business-ribbon ad-label">Publicidad</span></div>`;

  if (ad.id) recordCampaignEvent(ad.id, 'ad_impression');

  return `<article class="business-card is-ad">
    ${img}
    <div class="business-card-content">
      <div class="business-card-top"><h3>${esc(ad.title)}</h3></div>
      <span class="ad-badge">Publicidad · ${esc(ad.advertiser || 'Anunciante local')}</span>
      ${ad.short_text ? `<p class="business-meta">${esc(ad.short_text)}</p>` : ''}
    </div>
    <div class="business-actions" style="grid-template-columns:1fr">
      <a class="btn btn-primary" href="${esc(ad.target_url)}" target="_blank" rel="sponsored noopener noreferrer" data-ad-click="${esc(ad.id || '')}">Visitar anuncio →</a>
    </div>
  </article>`;
}

export function withAds(cards, category = 'Todos', locality = '') {
  const inFeed = filterCampaigns('in_feed', category, locality);
  if (!inFeed.length) return cards.join('');
  const every = Math.max(3, Number(ADS_CONFIG.every) || 5);
  const out = [];
  cards.forEach((card, i) => {
    out.push(card);
    if ((i + 1) % every === 0 && i < cards.length - 1) {
      out.push(adCardHtml(inFeed[Math.floor(i / every) % inFeed.length]));
    }
  });
  return out.join('');
}

export function getCategorySponsor(category, locality) {
  const list = filterCampaigns('category_sponsor', category, locality);
  const item = list[0];
  if (item?.id) recordCampaignEvent(item.id, 'ad_impression');
  return item || null;
}

export function mountAdBanner(target = '#adBanner', category = 'Todos', locality = '') {
  const host = typeof target === 'string' ? document.querySelector(target) : target;
  if (!host) return;

  // 1. Direct Banner Campaign (if active)
  const banners = filterCampaigns('banner_top', category, locality);
  if (banners.length) {
    const b = banners[0];
    recordCampaignEvent(b.id, 'ad_impression');
    host.hidden = false;
    host.innerHTML = `<a class="ad-card-banner" href="${esc(b.target_url)}" target="_blank" rel="sponsored noopener noreferrer" data-ad-click="${esc(b.id)}">
      <div style="display:grid;gap:2px;min-width:0">
        <span class="ad-badge">Publicidad · ${esc(b.advertiser)}</span>
        <strong style="font-size:14px">${esc(b.title)}</strong>
        ${b.short_text ? `<span class="business-meta">${esc(b.short_text)}</span>` : ''}
      </div>
      <span class="btn btn-outline" style="min-height:36px;padding:0 12px">Ver →</span>
    </a>`;
    return;
  }

  // 2. Google AdSense ONLY if enabled AND user accepted EU advertising cookies
  if (
    runtimeSettings.adsense_enabled &&
    runtimeSettings.adsense_client &&
    runtimeSettings.adsense_slot &&
    hasAdConsent()
  ) {
    host.hidden = false;
    host.innerHTML = `<div style="text-align:center">
      <span class="ad-badge" style="margin-bottom:6px">Publicidad</span>
      <ins class="adsbygoogle" style="display:block" data-ad-client="${esc(runtimeSettings.adsense_client)}" data-ad-slot="${esc(runtimeSettings.adsense_slot)}" data-ad-format="auto" data-full-width-responsive="true"></ins>
    </div>`;
    if (!document.querySelector('script[data-cerca-adsense]')) {
      const s = document.createElement('script');
      s.async = true;
      s.crossOrigin = 'anonymous';
      s.dataset.cercaAdsense = 'true';
      s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(runtimeSettings.adsense_client)}`;
      document.head.appendChild(s);
    }
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch {
      // AdSense pending script load
    }
    return;
  }

  // 3. Local Business Self-Promo Banner (always allowed, no user pricing)
  host.hidden = false;
  host.innerHTML = `<a class="ad-card-banner" href="${esc(ADS_CONFIG.plansUrl)}">
    <div style="display:grid;gap:2px;min-width:0">
      <span class="ad-badge">Publicidad local</span>
      <strong style="font-size:14px">${esc(ADS_CONFIG.fallbackText)}</strong>
    </div>
    <span class="btn btn-secondary" style="min-height:36px;padding:0 12px">Anúnciate →</span>
  </a>`;
}

document.addEventListener('click', (e) => {
  const link = e.target.closest('[data-ad-click]');
  if (!link) return;
  const id = link.dataset.adClick;
  if (id) recordCampaignEvent(id, 'ad_click');
});
