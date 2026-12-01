# Cerca de Ti

Aplicación web móvil para conectar vecinos, comercios y servicios de Pilar de la Horadada, Torre de la Horadada y Mil Palmeras.

## Modelo comercial

- Ficha básica de directorio: gratuita, sin pago y sin caducidad; se publica tras revisión.
- Promoción semanal: 4 € / 7 días.
- Promoción mensual: 6 € / 30 días.
- Promoción destacada: 9 € / 30 días.
- Las promociones son opcionales. Una ficha gratuita nunca exige pago.

## Componentes

- `index.html`: interfaz móvil, registro/inicio de sesión, recuperación de contraseña, aceptación legal, mapa y formulario.
- `directory.js`: consulta del directorio, búsqueda, categorías, filtros, paginación, mapa y envío de fichas.
- `search-utils.js`: búsqueda por sinónimos y erratas, horarios y cálculo de distancias.
- `admin.js`: catálogo editorial, moderación, edición, destacados, pausa/reactivación y estadísticas.
- `terminos.html` y `privacidad.html`: documentos legales provisionales. Completar la identidad, domicilio y correo del responsable y revisar jurídicamente antes del lanzamiento.
- `supabase/migrations/`: esquema, funciones y políticas RLS propias de Cerca de Ti.

## Backend y aislamiento

- Proyecto Supabase: `cxdfejzmeqrjhzupdhdb`.
- La autenticación usa Supabase Auth del proyecto existente.
- Las tablas y funciones de Cerca de Ti usan el prefijo `cerca_`.
- El sitio no consulta ni modifica `public.profiles` ni `public.reports`; la lista de administradores de Cerca está aislada en `public.cerca_admins`.
- La autorización administrativa se verifica en backend con `cerca_private.is_admin()` y consentimiento legal vigente.
- RLS limita la lectura pública a fichas publicadas y a campos comerciales.
- El usuario puede declarar Bizum o efectivo, pero eso no confirma el pago. El superadministrador debe verificar el pago antes de publicar promociones.
- No incluir claves secretas ni service-role en archivos públicos. El cliente utiliza una clave publishable.

## Estado real de migraciones en producción

La base de datos informa como aplicadas estas migraciones de Cerca de Ti:

1. `20261126054509_cerca_de_aqui_isolated_tables_and_rls`
2. `20261126054538_cerca_admin_review_rpc`
3. `20261126054551_cerca_secure_listing_submission`
4. `20261126054818_cerca_use_invoker_functions`
5. `20261126054840_cerca_rls_policy_and_index_tuning`
6. `20261126154928_cerca_required_signup_and_legal_consent`
7. `20261127095730_cerca_public_own_directory`
8. `20261127214532_cerca_paid_ads_inventory`
9. `20261127221906_cerca_admin_catalogue_and_dashboard`
10. `20261127223521_cerca_revoke_rls_bypass_privileges`

La base de datos tiene RLS activado en `cerca_listings`, `cerca_payment_reports`, `cerca_user_consents` y `cerca_admins`. La tabla `cerca_listings` está vacía en la comprobación realizada el 1 de diciembre de 2026.

## Corrección preparada

La migración `20261201070000_cerca_restore_free_directory.sql` restaura el modelo mixto después de las migraciones anteriores:

- Acepta fichas gratuitas `directory_free` con precio cero y estado de pago `not_required`.
- La ficha gratuita queda pendiente de moderación y solo se publica tras aprobación.
- No crea justificantes de pago para las fichas gratuitas.
- Las promociones conservan las tarifas 4/6/9 € y requieren pago verificado.
- La reactivación administrativa conserva la ausencia de caducidad de las fichas gratuitas.
- Las estadísticas del panel cuentan las fichas gratuitas activas.
- No cambia tablas, políticas ni datos de CAJUMAV.

**Aplicación pendiente:** ejecutar el archivo SQL completo en el SQL Editor de Supabase después del estado de producción indicado arriba. La migración no se ha aplicado automáticamente.

## Validaciones

- Sintaxis JavaScript comprobada con `node --check`.
- Pruebas de búsqueda por sinónimos, scoring, categorías y distancias.
- GitHub Actions: validación de módulos, mapa, aislamiento, enlaces internos y comprobaciones del directorio superada.
- Pendiente tras aplicar la migración: probar envío gratuito, aprobación/rechazo, lectura anónima, promoción de pago y panel con una sesión real.
- Pendiente antes del lanzamiento: completar los datos legales y conectar/desplegar el repositorio en Netlify. No se ha desplegado esta versión.



