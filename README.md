# Guimar

App para teles LG (webOS) que muestra los catálogos de tus addons de Stremio en mosaico. Sin dependencias: HTML, CSS y JavaScript.

- **Probar en el PC:** `node server.js` y abre http://localhost:5178
- **Publicar y crear el instalador:** `node empaquetar.js`. Actualiza `docs/`, que la tele descarga sola desde GitHub Pages, y crea el `.ipk` en `dist/`.
- **Clave de TMDB (opcional):** en `app/config.js`, que no se sube: `window.GUIMAR_CONFIG = { tmdb: 'TU_CLAVE' };`

Los addons se añaden desde Ajustes y se guardan solo en cada aparato. Este producto usa la API de TMDB, pero no está avalado ni certificado por TMDB.

## Android TV

`android/` contiene la app para Android TV y Google TV: la misma página, transparente, encima de un reproductor nativo (Media3).

1. `node empaquetar.js`
2. `node android/compilar.js` crea `dist/guimar_<versión>.apk`. Necesita el JDK 17, el SDK de Android y Gradle en la carpeta `herramientas-android` del usuario, o en la que indique `GUIMAR_ANDROID`.

La firma se crea la primera vez en `android/` y no se sube: hay que guardarla para poder actualizar la app instalada.
