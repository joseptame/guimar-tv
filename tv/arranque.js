/* Arranque en la tele: usa la última versión publicada en GitHub y, si no puede, la copia guardada o la del paquete.
   GUIMAR_URL y GUIMAR_VERSION los escribe empaquetar.js. */
(function () {
  var KEY = 'guimar.version', saved = null, started = false;
  try { saved = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  if (saved && (!saved.js || saved.base !== GUIMAR_VERSION)) saved = null; // un paquete nuevo manda sobre la copia antigua

  function packaged() { var s = document.createElement('script'); s.src = 'app.js'; document.body.appendChild(s); }
  function run(v) {
    if (started) return; started = true;
    if (!v) return packaged();
    try {
      var css = document.createElement('style'); css.textContent = v.css;
      var old = document.querySelector('link[rel=stylesheet]'); old.parentNode.replaceChild(css, old);
      document.getElementById('app').innerHTML = v.html;
      (0, eval)(v.js);
    } catch (e) { // versión defectuosa: se descarta y se vuelve a la del paquete
      try { localStorage.setItem(KEY, JSON.stringify({ base: GUIMAR_VERSION, bad: v.version })); } catch (x) {}
      location.reload();
    }
  }
  function get(file) {
    return fetch(GUIMAR_URL + file + '?t=' + Date.now()).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  if (!GUIMAR_URL) return run(null);
  var bad = null; try { bad = JSON.parse(localStorage.getItem(KEY)).bad; } catch (e) {}
  setTimeout(function () { run(saved); }, 6000); // sin respuesta: no se hace esperar más
  get('version.json').then(function (n) {
    if (n.version === bad || n.version === (saved ? saved.version : GUIMAR_VERSION)) return run(saved);
    return get('guimar.json').then(function (v) {
      if (!v.js || !v.css || !v.html) throw new Error('incompleta');
      v.base = GUIMAR_VERSION;
      try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {}
      run(v); // si ya arrancó por tiempo, queda guardada para la próxima vez
    });
  }).catch(function () { run(saved); });
})();
