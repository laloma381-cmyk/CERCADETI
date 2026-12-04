const COOKIE_STORAGE_KEY = 'cerca_cookie_consent_v3';

export function getCookiePreferences() {
  try {
    const raw = localStorage.getItem(COOKIE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function hasAnalyticsConsent() {
  return Boolean(getCookiePreferences()?.analytics);
}

// La aceptación de cookies propia nunca sustituye al CMP certificado TCF de Google.
export function hasAdConsent() {
  return false;
}

function savePreferences(prefs) {
  const record = {
    necessary: true,
    analytics: Boolean(prefs.analytics),
    ads: false,
    version: '2026-12-04-v2',
    savedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(COOKIE_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // El sitio sigue funcionando aunque el navegador bloquee el almacenamiento local.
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
  if (cAnalytics) cAnalytics.checked = Boolean(current?.analytics);
  if (prefsBox) prefsBox.hidden = false;
  banner.hidden = false;
}

export function initCookieBanner() {
  const banner = document.getElementById('cookieBanner');
  if (!banner) return;

  if (!getCookiePreferences()) banner.hidden = false;

  document.getElementById('cookieAcceptAll')?.addEventListener('click', () => {
    savePreferences({ analytics: true });
  });

  document.getElementById('cookieRejectOptional')?.addEventListener('click', () => {
    savePreferences({ analytics: false });
  });

  document.getElementById('cookieConfigureBtn')?.addEventListener('click', () => {
    const box = document.getElementById('cookieGranularBox');
    if (box) box.hidden = !box.hidden;
  });

  document.getElementById('cookieSaveCustom')?.addEventListener('click', () => {
    savePreferences({ analytics: Boolean(document.getElementById('cookieAnalytics')?.checked) });
  });

  document.querySelectorAll('[data-open-cookies]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      openCookieSettings();
    });
  });
}
