# Cerca de Ti

Aplicación web móvil para conectar vecinos, comercios y servicios de Pilar de la Horadada, Torre de la Horadada y Mil Palmeras.

## Modelo comercial

Cerca de Ti separa tres productos que no deben confundirse:

1. **Directorio básico para negocios:** gratuito y sin caducidad. Todo negocio puede aparecer con nombre, categoría y ubicación/dirección, también en búsqueda y mapa. La ficha básica no muestra teléfono, WhatsApp ni datos de contacto ampliados. Su publicación requiere revisión y aprobación.
2. **Perfil ampliado de negocio:** suscripción propuesta de **4,99 €/mes**. Añade descripción detallada, fotografías, horarios, teléfono y WhatsApp, botón de contacto, productos/servicios y enlaces web o redes sociales. La suscripción es opcional: un negocio que no pague conserva su ficha básica.
3. **Suscripción particular sin publicidad:** **1,99 €/mes**. La web sigue siendo gratuita con anuncios. Quien quiera eliminarlos debe registrarse/iniciar sesión y contratar esta suscripción. El estado de suscripción debe comprobarse de forma segura en backend; el superadministrador está exento permanentemente.

**Promociones comerciales independientes:** semanal 4 € / 7 días, mensual 6 € / 30 días y destacada 9 € / 30 días. No incluyen ni sustituyen las suscripciones de perfil ampliado o sin publicidad.

Los importes son precios iniciales propuestos. No activar cobros ni afirmar que una suscripción está operativa hasta integrar un proveedor de pago, persistir y validar los estados de suscripción en backend, y publicar condiciones transparentes de renovación y cancelación.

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

**Aplicada en producción:** migración `20261201075630_cerca_restore_free_directory_and_total_manager` ejecutada correctamente el 1 de diciembre de 2026. La migración adicional de seguridad `20261201075657_cerca_admin_rpc_security_wrappers` y el ajuste `20261201081000_cerca_admin_users_email_cast` también están aplicados.

## Validaciones

- Sintaxis JavaScript comprobada con `node --check`.
- Pruebas de búsqueda por sinónimos, scoring, categorías y distancias.
- GitHub Actions: validación de módulos, mapa, aislamiento, enlaces internos y comprobaciones del directorio superada.
- Pendiente tras aplicar la migración: probar envío gratuito, aprobación/rechazo, lectura anónima, promoción de pago y panel con una sesión real.
- Pendiente antes del lanzamiento: completar los datos legales y conectar/desplegar el repositorio en Netlify. No se ha desplegado esta versión.



## Gestor total

La navegación principal muestra **Gestor total** a las cuentas activas de `cerca_admins`. Incluye estadísticas, inventario de negocios (alta, edición, aprobación, pausa, destacado y eliminación), consulta de usuarios y suspensión/reactivación dentro de Cerca de Ti, además del control de negocios promocionados. Las operaciones administrativas se validan en RPC con `cerca_private.is_admin()`; las cuentas administradoras están protegidas.

La suspensión de usuarios afecta a las funciones autenticadas de Cerca de Ti y no modifica las cuentas ni permisos compartidos de CAJUMAV.


## Publicación

- Sitio publicado en GitHub Pages: https://laloma381-cmyk.github.io/CERCADETI/
- El workflow de Pages publica el contenido de `cerca-de-aqui/` en la raíz del sitio.
- Despliegue de producción confirmado por GitHub Actions el 1 de diciembre de 2026.
