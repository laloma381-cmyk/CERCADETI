// CONFIGURACIÓN PÚBLICA DE PAYPAL PARA CERCA DE TI
// Pega aquí el Client ID público de tu app PayPal.
// PAYPAL_ENV: "sandbox" para pruebas; "live" para cobros reales.
// NUNCA pegues aquí el Client Secret: va únicamente en Supabase > Edge Functions > Secrets.
export const PAYPAL_CLIENT_ID = "PEGA_AQUI_TU_CLIENT_ID";
export const PAYPAL_ENV = "sandbox";
export const PAYPAL_CURRENCY = "EUR";