## Gestor total

La navegación principal muestra **Gestor total** a las cuentas activas de `cerca_admins`. Incluye estadísticas, inventario de negocios (alta, edición, aprobación, pausa, destacado y eliminación), consulta de usuarios y suspensión/reactivación dentro de Cerca de Ti, además del control de negocios promocionados. Las operaciones administrativas se validan en RPC con `cerca_private.is_admin()`; las cuentas administradoras están protegidas.

La suspensión de usuarios afecta a las funciones autenticadas de Cerca de Ti y no modifica las cuentas ni permisos compartidos de CAJUMAV.


## Planes por periodo, PayPal y PWA

- La pantalla `contrata.html` ofrece Perfil ampliado negocio y Navegación sin anuncios con selector compartido de 1, 3, 6 y 12 meses.
- Los precios mostrados son finales con IVA incluido. Los pagos son por periodo, sin renovación automática.
- `paypal-config.js`: pega en `PAYPAL_CLIENT_ID` el Client ID público de la app PayPal. No guardes el Client Secret en el frontend.
- En Supabase > Edge Functions > Secrets configura `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` y `PAYPAL_ENV=sandbox` para pruebas (usa `live` al pasar a producción). El secreto de PayPal y `SUPABASE_SERVICE_ROLE_KEY` solo se usan en el servidor.
- Ejecuta la migración `supabase/migrations/20261201190000_cerca_paypal_period_subscriptions.sql` en el SQL Editor del proyecto `cxdfejzmeqrjhzupdhdb`.
- Despliega desde la carpeta `cerca-de-aqui` las funciones `paypal-create-order`, `paypal-capture-order` y `paypal-client-token` con Supabase CLI, o publícalas desde el panel de Supabase. Con CLI: `cd cerca-de-aqui`; `supabase link --project-ref cxdfejzmeqrjhzupdhdb`; `supabase db push`; `supabase secrets set PAYPAL_CLIENT_ID=TU_CLIENT_ID PAYPAL_CLIENT_SECRET=TU_CLIENT_SECRET PAYPAL_ENV=sandbox`; `supabase functions deploy paypal-create-order`; `supabase functions deploy paypal-capture-order`; `supabase functions deploy paypal-client-token`. En producción sustituye `PAYPAL_ENV=sandbox` por `PAYPAL_ENV=live` y usa credenciales Live. El navegador no marca un pago como realizado: el servidor captura y verifica la operación con PayPal antes de activar el periodo.
- `ads.js` + `ads-config.js` montan el banner propio y lo ocultan si la cuenta tiene una suscripción activa `ad_free`. Cuando AdSense esté aprobado, configura `adsenseClient` y `adsenseSlot`.
- `manifest.webmanifest`, `icon.svg` y `service-worker.js` habilitan la instalación PWA. El sitio debe servirse por HTTPS; Safari en iPhone y Chrome en Android permiten añadirlo a la pantalla de inicio.
- El diseño conserva la distribución completa desde 768 px y aplica el diseño compacto por debajo de ese ancho.

### Variables y publicación

1. En `paypal-config.js`, sustituye `PEGA_AQUI_TU_CLIENT_ID` por el Client ID público de PayPal.
2. En Supabase configura los secretos indicados arriba y despliega las dos Edge Functions.
3. Ejecuta la migración SQL antes de aceptar pagos.
4. En Netlify conecta el repositorio `laloma381-cmyk/CERCADETI`, selecciona la rama `feature/precios-paypal-pwa-responsive`, usa la configuración existente de `netlify.toml` (base `cerca-de-aqui`, publish `.`) y activa HTTPS. Vercel también puede publicar el directorio `cerca-de-aqui` como proyecto estático.
5. Para producción, cambia PayPal a Live en Supabase y usa el Client ID Live y `PAYPAL_ENV = "live"` en `paypal-config.js`. Haz primero una compra de prueba en Sandbox.

**Importante:** crear la rama y el código no despliega automáticamente las funciones ni aplica la migración a Supabase. Esos pasos deben ejecutarse en el proyecto conectado antes de cobrar a clientes.
