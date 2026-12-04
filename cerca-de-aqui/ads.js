import { ADS_CONFIG } from './ads-config.js';

let tcfReadyPromise = null;
let adsScriptPromise = null;

function waitForTcf() {
  if (typeof window.__tcfapi !== 'function') return Promise.resolve(false);
  if (tcfReadyPromise) return tcfReadyPromise;

  tcfReadyPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (ready) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(Boolean(ready));
    };
    const timer = setTimeout(() => finish(false), 12000);

    try {
      window.__tcfapi('addEventListener', 2, (tcData, success) => {
        if (!success || !tcData) return;
        const cmpLoaded = tcData.cmpStatus === 'loaded';
        const gdprReady = tcData.gdprApplies === false ||
          (typeof tcData.tcString === 'string' && tcData.tcString.length > 0);
        if (cmpLoaded && gdprReady) finish(true);
      });
    } catch {
      finish(false);
    }
  }).then((ready) => {
    if (!ready) tcfReadyPromise = null;
    return ready;
  });

  return tcfReadyPromise;
}

function loadAdSenseScript(client) {
  if (window.adsbygoogle) return Promise.resolve();
  if (adsScriptPromise) return adsScriptPromise;

  adsScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-cerca-adsense]');
    if (existing) {
      existing.addEventListener('load', resolve, { once: true });
      existing.addEventListener('error', reject, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.dataset.cercaAdsense = 'true';
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });

  return adsScriptPromise;
}

export async function mountAdBanner(target = '#adBanner', slotKey = 'top') {
  const host = typeof target === 'string' ? document.querySelector(target) : target;
  if (!host) return;

  host.hidden = true;
  host.replaceChildren();

  const client = String(ADS_CONFIG.adsenseClient || '').trim();
  const slot = String(ADS_CONFIG.slots?.[slotKey] || '').trim();
  if (!ADS_CONFIG.adsenseEnabled || !/^ca-pub-\d{10,20}$/.test(client) || !/^\d{5,20}$/.test(slot)) return;
  if (ADS_CONFIG.requireTcf && !(await waitForTcf())) return;

  const label = document.createElement('span');
  label.className = 'ad-badge';
  label.textContent = 'Publicidad';
  const unit = document.createElement('ins');
  unit.className = 'adsbygoogle';
  unit.style.display = 'block';
  unit.dataset.adClient = client;
  unit.dataset.adSlot = slot;
  unit.dataset.adFormat = 'auto';
  unit.dataset.fullWidthResponsive = 'true';
  host.append(label, unit);
  host.hidden = false;

  try {
    await loadAdSenseScript(client);
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  } catch {
    host.hidden = true;
    host.replaceChildren();
  }
}

export function withAds(cards) {
  return cards.join('');
}
