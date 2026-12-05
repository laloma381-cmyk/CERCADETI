const $ = (id) => document.getElementById(id);

// PWA shell cache version: 20261205-15 (keep aligned with service-worker.js).
let deferredPrompt = null;

export function initPWA() {
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;

  const isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');

  const installButtons = document.querySelectorAll('[data-pwa-install]');
  const updateButtonsVisibility = () => {
    installButtons.forEach((btn) => {
      if (isStandalone) {
        btn.hidden = true;
      } else if (deferredPrompt || isIOS) {
        btn.hidden = false;
      }
    });
  };

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    updateButtonsVisibility();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installButtons.forEach((btn) => {
      btn.hidden = true;
    });
  });

  installButtons.forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (deferredPrompt) {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice?.outcome === 'accepted') {
          deferredPrompt = null;
          updateButtonsVisibility();
        }
        return;
      }
      if (isIOS) {
        $('iosInstallModal')?.classList.add('show');
      } else {
        $('pwaGuideModal')?.classList.add('show');
      }
    });
  });

  updateButtonsVisibility();

  // Offline / Online indicator
  const offlineBanner = $('offlineBanner');
  const syncNetworkUI = () => {
    if (offlineBanner) {
      offlineBanner.hidden = navigator.onLine !== false;
    }
  };
  window.addEventListener('online', syncNetworkUI);
  window.addEventListener('offline', syncNetworkUI);
  syncNetworkUI();

  // Service worker registration & update notice
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('./service-worker.js?v=20261205-15', { scope: './', updateViaCache: 'none' })
      .then((reg) => {
        // Check for a newer shell whenever the app starts; the worker itself is scope-relative.
        reg.update().catch(() => {});
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              const toast = $('swUpdateBanner');
              if (toast) toast.hidden = false;
            }
          });
        });
      })
      .catch(() => {
        // The site remains usable in the browser if offline support is unavailable.
      });
  }

  $('swReloadBtn')?.addEventListener('click', () => {
    window.location.reload();
  });
}
