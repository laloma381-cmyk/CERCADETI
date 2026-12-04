# Cerca de Ti para Android

La aplicación Android usa el sitio oficial publicado en GitHub Pages dentro de un WebView seguro, de modo que comparte la misma interfaz, buscador, mapa, fichas, cuenta y actualizaciones que la web. No mantiene una copia antigua de los HTML. Conserva el identificador de paquete del prototipo anterior para no romper su identidad.

## Identidad
- Nombre visible: Cerca de Ti
- Identificador de aplicación: `com.cercadeaqui.app` (se conserva para compatibilidad con el prototipo anterior)
- Enlace de recuperación: `cercadeaqui://auth-callback` (añadido al manifiesto; falta añadirlo a las Redirect URLs permitidas en Supabase Auth para verificar el retorno desde correo).
- Versión: 2.2.0
- Icono propio en dorado y negro.

## Funciones Android
- Geolocalización solo después de solicitar permiso al usuario.
- Selector de archivos del sistema para adjuntar hasta tres fotografías.
- Almacenamiento de sesión y navegación hacia atrás.
- HTTPS obligatorio; no se permiten conexiones HTTP inseguras.
- Los enlaces externos se abren fuera de la aplicación.

## Compilación
GitHub Actions ejecuta `.github/workflows/android-apk.yml` y genera `app/build/outputs/apk/debug/app-debug.apk` como artefacto `cerca-de-ti-android-debug`.

La APK se considera generada solo cuando el trabajo de Actions termina en verde y el artefacto se puede descargar. Es una APK de depuración instalable para pruebas, no una publicación firmada para Google Play.
