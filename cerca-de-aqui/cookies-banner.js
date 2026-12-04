const COOKIE_STORAGE_KEY = 'cerca_cookie_notice_v4';

export function getCookiePreferences() {
  try {
    const raw = localStorage.getItem(COOKIE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function hasAnalyticsConsent() {
  return false;
}

export function hasAdConsent() {
  return false;
}

function acknowledgeNotice() {
  try {
    localStorage.setItem(COOKIE_STORAGE_KEY, JSON.stringify({
      necessary: true,
      analytics: false,
      ads: false,
      version: '2026-12-04-v3',
      savedAt: new Date().toISOString(),
    }));
  } catch {
    // El sitio sigue funcionando aunque el navegador bloquee el almacenamiento local.
  }
  const banner = document.getElementById('cookieBanner');
  if (banner) banner.hidden = true;
}

export function openCookieSettings() {
  const banner = document.getElementById('cookieBanner');
  if (banner) banner.hidden = false;
}

export function initCookieBanner() {
  const banner = document.getElementById('cookieBanner');
  if (!banner) return;
  if (!getCookiePreferences()) banner.hidden = false;

  document.getElementById('cookieAcceptAll')?.addEventListener('click', acknowledgeNotice);
  document.querySelectorAll('[data-open-cookies]').forEach((el) => {
    el.addEventListener('click', (event) => {
      event.preventDefault();
      openCookieSettings();
    });
  });
}
