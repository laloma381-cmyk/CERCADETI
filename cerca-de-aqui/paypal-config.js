// CONFIGURACIÓN PÚBLICA DE PAYPAL PARA CERCA DE TI
// Pega aquí el Client ID de tu aplicación PayPal (Sandbox para pruebas; Live para producción).
// NUNCA pegues aquí el Client Secret. Ese secreto va en Supabase > Edge Functions > Secrets.
export const PAYPAL_CLIENT_ID = "PEGA_AQUI_TU_CLIENT_ID";
export const PAYPAL_CURRENCY = "EUR";
export const PAYPAL_INTENT = "capture";
