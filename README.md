# Guimar

App para teles LG (webOS) que muestra los catálogos de tus addons de Stremio en mosaico. Sin dependencias: HTML, CSS y JavaScript.

- **Probar en el PC:** `node server.js` y abre http://localhost:5178
- **Publicar y crear el instalador:** `node empaquetar.js`. Actualiza `docs/`, que la tele descarga sola desde GitHub Pages, y crea el `.ipk` en `dist/`.
- **Clave de TMDB (opcional):** en `app/config.js`, que no se sube: `window.GUIMAR_CONFIG = { tmdb: 'TU_CLAVE' };`

Los addons se añaden desde Ajustes y se guardan solo en cada aparato. Este producto usa la API de TMDB, pero no está avalado ni certificado por TMDB.
