# Cerca de Ti

Directorio gratuito de comercios, profesionales y servicios locales en España.

## Aplicación

La web está en [cerca-de-aqui/](./cerca-de-aqui/). Incluye buscador, categorías, mapa OpenStreetMap, fichas gratuitas, registro, edición de fichas propias, fotografías y Gestor Total con autorización verificada en Supabase.

## Modelo de negocio

- Usuarios y negocios: 100 % gratuito.
- Sin pagos, PayPal, suscripciones, fichas premium ni campañas directas.
- Única fuente de ingresos prevista: Google AdSense, actualmente desactivado.
- No se cargará AdSense hasta configurar un identificador real y una CMP certificada por Google integrada con IAB TCF para el EEE.

## Supabase

Proyecto: `cxdfejzmeqrjhzupdhdb`.

Las tablas y datos históricos de pagos se conservan sin borrarlos. Las funciones de cobro están deshabilitadas; las políticas de publicación se limitan al plan gratuito. Las fotos se almacenan en el bucket `cerca-business-photos` con subida autenticada a carpetas propias.

## Publicación web

GitHub Pages publica el contenido de `cerca-de-aqui/` en:

https://laloma381-cmyk.github.io/CERCADETI/

## Android

La aplicación Android se construye mediante GitHub Actions. Consulta [ANDROID-APP.md](./ANDROID-APP.md). El APK solo se considerará listo cuando el workflow de compilación termine correctamente y se verifique el artefacto.

## Datos legales pendientes

Antes de dar por completa la documentación legal, el titular debe facilitar y confirmar:
- Nombre completo o razón social.
- NIF/CIF.
- Domicilio legal completo.

Correo de contacto: cercadetiapp2026@gmail.com.

## Separación de proyectos

Este repositorio es independiente de CAJUMA y CAJUMAV. No modificar tablas ni funciones de esas aplicaciones.
