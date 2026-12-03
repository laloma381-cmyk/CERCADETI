const COOKIE_STORAGE_KEY = 'cerca_cookie_consent_v2';

export function getCookiePreferences() {
  try {
    const raw = localStorage.getItem(COOKIE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function hasAdConsent() {
  const prefs = getCookiePreferences();
  return Boolean(prefs?.ads);
}

export function hasAnalyticsConsent() {
  const prefs = getCookiePreferences();
  return Boolean(prefs?.analytics);
}

function savePreferences(prefs) {
  const record = {
    necessary: true,
    analytics: Boolean(prefs.analytics),
    ads: Boolean(prefs.ads),
    version: '2026-12-03-v1',
    savedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(COOKIE_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // ignore
  }
  const banner = document.getElementById('cookieBanner');
  if (banner) banner.hidden = true;
  window.cercaOnCookieChange?.(record);
}

export function openCookieSettings() {
  const banner = document.getElementById('cookieBanner');
  const prefsBox = document.getElementById('cookieGranularBox');
  if (!banner) return;
  const current = getCookiePreferences();
  const cAnalytics = document.getElementById('cookieAnalytics');
  const cAds = document.getElementById('cookieAds');
  if (cAnalytics) cAnalytics.checked = Boolean(current?.analytics);
  if (cAds) cAds.checked = Boolean(current?.ads);
  if (prefsBox) prefsBox.hidden = false;
  banner.hidden = false;
}

export function initCookieBanner() {
  const banner = document.getElementById('cookieBanner');
  if (!banner) return;

  const existing = getCookiePreferences();
  if (!existing) {
    banner.hidden = false;
  }

  document.getElementById('cookieAcceptAll')?.addEventListener('click', () => {
    savePreferences({ analytics: true, ads: true });
  });

  document.getElementById('cookieRejectOptional')?.addEventListener('click', () => {
    savePreferences({ analytics: false, ads: false });
  });

  document.getElementById('cookieConfigureBtn')?.addEventListener('click', () => {
    const box = document.getElementById('cookieGranularBox');
    if (box) box.hidden = !box.hidden;
  });

  document.getElementById('cookieSaveCustom')?.addEventListener('click', () => {
    const analytics = Boolean(document.getElementById('cookieAnalytics')?.checked);
    const ads = Boolean(document.getElementById('cookieAds')?.checked);
    savePreferences({ analytics, ads });
  });

  document.querySelectorAll('[data-open-cookies]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      openCookieSettings();
    });
  });
}
