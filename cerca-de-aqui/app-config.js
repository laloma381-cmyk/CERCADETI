export const PAYMENTS_ENABLED = false;
export const ADSENSE_ENABLED = false; // Se activa únicamente tras configurar el CMP certificado y los identificadores reales.
export const DIRECT_CAMPAIGNS_ENABLED = false;

export const APP_VERSION = '2.2.1';
export const TERMS_VERSION = '2026-12-04-v2';
export const PRIVACY_VERSION = '2026-12-04-v2';

// La experiencia inicial solicitada es Pilar de la Horadada con un radio de 5 km.
// El usuario puede cambiar la localidad y el radio desde el selector del mapa.
export const DEFAULT_LOCALITY = 'Pilar de la Horadada, Alicante, España';
export const DEFAULT_CENTER = [37.865, -0.79];
export const DEFAULT_RADIUS_KM = 5;

export const CATEGORIES = [
  { id: 'Todos', label: 'Todos', emoji: '✨', mapGroup: 'Todos' },
  { id: 'Hostelería', label: 'Hostelería', emoji: '🍽️', mapGroup: 'Comer' },
  { id: 'Belleza', label: 'Belleza', emoji: '💇', mapGroup: 'Servicios' },
  { id: 'Salud', label: 'Salud', emoji: '💊', mapGroup: 'Salud' },
  { id: 'Tiendas', label: 'Tiendas', emoji: '🛍️', mapGroup: 'Tiendas' },
  { id: 'Hogar', label: 'Hogar', emoji: '🛠️', mapGroup: 'Hogar' },
  { id: 'Motor', label: 'Motor', emoji: '🚗', mapGroup: 'Motor' },
  { id: 'Servicios', label: 'Servicios', emoji: '🧑‍💼', mapGroup: 'Servicios' },
];

export const EMPTY_QUICK_ACCESS = [
  { label: 'Restaurantes', cat: 'Hostelería', emoji: '🍽️' },
  { label: 'Farmacias', cat: 'Salud', emoji: '💊' },
  { label: 'Supermercados', cat: 'Tiendas', emoji: '🛒' },
  { label: 'Talleres', cat: 'Motor', emoji: '🚗' },
  { label: 'Hogar', cat: 'Hogar', emoji: '🛠️' },
];
