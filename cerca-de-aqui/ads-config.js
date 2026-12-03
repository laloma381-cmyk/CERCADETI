import { ADSENSE_ENABLED, DIRECT_CAMPAIGNS_ENABLED } from './app-config.js';

export const ADS_CONFIG = {
  enabled: DIRECT_CAMPAIGNS_ENABLED,
  adsenseEnabled: ADSENSE_ENABLED,
  every: 5,
  fallbackText: '¿Tienes un negocio local? Destaca en Cerca de Ti',
  plansUrl: 'anunciate.html',
  adsenseClient: '',
  adsenseSlot: '',
  ads: [],
};
