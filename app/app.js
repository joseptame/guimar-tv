'use strict';
/* Guimar: cliente en mosaico para addons de Stremio. Sin dependencias. */

var DEFAULT_ADDONS = [
  'https://v3-cinemeta.strem.io/manifest.json',
  'https://opensubtitles-v3.strem.io/manifest.json'
];
var TYPES = { movie: 'Películas', series: 'Series', channel: 'Canales', tv: 'TV en directo', anime: 'Anime' };
var NAMES = { Popular: 'Populares', New: 'Por año', Featured: 'Destacadas' };
var GENRES = { Action: 'Acción', Adventure: 'Aventura', Animation: 'Animación', Biography: 'Biografía', Comedy: 'Comedia', Crime: 'Crimen', Documentary: 'Documental', Family: 'Familiar', Fantasy: 'Fantasía', History: 'Historia', Horror: 'Terror', Mystery: 'Misterio', 'Sci-Fi': 'Ciencia ficción', Sport: 'Deporte', Thriller: 'Suspense', War: 'Bélico', 'Bélica': 'Bélico', 'Bélica y política': 'Bélico y política', 'Sci-Fi & Fantasy': 'Ciencia ficción y fantasía', 'Action & Adventure': 'Acción y aventura', 'War & Politics': 'Bélico y política', Familia: 'Familiar' };

/* ---------- Utilidades ---------- */
function load(key, def) { try { return JSON.parse(localStorage.getItem('guimar.' + key)) || def; } catch (e) { return def; } }
// Solo para mirar, nunca para cambiar lo que devuelve: no vuelve a interpretar lo guardado si no ha cambiado.
var glances = {};
function glance(key) {
  var raw = localStorage.getItem('guimar.' + key) || '', g = glances[key];
  if (!g || g.raw !== raw) { g = glances[key] = { raw: raw, v: load(key, {}), ids: {} }; if (Array.isArray(g.v)) g.v.forEach(function (x) { g.ids[x.id] = 1; }); }
  return g;
}
function save(key, v) { try { localStorage.setItem('guimar.' + key, JSON.stringify(v)); } catch (e) { toast('No se ha podido guardar'); } if (key === 'library' || key === 'watched' || key === 'progress') syncSoon(); }
// Todo el texto externo entra como textContent, nunca como HTML.
function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text).replace(/&(amp|apos|quot|#0?39);/g, function (x, k) { return k === 'amp' ? '&' : k === 'quot' ? '"' : "'"; }); return e; }
function focusable(tag, cls, text, action) { var e = h(tag, 'f ' + cls, text); e.tabIndex = -1; e.onclick = action; return e; }
function add(parent) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]); return parent; }
function clear(e) { while (e.firstChild) e.removeChild(e.firstChild); return e; }
var toastTimer;
function toast(text, good) { var t = document.getElementById('toast'); t.textContent = text; t.className = good ? 'show good' : 'show'; clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.className = ''; }, 4000); }
// Petición con límite de tiempo. webOS 4 no tiene AbortController: ahí solo se deja de esperar.
function request_(url, options, ms) {
  if (shell && /^https:\/\/api\.real-debrid\.com\//.test(url)) return shellRequest(url, options, ms);
  var c = window.AbortController ? new AbortController() : null, timer;
  if (c) options.signal = c.signal;
  return Promise.race([fetch(url, options), new Promise(function (ok, no) { timer = setTimeout(function () { if (c) c.abort(); no(new Error('tiempo')); }, ms); })])
    .then(function (r) { return r.text().then(function (x) { clearTimeout(timer); return { ok: r.ok, status: r.status, text: x }; }); }, function (e) { clearTimeout(timer); throw e; });
}
function getJSON(url, ms, headers) {
  return request_(url, { headers: headers || {} }, ms || 20000).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return JSON.parse(r.text); });
}
function clock(s) { s = Math.max(0, Math.floor(s || 0)); var m = Math.floor(s / 60) % 60, hh = Math.floor(s / 3600), ss = s % 60; return (hh ? hh + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (ss < 10 ? '0' : '') + ss; }

/* ---------- Addons ---------- */
var addons = [];
// Los manifiestos se recuerdan: con quick se arranca con ellos al momento y se ponen al día por detrás.
var addonsTurn = 0;
function loadAddons(quick) {
  var turn = ++addonsTurn, urls = load('addons', DEFAULT_ADDONS), kept = load('manifests', {});
  function made(url, m) { return { url: url, base: url.replace(/\/manifest\.json.*$/, ''), m: m }; }
  function std(a) { return DEFAULT_ADDONS.indexOf(a.url) >= 0; }
  function use(list) { addons = list.filter(function (a) { return !std(a); }).concat(list.filter(std)); }
  var fresh = Promise.all(urls.map(function (url) {
    return getJSON(url, 10000).then(function (m) { if (!m || !m.id) throw new Error('manifest'); return made(url, m); })
      .catch(function () { return kept[url] ? made(url, kept[url]) : { url: url, error: true }; });
  })).then(function (list) {
    if (turn !== addonsTurn) return; // mientras tanto se ha cambiado la lista
    var now = {}; list.forEach(function (a) { if (!a.error) now[a.url] = a.m; });
    if (quick && JSON.stringify(now) === JSON.stringify(kept)) return;
    save('manifests', now); use(list);
  });
  if (!quick || !urls.length || !urls.every(function (u) { return kept[u]; })) return fresh;
  use(urls.map(function (u) { return made(u, kept[u]); }));
  return Promise.resolve();
}
function supports(a, resource, type, id) {
  if (a.error) return false;
  return (a.m.resources || []).some(function (r) {
    var o = typeof r === 'string' ? { name: r, types: a.m.types, idPrefixes: a.m.idPrefixes } : r;
    if (o.name !== resource) return false;
    var t = o.types || a.m.types, p = o.idPrefixes || a.m.idPrefixes;
    return (!t || t.indexOf(type) >= 0) && (!p || !p.length || p.some(function (x) { return id.indexOf(x) === 0; }));
  });
}
function ask(a, resource, type, id, extra) {
  var x = Object.keys(extra || {}).filter(function (k) { return extra[k] != null && extra[k] !== ''; })
    .map(function (k) { return k + '=' + encodeURIComponent(extra[k]); }).join('&');
  return getJSON(a.base + '/' + resource + '/' + encodeURIComponent(type) + '/' + encodeURIComponent(id) + (x ? '/' + x : '') + '.json');
}
function extras(c) { return c.extra || (c.extraSupported || []).map(function (n) { return { name: n, isRequired: (c.extraRequired || []).indexOf(n) >= 0 }; }); }
// Busca en otro catálogo el género elegido, aunque allí se llame distinto (War, Bélica, Bélica y política).
function sameGenre(want, opts) {
  if (!want) return null;
  function label(o) { return (GENRES[o] || o).toLowerCase(); }
  function parts(t) { return t.split(' y '); }
  var w = label(want);
  return opts.filter(function (o) { return label(o) === w; })[0] ||
    opts.filter(function (o) { return parts(label(o)).some(function (p) { return parts(w).indexOf(p) >= 0; }); })[0] || null;
}
function extraOf(c, n) { return extras(c).filter(function (e) { return e.name === n; })[0]; }
function catalogs(type) {
  var out = [];
  addons.forEach(function (a) {
    if (!a.error) (a.m.catalogs || []).forEach(function (c) { if (!type || c.type === type) out.push({ a: a, c: c }); });
  });
  return out;
}
function browsable(x) {
  if (!extras(x.c).every(function (e) { return !e.isRequired || e.name === 'genre'; })) return false;
  // Un catálogo de serie se oculta si un addon del usuario ya ofrece otro con el mismo nombre.
  return DEFAULT_ADDONS.indexOf(x.a.url) < 0 || !catalogs(x.c.type).some(function (y) {
    return DEFAULT_ADDONS.indexOf(y.a.url) < 0 && catName(y.c).toLowerCase() === catName(x.c).toLowerCase() && browsable(y);
  });
}
function catName(c) { return NAMES[c.name] || c.name || c.id; }

/* ---------- Siguiendo y visto ---------- */
function slim(m) { return { id: m.id, type: m.type, name: m.name, poster: m.poster, background: m.background, description: m.description, imdbRating: m.imdbRating, releaseInfo: m.releaseInfo || m.year }; }
function followed(id) { return load('library', []).filter(function (i) { return i.id === id; })[0]; }
function unfollow(id) { save('library', load('library', []).filter(function (i) { return i.id !== id; })); }
// Quitar a mano de Siguiendo: se olvida también por dónde iba, en la película o en todos los episodios.
function forget(id) {
  var rec = followed(id) || {}, show = rec.type === 'series' && rec.video ? rec.video.split(':').slice(0, -2).join(':') : '', p = load('progress', {});
  Object.keys(p).forEach(function (k) { if (k === id || k === rec.video || k.indexOf(id + ':') === 0 || (show && k.indexOf(show + ':') === 0)) delete p[k]; });
  save('progress', p); unfollow(id);
}
function follow(m, extra) {
  var old = followed(m.id) || {};
  var rest = load('library', []).filter(function (i) { return i.id !== m.id; });
  save('library', [Object.assign({}, old, slim(m), extra)].concat(rest).slice(0, 300));
}

/* ---------- Capas y navegación con el mando ---------- */
/* ---------- Android TV ---------- */
// En Android esta misma página va transparente encima de un reproductor nativo (android/). En las LG, shell no existe.
var shell = window.GuimarAndroid || null, shellIp = '', nativeLive = null, nativeCount = 0, shellApp = '', shellNew = '', shellWait = null;
function tellShell(m) { shell.postMessage(JSON.stringify(m)); }
if (shell) {
  document.documentElement.classList.add('android');
  shell.onmessage = function (e) {
    var m = JSON.parse(e.data);
    if (m.type === 'hello') { shellIp = m.ip || ''; shellApp = m.app || ''; if (shellApp) setTimeout(shellCheck, 8000); }
    else if (m.type === 'update') shellUpdate(m);
    else if (m.type === 'rd') { if (asks[m.n]) asks[m.n](m); }
    else if (m.type === 'noyoutube') toast('No se ha podido abrir YouTube en la tele');
    else if (nativeLive && m.session === nativeLive.session) nativeLive.heard(m);
  };
  tellShell({ cmd: 'hello' });
}
// La app de Android busca y descarga sola su versión nueva; aquí solo se pregunta, y nunca en mitad de un vídeo.
function shellCheck() { if (!shellNew && !document.hidden && !document.querySelector('.native')) tellShell({ cmd: 'check' }); }
if (shell) setInterval(shellCheck, 6 * 36e5);
function shellUpdate(m) {
  if (m.state === 'ready') { shellNew = m.name; var l = load('updatelater', {}); if (l.name !== m.name || Date.now() - l.at > 864e5) shellAsk(); }
  else if (m.state === 'working') toast('Preparando la actualización…', true);
  else if (m.state === 'permission') toast('Falta permitir que Guimar instale apps. Puedes repetirlo en Ajustes → Acerca de.');
  else if (m.state === 'error') toast('No se ha podido actualizar. Vuelve a probar en Ajustes → Acerca de.');
}
function shellAsk() {
  clearTimeout(shellWait); if (layers.length > 1 || document.hidden || document.querySelector('.native')) { shellWait = setTimeout(shellAsk, 5000); return; }
  save('updatelater', { name: shellNew, at: Date.now() });
  pane('Hay una versión nueva de Guimar', [{ label: 'Actualizar ahora', note: 'Versión ' + shellNew + '. Tus addons y Siguiendo se conservan. La primera vez Android pide permiso: activa Guimar en la lista y, si se cierra, vuelve a abrirlo.', run: function () { tellShell({ cmd: 'update' }); } }, { label: 'Más tarde', note: 'También puedes hacerlo en Ajustes → Acerca de.', run: function () {} }]);
}
// Real-Debrid no acepta llamadas desde páginas web: en Android las hace la propia app.
var asks = {}, askCount = 0;
function shellRequest(url, o, ms) {
  return new Promise(function (ok, no) {
    var n = ++askCount, timer = setTimeout(function () { delete asks[n]; no(new Error('tiempo')); }, ms);
    asks[n] = function (m) { clearTimeout(timer); delete asks[n]; if (!m.status) no(new TypeError('red')); else ok({ ok: m.status >= 200 && m.status < 300, status: m.status, text: m.text }); };
    tellShell({ cmd: 'rd', n: n, method: o.method || 'GET', url: url, auth: (o.headers || {}).Authorization || '', body: o.body || '' });
  });
}
function exitApp() {
  if (shell) tellShell({ cmd: 'exit' });
  else if (window.PalmSystem && window.PalmSystem.platformBack) window.PalmSystem.platformBack();
}
// Se comporta como un <video>, pero quien reproduce es la app de Android.
function nativeVideo() {
  var v = h('div'), id = ++nativeCount, me, url = '', s = { paused: true, ended: false, t: 0, d: NaN, b: 0, w: 0, h: 0, n: 0, error: null, ready: false, wait: false }, audio = [];
  function fire(name) { v.dispatchEvent(new Event(name)); }
  function send(cmd, more) { if (nativeLive === me) tellShell(Object.assign({ cmd: cmd, session: id }, more)); }
  function track(a, i) {
    var on = a.on, t = { language: a.language, label: a.label, mime: a.mime, ok: a.ok };
    Object.defineProperty(t, 'enabled', { get: function () { return on; }, set: function (x) { if (x && !on) send('audio', { i: i }); on = !!x; } });
    return t;
  }
  me = { session: id, heard: function (m) {
    if (m.type === 'meta') {
      s.d = m.d > 0 ? m.d : Infinity; if (m.w) { s.w = m.w; s.h = m.h; } audio = m.audio.map(track); v.inner = m.text; s.ready = true;
      fire('loadedmetadata'); fire('canplay');
    } else if (m.type === 'size') { if (m.w) { s.w = m.w; s.h = m.h; } }
    else if (m.type === 'time') { s.b = m.b; if (m.n === s.n && !s.ended) { s.t = m.t; fire('timeupdate'); } }
    else if (m.type === 'cue') { if (v.oncue) v.oncue(m.text); }
    else if (m.type === 'error') { s.error = { code: m.code }; fire('error'); }
    else if (m.type === 'state') {
      var was = s.paused; s.paused = m.paused; if (was !== m.paused) fire(m.paused ? 'pause' : 'play');
      if (m.s === 'wait') { if (!s.wait) { s.wait = true; fire('waiting'); } }
      else if (m.s === 'ready') { s.wait = s.ended = false; if (s.ready) fire(s.paused ? 'canplay' : 'playing'); }
      else if (m.s === 'end' && !s.ended) { s.ended = true; if (isFinite(s.d)) s.t = s.d; fire('ended'); }
    }
  } };
  function prop(name, get, set) { Object.defineProperty(v, name, { get: get, set: set }); }
  prop('src', function () { return url; }, function (x) { url = x; nativeLive = me; send('open', { url: x }); });
  prop('currentTime', function () { return s.t; }, function (x) { s.t = x; s.ended = false; send('seek', { t: x, n: ++s.n }); });
  prop('paused', function () { return s.paused; }); prop('ended', function () { return s.ended; }); prop('error', function () { return s.error; });
  prop('duration', function () { return s.d; }); prop('videoWidth', function () { return s.w; }); prop('videoHeight', function () { return s.h; });
  prop('audioTracks', function () { return audio; });
  prop('buffered', function () { return { length: s.ready ? 1 : 0, start: function () { return 0; }, end: function () { return s.b; } }; });
  v.play = function () { send('play'); }; v.pause = function () { send('pause'); };
  v.pickText = function (i) { send('text', { i: i }); };
  v.load = function () { send('close'); if (nativeLive === me) nativeLive = null; };
  v.native = true; v.className = 'native'; return v;
}

var mainLayer = document.getElementById('main'), content = document.getElementById('content');
var layers = [{ el: mainLayer }], onReturn = null, onPreview = null, onType = null;
// El menú se abre, por encima de la pantalla, mientras la selección está en él. «over»: hay una ficha delante.
var side = document.getElementById('side');
function menu() {
  var open = side.contains(document.activeElement);
  document.body.classList.toggle('menu', open); document.body.classList.toggle('over', open && layers.length > 1);
  document.body.classList.toggle('deep', layers.some(function (l) { return l.el.classList.contains('detail'); }));
}
document.addEventListener('focusin', menu);
function top_() { return layers[layers.length - 1]; }
function push(el, onClose) { top_().last = document.activeElement; var t = document.getElementById('toast'); t.parentNode.insertBefore(el, t); layers.push({ el: el, onClose: onClose }); menu(); }
// Una ficha abierta desde otra (saga, parecidos) no deja rastro: Atrás vuelve a la pantalla de la que se partió (o a la colección).
function leaveDetail() {
  function film(n) { return /\bdetail$/.test(layers[layers.length - n].el.className.replace(/ (wait|fresh)\b/g, '')); }
  while (layers.length > 2 && film(1) && film(2)) { var l = layers.splice(-2, 1)[0]; if (l.onClose) l.onClose(); l.el.parentNode.removeChild(l.el); }
  pop();
}
function pop() {
  if (layers.length < 2) return;
  var l = layers.pop(); if (l.onClose) l.onClose();
  l.el.parentNode.removeChild(l.el); menu();
  var last = top_().last;
  if (top_().refresh) top_().refresh();
  if (layers.length === 1 && onReturn) onReturn();
  if (syncTimer) syncSoon(true);
  ticks();
  if (last && !document.contains(last) && last.meta) last = [].filter.call(content.querySelectorAll('.card'), function (c) { return c.meta && c.meta.id === last.meta.id; })[0];
  focus(last && document.contains(last) ? last : content.contains(top_().el) || layers.length === 1 ? content.querySelector('.f') : top_().el.querySelector('.f'));
}
// webOS 4 no conoce preventScroll y desplaza la página al enfocar: se devuelve cada contenedor a su sitio.
var keepsScroll = false;
try { document.createElement('div').focus(Object.defineProperty({}, 'preventScroll', { get: function () { keepsScroll = true; return true; } })); } catch (e) {}
function quietFocus(e) {
  if (keepsScroll) return e.focus({ preventScroll: true });
  var was = [], p = e.parentElement; for (; p; p = p.parentElement) was.push([p, p.scrollTop, p.scrollLeft]);
  e.focus(); was.forEach(function (x) { if (x[0].scrollTop !== x[1]) x[0].scrollTop = x[1]; if (x[0].scrollLeft !== x[2]) x[0].scrollLeft = x[2]; });
}
if (!keepsScroll) document.documentElement.classList.add('slow'); // tele antigua: efectos más ligeros
function focus(e) { if (e) { quietFocus(e); reveal(e); } }
function reveal(e) {
  var row = e.closest('.hrow'), section = e.closest('.section');
  if (row) { // fila horizontal de Inicio
    var c = e.getBoundingClientRect(), w = row.getBoundingClientRect(), pad = c.width * 0.45;
    if (c.left < w.left + pad) row.scrollLeft -= w.left + pad - c.left;
    else if (c.right > w.right - pad) row.scrollLeft += c.right - w.right + pad;
    if (!section) { // filas de la ficha: se centra la fila entera con su título
      var pg = e.closest('.page'), box = e.closest('.related').getBoundingClientRect(), pr = pg.getBoundingClientRect();
      pg.scrollTop += box.top - pr.top - (pr.height - box.height) / 2; return;
    }
    var rows = section.parentNode; rows.scrollTop += section.getBoundingClientRect().top - rows.getBoundingClientRect().top;
    return;
  }
  var s = e.parentElement; while (s && !s.classList.contains('scroll') && !s.classList.contains('list') && !s.classList.contains('page')) s = s.parentElement;
  if (!s) return;
  if (e.closest('.hero')) { s.scrollTop = 0; return; }
  var r = e.getBoundingClientRect(), b = s.getBoundingClientRect(), m = r.height * 0.25;
  if (r.top < b.top + m) s.scrollTop -= b.top + m - r.top;
  else if (r.bottom > b.bottom - m) s.scrollTop += r.bottom - b.bottom + m;
}
// Atajo para filas y mosaicos, sin medir todo lo que hay en pantalla. undefined: que lo resuelva move().
function beside(cur, dir) {
  var p = cur.parentNode, side = dir === 'left' || dir === 'right', to;
  if (p.classList.contains('hrow') && side) {
    to = dir === 'right' ? cur.nextElementSibling : cur.previousElementSibling;
    return to && to.classList.contains('f') ? to : dir === 'right' && !to ? null : undefined;
  }
  if (!p.classList.contains('grid') && !p.classList.contains('sgrid')) return undefined;
  var all = p.children, i = [].indexOf.call(all, cur), cols = 1, n = all.length;
  while (cols < n && all[cols].offsetTop === all[0].offsetTop) cols++;
  if (dir === 'right') return i % cols < cols - 1 && all[i + 1] || null;
  if (dir === 'left') return i % cols ? all[i - 1] : undefined;
  if (dir === 'up') return i >= cols ? all[i - cols] : undefined;
  return all[i + cols] || (Math.floor(i / cols) < Math.floor((n - 1) / cols) ? all[n - 1] : p.nextElementSibling && p.nextElementSibling.classList.contains('moresagas') ? p.nextElementSibling : null);
}
function move(dir) {
  var l = top_(), cur = document.activeElement, next = l.el.contains(cur) ? beside(cur, dir) : undefined;
  if (next !== undefined) return focus(next);
  if (settingsMove(cur, dir)) return;
  var all = [].slice.call(l.el.querySelectorAll('.f'));
  if (dir === 'right' && side.contains(cur)) { // del menú se vuelve a donde se estaba
    var body = l.el === mainLayer ? content : l.el; return focus(body.contains(l.left) ? l.left : body.querySelector('.f'));
  }
  if (l.el.classList.contains('detail')) { // la ficha deja el menú a la vista: también se puede llegar a él
    all = [].slice.call(document.querySelectorAll('#side .f')).concat(all);
  }
  if (all.indexOf(cur) < 0) return focus(l.el.querySelector('.f'));
  if (dir === 'up' || dir === 'down') { // en vertical no se entra ni se sale del menú lateral
    var inSide = !!cur.closest('#side');
    all = all.filter(function (e) { return !!e.closest('#side') === inSide; });
    if (inSide) return focus(all[all.indexOf(cur) + (dir === 'up' ? -1 : 1)]);
  }
  var sec = cur.closest('.section');
  if (sec && (dir === 'up' || dir === 'down')) { // Inicio: siempre a la fila contigua que tenga títulos
    do { sec = dir === 'up' ? sec.previousElementSibling : sec.nextElementSibling; } while (sec && !sec.querySelector('.f'));
    if (!sec) return;
    var x = cur.getBoundingClientRect().left, near = null, far = Infinity;
    [].some.call(sec.querySelectorAll('.f'), function (e) { var d = Math.abs(e.getBoundingClientRect().left - x); if (d >= far) return true; far = d; near = e; });
    return focus(near);
  }
  var r = cur.getBoundingClientRect(), best = null, score = Infinity, horiz = dir === 'left' || dir === 'right';
  all.forEach(function (e) {
    if (e === cur) return;
    var q = e.getBoundingClientRect(); if (!q.width) return;
    var d = dir === 'left' ? r.left - q.right : dir === 'right' ? q.left - r.right : dir === 'up' ? r.top - q.bottom : q.top - r.bottom;
    if (d < -4) return;
    var gap = horiz ? Math.max(0, q.top - r.bottom, r.top - q.bottom) : Math.max(0, q.left - r.right, r.left - q.right);
    if (horiz && gap > 0 && !(cur.closest('#side') || e.closest('#side'))) return;
    var off = horiz ? Math.abs(q.top - r.top) : Math.abs(q.left - r.left);
    var v = Math.max(0, d) + gap * 4 + off * 0.3;
    if (v < score) { score = v; best = e; }
  });
  if (best && best.closest('#side') && !cur.closest('#side')) { l.left = cur; best = document.querySelector('.nav.on') || best; }
  var shelf = best && !horiz && best.closest('.related');
  if (shelf && !shelf.contains(cur)) best = shelf.querySelector('.f'); // al cambiar de fila en la ficha, siempre al primer título
  if (best) focus(best);
}
var ARROWS = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
/* Mantener pulsado OK (o el puntero): los elementos con «hold» hacen otra cosa que al pulsarlos sin más. */
var okAt = 0, held = null, homeAt = 0;
function press(e) { held = { e: e, done: false, timer: setTimeout(function () { held.done = true; e.classList.remove('holding'); e.hold(); }, 650) }; e.classList.add('holding'); }
function release() { if (!held) return null; var x = held; held = null; clearTimeout(x.timer); x.e.classList.remove('holding'); return x; }
document.addEventListener('keyup', function (ev) {
  if (ev.keyCode !== 13) return; okAt = 0;
  var x = release(); if (x && !x.done && document.activeElement === x.e) x.e.click();
});
var swallow = false;
document.addEventListener('mousedown', function (ev) { swallow = false; var e = ev.button === 0 && ev.target.closest && ev.target.closest('.f'); if (e && e.hold) press(e); });
document.addEventListener('mouseup', function () { var x = release(); swallow = !!(x && x.done); });
document.addEventListener('click', function (ev) { if (swallow) { swallow = false; ev.stopPropagation(); ev.preventDefault(); } }, true);
document.addEventListener('keydown', function (ev) {
  var k = ev.keyCode, l = top_(), a = document.activeElement;
  if (k === 13) { // mientras se mantiene, el mando repite la tecla: solo cuenta la primera
    var again = Date.now() - okAt < 1500; okAt = Date.now(); if (again) return ev.preventDefault();
  } else release();
  if (a && a.tagName === 'INPUT') {
    if (k === 13) { ev.preventDefault(); a.submit(); }
    else if (k === 27 || k === 461) { ev.preventDefault(); focus(a.parentNode); }
    else if (k === 38 || k === 40) { ev.preventDefault(); focus(a.parentNode); move(ARROWS[k]); }
    return;
  }
  if (onType && layers.length === 1 && onType(ev)) return ev.preventDefault();
  if (l.onKey && l.onKey(k)) return ev.preventDefault();
  if (ARROWS[k]) { ev.preventDefault(); move(ARROWS[k]); }
  else if (k === 13) { ev.preventDefault(); if (a && a.hold) press(a); else if (a && a.click && a.classList.contains('f')) a.click(); }
  else if (k === 27 || k === 8 || k === 461) {
    ev.preventDefault();
    if (top_().el.classList.contains('detail')) leaveDetail(); else if (layers.length > 1) pop();
    else if (a && a.closest('.setbody')) focus(content.querySelector('.sec.on')); // en Ajustes, primero vuelve a las secciones
    else if (!document.querySelector('.nav.on[data-view=home]')) { homeAt = Date.now(); if (a) a.blur(); show('home', true); } // de cualquier apartado, a Inicio
    else if (Date.now() - homeAt > 800) exitApp(); // desde Inicio se sale, pero no con la misma pulsación que ha llevado hasta él
  }
});
// El puntero del Magic Remote también mueve la selección.
// Solo si se mueve de verdad: un puntero quieto no debe robar la selección.
var mx, my_;
document.addEventListener('mousemove', function (ev) {
  var still = mx === undefined || (mx === ev.screenX && my_ === ev.screenY); mx = ev.screenX; my_ = ev.screenY;
  if (still) return;
  var e = ev.target.closest && ev.target.closest('.f');
  if (e && top_().el.contains(e) && document.activeElement.tagName !== 'INPUT') quietFocus(e);
});
document.addEventListener('focusin', function (ev) { if (onPreview && ev.target.meta) onPreview(ev.target.meta); });
// Lista desplegable debajo de un botón, con un punto rojo en lo elegido.
function dropdown(button, options) {
  var r = button.getBoundingClientRect(), over = h('div', 'over'), list = h('div', 'drop list');
  list.style.left = r.left + 'px'; list.style.top = r.bottom + 6 + 'px'; list.style.minWidth = r.width + 'px';
  over.onclick = function (e) { if (e.target === over) pop(); };
  button.classList.add('open');
  push(add(over, list), function () { button.classList.remove('open'); });
  fill(list, options);
}
function field(placeholder, submit) {
  var box = focusable('div', 'field', null, function () { input.focus(); }), input = h('input');
  input.placeholder = placeholder; input.autocomplete = 'off'; input.spellcheck = false; input.tabIndex = -1;
  input.onfocus = function () { box.classList.add('edit'); }; input.onblur = function () { box.classList.remove('edit'); };
  input.onclick = function (e) { e.stopPropagation(); };
  input.submit = function () { focus(box); submit(input.value.trim(), input); };
  return add(box, input);
}
function pane(title, options, onClose) {
  var el = h('div', 'pane'), list = h('div', 'list');
  add(el, h('h2', '', title), list);
  push(el, onClose);
  if (options) fill(list, options);
  return list;
}
function fill(list, options) {
  clear(list); var sel;
  options.forEach(function (o) {
    if (o.head) return add(list, h('h3', '', o.head), o.text && h('p', 'dim', o.text));
    var r = focusable('div', 'row' + (o.sel ? ' sel' : ''), o.label, function () { if (!o.keep) pop(); o.run(); });
    if (o.flag) r.insertBefore(h('em', 'flag in fl-' + o.flag), r.firstChild);
    else if (o.code) r.insertBefore(h('em', 'flag in code', o.code.toUpperCase()), r.firstChild);
    if (o.note) add(r, h('small', '', o.note));
    if (o.sel) sel = r; add(list, r);
  });
  focus(sel || list.querySelector('.f'));
}

/* ---------- Mosaico ---------- */
var request = 0;
// Al quitar un título de una lista, la selección pasa al de al lado.
function around(e) {
  var all = [].filter.call(e.parentNode.children, function (c) { return c.meta; }), n = all.indexOf(e);
  return all.slice(n + 1).concat(all.slice(0, n).reverse()).map(function (c) { return c.meta.id; });
}
function settle(e, near) {
  if (layers.length === 1 && onReturn) onReturn(); ticks();
  if (document.contains(e)) return;
  setTimeout(function () { // Siguiendo vuelve a dibujar sus pósters un instante después
    if (layers.length > 1) return;
    var cards = [].filter.call(content.querySelectorAll('.card'), function (c) { return c.meta; });
    for (var i = 0; i < near.length; i++) { var c = cards.filter(function (x) { return x.meta.id === near[i]; })[0]; if (c) return focus(c); }
    focus(cards[0] || content.querySelector('.f'));
  }, 30);
}
// later: el póster no se pide hasta que haga falta (wakeCard).
function wakeCard(c) { var i = c.querySelector && c.querySelector('img'); if (i && i.later) { i.src = i.later; i.later = null; } }
function card(m, later) {
  var e = focusable('div', 'card', null, function () { detail(m); }), p = h('div', 'poster');
  e.meta = m;
  function mark() {
    var on = !load('watched', {})[m.id], near = around(e); setWatched(m, on); toast(on ? 'Marcada como vista' : 'Ya no está marcada como vista', true); settle(e, near);
  }
  // Mantener pulsado: si se está siguiendo, pregunta qué hacer; si no, marca la película como vista.
  if (m.type === 'movie' || glance('library').ids[m.id]) e.hold = function () {
    if (!followed(m.id)) { if (m.type === 'movie') mark(); return; }
    var near = around(e);
    pane(m.name, [{ label: 'Quitar de ' + (m.type === 'movie' ? 'Películas siguiendo' : 'Series siguiendo'), run: function () { forget(m.id); toast('Quitado de Siguiendo', true); settle(e, near); } }]
      .concat(m.type === 'movie' ? [{ label: load('watched', {})[m.id] ? 'Quitar la marca de vista' : 'Marcar como vista', run: mark }] : [], [{ label: 'Cancelar', run: function () {} }]));
  };
  add(p, h('div', 'noimg', m.name));
  if (m.poster) { var i = h('img'); i.alt = ''; i.onerror = function () { i.style.display = 'none'; }; if (later) i.later = m.poster; else i.src = m.poster; add(p, i); }
  if (glance('watched').v[m.id]) { add(p, h('div', 'tick', '✓ Vista')); e.classList.add('watched'); }
  if (m.imdbRating) add(p, h('div', 'rate', '★ ' + m.imdbRating));
  if (m.t && m.d) { var b = h('div'); b.style.width = Math.min(100, m.t / m.d * 100) + '%'; add(p, add(h('div', 'prog'), b)); }
  add(e, p, h('div', 'name', m.name), m.ep && h('div', 'sub', m.ep));
  if (m.news) announce(e, m.news);
  return e;
}
// Pone o quita la marca en los pósters que ya están en pantalla.
function ticks() {
  var w = load('watched', {});
  [].forEach.call(document.querySelectorAll('.card'), function (c) {
    if (!c.meta || c.meta.type !== 'movie') return;
    var p = c.querySelector('.poster'), t = p && p.querySelector('.tick'), on = !!w[c.meta.id];
    if (!p) return; c.classList.toggle('watched', on);
    if (on && !t) add(p, h('div', 'tick', '✓ Vista')); else if (!on && t) p.removeChild(t);
  });
  if (top_().marked) top_().marked();
}
function setWatched(m, on) {
  var w = load('watched', {}); if (on) w[m.id] = 1; else delete w[m.id]; save('watched', w);
  if (on) { var p = load('progress', {}); delete p[m.id]; save('progress', p); unfollow(m.id); }
}
function grid(scroll, fetchPage, paged, empty) {
  var my = ++request, g = h('div', 'grid'), msg = h('div', 'msg', 'Cargando…'), seen = {}, count = 0, busy = false, done = false, round = false, tries = 0;
  clear(scroll); scroll.scrollTop = 0; add(scroll, g, msg);
  function more() {
    if (busy || done) return; busy = true;
    fetchPage(count).then(function (metas) {
      if (my !== request) return;
      var fresh = 0, built = [];
      metas.forEach(function (m) { if (m && m.id && !seen[m.type + m.id]) { seen[m.type + m.id] = 1; fresh++; var c = m.build ? m.build() : card(m); if (c.real) built.push(c); add(g, c); } });
      if (built.length) findWatched(built);
      busy = false;
      if (paged && metas.length && !fresh && tries < 5) {
        // Página repetida: el addon pagina de 20 en 20 pero quita algún título. Se salta a la decena siguiente.
        tries++; round = true; count = (Math.floor(count / 10) + 1) * 10; return more();
      }
      tries = 0; count += metas.length; if (round) count = Math.ceil(count / 10) * 10;
      done = !paged || !fresh;
      msg.textContent = g.children.length ? '' : empty;
      near(); // si la ventana es alta y aún queda hueco, pide más sin esperar a que se baje
    }).catch(function () {
      if (my !== request) return;
      busy = false; done = !count; msg.textContent = count ? '' : 'No se ha podido cargar. Comprueba la conexión.';
      if (count) setTimeout(near, 4000); // a mitad de lista: se reintenta solo
      else add(scroll, focusable('div', 'btn retry', 'Reintentar', function () { var b = document.activeElement; grid(scroll, fetchPage, paged, empty); if (!document.contains(b)) focus(content.querySelector('.f')); }));
    });
  }
  // Los pósters pueden tardar más de un segundo: se piden varias pantallas antes, y más en cuanto se empieza a bajar.
  function near() { if (my === request && scroll.scrollTop + scroll.clientHeight * (scroll.scrollTop ? 6 : 3) > scroll.scrollHeight) more(); }
  scroll.onscroll = near;
  more();
}

/* ---------- Añadir addons ---------- */
function addonField(done) {
  return field('https://…/manifest.json', function (v, input) {
    installAddons([v]).then(function (r) {
      if (r.had) return toast('Ese addon ya está añadido');
      if (!r.added.length) return toast('No se ha podido leer ese addon. El enlace debe terminar en /manifest.json');
      input.value = ''; done(); toast('Añadido: ' + r.added[0], true);
    });
  });
}
// Importa los addons de la cuenta de Stremio: el permiso se da en el móvil escaneando un QR.
// La clave de sesión que devuelve Stremio se usa una vez y no se guarda.
// ---- Enlaces desde el móvil: el QR abre enlace.html y los dos dispositivos se conectan entre sí (WebRTC).
// PeerJS solo los presenta; todo va cifrado con una clave que viaja únicamente en el QR.
function b64(bytes) { var s = ''; [].forEach.call(new Uint8Array(bytes), function (x) { s += String.fromCharCode(x); }); return btoa(s); }
function unb64(s) { var t = atob(s), u = new Uint8Array(t.length); for (var i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u; }
function locker(raw) { // cifra y descifra objetos con AES-GCM
  var key = crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  return {
    seal: function (o) { var iv = crypto.getRandomValues(new Uint8Array(12)); return key.then(function (k) { return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, new TextEncoder().encode(JSON.stringify(o))); }).then(function (d) { return b64(iv) + '.' + b64(d); }); },
    open: function (t) { var p = String(t).split('.'); return key.then(function (k) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(p[0]) }, k, unb64(p[1])); }).then(function (d) { return JSON.parse(new TextDecoder().decode(d)); }); }
  };
}
// Código QR de tamaño fijo (versión 5, nivel L: hasta 106 letras). Se dibuja aquí para que la clave no pase por ningún servicio.
function qrMatrix(text, onlyMask) {
  var N = 37, bits = [], exp = [], log = [], i, j, x = 1;
  function put(v, n) { while (n--) bits.push(v >> n & 1); }
  var raw = unescape(encodeURIComponent(text)); if (raw.length > 106) throw new Error('QR');
  put(4, 4); put(raw.length, 8); for (i = 0; i < raw.length; i++) put(raw.charCodeAt(i), 8);
  put(0, Math.min(4, 864 - bits.length)); while (bits.length % 8) bits.push(0);
  for (i = 0; bits.length < 864; i++) put(i % 2 ? 0x11 : 0xec, 8);
  for (i = 0; i < 255; i++) { exp[i] = exp[i + 255] = x; log[x] = i; x <<= 1; if (x > 255) x ^= 0x11d; }
  var gen = [1]; for (i = 0; i < 26; i++) { var g = gen.concat(0); gen.forEach(function (c, k) { if (c) g[k + 1] ^= exp[log[c] + i]; }); gen = g; }
  var data = []; for (i = 0; i < 864; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  var rest = data.concat(gen.slice(1).map(function () { return 0; }));
  for (i = 0; i < 108; i++) { var f = rest[i]; if (f) for (j = 0; j < 27; j++) if (gen[j]) rest[i + j] ^= exp[log[gen[j]] + log[f]]; }
  bits = []; data.concat(rest.slice(108)).forEach(function (b) { put(b, 8); });
  var base = [], fixed = []; for (i = 0; i < N; i++) { base.push([]); fixed.push([]); for (j = 0; j < N; j++) { base[i].push(0); fixed[i].push(false); } }
  function set(r, c, v) { if (r >= 0 && c >= 0 && r < N && c < N) { base[r][c] = v ? 1 : 0; fixed[r][c] = true; } }
  [[3, 3], [3, N - 4], [N - 4, 3]].forEach(function (o) { for (var a = -4; a <= 4; a++) for (var b = -4; b <= 4; b++) { var m = Math.max(Math.abs(a), Math.abs(b)); set(o[0] + a, o[1] + b, m !== 2 && m !== 4); } });
  for (i = 8; i < N - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (i = -2; i <= 2; i++) for (j = -2; j <= 2; j++) set(30 + i, 30 + j, Math.max(Math.abs(i), Math.abs(j)) !== 1);
  function format(m, mask) {
    var d = 8 | mask, e = d, k; for (k = 0; k < 10; k++) e = (e << 1) ^ ((e >> 9) * 0x537); var w = ((d << 10) | e) ^ 0x5412;
    function bit(n) { return w >> n & 1; }
    for (k = 0; k <= 5; k++) m[k][8] = bit(k); m[7][8] = bit(6); m[8][8] = bit(7); m[8][7] = bit(8); for (k = 9; k < 15; k++) m[8][14 - k] = bit(k);
    for (k = 0; k < 8; k++) m[8][N - 1 - k] = bit(k); for (k = 8; k < 15; k++) m[N - 15 + k][8] = bit(k); m[N - 8][8] = 1;
  }
  for (i = 0; i < 9; i++) { fixed[8][i] = fixed[i][8] = true; if (i < 8) fixed[8][N - 1 - i] = fixed[N - 1 - i][8] = true; }
  var path = []; for (var right = N - 1, up = true; right > 0; right -= 2, up = !up) { if (right === 6) right = 5; for (i = 0; i < N; i++) for (j = 0; j < 2; j++) { var r = up ? N - 1 - i : i, c = right - j; if (!fixed[r][c]) path.push([r, c]); } }
  var masks = [function (r, c) { return (r + c) % 2; }, function (r) { return r % 2; }, function (r, c) { return c % 3; }, function (r, c) { return (r + c) % 3; }, function (r, c) { return ((r >> 1) + Math.floor(c / 3)) % 2; },
    function (r, c) { return r * c % 2 + r * c % 3; }, function (r, c) { return (r * c % 2 + r * c % 3) % 2; }, function (r, c) { return ((r + c) % 2 + r * c % 3) % 2; }];
  function ugly(m) { // penaliza rachas y bloques lisos, que cuestan más de leer
    var p = 0, a, b, h1, v1; for (a = 0; a < N; a++) { h1 = v1 = 1; for (b = 1; b < N; b++) { h1 = m[a][b] === m[a][b - 1] ? h1 + 1 : 1; v1 = m[b][a] === m[b - 1][a] ? v1 + 1 : 1; p += (h1 === 5 ? 3 : h1 > 5 ? 1 : 0) + (v1 === 5 ? 3 : v1 > 5 ? 1 : 0); if (a && m[a][b] === m[a][b - 1] && m[a][b] === m[a - 1][b] && m[a][b] === m[a - 1][b - 1]) p += 3; } } return p;
  }
  var best = null, low = Infinity;
  masks.forEach(function (fn, n) {
    if (onlyMask != null && n !== onlyMask) return;
    var m = base.map(function (row) { return row.slice(); }); path.forEach(function (p, k) { m[p[0]][p[1]] = (bits[k] || 0) ^ (fn(p[0], p[1]) === 0 ? 1 : 0); }); format(m, n);
    var s = ugly(m); if (s < low) { low = s; best = m; }
  });
  return best;
}
function qrCanvas(text) {
  var m = qrMatrix(text), c = h('canvas'), z = 8, x; c.width = c.height = (37 + 8) * z; x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000';
  m.forEach(function (row, r) { row.forEach(function (on, k) { if (on) x.fillRect((k + 4) * z, (r + 4) * z, z, z); }); });
  return c;
}
// Añade addons por su enlace. Devuelve { added, had, bad }: nombres de los nuevos, cuántos ya estaban y cuántos no valen.
function installAddons(urls) {
  var out = { added: [], had: 0, bad: 0 }, list = load('addons', DEFAULT_ADDONS), fresh = [];
  return Promise.all(urls.slice(0, 10).map(function (u) {
    u = String(u).trim().replace(/^stremio:\/\//, 'https://');
    if (!/^https?:\/\/[^\s]+\/manifest\.json(\?\S*)?$/.test(u)) { out.bad++; return; }
    if (list.indexOf(u) >= 0 || fresh.indexOf(u) >= 0) { out.had++; return; }
    fresh.push(u);
    return getJSON(u).then(function (m) { if (!m.id || !m.resources) throw new Error('manifest'); out.added.push(m.name); return u; }).catch(function () { out.bad++; });
  })).then(function (good) {
    good = good.filter(Boolean); if (!good.length) return out;
    save('addons', load('addons', DEFAULT_ADDONS).concat(good)); return loadAddons().then(function () { return out; });
  });
}
function phoneAdd(done) {
  var el = h('div', 'pane wide need'), box = h('div', 'qr'), state = h('p', 'qrstate', 'Preparando el código…'), again = focusable('div', 'btn', 'Generar otro código', start);
  var closed = false, round = 0, ws = null, pc = null, timers = [];
  add(el, h('h2', '', 'Añadir con el móvil'), box, h('p', '', '1. Escanea el código con la cámara del móvil, conectado a la misma wifi.'), h('p', '', '2. Pega el enlace del addon y pulsa Enviar.'),
    h('p', 'small', 'El enlace va cifrado directamente a este dispositivo. El código sirve para un solo envío.'), state, again, focusable('div', 'btn', 'Cancelar', pop));
  function stop() { round++; timers.forEach(clearTimeout); timers = []; if (ws) { ws.onclose = ws.onmessage = ws.onerror = null; ws.close(); ws = null; } if (pc) { pc.close(); pc = null; } }
  push(el, function () { closed = true; stop(); }); focus(again); start();
  function start() {
    stop(); clear(box); var my = round, RTC = window.RTCPeerConnection || window.webkitRTCPeerConnection;
    function live() { return !closed && my === round; }
    function fail(t) { if (!live()) return; stop(); clear(box); state.textContent = t; }
    if (!RTC || !window.WebSocket || !window.crypto || !crypto.subtle) return fail('Este dispositivo no admite el envío desde el móvil. Usa «Traer de Stremio» o escribe el enlace.');
    state.textContent = 'Preparando el código…';
    var raw = crypto.getRandomValues(new Uint8Array(16)), lock = locker(raw), id = [].map.call(crypto.getRandomValues(new Uint8Array(12)), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    var page = (window.GUIMAR_URL || (/^http/.test(location.protocol) ? location.origin + '/' : 'https://joseptame.github.io/guimar-tv/')) + 'enlace.html#' + id + '.' + b64(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    ws = new WebSocket('wss://0.peerjs.com/peerjs?key=peerjs&id=' + id + '&token=' + id.slice(0, 10));
    ws.onerror = ws.onclose = function () { if (pc && pc.ok) return; fail('No se ha podido conectar con el servicio que enlaza el móvil. Prueba con otro código o usa «Traer de Stremio».'); };
    ws.onmessage = function (e) {
      var m; try { m = JSON.parse(e.data); } catch (x) { return; } if (!live()) return;
      if (m.type === 'OPEN') {
        add(clear(box), qrCanvas(page)); el.link = page; state.textContent = 'Esperando al móvil…';
        timers.push(setTimeout(function () { fail('El código ha caducado. Genera otro.'); }, 10 * 60000));
        (function beat() { timers.push(setTimeout(function () { if (live() && ws) { ws.send('{"type":"HEARTBEAT"}'); beat(); } }, 5000)); })();
      } else if (m.type === 'OFFER' && m.payload && m.payload.sdp) answer(m.src, m.payload);
    };
    function answer(to, offer) {
      if (pc) pc.close(); var old = !window.RTCPeerConnection, p = pc = new RTC({ iceServers: [] }), sent = false, sdp = String(offer.sdp.sdp);
      // El navegador de la tele es de 2016: no entiende los nombres .local y prefiere el formato antiguo.
      if (old) sdp = sdp.replace(/a=candidate:.*\.local .*\r\n/g, '').replace(/^(m=application \d+) UDP\/DTLS\/SCTP webrtc-datachannel/m, '$1 DTLS/SCTP 5000').replace(/a=sctp-port:5000/, 'a=sctpmap:5000 webrtc-datachannel 1024').replace(/a=(max-message-size|extmap-allow-mixed|ice-options).*\r\n/g, '');
      state.textContent = 'Móvil encontrado. Conectando…';
      function reply() { if (sent || !live() || p !== pc || !ws) return; sent = true; ws.send(JSON.stringify({ type: 'ANSWER', dst: to, payload: { sdp: { type: 'answer', sdp: shellIp ? p.localDescription.sdp.replace(/[\w-]+\.local/g, shellIp) : p.localDescription.sdp }, type: 'data', connectionId: offer.connectionId, browser: 'chrome' } })); }
      p.onicecandidate = function (e) { if (!e.candidate) reply(); };
      p.ondatachannel = function (e) { if (live() && p === pc) talk(p, e.channel); };
      p.setRemoteDescription(new (window.RTCSessionDescription || window.webkitRTCSessionDescription)({ type: 'offer', sdp: sdp })).then(function () { return p.createAnswer(); }).then(function (d) { return p.setLocalDescription(d); })
        .then(function () { timers.push(setTimeout(reply, 1500)); }).catch(function () { fail('Este dispositivo no admite el envío desde el móvil. Usa «Traer de Stremio» o escribe el enlace.'); });
    }
    function talk(p, ch) {
      var busy = false;
      function opened() { if (!live() || p !== pc) return; p.ok = true; state.textContent = 'Móvil conectado. Pega allí el enlace y pulsa Enviar.'; }
      ch.onopen = opened; if (ch.readyState === 'open') opened();
      ch.onclose = function () { if (live() && p === pc && !busy) { p.ok = false; state.textContent = 'El móvil se ha desconectado. Vuelve a abrir la página o genera otro código.'; } };
      ch.onmessage = function (e) {
        if (!live() || busy) return; busy = true;
        lock.open(e.data).then(function (o) { if (!Array.isArray(o.links)) throw new Error('datos'); state.textContent = 'Comprobando el enlace…'; return installAddons(o.links); }).then(function (r) {
          return lock.seal({ result: r }).then(function (t) {
            if (ch.readyState === 'open') ch.send(t); busy = false; if (!live()) return;
            if (!r.added.length) { state.textContent = r.had ? 'Ese addon ya estaba añadido. Puedes enviar otro.' : 'No se ha podido leer ese addon. Revisa el enlace en el móvil.'; return; }
            busy = true; state.textContent = 'Añadido: ' + r.added.join(', ');
            timers.push(setTimeout(function () { if (!live()) return; pop(); toast('Añadido: ' + r.added.join(', '), true); done(); }, 900)); // da tiempo a que el móvil reciba la respuesta
          });
        }).catch(function () { busy = false; });
      };
    }
  }
}
// ---- Cuentas de Real-Debrid enlazadas: [{ key, from: [addons] }]
function rdLinked() {
  var out = []; addons.forEach(function (a) {
    var u = a.url; try { u = decodeURIComponent(u); } catch (e) {} var m = /realdebrid=([A-Za-z0-9]+)/i.exec(u); if (!m) return;
    var one = out.filter(function (x) { return x.key === m[1]; })[0]; if (!one) out.push(one = { key: m[1], from: [] }); one.from.push(a.error ? 'un addon sin conexión' : a.m.name);
  }); return out;
}
function rdState(one) { // { level: good | warn | bad | '', text, user, until }
  return request_('https://api.real-debrid.com/rest/1.0/user', { headers: { Authorization: 'Bearer ' + one.key } }, 15000).then(function (r) {
    if (r.status === 401 || r.status === 403) return { level: 'bad', text: 'Clave no válida', help: 'Real-Debrid no acepta la clave. Crea de nuevo el enlace del addon con la clave actual y envíalo desde Addons.' };
    if (!r.ok) throw new Error('HTTP ' + r.status);
    var u = JSON.parse(r.text), end = new Date(u.expiration), days = Math.ceil((end - Date.now()) / 864e5), on = (u.type === 'premium' || u.premium > 0) && !(days <= 0);
    if (!on) return { level: 'bad', text: 'Caducada', user: u.username, help: 'Renueva la cuenta en la web de Real-Debrid para volver a ver los enlaces.' };
    var left = days === 1 ? 'queda 1 día' : 'quedan ' + days + ' días';
    return { level: days < 7 ? 'warn' : 'good', text: 'Activa', user: u.username, until: isNaN(days) ? '' : end.getDate() + ' de ' + MONTHS_ES[end.getMonth()] + ' de ' + end.getFullYear() + ' · ' + left, left: isNaN(days) ? 'Activa' : 'Activa · ' + left, help: days < 7 ? 'Está a punto de caducar. Renuévala en la web de Real-Debrid.' : '' };
  }).catch(function () { return { level: '', text: 'No se ha podido consultar', help: 'Comprueba la conexión y vuelve a entrar en esta sección.' }; });
}
var MONTHS_ES = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ');
/* ---------- Mis dispositivos: Siguiendo, lo visto y el minuto, compartidos con un código ---------- */
// Cada dato va suelto y con su hora: solo viajan los que cambian. El código es la única llave de la lista.
var SYNC_DB = 'https://login-app-272ca-default-rtdb.europe-west1.firebasedatabase.app/listas/', SYNC_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
var SYNC_FIELDS = ['id', 'type', 'name', 'poster', 'background', 'description', 'imdbRating', 'releaseInfo', 'video', 'ep', 't', 'd'];
var syncTimer = null, syncBusy = null, syncApplying = false;
function syncKey(kind, id) { return kind + '~' + encodeURIComponent(id).replace(/\./g, '%2E'); }
function syncId(key) { return decodeURIComponent(key.slice(2)); }
function syncHash(s) { if (!s) return undefined; var a = 5381; for (var i = 0; i < s.length; i++) a = (a * 33 ^ s.charCodeAt(i)) | 0; return (a >>> 0).toString(36) + s.length.toString(36); }
function syncLocal() {
  var out = {}, w = load('watched', {}), p = load('progress', {});
  load('library', []).forEach(function (m, n) { // sin el enlace usado: puede llevar la clave de Real-Debrid
    var r = {}; SYNC_FIELDS.forEach(function (k) { if (m[k] != null) r[k] = m[k]; }); if (r.description) r.description = String(r.description).slice(0, 600);
    var v = JSON.stringify(r); if (v.length <= 4000) out[syncKey('l', m.id)] = { v: v, n: n };
  });
  Object.keys(w).forEach(function (k) { out[syncKey('w', k)] = { v: '1' }; });
  Object.keys(p).forEach(function (k) { if (p[k]) out[syncKey('p', k)] = { v: String(p[k]) }; });
  return out;
}
function syncCall(path, method, body) {
  return request_(SYNC_DB + path, { method: method || 'GET', body: body && JSON.stringify(body) }, 20000).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text ? JSON.parse(r.text) : null; });
}
// Al unirse, lo que está en los dos sitios se queda con el capítulo y el minuto más avanzados; lo demás se suma.
function syncMineFirst(key, mine, theirs) {
  if (!theirs) return true; if (key[0] === 'p') return +mine > +theirs; if (key[0] !== 'l') return false;
  var a = JSON.parse(mine), b = JSON.parse(theirs); if (!a.video || !b.video) return !!a.video;
  function place(r) { var e = /^T(\d+) E(\d+)$/.exec(r.ep || ''); return e ? e[1] * 1e5 + +e[2] : -1; }
  return a.video === b.video || place(a) === place(b) ? (a.t || 0) > (b.t || 0) : place(a) > place(b);
}
function syncApply(list, first) {
  var lib = load('library', []), w = load('watched', {}), p = load('progress', {});
  list.sort(function (a, b) { return a.at - b.at || (b.n || 0) - (a.n || 0); }).forEach(function (e) {
    var id = syncId(e.key), kind = e.key[0];
    if (kind === 'w') { if (e.v) w[id] = 1; else delete w[id]; }
    else if (kind === 'p') { delete p[id]; if (e.v) p[id] = +e.v; }
    else {
      var old = lib.filter(function (m) { return m.id === id; })[0]; lib = lib.filter(function (m) { return m.id !== id; });
      if (e.v) { var rec = JSON.parse(e.v); if (old && old.src && old.video === rec.video) rec.src = old.src; lib.unshift(rec); }
    }
  });
  if (first) lib = lib.filter(function (m) { return m.type !== 'movie' || !w[m.id]; });
  syncApplying = true; save('library', lib.slice(0, 300)); save('watched', w); save('progress', p); syncApplying = false;
}
function syncRedraw() {
  if (layers.length > 1 || !onReturn) return; var cur = document.activeElement, id = content.contains(cur) && cur.meta && cur.meta.id; onReturn();
  if (id) setTimeout(function () { if (layers.length > 1 || document.activeElement !== document.body) return; focus([].filter.call(content.querySelectorAll('.card'), function (c) { return c.meta && c.meta.id === id; })[0] || content.querySelector('.f')); }, 60);
}
// ---- Dispositivos de la lista. Cada uno tiene su llave: así el código nuevo solo lo pueden leer los que siguen dentro.
var EC = { name: 'ECDH', namedCurve: 'P-256' }, syncMe = null, syncRecent = null;
function syncNewCode(n) { var bytes = crypto.getRandomValues(new Uint8Array(n)), s = ''; [].forEach.call(bytes, function (b) { s += SYNC_ABC[b & 31]; }); return s; }
function syncDevice() {
  var d = load('device', null); if (d) return Promise.resolve(d); if (syncMe) return syncMe;
  var kind = shell ? 'Android TV' : /web0s|webos/i.test(navigator.userAgent) ? 'LG' : 'Ordenador'; d = { id: syncNewCode(10), kind: kind, name: kind };
  return syncMe = Promise.resolve().then(function () { return crypto.subtle.generateKey(EC, true, ['deriveKey']); }).then(function (k) {
    return Promise.all([crypto.subtle.exportKey('jwk', k.publicKey), crypto.subtle.exportKey('jwk', k.privateKey)]);
  }).then(function (j) { d.pub = { x: j[0].x, y: j[0].y }; d.key = j[1].d; }, function () {}).then(function () { save('device', d); syncMe = null; return d; }); // sin cifrado no se le puede mandar el código nuevo
}
function syncShared(priv, pub, use) {
  return crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y, ext: true }, EC, true, []).then(function (p) { return crypto.subtle.deriveKey({ name: 'ECDH', public: p }, priv, { name: 'AES-GCM', length: 256 }, false, [use]); });
}
function syncSeal(pub, text) {
  var iv = crypto.getRandomValues(new Uint8Array(12)), eph, out = { i: b64(iv) };
  return crypto.subtle.generateKey(EC, true, ['deriveKey']).then(function (k) { eph = k; return crypto.subtle.exportKey('jwk', k.publicKey); }).then(function (j) { out.x = j.x; out.y = j.y; return syncShared(eph.privateKey, pub, 'encrypt'); })
    .then(function (k) { return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, new TextEncoder().encode(text)); }).then(function (c) { out.c = b64(c); return JSON.stringify(out); });
}
function syncOpen(d, text) {
  return Promise.resolve().then(function () {
    var o = JSON.parse(text); return crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: d.pub.x, y: d.pub.y, d: d.key, ext: true }, EC, false, ['deriveKey']).then(function (k) { return syncShared(k, o, 'decrypt'); })
      .then(function (k) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.i) }, k, unb64(o.c)); });
  }).then(function (b) { var c = new TextDecoder().decode(b); if (!/^[A-HJ-NP-Z2-9]{12}$/.test(c)) throw new Error('código'); return c; });
}
function syncNow(v) { return { v: v, at: { '.sv': 'timestamp' } }; }
function syncDevs() { var c = load('syncdevs', null) || {}; return { list: c.list || {}, owner: c.owner || '' }; }
function syncForget() { ['sync', 'syncbase', 'syncdevs'].forEach(function (k) { localStorage.removeItem('guimar.' + k); }); }
function syncOut(why) { // la lista ha cambiado de código y este dispositivo no lo ha recibido
  syncForget(); save('syncout', why);
  notice('Mis dispositivos', why === 'code' ? 'El código ha cambiado. Escribe el nuevo en Ajustes.' : 'Este dispositivo ya no comparte la lista.');
  if (layers.length === 1 && setAt === 'sync' && content.querySelector('.setbody')) show('settings', true);
}
// Código nuevo: se copia la lista a otro sitio y en el viejo solo queda un aviso cifrado para cada dispositivo que sigue.
function syncRotate(without) {
  var old, fresh = syncNewCode(12);
  return sync().then(function () {
    var st = load('sync', null); if (!st || st.bad) throw new Error('red'); old = st.code; return Promise.all([syncCall(old + '.json'), syncDevice()]);
  }).then(function (r) {
    var all = r[0] || {}, me = r[1], copy = {}, notes = { 'f~': syncNow('1') }, jobs = [];
    if (!me.pub || all['f~'] || (all['o~'] || {}).v !== me.id) throw new Error('principal');
    Object.keys(all).forEach(function (k) {
      if (k === 'd~' + without) return; var e = copy[k] = syncNow(all[k].v); if (all[k].n != null) e.n = all[k].n;
      if (!/^d~/.test(k) || !all[k].v) return; var pub = null; try { pub = JSON.parse(all[k].v).pub; } catch (x) {}
      jobs.push((pub ? syncSeal(pub, fresh).catch(function () { return '!'; }) : Promise.resolve('!')).then(function (v) { notes['k~' + k.slice(2)] = syncNow(v); }));
    });
    return Promise.all(jobs).then(function () { return syncCall(fresh + '.json?print=silent', 'PATCH', copy); }).then(function () { return syncCall(old + '.json?print=silent', 'PUT', notes); });
  }).then(sync).then(function () { if ((load('sync', null) || {}).code !== fresh) throw new Error('cambio'); });
}
function sync() { // primero recoge lo de los demás dispositivos y después manda lo de este
  var st = load('sync', null); if (!st) return Promise.resolve(); if (syncBusy) return syncBusy;
  clearTimeout(syncTimer); syncTimer = null; var code = st.code, moved = false, me;
  function same() { return (load('sync', null) || {}).code === code; }
  return syncBusy = syncDevice().then(function (d) { me = d; return syncCall(code + '.json' + (st.since && st.beat ? '?orderBy=%22at%22&startAt=' + (st.since - 5000) : '')); }).then(function (all) {
    if (!same()) return; all = all || {}; var base = load('syncbase', {});
    if (all['f~']) {
      var note = (all['k~' + me.id] || {}).v; if (!note) return syncOut('out');
      return syncOpen(me, note).then(function (next) {
        if (!same()) return; if (syncRecent && Date.now() - syncRecent.at < 120000) syncRecent.keys.forEach(function (k) { delete base[k]; }); // por si no llegó a la copia
        save('syncbase', base); localStorage.removeItem('guimar.syncdevs'); save('sync', { code: next, since: 0, moved: 1 }); moved = true;
      }, function () { syncOut('code'); });
    }
    var local = syncLocal(), first = !st.since && !st.moved, take = [], send = {}, extra = {}, count = 0, devs = syncDevs(), seen = false;
    function changed(k) { return syncHash((local[k] || {}).v) !== base[k]; }
    Object.keys(all).forEach(function (k) {
      var e = all[k]; st.since = Math.max(st.since || 0, e.at);
      if (k === 'o~') { devs.owner = e.v; seen = true; return; }
      if (/^d~/.test(k)) { seen = true; try { if (e.v) { var x = JSON.parse(e.v); devs.list[k.slice(2)] = { name: String(x.name).slice(0, 24), kind: String(x.kind).slice(0, 24), at: e.at }; } else delete devs.list[k.slice(2)]; } catch (x) {} return; }
      if (!/^[lwp]~/.test(k)) return;
      if (syncHash(e.v) === base[k]) return;
      if (local[k] && local[k].v === e.v) { base[k] = syncHash(e.v); return; }
      if (changed(k) && (!first || syncMineFirst(k, (local[k] || {}).v, e.v))) return; // aquí se ha cambiado después
      take.push({ key: k, v: e.v, at: e.at, n: e.n }); if (e.v) base[k] = syncHash(e.v); else delete base[k];
    });
    if (take.length) { syncApply(take, first); local = syncLocal(); }
    Object.keys(local).forEach(function (k) { if (changed(k)) { send[k] = syncNow(local[k].v); if (local[k].n != null) send[k].n = local[k].n; count++; } });
    Object.keys(base).forEach(function (k) { if (!local[k]) { send[k] = syncNow(''); count++; } });
    var mine = devs.list[me.id];
    if (!mine && !me.named) { // dos teles iguales: LG y LG 2
      var names = Object.keys(devs.list).map(function (k) { return devs.list[k].name; }), n = 2; if (names.indexOf(me.name) >= 0) { while (names.indexOf(me.kind + ' ' + n) >= 0) n++; me.name = me.kind + ' ' + n; } me.named = 1; save('device', me);
    }
    var beat = !mine || mine.name !== me.name || Date.now() - (st.beat || 0) > 600000;
    if (beat) { extra['d~' + me.id] = syncNow(JSON.stringify({ name: me.name, kind: me.kind, pub: me.pub })); devs.list[me.id] = { name: me.name, kind: me.kind, at: Date.now() }; }
    save('syncbase', base); if (seen || beat) save('syncdevs', devs); if (take.length) { save('sync', st); syncRedraw(); }
    if (count) syncRecent = { at: Date.now(), keys: Object.keys(send) };
    return (count || beat ? syncCall(code + '.json?print=silent', 'PATCH', Object.assign(extra, send)) : Promise.resolve()).then(function () {
      if (!same()) return; Object.keys(send).forEach(function (k) { if (send[k].v) base[k] = syncHash(send[k].v); else delete base[k]; });
      if (count) save('syncbase', base); if (beat) st.beat = Date.now(); st.at = Date.now(); delete st.bad; save('sync', st);
    });
  }).catch(function () { var s = load('sync', null); if (s && s.code === code) { s.bad = 1; save('sync', s); } }).then(function () { syncBusy = null; if (moved) return sync(); });
}
// Mientras se ve algo basta con mandarlo cada 45 segundos; así no se pierde el minuto aunque se apague la tele.
function syncSoon(now) {
  if (syncApplying || !localStorage.getItem('guimar.sync')) return; if (syncTimer && !now) return; clearTimeout(syncTimer);
  syncTimer = setTimeout(function () { syncTimer = null; if (syncBusy) syncSoon(); else sync(); }, now ? 1000 : document.querySelector('video,.native') ? 45000 : 2500);
}
document.addEventListener('visibilitychange', function () { setTimeout(sync, 0); });
setInterval(function () { if (!document.hidden && !document.querySelector('video,.native')) sync(); }, 180000);
function syncCode(c) { return c.replace(/(.{4})(?=.)/g, '$1 '); }
function syncCreate() {
  var code = syncNewCode(12);
  return syncDevice().then(function (d) { return syncCall(code + '.json?print=silent', 'PATCH', { lista: syncNow('1'), 'o~': syncNow(d.id) }); }).then(function () { return syncStart(code); });
}
function syncStart(code) { syncForget(); localStorage.removeItem('guimar.syncout'); save('sync', { code: code, since: 0 }); return sync(); }
function syncJoin(done) { // el teclado va completo, aunque los códigos nunca llevan 0, O, 1 ni I
  var code = '', el = h('div', 'pane wide codepane'), line = h('div', 'synccode'), pad = h('div', 'pad'), state = h('p', 'qrstate', ''), busy = false;
  function draw() { line.textContent = syncCode((code + '____________').slice(0, 12)); }
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('').forEach(function (c) { add(pad, focusable('div', 'key', c, function () { if (busy || code.length > 11) return; code += c; state.textContent = ''; draw(); if (code.length === 12) go(); })); });
  add(pad, focusable('div', 'key w2', 'borrar', function () { if (!busy) { code = code.slice(0, -1); state.textContent = ''; draw(); } }));
  function go() {
    if (/[01IO]/.test(code)) { state.textContent = 'Los códigos nunca llevan 0, 1, I ni O. Revísalo: puede ser una Q, una D, una L o un 7.'; return; }
    busy = true; state.textContent = 'Buscando esa lista…';
    syncCall(code + '.json?shallow=true').then(function (r) {
      if (!document.contains(el)) return; if (!r) { busy = false; state.textContent = 'No hay ninguna lista con ese código. Revísalo y corrige lo que falle.'; return; }
      if (r['f~']) { busy = false; state.textContent = 'Ese código ya no vale. Mira el nuevo en el dispositivo principal.'; return; }
      state.textContent = 'Juntando las listas…';
      return syncStart(code).then(function () { if (!document.contains(el)) return; pop(); done(); toast('Este dispositivo ya comparte tu lista', true); });
    }).catch(function () { busy = false; state.textContent = 'No se ha podido conectar. Comprueba internet y vuelve a probar.'; });
  }
  draw(); add(el, h('h2', '', 'Escribe el código'), h('p', '', 'Lo tienes en el otro dispositivo, en Ajustes → Mis dispositivos.'), line, pad, state, add(h('div', 'acts3'), focusable('div', 'btn', 'Cancelar', pop)));
  push(el); focus(pad.querySelector('.f'));
}
function syncAgo(at) { var m = Math.max(0, Math.round((Date.now() - at) / 60000)); return m < 12 ? 'Hace un momento' : m < 60 ? 'Hace ' + m + ' minutos' : m < 90 ? 'Hace 1 hora' : m < 2880 ? 'Hace ' + Math.round(m / 60) + ' horas' : 'Hace ' + Math.round(m / 1440) + ' días'; }
function syncRename(me, done) {
  function put(name) { name = name.replace(/\s+/g, ' ').trim().slice(0, 24); if (!name) return; me.name = name; me.named = 1; save('device', me); sync().then(done); }
  var list = pane('¿Cómo se llama este dispositivo?', ['Salón', 'Dormitorio', 'Cocina', 'Habitación', 'Estudio', me.kind].map(function (n) { return { label: n, sel: n === me.name, run: function () { put(n); } }; }));
  add(list, h('p', 'dim', 'O escribe otro nombre y pulsa Intro.'), field('Otro nombre', function (v) { if (!v) return; pop(); put(v); }));
}
function syncSettings(body, again) {
  var st = load('sync', null), out = load('syncout', ''); add(body, h('h2', '', 'Mis dispositivos'));
  if (!st) {
    var b = focusable('div', 'btn main', 'Compartir mi lista', function () {
      if (b.busy) return; b.busy = true; b.textContent = 'Preparando…'; syncCreate().then(again, function () { b.busy = false; b.textContent = 'Compartir mi lista'; toast('No se ha podido conectar. Comprueba internet.'); });
    });
    if (out) add(body, h('p', 'help warn', out === 'code' ? 'El código de la lista ha cambiado. Míralo en otro de tus dispositivos y escríbelo aquí con «Tengo un código».' : 'El dispositivo principal ha quitado este de la lista. Lo que tenías sigue aquí, pero ya no se comparte.'));
    return add(body, h('p', '', 'Empieza algo en una tele y síguelo en otra: comparten Siguiendo, lo visto y el minuto por el que vas. Los addons, los ajustes y Real-Debrid no se comparten.'),
      h('p', '', 'En el primer dispositivo pulsa «Compartir mi lista» y te dará un código. En los demás, «Tengo un código».'), add(h('div', 'acts3'), b, focusable('div', 'btn', 'Tengo un código', function () { syncJoin(again); })));
  }
  var me = load('device', null) || {}, when = h('b'), rows = h('div', 'devs'), acts = h('div', 'acts3'), busy = false;
  function state() { var s = load('sync', null) || {}, d = s.at && new Date(s.at); when.textContent = s.bad ? 'No se ha podido conectar' : d ? 'Al día desde las ' + d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2) : 'Sincronizando…'; }
  function renew(without, ok) {
    if (busy) return; busy = true; when.textContent = 'Generando el código nuevo…';
    syncRotate(without).then(function () { toast(ok, true); if (document.contains(body)) again(); }, function () { busy = false; state(); toast('No se ha podido cambiar el código. Comprueba internet y vuelve a probar.'); });
  }
  function paint() {
    me = load('device', null) || {}; var devs = syncDevs(), boss = devs.owner === me.id, cur = document.activeElement, at = [].indexOf.call(body.querySelectorAll('.f'), cur);
    clear(rows); clear(acts);
    Object.keys(devs.list).sort(function (a, b) { return (b === me.id) - (a === me.id) || devs.list[b].at - devs.list[a].at; }).forEach(function (id) {
      var d = devs.list[id], mine = id === me.id, e = mine || boss ? focusable('div', 'row addon', null, mine ? function () { syncRename(me, function () { if (document.contains(rows)) paint(); }); } : function () {
        pane('¿Expulsar a ' + d.name + '?', [{ label: 'No, dejarlo', run: function () {} }, { label: 'Sí, expulsarlo', note: 'Se generará un código nuevo y los demás lo recibirán solos.', run: function () { renew(id, d.name + ' ya no comparte tu lista'); } }]);
      }) : h('div', 'row addon');
      add(rows, add(e, h('i', 'led' + (mine || Date.now() - d.at < 720000 ? ' good' : '')), add(h('div', 'grow'), h('b', '', d.name), h('small', '', [d.name === d.kind ? '' : d.kind, mine ? 'Este dispositivo' : '', id === devs.owner ? 'Principal' : ''].filter(Boolean).join(' · '))), h('em', '', mine ? 'Cambiar nombre' : syncAgo(d.at))));
    });
    add(acts, focusable('div', 'btn', 'Sincronizar ahora', function () { if (busy) return; when.textContent = 'Sincronizando…'; refresh(); }));
    var lost = !devs.owner || !devs.list[devs.owner] || Date.now() - devs.list[devs.owner].at > 30 * 864e5;
    if (boss) add(acts, focusable('div', 'btn', 'Generar código nuevo', function () {
      pane('¿Generar un código nuevo?', [{ label: 'No, dejar el que hay', run: function () {} }, { label: 'Sí, generarlo', note: 'El de ahora dejará de valer. Los dispositivos de la lista lo recibirán solos al abrir Guimar.', run: function () { renew('', 'Código nuevo listo'); } }]);
    })); else if (lost && me.pub) add(acts, focusable('div', 'btn', 'Usar como principal', function () {
      syncCall(st.code + '.json?print=silent', 'PATCH', { 'o~': syncNow(me.id) }).then(refresh).then(function () { toast('Este es ahora el dispositivo principal', true); }, function () { toast('No se ha podido conectar. Comprueba internet.'); });
    }));
    add(acts, focusable('div', 'btn', 'Dejar de compartir', function () {
      pane('¿Dejar de compartir en este dispositivo?', [{ label: 'No, seguir compartiendo', run: function () {} }, { label: 'Sí, dejarlo', run: function () {
        var bye = {}; bye['d~' + me.id] = syncNow(''); if (boss) bye['o~'] = syncNow(''); syncCall(st.code + '.json?print=silent', 'PATCH', bye).catch(function () {});
        syncForget(); again(); toast('Tu lista se queda en este dispositivo, pero ya no se comparte', true);
      } }]);
    }));
    hint.textContent = boss ? 'Pulsa otro dispositivo para expulsarlo. Si falta alguno, abre Guimar en él para que aparezca.' : lost ? 'Ningún dispositivo es el principal. El principal puede expulsar a otros y generar un código nuevo.' : 'Solo el dispositivo principal puede expulsar a otros y generar un código nuevo.';
    if (at >= 0 && !document.contains(cur)) { var f = body.querySelectorAll('.f'); focus(f[Math.min(at, f.length - 1)]); }
  }
  function refresh() { return sync().then(function () { if (!document.contains(rows) || layers.length > 1 || busy) return; if ((load('sync', null) || {}).code !== st.code) return again(); state(); paint(); }); }
  var hint = h('p', '');
  add(body, h('p', '', 'Comparten Siguiendo, lo visto y el minuto por el que vas. Para añadir otro, entra allí en Ajustes → Mis dispositivos → «Tengo un código» y escribe:'), h('div', 'synccode', syncCode(st.code)), rows, hint,
    add(h('div', 'account'), add(h('div', 'inforow'), h('span', '', 'Estado'), when)), acts, h('p', '', 'Quien tenga el código puede ver y cambiar tu lista. No lo compartas fuera de casa.'));
  state(); paint(); refresh();
}
// ---- Ajustes: secciones a la izquierda y su contenido a la derecha
var setAt = 'addons';
function settingsView() {
  request++; var my = request;
  var secs = h('div', 'secs'), body = h('div', 'scroll setbody'), cols = h('div', 'settings cols'), timer = null, subtitle = {}, opened = null;
  add(content, add(h('div', 'bar'), h('h1', '', 'Ajustes'), h('div', 'rule')), add(cols, secs, body));
  function here(name) { return my === request && opened === name && document.contains(body); }
  function again() { show('settings', true); }
  var SECTIONS = {
    addons: ['Addons', addons.length + (addons.length === 1 ? ' instalado' : ' instalados'), function () {
      add(body, h('h2', '', 'Addons'), h('p', '', 'De ellos salen los catálogos, los enlaces y los subtítulos. Se guardan solo en este dispositivo. Pulsa uno para quitarlo.'));
      addons.forEach(function (a) { // solo el nombre: la dirección puede llevar una clave
        var dot = h('i', 'led'), now = h('em', '', 'Comprobando…'), name = a.m && a.m.name || 'Addon sin conexión';
        var r = focusable('div', 'row addon', null, function () {
          pane('¿Quitar ' + name + '?', [{ label: 'No, conservarlo', run: function () {} }, { label: 'Sí, quitarlo', run: function () {
            save('addons', load('addons', DEFAULT_ADDONS).filter(function (u) { return u !== a.url; })); loadAddons().then(again);
          } }]);
        });
        add(body, add(r, dot, add(h('div', 'grow'), h('b', '', name), h('small', '', a.m ? 'Da ' + (gives(a) || 'otros contenidos') : '')), now));
        getJSON(a.url, 10000).then(function () { dot.className = 'led good'; now.textContent = 'Conectado'; }, function () { dot.className = 'led bad'; now.textContent = 'No responde'; });
      });
      var typed = h('div', 'typed hide'), line = addonField(again);
      add(body, add(h('div', 'acts3'), focusable('div', 'btn main', 'Añadir con el móvil', function () { phoneAdd(again); }), focusable('div', 'btn', 'Traer de Stremio', function () { importQR(again); }),
        focusable('div', 'btn', 'Escribir un enlace', function () { typed.classList.remove('hide'); focus(line); })),
        add(typed, h('p', '', 'Escribe el enlace de instalación, el que termina en manifest.json, y pulsa Intro.'), line));
    }],
    quality: ['Calidades', '', function () { qualitySettings(body, count); }],
    posters: ['Pósters', '', function () {
      var row = h('div', 'pills'), shelf = h('div', 'hrow shelf'), x = catalogs('movie').filter(browsable)[0];
      var all = POSTERS.map(function (name, n) { var b = focusable('div', 'pill', null, function () { posterSize(n); mark(); }); add(row, add(b, h('span', '', name))); return b; });
      function mark() { var now = posterSize(); all.forEach(function (b, n) { b.classList.toggle('on', n === now); }); size(); }
      add(body, h('h2', '', 'Tamaño de los pósters'), h('p', '', 'Se aplica en Inicio, Descubrir, Siguiendo, Buscar y las fichas de este dispositivo.'), row, shelf); mark();
      if (x) ask(x.a, 'catalog', x.c.type, x.c.id).then(function (r) {
        if (!here('posters')) return;
        (r.metas || []).slice(0, 10).forEach(function (m) { var p = h('div', 'poster'), i = h('img'); i.alt = ''; i.onerror = function () { i.style.display = 'none'; }; i.src = m.poster || ''; add(shelf, add(h('div', 'card'), add(p, h('div', 'noimg', m.name), i), h('div', 'name', m.name))); });
      }).catch(function () {}); // sin muestra también se puede elegir
    }],
    subs: ['Subtítulos', 'Tamaño, color y fondo', function () {
      var demo = h('div', 'subs'), line = h('span', '', 'Así se verán tus subtítulos'), shot = h('div', 'demo'); add(demo, line);
      function look() { var s = subStyle(); demo.className = 'subs size' + s.size + ' color' + s.color + ' back' + s.back + ' place' + s.place; }
      add(body, h('h2', '', 'Subtítulos'), h('p', '', 'Se aplica a los subtítulos de los addons en todos los vídeos de este dispositivo.'), add(shot, demo)); look();
      Object.keys(SUBS).forEach(function (k) {
        var row = h('div', 'pills'), all = SUBS[k][1].map(function (name, n) { var b = focusable('div', 'pill', null, function () { var c = subStyle(); c[k] = n; save('subs', c); look(); mark(); }); if (k === 'color') add(b, h('i', 'dot color' + n)); add(b, h('span', '', name)); add(row, b); return b; });
        function mark() { var now = subStyle()[k]; all.forEach(function (b, n) { b.classList.toggle('on', n === now); }); }
        mark(); add(body, add(h('div', 'subrow'), h('div', 'qlabel', SUBS[k][0]), row));
      });
    }],
    rd: ['Real-Debrid', 'Estado de tu cuenta', function () {
      var all = rdLinked(); add(body, h('h2', '', 'Real-Debrid'));
      if (!all.length) return add(body, h('p', '', 'No hay ninguna cuenta enlazada en este dispositivo. Se enlaza sola al añadir un addon configurado con tu Real-Debrid, por ejemplo Torrentio.'), focusable('div', 'btn main', 'Añadir con el móvil', function () { phoneAdd(again); }));
      if (all.length > 1) add(body, h('p', '', 'Tus addons usan ' + all.length + ' cuentas distintas.'));
      all.forEach(function (one) {
        var box = h('div', 'account'); add(body, add(box, h('p', '', 'Consultando tu cuenta…')));
        rdState(one).then(function (s) {
          if (!here('rd')) return; clear(box);
          function line(name, value, led) { if (value) add(box, add(h('div', 'inforow'), h('span', '', name), led ? add(h('b'), h('i', 'led ' + s.level), document.createTextNode(value)) : h('b', '', value))); }
          line('Estado', s.text, true); line('Usuario', s.user); line('Caduca', s.until); line('Enlazada desde', one.from.join(', ')); if (s.help) add(box, h('p', 'help ' + s.level, s.help));
          if (all.length === 1) { subtitle.rd.textContent = s.left || s.text; subtitle.rd.className = s.level === 'good' ? '' : s.level; }
        });
      });
    }],
    sync: ['Mis dispositivos', load('sync', null) ? 'Compartiendo tu lista' : 'Sigue en otra tele', function () { syncSettings(body, again); }],
    about: ['Acerca de', 'Versión y TMDB', function () {
      var v = load('version', null) || {}, when = v.date ? new Date(v.date) : null, code = v.js && v.version || window.GUIMAR_VERSION || '';
      add(body, h('h2', '', 'Acerca de'), add(h('div', 'account'), add(h('div', 'inforow'), h('span', '', 'Versión'), h('b', '', code ? (when ? when.getDate() + ' de ' + MONTHS_ES[when.getMonth()] + ' de ' + when.getFullYear() + ', ' + when.getHours() + ':' + ('0' + when.getMinutes()).slice(-2) + ' · ' : '') + code.slice(0, 6) : 'de pruebas, en el PC')),
        shellApp && add(h('div', 'inforow'), h('span', '', 'App de Android'), h('b', '', shellApp)),
        h('p', 'help', 'Guimar se actualiza sola al cerrarla y volver a abrirla.')), shellNew && add(h('div', 'acts3'), focusable('div', 'btn main', 'Actualizar la app a la ' + shellNew, function () { tellShell({ cmd: 'update' }); })), h('h2', '', 'Tráilers y fichas en español'));
      tmdbSettings(body, again);
    }]
  };
  function count() { var n = hiddenQualities().length; subtitle.quality.textContent = !n ? 'Se muestran todas' : n === 1 ? '1 oculta' : n + ' ocultas'; }
  function size() { subtitle.posters.textContent = POSTERS[posterSize()]; }
  function open(name) {
    clearTimeout(timer); if (opened === name) return; opened = setAt = name; clear(body); body.scrollTop = 0;
    [].forEach.call(secs.children, function (s) { s.classList.toggle('on', s.name_ === name); }); SECTIONS[name][2]();
  }
  Object.keys(SECTIONS).forEach(function (k) {
    var s = focusable('div', 'sec', null, function () { open(k); focus(body.querySelector('.f')); }); s.name_ = k; s.open_ = function () { open(k); };
    // Con el puntero se cruzan secciones de paso: se espera un instante antes de cambiar.
    s.addEventListener('focus', function () { clearTimeout(timer); timer = setTimeout(function () { if (document.activeElement === s) open(k); }, 120); });
    add(secs, add(s, h('b', '', SECTIONS[k][0]), subtitle[k] = h('small', '', SECTIONS[k][1])));
  });
  count(); size(); open(setAt);
}
function settingsMove(cur, dir) { // devuelve true si ya ha movido la selección
  var body = content.querySelector('.setbody'), secs = content.querySelector('.secs'); if (!body || layers.length > 1) return false;
  if (secs.contains(cur)) {
    if (dir === 'left') return false;
    if (dir === 'right') { cur.open_(); focus(body.querySelector('.f')); return true; }
    var n = dir === 'up' ? cur.previousElementSibling : cur.nextElementSibling; if (n) focus(n); return true;
  }
  if (!body.contains(cur)) return false;
  var r = cur.getBoundingClientRect(), best = null, low = Infinity;
  [].forEach.call(body.querySelectorAll('.f'), function (e) {
    var q = e.getBoundingClientRect(), d = dir === 'left' ? r.left - q.right : dir === 'right' ? q.left - r.right : dir === 'up' ? r.top - q.bottom : q.top - r.bottom; if (e === cur || !q.width || d < -4) return;
    var side_ = dir === 'left' || dir === 'right'; if (side_ && (q.top >= r.bottom || q.bottom <= r.top)) return;
    var v = d * (side_ ? 1 : 4) + (side_ ? 0 : Math.abs(q.left - r.left)); if (v < low) { low = v; best = e; }
  });
  if (best) focus(best); else if (dir === 'left') focus(secs.querySelector('.on')); else if (dir === 'up') body.scrollTop = 0; else if (dir === 'down') body.scrollTop = body.scrollHeight;
  return true;
}
function tmdbSettings(s, again) {
  if (!load('tmdb', '') && configKey()) {
    add(s, h('p', '', 'Clave de TMDB incluida en la app. Los tráilers se buscan primero en castellano.'));
  } else if (tmdbKey()) {
    add(s, h('p', '', 'Clave de TMDB guardada en este dispositivo. Los tráilers se buscan primero en castellano.'),
      focusable('div', 'btn', 'Quitar la clave', function () { localStorage.removeItem('guimar.tmdb'); tmdbCache = {}; again(); toast('Clave quitada', true); }));
  } else {
    add(s, h('p', '', 'Pega tu clave gratuita de TMDB (themoviedb.org → Ajustes → API) y pulsa Intro. Se guarda solo en este dispositivo.'),
      field('Clave de TMDB', function (v, input) {
        if (!/^([0-9a-f]{32}|eyJ[\w-]+\.[\w-]+\.[\w-]+)$/i.test(v)) return toast('Esa clave no tiene el formato de TMDB');
        tmdb('authentication', null, v).then(function () {
          input.value = ''; save('tmdb', v); tmdbCache = {}; again(); toast('Clave de TMDB guardada', true);
        }).catch(function (e) { toast(/401/.test(e.message) ? 'TMDB no acepta esa clave' : 'No se ha podido conectar con TMDB'); });
      }));
  }
  add(s, h('p', 'legal', 'Este producto usa la API de TMDB, pero no está avalado ni certificado por TMDB.'));
}
/* ---------- Siguiendo y visto, desde Stremio ---------- */
// Stremio guarda los capítulos vistos comprimidos (zlib) y la LG no trae con qué abrirlos: esto es lo mínimo para leerlos.
function inflate(d) {
  var pos = 2, bit = 0, held = 0, out = [], LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  function bits(n) { while (bit < n) { if (pos >= d.length) throw new Error('zlib'); held |= d[pos++] << bit; bit += 8; } var v = held & ((1 << n) - 1); held >>>= n; bit -= n; return v; }
  function tree(lens) {
    var count = [], at = [0, 0], syms = [], i; for (i = 0; i < 16; i++) count[i] = 0;
    lens.forEach(function (l) { count[l]++; }); count[0] = 0; for (i = 1; i < 15; i++) at[i + 1] = at[i] + count[i];
    lens.forEach(function (l, s) { if (l) syms[at[l]++] = s; }); return { count: count, syms: syms };
  }
  function read(t) { var code = 0, first = 0, index = 0; for (var l = 1; l < 16; l++) { code |= bits(1); var c = t.count[l]; if (code - c < first) return t.syms[index + code - first]; index += c; first = (first + c) << 1; code <<= 1; } throw new Error('zlib'); }
  function fill(n, v) { var a = []; while (n--) a.push(v); return a; }
  for (var last = 0; !last;) {
    last = bits(1); var kind = bits(2), lit, dist;
    if (kind === 0) { held = bit = 0; var n = d[pos] | d[pos + 1] << 8; pos += 4; while (n--) out.push(d[pos++]); continue; }
    if (kind === 3) throw new Error('zlib');
    if (kind === 1) { lit = tree(fill(144, 8).concat(fill(112, 9), fill(24, 7), fill(8, 8))); dist = tree(fill(30, 5)); }
    else {
      var hl = bits(5) + 257, hd = bits(5) + 1, hc = bits(4) + 4, cl = fill(19, 0), lens = [];
      for (var i = 0; i < hc; i++) cl[[16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15][i]] = bits(3);
      cl = tree(cl);
      while (lens.length < hl + hd) { var s = read(cl); if (s < 16) lens.push(s); else lens = lens.concat(s === 16 ? fill(3 + bits(2), lens[lens.length - 1]) : s === 17 ? fill(3 + bits(3), 0) : fill(11 + bits(7), 0)); }
      lit = tree(lens.slice(0, hl)); dist = tree(lens.slice(hl));
    }
    for (var c; (c = read(lit)) !== 256;) {
      if (c < 256) { out.push(c); continue; }
      c -= 257; var len = LB[c] + (c < 8 || c === 28 ? 0 : bits((c >> 2) - 1)), e = read(dist), back = DB[e] + (e < 4 ? 0 : bits((e >> 1) - 1));
      if (back > out.length) throw new Error('zlib');
      while (len--) out.push(out[out.length - back]);
    }
  }
  return out;
}
// «último visto:cuántos:bits»: cada bit es un capítulo, en el orden de la serie. Si la lista ha crecido, el último visto sirve de referencia.
function seenEpisodes(text, videos) {
  var p = String(text || '').split(':'); if (p.length < 3) return [];
  var raw = atob(p.pop()), len = +p.pop(), anchor = p.join(':'), d = [];
  for (var i = 0; i < raw.length; i++) d.push(raw.charCodeAt(i));
  var b = inflate(d), num = function (v) { return v.episode || v.number || 0; };
  var all = videos.slice().sort(function (x, y) { return (x.season || 0) - (y.season || 0) || num(x) - num(y) || epDate(x) - epDate(y); });
  var at = all.map(function (v) { return v.id; }).indexOf(anchor); if (at < 0) return [];
  var shift = len - at - 1;
  return all.filter(function (v, n) { n += shift; return n >= 0 && (b[n >> 3] >> (n % 8)) & 1; });
}
// Solo lee de la cuenta. Lo que ya hay en Guimar manda: únicamente se añade lo que falta.
function stremioLibrary(authKey, want, live, tell) {
  return request_('https://api.strem.io/api/datastoreGet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ authKey: authKey, collection: 'libraryItem', ids: [], all: true }) }, 30000).then(function (r) {
    var list = JSON.parse(r.text).result; if (!Array.isArray(list)) throw new Error('biblioteca');
    var mine = load('watched', {}), fresh = [], seen = {}, spots = {}, missed = 0, films = 0, n = 0;
    function when(x) { return Date.parse((x.state || {}).lastWatched || x._mtime || '') || 0; }
    list = list.filter(function (x) { return x && x._id && x.name && x.state && (x.type === 'movie' || x.type === 'series'); }).sort(function (a, b) { return when(b) - when(a); });
    var jobs = list.map(function (x) {
      var s = x.state, t = Math.floor((s.timeOffset || 0) / 1000), d = Math.floor((s.duration || 0) / 1000), movie = x.type === 'movie', over = d > 0 && t >= d * 0.95;
      var j = { x: x, movie: movie, t: t > 10 && !over ? t : 0, d: d, over: over, follow: !x.removed || (x.temp && s.timeOffset > 0) };
      if (movie) {
        j.done = !j.t && (over || s.timesWatched > 0);
        if (want.seen && j.done) seen[x._id] = 1;
        if (want.seen && j.t) spots[x._id] = j.t;
        if (j.done || mine[x._id]) j.follow = false;
      } else if (!j.follow && !(want.seen && x.temp && s.watched)) return null;
      if (!want.list || followed(x._id)) j.follow = false;
      if (movie) return j.follow ? j : null;
      return j.follow || want.seen ? j : null;
    }).filter(Boolean);
    var total = jobs.length;
    function one(j, order) {
      var x = j.x, m = { id: x._id, type: x.type, name: x.name, poster: x.poster || undefined }, rec = {};
      function keep(y) { if (j.follow) fresh[order] = Object.assign(slim(Object.assign({}, y, { id: m.id, type: m.type, name: y.name || m.name, poster: y.esPoster || y.poster || m.poster })), rec); }
      if (j.movie) {
        if (want.seen && j.t) rec = { video: m.id, t: j.t, d: j.d };
        if (++films > 60) { keep(m); return Promise.resolve(); } // las más antiguas completan sus datos al abrirlas
      }
      var base = !j.movie && /^tt\d+$/.test(m.id) ? getJSON('https://v3-cinemeta.strem.io/meta/series/' + m.id + '.json').then(function (r) { return r.meta.videos || []; }).catch(function () { return []; }) : Promise.resolve([]);
      return Promise.all([details(m).catch(function () { return m; }), base]).then(function (two) {
        var y = two[0], here = y.videos || [], s = x.state; delete metaCache[m.type + m.id]; // son muchas fichas para la memoria de la tele
        if (!j.movie && want.seen) {
          if (!here.length) here = two[1];
          var got = []; try { got = seenEpisodes(s.watched, two[1]); if (!got.length) got = seenEpisodes(s.watched, here); } catch (e) { got = []; }
          if (s.watched && !got.length) missed++;
          var num = function (v) { return v.episode || v.number || 0; }, same = function (v) { return here.filter(function (w) { return w.id === v.id; })[0] || here.filter(function (w) { return w.season === v.season && num(w) === num(v); })[0] || v; };
          got = got.map(same); got.forEach(function (v) { seen[v.id] = 1; });
          var show = { videos: here }, cur = here.concat(two[1]).filter(function (v) { return v.id === s.video_id; })[0]; cur = cur && same(cur);
          if (cur && j.over) seen[cur.id] = 1;
          var t = cur && !seen[cur.id] ? j.t : 0;
          if (!cur) { got.sort(function (a, b) { return a.season - b.season || num(a) - num(b); }); cur = got[got.length - 1]; }
          if (cur) {
            var go = { id: cur.id, ep: 'T' + cur.season + ' E' + num(cur) }, next;
            while ((seen[go.id] || mine[go.id]) && (next = nextOf(show, go.id))) go = next;
            if (t) spots[go.id] = t;
            rec = { video: go.id, ep: go.ep, t: t, d: t ? j.d : 0 };
          }
        }
        keep(Object.assign({}, y, { videos: undefined }));
      });
    }
    function worker() { if (!live() || !jobs.length) return Promise.resolve(); var j = jobs.shift(), order = n++; tell('Preparando tu lista: ' + (order + 1) + ' de ' + total + '…'); return one(j, order).catch(function () { missed++; }).then(worker); }
    return Promise.all([worker(), worker(), worker(), worker()]).then(function () {
      if (!live()) return null;
      var lib = load('library', []), w = load('watched', {}), p = load('progress', {}), added = 0, count = 0;
      fresh = fresh.filter(function (m) { return m && !lib.some(function (o) { return o.id === m.id; }); });
      lib = lib.concat(fresh).slice(0, 300); added = fresh.filter(function (m) { return lib.indexOf(m) >= 0; }).length;
      Object.keys(seen).forEach(function (k) { if (!w[k]) { w[k] = 1; count++; } });
      var room = 200 - Object.keys(p).length; Object.keys(spots).forEach(function (k) { if (room > 0 && !p[k] && !w[k] && !lib.some(function (o) { return o.video === k && fresh.indexOf(o) < 0; })) { p[k] = spots[k]; room--; } });
      save('library', lib); save('watched', w); save('progress', p);
      return { added: added, seen: count, missed: missed };
    });
  });
}
function importQR(done) {
  var want = { addons: true, list: true, seen: true }, picks = h('div', 'pills');
  [['addons', 'Addons'], ['list', 'Siguiendo'], ['seen', 'Visto y por dónde vas']].forEach(function (x) {
    var b = focusable('div', 'pill on', x[1], function () {
      if (want[x[0]] && Object.keys(want).filter(function (k) { return want[k]; }).length === 1) return toast('Deja al menos una cosa marcada');
      want[x[0]] = !want[x[0]]; b.classList.toggle('on', want[x[0]]);
    }); add(picks, b);
  });
  var el = h('div', 'pane wide need'), box = h('div', 'qr'), state = h('p', 'qrstate', 'Preparando el código…'), again = focusable('div', 'btn', 'Generar otro código', start);
  var closed = false, timer, round = 0;
  add(el, h('h2', '', 'Traer de Stremio'), picks, box,
    h('p', '', '1. Escanea el código con la cámara del móvil.'), h('p', '', '2. Entra en tu cuenta de Stremio y acepta.'),
    h('p', '', '3. Guimar copiará aquí lo que hayas marcado. En tu cuenta no cambia nada.'), state, again, focusable('div', 'btn', 'Cancelar', pop));
  push(el, function () { closed = true; clearTimeout(timer); });
  focus(again); start();
  function start() {
    var my = ++round, until = Date.now() + 5 * 60000; clearTimeout(timer); clear(box); state.textContent = 'Preparando el código…';
    function live() { return !closed && my === round; }
    getJSON('https://link.stremio.com/api/v2/create?type=Create').then(function (r) {
      if (!live()) return;
      var k = r.result, i = h('img'); i.alt = 'Código QR'; i.src = k.qrcode;
      i.onerror = function () { i.style.display = 'none'; };
      add(box, i, add(h('div'), h('small', '', 'O entra en'), h('b', '', k.link.replace(/^https?:\/\//, ''))));
      state.textContent = 'Esperando a que aceptes en el móvil…';
      (function wait() {
        timer = setTimeout(function () {
          if (!live()) return;
          if (Date.now() > until) { clear(box); state.textContent = 'El código ha caducado.'; return; }
          getJSON('https://link.stremio.com/api/v2/read?type=Read&code=' + encodeURIComponent(k.code)).catch(function () { return {}; }).then(function (x) {
            if (!live()) return;
            if (x.result && x.result.authKey) bring(x.result.authKey, live); else wait();
          });
        }, 3000);
      })();
    }).catch(function () { if (live()) state.textContent = 'No se ha podido conectar con Stremio. Prueba a generar otro código.'; });
  }
  function bring(authKey, live) {
    var got = [], fail = [], ask_ = Object.assign({}, want); picks.style.display = 'none'; // ya no se puede cambiar
    function say(n, one, many) { if (n) got.push(n + ' ' + (n === 1 ? one : many)); }
    (ask_.addons ? bringAddons(authKey, live).then(function (n) { say(n, 'addon', 'addons'); }, function () { fail.push('los addons'); }) : Promise.resolve()).then(function () {
      if (!live() || !(ask_.list || ask_.seen)) return;
      state.textContent = 'Leyendo tu biblioteca…';
      return stremioLibrary(authKey, ask_, live, function (t) { if (live()) state.textContent = t; }).then(function (r) {
        if (!r) return; say(r.added, 'título en Siguiendo', 'títulos en Siguiendo'); say(r.seen, 'visto', 'vistos');
        if (r.missed) fail.push('los capítulos vistos de ' + r.missed + (r.missed === 1 ? ' serie' : ' series'));
      }, function () { fail.push('tu biblioteca'); });
    }).then(function () {
      if (!live()) return;
      if (fail.length && !got.length) { picks.style.display = ''; state.textContent = 'No se ha podido traer ' + fail.join(' ni ') + '. Prueba a generar otro código.'; return; }
      pop(); done();
      toast((got.length ? 'Añadido: ' + got.join(', ') + '.' : 'Ya lo tenías todo.') + (fail.length ? ' Ha faltado: ' + fail.join(' y ') + '.' : ''), !fail.length);
    });
  }
  function bringAddons(authKey, live) {
    state.textContent = 'Importando tus addons…';
    return request_('https://api.strem.io/api/addonCollectionGet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'AddonCollectionGet', authKey: authKey, update: true }) }, 20000).then(function (r) {
      if (!live()) return 0;
      var old = load('addons', DEFAULT_ADDONS), theirs = JSON.parse(r.text).result.addons.map(function (a) { return a.transportUrl || ''; }).filter(function (u, i, all) {
        return /^https?:\/\/.+\/manifest\.json/.test(u) && !/^https?:\/\/(127\.|localhost|\[::1\])/.test(u) && all.indexOf(u) === i;
      });
      save('addons', theirs.concat(old.filter(function (u) { return theirs.indexOf(u) < 0; })));
      return loadAddons().then(function () { return theirs.filter(function (u) { return old.indexOf(u) < 0; }).length; });
    });
  }
}
function gives(a) { // qué aporta cada addon, en palabras
  var n = { stream: 'enlaces', catalog: 'catálogos', subtitles: 'subtítulos', meta: 'fichas' };
  return (a.m.resources || []).map(function (r) { return n[typeof r === 'string' ? r : r.name]; }).filter(Boolean).join(', ');
}

/* ---------- Pantallas ---------- */
var state = { type: 'movie', cat: 0, genre: null };
// Teclado de pantalla de los buscadores; también se puede escribir con uno físico.
function keyboard(placeholder, changed) {
  var q = '', left = h('div', 'keys'), line = h('div', 'query'), pad = h('div', 'pad');
  function key(label, cls, run) { add(pad, focusable('div', 'key ' + cls, label, run)); }
  'abcdefghijklmnñopqrstuvwxyz1234567890'.split('').forEach(function (c) { key(c, '', function () { set(q + c); }); });
  key('espacio', 'w2', function () { set(q + ' '); });
  key('borrar', 'w2', function () { set(q.slice(0, -1)); });
  key('vaciar', 'w1', function () { set(''); });
  add(left, line, pad);
  onType = function (ev) {
    if (ev.keyCode === 8 && q) { set(q.slice(0, -1)); return true; }
    if (ev.key && ev.key.length === 1 && /[^\s]|\s/.test(ev.key) && !ev.ctrlKey && !ev.altKey && !ev.metaKey) { set(q + ev.key.toLowerCase()); return true; }
  };
  function set(v) {
    q = v.replace(/^\s+/, '').replace(/\s{2,}/g, ' ').slice(0, 60); clear(line);
    if (q) add(line, h('span', '', q.slice(-22)), h('i', 'caret')); else add(line, h('i', 'caret'), h('small', '', placeholder));
    changed(q);
  }
  return { el: left, set: set };
}
var views = {
  collections: collectionsView,
  home: function () {
    var my = ++request, art = h('img', 'billart'), bill = h('div', 'bill'), rows = h('div', 'rows'), timer, shown, followKey, pm, ready = false;
    art.alt = ''; art.onerror = function () { art.style.opacity = 0; }; art.onload = function () { art.style.opacity = 1; };
    var hour = h('div', 'hour'); add(content, art, h('div', 'billshade'), bill, rows, hour);
    (function tick() {
      var d = new Date(), t = d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2); if (hour.textContent !== t) hour.textContent = t;
      setTimeout(function () { if (content.contains(hour)) tick(); }, 60000 - Date.now() % 60000 + 50); // justo al cambiar el minuto
    })();
    function preview(m) {
      shown = m; clear(bill);
      var meta = h('div', 'meta'); if (m.imdbRating) add(meta, h('b', '', '★ ' + m.imdbRating));
      [m.releaseInfo || m.year, TYPES[m.type] && (m.type === 'series' ? 'Serie' : m.type === 'movie' ? 'Película' : TYPES[m.type]), m.ep].filter(Boolean).forEach(function (t) { add(meta, h('span', '', t)); });
      add(bill, titleBox(m), meta, h('div', 'desc', m.description || ''));
      if (m.background) art.src = m.background; else art.style.opacity = 0;
    }
    // Espera un poco para no cargar fondos mientras se pasa deprisa.
    onPreview = function (m) { clearTimeout(timer); if (m !== shown) timer = setTimeout(function () { if (my === request) preview(m); }, shown ? 220 : 0); };
    // En cada fila se piden los pósters que se ven y unos pocos más, y solo cuando la fila está cerca.
    function fillRow(s) {
      if (!s.near) return; var c = s.row.children, w = c[0] && c[0].offsetWidth * 1.12, upTo = w ? (s.row.scrollLeft + s.row.clientWidth) / w + 6 : 0;
      for (var i = s.lit || 0; i < c.length && i < upTo; i++) wakeCard(c[i]); s.lit = i;
    }
    var eye = window.IntersectionObserver && new IntersectionObserver(function (l) {
      l.forEach(function (x) { if (x.isIntersecting || x.intersectionRatio > 0) { eye.unobserve(x.target); x.target.near = true; fillRow(x.target); } });
    }, { root: rows, rootMargin: '130% 0px' });
    function section(title) { var s = h('div', 'section'), r = h('div', 'hrow'); s.row = r; return add(rows, add(s, h('h2', '', title), r)) && s; }
    function begin() { // primera tarjeta disponible
      if (!ready) return; // se empieza siempre por la primera fila
      var a = document.activeElement;
      var c = [].filter.call(rows.querySelectorAll('.card'), function (e) { return e.meta; })[0]; if (!shown && c) preview(c.meta);
      if (layers.length === 1 && (a === document.body || a.dataset.view === 'home')) focus(rows.querySelector('.card'));
    }
    function remote(x, title) {
      var s = section(title); s.near = !eye; s.row.onscroll = function () { fillRow(s); }; if (eye) eye.observe(s);
      (function get() {
      clear(s.row); s.lit = 0; add(s.row, h('div', 'msg', 'Cargando…'));
      ask(x.a, 'catalog', x.c.type, x.c.id).then(function (r) {
        if (my !== request) return; var lost = document.activeElement === document.body && shown;
        if (x === pm) ready = true;
        clear(s.row);
        (r.metas || []).slice(0, 30).forEach(function (m) { add(s.row, card(m, true)); }); s.lit = 0; fillRow(s);
        if (!s.row.children.length) { rows.removeChild(s); return begin(); }
        add(s.row, focusable('div', 'card all', 'Ver todo', function () {
          state = { type: x.c.type, cat: catalogs(x.c.type).filter(browsable).findIndex(function (y) { return y.c === x.c; }), genre: null };
          show('discover', true);
        }));
        if (lost && layers.length === 1) focus(s.row.querySelector('.f')); // se venía de «Reintentar»
        begin();
      }).catch(function () { if (my === request) { if (x === pm) ready = true; clear(s.row); add(s.row, focusable('div', 'card all retry', 'Reintentar', get), h('div', 'msg', navigator.onLine === false ? 'No hay conexión a internet.' : 'No se ha podido cargar esta fila.')); begin(); } });
      })();
    }
    var open = catalogs().filter(function (x) { return !extras(x.c).some(function (e) { return e.isRequired; }); });
    function popular(type) {
      var of = open.filter(function (x) { return x.c.type === type; });
      return of.filter(function (x) { return /popular|(^|[._-])top$/i.test(x.c.name + ' ' + x.c.id); })[0] || of[0];
    }
    var ps = popular('series'); pm = popular('movie'); ready = !pm;
    var fm = section('Películas siguiendo'), fs = section('Series siguiendo');
    function following() {
      var lib = following_(), key = JSON.stringify(lib); if (key === followKey) return; followKey = key;
      [[fm, false], [fs, true]].forEach(function (f) {
        clear(f[0].row);
        lib.filter(function (m) { return (m.type === 'series') === f[1]; }).forEach(function (m) { add(f[0].row, card(m)); });
        f[0].style.display = f[0].row.children.length ? '' : 'none'; // vacía: no ocupa sitio
      });
    }
    // Al llegar fechas nuevas se recoloca la fila, salvo que se esté en ella.
    onNews = function () {
      if (my !== request || fs.row.contains(document.activeElement)) return; var cards = [].slice.call(fs.row.children);
      following_('series').forEach(function (m) { var c = cards.filter(function (e) { return e.meta && e.meta.id === m.id; })[0]; if (c) fs.row.appendChild(c); });
    };
    following(); onReturn = function () { following(); checkNews(); }; setTimeout(checkNews, 2500);
    if (rows.querySelector('.card')) ready = true;
    if (pm) remote(pm, 'Películas populares');
    if (ps) remote(ps, 'Series populares');
    var names = {}; // resto de catálogos, sin repetir los populares
    var rest = open.filter(function (x) { return x !== pm && x !== ps; }).filter(function (x) {
      var k = x.c.type + catName(x.c).toLowerCase(); if (names[k] || /^populares$/i.test(catName(x.c))) return false; return (names[k] = true);
    });
    function shelf(x) { remote(x, catName(x.c) + ' · ' + (TYPES[x.c.type] || x.c.type)); }
    rest.slice(0, 8).forEach(shelf);
    // Estas plataformas van siempre, al final y un poco después para no retrasar las primeras filas.
    setTimeout(function () {
      if (my !== request) return;
      ['HBO Max', 'Disney+', 'Apple TV+'].forEach(function (p) {
        ['movie', 'series'].forEach(function (t) { rest.slice(8).filter(function (x) { return x.c.type === t && catName(x.c) === p; }).forEach(shelf); });
      });
    }, 1500);
    if (!open.length) {
      var down = addons.some(function (a) { return a.error; }), none = section(down ? 'Sin conexión' : 'No hay catálogos');
      add(none.row, down && focusable('div', 'card all retry', 'Reintentar', function () { loadAddons().then(function () { if (my === request) show('home', true); }); }),
        h('div', 'msg', down ? 'No se ha podido conectar con tus addons. Comprueba la conexión a internet.' : 'Ningún addon ofrece catálogos. Añade uno en Ajustes.'));
      ready = true;
    }
    begin();
  },
  discover: function () {
    var bar = h('div', 'bar'), scroll = h('div', 'scroll');
    add(content, bar, scroll);
    function draw(focusIndex) {
      var cats = catalogs(state.type).filter(browsable), cat = cats[state.cat] || cats[0];
      clear(bar);
      function filter(value, options) {
        var i = bar.children.length, b = focusable('div', 'btn select', null, function () {
          dropdown(b, options().map(function (o) { return { label: o.label, note: o.note, sel: o.sel, run: function () { o.run(); draw(i); } }; }));
        });
        add(bar, add(b, h('span', '', value), h('i')));
      }
      filter(TYPES[state.type] || state.type, function () {
        var types = []; catalogs().filter(browsable).forEach(function (x) { if (types.indexOf(x.c.type) < 0) types.push(x.c.type); });
        var order = Object.keys(TYPES);
        types.sort(function (a, b) { return (order.indexOf(a) + 99) % 99 - (order.indexOf(b) + 99) % 99; });
        return types.map(function (t) { return { label: TYPES[t] || t, sel: t === state.type, run: function () {
          var i = 0, name = cat && catName(cat.c); // se queda en el mismo catálogo si también existe para este tipo
          catalogs(t).filter(browsable).some(function (x, n) { if (cat && x.a === cat.a && catName(x.c) === name) { i = n; return true; } });
          state = { type: t, cat: i, genre: state.genre, year: state.year, order: state.order };
        } }; });
      });
      if (!cat) { request++; clear(scroll); add(scroll, h('div', 'msg', 'Ningún addon ofrece catálogos de este tipo. Revisa Ajustes.')); return; }
      var g = extraOf(cat.c, 'genre'), opts = (g && g.options) || cat.c.genres || [];
      var years = opts.length && /^\d{4}$/.test(opts[0]), genre = years ? (opts.indexOf(state.year) >= 0 ? state.year : null) : sameGenre(state.genre, opts);
      if (g && g.isRequired && !genre) genre = opts[0];
      filter(catName(cat.c), function () {
        return cats.map(function (x, i) {
          var twin = cats.some(function (y) { return y !== x && catName(y.c) === catName(x.c); });
          return { label: catName(x.c), note: twin ? x.a.m.name : '', sel: x === cat, run: function () { state.cat = i;
            var e = extraOf(x.c, 'genre'), o = (e && e.options) || x.c.genres || [];
            if (state.genre && !/^\d{4}$/.test(o[0] || '') && !sameGenre(state.genre, o)) toast(catName(x.c) + (o.length ? ' no tiene el género ' + (GENRES[state.genre] || state.genre) : ' no permite filtrar por género'));
          } };
        });
      });
      if (opts.length) filter(GENRES[genre] || genre || 'Género', function () {
        var all = opts.map(function (o) { return { label: GENRES[o] || o, sel: o === genre, run: function () { state[years ? 'year' : 'genre'] = o; } }; });
        return g && g.isRequired ? all : [{ label: 'Todos', sel: !genre, run: function () { state[years ? 'year' : 'genre'] = null; } }].concat(all);
      });
      var type = state.type, rated = ratedQuery(catName(cat.c), type, years ? null : genre, years ? genre : null), byRate = rated && state.order === 'rating';
      if (rated) filter(byRate ? 'Mejor puntuación' : 'Ordenar', function () {
        return [{ label: 'Orden del catálogo', sel: !byRate, run: function () { state.order = null; } }, { label: 'Mejor puntuación', sel: byRate, run: function () { state.order = 'rating'; } }];
      });
      if (byRate) grid(scroll, ratedPages(rated), true, 'No hay títulos con suficientes votos para este filtro.');
      else grid(scroll, function (skip) { return ask(cat.a, 'catalog', type, cat.c.id, { genre: genre, skip: skip || null }).then(function (r) { return r.metas || []; }); },
        !!extraOf(cat.c, 'skip'), 'Este catálogo está vacío.');
      if (focusIndex != null) focus(bar.children[focusIndex]);
    }
    draw();
  },
  search: function () {
    var q = '', timer, round = 0, scroll = h('div', 'scroll results'), people = null, k = keyboard(tmdbKey() ? 'Título, actor o director' : 'Películas y series', function (v) {
      q = v; people = null; clearTimeout(timer); round++;
      if (q) timer = setTimeout(run, 400);
      else { request++; scroll.onscroll = null; scroll.classList.remove('busy'); clear(scroll); add(scroll, add(h('div', 'hint'), h('h2', '', '¿Qué te apetece ver?'), h('p', '', tmdbKey() ? 'Escribe el título de una película o serie, o el nombre de un actor o director.' : 'Escribe el título de una película o serie y aparecerá aquí.'))); }
    });
    add(content, k.el, scroll); k.set('');
    function paint(list, empty) { grid(scroll, function () { return Promise.resolve(list); }, false, empty); }
    function run() {
      var my = round, text = q.trim(), failed = 0;
      var cats = catalogs('movie').concat(catalogs('series')).filter(function (x) { return extraOf(x.c, 'search'); });
      scroll.classList.add('busy'); var painted = false;
      findPeople(text).then(function (row) {
        if (my !== round || !row || !content.contains(scroll)) return; people = row;
        if (painted && !scroll.contains(document.activeElement)) { scroll.insertBefore(row, scroll.firstChild); var none = scroll.querySelector('.msg'); if (none && !scroll.querySelector('.card')) none.textContent = ''; }
      });
      Promise.all(cats.map(function (x) {
        // Un addon lento no debe frenar al resto.
        return Promise.race([ask(x.a, 'catalog', x.c.type, x.c.id, { search: text }), new Promise(function (ok, no) { setTimeout(no, 6000); })])
          .then(function (r) { return r.metas || []; }).catch(function () { failed++; return []; });
      })).then(function (all) {
        if (my !== round || !content.contains(scroll)) return;
        scroll.classList.remove('busy');
        // Se intercalan películas y series; primero las que empiezan por lo escrito.
        var list = [], t = text.toLowerCase(); for (var n = 0; n < 60; n++) all.forEach(function (a) { if (a[n]) list.push(a[n]); });
        function rank(m) { var s = (m.name || '').toLowerCase(); return s === t ? 0 : s.indexOf(t) === 0 ? 1 : s.indexOf(t) > 0 ? 2 : 3; }
        list = list.map(function (m, n) { return { m: m, n: n }; }).sort(function (a, b) { return rank(a.m) - rank(b.m) || a.n - b.n; }).map(function (x) { return x.m; });
        painted = true; paint(list, people ? '' : failed && failed === cats.length ? 'No se ha podido buscar. Comprueba la conexión.' : 'Sin resultados para «' + text + '».');
        if (people) scroll.insertBefore(people, scroll.firstChild);
      });
    }
  },
  calendar: function () { // próximos capítulos de las series que se siguen, por semanas
    var scroll = h('div', 'scroll cals'), key = null;
    add(content, add(h('div', 'bar'), h('h1', '', 'Calendario'), h('div', 'rule')), scroll);
    function day0(t) { var d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
    function apart(a, b) { return Math.round((day0(b) - day0(a)) / 864e5); } // días de calendario
    function monday(t) { var d = day0(t); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d; }
    function week(mon) {
      var n = Math.round(apart(monday(Date.now()), mon) / 7), sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
      function month(d) { return d.toLocaleDateString('es-ES', { month: 'long' }); }
      var span = 'del ' + mon.getDate() + (mon.getMonth() === sun.getMonth() ? '' : ' de ' + month(mon)) + ' al ' + sun.getDate() + ' de ' + month(sun);
      return n === 0 ? 'Esta semana' : n === 1 ? 'La semana que viene · ' + span : span.charAt(0).toUpperCase() + span.slice(1);
    }
    function coming() {
      var c = load('episodes', {}), now = Date.now(), out = [];
      load('library', []).forEach(function (m) {
        var by = {};
        if (m.type === 'series' && c[m.id]) c[m.id].eps.forEach(function (e) {
          var n = e[3] ? apart(now, e[3]) : -1; if (n < 0 || n > 60) return;
          if (by[n]) by[n].last = e; else out.push(by[n] = { m: m, first: e, last: e, n: n, t: e[3] }); // varios el mismo día, juntos
        });
      });
      return out.sort(function (a, b) { return a.n - b.n || a.t - b.t; });
    }
    function card(x) {
      var d = new Date(x.t), e = x.first, one = e === x.last, name = one && e[4] && !/^(tba|tbd|episod[eio]+ \d+|cap[ií]tulo \d+)$/i.test(e[4]) ? ' · ' + e[4] : '';
      var wd = d.toLocaleDateString('es-ES', { weekday: 'long' }), b = focusable('div', 'cal', null, function () { detail(x.m); }), pic = h('div', 'calpic'), src = x.m.background || x.m.poster;
      if (src) { var i = h('img'); i.onerror = function () { pic.removeChild(i); }; i.src = src.replace(/\/t\/p\/(original|w1280)\//, '/t/p/w780/'); add(pic, i); }
      add(pic, h('div', 'calshade'), titleBox(x.m), h('div', 'when', x.n === 0 ? 'Hoy' : x.n === 1 ? 'Mañana' : 'En ' + x.n + ' días'));
      b.key = x.m.id + e[0];
      return add(b, add(h('div', 'calday'), h('span', '', wd.charAt(0).toUpperCase() + wd.slice(1) + ' '), h('b', '', d.getDate())), pic, h('div', 'calname', x.m.name), h('div', 'calep', 'T' + e[1] + ' E' + e[2] + (one ? '' : '–E' + x.last[2]) + name));
    }
    function draw() {
      var list = coming(), c = load('episodes', {}), series = load('library', []).filter(function (m) { return m.type === 'series'; }), waiting = newsBusy && series.some(function (m) { return !c[m.id]; });
      var k = JSON.stringify([waiting, series.map(function (m) { return m.id; }), list.map(function (x) { return [x.m.id, x.first, x.last, x.n]; })]); if (k === key) return; key = k;
      var on = document.activeElement, had = scroll.contains(on) ? on.key : null, cur = null, row = null, top = scroll.scrollTop; clear(scroll);
      list.forEach(function (x) {
        var mon = monday(x.t); if (+mon !== cur) { cur = +mon; row = h('div', 'calrow'); add(scroll, h('h2', '', week(mon)), row); }
        add(row, card(x));
      });
      var none = series.filter(function (m) { return c[m.id] && !list.some(function (x) { return x.m.id === m.id; }); }).map(function (m) { return m.name; });
      if (!list.length) add(scroll, h('div', 'msg', !series.length ? 'Aún no sigues ninguna serie. Abre la ficha de una y pulsa «Seguir» para ver aquí sus próximos capítulos.' : waiting ? 'Consultando las fechas de tus series…' : 'Ninguna de las series que sigues tiene capítulos anunciados para los próximos dos meses.'));
      else if (none.length) add(scroll, h('div', 'calnone', 'Sin fecha por ahora: ' + none.slice(0, 8).join(', ') + (none.length > 8 ? ' y ' + (none.length - 8) + ' más' : '')));
      scroll.scrollTop = top;
      if (had != null) { var all = [].slice.call(scroll.querySelectorAll('.cal')); focus(all.filter(function (e) { return e.key === had; })[0] || all[0] || document.querySelector('.nav.on')); }
    }
    scroll.redraw = draw; checkNews(); draw();
    onReturn = function () { draw(); checkNews(); };
  },
  library: function () {
    var tabs = h('div', 'filters tabs'), scroll = h('div', 'scroll'), only = load('libtype', 'all'), key;
    add(content, add(h('div', 'bar'), h('h1', '', 'Siguiendo'), h('div', 'rule'), tabs), scroll);
    var kinds = [['all', 'Todo'], ['movie', 'Películas'], ['series', 'Series']];
    function of(k) { return load('library', []).filter(function (m) { return k === 'all' || (k === 'series') === (m.type === 'series'); }); }
    function mark() { return JSON.stringify(following_()); }
    function draw(refocus) {
      key = mark(); clear(tabs);
      kinds.forEach(function (k, n) {
        var b = focusable('div', 'pill' + (k[0] === only ? ' on' : ''), k[1] + ' (' + of(k[0]).length + ')', function () { only = k[0]; save('libtype', only); draw(n); });
        add(tabs, b); if (refocus === n) focus(b);
      });
      grid(scroll, function () { return Promise.resolve(following_(only)); }, false,
        (only === 'movie' ? 'No sigues ninguna película.' : only === 'series' ? 'No sigues ninguna serie.' : 'Aún no sigues nada.') + ' Abre una ficha y pulsa «Seguir», o empieza a ver algo.');
    }
    draw();
    onReturn = function () { if (mark() !== key) draw(); checkNews(); }; setTimeout(checkNews, 1500);
  },
  settings: settingsView
};
function show(view, focusContent) {
  [].forEach.call(document.querySelectorAll('.nav'), function (n) { n.classList.toggle('on', n.dataset.view === view); });
  onReturn = onPreview = onType = layers[0].onKey = null; clear(content); views[view]();
  // Inicio y Colecciones eligen ellos mismos el foco.
  if (focusContent && view !== 'home' && view !== 'collections') focus(content.querySelector('.sec.on') || content.querySelector('.f'));
  menu();
}
[].forEach.call(document.querySelectorAll('.nav'), function (n) { n.tabIndex = -1; n.onclick = function () { while (layers.length > 1) pop(); show(n.dataset.view, true); if (!content.contains(document.activeElement)) focus(n); }; });

/* ---------- TMDB (opcional, con la clave del usuario): ficha y tráiler en español ---------- */
var tmdbCache = {};
// Manda la clave puesta en Ajustes; si no hay, la de config.js.
function configKey() { return String((window.GUIMAR_CONFIG || {}).tmdb || '').trim(); }
function tmdbKey() { return load('tmdb', '') || configKey(); }
function tmdb(path, query, key) {
  key = key || tmdbKey(); var token = /^eyJ/.test(key); // token largo: cabecera; clave corta: parámetro
  var q = Object.keys(query || {}).map(function (k) { return k + '=' + encodeURIComponent(query[k]); });
  if (!token) q.push('api_key=' + encodeURIComponent(key));
  return getJSON('https://api.themoviedb.org/3/' + path + (q.length ? '?' + q.join('&') : ''), 8000, token ? { Authorization: 'Bearer ' + key } : null);
}
function pickTrailer(videos, original) {
  var best = null, top = -1;
  (videos || []).forEach(function (v) {
    if (v.site !== 'YouTube' || !/^(Trailer|Teaser)$/.test(v.type) || !/^[\w-]{11}$/.test(v.key || '')) return;
    var l = v.iso_639_1, spain = l === 'es' && v.iso_3166_1 === 'ES';
    var score = (spain ? 400 : l === 'es' ? 300 : l === original ? 200 : l === 'en' ? 100 : 0) + (v.type === 'Trailer' ? 20 : 0) + (v.official ? 5 : 0);
    if (score > top) { top = score; best = { yt: v.key, label: spain ? 'castellano' : l === 'es' ? 'latino' : l === 'en' ? 'inglés' : 'versión original' }; }
  });
  return best;
}
// Logo del título: castellano, latino o inglés. Se recuerda en el dispositivo ('' = no tiene).
var logos = load('logos', {}), logoAsk = {};
function logoOf(m) {
  var k = m.type + m.id, own = /^tmdb:(\d+)/.exec(m.id), kind = m.type === 'movie' ? 'movie' : 'tv';
  if (!tmdbKey() || (m.type !== 'movie' && m.type !== 'series') || !(own || /^tt\d+$/.test(m.id))) return Promise.resolve('');
  if (logos[k] && Date.now() - logos[k][1] < (logos[k][0] ? 60 : 3) * 864e5) return Promise.resolve(logos[k][0]);
  return logoAsk[k] = logoAsk[k] || Promise.resolve(own ? own[1] : kind === 'movie' ? m.id : tmdb('find/' + m.id, { external_source: 'imdb_id' }).then(function (r) { return ((r.tv_results || [])[0] || {}).id; })).then(function (id) {
    return id ? tmdb(kind + '/' + id + '/images', { include_image_language: 'es,en' }) : {};
  }).then(function (r) {
    function rank(l) { return l.iso_639_1 === 'es' ? (l.iso_3166_1 === 'ES' ? 0 : 1) : 2; }
    var best = (r.logos || []).map(function (l, n) { return { l: l, n: n, r: rank(l) }; }).sort(function (a, b) { return a.r - b.r || a.n - b.n; })[0];
    logos[k] = [best ? best.l.file_path.replace(/\.svg$/, '.png') : '', Date.now()];
    var keys = Object.keys(logos); if (keys.length > 500) keys.sort(function (a, b) { return logos[a][1] - logos[b][1]; }).slice(0, 100).forEach(function (x) { delete logos[x]; });
    save('logos', logos); delete logoAsk[k]; return logos[k][0];
  }).catch(function (e) { delete logoAsk[k]; throw e; });
}
function isDark(img) { // logo casi negro: sobre este fondo no se vería
  try {
    var c = document.createElement('canvas'), w = c.width = 60, t = c.height = Math.max(1, Math.round(60 * img.naturalHeight / img.naturalWidth)), g = c.getContext('2d'), sum = 0, n = 0;
    g.drawImage(img, 0, 0, w, t); var d = g.getImageData(0, 0, w, t).data;
    for (var i = 0; i < d.length; i += 4) if (d[i + 3] > 60) { n++; sum += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11; }
    return n > 0 && sum / n < 45;
  } catch (e) { return false; }
}
// Hueco de altura fija para el logo. Mientras llega no se muestra nada; si tarda o no hay, sale el nombre; un logo tardío lo sustituye sin mover nada.
function titleBox(m) {
  var box = h('div', 'title'), name = m.name, timer;
  var put_ = null; // lo que haya puesto: el logo o el nombre
  function put(e) { clearTimeout(timer); if (put_) box.removeChild(put_); put_ = e; add(box, e); }
  function text() { if (!put_) put(h('h1', '', name)); }
  box.rename = function (n) { name = n; var t = box.querySelector('h1'), i = box.querySelector('img'); if (t) t.textContent = n; if (i) i.alt = n; };
  timer = setTimeout(text, 2500);
  logoOf(m).then(function (path) {
    if (!path) return text();
    (function get(plain) { // con permiso para leer sus píxeles (isDark); si falla, sin él
      var i = h('img', 'logo'); if (!plain) i.crossOrigin = 'anonymous';
      i.onerror = function () { if (plain) text(); else get(true); };
      i.onload = function () { i.alt = name; if (!plain && isDark(i)) i.classList.add('dark'); put(i); };
      i.src = 'https://image.tmdb.org/t/p/w500' + path + (plain ? '' : '?logo');
    })(false);
  }).catch(text);
  return box;
}
function photoOf(p) { return p.profile_path && 'https://image.tmdb.org/t/p/w185' + p.profile_path; }
function spanish(x, m) { // devuelve la ficha con lo que TMDB tenga en español; si falla, la original
  if (!tmdbKey() || (m.type !== 'movie' && m.type !== 'series')) return Promise.resolve(x);
  var kind = m.type === 'movie' ? 'movie' : 'tv', imdb = x.imdb_id || m.id, own = /^tmdb:(\d+)/.exec(m.id), k = kind + m.id;
  tmdbCache[k] = tmdbCache[k] || Promise.resolve(own ? own[1] : x.moviedb_id || (kind === 'movie' && /^tt\d+$/.test(imdb) ? imdb : /^tt\d+$/.test(imdb) ? tmdb('find/' + imdb, { external_source: 'imdb_id' }).then(function (r) { return (r[kind + '_results'][0] || {}).id; }) : null))
    .then(function (id) {
      if (!/^(tt)?\d+$/.test(id)) throw new Error('sin id');
      return tmdb(kind + '/' + id, { language: 'es-ES', append_to_response: 'videos,credits,recommendations,similar,watch/providers', include_video_language: 'es,en,ja,ko,fr,it,de,null' });
    });
  return tmdbCache[k].then(function (t) {
    var people = ((t.credits || {}).cast || []).slice(0, 8).map(function (p) { return { name: p.name, character: p.character, photo: photoOf(p), who: p }; });
    var tr = pickTrailer((t.videos || {}).results, t.original_language), out = Object.assign({}, x);
    if (t.title || t.name) out.name = t.title || t.name;
    if (t.overview) out.description = t.overview;
    if (t.poster_path) out.esPoster = 'https://image.tmdb.org/t/p/w342' + t.poster_path;
    if (t.genres && t.genres.length) out.genres = t.genres.map(function (g) { return g.name; });
    if (people.length) out.app_extras = Object.assign({}, x.app_extras, { cast: people });
    if (tr) out.trailer = tr;
    var es = ((t['watch/providers'] || {}).results || {}).ES || {};
    out.more = {
      id: t.id, kind: kind, saga: (t.belongs_to_collection || {}).id,
      by: kind === 'movie' ? ((t.credits || {}).crew || []).filter(function (p) { return p.job === 'Director'; }).slice(0, 2).map(function (p) { return { name: p.name, role: 'Dirección', photo: photoOf(p), who: Object.assign({}, p, { known_for_department: 'Directing' }) }; }) : [],
      on: (es.flatrate || []).map(function (p) { return p.provider_name; }).filter(function (n) { return !/ with ads| amazon channel| apple tv channel/i.test(n); }).slice(0, 2),
      like: ((t.recommendations || {}).results || []).concat((t.similar || {}).results || [])
    };
    return out;
  }).catch(function () { delete tmdbCache[k]; return x; });
}

/* ---------- Saga y títulos parecidos ---------- */
// TMDB usa sus propios números; los addons, el identificador de IMDb. Se traduce y se recuerda.
function imdbOf(kind, id) {
  var key = kind + id, ids = load('ids', {});
  if (ids[key]) return Promise.resolve(ids[key]);
  return tmdb(kind + '/' + id + '/external_ids').then(function (r) {
    if (!/^tt\d+$/.test(r.imdb_id || '')) throw new Error('sin imdb');
    var all = load('ids', {}), keys = Object.keys(all); if (keys.length > 2000) keys.slice(0, 500).forEach(function (k) { delete all[k]; });
    all[key] = r.imdb_id; save('ids', all); return r.imdb_id;
  });
}
function tmdbCard(t, kind, here) {
  var ids = load('ids', {}), same = !!here && t.id === here.id;
  var m = { id: same ? here.imdb : ids[kind + t.id] || 'tmdb:' + t.id, type: kind === 'movie' ? 'movie' : 'series', name: t.title || t.name, poster: 'https://image.tmdb.org/t/p/w342' + t.poster_path, imdbRating: t.vote_average ? t.vote_average.toFixed(1) : '', releaseInfo: (t.release_date || t.first_air_date || '').slice(0, 4) };
  var c = card(m), hold = c.hold;
  c.real = function () { return /^tt/.test(m.id) ? Promise.resolve() : imdbOf(kind, t.id).then(function (id) { m.id = id; }); };
  c.onclick = function () { if (!same) c.real().then(function () { if (document.contains(c)) detail(Object.assign({}, m)); }).catch(function () { toast('Esta ficha no está disponible'); }); };
  if (hold) c.hold = same ? null : function () { c.real().then(hold).catch(function () { toast('No se ha podido marcar'); }); };
  if (same) c.classList.add('here');
  return add(c, h('div', 'sub' + (same ? '' : ' year'), same ? 'Estás aquí' : m.releaseInfo));
}
// Hace falta el identificador real para saber cuáles están vistas; de cuatro en cuatro para no cargar la tele.
function findWatched(cards) {
  var n = 0; function next() { var c = cards[n++]; if (!c || !document.contains(c)) return; c.real().then(function () { if (n >= cards.length || n % 8 === 0) ticks(); }).catch(function () {}).then(next); }
  setTimeout(function () { for (var i = 0; i < 4; i++) next(); }, 300);
}
function relatedRow(title, list, kind, here) {
  var row = h('div', 'hrow'), cards = list.map(function (t) { var c = tmdbCard(t, kind, here); add(row, c); return c; });
  findWatched(cards);
  return add(h('div', 'related'), heading(title), row);
}

/* ---------- Orden por puntuación ---------- */
// Los addons no saben ordenar: se pide a TMDB el mismo filtro (plataforma, género, año), ya ordenado por nota.
var PLATFORMS = { Netflix: '8', 'Prime Video': '119', 'Disney+': '337', 'HBO Max': '1899', 'Movistar Plus+': '2241|149', 'Apple TV+': '350', SkyShowtime: '1773', Filmin: '63|64' };
var TMDB_GENRES = {
  movie: { 'Acción': 28, Aventura: 12, 'Animación': 16, Comedia: 35, Crimen: 80, Documental: 99, Drama: 18, Familia: 10751, 'Fantasía': 14, Historia: 36, Terror: 27, 'Música': 10402, Misterio: 9648, Romance: 10749, 'Ciencia ficción': 878, Suspense: 53, 'Bélica': 10752, Western: 37 },
  tv: { 'Acción y aventura': 10759, 'Animación': 16, Comedia: 35, Crimen: 80, Documental: 99, Drama: 18, Familia: 10751, Infantil: 10762, Misterio: 9648, Reality: 10764, 'Ciencia ficción y fantasía': 10765, Telenovela: 10766, 'Bélica y política': 10768, Western: 37 }
};
function ratedQuery(name, type, genre, year) { // null si ese filtro no se puede ordenar
  var kind = type === 'movie' ? 'movie' : type === 'series' ? 'tv' : null, date = kind === 'movie' ? 'primary_release_date' : 'first_air_date';
  if (!kind || !tmdbKey()) return null;
  var q = { language: 'es-ES', sort_by: 'vote_average.desc', 'vote_count.gte': kind === 'movie' ? 300 : 150 }, ago = new Date();
  if (PLATFORMS[name]) { q.with_watch_providers = PLATFORMS[name]; q.watch_region = 'ES'; q.with_watch_monetization_types = 'flatrate'; q['vote_count.gte'] = 100; }
  else if (name === 'Novedades') { q[date + '.lte'] = ago.toISOString().slice(0, 10); ago.setMonth(ago.getMonth() - 6); q[date + '.gte'] = ago.toISOString().slice(0, 10); q['vote_count.gte'] = 50; }
  else if (['Populares', 'Destacadas', 'Por año'].indexOf(name) < 0) return null;
  if (year) { q[date + '.gte'] = year + '-01-01'; q[date + '.lte'] = year + '-12-31'; q['vote_count.gte'] = 100; }
  if (genre) { var g = sameGenre(genre, Object.keys(TMDB_GENRES[kind])); if (!g) return null; q.with_genres = TMDB_GENRES[kind][g]; }
  return { kind: kind, q: q };
}
function ratedPages(r) {
  var page = 0;
  return function () {
    return tmdb('discover/' + r.kind, Object.assign({}, r.q, { page: page + 1 })).then(function (x) {
      page++;
      return (x.results || []).filter(function (t) { return t.poster_path; }).map(function (t) { return { id: 'tmdb:' + t.id, type: r.kind, build: function () { return tmdbCard(t, r.kind); } }; });
    });
  };
}
function related(box, x, m) {
  var r = x.more; if (!r) return;
  var saga = h('div'), like = h('div'), here = { id: r.id, imdb: m.id }; add(box, saga, like);
  function similar(skip) {
    var seen = {}; seen[r.id] = 1; skip.forEach(function (t) { seen[t.id] = 1; });
    var l = r.like.filter(function (t) { if (!t.poster_path || seen[t.id]) return false; return (seen[t.id] = 1); }).slice(0, 20);
    if (l.length) add(like, relatedRow('También te puede gustar', l, r.kind, here));
  }
  if (!r.saga) return similar([]);
  tmdb('collection/' + r.saga, { language: 'es-ES' }).then(function (c) {
    var l = (c.parts || []).filter(function (t) { return t.poster_path; }).sort(function (a, b) { return (a.release_date || '9') < (b.release_date || '9') ? -1 : 1; });
    if (l.length > 1) add(saga, relatedRow('La saga, en orden', l, 'movie', here)); similar(l);
  }).catch(function () { similar([]); });
}

/* ---------- Colecciones ---------- */
// Cada película: [id de TMDB, id de IMDb, título, año, póster]. Las sagas van dentro de la app para que el menú salga al momento; las películas nuevas se buscan al abrir cada una.
var SAGAS = [{"id":"mcu","n":"Marvel","bg":"/mDfJG3LC3Dqb67AZ52x3Z0jU0uB.jpg","g":"vac","p":[[1726,"tt0371746","Iron Man","2008","/bFj7XRg5avQDvuvWaag3IttjEAw.jpg"],[1724,"tt0800080","El increíble Hulk","2008","/p4NYZXVtgKf6aiH65QzzkUVJcsd.jpg"],[10138,"tt1228705","Iron Man 2","2010","/ayyJVOV5I4MGjti7nIHC3mVCagR.jpg"],[10195,"tt0800369","Thor","2011","/qFAVW4XJaxhj7PcpiUI5hhO9bOX.jpg"],[1771,"tt0458339","Capitán América: El primer vengador","2011","/82ucHZ4ioVGiweT1XMl1mUZaodq.jpg"],[24428,"tt0848228","Los Vengadores","2012","/sO6jI49iJSaZOCsAV0Ta7QApTVZ.jpg"],[68721,"tt1300854","Iron Man 3","2013","/ky38H2S7bWVl46OtAH5kJv6pYAw.jpg"],[76338,"tt1981115","Thor: el mundo oscuro","2013","/gPAmH41VpK5UPaNhAiNJePzrL8z.jpg"],[100402,"tt1843866","Capitán América: El Soldado de Invierno","2014","/6QBRnyvJHD7slOlX6aukvMwcEu.jpg"],[118340,"tt2015381","Guardianes de la galaxia","2014","/lGR9yjcPctrIxNrnGBiXlEbM6nT.jpg"],[99861,"tt2395427","Vengadores: La era de Ultrón","2015","/71wSx6MQm8EbMNDi3vVaD8nD9SL.jpg"],[102899,"tt0478970","Ant-Man","2015","/zwuE28gSXlLFLgueqMe9b7xKy1f.jpg"],[271110,"tt3498820","Capitán América: Civil War","2016","/g6UTwUVFYWI8VPWo5GylnbZVhin.jpg"],[284052,"tt1211837","Doctor Strange","2016","/wJEZI3PWyMW7qcW6n9jyCh7Cclf.jpg"],[283995,"tt3896198","Guardianes de la galaxia Vol. 2","2017","/kdg6Y06jfq9FV7qknWNcKLYtBJn.jpg"],[315635,"tt2250912","Spider-Man: Homecoming","2017","/bRl6C6FwzTndk0MBGZZ68nRFlw3.jpg"],[284053,"tt3501632","Thor: Ragnarok","2017","/pGtkLdk4rnF2A3Yz2BHiTgRwMU4.jpg"],[284054,"tt1825683","Black Panther","2018","/lAPzezdc5E6DFnttJwCWXZ9A9C6.jpg"],[299536,"tt4154756","Vengadores: Infinity War","2018","/ksBQ4oHQDdJwND8H90ay8CbMihU.jpg"],[363088,"tt5095030","Ant-Man y la Avispa","2018","/bvYI6i9lQ3bsup9PgnMF3YYr8ZR.jpg"],[299537,"tt4154664","Capitana Marvel","2019","/5SPa7dZ85p54xa7E9tHRmfKq5ce.jpg"],[299534,"tt4154796","Vengadores: Endgame","2019","/br6krBFpaYmCSglLBWRuhui7tPc.jpg"],[429617,"tt6320628","Spider-Man: Lejos de Casa","2019","/o59zDVJDIehGcWZsMUGU5SN0V0D.jpg"],[497698,"tt3480822","Viuda Negra","2021","/oggEsESyLjVGD7jbIdBfa2hFUrx.jpg"],[566525,"tt9376612","Shang-Chi y la leyenda de los Diez Anillos","2021","/lE8Pet7FMzOFUBMToH7l7g1XAny.jpg"],[524434,"tt9032400","Eternals","2021","/bcCBq9N1EMo3daNIjWJ8kYvrQm6.jpg"],[634649,"tt10872600","Spider-Man: No Way Home","2021","/accAPImdjUwgNgocDNWXCGFEcvL.jpg"],[453395,"tt9419884","Doctor Strange en el multiverso de la locura","2022","/1w3MlLZPqr2Pm5loQ9h2gJwenMr.jpg"],[616037,"tt10648342","Thor: Love and Thunder","2022","/z9ajF6E39Hg2pXUofmUYgZHvdX.jpg"],[505642,"tt9114286","Black Panther: Wakanda Forever","2022","/mYpT2R7639KvKZ668uoQGS2QNFp.jpg"],[640146,"tt10954600","Ant-Man y la Avispa: Quantumanía","2023","/lKHy0ntGPdQeFwvNq8gK1D0anEr.jpg"],[447365,"tt6791350","Guardianes de la Galaxia: Volumen 3","2023","/6GkKzdNosVAL7UGgwTtCHSxLQ67.jpg"],[609681,"tt10676048","The Marvels","2023","/vpuuFM032yiX8tox4L84Wl9MGjG.jpg"],[533535,"tt6263850","Deadpool y Lobezno","2024","/9TFSqghEHrlBMRR63yTx80Orxva.jpg"],[822119,"tt14513804","Capitán América: Brave New World","2025","/j7QbUVvN9qY4ygqDKgWA9dnuEo0.jpg"],[986056,"tt20969586","Thunderbolts*","2025","/yDWU8YyFkPnlVY627QXPvct8bz9.jpg"],[617126,"tt10676052","Los Cuatro Fantásticos: Primeros pasos","2025","/ckfiXWGEMWrUP53cc6QyHijLlhl.jpg"],[969681,"tt22084616","Spider-Man: Brand New Day","2026","/tluwRNA7k0XfTtDkdLYKX1KOSCJ.jpg"],[1003596,"tt21357150","Vengadores: Doomsday","2026","/iubN6I1prMUt03JPw7N7W0FD8Em.jpg"]]},
{"id":"dc","n":"DC","bg":"/9WoLTsRgrupkvCgs3bhsl2EjLhs.jpg","g":"vaf","p":[[49521,"tt0770828","El hombre de acero","2013","/5JW44QGgpEWx4aWXM0uVSi2xtrI.jpg"],[209112,"tt2975590","Batman v Superman: El amanecer de la justicia","2016","/mS3t9puIjLKgoex82cu9d6G0835.jpg"],[297761,"tt1386697","Escuadrón suicida","2016","/9ymhU7NclJr29MpZnBQbJurYbuc.jpg"],[297762,"tt0451279","Wonder Woman","2017","/yjzHtHSAPDdRQejnTyFbifX2gef.jpg"],[141052,"tt0974015","Liga de la Justicia","2017","/wUWqnavD8iGZ5F4xXhWlrtEzKjV.jpg"],[297802,"tt1477834","Aquaman","2018","/yTzr6Nc4RcTXVw9SsWQNJdcjTz5.jpg"],[287947,"tt0448115","¡Shazam!","2019","/kIFthNFctw1ZYEIMer0dVnOln78.jpg"],[495764,"tt7713068","Aves de Presa y la fantabulosa emancipación de Harley Quinn","2020","/4GCqF17I2ST5M8iSkwh1jwqvi7F.jpg"],[464052,"tt7126948","Wonder Woman 1984","2020","/jIIjsExCEv6lsfQGHTXDPk3Q0M5.jpg"],[791373,"tt12361974","La Liga de la Justicia de Zack Snyder","2021","/wcIJgChypo0s6ILm9Dkr13rV5q0.jpg"],[436969,"tt6334354","El Escuadrón Suicida","2021","/fPJWlhXA2VXf4MlQ3JenVsz1iba.jpg"],[436270,"tt6443346","Black Adam","2022","/moDLTCdLx38kMhN53KOTw0LdWMh.jpg"],[594767,"tt10151854","¡Shazam! La furia de los dioses","2023","/xCxwaQeoIr4FcjlPgHfzog0x4B8.jpg"],[298618,"tt0439572","Flash","2023","/gNbZNuZ2fBferjJspfmvnskODGc.jpg"],[565770,"tt9362930","Blue Beetle","2023","/tf5Mqgoj1fFIeP7Ktfn8KGrYhup.jpg"],[572802,"tt9663764","Aquaman y el reino perdido","2023","/a0QwtpUNIKjOlNoOVmk7d2LFnQW.jpg"],[1061474,"tt5950044","Superman","2025","/fvUJb08yatV2b3NUSwuYdQKYoFd.jpg"],[1081003,"tt8814476","Supergirl","2026","/Ao9ucdnMaBhNt528Z5S4Wxovgnf.jpg"],[1400940,"tt34890576","Clayface","2026","/6ihSDJlBNcvoTWzSA0jonZyOXTs.jpg"]]},
{"id":"10","n":"Star Wars","bg":"/iY2ujEY2m68OTTlPFTiHub9joHS.jpg","g":"vac","p":[[11,"tt0076759","La guerra de las galaxias","1977","/4hOUzmButYUeON0prG3RpbqS7ag.jpg"],[1891,"tt0080684","El imperio contraataca","1980","/eU7KcNAOeZj9PBIcGUMSsuJz8qj.jpg"],[1892,"tt0086190","El retorno del Jedi","1983","/rKMmXzdm7eRgmlwYo7iq3klT7wJ.jpg"],[1893,"tt0120915","La guerra de las galaxias. Episodio I: La amenaza fantasma","1999","/4rjatbWmGGmu0DZs6WNpXaUWqWN.jpg"],[1894,"tt0121765","La guerra de las galaxias. Episodio II: El ataque de los clones","2002","/pwwBIUqVSWrCBuUAvbaNdf7VajF.jpg"],[1895,"tt0121766","La guerra de las galaxias. Episodio III: La venganza de los Sith","2005","/5dj0ERxM8NxoiWBdlY6TT9PJmKi.jpg"],[140607,"tt2488496","Star Wars: El despertar de la fuerza","2015","/vI86GLIkT5pP3ZfNs2EvmTrBLBm.jpg"],[330459,"tt3748528","Rogue One: Una historia de Star Wars","2016","/mAqgFQxaBaLkcQBRQf9YnAz9sNQ.jpg"],[181808,"tt2527336","Star Wars: Los últimos Jedi","2017","/7SNzh1fY3YJ8Y8MX93pZF5cJHaH.jpg"],[348350,"tt3778644","Han Solo: Una historia de Star Wars","2018","/zBKHsO4kCIZOT8hRlGagKDL8sSF.jpg"],[181812,"tt2527338","Star Wars: El ascenso de Skywalker","2019","/oeQxq6If4DcW6ADIYCF9SQwKov.jpg"]]},
{"id":"1241","n":"Harry Potter","bg":"/kmEsQL2vOTA0jnM28fXS45Ky8kX.jpg","g":"vf","p":[[671,"tt0241527","Harry Potter y la piedra filosofal","2001","/3MKK7vAJLtSkBTABMTjxf6TOCo3.jpg"],[672,"tt0295297","Harry Potter y la cámara secreta","2002","/3nvGqfZE3yrsqehpF107byUdUSq.jpg"],[673,"tt0304141","Harry Potter y el prisionero de Azkaban","2004","/oabaGVDN9pqLzMT6w5qMGdFawH5.jpg"],[674,"tt0330373","Harry Potter y el cáliz de fuego","2005","/5hrrncgY7GfRHz6JmnhPlvJUONe.jpg"],[675,"tt0373889","Harry Potter y la Orden del Fénix","2007","/vYUjcTKDXOHJOlilNK953m8zJww.jpg"],[767,"tt0417741","Harry Potter y el misterio del príncipe","2009","/tO0UGkNuQoxyXve0mvwtXP49NAO.jpg"],[12444,"tt0926084","Harry Potter y las Reliquias de la Muerte - Parte 1","2010","/w6wsYKdXERaXRdByPsI2O9rn20b.jpg"],[12445,"tt1201607","Harry Potter y las Reliquias de la Muerte - Parte 2","2011","/wjKy2wSlDiLLLIkM7tHnxsXG8Tp.jpg"]]},
{"id":"119","n":"El Señor de los Anillos","bg":"/bccR2CGTWVVSZAG0yqmy3DIvhTX.jpg","g":"vfa","p":[[120,"tt0120737","El señor de los anillos: La comunidad del anillo","2001","/9xtH1RmAzQ0rrMBNUMXstb2s3er.jpg"],[121,"tt0167261","El señor de los anillos: Las dos torres","2002","/up6gIHZlfEQZkHIfQwcOOaGOzOt.jpg"],[122,"tt0167260","El señor de los anillos: El retorno del rey","2003","/mWuFbQrXyLk2kMBKF9TUPtDwuPx.jpg"]]},
{"id":"121938","n":"El hobbit","bg":"/7wO7MSnP5UcwR2cTHdJFF1vP4Ie.jpg","g":"vfa","p":[[49051,"tt0903624","El hobbit: Un viaje inesperado","2012","/1id2xLxg750ojOWvGWeqPIxmOIF.jpg"],[57158,"tt1170358","El hobbit: La desolación de Smaug","2013","/1s8xZDmG5IkDU0m1LeW28YcwTRx.jpg"],[122917,"tt2310332","El hobbit: La batalla de los cinco ejércitos","2014","/6OiNSLcRKJsBLXwb6DEi6IQ0JFk.jpg"]]},
{"id":"645","n":"James Bond","bg":"/iMyzpZiBLoojAbWt1WfxfnHuf2P.jpg","g":"vas","p":[[646,"tt0055928","Agente 007 contra el Dr. No","1962","/51Sy8Uu8Qwz6WWeqY17zHqXZU5d.jpg"],[657,"tt0057076","Desde Rusia con amor","1963","/thl6AUDMzpY7ikEaZa1XEhHr3z.jpg"],[658,"tt0058150","James Bond contra Goldfinger","1964","/tA0AqFwuFvQCzLdBzEnIlK4RayX.jpg"],[660,"tt0059800","Operación Trueno","1965","/lKBdubreFeS8IizIEr7bFmCcKtG.jpg"],[667,"tt0062512","Sólo se vive dos veces","1967","/wMNRcC9NUaR1L5awvfLYGqcLkOq.jpg"],[668,"tt0064757","007 al servicio secreto de su Majestad","1969","/qQSbbvP2t3epZCcbo1v3hXqD0jt.jpg"],[681,"tt0066995","Diamantes para la eternidad","1971","/zV5qtjJws8jBA2QCOIJswvZw6b5.jpg"],[253,"tt0070328","Vive y deja morir","1973","/qBELm7q6mgRzmutILvWIxFd3Fhe.jpg"],[682,"tt0071807","El hombre de la pistola de oro","1974","/8EIjhHuUK3CdyGyLRMWXCYBtxUZ.jpg"],[691,"tt0076752","La espía que me amó","1977","/mbLDXDyPUPpjrL2jtc7jfwMN30B.jpg"],[698,"tt0079574","Moonraker","1979","/kyisfNtn0cmQA4e39H9VCa5CkN6.jpg"],[699,"tt0082398","Sólo para sus ojos","1981","/nrnqY3O3TEjiKYvCKv4aZf02wUv.jpg"],[700,"tt0086034","Octopussy","1983","/d09gjEZ7zGjimVCdkjZsrp3UWbJ.jpg"],[36670,"tt0086006","Nunca digas nunca jamás","1983","/iLfAIRwbd14HihotsomoVZbIt2K.jpg"],[707,"tt0090264","Panorama para matar","1985","/ygkLLN9sNMkkwRY6rtpljNCKcDw.jpg"],[708,"tt0093428","Alta tensión","1987","/gwJV5Vr4XbLWfPqYUTCJwTEhZUq.jpg"],[709,"tt0097742","Licencia para matar","1989","/NvPWZNgY2rsxGKcSAjjvbz577t.jpg"],[710,"tt0113189","Goldeneye","1995","/plvWFyL4tQXgWOae0P8A4hECWLD.jpg"],[714,"tt0120347","El mañana nunca muere","1997","/wTdoSzAbbV1OIRuWEtNyG4eujg7.jpg"],[36643,"tt0143145","El mundo nunca es suficiente","1999","/zOfcghObIuDXmiPyGzaRDXWrxWu.jpg"],[36669,"tt0246460","Muere otro día","2002","/tmpgo09w8qQ8rhbA3q22PYpJcmz.jpg"],[36557,"tt0381061","Casino Royale","2006","/qplE2N7QWTO6w7X8zW46X3cGUBZ.jpg"],[10764,"tt0830515","Quantum of Solace","2008","/zXkvsMkHbvFT9FMw7U9df0ZDuhb.jpg"],[37724,"tt1074638","Skyfall","2012","/lz5kTkm3az7Ww0uTLRvCGgudnaa.jpg"],[206647,"tt2379713","Spectre","2015","/8NCrCV6tR0Uafp8eVYiZbRsvrAv.jpg"],[370172,"tt2382320","Sin tiempo para morir","2021","/4yk2270JA6QpnN8xkuRsnPVXgdP.jpg"]]},
{"id":"87359","n":"Misión imposible","bg":"/mroWh717g0Ah2c0rrPGW6f3EWMM.jpg","g":"vas","p":[[954,"tt0117060","Misión imposible","1996","/xCpmxw3UUjv4PGzbIPOHeoKAV0l.jpg"],[955,"tt0120755","Misión imposible II","2000","/mskE3W88cjMRrnKQye8pjmJu3O1.jpg"],[956,"tt0317919","Misión imposible III","2006","/w61xBgFOfP8Z6uHKIKn1sl1TI8j.jpg"],[56292,"tt1229238","Misión imposible: Protocolo fantasma","2011","/y0hjsPyieqxcunEcAxb9mrrE09c.jpg"],[177677,"tt2381249","Misión imposible: Nación secreta","2015","/q5twcJdIx9Swtl7CyzfvgQckWVK.jpg"],[353081,"tt4912910","Misión: Imposible - Fallout","2018","/cUlWqDLEYMN3OWlOZ0U18WcIw5F.jpg"],[575264,"tt9603212","Misión: Imposible - Sentencia mortal parte uno","2023","/83sGKvCv2T2CulYbd40Aeduc7n2.jpg"],[575265,"tt9603208","Misión: Imposible - Sentencia final","2025","/mKK7cVNg4mQmKl0Qry9fvr5AqP7.jpg"]]},
{"id":"9485","n":"A todo gas","bg":"/z5A5W3WYJc3UVEWljSGwdjDgQ0j.jpg","g":"as","p":[[9799,"tt0232500","A todo gas","2001","/mrdf1KTSZxsPzqrrHSSCUV3CoU8.jpg"],[584,"tt0322259","2 Fast 2 Furious: A todo gas 2","2003","/kc4Je8r79biOhhNhsmxdxhjuYae.jpg"],[9615,"tt0463985","A todo gas: Tokyo Race","2006","/9FBbiTAfBkTLYbqVux9ycqed5vz.jpg"],[13804,"tt1013752","Fast & Furious: Aún más rápido","2009","/5Pf9sP5jmiwUToa1XAdTQQW4CjX.jpg"],[51497,"tt1596343","Fast & Furious 5","2011","/d7OwxVxXdkfUOwh5VvW6JpY0Ot9.jpg"],[82992,"tt1905041","Fast & Furious 6","2013","/pmPoNowqgVXmwPl7NgyQRsWmMhN.jpg"],[168259,"tt2820852","Fast & Furious 7","2015","/oweL9ZQxxfcXWdhtF5fqJyjOML3.jpg"],[337339,"tt4630562","Fast & Furious 8","2017","/5b1zDwWxoDG8p8aHoRYfzOd7Lvy.jpg"],[384018,"tt6806448","Fast & Furious: Hobbs & Shaw","2019","/e7B7TiPlLsrdHYMkfIHPCaqajmw.jpg"],[385128,"tt5433138","Fast & Furious 9","2021","/TX1T3c3CDBN0y8iDNvlQbtiA5Z.jpg"],[385687,"tt5433140","Fast & Furious X","2023","/3P9QvWVN02Etn4kYGC702WVoXEb.jpg"]]},
{"id":"328","n":"Jurassic Park","bg":"/njFixYzIxX8jsn6KMSEtAzi4avi.jpg","g":"vasc","p":[[329,"tt0107290","Jurassic Park (Parque Jurásico)","1993","/h831eszSFmEyr94WKcgscqPIRbh.jpg"],[330,"tt0119567","El mundo perdido: Jurassic Park","1997","/80pXV9DEd81rBGqmlPBLbvr6h9a.jpg"],[331,"tt0163025","Jurassic Park III (Parque Jurásico III)","2001","/5GM4Nqc79PFE3IOqNKwmOxAWkX1.jpg"],[135397,"tt0369610","Jurassic World","2015","/sOgfattHPWE5sWdVCGHQ08GEbaP.jpg"],[351286,"tt4881806","Jurassic World: El reino caído","2018","/yHa2I7qxZvZUASLHrIR8vQLmZ4B.jpg"],[507086,"tt8041270","Jurassic World: Dominion","2022","/sXeWfpT1EhG7f4uBouqraOhmouH.jpg"],[1234821,"tt31036941","Jurassic World: El renacer","2025","/2sbGd7kDhMicDkT097FR9a2JyGU.jpg"]]},
{"id":"295","n":"Piratas del Caribe","bg":"/wxgD3fB5lQ2sGJLog0rvXW049Pf.jpg","g":"vfa","p":[[22,"tt0325980","Piratas del Caribe: La maldición de la Perla Negra","2003","/bVG48kmXuLaZYgPfSCmhs6EYFbX.jpg"],[58,"tt0383574","Piratas del Caribe: El cofre del hombre muerto","2006","/7L7H6sHAt48EfwsqFaa0dw2NJhz.jpg"],[285,"tt0449088","Piratas del Caribe: En el fin del mundo","2007","/xHcUMez2b1QiMGQYCuQTAlqwDEe.jpg"],[1865,"tt1298650","Piratas del Caribe: En mareas misteriosas","2011","/2oOARbiV871kCC27FyKBmYwOM3G.jpg"],[166426,"tt1790809","Piratas del Caribe: La venganza de Salazar","2017","/AookkwjZfWdigGtaEwy5IfOnBku.jpg"]]},
{"id":"84","n":"Indiana Jones","bg":"/6kh59mZizZsttZPR0HAdXk6Ve2n.jpg","g":"va","p":[[85,"tt0082971","En busca del arca perdida","1981","/tECLVwLCMexSkls33RTCwedRZ6d.jpg"],[87,"tt0087469","Indiana Jones y el templo maldito","1984","/tLEaz41vKyKY7AgCTGgijLGWzbk.jpg"],[89,"tt0097576","Indiana Jones y la última cruzada","1989","/5h45gK147AAJpLLC7Cicr597urz.jpg"],[217,"tt0367882","Indiana Jones y el reino de la calavera de cristal","2008","/caC98g0VyWVztBStLu46rpKlbGw.jpg"],[335977,"tt1462764","Indiana Jones y el dial del destino","2023","/vb6NkmZbOtdNj4ZbmHwNsiyaHMc.jpg"]]},
{"id":"264","n":"Regreso al futuro","bg":"/c9C9Pg2QctyjZHRmS0P8rZg1OTA.jpg","g":"voc","p":[[105,"tt0088763","Regreso al Futuro","1985","/k3naCOK9ZQ5Mc7HhfHKN3zyray9.jpg"],[165,"tt0096874","Regreso al Futuro: Parte II","1989","/oTiQdzBOP5biNvzvrSPAvPxiSKH.jpg"],[196,"tt0099088","Regreso al Futuro: Parte III","1990","/c7vYpsBMKZ3AwhBlc7wwGGMPlRA.jpg"]]},
{"id":"120794","n":"Batman","bg":"/xyhrCEdB4XRkelfVsqXeUZ6rLHi.jpg","g":"a","p":[[268,"tt0096895","Batman","1989","/fpY5cNPIbKYpdBtukCMtBMMt1s3.jpg"],[364,"tt0103776","Batman vuelve","1992","/qbON1ExcSvU8HMKKEgLvMf3Gmmv.jpg"],[414,"tt0112462","Batman Forever","1995","/wg6BN76E9iIEtiawMJnCecY0zgY.jpg"],[415,"tt0118688","Batman y Robin","1997","/gJAvyXHdIjeKHS07Dlim7LETBEK.jpg"],[272,"tt0372784","Batman Begins","2005","/6yMWU1vWkOBbNRIwOxhetd2aHhO.jpg"],[155,"tt0468569","El caballero oscuro","2008","/8QDQExnfNFOtabLDKqfDQuHDsIg.jpg"],[49026,"tt1345836","El caballero oscuro: La leyenda renace","2012","/rrS7K8tXVFUBliIKWaRuSq65nWr.jpg"],[414906,"tt1877830","The Batman","2022","/kOD0qxiUmSg7M5LeHNWT6KffsNQ.jpg"]]},
{"id":"8537","n":"Superman","bg":"/la0EhOrgVAiY8sf3ILz3wgoaNXH.jpg","g":"vac","p":[[1924,"tt0078346","Superman","1978","/esDQ66ANmrYR87NxAoP5IpErqwa.jpg"],[8536,"tt0081573","Superman II. La aventura continúa","1980","/3ymtd76B8SkEcd51tQ1mzNf36s3.jpg"],[9531,"tt0086393","Superman III","1983","/d0s7bQpDXKVIeIj3HZZYTvJGCWv.jpg"],[11411,"tt0094074","Superman IV. En busca de la paz","1987","/b5ux5N1eyjrfn3Iq93Dy2yENTuF.jpg"],[1452,"tt0348150","Superman Returns","2006","/rtRlig4q4kUO1AzN7o7dzRIqzxI.jpg"],[49521,"tt0770828","El hombre de acero","2013","/5JW44QGgpEWx4aWXM0uVSi2xtrI.jpg"],[1061474,"tt5950044","Superman","2025","/fvUJb08yatV2b3NUSwuYdQKYoFd.jpg"]]},
{"id":"748","n":"X-Men","bg":"/ykVHlrE3aSvHYeIXOrWDsYZ18vv.jpg","g":"vac","p":[[36657,"tt0120903","X-Men","2000","/aF170xLGytZcC0xeSlSamImgIi4.jpg"],[36658,"tt0290334","X-Men II","2003","/bnZUa8bCq2uz56Jv6Clpcjtvw0V.jpg"],[36668,"tt0376994","X-Men III: La decisión final","2006","/6FnWDI3mKZhfWv7NznKUFlvSdo0.jpg"],[2080,"tt0458525","X-Men orígenes: Lobezno","2009","/k2wFS6LAYDjOdSAtRc1Ey7roB4G.jpg"],[49538,"tt1270798","X-Men: Primera Generación","2011","/6ED3G0lpBXRZtEDJD2xVYsqIwxI.jpg"],[76170,"tt1430132","Lobezno inmortal","2013","/xsdBlh5Rg673dRmIblDZchuicWi.jpg"],[127585,"tt1877832","X-Men: Días del futuro pasado","2014","/ggb9nmS5alJuA0ll0iU5YHiGbb0.jpg"],[246655,"tt3385516","X-Men: Apocalipsis","2016","/i5ET4lACwrb97sdPzmIThieasOk.jpg"],[263115,"tt3315342","Logan","2017","/d0ktjN9eKww26HhM8or8iUB1I68.jpg"],[320288,"tt6565702","X-Men: Fénix Oscura","2019","/rdByKDkfyVuVSrkllzxKYXiZmTd.jpg"]]},
{"id":"556","n":"Spider-Man","bg":"/waZqriYTuBE3WqXI3SDGi3kfDQE.jpg","g":"vac","p":[[557,"tt0145487","Spider-Man","2002","/2ufIbl01RhJ9QkSUxD0UjDakxvk.jpg"],[558,"tt0316654","Spider-Man 2","2004","/tGYrkVuskQKyRZ9WRS6wPTPBJpm.jpg"],[559,"tt0413300","Spider-Man 3","2007","/589rUff9Ai272uMudb9Dn7k88Oa.jpg"],[1930,"tt0948470","The Amazing Spider-Man","2012","/4cw1Vpp68ec518BHiS6gfa3yDoU.jpg"],[102382,"tt1872181","The Amazing Spider-Man 2: El Poder de Electro","2014","/A0K1rY3FCQGO5rSH0Ken9GareSA.jpg"],[315635,"tt2250912","Spider-Man: Homecoming","2017","/bRl6C6FwzTndk0MBGZZ68nRFlw3.jpg"],[324857,"tt4633694","Spider-Man: Un nuevo universo","2018","/xRMZikjAHNFebD1FLRqgDZeGV4a.jpg"],[429617,"tt6320628","Spider-Man: Lejos de Casa","2019","/o59zDVJDIehGcWZsMUGU5SN0V0D.jpg"],[634649,"tt10872600","Spider-Man: No Way Home","2021","/accAPImdjUwgNgocDNWXCGFEcvL.jpg"],[569094,"tt9362722","Spider-Man: Cruzando el Multiverso","2023","/37WcNMgNOMxdhT87MFl7tq7FM1.jpg"],[969681,"tt22084616","Spider-Man: Brand New Day","2026","/tluwRNA7k0XfTtDkdLYKX1KOSCJ.jpg"]]},
{"id":"448150","n":"Deadpool","bg":"/dTq7mGyAR5eAydR532feWfjJjzm.jpg","g":"vao","p":[[293660,"tt1431045","Deadpool","2016","/3TUYy0XvhPQBhrXJwRIaOoYFOBO.jpg"],[383498,"tt5463162","Deadpool 2","2018","/84NUrv5kuMUDDlOPqi97KGJMdLm.jpg"],[533535,"tt6263850","Deadpool y Lobezno","2024","/9TFSqghEHrlBMRR63yTx80Orxva.jpg"]]},
{"id":"558216","n":"Venom","bg":"/vq340s8DxA5Q209FT8PHA6CXYOx.jpg","g":"vac","p":[[335983,"tt1270797","Venom","2018","/yIzHw6az7SHEjxaVYy3hMd1Vyc.jpg"],[580489,"tt7097896","Venom: habrá matanza","2021","/2jVVDtDaeMxmcvrz2SNyhMcYtWc.jpg"],[912649,"tt16366836","Venom: El último baile","2024","/deCHAeP0QeW2v08I5Cz0jKcNmJ7.jpg"]]},
{"id":"2344","n":"Matrix","bg":"/bRm2DEgUiYciDw3myHuYFInD7la.jpg","g":"asc","p":[[603,"tt0133093","Matrix","1999","/8rT9kG2EYkZpJmYCuTJNnPDEube.jpg"],[604,"tt0234215","Matrix Reloaded","2003","/7IZk3Xp3HIpRJGXFYNvzmyRwDlt.jpg"],[605,"tt0242653","Matrix Revolutions","2003","/zi1UMF9jIM2JnQz0u2AyUw8QFZi.jpg"],[624860,"tt10838180","Matrix Resurrections","2021","/dLIwpCTf4QoW01pp85KP9jcfTpu.jpg"]]},
{"id":"528","n":"Terminator","bg":"/sCnBEw2Yu6foEjs4Xb4eMddYHRo.jpg","g":"asc","p":[[218,"tt0088247","Terminator","1984","/9KI49SBnwAOzGcMw1onIki7vd2.jpg"],[280,"tt0103064","Terminator 2: El juicio final","1991","/10xtoK2SFv6ADIeWxr3mcrjko72.jpg"],[296,"tt0181852","Terminator 3: La rebelión de las máquinas","2003","/ugVNhnnH3DKUZZ3JtzRkViIh4L9.jpg"],[534,"tt0438488","Terminator Salvation","2009","/kr7PbK7uGYyNyc4nvuqn6wvnQnu.jpg"],[87101,"tt1340138","Terminator Génesis","2015","/vky6H7mCBjSsg1GMGJtJpGUeVS1.jpg"],[290859,"tt6450804","Terminator: Destino oscuro","2019","/k7PuHoj2oE7nEHExwliF2FSXFnr.jpg"]]},
{"id":"8091","n":"Alien","bg":"/6X42JnSMdo3dPAswOHUuvebdTq7.jpg","g":"tc","p":[[348,"tt0078748","Alien: El octavo pasajero","1979","/pZ9cAe5FxexJjpCaeiETbXzz3Fs.jpg"],[679,"tt0090605","Aliens: El regreso","1986","/3QU9EP8BFLnTh6w9ycDSCvhqbRU.jpg"],[8077,"tt0103644","Alien III","1992","/i95rnANKzRZn9qolyXzSqhymiR1.jpg"],[8078,"tt0118583","Alien: Resurrección","1997","/6MLQ5ehGD3b8E0JZ9K2G4cZeFaI.jpg"],[70981,"tt1446714","Prometheus","2012","/wDVap4INWE33SPiAMcFUVlPDNIb.jpg"],[126889,"tt2316204","Alien: Covenant","2017","/245tgZ3mTHWs0NRiPSwPjKobKHf.jpg"],[945961,"tt18412256","Alien. Romulus","2024","/8PYqGSd8MOm5ce8io4qNSAiSExW.jpg"]]},
{"id":"399","n":"Depredador","bg":"/u1CTqTYRUVyLwlEd1z1VJrVBp0J.jpg","g":"asc","p":[[106,"tt0093773","Depredador","1987","/bzLLeqhNBNmO6WImHrrmLNyhMxi.jpg"],[169,"tt0100403","Depredador 2","1990","/92Lqy293CqAExYXlqDc456eYCWp.jpg"],[34851,"tt1424381","Predators","2010","/mYH9FtLUtaIgiGKrVqo82TklFIY.jpg"],[346910,"tt3829266","Predator","2018","/r6jghOfUGi5TNl9EbdOk5NtfkzQ.jpg"],[766507,"tt11866324","Predator: La presa","2022","/sNAMqQ9T7YnXnvUSufeWzaRgK6Y.jpg"],[1242898,"tt31227572","Predator: Badlands","2025","/8nCEJ5hFJt0h8FhXafHGhEhT8d7.jpg"]]},
{"id":"726871","n":"Dune","bg":"/ygVSGv86R0BTOKJIb8RQ1sFxs4q.jpg","g":"vc","p":[[438631,"tt1160419","Dune","2021","/v1UxeZJhhAK3Ual6IU4qU73t1hA.jpg"],[693134,"tt15239678","Dune: Parte dos","2024","/d5rQu142ojSvZ2T14xrFZyhxjP8.jpg"],[1170608,"tt31378509","Dune: Parte tres","2026","/uj4EuGmFNAc4CHBVEtRZ04MXzka.jpg"]]},
{"id":"87096","n":"Avatar","bg":"/4uwX70EzaWVcGUXMtXPoexlNAff.jpg","g":"vac","p":[[19995,"tt0499549","Avatar","2009","/t5T3LPbLLgP2OP6kloM9p2PXpJL.jpg"],[76600,"tt1630029","Avatar: El sentido del agua","2022","/ckeTumMS4G31UQ9NNkmtW2QhfMF.jpg"],[83533,"tt1757678","Avatar: Fuego y ceniza","2025","/iMjnP3eEbigNbjJy5uvcLtQXap1.jpg"]]},
{"id":"422837","n":"Blade Runner","bg":"/li3buIx57ph3RX5XlbpMzJPewZ0.jpg","g":"sc","p":[[78,"tt0083658","Blade Runner","1982","/pBA2J6iQMiP5Zd4ewMKdOWfq1HV.jpg"],[335984,"tt1856101","Blade Runner 2049","2017","/t2yrLw977p0rjv1we35zN9KZJBA.jpg"]]},
{"id":"8945","n":"Mad Max","bg":"/zI0q2ENcQOLECbe0gAEGlncVh2j.jpg","g":"vac","p":[[9659,"tt0079501","Mad Max. Salvajes de la autopista","1979","/vWa1DEwV5RbAOiuAm0WNXD3Aydw.jpg"],[8810,"tt0082694","Mad Max II. El guerrero de la carretera","1981","/udpVgRB3xz5ZN553apthn4TyT6G.jpg"],[9355,"tt0089530","Mad Max III. Más allá de la cúpula del trueno","1985","/u9gVwCajHkJpVAaVRau2xSOeHcl.jpg"],[76341,"tt1392190","Mad Max: Furia en la carretera","2015","/fnY0VRsb31A5RLVCBjuR6EFUlo2.jpg"],[786892,"tt12037194","Furiosa: De la saga Mad Max","2024","/tGHUlykWn9V2IIQ4ZaATIAq9VLB.jpg"]]},
{"id":"173710","n":"El planeta de los simios","bg":"/iMhm0g555HgQNIXAMvnlgOiW5Rz.jpg","g":"ac","p":[[871,"tt0063442","El planeta de los simios","1968","/pMLpuzyeXFsttiW0dHzJLH5FXyK.jpg"],[1685,"tt0065462","Regreso al planeta de los simios","1970","/wNh22vYIfd2Xr6zBoh8ZQGivt1L.jpg"],[1687,"tt0067065","Huida del planeta de los simios","1971","/mCbFub0UiNQi3SBSOjwGNLhEroc.jpg"],[1688,"tt0068408","La rebelión de los simios","1972","/J80xXgT6Mw8EiiQeHcEdJ4LfxC.jpg"],[1705,"tt0069768","La conquista del planeta de los simios","1973","/9kQ0wmBzoL4EZEF2jTft58AhBuv.jpg"],[869,"tt0133152","El planeta de los simios","2001","/rRvUkYCByrlVMy4GMME3iDAe6er.jpg"],[61791,"tt1318514","El origen del planeta de los simios","2011","/6TqjIMQV11NkHMuriprN3xNoN6o.jpg"],[119450,"tt2103281","El amanecer del planeta de los simios","2014","/mP5Wr0YkO3EDqc6vkvtdifi7KKI.jpg"],[281338,"tt3450958","La guerra del planeta de los simios","2017","/iAm7IAqfK6VL2h1yh9QbpcctaT.jpg"],[653346,"tt11389872","El reino del planeta de los simios","2024","/kkFn3KM47Qq4Wjhd8GuFfe3LX27.jpg"]]},
{"id":"115575","n":"Star Trek","bg":"/gWl5pN2FplE709aVtA4lakwsE6t.jpg","g":"vasc","p":[[152,"tt0079945","Star Trek","1979","/gzI6CLwtkGHUv9y4tptWwAREXTL.jpg"],[154,"tt0084726","Star Trek II. La ira de Khan","1982","/8k93s37Z87eKboyU4n3k32HCH65.jpg"],[157,"tt0088170","Star Trek III. En busca de Spock","1984","/mv29MhfQRHvWFeTg0VwOKvBQlKg.jpg"],[168,"tt0092007","Star Trek IV. Misión salvar la Tierra","1986","/vf47SrKxzFjoTl3ilcRkjKsGWW8.jpg"],[172,"tt0098382","Star Trek V. La última frontera","1989","/6AFpvYk8uxXoRkg6r47AWuLqJxo.jpg"],[174,"tt0102975","Star Trek VI. Aquel país desconocido","1991","/1zK7IbDR4PE9lZBL8js2RHqhUzF.jpg"],[193,"tt0111280","Star Trek. La próxima generación","1994","/jPq2exR55lDKbgNOK1EZYJe1G1S.jpg"],[199,"tt0117731","Star Trek VIII Primer Contacto","1996","/aNQTh7d0fprvLrOctHzvkUJq7YE.jpg"],[200,"tt0120844","Star Trek IX Insurreccion","1998","/mvBhWl93Cktgo5Xec31hQVKqMD1.jpg"],[201,"tt0253754","Star Trek X Nemesis","2002","/opmDF2sPIBCvTDbJWBtmhqUFXmi.jpg"],[13475,"tt0796366","Star Trek","2009","/axuw64XX2mWG0okoNCzjlGc4yVp.jpg"],[54138,"tt1408101","Star Trek II. En la oscuridad","2013","/7ncnBVignnCQ4vFNxiSLWDpFUcs.jpg"],[188927,"tt2660888","Star Trek III. Más allá","2016","/2yfbpstJY4Fan8DSfPFDl05jx9.jpg"]]},
{"id":"8650","n":"Transformers","bg":"/zvZBNNDWd5LcsIBpDhJyCB2MDT7.jpg","g":"vac","p":[[1858,"tt0418279","Transformers","2007","/qJum5ArxWCquaDmK0OXDKecRIeq.jpg"],[8373,"tt1055369","Transformers: La venganza de los caídos","2009","/qzEIlhHivIcpKhKVOkb61eBz2Mv.jpg"],[38356,"tt1399103","Transformers: El lado oscuro de la Luna","2011","/fMqXNNgzTaxalU1ve9KevpELiGe.jpg"],[91314,"tt2109248","Transformers: La era de la extinción","2014","/owqV5Qo2DMMomfB1fS6xYWv3yEh.jpg"],[335988,"tt3371366","Transformers: El último caballero","2017","/mXEBnMqFwTJCrddVhknCH9fq3fB.jpg"],[424783,"tt4701182","Bumblebee","2018","/dj5OCuRIGnRbYH1qq7ppP9T8YAm.jpg"],[667538,"tt5090568","Transformers: El despertar de las bestias","2023","/peIB7KBBrqW0JsCLQBt9ChEtZ7m.jpg"]]},
{"id":"535313","n":"Godzilla y Kong","bg":"/psZ5CETZoaq2VRnxk95HuxOnI5D.jpg","g":"vac","p":[[124905,"tt0831387","Godzilla","2014","/iBZhbCVhLpyxAfW1B8ePUxjScrx.jpg"],[293167,"tt3731562","Kong. La isla Calavera","2017","/myOdovPayRRitZDZSutI07eNANM.jpg"],[373571,"tt3741700","Godzilla: Rey de los Monstruos","2019","/yQ59NPwzHE2XlYwU2VwHF9Wb0IJ.jpg"],[399566,"tt5034838","Godzilla vs. Kong","2021","/yJTk4eqQd9Yo5REpFbTSOMkbSgn.jpg"],[823464,"tt14539740","Godzilla y Kong: El nuevo imperio","2024","/2YqZ6IyFk7menirwziJvfoVvSOh.jpg"]]},
{"id":"86055","n":"Men in Black","bg":"/xKz6YaOvmnIJQ3MYIpnaa7FBaAB.jpg","g":"aoc","p":[[607,"tt0119654","Hombres de negro","1997","/8HHIw2ZCyFp26EpZC8BW5jGP7kd.jpg"],[608,"tt0120912","Hombres de negro II","2002","/zX1Hi0j7Yn4jv2eDHyIMlHP8lDb.jpg"],[41154,"tt1409024","Men in Black 3","2012","/rcVJtZCGnp39obbDKYred2mT9sE.jpg"]]},
{"id":"2980","n":"Los Cazafantasmas","bg":"/guigdRPHN65fsgZHmvVvBOyiArf.jpg","g":"vfo","p":[[620,"tt0087332","Los Cazafantasmas","1984","/7eZUL4fvjVkmNPbD8IxQT4X9emt.jpg"],[2978,"tt0097428","Cazafantasmas II","1989","/tqFgvP61lOFegzsCiJOaeRfkogJ.jpg"],[425909,"tt4513678","Cazafantasmas: Más allá","2021","/1jy2R4irQMZEaHvGkKoyuaKJPJO.jpg"],[967847,"tt21235248","Cazafantasmas: Imperio helado","2024","/fIUqk6Pjo3uf5RiOGT19KQ53ekq.jpg"]]},
{"id":"495527","n":"Jumanji","bg":"/lk1rUYIZZ8yBIfkPhr0Llwdda28.jpg","g":"vfo","p":[[8844,"tt0113497","Jumanji","1995","/m67M2wXLKblJLuJlvF7qaGrGfCa.jpg"],[353486,"tt2283362","Jumanji: Bienvenidos a la jungla","2017","/1uQaSgtHyTN3r2fecL0mSs6geQO.jpg"],[512200,"tt7975244","Jumanji: Siguiente nivel","2019","/a8R5yw0vShsgHSjeikVcPdkaWAW.jpg"],[1260649,"tt26735127","Jumanji: Mundo abierto","2026","/bhR6ki6T9yfPkzxNAstM7ckWwOR.jpg"]]},
{"id":"1733","n":"La momia","bg":"/nm2pU4RJ2vR61vYh93QmqeMPpr1.jpg","g":"vfa","p":[[564,"tt0120616","La momia","1999","/aGRMxB5ve2nSKsq8ww6PyUwhWpP.jpg"],[1734,"tt0209163","El regreso de la momia","2001","/t6u4IhUnFE6Po9XQWKjFsl1dAwH.jpg"],[1735,"tt0859163","La momia. La tumba del emperador Dragón","2008","/fA2kcfvI47EN9kfE1pvICarWr8H.jpg"]]},
{"id":"85943","n":"Noche en el museo","bg":"/9YJLEgVVzEvGRJ0IzYf7RBnYx1k.jpg","g":"vfom","p":[[1593,"tt0477347","Noche en el museo","2006","/1Esw7HZUmHzDeJIZq4ZmTZrhunT.jpg"],[18360,"tt1078912","Noche en el museo 2","2009","/x34vN3zHtKevAzr4APPkqxbLJTu.jpg"],[181533,"tt2692250","Noche en el museo: El secreto del faraón","2014","/5ljVIkHGMhQGx7YQKZLKBFn7DfD.jpg"]]},
{"id":"435259","n":"Animales fantásticos","bg":"/oTAuBBcUiUBNKxurftOmEAoye0a.jpg","g":"vf","p":[[259316,"tt3183660","Animales fantásticos y dónde encontrarlos","2016","/wduJFXlHQTIw1TBf6kTO3bHf2VN.jpg"],[338952,"tt4123430","Animales fantásticos II. Los crímenes de Grindelwald","2018","/p4BabO5lvfXnIsVIBLDpN2wLORz.jpg"],[338953,"tt4123432","Animales fantásticos III. Los secretos de Dumbledore","2022","/yOeuJdwag4bAlnvgrdweRoiuXGC.jpg"]]},
{"id":"420","n":"Las crónicas de Narnia","bg":"/ojjzZUQlqKTsN1T7s5OAVZSjYMH.jpg","g":"vfm","p":[[411,"tt0363771","Las crónicas de Narnia: El león, la bruja y el armario","2005","/5WNqb7C6EX5r752mKjnfzxGvWui.jpg"],[2454,"tt0499448","Las crónicas de Narnia: El príncipe Caspian","2008","/5DjVX6Nqa6zvvY8AWpBxIuftLhw.jpg"],[10140,"tt0980970","Las crónicas de Narnia: La travesía del viajero del alba","2010","/i1VNVBUkai81eRQTS16zXllnN52.jpg"]]},
{"id":"131635","n":"Los juegos del hambre","bg":"/Ipp7cegtub4t0mu7xaKLQkYoGc.jpg","g":"vac","p":[[70160,"tt1392170","Los Juegos del Hambre","2012","/nmwpp0ykPbddqGW8WmOdBEYFImC.jpg"],[101299,"tt1951264","Los Juegos del Hambre: En llamas","2013","/oxnKI1qiHz7xC0mNthC7dSqTcot.jpg"],[131631,"tt1951265","Los Juegos del Hambre: Sinsajo - Parte 1","2014","/wfLsciidZamFPeOb4FD8ywk1Q9c.jpg"],[131634,"tt1951266","Los Juegos del Hambre: Sinsajo - Parte 2","2015","/3qQPBc7JVGXJGo0Av5jrqndcdTm.jpg"],[695721,"tt10545296","Los Juegos del Hambre: Balada de pájaros cantores y serpientes","2023","/2vIK81ikjvdewSLmrwIg7AMoJIv.jpg"]]},
{"id":"33514","n":"Crepúsculo","bg":"/3be0BffeZTyMbj4Ndzo6Y877SBQ.jpg","g":"vf","p":[[8966,"tt1099212","Crepúsculo","2008","/40ollvfwHaVF85lkkg522SIl3Qc.jpg"],[18239,"tt1259571","La saga Crepúsculo: Luna nueva","2009","/l5lF8VHTO5QKObAKE3Wp2QQfGZJ.jpg"],[24021,"tt1325004","La saga Crepúsculo: Eclipse","2010","/yjfrg4H8sCst4Z5gAW0Asn7506T.jpg"],[50619,"tt1324999","La saga Crepúsculo: Amanecer - Parte 1","2011","/27WlKKz9f3vMr6JvSf0LDBVdtaZ.jpg"],[50620,"tt1673434","La saga Crepúsculo: Amanecer - Parte 2","2012","/pPB3rQx0oBOmj5CHZxLWgexo5nS.jpg"]]},
{"id":"283579","n":"Divergente","bg":"/51XPQ6WXQDRUu9YoujqSc10OQp2.jpg","g":"vac","p":[[157350,"tt1840309","Divergente","2014","/ngZAyR0qlTjcQ2IxONBQ3krxNDm.jpg"],[262500,"tt2908446","La serie Divergente: Insurgente","2015","/auUoVDnrPTtfn9zqQ5KKUvjwRZN.jpg"],[262504,"tt3410834","La serie Divergente: Leal","2016","/mrzK6fJY6sCNjBdD3JY1AHGQWKS.jpg"]]},
{"id":"295130","n":"El corredor del laberinto","bg":"/9BX8MUXmOa9i7oyTMx9OmbzkLev.jpg","g":"vasc","p":[[198663,"tt1790864","El corredor del laberinto","2014","/egKi4jZKKVZzR8NaaNjEwMpEgHs.jpg"],[294254,"tt4046784","El corredor del laberinto: Las pruebas","2015","/43K7XwlFzO5PGdNMFY5s36jXdWo.jpg"],[336843,"tt4500922","El corredor del laberinto: La cura mortal","2018","/kuZOnvzplxPVh71t827F19zY5Ab.jpg"]]},
{"id":"404609","n":"John Wick","bg":"/fSwYa5q2xRkBoOOjueLpkLf3N1m.jpg","g":"as","p":[[245891,"tt2911666","John Wick","2014","/3sKWhzWiL9xPMOhDO7l6R3y5sNL.jpg"],[324552,"tt4425200","John Wick: Pacto de sangre","2017","/yIa04BbZMO4pIZ1cvnYB4cZVakd.jpg"],[458156,"tt6146586","John Wick: Capítulo 3 - Parabellum","2019","/aKw7oqYdfn4pkKYvp18Gd1YhK6m.jpg"],[603692,"tt10366206","John Wick 4","2023","/mj2Z9HnRSIEk3n7yVPoOY4Uzzfh.jpg"]]},
{"id":"31562","n":"Bourne","bg":"/vA5xMglyZv7yzDTj1qUTU4OvelV.jpg","g":"as","p":[[2501,"tt0258463","The Bourne Identity: El caso Bourne","2002","/c346jzMOGmE9ugyEr5WWaVaqA2R.jpg"],[2502,"tt0372183","El mito de Bourne","2004","/kTFFwQHdaTUb5MJmB8KBGO7lh7N.jpg"],[2503,"tt0440963","El ultimátum de Bourne","2007","/1OIp3IY2KZO6DehQ29gDW5RRgqs.jpg"],[49040,"tt1194173","El Legado de Bourne","2012","/pWVaLBdcVrTqSTBKIJLinmuxRso.jpg"],[324668,"tt4196776","Jason Bourne","2016","/jv58uIvzudh2MiBW7VERz9552me.jpg"]]},
{"id":"1570","n":"La jungla de cristal","bg":"/nKShbIW0wJnSbl3t8uPje0QhTb7.jpg","g":"as","p":[[562,"tt0095016","Jungla de cristal","1988","/m54tK4wKjc1w2dp7QInG0munGao.jpg"],[1573,"tt0099423","La jungla 2: Alerta roja","1990","/19PBdteqhLAgN6rZUDIU0Ka6qLH.jpg"],[1572,"tt0112864","Jungla de cristal: la venganza","1995","/uLVcPispwVVa5LMpAWwQngFcm8.jpg"],[1571,"tt0337978","La jungla 4.0","2007","/8jC7C4dAohb2CdWrEmAPyeTMT3f.jpg"],[47964,"tt1606378","La jungla de cristal. Un buen día para morir","2013","/kBxvKk4COFo78sUgHzhbE5n8hMo.jpg"]]},
{"id":"945","n":"Arma letal","bg":"/jSslTHuJS86fp4SVJKP9oBhE4s6.jpg","g":"as","p":[[941,"tt0093409","Arma letal","1987","/bOmKVohi6yjxBnoP7XvX6tpXR56.jpg"],[942,"tt0097733","Arma letal 2","1989","/60lsR1XuNjmA676sXUJtmEgiY4X.jpg"],[943,"tt0104714","Arma letal 3","1992","/6AYVXfpC4tE7pYNpa6Zf6wKu6f2.jpg"],[944,"tt0122151","Arma letal 4","1998","/fXlPJpyxlbFRz0WXhQDoFdYBfXq.jpg"]]},
{"id":"5039","n":"Rambo","bg":"/ecvVwlK75evrAlsEE96V14KN6MN.jpg","g":"asb","p":[[1368,"tt0083944","Acorralado","1982","/sYHRcd9p3rV3t3w8MHGaA7wdIBl.jpg"],[1369,"tt0089880","Rambo: Acorralado Parte II","1985","/dUWHNWzrmCSTIj9zdI5b3HeO0o5.jpg"],[1370,"tt0095956","Rambo III","1988","/dx1F5O8K3KaZnkfSmGMEQ6K8iGG.jpg"],[7555,"tt0462499","John Rambo","2008","/qp9Q0JeHQ6JShQPm6KA8euYhWLF.jpg"],[522938,"tt1206885","Rambo: Last Blood","2019","/kG3pY61LWGAzcaSne12CGEeRvtg.jpg"]]},
{"id":"1575","n":"Rocky","bg":"/yaXXemxz3ePNSrqNtc4ZAbuxJRv.jpg","g":"","p":[[1366,"tt0075148","Rocky","1976","/plEcTh9zpi7I4E7AcmmxtrIsBTp.jpg"],[1367,"tt0079817","Rocky II","1979","/suMFuSLumxXfurDUnkPOmPOkHiz.jpg"],[1371,"tt0084602","Rocky III","1982","/5Mn0xgB8w9mi2Ifo7WdS8aSgA7V.jpg"],[1374,"tt0089927","Rocky IV","1985","/2MHUit4H6OK5adcOjnCN6suCKOl.jpg"],[1375,"tt0100507","Rocky V","1990","/tevHaVxtrMTaUi8f3YjLWYSSY8A.jpg"],[1246,"tt0479143","Rocky Balboa","2006","/8oN30JAimKk2LcLOusSYpGvMPgG.jpg"]]},
{"id":"553717","n":"Creed","bg":"/2hscwDISGOGGcHgn2ttogcnlWvl.jpg","g":"","p":[[312221,"tt3076658","Creed. La leyenda de Rocky","2015","/bDFnBBeXt9uBUcLNDGXsbEgU61t.jpg"],[480530,"tt6343314","Creed II: La leyenda de Rocky","2018","/aa7mKFYUFQIq6Y68snpKFJrSEW9.jpg"],[677179,"tt11145118","Creed III","2023","/fcFMd3HdyX7r5gtFwVnn2qr5Yhq.jpg"]]},
{"id":"126125","n":"Los mercenarios","bg":"/bNMIrbzIIkGfkdNbMrCUuVYZGNp.jpg","g":"vas","p":[[27578,"tt1320253","Los mercenarios","2010","/qiKXe4xbXnXdrhQXmXpZwG4Qlkv.jpg"],[76163,"tt1764651","Los mercenarios 2","2012","/nnx0puR1AvuYH4iAg0WHH1QcYzE.jpg"],[138103,"tt2333784","Los mercenarios 3","2014","/sQbQo0BcCRWdw7vgwyK3ZdCraJ0.jpg"],[299054,"tt3291150","Los mercenarios 4","2023","/2qxRrkayxSYiib4JCYRM3sasQe0.jpg"]]},
{"id":"135483","n":"Venganza","bg":"/kv2zhXfePOrk5fKrkYn38MoBCUg.jpg","g":"as","p":[[8681,"tt0936501","Venganza","2008","/fO9HTzeL7sd346tybTfbd99Nv3R.jpg"],[82675,"tt1397280","Venganza: Conexión Estambul","2012","/2RQkFjXnqLxc6F8H4VsitxvSyuk.jpg"],[260346,"tt2446042","V3nganza","2014","/hCffcXqpH002rvSFt8AUnIC376s.jpg"]]},
{"id":"523855","n":"The Equalizer","bg":"/wac5llYhh0lC24yNWljrcOe4sR9.jpg","g":"as","p":[[156022,"tt0455944","The Equalizer","2014","/wNKqSUg2lGAFaoingqmPJ05Qft5.jpg"],[345887,"tt3766354","The Equalizer II","2018","/bzOMMHrMqvRSLlmsXIlbTJT8vFj.jpg"],[926393,"tt17024450","The Equalizer 3","2023","/eJKmexmCLwuxOxlAURSMnBVkfmY.jpg"]]},
{"id":"391860","n":"Kingsman","bg":"/i8SLS8XFbjiUheIObBxZDvk0MtJ.jpg","g":"ao","p":[[207703,"tt2802144","Kingsman: Servicio secreto","2015","/2RNABhJ8sTfenTz84ADVUbPllxq.jpg"],[343668,"tt4649466","Kingsman: El círculo de oro","2017","/d0tCSswCeMBzaDsyXc82qfDDvPD.jpg"],[476669,"tt6856242","The King's Man: La primera misión","2021","/3vBuTxmO4fqbZiZe8i9cqmfiUh6.jpg"]]},
{"id":"531330","n":"Top Gun","bg":"/10PdtglnvJM2bAv5qeyezzrgUTH.jpg","g":"a","p":[[744,"tt0092099","Top Gun: Ídolos del aire","1986","/W8QUPhiBOCdj2urJDzc2D9xdQb.jpg"],[361743,"tt1745960","Top Gun: Maverick","2022","/AlWpEpQq0RgZIXVHAHZtFhEvRgd.jpg"]]},
{"id":"230","n":"El padrino","bg":"/28eqCQ51SuLfkbzhQE7jCmTfYfy.jpg","g":"","p":[[238,"tt0068646","El padrino","1972","/5HlLUsmsv60cZVTzVns9ICZD6zU.jpg"],[240,"tt0071562","El padrino II","1974","/mbry0W5PRylSUHsYzdiY2FSJwze.jpg"],[242,"tt0099674","El padrino III","1990","/l2D8Gzuzw8hN41UthdqM9Osu9I3.jpg"]]},
{"id":"304","n":"Ocean's","bg":"/7WUSrq8DqSkVgv1vmhBvav5bPoB.jpg","g":"s","p":[[161,"tt0240772","Ocean's Eleven. Hagan juego","2001","/rDWIeM3bOOxh0uP9wd9baGOtx2p.jpg"],[163,"tt0349903","Ocean's Twelve","2004","/guLJDVIqumv9C4iEpuuzqZIhEi1.jpg"],[298,"tt0496806","Ocean's Thirteen","2007","/3iczTMycAI1YXKOKFsBdcV1Ys7U.jpg"]]},
{"id":"102322","n":"Sherlock Holmes","bg":"/ub7gaxUghGF0r4INAy0Upx9gMCa.jpg","g":"va","p":[[10528,"tt0988045","Sherlock Holmes","2009","/gf4eNEw79XVbKYDBEQKgWPezQNY.jpg"],[58574,"tt1515091","Sherlock Holmes: Juego de sombras","2011","/cDu2Ti4uwF1yq6jgjsybe7UzZDI.jpg"]]},
{"id":"722971","n":"Puñales por la espalda","bg":"/G7qYINSq5xyDd0I0zn3DpAssA0.jpg","g":"o","p":[[546554,"tt8946378","Puñales por la espalda","2019","/7scJ3fVmwdSpGG87wvxH3kk0RPc.jpg"],[661374,"tt11564570","Puñales por la espalda: El misterio de Glass Onion","2022","/yXGsWQURm614onIpb3iBcp1iLz8.jpg"],[812583,"tt14364480","Puñales por la espalda III. De entre los muertos","2025","/trGWfaYTkzkalkosXfxidpLum50.jpg"]]},
{"id":"10194","n":"Toy Story","bg":"/hApclyB9NEZEQujAVajzi5iWE4a.jpg","g":"vnom","p":[[862,"tt0114709","Toy Story","1995","/jvn7wy3RSNEXnFSXLpH2of2LcV6.jpg"],[863,"tt0120363","Toy Story 2: Los juguetes vuelven a la carga","1999","/8OTDKkJv2jXg5ZHKazFxBAttKkR.jpg"],[10193,"tt0435761","Toy Story 3","2010","/yBSISwqix2z0JiwIrM3r6fiI6Cm.jpg"],[301528,"tt1979376","Toy Story 4","2019","/yF1vPDuHVrAUMX5dy1tVMbAjkEL.jpg"],[1084244,"tt29355505","Toy Story 5","2026","/pTjZfbFVWUIwUM5OzX3LVh84ejU.jpg"]]},
{"id":"2150","n":"Shrek","bg":"/lhsd1zCsq5UquvcNalmhuddV3tI.jpg","g":"vfnom","p":[[808,"tt0126029","Shrek","2001","/jTQONM7jt1yv2lL972TtmWO0UIZ.jpg"],[809,"tt0298148","Shrek 2","2004","/jiSR2MpwC0cSR12D27iXlRVqxbD.jpg"],[810,"tt0413267","Shrek tercero","2007","/7sTwtmVPTX77CFOUXdwAM7lKtKL.jpg"],[10192,"tt0892791","Shrek, felices para siempre","2010","/11K03KebrdD8nUlGFJX3rSL3KHK.jpg"],[417859,"tt0448694","El Gato con Botas","2011","/fAlBIEtnEdySbpPnrQL54vW1p8s.jpg"],[315162,"tt3915174","El Gato con Botas: El último deseo","2022","/b5Jb7GoQaqIXy4VEdnQa0UrQZI.jpg"]]},
{"id":"86066","n":"Gru y los Minions","bg":"/37xamYKRUGCRux532lKcZdVGYuR.jpg","g":"nocm","p":[[20352,"tt1323594","Gru Mi villano favorito","2010","/AsaaPLSfisdFDeasEd9r0GiZVss.jpg"],[93456,"tt1690953","Gru 2. Mi villano favorito","2013","/hhksXOBVJ6Mu2BwAFgPJwZxNisd.jpg"],[211672,"tt2293640","Los minions","2015","/nmqLwaTfgyWLQWbYd82w159cAqJ.jpg"],[324852,"tt3469046","Gru 3. Mi villano favorito","2017","/mz3zTmsnySgFWGc3ZsBbCQbalut.jpg"],[438148,"tt5113044","Minions: El origen de Gru","2022","/fzwG3cukayxKpCK0lqS1jkSBqJk.jpg"],[519182,"tt7510222","Gru 4. Mi villano favorito","2024","/b6JX0fBne5yPFNBtdp4Imi3CpiE.jpg"]]},
{"id":"8354","n":"Ice Age","bg":"/2aMEn3wawIXva2xFFlQ2NClLEeW.jpg","g":"vnom","p":[[425,"tt0268380","Ice Age: La edad de hielo","2002","/yzz9kZPeNtJLd3LxgbO6fBxNxez.jpg"],[950,"tt0438097","Ice Age 2: El deshielo","2006","/wnBEdWq5gplaAgTmYFg4cq89mWi.jpg"],[8355,"tt1080016","Ice Age 3: El origen de los dinosaurios","2009","/zufHIdp8szvgkt8VCnJEF2fo1tN.jpg"],[57800,"tt1667889","Ice Age 4: La formación de los continentes","2012","/qYiZOCXkOYtYfolUUdJKoZ8xPsL.jpg"],[278154,"tt3416828","Ice Age: El gran cataclismo","2016","/vgxlqI40AUXmpBzcwlLsYZI5EcR.jpg"],[774825,"tt13634480","Ice Age: Las aventuras de Buck","2022","/iDah4ZcDX3F316LcLlmNNAzsRqF.jpg"]]},
{"id":"89137","n":"Cómo entrenar a tu dragón","bg":"/mvcfPkOvgDJG2lEAxTz0NKqoQLo.jpg","g":"vfnm","p":[[10191,"tt0892769","Cómo entrenar a tu dragón","2010","/vUF9bN3pT99IgdRMSInG0YSqPCN.jpg"],[82702,"tt1646971","Cómo entrenar a tu dragón 2","2014","/bXcRw7FL8QzUZOvY2fZdwDv5ymQ.jpg"],[166428,"tt2386490","Cómo entrenar a tu dragón 3","2019","/rhnoAReqO3Xoe6GbJhT3409lnq8.jpg"]]},
{"id":"77816","n":"Kung Fu Panda","bg":"/2nbtv33hEk2CTnuMhTGZgsFdi3K.jpg","g":"vnaom","p":[[9502,"tt0441773","Kung Fu Panda","2008","/zcORJ8s9zsBjvKxP0k4FASQSjpf.jpg"],[49444,"tt1302011","Kung Fu Panda 2","2011","/aNji9U9SPTecmoqGippQUBEyouy.jpg"],[140300,"tt2267968","Kung Fu Panda 3","2016","/t11f8palNbICK9Ip5QLrUfhLJYq.jpg"],[1011985,"tt21692408","Kung Fu Panda 4","2024","/r7QvqB1cDRUb2VmIFfkxgjUHYL4.jpg"]]},
{"id":"14740","n":"Madagascar","bg":"/lzTIAbvMeGWB7PUrmBZXulGA28M.jpg","g":"vnom","p":[[953,"tt0351283","Madagascar","2005","/zrV5GnfCcLWzyjrFgYTpjQPRMfl.jpg"],[10527,"tt0479952","Madagascar 2","2008","/zYbvSjajQrb2jU9rUo5Mt06stPd.jpg"],[80321,"tt1277953","Madagascar 3: De marcha por Europa","2012","/8fKTIecTVNURB6CRFjYMypggRL2.jpg"]]},
{"id":"87118","n":"Cars","bg":"/A8DqaTGwZ8iCEjWMNRsZumzfKLw.jpg","g":"vnom","p":[[920,"tt0317219","Cars","2006","/soLYOeawNEGmOA62VhxskPDDvsL.jpg"],[49013,"tt1216475","Cars 2","2011","/okIz1HyxeVOMzYwwHUjH2pHi74I.jpg"],[260514,"tt3606752","Cars 3","2017","/4tp9W3QAbQcpanBtBceZtHD10UT.jpg"]]},
{"id":"468222","n":"Los Increíbles","bg":"/6oi6V1O9MJRNnfV8E9JMntmFqBD.jpg","g":"vnam","p":[[9806,"tt0317705","Los Increíbles","2004","/al1jusd4T7JPatZlj4BuYkDDOzr.jpg"],[260513,"tt3606756","Los Increíbles 2","2018","/bJjc0217DuipdwJ0wyi3I4j6soR.jpg"]]},
{"id":"137696","n":"Monstruos, S.A.","bg":"/x4Mq7gDRhbqDjw4SkemLvd1yzF3.jpg","g":"fnom","p":[[585,"tt0198781","Monstruos, S.A.","2001","/g3SgHEb5ej2MioGfYLrZVshF909.jpg"],[62211,"tt1453405","Monstruos University","2013","/jbqWAQOFo1LZTIG6rzlRFkZlIH5.jpg"]]},
{"id":"137697","n":"Buscando a Nemo","bg":"/yzqaKAhglTrkeOfuIXYYArf0WnA.jpg","g":"vnom","p":[[12,"tt0266543","Buscando a Nemo","2003","/jPhak722pNGxQIXSEfeWIUqBrO5.jpg"],[127380,"tt2277860","Buscando a Dory","2016","/wXBwo2DxTm6wZ8Cbu02t9kzzoK4.jpg"]]},
{"id":"386382","n":"Frozen","bg":"/s3vdRkK7KZFUDC8HEJo2GRKyVhW.jpg","g":"vfnom","p":[[109445,"tt2294629","Frozen: El reino del hielo","2013","/sGNuWC4BwqOB4l0tkbKwLy70tXC.jpg"],[330457,"tt4520988","Frozen 2","2019","/jnFCk7qGGWop2DgfnJXeKLZFuBq.jpg"]]},
{"id":"1022790","n":"Del revés","bg":"/7hYG0v6BEErqqwnU7vWJjWgYJJp.jpg","g":"vnom","p":[[150540,"tt2096673","Del revés (Inside Out)","2015","/sG3bHZWCMOZwhUq71WbPG9Vrrwc.jpg"],[1022789,"tt22022452","Del revés 2 (Inside Out 2)","2024","/lE3DCRI7bQgHSiIuEPcFiXpiuGV.jpg"]]},
{"id":"1084247","n":"Zootrópolis","bg":"/uYQHCOzdCZTK1Q99KIekQqf7ESM.jpg","g":"vnom","p":[[269149,"tt2948356","Zootrópolis","2016","/4zIlT48TgNLuJpUtFOkFITHoCQE.jpg"],[1084242,"tt26443597","Zootrópolis 2","2025","/4fRdfQPjHiuDSkzaxFAV44k7Iem.jpg"]]},
{"id":"185103","n":"Hotel Transilvania","bg":"/5MJt6g7k9gADQH4xHn5mOEMa3Vr.jpg","g":"fnom","p":[[76492,"tt0837562","Hotel Transilvania","2012","/zvWlwBGQWuJ0wog65q1uS37BApC.jpg"],[159824,"tt2510894","Hotel Transilvania 2","2015","/ndYVcm1k3h81MRDhzZCI4SxDzGp.jpg"],[400155,"tt5220122","Hotel Transilvania 3: Unas vacaciones monstruosas","2018","/p5eBnMRoFWjSua4DYdiKjmHP3H5.jpg"],[585083,"tt9848626","Hotel Transilvania: Transformanía","2022","/xNF8AxJc966FWk4SYqXxGHaZLHZ.jpg"]]},
{"id":"492969","n":"Tadeo Jones","bg":"/9iTuTyvEu9TnbbPTVmuswPwZrP.jpg","g":"vnom","p":[[121734,"tt1764625","Las aventuras de Tadeo Jones","2012","/hnJUhmknSFTmgA2pZHwId8ahBvq.jpg"],[452773,"tt3896102","Tadeo Jones 2: El secreto del rey Midas","2017","/zsaGcfQcGuRmSHfvQEbjj4gR9jP.jpg"],[676701,"tt14941698","Tadeo Jones 3: La Tabla Esmeralda","2022","/sK5e1HbxVbvzUuobpVWtaItRSSJ.jpg"],[1187326,"tt36164852","Tadeo Jones y la lámpara maravillosa","2026","/h1o41jo5iNvuyQLw5m1ZWGXJ9bj.jpg"]]},
{"id":"720879","n":"Sonic","bg":"/gn1rdDig7jFPpR8tu3vIXm82E9z.jpg","g":"aocm","p":[[454626,"tt3794354","Sonic: La película","2020","/rK25c71fYVi0Bv7RrTChK7NAQjC.jpg"],[675353,"tt12412888","Sonic 2: La película","2022","/sJiHVM0A3OXDVxl4Z6a7ihMPHfm.jpg"],[939243,"tt18259086","Sonic 3: La película","2024","/3aDWCRXLYOCuxjrjiPfLd79tcI6.jpg"]]},
{"id":"9888","n":"Solo en casa","bg":"/tpmfRWL1ecFxFOOeqvp6hDf41ac.jpg","g":"om","p":[[771,"tt0099785","Solo en casa","1990","/rjc2a9N5pro1xGsSvvnJ1JDXRGm.jpg"],[772,"tt0104431","Solo en casa 2: Perdido en Nueva York","1992","/7sdiRUyc0ANHJptPhsgb1KL6hoq.jpg"],[9714,"tt0119303","Solo en casa 3","1997","/720eeviFT6G8SStX2lEgFsYzqAp.jpg"],[12536,"tt0329200","Solo en casa 4","2002","/nTSfm7WFA49EmK2KDPZVE7UOnHi.jpg"]]},
{"id":"669836","n":"Padre no hay más que uno","bg":"/49Cx3OO7mWdySVNXUmfaG4wPlxC.jpg","g":"om","p":[[587272,"tt9427166","Padre no hay más que uno","2019","/eDLO2nr5xhjOfxDAj3gQao495kw.jpg"],[668742,"tt11506284","Padre no hay más que uno 2: la llegada de la suegra","2020","/7MjODwcPV5tAEa1zlje9N4gReGS.jpg"],[975120,"tt16452664","Padre no hay más que uno 3","2022","/k2v9xSPtiyxCNxaRGtj7COwdgG3.jpg"],[1030076,"tt29871729","Padre no hay más que uno 4: Campanas de boda","2024","/hTMvGolGJLF0GQ7mlwNjbXpsPZ.jpg"],[1328913,"tt34987195","Padre no hay más que uno 5: Nido repleto","2025","/7H27uvaPZfq794qVcLFrSEgHseZ.jpg"]]},
{"id":"2248","n":"Torrente","bg":"/mO7doOZpxTND8hEtsXMHgxynoin.jpg","g":"ao","p":[[1283,"tt0120868","Torrente, el brazo tonto de la ley","1998","/3wAeqkJ8vq7TjkfUp4ikHT15oVn.jpg"],[1284,"tt0257231","Torrente 2: Misión en Marbella","2001","/eRQutxhZIgJlAA6n8UIWcZFur6Y.jpg"],[1285,"tt0444505","Torrente 3: El protector","2005","/s6T6Sg2d98FKo3g1VCAjzJcW4H0.jpg"],[59117,"tt1417108","Torrente 4: Lethal crisis","2011","/fAgUMby1iF7V3omWlpRenprJ12t.jpg"],[254869,"tt3321428","Torrente 5: Operación Eurovegas","2014","/dfd0rTS4g6J7EqJDxWZm8KJjGKT.jpg"],[1217584,"tt37969901","Torrente presidente","2026","/8ONx9yAMA2Idx9FTIkyQl4qMbYr.jpg"]]},
{"id":"388180","n":"Ocho apellidos","bg":"/25KYkWw11HXfmX7R8eBSwrDnF5D.jpg","g":"om","p":[[236737,"tt2955316","Ocho apellidos vascos","2014","/9212udpJsvp01Cb5RkoKEpchtpX.jpg"],[348537,"tt3626742","Ocho apellidos catalanes","2015","/jOM2VjDlu6h4hFvmG2BMHPEU9Vz.jpg"],[1074049,"tt21114104","Ocho apellidos marroquís","2023","/g5nUFZUekNT6Wo2ZiSQmnM6yWMy.jpg"]]},
{"id":"2806","n":"American Pie","bg":"/cshrhPYDGfyZz2EcN0HgFklaKdB.jpg","g":"o","p":[[2105,"tt0163651","American Pie","1999","/sMG6u3qypPpru6GNV05WC3DdtfB.jpg"],[2770,"tt0252866","American Pie 2","2001","/1EGEt2tDnfzta5eCS5EEofOibqX.jpg"],[8273,"tt0328828","American Pie ¡Menuda boda!","2003","/4BR9o06Svs7MpLr3AWGo11dmcxx.jpg"],[71552,"tt1605630","American Pie: El reencuentro","2012","/prurn3HioMykwlFMZdfvJ88iPlM.jpg"]]},
{"id":"4246","n":"Scary Movie","bg":"/4YFCPV5KXWgIfQ8oTEeIJvtuxVj.jpg","g":"o","p":[[4247,"tt0175142","Scary Movie","2000","/gFTvas8iofLZkeYeQ38F5pVuZuY.jpg"],[4248,"tt0257106","Scary Movie 2","2001","/r4qTydYjntbb5TfZKV229NpSaCt.jpg"],[4256,"tt0306047","Scary Movie 3","2003","/7tMsPb5yEwmb4eHbXRAD6mURE5B.jpg"],[4257,"tt0362120","Scary Movie 4","2006","/4SMqo8Me8aCT4KAVLeG9pk8VYiN.jpg"],[4258,"tt0795461","Scary Movie 5","2013","/XS0RXeHzDP0lLTcguppQptsI2Z.jpg"],[1273221,"tt32093575","Scary Movie: Terroríficamente Incorrecta","2026","/qhGf7btEU9hcGz3A0lneNptJKL7.jpg"]]},
{"id":"313086","n":"Expediente Warren","bg":"/kHZaX0vuhZdbuq0WKU3BpA9WIQ0.jpg","g":"t","p":[[138843,"tt1457767","Expediente Warren","2013","/sKuHxkCogdk6YWzTyXYPoo9qd9n.jpg"],[250546,"tt3322940","Annabelle","2014","/sFxgTJizaUUI3NByNT80oCVnkA2.jpg"],[259693,"tt3065204","Expediente Warren: El caso Enfield","2016","/pdNW0HWw11Wn2N94VGea8O44wOA.jpg"],[396422,"tt5140878","Annabelle: Creation","2017","/dpdPo1kPE5y1pBopxKnchlSX8i8.jpg"],[439079,"tt5814060","La monja","2018","/7fxjwtEvqI1BYkXEbGqJ3dQBgXD.jpg"],[521029,"tt8350360","Annabelle: Vuelve a casa","2019","/zxwPksbRKGaAi06rapPfFTVsMHv.jpg"],[423108,"tt7069210","Expediente Warren: Obligado por el demonio","2021","/ghMQALCyytc6W0wlOlMIKiMSRKV.jpg"],[968051,"tt10160976","La monja II","2023","/cRp5MhCXwyEjJ3gqynmUME4nJPv.jpg"],[1038392,"tt22898462","Expediente Warren: El último rito","2025","/vrfti9ycF4mlA5WuIyfgCf1LJQG.jpg"]]},
{"id":"228446","n":"Insidious","bg":"/4AqPzs4OTdhZXU5kgkfqny01pvL.jpg","g":"ts","p":[[49018,"tt1591095","Insidious","2011","/gIrBcrmtL2KEiydYKk8r94o1UGI.jpg"],[91586,"tt2226417","Insidious: Capítulo 2","2013","/ybzJLYR0AbtFphcj6kMqe08Ak1F.jpg"],[280092,"tt3195644","Insidious: Capítulo 3","2015","/yc8vkZgbaJjaZjEE1K1qMrDWiB5.jpg"],[406563,"tt5726086","Insidious: La última llave","2018","/d5l0baYosvDH4HCEc6O7h1QgAp9.jpg"],[614479,"tt13405778","Insidious: La puerta roja","2023","/wD4eLIHUaTvrXQqAzlfduHQ1NYg.jpg"],[1291595,"tt32393988","Insidious: Fuera del más allá","2026","/uIMddTcnM9P6PrJiDjsXIeYp902.jpg"]]},
{"id":"521226","n":"Un lugar tranquilo","bg":"/aYIWZ8SmnZt6rDCuIvXzzcnxjWC.jpg","g":"tsc","p":[[447332,"tt6644200","Un lugar tranquilo","2018","/5pairI20KJs1SEa4Z8yAsPR779m.jpg"],[520763,"tt8332922","Un lugar tranquilo 2","2021","/6uRb5axnwAd17h4ak4ENHcJqHVr.jpg"],[762441,"tt13433802","Un lugar tranquilo: Día uno","2024","/6efQJ7pu9GPketUDBAhJtgZLkvD.jpg"]]},
{"id":"477962","n":"It","bg":"/zTlvziOLzdUqUqQ3KZ4W9ex4sBD.jpg","g":"ts","p":[[346364,"tt1396484","It (Eso)","2017","/sSrj4lnhrb113DOPEPTaO2jaDk3.jpg"],[474350,"tt7349950","It: Capítulo 2","2019","/9oERKIVyTWpHNum3STVsAGD4ojz.jpg"]]},
{"id":"2602","n":"Scream","bg":"/fG6GzZAwtsW3v2mhB4EyQLMRjUV.jpg","g":"t","p":[[4232,"tt0117571","Scream. Vigila quién llama","1996","/pO39MWOrEmJYthKyWT79BYCVRrO.jpg"],[4233,"tt0120082","Scream 2","1997","/iCWp5oRMf7uGWqOCVfLOA5xLorZ.jpg"],[4234,"tt0134084","Scream 3","2000","/dEEvUjBFW1JOVoDnJ7LxZRw75Ik.jpg"],[41446,"tt1262416","Scream 4","2011","/sr7WNBgjX1UH9yw4Qq4o6GLAyVf.jpg"],[646385,"tt11245972","Scream","2022","/85euDQpOU7YNMVMdPZY1KuMe3q5.jpg"],[934433,"tt17663992","Scream VI","2023","/zh0JffFtxcWEJBLKayH3d34WnNT.jpg"],[1159559,"tt27047903","Scream 7","2026","/hflipaW7mtfKZM9WFEyzUdFsgSk.jpg"]]},
{"id":"656","n":"Saw","bg":"/q6XF2qbrxdv3OwZPnXgecDRft1O.jpg","g":"ts","p":[[176,"tt0387564","Saw","2004","/k9h1Don5JWNhLMAjspwbiMMoDzS.jpg"],[215,"tt0432348","Saw II","2005","/gw7nQp0rXmEF81SvumCXWx7U5nb.jpg"],[214,"tt0489270","Saw III","2006","/raUejCvrhUl0VTjcj8b0gJLBUhQ.jpg"],[663,"tt0890870","Saw IV","2007","/owzhppFoegtjAkEhyxQhRtgPl96.jpg"],[11917,"tt1132626","Saw V","2008","/435mQx8rWvmtdZTPRj8GYA15JjR.jpg"],[22804,"tt1233227","Saw VI","2009","/xeRsqKxQyMemmBZ4BSkzhwVPeud.jpg"],[41439,"tt1477076","Saw VII","2010","/gn4z3QWHyBVbIIRNucsW6xuhJE2.jpg"],[298250,"tt3348730","Saw VIII","2017","/90T0Cjx2yl6RaFhxas1eKnCphh5.jpg"],[602734,"tt10342730","Spiral: Saw","2021","/97WyFdS8pQerysSSGezafXHW5ZH.jpg"],[951491,"tt21807222","Saw X","2023","/nzVkXj1IX0BNoYzpTVogtkcCStf.jpg"]]},
{"id":"8864","n":"Destino final","bg":"/y3aWOInifbGKXM34KjtcMITrZRZ.jpg","g":"t","p":[[9532,"tt0195714","Destino final","2000","/6F3MEcGHeMAMxledi7vQfqkZRkc.jpg"],[9358,"tt0309593","Destino final 2","2003","/6m4TTnatasZcMi6qE4Hbe9LdJgz.jpg"],[9286,"tt0414982","Destino final 3","2006","/3PEVkIBOii1fxQxaQ0iKODGnBUp.jpg"],[19912,"tt1144884","Destino final 4","2009","/8b1tsUQW8hogJRi6FFHHfO7D1fu.jpg"],[55779,"tt1622979","Destino final 5","2011","/T0IGau7Alj52OLrrthzftkLMIA.jpg"],[574475,"tt9619824","Destino final: Lazos de sangre","2025","/frNkbclQpexf3aUzZrnixF3t5Hw.jpg"]]},
{"id":"91361","n":"Halloween","bg":"/hUa3JDVZ1L0U7jSfFu4uvzoCJxs.jpg","g":"ts","p":[[948,"tt0077651","La noche de Halloween","1978","/6bsDpDL312h6vEGPOPWoweaZWUG.jpg"],[11281,"tt0082495","Halloween II: Sanguinario","1981","/apMPhXFMkqfBHx8ltZKMDB9JuAi.jpg"],[10676,"tt0085636","Halloween III: El día de la bruja","1982","/hbnLPuazrrUqHxbm2Tsd22tHdHQ.jpg"],[11357,"tt0095271","Halloween 4: El regreso de Michael Myers","1988","/dajbRAwMb2hLGrTQwOHeCc6ouPR.jpg"],[11361,"tt0097474","Halloween 5: La venganza de Michael Myers","1989","/aYW5YLdTQQ8taHCo8ezblLATCOB.jpg"],[10987,"tt0113253","Halloween 6: La maldición de Michael Myers","1995","/gZTdirlRJUAJz36ex46VF1kUrpJ.jpg"],[11675,"tt0120694","Halloween: H20. Veinte años después","1998","/2xj2z8qqs6r5FTSe4tAuqCrYjK5.jpg"],[11442,"tt0220506","Halloween: Resurrection","2002","/oY7zaqkuiO7uVvKzl1yL7iIHauR.jpg"],[424139,"tt1502407","La noche de Halloween","2018","/tRwuTL3KhU03MA2EkXNdRXhH49V.jpg"],[610253,"tt10665338","Halloween Kills","2021","/j1Jf5OCpjCDBCp4K7Nnh8JlvNUJ.jpg"],[616820,"tt10665342","Halloween: El final","2022","/nP53tROjP7v9YnVF3lsFkOZRjF8.jpg"]]},
{"id":"8581","n":"Pesadilla en Elm Street","bg":"/7UcPLgNneoemYmZcyUo5r3nwBbE.jpg","g":"t","p":[[377,"tt0087800","Pesadilla en Elm Street","1984","/qDmeYxsfNA68Bn7aW8HSkAuVmWf.jpg"],[10014,"tt0089686","Pesadilla en Elm Street 2: La venganza de Freddy","1985","/54JsC5uy6l9HTeDmW1DGQ76dsc4.jpg"],[10072,"tt0093629","Pesadilla en Elm Street 3: Los guerreros del sueño","1987","/ekWAcoQLZuXKh96tDJTQe5SFBsd.jpg"],[10131,"tt0095742","Pesadilla en Elm Street 4 El amo del sueño","1988","/waLzjguZwn83nCtSuG22l87eHZx.jpg"],[10160,"tt0097981","Pesadilla en Elm Street 5: El niño de los sueños","1989","/vUEPnN7ZkW3buaTDmosFubwC7ZH.jpg"],[11284,"tt0101917","Pesadilla final: La muerte de Freddy","1991","/dq8Q4SwqIvu2lBPxzMxRu5E6IA1.jpg"],[11596,"tt0111686","La nueva pesadilla de Wes Craven","1994","/sLLYfNEruiG8OTdF4MOKHfU7udi.jpg"]]},
{"id":"9735","n":"Viernes 13","bg":"/yz9EdlfKU8bpN0hbdJMy6QkFBoN.jpg","g":"t","p":[[4488,"tt0080761","Viernes 13","1980","/wLdUNsyeSd9OvKmM0CeXF6n13IL.jpg"],[9725,"tt0082418","Viernes 13, 2ª parte","1981","/nNlygLc5kLx3bpvtJOdP3ZNhhlu.jpg"],[9728,"tt0083972","Viernes 13, parte III","1982","/keD179G5uTT5da60sPZXzf4MZBg.jpg"],[9730,"tt0087298","Viernes 13. Último capítulo","1984","/zt072q8cEtBtsZWwI2jIFuq6B3D.jpg"],[9731,"tt0089173","Viernes 13. Parte V: Un nuevo comienzo","1985","/5i3dGT3pD3tRsqRiIsMY29YAg1A.jpg"],[10225,"tt0091080","Viernes 13. 6ª parte: Jason vive","1986","/l9RFv2Ulev2lpnQVDHEcTVFon7v.jpg"],[10281,"tt0095179","Viernes 13. 7ª parte: Sangre nueva","1988","/4K4noCHKnAsxwFddhkYHbh4EBgz.jpg"],[10283,"tt0097388","Viernes 13. Parte VIII: Jason vuelve... para siempre","1989","/sVvP2woMRNNXe70fqTCo78co96V.jpg"],[10285,"tt0107254","Viernes 13. Parte 9: Jason se va al Infierno","1993","/8cJQDWIpP0FFLe4Vw7xpSXphYW5.jpg"],[11470,"tt0211443","Jason X","2001","/unUZcKhI54Op76n1yhBnG3Z9kJz.jpg"],[6466,"tt0329101","Freddy contra Jason","2003","/yrLcECj5TI7AADVO33d7EG1Kk7t.jpg"]]},
{"id":"17255","n":"Resident Evil","bg":"/3hqSP5YGsbOjNZ4ymcg3wnGPgSW.jpg","g":"tac","p":[[1576,"tt0120804","Resident Evil","2002","/nlAi9cw2uLZ9hHwhzCMOG6TZMHc.jpg"],[1577,"tt0318627","Resident Evil 2: Apocalipsis","2004","/8tNrm8TgAeSgH35rPs2WJD26Hnf.jpg"],[7737,"tt0432021","Resident Evil III. Extinción","2007","/lP0cconRQqe6O4c6L2mVADDvFyt.jpg"],[35791,"tt1220634","Resident Evil IV. Ultratumba","2010","/j7obkD5UQUydpBOBRpToLWIWkwq.jpg"],[71679,"tt1855325","Resident Evil V. Venganza","2012","/yYZQXdfGNPMjBi18suxPuWii6MP.jpg"],[173897,"tt2592614","Resident Evil: El capítulo final","2016","/cC2dEleI8zDT045QhuqVjf527yv.jpg"]]},
{"id":"2326","n":"Underworld","bg":"/m0Jk59DluTL3oFUu7FVSuLKQz7c.jpg","g":"fas","p":[[277,"tt0320691","Underworld","2003","/6mq3OSMsmcTtoRLXiYOp8VZGOdw.jpg"],[834,"tt0401855","Underworld: Evolution","2006","/hlUw0mNkMa4jnwhJHiS1880iGZx.jpg"],[12437,"tt0834001","Underworld: La rebelión de los licántropos","2009","/1FvRpx4ijCHpTO2IT7AoCjT0aoB.jpg"],[52520,"tt1496025","Underworld: El despertar","2012","/pkxle3iqeacvt3NC716YflfWxa2.jpg"],[346672,"tt3717252","Underworld: Guerras de sangre","2016","/18sAGzRcoWKJjaarTZM3GYJyzZp.jpg"]]},
{"id":"2366","n":"Tiburón","bg":"/us13Po7SYoHl9wBNVcz04t0oh7F.jpg","g":"vts","p":[[578,"tt0073195","Tiburón","1975","/aCqHb3eFQV8raX30OfGurqPlpjh.jpg"],[579,"tt0077766","Tiburón 2","1978","/gQgHcjBWzjCvdfFNY6PGMEzMN93.jpg"],[17692,"tt0085750","Tiburón 3","1983","/QmB1j0RzqPGki8o8UfJsc6CE5t.jpg"],[580,"tt0093300","Tiburón 4: La venganza","1987","/5Q5aTzYmFXcOfKEnMahqMhkdCe8.jpg"]]}];
// Sagas que TMDB tiene partidas en varias: se juntan en la primera.
var SAGA_PARTS = {556: [125574, 531241, 573436], 8537: [1540907], 115575: [151, 115570], 120794: [263, 948485], 173710: [1709]};
// Las que no son una saga en TMDB: se reconocen por su palabra clave.
var SAGA_WORDS = { mcu: '180547', dc: '229266|312528' };
// Orden de la historia, donde se aparta del de estreno.
var STORY = {
  mcu: [1771, 617126, 299537, 1726, 10138, 1724, 10195, 24428, 76338, 68721, 100402, 118340, 283995, 99861, 102899, 271110, 497698, 284054, 315635, 284052, 284053, 363088, 299536, 299534, 566525, 429617, 524434, 634649, 453395, 505642, 616037, 640146, 447365, 609681, 533535, 822119, 986056, 969681, 1003596],
  dc: [297762, 464052, 49521, 209112, 297761, 141052, 791373, 297802, 287947, 495764, 436969, 436270, 594767, 298618, 565770, 572802, 1061474, 1081003, 1400940],
  10: [1893, 1894, 1895, 348350, 330459, 11, 1891, 1892, 140607, 181808, 181812],
  9485: [9799, 584, 13804, 51497, 82992, 9615, 168259, 337339, 384018, 385128, 385687],
  8091: [70981, 126889, 348, 945961, 679, 8077, 8078],
  313086: [439079, 396422, 968051, 250546, 138843, 521029, 259693, 423108, 1038392],
  84: [87, 85, 89, 217, 335977],
  131635: [695721, 70160, 101299, 131631, 131634]
};
var SAGA_KINDS = [['', 'Todas'], ['a', 'Acción'], ['v', 'Aventura'], ['c', 'Ciencia ficción'], ['f', 'Fantasía'], ['n', 'Animación'], ['m', 'Familia'], ['o', 'Comedia'], ['s', 'Suspense'], ['t', 'Terror'], ['b', 'Bélico']];
var PIC = 'https://image.tmdb.org/t/p/';
function plain(t) { return String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
function byYear(a, b) { return a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0; }
// Las de la tabla más las que se hayan estrenado después.
function sagaFilms(s) { var more = load('sagas', {})[s.id] || [], ids = {}; s.p.forEach(function (f) { ids[f[0]] = 1; }); more = more.filter(function (f) { return !ids[f[0]]; }); return more.length ? s.p.concat(more).sort(byYear) : s.p; }
function sagaSeen(films, w) { return films.filter(function (f) { return w[f[1]]; }).length; }
function sagaFetch(id) { // películas ya estrenadas, con su identificador de IMDb
  var today = new Date().toISOString().slice(0, 10), known = {};
  SAGAS.forEach(function (s) { s.p.forEach(function (f) { known[f[0]] = f[1]; }); });
  return (SAGA_WORDS[id] ? tmdb('discover/movie', { language: 'es-ES', with_keywords: SAGA_WORDS[id], sort_by: 'primary_release_date.desc', 'primary_release_date.lte': today, 'vote_count.gte': '100', 'with_runtime.gte': '70' }) : Promise.all([id].concat(SAGA_PARTS[id] || []).map(function (c) { return tmdb('collection/' + c, { language: 'es-ES' }); })).then(function (l) { return { parts: [].concat.apply([], l.map(function (c) { return c.parts || []; })) }; })).then(function (r) {
    var l = (r.parts || r.results || []).filter(function (t) { return t.poster_path && t.release_date && t.release_date <= today; });
    return Promise.all(l.map(function (t) {
      return (known[t.id] ? Promise.resolve(known[t.id]) : imdbOf('movie', t.id)).then(function (i) { return [t.id, i, t.title, t.release_date.slice(0, 4), t.poster_path]; }).catch(function () { return null; });
    }));
  }).then(function (l) { return l.filter(Boolean).sort(byYear); });
}
function sagaCard(s) {
  var e = focusable('div', 'saga', null, function () { sagaPage(s); }), shade = h('div', 'sagashade'), count = h('em'), bar = h('i'), prog = add(h('div', 'prog'), bar);
  if (s.bg) { e.pic = PIC + 'w780' + s.bg; }
  add(e, shade, add(h('div', 'sagatext'), h('b', '', s.n), count), prog);
  e.mark = function (w) {
    var l = sagaFilms(s), n = sagaSeen(l, w); e.seen = n; e.all = l.length;
    count.textContent = n === l.length ? '✓ Completa' : n ? n + ' de ' + l.length : l.length + ' películas';
    prog.style.display = n ? '' : 'none'; bar.style.width = n / l.length * 100 + '%';
  };
  e.saga = s; e.mark(glance('watched').v);
  return e;
}
// Las imágenes se piden según se baja, para no cargar la tele con todas a la vez.
function sagaPics(scroll) {
  function near() {
    var end = scroll.scrollTop + scroll.clientHeight * 2;
    [].forEach.call(scroll.querySelectorAll('.saga'), function (e) { if (e.pic && e.offsetTop < end) { var i = h('img'); i.alt = ''; i.onerror = function () { i.style.display = 'none'; }; i.src = e.pic; e.pic = null; e.insertBefore(i, e.firstChild); } });
  }
  scroll.onscroll = near; near();
}
// Las menos conocidas no van en la app, para no retrasar el arranque: se piden cuando hacen falta.
var sagasAsked;
function moreSagas() {
  sagasAsked = sagasAsked || getJSON((window.GUIMAR_URL || 'https://joseptame.github.io/guimar-tv/') + 'sagas.json', 15000).then(function (l) {
    var have = {}; SAGAS.forEach(function (s) { have[s.id] = 1; });
    l.forEach(function (s) { if (!have[s.id]) { s.extra = true; SAGAS.push(s); } });
  });
  sagasAsked.catch(function () { sagasAsked = null; });
  return sagasAsked;
}
function halfSeen(s) { var l = sagaFilms(s), n = sagaSeen(l, glance('watched').v); return n > 0 && n < l.length; }
function collectionsView() {
  var bar = add(h('div', 'bar'), h('h1', '', 'Colecciones'), h('div', 'rule')), tabs = h('div', 'kinds'), scroll = h('div', 'scroll sagas'), kind = '';
  if (tmdbKey()) add(bar, focusable('div', 'btn', 'Buscar saga', findSaga));
  add(content, bar, tabs, scroll);
  SAGA_KINDS.forEach(function (k) {
    var b = focusable('div', 'pill' + (k[0] ? '' : ' on'), k[1], function () { kind = k[0]; [].forEach.call(tabs.children, function (p) { p.classList.toggle('on', p === b); }); draw(); }); add(tabs, b);
  });
  function draw() {
    function ofKind(s) { return s.g.indexOf(kind) >= 0; }
    var box = h('div', 'sgrid'), list = SAGAS.filter(function (s) { return ofKind(s) && (!s.extra || halfSeen(s)); }), cards = list.map(sagaCard), shown = 0, busy = false;
    var more = focusable('div', 'btn moresagas', 'Mostrar más sagas', function () { grow(true); });
    function grow(asked) { // añade las siguientes al final, sin mover lo que ya se ve
      if (busy) return; busy = true; more.textContent = 'Cargando…';
      moreSagas().then(function () {
        busy = false; if (!content.contains(box)) return;
        var rest = SAGAS.filter(function (s) { return s.extra && ofKind(s) && list.indexOf(s) < 0; }), next = rest.slice(shown, shown + 40).map(sagaCard), on = document.activeElement === more;
        next.forEach(function (c) { add(box, c); }); shown += next.length; more.textContent = 'Mostrar más sagas';
        if (shown >= rest.length) more.parentNode.removeChild(more);
        if (on) focus(next[0] || box.lastChild);
        sagaPics(scroll);
      }).catch(function () { busy = false; more.textContent = 'Mostrar más sagas'; if (asked) toast('No se han podido cargar. Comprueba la conexión.'); });
    }
    // Primero, las que están a medias.
    cards.filter(function (c) { return c.seen && c.seen < c.all; }).concat(cards.filter(function (c) { return !c.seen || c.seen === c.all; })).forEach(function (c) { add(box, c); });
    clear(scroll); scroll.scrollTop = 0; add(scroll, box, more); sagaPics(scroll);
    if (cards.length < 12) grow(); // con pocas de ese género, se completan solas
  }
  draw(); focus(scroll.querySelector('.f')); sagaBack();
  // ¿Hay a medias alguna de las menos conocidas? También va de las primeras.
  if (Object.keys(glance('watched').v).length) moreSagas().then(function () {
    if (!content.contains(scroll) || layers.length > 1 || scroll.scrollTop > 10) return;
    var here = [].map.call(scroll.querySelectorAll('.saga'), function (c) { return c.saga; });
    if (!SAGAS.some(function (s) { return s.extra && here.indexOf(s) < 0 && s.g.indexOf(kind) >= 0 && halfSeen(s); })) return;
    var a = document.activeElement, was = scroll.contains(a) ? a.saga : null; draw();
    if (was) focus(was === here[0] ? scroll.querySelector('.f') : [].filter.call(scroll.querySelectorAll('.saga'), function (c) { return c.saga === was; })[0] || scroll.querySelector('.f'));
  }).catch(function () {});
}
function sagaBack() { onReturn = function () { var w = load('watched', {}); [].forEach.call(content.querySelectorAll('.saga'), function (c) { c.mark(w); }); }; }
function findSaga() {
  var scroll = h('div', 'scroll results sagas'), timer, round = 0;
  clear(content); sagaBack(); moreSagas().catch(function () {});
  var k = keyboard('Nombre de la saga', function (q) {
    clearTimeout(timer); round++; scroll.classList.remove('busy'); clear(scroll);
    if (!q.trim()) return add(scroll, add(h('div', 'hint'), h('h2', '', '¿Qué saga buscas?'), h('p', '', 'Escribe su nombre o el de una de sus películas.')));
    var t = plain(q), here = {}, box = h('div', 'sgrid'), msg = h('div', 'msg', 'Buscando…'), my = round;
    SAGAS.filter(function (s) { return (' ' + plain(s.n)).indexOf(' ' + t) >= 0 || (t.length > 2 && s.p.some(function (f) { return (' ' + plain(f[2])).indexOf(' ' + t) >= 0; })); }).forEach(function (s) { add(box, sagaCard(s)); });
    SAGAS.forEach(function (s) { here[s.id] = 1; (SAGA_PARTS[s.id] || []).forEach(function (c) { here[c] = 1; }); });
    add(scroll, box, msg); scroll.scrollTop = 0; sagaPics(scroll);
    if (t.length < 2) { msg.textContent = ''; return; }
    timer = setTimeout(function () {
      tmdb('search/collection', { language: 'es-ES', query: q.trim() }).then(function (r) {
        return Promise.all((r.results || []).filter(function (c) { return !here[c.id] && c.backdrop_path; }).slice(0, 8).map(function (c) {
          return sagaFetch(c.id).then(function (p) { return p.length > 1 && { id: c.id, n: c.name.replace(/\s*[-–(]?\s*(colecci[oó]n|collection)\)?$/i, ''), bg: c.backdrop_path, g: '', p: p }; }).catch(function () { return null; });
        }));
      }).then(function (l) {
        if (my !== round || !content.contains(scroll)) return;
        l.forEach(function (s) { if (s) add(box, sagaCard(s)); }); sagaPics(scroll);
        msg.textContent = box.children.length ? '' : 'Sin sagas para «' + q.trim() + '».';
      }).catch(function () { if (my === round) msg.textContent = box.children.length ? '' : 'No se ha podido buscar. Comprueba la conexión.'; });
    }, 450);
  });
  add(content, k.el, scroll); k.set(''); focus(k.el.querySelector('.f'));
  layers[0].onKey = function (c) { // Atrás vuelve a las colecciones
    if (c !== 27 && c !== 8 && c !== 461 || layers.length > 1 || !content.contains(document.activeElement)) return false;
    show('collections', true); return true;
  };
}
function sagaPage(s) {
  var el = h('div', 'layer detail sagapage'), closed = false, page = h('div', 'page'), films, story = !!STORY[s.id] && load('sagaorder', '') === 'story', next;
  push(el, function () { closed = true; });
  var info = h('div', 'hero sagainfo'), count = h('div', 'sagacount'), bar = h('i'), acts = h('div', 'acts'), box = h('div', 'grid');
  if (s.bg) { var i = h('img', 'back'); i.alt = ''; i.onload = function () { i.classList.add('in'); }; i.src = PIC + 'w1280' + s.bg; add(page, i); }
  add(el, add(page, h('div', 'shade'), add(info, h('h1', '', s.n), count, add(h('div', 'sagabar'), bar), acts), box));
  function item(f) { return { id: f[1], type: 'movie', name: f[2], poster: PIC + 'w342' + f[4], releaseInfo: f[3] }; }
  function play() {
    var m = item(next); if (followed(m.id)) return detail(m); // si está a medias, la ficha ofrece continuar
    details(m).then(function (x) { if (!closed && top_().el === el) streams('movie', m.id, x.name || m.name, Object.assign({}, x, { id: m.id, type: 'movie', poster: m.poster })); });
  }
  function buttons(w) {
    var had = acts.contains(document.activeElement) ? [].indexOf.call(acts.children, document.activeElement) : -1, n = sagaSeen(films, w); clear(acts);
    next = films.filter(function (f) { return !w[f[1]]; })[0];
    count.textContent = n === films.length ? '✓ Completa · ' + n + ' películas' : n ? n + ' de ' + films.length + ' vistas' : films.length + ' películas'; bar.style.width = n / films.length * 100 + '%';
    if (next) add(acts, focusable('div', 'btn main', '▶  Ver ' + next[2], play));
    if (STORY[s.id]) add(acts, focusable('div', 'btn', 'Orden: ' + (story ? 'historia' : 'estreno'), function () { story = !story; save('sagaorder', story ? 'story' : 'release'); draw(); focus(acts.lastChild); }));
    if (had >= 0) focus(acts.children[had] || acts.lastChild || box.querySelector('.f'));
  }
  function mark() {
    var w = load('watched', {}); buttons(w);
    [].forEach.call(box.children, function (c, n) { var on = films[n] === next, sub = c.querySelector('.sub'); sub.textContent = on ? 'Te toca esta' : films[n][3]; sub.classList.toggle('year', !on); });
  }
  function draw() {
    films = sagaFilms(s).slice(); var o = story && STORY[s.id];
    if (o) films.sort(function (a, b) { var x = o.indexOf(a[0]), y = o.indexOf(b[0]); return (x < 0 ? 999 : x) - (y < 0 ? 999 : y); });
    clear(box); films.forEach(function (f, n) { var c = card(item(f)); add(c, h('div', 'sub')); add(c.querySelector('.poster'), h('div', 'num', n + 1)); add(box, c); });
    mark();
  }
  draw(); top_().refresh = mark; top_().marked = mark; focus(acts.querySelector('.f') || box.querySelector('.f'));
  if (tmdbKey() && SAGAS.indexOf(s) >= 0) sagaFetch(s.id).then(function (l) { // ¿se ha estrenado alguna más?
    var have = {}; films.forEach(function (f) { have[f[0]] = 1; }); l = l.filter(function (f) { return !have[f[0]]; }); if (!l.length) return;
    var all = load('sagas', {}); all[s.id] = (all[s.id] || []).concat(l); save('sagas', all); if (closed) return;
    var a = document.activeElement, id = box.contains(a) && a.meta && a.meta.id; draw(); if (id) focus([].filter.call(box.children, function (c) { return c.meta.id === id; })[0]);
  }).catch(function () {});
}

/* ---------- Actores y directores ---------- */
function faceOf(p) {
  var face = h('div', 'face', p.name.split(/\s+/).map(function (w) { return w.charAt(0); }).slice(0, 2).join('').toUpperCase());
  if (p.profile_path) { var i = h('img'); i.alt = ''; i.onerror = function () { i.style.display = 'none'; }; i.src = PIC + 'h632' + p.profile_path; add(face, i); }
  return face;
}
// Fila con las personas que se llaman así, o null. Solo gente conocida: muchos títulos coinciden con nombres de figurantes.
function findPeople(text) {
  var words = plain(text).split(' ');
  if (!tmdbKey() || plain(text).length < 3) return Promise.resolve(null);
  return tmdb('search/person', { language: 'es-ES', query: text }).then(function (r) {
    var l = (r.results || []).filter(function (p) {
      var name = ' ' + plain(p.name); return p.profile_path && p.popularity >= 0.5 && /^(Acting|Directing|Writing)$/.test(p.known_for_department) && words.every(function (w) { return name.indexOf(' ' + w) >= 0; }) &&
        (p.known_for || []).some(function (k) { return k.vote_count >= 300; });
    }).sort(function (a, b) { return b.popularity - a.popularity; }).slice(0, 5);
    if (!l.length) return null;
    var row = h('div', 'folk');
    l.forEach(function (p) { var k = p.known_for[0]; add(row, add(focusable('div', 'who', null, function () { personPage(p); }), faceOf(p), h('b', '', p.name), h('small', '', k.title || k.name))); });
    return row;
  }).catch(function () { return null; });
}
// Del reparto solo se sabe el nombre: se busca en los créditos de ese título y, si no está, por nombre.
var opening = false;
function openPerson(name, more) {
  if (opening) return; opening = true;
  var from = top_().el, key = plain(name);
  function same(l) { return (l || []).filter(function (p) { return plain(p.name) === key || plain(p.original_name || '') === key; })[0]; }
  (more && more.id ? tmdb(more.kind + '/' + more.id + (more.kind === 'tv' ? '/aggregate_credits' : '/credits'), { language: 'es-ES' }).then(function (r) { return same(r.cast); }).catch(function () {}) : Promise.resolve()).then(function (p) {
    return p || tmdb('search/person', { language: 'es-ES', query: name }).then(function (r) { return same(r.results) || (r.results || [])[0]; });
  }).then(function (p) {
    opening = false; if (top_().el !== from) return;
    if (p) personPage(p); else toast('No hay más datos de ' + name);
  }).catch(function () { opening = false; toast('No se ha podido cargar. Comprueba la conexión.'); });
}
function personPage(p) {
  var el = h('div', 'layer detail sagapage'), closed = false, page = h('div', 'page'), acts = h('div', 'acts'), box = h('div', 'grid'), msg = h('div', 'msg', 'Cargando…'), groups = [], on = null, recent = false;
  push(el, function () { closed = true; }); document.activeElement.blur(); // que un segundo OK no la abra dos veces
  add(el, add(page, h('div', 'shade'), add(h('div', 'hero sagainfo personinfo'), faceOf(p), add(h('div'), h('h1', '', p.name), acts)), box, msg));
  function load_() {
    tmdb('person/' + p.id + '/combined_credits', { language: 'es-ES' }).then(function (r) {
      if (closed) return; var today = new Date().toISOString().slice(0, 10);
      function pick(list, kind, ok) { // sin repetidos, estrenadas y sin entrevistas ni programas
        var seen = {};
        return (list || []).filter(function (t) {
          var d = t.release_date || t.first_air_date;
          if (t.media_type !== kind || seen[t.id] || !t.poster_path || !d || d > today || t.vote_count < 5 || !ok(t)) return false; return (seen[t.id] = true);
        });
      }
      function plays(t) { return !/^(self|himself|herself|[ée]l mismo|ella misma)\b|archive footage|uncredited/i.test(t.character || '') && !(t.genre_ids || []).some(function (g) { return g === 10767 || g === 10763 || g === 10764; }); }
      groups = [
        { name: 'Películas', kind: 'movie', list: pick(r.cast, 'movie', plays) }, { name: 'Series', kind: 'tv', list: pick(r.cast, 'tv', plays) },
        { name: 'Dirigidas', kind: 'movie', list: pick(r.crew, 'movie', function (t) { return t.job === 'Director'; }) }
      ].filter(function (g) { return g.list.length; });
      if (groups.length === 1 && groups[0].name === 'Dirigidas') groups[0].name = 'Películas';
      on = (p.known_for_department !== 'Acting' && groups.filter(function (g) { return g.name === 'Dirigidas'; })[0]) || groups[0];
      if (!on) { msg.textContent = 'No hay títulos de esta persona.'; return; }
      var best = groups.reduce(function (b, g) { return g.list.reduce(function (c, t) { return t.backdrop_path && (!c || t.vote_count > c.vote_count) && g === on ? t : c; }, b); }, null);
      if (best) { var i = h('img', 'back'); i.alt = ''; i.onload = function () { i.classList.add('in'); }; i.src = PIC + 'w1280' + best.backdrop_path; page.insertBefore(i, page.firstChild); }
      draw(groups.indexOf(on));
    }).catch(function () {
      if (closed) return; msg.textContent = 'No se ha podido cargar. Comprueba la conexión.'; clear(acts);
      add(acts, focusable('div', 'btn', 'Reintentar', function () { msg.textContent = 'Cargando…'; load_(); })); focus(acts.firstChild);
    });
  }
  function draw(at) {
    clear(acts); clear(box); msg.textContent = '';
    groups.forEach(function (g, n) { add(acts, focusable('div', 'pill' + (g === on ? ' on' : ''), g.name + ' (' + g.list.length + ')', function () { on = g; draw(n); })); });
    add(acts, focusable('div', 'pill', recent ? 'Orden: más recientes' : 'Orden: más conocidas', function () { recent = !recent; draw(groups.length); }));
    function date(t) { return t.release_date || t.first_air_date; }
    var cards = on.list.slice().sort(function (a, b) { return recent ? (date(a) < date(b) ? 1 : -1) : b.vote_count - a.vote_count; }).slice(0, 64).map(function (t) { var c = tmdbCard(t, on.kind); add(box, c); return c; });
    if (on.kind === 'movie') findWatched(cards);
    focus(acts.children[at]);
  }
  load_();
}

/* ---------- Capítulos nuevos ---------- */
var RECENT = 30 * 864e5;
function dayName(t) { var d = new Date(t); return d.toLocaleDateString('es-ES', Math.abs(t - Date.now()) > 300 * 864e5 ? { day: 'numeric', month: 'short', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' }).replace(/[.,]/g, ''); }
function epDate(v) { var t = Date.parse(v.released || v.firstAired || ''); return isNaN(t) ? 0 : t; }
function isRecent(t) { return t && t <= Date.now() && t > Date.now() - RECENT; }
// Se guardan los últimos 60 episodios de cada serie, que bastan para saber si se está al día; de los anteriores, solo hasta cuál llega cada temporada.
function oldSeasons(eps) {
  var out = []; eps.forEach(function (e) { var l = out[out.length - 1]; if (l && l[0] === e[1]) { l[1] = e[2]; l[2]++; } else out.push([e[1], e[2], 1]); }); return out; // [temporada, último, cuántos]
}
// Capítulos ya estrenados y sin ver desde el que toca. 0 si no se sabe.
function leftOf(m, c, w, due) {
  var now = Date.now(), p = /^T(\d+) E(\d+)$/.exec(m.ep || ''), from = due ? c.eps.indexOf(due) : 0, n = 0;
  if (from < 0) return 0;
  if (!due) {
    if (!c.cut || !c.old || !p || !m.video || w[m.video]) return 0;
    c.old.forEach(function (s) {
      if (s[0] < +p[1]) return; var first = s[0] === +p[1] ? Math.max(+p[2], s[1] - s[2] + 1) : s[1] - s[2] + 1;
      for (var e = first; e <= s[1]; e++) if (!w[m.id + ':' + s[0] + ':' + e]) n++;
    });
    if (!n) return 0;
  }
  c.eps.slice(from).forEach(function (e) { if (e[3] && e[3] <= now && !w[e[0]]) n++; });
  return n;
}
function keepEpisodes(id, x) {
  var all = (x.videos || []).filter(function (v) { return v.season > 0; }).map(function (v) { return [v.id, v.season, v.episode || v.number || 0, epDate(v), v.name || v.title || '']; })
    .sort(function (a, b) { return a[1] - b[1] || a[2] - b[2]; });
  var c = load('episodes', {}), ids = load('library', []).map(function (m) { return m.id; });
  Object.keys(c).forEach(function (k) { if (ids.indexOf(k) < 0) delete c[k]; }); // las que ya no se siguen
  if (ids.indexOf(id) >= 0 && all.length) c[id] = { at: Date.now(), names: 1, cut: all.length > 60, old: oldSeasons(all.slice(0, -60)), eps: all.slice(-60) };
  save('episodes', c);
}
// Qué avisar de una serie. Solo hay «nuevo» si el capítulo que toca ver es reciente, es decir, si se ha visto todo lo anterior.
function newsOf(m, cache, watched) {
  var c = (cache || load('episodes', {}))[m.id], w = watched || load('watched', {}), i = -1, last = -1; if (!c) return {};
  c.eps.forEach(function (e, n) { if (e[0] === m.video) i = n; if (w[e[0]]) last = n; });
  if (i < 0) { if (last >= 0) i = last; else if (c.cut || (m.video && !w[m.video])) return { left: leftOf(m, c, w) }; else i = 0; } // va muy por detrás
  while (c.eps[i] && w[c.eps[i][0]]) i++;
  var due = c.eps[i], now = Date.now();
  if (!due) return { done: true };
  if (due[3] > now) return { done: i > 0, next: due[3] };
  var out = { due: due, count: 0, left: leftOf(m, c, w, due) };
  if (isRecent(due[3])) c.eps.slice(i).forEach(function (e) { if (e[3] && e[3] <= now && !w[e[0]] && !(e[0] === m.video && m.t)) out.count++; });
  return out;
}
// Al día: todo lo estrenado está visto. Un capítulo sin fecha detrás de otros con fecha es que aún no se ha anunciado.
function upToDate(m, c, w) {
  var n = m.news || {}, all = (c[m.id] || {}).eps || [];
  if (n.done || n.next) return true;
  if (n.due) return !n.due[3] && all.some(function (e) { return e[3] && (e[1] < n.due[1] || (e[1] === n.due[1] && e[2] < n.due[2])); });
  return !!(m.video && w[m.video]);
}
function following_(only) { // títulos seguidos: primero las series con algo nuevo, luego las pendientes y al final las que se llevan al día
  var c = load('episodes', {}), w = load('watched', {});
  var l = load('library', []).filter(function (m) { return !only || only === 'all' || (only === 'series') === (m.type === 'series'); });
  l.forEach(function (m) { if (m.type === 'series') m.news = newsOf(m, c, w); });
  function rank(m) { return m.type !== 'series' ? 1 : m.news.count ? 0 : upToDate(m, c, w) ? 2 : 1; }
  return [0, 1, 2].reduce(function (all, r) { return all.concat(l.filter(function (m) { return rank(m) === r; })); }, []);
}
function announce(card, news) {
  var p = card.querySelector('.poster'), old = p.querySelector('.newep,.nextep'), sub = card.querySelector('.sub'), text = '';
  if (old) p.removeChild(old);
  card.classList.toggle('hasnew', !!news.count);
  if (news.count) { add(p, h('div', 'newep', news.count > 1 ? news.count + ' nuevos' : 'Nuevo episodio')); text = 'T' + news.due[1] + ' E' + news.due[2] + ' · ' + dayName(news.due[3]); }
  else if (news.next) { add(p, h('div', 'nextep', 'Próximo: ' + dayName(news.next))); text = news.done ? 'Estás al día' : ''; }
  else if (news.done) text = 'Estás al día';
  else if (news.left && (sub || news.due)) { // «T2 E4 · Quedan 3»
    if (news.due) text = 'T' + news.due[1] + ' E' + news.due[2]; else text = sub.textContent.split(' · ')[0];
    if (!sub) add(card, sub = h('div', 'sub')); sub.textContent = text; add(sub, h('span', '', ' · ' + (news.left > 1 ? 'Quedan ' + news.left : 'Queda 1'))); return;
  }
  if (text) { if (!sub) add(card, sub = h('div', 'sub')); sub.textContent = text; }
}
// Si se estaba al día y ya ha salido el siguiente, la ficha debe ofrecer ese y no el último visto.
function catchUp() {
  var c = load('episodes', {}), w = load('watched', {}), changed = false, l = load('library', []);
  l.forEach(function (m) {
    if (m.type !== 'series' || !m.video || !w[m.video]) return;
    var due = newsOf(m, c, w).due; if (!due) return;
    m.video = due[0]; m.ep = 'T' + due[1] + ' E' + due[2]; m.t = m.d = 0; changed = true;
  });
  if (changed) save('library', l);
}
var newsBusy = false, onNews = null;
function checkNews() { // de una en una y sin prisa, para no estorbar a la tele
  if (newsBusy) return; newsBusy = true; catchUp();
  var c = load('episodes', {}), now = Date.now();
  var todo = load('library', []).filter(function (m) {
    if (m.type !== 'series') return false; var k = c[m.id]; if (!k || !k.names || !k.old) return true;
    var live = k.eps.some(function (e) { return e[3] > now - 60 * 864e5; });
    return now - k.at > (live ? 6 : 72) * 36e5;
  });
  function calendar() { var e = content.querySelector('.cals'); if (e) e.redraw(); }
  (function step() {
    var m = todo.shift(); if (!m) { newsBusy = false; calendar(); if (onNews) onNews(); return; }
    if (document.querySelector('video,.native')) { newsBusy = false; return; } // mientras se ve algo, nada
    var from = addons.filter(function (a) { return supports(a, 'meta', m.type, m.id); });
    (function next(n) {
      if (!from[n]) return Promise.resolve();
      return ask(from[n], 'meta', m.type, m.id).then(function (r) { if (!r.meta || !(r.meta.videos || []).length) throw new Error('meta'); keepEpisodes(m.id, r.meta); }).catch(function () { return next(n + 1); });
    })(0).then(function () {
      catchUp(); var rec = followed(m.id);
      if (rec) [].forEach.call(content.querySelectorAll('.card'), function (e) { if (e.meta && e.meta.id === m.id && e.meta.news) announce(e, e.meta.news = newsOf(rec)); });
      calendar();
      setTimeout(step, 300);
    });
  })();
}

/* ---------- Ficha ---------- */
function heading(text) { return add(h('div', 'heading'), h('h2', '', text), h('div', 'rule')); }
// Datos de una ficha: el addon y TMDB se piden a la vez, y se guardan media hora.
var metaCache = {};
function details(m) {
  var k = m.type + m.id, c = metaCache[k];
  if (c && c.from === addons && Date.now() - c.at < 18e5) return c.data;
  var sources = addons.filter(function (a) { return supports(a, 'meta', m.type, m.id); });
  spanish(m, m); // se va adelantando: queda en tmdbCache
  var data = (function next(i) {
    if (!sources[i]) { delete metaCache[k]; return Promise.resolve(m); }
    return ask(sources[i], 'meta', m.type, m.id).then(function (r) { if (!r.meta) throw new Error('meta'); return r.meta; }).catch(function () { return next(i + 1); });
  })(0).then(function (x) { return spanish(x, m); });
  metaCache[k] = { from: addons, at: Date.now(), data: data };
  return data;
}
// Si la selección se queda quieta en un póster, su ficha se va cargando.
var warmTimer;
document.addEventListener('focusin', function (ev) {
  clearTimeout(warmTimer); var m = ev.target.meta;
  if (m && (m.type === 'movie' || m.type === 'series') && !splash) warmTimer = setTimeout(function () { details(m); }, 450);
});
function detail(m) {
  var el = h('div', 'layer detail'), closed = false, full = m, stamp, now = [m, false], kept = {}, last = null;
  // Las imágenes se conservan al volver a dibujar: crearlas de nuevo es lo que hacía parpadear la ficha.
  function image(slot, cls, src) {
    var old = kept[slot]; if (!src || (old && old.from === src)) return old;
    var i = h('img', cls); i.alt = ''; i.from = src; i.onerror = function () { i.style.display = 'none'; };
    i.onload = function () {
      i.classList.add('in');
      if (old && kept[slot] === old) { kept[slot] = i; if (old.parentNode) old.parentNode.replaceChild(i, old); }
    };
    i.src = src; if (old && old.style.display !== 'none') return old; // la nueva entra cuando esté cargada
    return (kept[slot] = i);
  }
  function state() { var w = load('watched', {}); return JSON.stringify([followed(m.id), Object.keys(w).filter(function (k) { return k.split(':')[0] === m.id; })]); }
  push(el, function () { closed = true; });
  // Al volver del reproductor, la ficha muestra por dónde vas ahora.
  top_().refresh = function () { if (state() !== stamp) draw(now[0], now[1]); };
  function draw(x, ready) {
    var fresh = ready && !now[1], same = ready && last === x; now = [x, ready]; stamp = state(); last = ready ? x : null;
    el.classList.toggle('wait', !ready); el.classList.toggle('fresh', fresh);
    var page = h('div', 'page'), hero = h('div', 'hero'), info = h('div', 'info'), chips = h('div', 'chips'), meta = h('div', 'meta');
    var had = [].indexOf.call(el.querySelectorAll('.f'), top_().el === el ? document.activeElement : null);
    clear(el);
    add(page, image('back', 'back', x.background), h('div', 'shade'));
    var art = h('div', 'art'), poster = (!/metahub\.space/.test(m.poster || 'metahub.space') && m.poster) || x.esPoster || m.poster || x.poster; // solo se cambian los de Cinemeta, en inglés
    add(art, image('poster', '', poster));
    (x.genres || x.genre || []).slice(0, 4).forEach(function (g) { add(chips, h('span', '', GENRES[g] || g)); });
    if (x.imdbRating) add(meta, h('b', '', '★ ' + x.imdbRating));
    [x.releaseInfo || x.year, x.runtime].filter(Boolean).forEach(function (t) { add(meta, h('span', '', t)); });
    if (x.more && x.more.on.length) add(meta, h('span', '', 'En ' + x.more.on.join(' y ')));
    full = Object.assign({}, x, { id: m.id, type: m.type, poster: poster });
    var fav = focusable('div', 'btn', followed(m.id) ? 'Siguiendo' : 'Seguir', function () {
      if (followed(m.id)) forget(m.id); else follow(full);
      draw(now[0], now[1]); focus([].filter.call(el.querySelectorAll('.acts .btn'), function (b) { return /^(Seguir|Siguiendo)$/.test(b.textContent); })[0]);
    });
    var yt = trailerOf(x), series = m.type === 'series', eps = h('div'), rec = followed(m.id) || {}, resume = rec.video && (rec.t || (series && rec.ep));
    var seen = !series && !!load('watched', {})[m.id];
    function go(fromStart) {
      if (!ready) return toast('Aún se está cargando la ficha');
      if (fromStart) { var p = load('progress', {}); delete p[rec.video]; save('progress', p); follow(full, { t: 0 }); }
      autoplay(m.type, rec.video, x.name + (rec.ep ? ' · ' + rec.ep : ''), full, rec.ep, rec.src);
    }
    var coming = series && (x.videos || []).filter(function (v) { return v.season > 0 && epDate(v) > Date.now(); }).sort(function (a, b) { return epDate(a) - epDate(b); })[0];
    var soon = coming && 'Próximo episodio: T' + coming.season + ' E' + (coming.episode || coming.number || 0) + ' · ' + dayName(epDate(coming));
    var title = kept.title = kept.title || titleBox(m); title.rename(x.name);
    if (!title.querySelector('.kind')) title.insertBefore(h('div', 'kind', series ? 'Serie' : 'Película'), title.firstChild); // pegado al logo
    add(info, title, chips, meta,
      add(h('div', 'desc'), soon && h('b', 'soon', soon), document.createTextNode(x.description || (ready ? 'Sin sinopsis.' : ''))),
      add(h('div', 'acts'), resume && focusable('div', 'btn main', '▶  ' + (rec.t ? 'Continuar' : 'Ver') + (rec.ep ? ' ' + rec.ep : '') + (rec.t ? ' (' + clock(rec.t) + ')' : ''), function () { go(false); }),
        resume && rec.t && focusable('div', 'btn', 'Desde el inicio', function () { go(true); }),
        focusable('div', resume ? 'btn' : 'btn main', series ? (resume ? 'Episodios' : 'Ver episodios') : resume ? 'Elegir enlace' : '▶  Reproducir', function () {
        if (!series) return streams(m.type, (x.behaviorHints && x.behaviorHints.defaultVideoId) || m.id, x.name, full);
        var first = eps.querySelector('.ep.current') || eps.querySelector('.ep'); if (first) focus(first); else toast(ready ? 'No hay episodios disponibles' : 'Aún se está cargando la ficha');
      }), yt && focusable('div', 'btn', 'Tráiler', function () { trailer(yt, x.name); }), fav, !series && focusable('div', 'btn', seen ? '✓ Vista' : 'Marcar como vista', function () { setWatched(m, !seen); draw(now[0], now[1]); focus([].filter.call(el.querySelectorAll('.acts .btn'), function (b) { return /vista$/i.test(b.textContent); })[0]); }),
        !resume && series && focusable('div', 'btn', 'Volver', leaveDetail)));
    var people = same ? kept.people : h('div', 'people'), more = same ? kept.more : h('div', 'more'); kept.people = people; kept.more = more;
    add(info, people); add(el, add(page, add(hero, art, info), eps, more));
    if (!ready) ghosts(people);
    if (ready && !same) { cast(people, x, m.id); related(more, x, m); }
    if (series && ready) { if ((x.videos || []).length) episodes(eps, x, full); else add(eps, h('div', 'msg', 'No se han podido cargar los episodios.'), focusable('div', 'btn retry', 'Reintentar', get)); }
    var all = el.querySelectorAll('.f');
    if (top_().el === el) { if (!document.activeElement.closest('#side')) focus(all[Math.max(0, had)]); }
    else layers.forEach(function (l) { if (l.el === el) l.last = all[0]; });
  }
  function get() {
    draw(m, false);
    details(m).then(function (x) {
      if (m.type === 'series' && followed(m.id) && x.videos) { keepEpisodes(m.id, x); catchUp(); }
      if (!closed) draw(x, true);
    });
  }
  get();
}
/* Reparto: fotos del addon si las trae; si no, de Wikidata, buscando por el identificador exacto de IMDb. */
var castCache = {};
function ghosts(box) { // siluetas con brillo mientras llega el reparto
  for (var i = 0; i < 8; i++) add(box, add(h('div', 'person ghost'), h('div', 'face'), h('div', 'bar'), h('div', 'bar small')));
}
function cast(box, x, id) {
  var own = ((x.app_extras && x.app_extras.cast) || []).map(function (p) { return { name: p.name, role: p.character, photo: p.photo, who: p.who }; }), by = (x.more && x.more.by) || [];
  var names = (x.cast || []).map(function (n) { return { name: n }; });
  function draw(list) {
    var at = [].indexOf.call(box.children, document.activeElement);
    clear(box); box.style.minHeight = list.length || by.length ? '' : 0;
    by.concat(list).slice(0, 8).forEach(function (p) { // primero, quien la dirige
      var face = h('div', 'face', p.name.split(/\s+/).map(function (w) { return w.charAt(0); }).slice(0, 2).join('').toUpperCase());
      if (/^https?:/.test(p.photo || '')) { var i = h('img'); i.alt = ''; i.onerror = function () { i.style.display = 'none'; }; i.src = p.photo; add(face, i); }
      add(box, add(tmdbKey() ? focusable('div', 'person', null, function () { if (p.who) personPage(p.who); else openPerson(p.name, x.more); }) : h('div', 'person'), face, h('div', 'pname', p.name), p.role && h('div', 'prole', p.role)));
    });
    if (at >= 0) focus(box.children[at] || box.lastChild);
  }
  if (own.some(function (p) { return p.photo; })) return draw(own);
  var imdb = x.imdb_id || id;
  if (names.length) draw(names); else if (/^tt\d+$/.test(imdb)) ghosts(box);
  if (!/^tt\d+$/.test(imdb)) return draw(names);
  var q = 'SELECT ?p ?pLabel (SAMPLE(?i) AS ?img) (SAMPLE(?cl) AS ?rol) (MAX(?l) AS ?links) WHERE { ?f wdt:P345 "' + imdb + '"; p:P161 ?s. ?s ps:P161 ?p. ?p wikibase:sitelinks ?l.' +
    ' OPTIONAL { ?p wdt:P18 ?i } OPTIONAL { ?s pq:P453 ?c. ?c rdfs:label ?cl. FILTER(LANG(?cl) = "es") } SERVICE wikibase:label { bd:serviceParam wikibase:language "es,en,mul". } } GROUP BY ?p ?pLabel LIMIT 80';
  castCache[imdb] = castCache[imdb] || getJSON('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), 10000);
  castCache[imdb].then(function (r) {
    function key(n) { return n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
    var first = names.map(function (p) { return key(p.name); });
    var list = r.results.bindings.filter(function (b) { return !/^Q\d+$/.test(b.pLabel.value); }).map(function (b) {
      var at = first.indexOf(key(b.pLabel.value));
      return { name: b.pLabel.value, role: b.rol && b.rol.value, photo: b.img && b.img.value.replace(/^http:/, 'https:') + '?width=240',
        // Primero los protagonistas que marca el catálogo; luego los que tienen personaje y foto.
        rank: at >= 0 ? 1e6 - at : (b.rol ? 2e3 : 0) + (b.img ? 1e3 : 0) + Math.min(999, +b.links.value) };
    });
    names.forEach(function (p, i) { if (!list.some(function (l) { return key(l.name) === first[i]; })) list.push({ name: p.name, rank: 1e6 - i }); });
    draw(list.sort(function (a, b) { return b.rank - a.rank; }));
  }).catch(function () { delete castCache[imdb]; draw(names); });
}
function holdable(hold, cls, text, run) { var e = focusable('div', cls, text, run); e.hold = hold; return e; }
function episodes(box, x, full) {
  var by = {}, rec = followed(full.id) || {}, at = rec.video, current = null;
  function num(v) { return v.episode || v.number || 0; }
  (x.videos || []).forEach(function (v) { var s = v.season || 0; (by[s] = by[s] || []).push(v); if (v.id === at) current = s; });
  var keys = Object.keys(by).map(Number).sort(function (a, b) { return (a || 999) - (b || 999); });
  if (!keys.length) return;
  if (current == null) current = keys[0];
  var pills = h('div', 'pills'), list = h('div', 'eps'), tools = h('div', 'pills tools'), moved = false;
  add(box, heading('Episodios'), pills, tools, list);
  function mark(vids, on) {
    var w = load('watched', {}), p = load('progress', {});
    vids.forEach(function (v) { if (on) { w[v.id] = 1; delete p[v.id]; } else delete w[v.id]; });
    save('watched', w); save('progress', p);
    // Si se marca el capítulo por el que se iba, toca el siguiente sin ver.
    while (on && at && w[at]) { moved = true; var n = nextOf(full, at); if (!n) break; at = n.id; rec = Object.assign({}, rec, { video: n.id, ep: n.ep, t: 0, d: 0 }); }
    if (moved) follow(full, { video: rec.video, ep: rec.ep, t: 0, d: 0 });
  }
  function toggle(vids, on, where) { // «where»: capítulo que debe quedar seleccionado, o -1 para el botón de temporada
    var s = current; mark(vids, on);
    if (moved) { moved = false; top_().refresh(); [].filter.call(top_().el.querySelectorAll('.pills .pill'), function (p) { return p.season === s; })[0].click(); }
    else { draw(); drawTools(); }
    focus(where < 0 ? top_().el.querySelector('.tools .pill') : top_().el.querySelectorAll('.eps .ep')[where]);
  }
  function drawTools() {
    clear(tools); var w = load('watched', {}), every = by[current].every(function (v) { return w[v.id]; });
    add(tools, focusable('div', 'pill', every ? '✓ Temporada vista' : 'Marcar temporada vista', function () { toggle(by[current], !every, -1); }),
      h('small', '', 'Mantén pulsado OK sobre un capítulo para marcarlo como visto.'));
  }
  keys.forEach(function (s) {
    var p = focusable('div', 'pill', s ? 'Temporada ' + s : 'Especiales', function () { current = s; draw(); drawTools(); });
    p.season = s; add(pills, p);
  });
  function draw() {
    clear(list); var watched = load('watched', {}), progress = load('progress', {});
    [].forEach.call(pills.children, function (p) { // ✓ en las temporadas vistas y una raya roja en las que van a medias
      var all = by[p.season], n = all.filter(function (v) { return watched[v.id]; }).length, label = p.season ? 'Temporada ' + p.season : 'Especiales';
      p.classList.toggle('on', p.season === current); p.classList.toggle('full', n === all.length); p.textContent = (n === all.length ? '✓ ' : '') + label;
      if (n && n < all.length) { var b = h('i'); b.style.width = Math.max(8, n / all.length * 100) + '%'; add(p, add(h('div', 'part'), b)); }
    });
    by[current].sort(function (a, b) { return num(a) - num(b); }).forEach(function (v) {
      var d = v.released || v.firstAired, name = v.title || v.name || 'Episodio', pic = h('div', 'pic'), txt = h('div', 'txt');
      if (v.thumbnail) { var i = h('img'); i.loading = 'lazy'; i.alt = ''; i.onerror = function () { i.style.display = 'none'; }; i.src = v.thumbnail; add(pic, i); }
      var later = epDate(v) > Date.now(), on = v.id === at, sec = progress[v.id] || (on && rec.t) || 0;
      if (on && sec && rec.d) { var b = h('div'); b.style.width = Math.max(3, Math.min(100, sec / rec.d * 100)) + '%'; add(pic, add(h('div', 'seen'), b)); }
      add(txt, h('div', 'kind', 'E' + num(v) + (sec ? '  ·  ' + (on ? 'Vas por ' : 'Hasta ') + clock(sec) : on ? '  ·  Te toca este' : '')), h('div', 'eptitle', name), h('div', 'epdesc', v.overview || v.description || (d && !later ? new Date(d).toLocaleDateString('es-ES') : '')));
      if (later) txt.lastChild.textContent = 'Sale el ' + dayName(epDate(v));
      else if (!watched[v.id] && v.season > 0 && isRecent(epDate(v))) add(pic, h('div', 'tick', 'Nuevo'));
      if (watched[v.id]) add(pic, h('div', 'tick', '✓ Visto'));
      add(list, add(holdable(function () { toggle([v], !watched[v.id], by[current].indexOf(v)); }, 'ep' + (on ? ' current' : '') + (later ? ' later' : '') + (watched[v.id] ? ' watched' : ''), null, function () {
        var ep = 'T' + (v.season || 0) + ' E' + num(v); streams(full.type, v.id, x.name + ' · ' + ep, full, ep); }), pic, txt));
    });
  }
  draw(); drawTools();
}
/* ---------- Enlaces ---------- */
// Código de país de la bandera -> [nombre, abreviatura]. Las banderas se dibujan en CSS porque Windows no trae las de emoji.
var LANGS = { es: ['Español', 'ESP'], mx: ['Latino', 'LAT'], gb: ['Inglés', 'ING'], jp: ['Japonés', 'JAP'], it: ['Italiano', 'ITA'], fr: ['Francés', 'FRA'], de: ['Alemán', 'ALE'], pt: ['Portugués', 'POR'], ru: ['Ruso', 'RUS'], kr: ['Coreano', 'COR'], cn: ['Chino', 'CHI'], nl: ['Neerlandés', 'NEE'], pl: ['Polaco', 'POL'], ua: ['Ucraniano', 'UCR'], se: ['Sueco', 'SUE'], no: ['Noruego', 'NOR'], dk: ['Danés', 'DAN'], fi: ['Finés', 'FIN'], tr: ['Turco', 'TUR'], 'in': ['Hindi', 'HIN'], cz: ['Checo', 'CHE'], hu: ['Húngaro', 'HUN'], ro: ['Rumano', 'RUM'], bg: ['Búlgaro', 'BUL'], rs: ['Serbio', 'SRB'], hr: ['Croata', 'CRO'], gr: ['Griego', 'GRI'], il: ['Hebreo', 'HEB'], sa: ['Árabe', 'ARA'], id: ['Indonesio', 'IND'], th: ['Tailandés', 'TAI'], vn: ['Vietnamita', 'VIE'] };
var SAME = { us: 'gb', br: 'pt', tw: 'cn', ae: 'sa', ar: 'mx' };
var WORDS = [['es', /\b(castellano|espa[nñ]ol|spanish|spa|esp)\b/i], ['mx', /\b(latino|lat)\b/i], ['gb', /\b(ingl[eé]s|english|eng)\b/i], ['it', /\b(italian[o]?|ita)\b/i], ['fr', /\b(french|fran[cç][eé]s|vff|truefrench)\b/i], ['de', /\b(german|alem[aá]n)\b/i], ['jp', /\b(japanese|japon[eé]s|jpn)\b/i]];
var LATIN = /\b(latino|latin|lat|latam|hispano|es-(419|mx))\b/i, SPAIN = /\b(castellano|castilian|cast|european|espa[nñ]a|spain|es-es)\b/i;
// Del código de idioma de una pista («spa», «en-US») a la bandera.
var ISO = { spa: 'es', eng: 'gb', en: 'gb', ita: 'it', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de', por: 'pt', jpn: 'jp', ja: 'jp', rus: 'ru', kor: 'kr', ko: 'kr', zho: 'cn', chi: 'cn', zh: 'cn', nld: 'nl', dut: 'nl', pol: 'pl', ukr: 'ua', uk: 'ua', swe: 'se', sv: 'se', nor: 'no', nob: 'no', nb: 'no', dan: 'dk', da: 'dk', fin: 'fi', tur: 'tr', hin: 'in', hi: 'in', ces: 'cz', cze: 'cz', cs: 'cz', hun: 'hu', ron: 'ro', rum: 'ro', bul: 'bg', srp: 'rs', sr: 'rs', hrv: 'hr', ell: 'gr', gre: 'gr', el: 'gr', heb: 'il', he: 'il', ara: 'sa', ar: 'sa', ind: 'id', tha: 'th', vie: 'vn', vi: 'vn', cat: 'ct', ca: 'ct' };
function trackLang(t) {
  var c = (t.language || '').toLowerCase().split(/[-_]/)[0], l = ISO[c] || c;
  if (l === 'es' && LATIN.test(t.language + ' ' + t.label)) l = 'mx';
  return LANGS[l] ? l : null;
}
// Idiomas que solo salen en subtítulos: nombre y, si la hay, bandera.
var MORE_LANGS = { pob: ['Portugués de Brasil', 'br'], cat: ['Catalán', 'ct'], glg: ['Gallego'], eus: ['Euskera'], baq: ['Euskera'], slk: ['Eslovaco'], slo: ['Eslovaco'], slv: ['Esloveno'], est: ['Estonio', 'ee'], lit: ['Lituano', 'lt'], lav: ['Letón', 'lv'], isl: ['Islandés', 'is'], ice: ['Islandés', 'is'], fas: ['Persa', 'ir'], per: ['Persa', 'ir'], bos: ['Bosnio'], mkd: ['Macedonio'], mac: ['Macedonio'], sqi: ['Albanés'], alb: ['Albanés'], msa: ['Malayo'], may: ['Malayo'], ben: ['Bengalí', 'bd'], urd: ['Urdu'], tam: ['Tamil'], tel: ['Telugu'], mal: ['Malabar'], kan: ['Canarés'], sin: ['Cingalés'], mya: ['Birmano'], bur: ['Birmano'], khm: ['Jemer'], tgl: ['Tagalo'], fil: ['Tagalo'], aze: ['Azerí'], bel: ['Bielorruso'], kat: ['Georgiano'], geo: ['Georgiano'], hye: ['Armenio'], arm: ['Armenio'], kaz: ['Kazajo'], kur: ['Kurdo'], mon: ['Mongol'], som: ['Somalí'], tat: ['Tártaro'], epo: ['Esperanto'], swa: ['Suajili'], afr: ['Afrikáans'], lat: ['Latín'], zht: ['Chino tradicional', 'cn'], zhe: ['Chino e inglés', 'cn'], zhc: ['Chino cantonés', 'cn'] };
function subLang(code) {
  var c = String(code || '').trim(), low = c.toLowerCase(), m = MORE_LANGS[low], l;
  if (/^(spl|spa?-?(la|mx|419)|es-(la|mx|ar|419))$/.test(low)) l = 'mx'; else if (/^(pt-br|pb)$/.test(low)) m = MORE_LANGS.pob; else if (low === 'spn') l = 'es';
  if (m) return { name: m[0], flag: m[1], code: low };
  l = l || trackLang({ language: c, label: '' }) || (WORDS.filter(function (w) { return c.length > 3 && w[1].test(c); })[0] || [])[0];
  return l ? { name: LANGS[l][0], flag: l, code: low } : { name: c || 'Sin indicar', code: low.slice(0, 3) };
}
// Qué pista de audio es la de España. Muchas dicen solo «español»: entonces se sigue el orden en que las nombra el archivo.
function spanishTrack(tracks, file) {
  var es = [];
  [].forEach.call(tracks, function (t, i) {
    var text = (t.language || '') + ' ' + (t.label || '');
    if (/^(es|spa)\b/i.test(t.language || '') || /castellano|espa[nñ]ol|spanish/i.test(text) || SPAIN.test(text)) es.push({ i: i, t: text });
  });
  var spain = es.filter(function (x) { return SPAIN.test(x.t); })[0]; if (spain) return spain.i;
  var plain = es.filter(function (x) { return !LATIN.test(x.t); });
  if (!plain.length) return es.length ? es[0].i : -1;
  if (plain.length === es.length && plain.length > 1) {
    var lat = (file || '').search(LATIN), cas = (file || '').search(/\b(castellano|cast|espa[nñ]ol|spanish|spa|esp)\b/i);
    if (lat >= 0 && cas > lat) return plain[1].i;
  }
  return plain[0].i;
}
// Los enlaces «RD download» aún no están en Real-Debrid: van al final, sin alterar el resto del orden.
// Señales de que el español es el de España: lo dice el nombre o viene de una web española. «Spa», «Multi» o la bandera sola no bastan.
var SURE = /\b(castellano|vastellano|castilian|esp|es-en|es-es|espa[nñ]ol (de )?esp(a[nñ]a)?|spanish[-_ ]english)\b|mejortorrent|wolfmax|dontorrent|grantorrent|elitetorrent|atomohd|atomixhq|newpct|pctestrenos|pctnew|pctmix|divxtotal|todotorrent|planetatorrent|sinsitio|hdolimpo/i;
function late(s) { return /\bdownload\b/i.test(s.name || ''); }
function readyFirst(list) {
  return list.filter(function (x) { return !late(x.s); }).concat(list.filter(function (x) { return late(x.s); }));
}
// De mayor a menor peso; los que no lo indican, después.
function bySize(list, lang) {
  function mb(d) { var m = /([\d.,]+)\s*([KMGT])i?B/i.exec(d.size || ''); return m ? parseFloat(m[1].replace(',', '.')) * { K: 1 / 1024, M: 1, G: 1024, T: 1048576 }[m[2].toUpperCase()] : -1; }
  function mixed(d) { return lang === 'es' && (d.doubt || d.langs.indexOf('mx') >= 0) ? 1 : 0; } // con Español marcado, primero el castellano seguro
  return list.map(function (d, n) { return { d: d, n: n, mb: mb(d), x: mixed(d) }; }).sort(function (a, b) { return a.x - b.x || b.mb - a.mb || a.n - b.n; }).map(function (x) { return x.d; });
}
// Calidades que se pueden ocultar en Ajustes: clave, nombre y cómo se reconoce en el texto del enlace.
var QUALITIES = {
  'Resolución': [['8k', '8K', /4320p|\b8k\b/i], ['4k', '4K', /2160p|\b4k\b|\buhd\b/i], ['1080', '1080p', /1080[pi]/i], ['720', '720p', /720p/i], ['sd', '480p o menos', /\b(480|576|360|240)[pi]\b/i],
    ['cam', 'Grabado en cine', /\b(hd-?cam(rip)?|cam-?rip|telesync|hd-?ts|ts-?rip|telecine|hd-?tc|(dvd|hd)?-?screener|dvd-?scr)\b/i, /\bCAM\b|[ .\-\[(]TS[ .\-\])]/], ['none', 'Sin indicar']],
  'Formato': [['dv', 'Dolby Vision', /\bDV\b|dolby.?vision|\bdovi\b/i], ['hdr', 'HDR', /\bhdr(10)?(\+|plus)?(?![a-z0-9])/i], ['remux', 'REMUX', /remux/i], ['3d', '3D', /\b3d\b|\bh?-?(sbs|ou)\b.*\b3d\b/i], ['av1', 'AV1', /\bav1\b/i]]
};
function qualities(text) { // solo cuenta una resolución, la mayor; «Sin indicar» si no hay ninguna
  var out = []; text = text.replace(/_/g, ' ').replace(/\b4k[\s._-]*(digital(ly)?[\s._-]*)?remaster\w*/gi, ' ');
  if (/\b(1080[pi]|720p)/i.test(text)) text = text.replace(/\buhd\b/gi, ' '); // «1080p UHD BluRay»: sacado de un 4K, pero es 1080p
  function is(q) { return q[2] && q[2].test(text) || q[3] && q[3].test(text); }
  QUALITIES['Resolución'].slice(0, 5).some(function (q) { return is(q) && out.push(q[0]); });
  if (!out.length) out.push('none');
  if (is(QUALITIES['Resolución'][5])) out.push('cam');
  QUALITIES.Formato.forEach(function (q) { if (is(q)) out.push(q[0]); });
  return out;
}
function qualitySettings(box, changed) {
  add(box, h('h2', '', 'Calidades'), h('p', '', 'Pulsa una para mostrarla u ocultarla en la lista de enlaces. Se guarda al momento en este dispositivo.'));
  Object.keys(QUALITIES).forEach(function (group) {
    var row = h('div', 'pills quals'); add(box, h('div', 'qlabel', group), row);
    QUALITIES[group].forEach(function (q) {
      var b = focusable('div', 'pill', null, function () {
        var off = hiddenQualities(), i = off.indexOf(q[0]); if (i < 0) off.push(q[0]); else off.splice(i, 1);
        save('hideq', off); paint(); if (changed) changed();
      });
      function paint() { var off = hiddenQualities().indexOf(q[0]) >= 0; b.classList.toggle('off', off); b.textContent = (off ? '✕  ' : '✓  ') + q[1]; }
      paint(); add(row, b);
    });
  });
}
function hiddenQualities() { return load('hideq', ['cam', '3d', 'av1']); }
function allowed(q) { var off = hiddenQualities(); return !q.some(function (k) { return off.indexOf(k) >= 0; }); }
function describe(s, addon) {
  var hints = s.behaviorHints || {}, body = s.title || s.description || '', text = [s.name, body, hints.filename].filter(Boolean).join('\n');
  var langs = [], tags = [], m, flag = /\uD83C([\uDDE6-\uDDFF])\uD83C([\uDDE6-\uDDFF])/g;
  function put(l) { l = SAME[l] || l; if (langs.indexOf(l) < 0) langs.push(l); }
  while ((m = flag.exec(text))) put(String.fromCharCode(m[1].charCodeAt(0) - 0xDDE6 + 97, m[2].charCodeAt(0) - 0xDDE6 + 97));
  // Sin contar los idiomas que solo se mencionan como subtítulos.
  var spoken = text.replace(/\b(vose|(multi)?subs?(t[ií]tulos|titles|titulado)?)\b[^\n|\])]*/gi, ' ').replace(/\b(espa[nñ]ol|spanish)[\s._(\[-]*(latino|latin)\b/gi, 'latino').replace(/\bspanish[\s._-]*subs?\w*/gi, ' ');
  WORDS.forEach(function (w) { if (w[1].test(spoken)) put(w[0]); });
  // «Dual-Lat» con bandera de España: algunos addons la ponen a todo lo que es español. Si solo se nombra el latino, es latino.
  if (langs.indexOf('es') >= 0 && LATIN.test(spoken) && !WORDS[0][1].test(spoken)) langs.splice(langs.indexOf('es'), 1, 'mx');
  langs = langs.filter(function (l, i) { return langs.indexOf(l) === i; });
  langs.sort(function (a, b) { var o = ['es', 'mx', 'gb']; return (o.indexOf(a) + 99) % 99 - (o.indexOf(b) + 99) % 99; });
  var doubt = langs.indexOf('es') >= 0 && !SURE.test(spoken); // puede ser latino
  function tag(re, name) { if (re.test(text)) tags.push(name); }
  var qual = qualities(text), res = { '8k': '8K', '4k': '4K', 1080: '1080p', 720: '720p' }[qual[0]]; if (res) tags.push(res);
  if (qual.indexOf('sd') >= 0) tags.push('SD'); if (qual.indexOf('cam') >= 0) tags.push('CAM'); if (qual.indexOf('3d') >= 0) tags.push('3D'); if (qual.indexOf('av1') >= 0) tags.push('AV1');
  tag(/\bDV\b|dolby.?vision/i, 'Dolby Vision');
  if (/hdr10\+|hdr10plus/i.test(text)) tags.push('HDR10+'); else tag(/\bhdr(10)?\b/i, 'HDR');
  tag(/remux/i, 'REMUX'); tag(/atmos/i, 'Atmos'); tag(/truehd/i, 'TrueHD'); tag(/\bdts\b/i, 'DTS');
  var size = /([\d.,]+)\s?([GM]i?B)\b/i.exec(text), seeds = /\uD83D\uDC64\s*(\d+)/.exec(text);
  return { s: s, addon: addon, qual: qual, langs: langs, doubt: doubt, multi: /\bmulti\b/i.test(spoken), dual: /\bdual\b/i.test(spoken), tags: tags, size: size && size[1] + ' ' + size[2].toUpperCase(), seeds: seeds && seeds[1],
    file: hints.filename || body.split('\n')[0] || (s.name || '').replace(/\n/g, ' '), name: (s.name || addon).replace(/\n/g, ' ') };
}
function flagOf(l, doubt) {
  var k = LANGS[l] || [l.toUpperCase(), l.toUpperCase()], e = h('span', 'lang' + (l === 'es' ? (doubt ? ' doubt' : ' mine') : ''));
  return add(e, h('i', 'flag fl-' + l), h('b', '', l === 'es' && doubt ? 'ESP o LAT' : k[1]));
}
function linkRow(d, run) {
  var r = focusable('div', 'row link', null, run), body = h('div', 'linkbody'), tags = h('div', 'tags'), audio = h('div', 'audio');
  d.tags.forEach(function (t) { add(tags, h('span', '', t)); });
  add(tags, d.size && h('em', '', d.size), d.seeds && h('em', '', d.seeds + ' fuentes'));
  add(audio, h('small', '', d.multi || d.langs.length > 2 ? 'Multi audio' : d.dual ? 'Audio dual' : 'Audio'));
  d.langs.slice(0, 7).forEach(function (l) { add(audio, flagOf(l, d.doubt)); });
  if (d.langs.length > 7) add(audio, h('b', 'more', '+' + (d.langs.length - 7)));
  if (!d.langs.length) add(audio, h('small', '', 'sin indicar'));
  add(body, h('div', 'linkname', d.name), h('div', 'file', d.file), tags, audio);
  return add(r, h('div', 'playico', '▶'), body);
}
function needAddon(type, id, title, meta, ep) {
  var broken = addons.some(function (a) { return a.error; }), el = h('div', 'pane wide need');
  add(el, h('h2', '', 'Falta un addon de enlaces'),
    h('p', '', broken ? 'Alguno de tus addons no responde y los demás no ofrecen enlaces para este título. Vuelve a intentarlo o revisa Ajustes.'
      : 'Guimar todavía no tiene ningún addon que dé enlaces para este título. Envía su enlace desde el móvil, o trae los de tu cuenta de Stremio.'),
    focusable('div', 'btn main', 'Añadir con el móvil', function () { phoneAdd(function () { pop(); streams(type, id, title, meta, ep); }); }),
    focusable('div', 'btn', 'Traer de Stremio', function () { importQR(function () { pop(); streams(type, id, title, meta, ep); }); }), h('p', 'small', 'O pega el enlace del addon, el que termina en manifest.json, y pulsa Intro:'),
    addonField(function () { pop(); streams(type, id, title, meta, ep); }),
    h('p', 'small', 'Lo encuentras en la página de configuración del addon, después de poner tu Real-Debrid, con la opción de copiar el enlace. Solo se guarda en este dispositivo.'),
    focusable('div', 'btn', 'Volver', pop));
  push(el); focus(el.querySelector('.f'));
}
function streams(type, id, title, meta, ep) {
  var src = addons.filter(function (a) { return supports(a, 'stream', type, id); }), closed = false, pending = src.length, torrents = 0;
  if (!src.length) return needAddon(type, id, title, meta, ep);
  var found = src.map(function () { return []; }), failed = [], only = null, every = false, rdNote = null, lang = 'es', auto = null; // siempre se empieza por español; auto es el enlace marcado sin que nadie lo elija
  var el = h('div', 'pane wide'), bar = h('div', 'filters'), info = h('div', 'msg'), list = h('div', 'list');
  add(el, h('h2', '', 'Elige un enlace'), bar, list);
  push(el, function () { closed = true; }); document.activeElement.blur();
  function choose(label, options, flag) {
    var b = focusable('div', 'btn select', null, function () { dropdown(b, options()); });
    add(bar, add(b, add(h('span'), flag && h('em', 'flag in fl-' + flag), document.createTextNode(label)), h('i')));
  }
  function draw(refocus) {
    var a = document.activeElement, at = [].indexOf.call(bar.children, a), cur = a && a.link, raw = readyFirst(bySize([].concat.apply([], found), lang)), all = every ? raw : raw.filter(function (d) { return allowed(d.qual); });
    clear(bar); clear(list);
    choose(only || 'Todos los addons', function () {
      var names = []; all.forEach(function (d) { if (names.indexOf(d.addon) < 0) names.push(d.addon); });
      return [{ label: 'Todos los addons', sel: !only, run: function () { only = null; draw(0); } }].concat(names.map(function (n) {
        return { label: n, sel: n === only, run: function () { only = n; draw(0); } };
      }));
    });
    choose(lang ? 'Audio: ' + LANGS[lang][0] : 'Cualquier audio', function () {
      var have = []; all.forEach(function (d) { d.langs.forEach(function (l) { if (LANGS[l] && have.indexOf(l) < 0) have.push(l); }); });
      if (lang && have.indexOf(lang) < 0) have.unshift(lang);
      have = Object.keys(LANGS).filter(function (l) { return have.indexOf(l) >= 0; });
      function set(l) { lang = l; draw(1); }
      return [{ label: 'Cualquier audio', sel: !lang, run: function () { set(null); } }].concat(have.map(function (l) { return { label: LANGS[l][0], flag: l, sel: l === lang, run: function () { set(l); } }; }));
    }, lang);
    function fits(d) { return (!only || d.addon === only) && (!lang || d.langs.indexOf(lang) >= 0); }
    var shown = all.filter(fits), target = null, hid = raw.filter(function (d) { return fits(d) && !allowed(d.qual); }).length;
    function flip() { every = !every; draw(2); }
    if (hid) add(bar, focusable('div', 'btn hid', every ? 'Volver a ocultar ' + hid : hid + (hid > 1 ? ' ocultos' : ' oculto') + ' por calidad', flip));
    shown.forEach(function (d) { var r = linkRow(d, function () { open(d.s, type, id, title, meta, ep, d.addon); }); r.link = d; if (d === cur && d !== auto) target = r; add(list, r); });
    var notes = [], rest = all.filter(function (d) { return !only || d.addon === only; }).length;
    if (!pending && !shown.length && hid) add(list, focusable('div', 'btn', hid > 1 ? 'Ver los ' + hid + ' enlaces ocultos' : 'Ver el enlace oculto', function () { every = true; draw(2); }));
    if (!pending && !shown.length && lang && rest) add(list, focusable('div', 'btn', 'Ver los ' + rest + ' enlaces con cualquier audio', function () { lang = null; draw(1); }));
    if (!pending && !shown.length && failed.length) add(list, focusable('div', 'btn', 'Reintentar', function () { pop(); streams(type, id, title, meta, ep); }));
    if (!pending && !raw.length && rdNote == null) { rdNote = ''; rdAccount().then(function (t) { rdNote = t; if (t && !closed) draw(); }); }
    if (rdNote) notes.push(rdNote);
    if (pending) notes.push('Buscando enlaces…');
    else if (!shown.length) notes.push(hid ? 'Los enlaces que hay tienen calidades que has ocultado en Ajustes.' : rest && lang ? 'Ningún enlace indica audio en ' + LANGS[lang][0].toLowerCase() + '. Puede que alguno lo tenga sin indicarlo.' : raw.length ? 'Ningún enlace coincide con los filtros.' : torrents ? 'Solo hay torrents directos, que Guimar no reproduce. Configura Real-Debrid en la página del addon y añade ese enlace.' : 'No hay enlaces para este título.');
    if (failed.length) notes.push('Sin respuesta: ' + failed.join(', ') + '.');
    info.textContent = notes.join(' '); add(list, info);
    // No mover la selección si hay un menú abierto encima.
    var next = refocus != null ? bar.children[refocus] || bar.lastChild : target || (at >= 0 ? bar.children[at] || bar.lastChild : list.querySelector('.f') || (pending ? null : bar.children[lang ? 1 : 0]));
    if (!target) auto = (next && next.link) || null;
    if (top_().el === el) focus(next);
    else layers.forEach(function (l) { if (l.el === el) l.last = next; });
  }
  draw();
  src.forEach(function (a, n) {
    ask(a, 'stream', type, id, null).then(function (r) {
      (r.streams || []).forEach(function (s) { if (/^https?:/.test(s.url || '')) found[n].push(describe(s, a.m.name)); else if (s.infoHash) torrents++; });
    }).catch(function () { failed.push(a.m.name); }).then(function () { pending--; if (!closed) draw(); });
  });
}

/* ---------- Tráiler ---------- */
function trailerOf(x) {
  if (x.trailer) return x.trailer.yt;
  var t = (x.trailerStreams || []).map(function (i) { return i.ytId; }).concat((x.trailers || []).map(function (i) { return i.source; }));
  return t.filter(function (i) { return /^[\w-]{11}$/.test(i || ''); })[0];
}
// App de YouTube de la tele: solo si el tráiler no se puede ver dentro de Guimar.
function youtubeApp(yt) {
  if (shell) return tellShell({ cmd: 'youtube', id: yt });
  if (!window.PalmServiceBridge) return toast('Este tráiler no se puede reproducir');
  var b = new window.PalmServiceBridge();
  b.onservicecallback = function (r) { try { if (!JSON.parse(r).returnValue) throw 0; } catch (e) { toast('No se ha podido abrir YouTube en la tele'); } };
  b.call('luna://com.webos.applicationManager/launch', JSON.stringify({ id: 'youtube.leanback.v4', params: { contentTarget: 'https://www.youtube.com/tv?v=' + yt } }));
}
var noEmbed = false; // esta tele no puede con el reproductor incrustado: no se vuelve a esperar
function trailer(yt, name) {
  if (noEmbed) return youtubeApp(yt);
  var el = h('div', 'layer player'), f = h('iframe', 'yt'), status = h('div', 'status', 'Cargando tráiler…'), over = false, timer, cover = h('div', 'ytcover');
  function fail(always) { if (over) return; if (always) noEmbed = true; pop(); youtubeApp(yt); }
  function heard(ev) {
    var d = ev.data; if (over || ev.source !== f.contentWindow || !d || !d.guimar) return;
    if (d.guimar === 'error') fail(false); // por ejemplo, el dueño no permite incrustarlo
    else if (d.guimar === 'state') {
      if (d.value === 1 || d.value === 3) { clearTimeout(timer); status.style.display = 'none'; }
      if (d.value === 0) pop();
    }
  }
  function tell(m) { if (f.contentWindow) f.contentWindow.postMessage(m, '*'); }
  f.allow = 'autoplay; encrypted-media'; f.title = 'Tráiler de ' + name;
  f.src = (window.GUIMAR_URL || '') + 'trailer.html#' + yt;
  window.addEventListener('message', heard);
  push(add(el, f, cover, status), function () { over = true; clearTimeout(timer); window.removeEventListener('message', heard); });
  top_().onKey = function (k) {
    if (k === 13 || k === 415 || k === 19) { tell({ cmd: 'toggle' }); return true; }
    if (k === 37 || k === 39) { tell({ cmd: 'seek', by: k === 37 ? -10 : 10 }); return true; }
    return k === 38 || k === 40;
  };
  cover.onclick = function () { tell({ cmd: 'toggle' }); }; // OK con el puntero del mando
  timer = setTimeout(function () { fail(true); }, 12000);
}

/* ---------- Reproductor ---------- */
function parseSubs(text) {
  function sec(t) { return t.trim().replace(',', '.').split(':').reduce(function (a, b) { return a * 60 + parseFloat(b); }, 0); }
  return text.replace(/\r/g, '').split(/\n\n+/).map(function (b) {
    var lines = b.split('\n'), i = lines.findIndex(function (l) { return l.indexOf('-->') > 0; }); if (i < 0) return null;
    var t = lines[i].split('-->');
    return { a: sec(t[0]), b: sec(t[1].trim().split(/\s/)[0]), text: lines.slice(i + 1).join('\n').replace(/<[^>]*>|\{\\[^}]*\}/g, '') };
  }).filter(Boolean);
}
// De qué versión sale un vídeo o un subtítulo, por su nombre: si coinciden, los tiempos suelen encajar.
var ORIGINS = [['cam', 'Grabado en cine', /\b(hd ?cam|cam ?rip|hd ?ts|telesync|hd ?tc|telecine|hdcam)\b/i], ['web', 'WEB', /\bweb ?(dl|rip)?\b/i], ['bluray', 'BluRay', /blu ?ray|\b(bd|br) ?(rip|remux)\b|\bbd\d*\b|\bremux\b/i], ['tv', 'TV', /\b(hdtv|dsr|pdtv|tv ?rip)\w*\b/i], ['dvd', 'DVD', /\bdvd/i], ['web', 'WEB', /\b(amzn|nf|dsnp|hmax|atvp|uhd web)\b/i]];
function originOf(text) { var t = String(text || '').replace(/[._\-\[\]()]+/g, ' '); return { t: ' ' + t.toLowerCase() + ' ', o: ORIGINS.filter(function (x) { return x[2].test(t); })[0], ext: /\b(extended|extendida|unrated|director'?s cut|final cut)\b/i.test(t), res: (/(2160|1080|720|480)p/i.exec(t) || [])[0] }; }
function matchSub(x, file) { // puntos y explicación de lo que encaja un subtítulo con el archivo
  var name = [x.movieReleaseName, x.subtitleFileName, x.releaseFormat].filter(Boolean).join(' '), s = originOf(name), f = originOf(file), p = 0;
  // El grupo va pegado a un guion al final («-SPARKS») o entre corchetes; «HDR» o el nombre del episodio no cuentan.
  var g = /(?:-|-\[|\[)([a-z0-9]+(?:\.[a-z]{2})?)\]?\s*$/i.exec(String(x.movieReleaseName || x.subtitleFileName || '').replace(/(\.(es|spa|eng?|lat))?\.srt$/i, '').trim());
  var group = g && !/^(hdr\d*|sdr|dv|hevc|[hx]26[45]|aac|ac3|dts|atmos|dl|rip|web|hd|s\d+e\d+|\d+p?)$/i.test(g[1]) ? g[1].replace(/\./g, ' ') : '';
  var twin = group.length > 2 && !/^(latino|espa|spanish|castell|\d+p?$)/i.test(group) && f.t.indexOf(' ' + group.toLowerCase() + ' ') >= 0, same = s.o && f.o && s.o[0] === f.o[0];
  if (twin) p += 40; if (same) p += 20; else if (s.o && f.o) p -= s.o[0] === 'cam' || f.o[0] === 'cam' ? 40 : 10;
  if (s.ext !== f.ext) p -= 25; if (s.res && s.res === f.res) p += 3;
  if (x.fpsMilli === 25000 && f.o && /web|bluray/.test(f.o[0])) p -= 8; // versión de televisión: se va descuadrando
  var fits = s.ext === f.ext && (twin ? '✓ Misma versión' : same ? '✓ Mismo origen' : '');
  return { p: p, note: [fits, s.o && s.o[1], s.ext && 'Extendida', /espa[nñ]a|castellano|castilian|european/i.test(name) && 'Castellano', /^(latino|espa|spanish|castell)/i.test(group) ? '' : group].filter(Boolean).join(' · ') };
}
function nextOf(meta, id) { // siguiente episodio ya estrenado, sin contar especiales
  function n(v) { return v.episode || v.number || 0; }
  var list = ((meta && meta.videos) || []).filter(function (v) { return v.season > 0; }).sort(function (a, b) { return a.season - b.season || n(a) - n(b); });
  var i = list.findIndex(function (v) { return v.id === id; }), v = i >= 0 && list[i + 1], d = v && (v.released || v.firstAired);
  return v && !(d && new Date(d) > new Date()) ? { id: v.id, ep: 'T' + v.season + ' E' + n(v), name: v.title || v.name || '', still: v.thumbnail } : null;
}
// Reproduce con el mismo enlace (o el mismo grupo, para otro episodio) que la última vez. Se pide de nuevo al addon
// en lugar de guardar la dirección, que puede caducar o llevar claves. Si no aparece, se abre la lista.
function autoplay(type, id, title, meta, ep, src) {
  var from = src && addons.filter(function (a) { return supports(a, 'stream', type, id) && a.m.name === src.addon; });
  if (!from || !from.length) return streams(type, id, title, meta, ep);
  var el = h('div', 'layer player'), closed = false, cancel = focusable('div', 'btn ytclose', 'Cancelar', pop);
  push(add(el, h('div', 'status', 'Preparando ' + title + '…'), cancel), function () { closed = true; }); focus(cancel);
  Promise.all(from.map(function (a) { return ask(a, 'stream', type, id).then(function (r) { return r.streams || []; }).catch(function () { return []; }); })).then(function (all) {
    if (closed) return;
    var list = readyFirst([].concat.apply([], all).filter(function (s) { return /^https?:/.test(s.url || ''); }).map(function (s) { return { s: s, k: linkKey(s, src.addon) }; }));
    function find(test) { return (list.filter(function (x) { return test(x.k); })[0] || {}).s; }
    var s = find(function (k) { return k.file === src.file; }) || find(function (k) { return src.group && k.group === src.group && allowed(k.qual); }) || find(function (k) { return k.name === src.name && allowed(k.qual); });
    pop();
    if (s) open(s, type, id, title, meta, ep, src.addon);
    else { toast('Ese enlace ya no está. Elige otro.'); streams(type, id, title, meta, ep); }
  });
}
function linkKey(s, addon) { var d = describe(s, addon); return { addon: addon, qual: d.qual, file: d.file, name: d.name, group: (s.behaviorHints || {}).bingeGroup }; }
var ICONS = {
  back: 'M20 12H4M11 5l-7 7 7 7', play: '!M7 4l13 8-13 8z', pause: '!M6 4h4v16H6zM14 4h4v16h-4z', next: '!M5 4l11 8-11 8zM17 4h2.5v16H17z',
  rew: 'M12 4a8.5 8.5 0 1 1-7.4 4.3M12 1L8.5 4 12 7', fwd: 'M12 4a8.5 8.5 0 1 0 7.4 4.3M12 1l3.5 3L12 7',
  eps: 'M3 10h13v10H3zM6 7h13v10M9 4h13v10', subs: 'M3 4h18v13h-9l-4 4v-4H3zM7 9h4M13 9h4M7 13h7', link: 'M4 6h16M4 12h16M4 18h16',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 11v6M12 7.4v.2'
};
function icon(name) { // los que empiezan por «!» van rellenos
  var ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path'), d = ICONS[name];
  s.setAttribute('viewBox', '0 0 24 24'); if (d[0] === '!') { s.setAttribute('class', 'solid'); d = d.slice(1); }
  p.setAttribute('d', d); s.appendChild(p); return s;
}
var SUBS = {
  size: ['Tamaño', ['Pequeño', 'Normal', 'Grande', 'Enorme'], 1],
  color: ['Color', ['Blanco', 'Amarillo', 'Gris claro'], 0],
  back: ['Fondo', ['Sin fondo', 'Suave', 'Negro'], 0],
  place: ['Posición', ['Abajo', 'Más arriba'], 0]
};
var POSTERS = ['Pequeño', 'Mediano', 'Grande'];
function posterSize(n) { // sin argumento, aplica el guardado
  if (n !== undefined) save('posters', { size: n });
  var now = load('posters', {}).size, c = document.documentElement.classList; if (!POSTERS[now]) now = 0;
  c.toggle('small', now === 0); c.toggle('large', now === 2); return now;
}
posterSize();
function subStyle() { var s = load('subs', {}), out = {}; Object.keys(SUBS).forEach(function (k) { out[k] = SUBS[k][1][s[k]] ? s[k] : SUBS[k][2]; }); return out; }
function resolution(w, t) { return w >= 7000 || t >= 4000 ? 3 : w >= 3000 || t >= 2000 ? 2 : w >= 1700 || t >= 1000 ? 1 : w >= 1200 || t >= 700 ? 0 : -1; }
function play(s, type, id, title, meta, ep, addon) {
  var el = h('div', 'layer player'), v = shell ? nativeVideo() : h('video'), under = v.native ? layers.map(function (l) { return l.el; }) : [], subs = h('div', 'subs'), status = h('div', 'status', 'Cargando vídeo…'), hud = h('div', 'hud');
  var fillBar = h('div', 'fill'), knob = h('div', 'knob'), bubble = h('div', 'bubble'), time = h('div', 'time', '–:––'), cues = [], subList = [], chosen = null, counts = {}, hideTimer, lastSave = 0, closed = false, next = type === 'series' ? nextOf(meta, id) : null, ended = false;
  var nextBox = h('div', 'nextbox hide'), src = addon && linkKey(s, addon), rec = (meta && followed(meta.id)) || {};
  // Punto en el que se quedó. Hasta que el vídeo no esté de verdad ahí, no se guarda nada, para no perderlo.
  var startAt = load('progress', {})[id] || (rec.video === id && rec.t) || 0, ready = !startAt, tries = 0, want = null, wantTimer, holdFrom = 0, lastSkip = 0;
  function leave() { while (top_().el !== el) pop(); pop(); while (top_().el.classList.contains('pane')) pop(); }
  function goNext() { ended = true; leave(); autoplay(type, next.id, meta.name + ' · ' + next.ep, meta, next.ep, src); }
  function start() { var p = v.play(); if (p) p.catch(function () {}); }
  function toggle() { if (v.paused) start(); else v.pause(); }
  // Los saltos seguidos se acumulan y el vídeo se mueve una sola vez, al soltar.
  function seekTo(t) {
    if (!isFinite(v.duration)) return;
    want = Math.min(v.duration - 1, Math.max(0, t)); ready = true; paint(); wake(); settle(holdFrom ? 1500 : 450);
  }
  function settle(ms) {
    clearTimeout(wantTimer);
    wantTimer = setTimeout(function () { holdFrom = 0; if (closed || want == null) return; v.currentTime = want; want = null; paint(); }, ms);
  }
  function seek(n) { seekTo((want == null ? v.currentTime : want) + n); }
  // Una pulsación son 10 s. Al mantenerla, la barra corre cada vez más, según el tiempo que se lleve pulsada.
  function scrub(sign) {
    var n = Date.now(), held = holdFrom ? n - holdFrom : 0, step = 10;
    if (holdFrom) step = Math.min(0.4, (n - lastSkip) / 1000) * (held < 1500 ? 40 : held < 3000 ? 100 : held < 5000 ? 220 : 400); else holdFrom = n;
    lastSkip = n; seek(sign * step);
  }
  function released(ev) { if (ev.keyCode === 37 || ev.keyCode === 39) { holdFrom = 0; if (want != null) settle(300); } }
  // Pantalla de pausa: a los 5 s sin tocar nada, con qué se está viendo y a qué hora acabaría.
  var rest = h('div', 'rest hide'), restTimer, restClock, restBox = null;
  function hour(ms) { var d = new Date(ms); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function resting() { return !rest.classList.contains('hide'); }
  function awake() { clearTimeout(restTimer); clearInterval(restClock); rest.classList.add('hide'); el.classList.remove('resting'); }
  function buildRest() {
    var name = h('div', 'rname', epName ? (ep ? ep + ' · ' : '') + epName : ep || ''), text = h('div', 'rtext', (type === 'series' ? me && (me.overview || me.description) : meta && meta.description) || '');
    var b = { clock: h('b'), left: h('span'), end: h('span'), fill: h('div', 'fill') };
    add(rest, add(h('div', 'rtop'), h('span', '', 'En pausa'), b.clock), add(h('div', 'rinfo'), meta ? titleBox(meta) : h('h1', '', title), name, text), add(h('div', 'rbar'), b.fill), add(h('div', 'rfoot'), b.left, b.end));
    var n = meta && meta.more && meta.more.id; // el capítulo, en español si TMDB lo tiene
    if (type === 'series' && me && n && tmdbKey()) tmdb('tv/' + n + '/season/' + me.season + '/episode/' + num(me), { language: 'es-ES' }).then(function (t) {
      if (t.overview) text.textContent = t.overview;
      if (t.name && !/^Episodio \d+$/.test(t.name)) name.textContent = (ep ? ep + ' · ' : '') + t.name;
    }).catch(function () {});
    return b;
  }
  function paintRest() {
    var left = v.duration - v.currentTime, mins = Math.max(1, Math.round(left / 60));
    restBox.clock.textContent = hour(Date.now()); restBox.fill.style.width = v.currentTime / v.duration * 100 + '%';
    restBox.left.textContent = 'Quedan ' + (mins < 60 ? '' : Math.floor(mins / 60) + ' h ') + (mins % 60 || mins < 60 ? mins % 60 + ' min' : '');
    restBox.end.textContent = 'Termina a las ' + hour(Date.now() + left * 1000);
  }
  function relax() {
    if (closed || !v.paused || v.ended || v.error || !ready || want != null || !isFinite(v.duration) || !v.duration || top_().el !== el) return;
    restBox = restBox || buildRest(); paintRest(); restClock = setInterval(paintRest, 15000);
    rest.classList.remove('hide'); el.classList.add('resting'); hud.classList.add('hide');
  }
  function wake() { awake(); if (v.paused) restTimer = setTimeout(relax, 5000); hud.classList.remove('hide'); clearTimeout(hideTimer); hideTimer = setTimeout(function () { if (!v.paused && top_().el === el) hud.classList.add('hide'); }, 4000); }
  function paint() {
    var t = want == null ? v.currentTime : want, d = v.duration, x = (isFinite(d) && d ? t / d * 100 : 0) + '%';
    fillBar.style.width = x; knob.style.left = x; bubble.style.left = x; bubble.textContent = clock(t); bar.classList.toggle('moving', want != null);
    if (isFinite(d)) time.textContent = clock(d - t);
  }
  // Avisos que no deben borrarse al empezar a sonar. fake: el addon ha mandado un vídeo corto de aviso en vez de la película.
  var fake = false, sticky = '', stall;
  function say(text) { clearTimeout(stall); status.textContent = sticky || text; }
  function warn(text) { sticky = text; say(''); wake(); rdAccount().then(function (t) { if (t && !closed) { sticky = t; say(''); wake(); } }); }
  function slowly() { clearTimeout(stall); stall = setTimeout(function () { if (!closed) say('El vídeo no termina de cargar. Puedes esperar o probar «Otro enlace».'); }, 20000); }
  function remember() {
    if (fake) return;
    if (!ended && (!ready || !v.duration)) return;
    var p = load('progress', {}), t = Math.floor(v.currentTime), done = ended || t >= v.duration * 0.95, keep = t > 10 && !done, now = (meta && followed(meta.id)) || {};
    delete p[id]; if (keep) p[id] = t;
    Object.keys(p).slice(0, -200).forEach(function (k) { delete p[k]; });
    save('progress', p);
    if (done) { var w = load('watched', {}); w[id] = 1; if (type === 'movie' && meta) w[meta.id] = 1; save('watched', w); }
    if (!meta) return;
    if (done && meta.type === 'movie') unfollow(meta.id);
    else if (done && next) follow(meta, { video: next.id, ep: next.ep, t: 0, d: 0, src: src });
    else if (done || keep) follow(meta, { video: id, ep: ep, t: done ? 0 : t, d: Math.floor(v.duration), src: src });
    else if (now.video === id && now.t) follow(meta, { t: 0 }); // se ha vuelto al principio a propósito
  }
  function ctl(cls, ic, label, run) { var b = focusable('div', 'ctl ' + cls, null, run); add(b, icon(ic), label && h('span', '', label)); return b; }
  function subtitles(x) {
    chosen = x; cues = []; shift = 0; drawSubs(); if (v.native) v.pickText(x && x.inner != null ? x.inner : -1); if (!x || x.inner != null) return;
    request_(x.url, {}, 20000).then(function (r) { if (!r.ok) throw new Error('subs'); if (chosen === x) cues = parseSubs(r.text); }).catch(function () { if (chosen !== x) return; chosen = null; toast('No se han podido cargar esos subtítulos'); });
  }
  // Los subtítulos se pintan aquí; shift son los segundos que se adelantan (o se retrasan, en negativo).
  var shift = 0, line = h('span'), styling = false; add(subs, line);
  function dress() { var c = subStyle(); subs.className = 'subs ' + Object.keys(c).map(function (k) { return k + c[k]; }).join(' '); }
  function drawSubs() {
    var t = v.currentTime + shift, text = cues.filter(function (c) { return t >= c.a && t <= c.b; }).map(function (c) { return c.text; }).join('\n');
    text = text || (styling ? 'Así se ven los subtítulos\ncon lo que has elegido' : ''); if (line.textContent !== text) line.textContent = text;
  }
  function subLook() {
    styling = true; el.classList.add('styling'); drawSubs();
    var list = pane('Aspecto de los subtítulos', null, function () { styling = false; el.classList.remove('styling'); drawSubs(); }), first = null;
    Object.keys(SUBS).forEach(function (k) {
      var row = h('div', 'pills'), all = SUBS[k][1].map(function (name, n) {
        var b = focusable('div', 'pill', null, function () { var c = subStyle(); c[k] = n; save('subs', c); dress(); mark(); });
        if (k === 'color') add(b, h('i', 'dot color' + n)); add(b, h('span', '', name)); add(row, b); return b;
      });
      function mark() { var now = subStyle()[k]; all.forEach(function (b, n) { b.classList.toggle('on', n === now); }); }
      mark(); first = first || all[subStyle()[k]]; add(list, h('h3', '', SUBS[k][0]), row);
    });
    var tell = h('p', 'dim'), times = h('div', 'pills');
    function told() { tell.textContent = (chosen && chosen.inner != null ? 'Estos van dentro del archivo y no se pueden mover.' : !chosen ? 'Activa antes unos subtítulos para poder moverlos.' : !shift ? 'Ahora: sin mover.' : 'Ahora: salen ' + String(Math.abs(shift)).replace('.', ',') + ' s ' + (shift > 0 ? 'antes.' : 'después.')) + ' Vale solo para este vídeo; lo demás se guarda para todos.'; }
    [['Antes 0,5 s', 0.5], ['Después 0,5 s', -0.5]].forEach(function (x) { add(times, focusable('div', 'pill', x[0], function () { if (!chosen || chosen.inner != null) return; shift += x[1]; told(); drawSubs(); })); });
    told(); add(list, h('h3', '', 'Si van descuadrados'), times, tell); focus(first);
  }
  function info() {
    var d = describe(s, addon || ''), box = h('div', 'infobox'), timer, mute = 'El dispositivo no lo indica';
    function sizeOf() { var m = /([\d.,]+) ([GM])/.exec(d.size || ''); return m ? parseFloat(m[1].replace(',', '.')) * (m[2] === 'G' ? 1073741824 : 1048576) : 0; }
    function row(name, value, extra, cls) { if (value) add(box, add(h('div', 'inforow'), h('span', '', name), add(h('b', '', value), extra && h('em', cls, extra)))); }
    function paintInfo() {
      var w = v.videoWidth, t = v.videoHeight, real = w ? resolution(w, t) : null, said = { '8k': 3, '4k': 2, 1080: 1, 720: 0, sd: -1 }[d.qual[0]], names = { 3: '8K', 2: '4K', 1: '1080p', 0: '720p', '-1': 'menos de 720p' };
      var tr = v.audioTracks || [], ahead = null, now = v.currentTime, i;
      for (i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= now + 0.5 && v.buffered.end(i) >= now) ahead = v.buffered.end(i) - now;
      clear(box); add(box, h('h2', '', 'Info del vídeo'));
      row('Calidad real', w ? w + ' × ' + t + ' · ' + names[real] : mute);
      row('Anunciado', said == null ? 'Sin indicar' : names[said], w && said != null && (real === said ? '✓ coincide' : real < said ? 'la real es menor' : 'la real es mayor'), real < said ? 'bad' : 'good');
      row('Formato', d.tags.filter(function (x) { return !/^(8K|4K|1080p|720p|SD)$/.test(x); }).join(' · '));
      row('Peso', d.size && d.size.replace('.', ',')); row('Caudal medio', sizeOf() && isFinite(v.duration) && v.duration > 60 && (sizeOf() * 8 / v.duration / 1e6).toFixed(1).replace('.', ',') + ' Mb/s');
      row('Audio', tr.length ? [].map.call(tr, function (x, n) { var l = trackLang(x); return (l ? LANGS[l][0] : 'Pista ' + (n + 1)) + (x.enabled && tr.length > 1 ? ' (sonando)' : ''); }).join(' · ') : d.langs.map(function (l) { return LANGS[l] && LANGS[l][0]; }).filter(Boolean).join(' · ') + (d.langs.length ? ' (según el enlace)' : ''));
      row('Cargado por delante', ahead == null ? mute : ahead < 90 ? Math.round(ahead) + ' segundos' : Math.round(ahead / 60) + ' minutos');
      row('Enlace', [/RD\+/.test(d.name) && 'RD+', addon || d.name].filter(Boolean).join(' · ')); row('Archivo', d.file);
    }
    add(h('div', 'layer infolayer'), box); paintInfo(); timer = setInterval(paintInfo, 1000);
    push(box.parentNode, function () { clearInterval(timer); });
    top_().onKey = function (k) { if (k === 415) start(); else if (k === 19) v.pause(); else pop(); return true; }; // cualquier botón lo cierra
    box.parentNode.onclick = pop;
  }
  function trackKey(tr) { return (meta ? meta.id : id) + '|' + [].map.call(tr, function (t) { return t.language; }).join(); }
  function mainSub(x) { return ['es', 'mx', 'gb'].indexOf(x.l.flag) >= 0; }
  function subRow(x) { return { label: x.label, note: x.note, flag: x.l.flag, code: x.l.code, sel: x === chosen, run: function () { subtitles(x); } }; }
  // De cada idioma: los de dentro del archivo, los 2 que mejor encajan y el que esté puesto. El resto, en «Ver todos».
  function subRows(all) {
    var n = 0, some = all.filter(function (x) { return x.inner != null || ++n <= 2 || x === chosen; });
    if (all.length - some.length < 2) return all.map(subRow);
    return some.map(subRow).concat({ label: 'Ver todos', note: all.length + ' en ' + all[0].l.name, run: function () { pane(all[0].l.name, all.map(subRow)); } });
  }
  function byLang(list) { var names = []; list.forEach(function (x) { if (names.indexOf(x.l.name) < 0) names.push(x.l.name); }); return [].concat.apply([], names.map(function (n) { return subRows(list.filter(function (x) { return x.l.name === n; })); })); }
  function others() { var seen = {}; return subList.filter(function (x) { return !mainSub(x) && !seen[x.l.name] && (seen[x.l.name] = true); }); }
  function otherSubs() {
    pane('Otros idiomas', others().map(function (o) {
      var all = subList.filter(function (x) { return x.l.name === o.l.name; });
      return { label: o.l.name, flag: o.l.flag, code: o.l.code, note: all.length > 1 ? all.length + ' subtítulos' : '', sel: all.indexOf(chosen) >= 0, run: function () { if (all.length === 1) subtitles(o); else pane(o.l.name, subRows(all)); } };
    }));
  }
  function audioSubs() {
    var tr = v.audioTracks || [], total = {}, nth = {};
    [].forEach.call(tr, function (t) { total[t.language] = (total[t.language] || 0) + 1; });
    function trackName(t, i) {
      var l = trackLang(t), base = l ? LANGS[l][0] : (t.language !== 'und' && t.language) || 'Pista ' + (i + 1); nth[t.language] = (nth[t.language] || 0) + 1;
      return t.label && t.label !== t.language ? t.label : base + (t.language && total[t.language] > 1 ? ' · pista ' + nth[t.language] : '');
    }
    pane('Audio y subtítulos', [{ head: 'Audio', text: tr.length < 2 && (v.audioTracks ? 'Este vídeo solo ofrece una pista.' : 'Aquí no se puede cambiar la pista de audio.') }].concat(tr.length < 2 ? [] : [].map.call(tr, function (t, i) {
      return { label: trackName(t, i), note: t.ok === false ? 'Este dispositivo no puede reproducirla' : '', flag: trackLang(t), sel: t.enabled, run: function () {
        for (var j = 0; j < tr.length; j++) tr[j].enabled = j === i;
        var all = load('tracks', {}), keys = Object.keys(all); if (keys.length > 200) delete all[keys[0]];
        all[trackKey(tr)] = i; save('tracks', all);
      } };
    }), { head: 'Subtítulos' }, { label: 'Desactivados', sel: !chosen, run: function () { subtitles(null); } }, byLang(subList.filter(mainSub)), others().length ? { label: 'Otros idiomas', note: others().length + ' idiomas' + (chosen && !mainSub(chosen) ? ' · puesto: ' + chosen.label : ''), sel: !!chosen && !mainSub(chosen), run: otherSubs } : [], { label: 'Aspecto y sincronización', note: 'Tamaño, color, fondo y tiempo', run: subLook }));
  }
  function num(x) { return x.episode || x.number || 0; }
  function episodeList(season) {
    var vids = ((meta && meta.videos) || []), cur = vids.filter(function (x) { return x.id === id; })[0], done = load('watched', {}), all = [];
    if (season == null) season = cur ? cur.season : 1;
    vids.forEach(function (x) { if (all.indexOf(x.season) < 0) all.push(x.season); }); all.sort(function (a, b) { return (a || 999) - (b || 999); });
    function label(n) { return n ? 'Temporada ' + n : 'Especiales'; }
    pane(label(season), (all.length > 1 ? [{ label: 'Cambiar de temporada', run: function () {
      pane('Temporadas', all.map(function (n) { return { label: label(n), sel: n === season, run: function () { episodeList(n); } }; }));
    } }] : []).concat(vids.filter(function (x) { return x.season === season; }).sort(function (a, b) { return num(a) - num(b); }).map(function (x) {
      return { label: num(x) + '. ' + (x.title || x.name || 'Episodio'), note: done[x.id] ? '✓ Visto' : '', sel: x.id === id, run: function () {
        if (x.id === id) return; var e = 'T' + (x.season || 0) + ' E' + num(x); leave(); autoplay(type, x.id, meta.name + ' · ' + e, meta, e, src);
      } };
    })));
  }
  var me = ((meta && meta.videos) || []).filter(function (x) { return x.id === id; })[0], epName = me && (me.title || me.name);
  var pp = ctl('pp', 'pause', '', toggle), bar = focusable('div', 'bar2', null, function (ev) { var r = bar.getBoundingClientRect(); if (ev.clientX) seekTo((ev.clientX - r.left) / r.width * v.duration); });
  add(bar, add(h('div', 'rail'), fillBar), knob, bubble);
  add(hud, add(h('div', 'ptop'), ctl('', 'back', '', pop), h('h2', '', title + (epName ? '  «' + epName + '»' : ''))),
    add(h('div', 'pmid'), ctl('skip', 'rew', '10', function () { seek(-10); }), pp, ctl('skip', 'fwd', '10', function () { seek(10); })),
    add(h('div', 'pbot'), add(h('div', 'line'), bar, time), add(h('div', 'opts'),
      type === 'series' && meta && meta.videos && ctl('opt', 'eps', 'Episodios', function () { episodeList(); }),
      ctl('opt', 'subs', 'Audio y subtítulos', audioSubs),
      ctl('opt', 'link', 'Otro enlace', function () { leave(); streams(type, id, title, meta, ep); }),
      ctl('opt', 'info', 'Info', info),
      next && ctl('opt', 'next', 'Siguiente episodio', goNext))));
  // Tarjeta del siguiente episodio en los últimos 40 s. Con «Ver créditos» se quita y al acabar se vuelve a la ficha.
  var credits = false, nextAt = 0, nextParts = null;
  function buildNext() { // un poco antes de que haga falta, para que la imagen ya esté
    var n = /T(\d+) E(\d+)/.exec(next.ep), show = meta && meta.more && meta.more.id, pic = h('div', 'npic'), name = h('b');
    function called(t) { name.textContent = next.ep + (t ? ' · ' + t : ''); }
    function photo(list) {
      list = list.filter(Boolean); if (!list.length) return pic.classList.add('hide');
      var i = h('img'); i.alt = ''; i.onload = function () { add(clear(pic), i); }; i.onerror = function () { photo(list.slice(1)); }; i.src = list[0];
    }
    nextParts = { left: h('small'), fill: h('div'), acts: [h('div', 'btn', '▶  Ver ya'), h('div', 'btn', 'Ver créditos')] };
    nextParts.acts[0].onclick = goNext; nextParts.acts[1].onclick = stay;
    add(nextBox, pic, add(h('div', 'ntext'), nextParts.left, name, add(h('div', 'nacts'), nextParts.acts[0], nextParts.acts[1])), add(h('div', 'nbar'), nextParts.fill));
    called(next.name); pickNext(0);
    (n && show && tmdbKey() ? tmdb('tv/' + show + '/season/' + n[1] + '/episode/' + n[2], { language: 'es-ES' }) : Promise.reject()).then(function (t) {
      if (t.name && !/^Episodio \d+$/.test(t.name)) called(t.name);
      return t.still_path && 'https://image.tmdb.org/t/p/w500' + t.still_path;
    }).catch(function () {}).then(function (still) { photo([still, next.still, meta && meta.background]); });
  }
  function pickNext(n) { nextAt = n; nextParts.acts.forEach(function (b, i) { b.classList.toggle('sel', i === n); }); }
  function stay() { credits = true; nextBox.classList.add('hide'); }
  function nextShown() { return !nextBox.classList.contains('hide'); }
  function paintNext() {
    var left = v.duration - v.currentTime; if (!next || !(v.duration > 300)) return;
    if (left < 90 && !nextParts) buildNext();
    if (left > 45) credits = false; // se ha vuelto atrás
    var on = left < 40 && !credits; if (on && !nextShown()) pickNext(0); nextBox.classList.toggle('hide', !on);
    if (on) { nextParts.left.textContent = 'Siguiente episodio en ' + Math.max(0, Math.ceil(left)) + ' s'; nextParts.fill.style.width = Math.min(100, (40 - left) / 40 * 100) + '%'; }
  }
  if (v.native) { el.classList.add('through'); under.forEach(function (e) { e.classList.add('behind'); }); }
  add(el, v, hud, subs, status, nextBox, rest);
  function hidden() { if (document.hidden) remember(); }
  document.addEventListener('keyup', released); document.addEventListener('visibilitychange', hidden); window.addEventListener('pagehide', remember);
  push(el, function () {
    under.forEach(function (e) { e.classList.remove('behind'); });
    closed = true; awake(); clearTimeout(stall); clearTimeout(hideTimer); clearTimeout(wantTimer); document.removeEventListener('keyup', released); document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', remember);
    if (want != null) v.currentTime = want;
    remember(); v.pause(); v.removeAttribute('src'); v.load();
  });
  top_().refresh = function () { if (!closed) wake(); }; // al cerrar un menú, vuelve a contar
  top_().onKey = function (k) {
    if (resting() && k !== 413) { wake(); focus(pp); if (k === 13) { toggle(); return true; } if (k !== 415 && k !== 412 && k !== 417) return true; }
    if (k === 415) { start(); return true; } if (k === 19) { v.pause(); return true; }
    if (k === 413) { pop(); return true; } if (k === 412) { seek(-10); return true; } if (k === 417) { seek(10); return true; }
    if (nextShown() && (k === 27 || k === 8 || k === 461)) { stay(); return true; }
    if (hud.classList.contains('hide')) {
      if (k === 27 || k === 8 || k === 461) return false;
      if (nextShown()) {
        if (k === 13) { if (nextAt) stay(); else goNext(); return true; }
        if (k === 37 || k === 39) { pickNext(k === 37 ? 0 : 1); return true; }
      }
      wake(); if (k === 37 || k === 39) { focus(bar); scrub(k === 37 ? -1 : 1); } else { focus(pp); if (k === 13) toggle(); }
      return true;
    }
    wake();
    var on = document.activeElement;
    if ((k === 38 && on.classList.contains('opt')) || (k === 40 && on.closest && on.closest('.pmid'))) { focus(bar); return true; }
    if (k === 40 && on.closest && on.closest('.ptop')) { focus(pp); return true; }
    if (on === bar) {
      if (k === 37 || k === 39) { scrub(k === 37 ? -1 : 1); return true; }
      if (k === 38) { focus(pp); return true; }
      if (k === 13) { toggle(); return true; }
    }
    return false;
  };
  var seenX, seenY; // el navegador avisa de movimiento aunque el puntero esté quieto
  el.onmousemove = function (ev) { if (ev.screenX === seenX && ev.screenY === seenY) return; seenX = ev.screenX; seenY = ev.screenY; wake(); };
  rest.onclick = function () { toggle(); wake(); };
  v.onclick = function () { toggle(); wake(); };
  function state() { pp.replaceChild(icon(v.paused ? 'play' : 'pause'), pp.firstChild); wake(); }
  v.onplay = state; v.onpause = function () { state(); if (!closed) remember(); };
  v.onwaiting = function () { say('Cargando…'); slowly(); };
  function resume() { // algunos dispositivos ignoran el primer salto: se comprueba y se repite
    if (ready) return;
    if (Math.abs(v.currentTime - startAt) < 8) { ready = true; toast('Continúas en ' + clock(startAt)); }
    else if (tries++ < 6) v.currentTime = startAt;
  }
  v.onplaying = v.oncanplay = function () { say(''); resume(); };
  v.onloadedmetadata = function () {
    var big = /([\d.,]+) ([GM])/.exec(describe(s, '').size || '');
    if (v.duration < 150 && big && parseFloat(big[1].replace(',', '.')) * (big[2] === 'G' ? 1024 : 1) > 200) { fake = true; warn('El addon ha enviado un aviso en lugar del vídeo. Prueba con «Otro enlace».'); }
    if (startAt >= v.duration) { startAt = 0; ready = true; }
    if (!ready) v.currentTime = startAt;
    // Si el vídeo trae varias pistas de audio, se elige la española.
    // Si el vídeo trae varias pistas, se pone la de España, o la que se eligió a mano la última vez en este título.
    var tr = v.audioTracks || [], mine = load('tracks', {})[trackKey(tr)], es = mine >= 0 && mine < tr.length ? mine : spanishTrack(tr, src && src.file);
    if (es >= 0 && tr[es].ok === false) { var same = [].findIndex.call(tr, function (t) { return t.ok && trackLang(t) === trackLang(tr[es]); }); if (same >= 0) es = same; }
    if (es >= 0 && !tr[es].enabled) for (var j = 0; j < tr.length; j++) tr[j].enabled = j === es;
    if (v.native) {
      var on = [].filter.call(tr, function (t) { return t.enabled; })[0] || tr[0];
      if (on && on.ok === false) warn('Este dispositivo no puede reproducir el audio' + (/dts/i.test(on.mime) ? ' DTS' : '') + ' de este enlace. Prueba con «Otro enlace».');
      addSubs((v.inner || []).map(function (t, i) { return { inner: i, lang: t.language || 'und', label: t.label, forced: t.forced, image: t.image }; }));
    }
    paint();
  };
  v.onerror = function () { if (!closed) warn(navigator.onLine === false ? 'No hay conexión a internet.' : v.error && v.error.code === 2 ? 'Se ha cortado la conexión con el vídeo. Pulsa «Otro enlace» o vuelve a entrar.' : 'Este dispositivo no puede reproducir el enlace. Pulsa «Otro enlace».'); };
  v.onended = function () { if (fake) return; if (next && !credits) goNext(); else { ended = true; leave(); } };
  v.ontimeupdate = function () {
    var t = v.currentTime; resume(); paint();
    drawSubs();
    paintNext();
    if (Math.abs(t - lastSave) > 5) { lastSave = t; remember(); }
  };
  v.oncue = function (text) { if (!chosen || chosen.inner == null) return; cues = text ? [{ a: -Infinity, b: Infinity, text: text }] : []; drawSubs(); };
  dress(); v.src = s.url; slowly(); start(); focus(pp); wake();
  function addSubs(list) {
    var first = ['es', 'mx', 'gb'];
    var file = [s.name, s.title || s.description, (s.behaviorHints || {}).filename].filter(Boolean).join(' ');
    // Una sola pista sin nombre en el idioma del audio suele traducir solo carteles: los completos van en imágenes.
    function signs(x, l) {
      return !x.image && !/complet|full|sdh|\bcc\b/i.test(x.label || '') && list.filter(function (y) { return y.inner != null && !y.image && subLang(y.lang).name === l.name; }).length === 1 && [].some.call(v.audioTracks || [], function (t) { return trackLang(t) === l.flag; });
    }
    (list || []).forEach(function (x) {
      if (!x.url && x.inner == null) return; var l = subLang(x.lang), forced = x.forced || /forz|forced/i.test(x.label || ''), few = x.inner != null && !forced && signs(x, l), fit = x.inner != null ? { p: forced || few ? -1000 : 1000, note: 'Dentro del archivo' + (x.image ? ' · en imagen' : '') + (/sdh|sordos/i.test(x.label || '') ? ' · para sordos' : '') + (forced ? ' · solo carteles' : few ? ' · quizá solo carteles' : '') } : matchSub(x, file);
      if (l.flag === 'es' && /latino|latam|latin ?am|[._ -]es[._-](419|mx|la)\b/i.test([x.movieReleaseName, x.subtitleFileName, x.releaseGroup, x.label].join(' '))) l = subLang('es-419');
      subList.push({ url: x.url, inner: x.inner, l: l, p: fit.p, note: fit.note, at: subList.length });
    });
    function rank(x) { var i = first.indexOf(x.l.flag); return i < 0 ? 3 : i; }
    subList.sort(function (p, q) { return rank(p) - rank(q) || p.l.name.localeCompare(q.l.name, 'es') || q.p - p.p || p.at - q.at; });
    counts = {}; subList.forEach(function (x) { counts[x.l.name] = (counts[x.l.name] || 0) + 1; x.label = x.l.name + ' ' + counts[x.l.name]; });
  }
  addSubs(s.subtitles);
  addons.filter(function (a) { return supports(a, 'subtitles', type, id); }).forEach(function (a) { ask(a, 'subtitles', type, id).then(function (r) { addSubs(r.subtitles); }).catch(function () {}); });
}

/* ---------- Descargas de Real-Debrid ---------- */
// La clave se lee del enlace de Torrentio guardado en este dispositivo y solo se envía a Real-Debrid.
function rdKey() {
  for (var i = 0; i < addons.length; i++) { var m = /realdebrid=([A-Za-z0-9]+)/i.exec(decodeURIComponent(addons[i].url)); if (m) return m[1]; }
  return '';
}
function rd(path, method, form) {
  var o = { method: method || 'GET', headers: { Authorization: 'Bearer ' + rdKey() } };
  if (form) { o.headers['Content-Type'] = 'application/x-www-form-urlencoded'; o.body = Object.keys(form).map(function (k) { return k + '=' + encodeURIComponent(form[k]); }).join('&'); }
  return request_('https://api.real-debrid.com/rest/1.0/' + path, o, 15000).then(function (r) {
    var j = null; try { j = JSON.parse(r.text); } catch (e) {}
    if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; e.code = (j || {}).error_code; throw e; }
    return j;
  });
}
// Si algo falla, se mira si la causa es la cuenta: caducada o con la clave cambiada. '' si todo está bien o no se sabe.
function rdAccount() {
  if (!rdKey()) return Promise.resolve('');
  return rd('user').then(function (u) { return u && u.type !== 'premium' && !(u.premium > 0) ? 'Tu cuenta de Real-Debrid ha caducado: renuévala para volver a ver los enlaces.' : ''; })
    .catch(function (e) { return e.status === 401 || e.status === 403 ? 'Real-Debrid no acepta tu clave. Vuelve a configurar tus addons con la clave nueva.' : ''; });
}
function hashOf(s) { var m = /(?:^|[\/=|])([0-9a-f]{40})(?=[\/?&|]|$)/i.exec(decodeURIComponent(s.url)); return m ? m[1].toLowerCase() : ''; }
function epTest(ep) {
  var m = /T(\d+) E(\d+)/.exec(ep || ''); if (!m) return null;
  return new RegExp('(^|[^a-z0-9])s0*' + m[1] + '[ ._-]*e0*' + m[2] + '(\\D|$)|(^|\\D)0*' + m[1] + 'x0*' + m[2] + '(\\D|$)|cap[a-z]*[ ._-]*' + m[1] + (m[2].length < 2 ? '0' : '') + m[2] + '(\\D|$)', 'i');
}
// Archivos que interesan: el episodio si se reconoce por el nombre; si no, todos los vídeos.
function wanted(t, ep) {
  var vids = (t.files || []).filter(function (f) { return /\.(mkv|mp4|avi|m4v|mov|ts|m2ts|wmv|webm)$/i.test(f.path) && !/sample/i.test(f.path); }), test = epTest(ep);
  var one = test ? vids.filter(function (f) { return test.test(f.path.split('/').pop()); }) : [];
  return one.length ? one : vids;
}
// Descarga ya existente en la cuenta que incluya lo que se busca.
function rdFind(hash, ep) {
  return rd('torrents?limit=100').then(function (l) {
    var same = (l || []).filter(function (t) { return (t.hash || '').toLowerCase() === hash && !rdFailed(t); });
    return (function next(n) {
      if (!same[n]) return null;
      return rd('torrents/info/' + same[n].id).then(function (t) {
        var w = wanted(t, ep); return t.status === 'waiting_files_selection' || !w.length || w.some(function (f) { return f.selected; }) ? t : next(n + 1);
      });
    })(0);
  });
}
// Enlace directo del vídeo ya descargado. Los enlaces van en el mismo orden que los archivos elegidos.
function rdLink(t, ep) {
  var sel = (t.files || []).filter(function (f) { return f.selected; }), w = wanted(t, ep).filter(function (f) { return f.selected; }).sort(function (a, b) { return b.bytes - a.bytes; })[0];
  var link = w && sel.length === (t.links || []).length && t.links[sel.indexOf(w)];
  return link ? rd('unrestrict/link', 'POST', { link: link }).then(function (r) { return r.download; }) : Promise.reject(new Error('link'));
}
var RD_ERRORS = { 20: 'Real-Debrid solo permite esto con una cuenta premium.', 21: 'Ya tienes el máximo de descargas a la vez en Real-Debrid. Espera a que termine alguna.', 23: 'Has agotado el tráfico de Real-Debrid por ahora.', 29: 'Este archivo es demasiado grande para Real-Debrid.', 35: 'Real-Debrid tiene bloqueado este archivo y no permite descargarlo.' };
function rdFailed(t) { return /^(magnet_error|error|virus|dead)$/.test(t.status); }
function open(s, type, id, title, meta, ep, addon) {
  if (late(s) && rdKey() && hashOf(s)) downloading(s, type, id, title, meta, ep, addon); else play(s, type, id, title, meta, ep, addon);
}
function gb(b) { return b >= 1e9 ? (b / 1e9).toFixed(2).replace('.', ',') + ' GB' : Math.round(b / 1e6) + ' MB'; }
function downloading(s, type, id, title, meta, ep, addon) {
  var hash = hashOf(s), el = h('div', 'layer player'), box = h('div', 'dl'), pct = h('div', 'pct', '…'), bar = h('div'), info = h('p', '', 'Añadiendo a Real-Debrid…'), note = h('p', 'dim');
  var closed = false, timer, torrent = null, asked = 0, picked = false, started = Date.now(), fails = 0, over = false;
  var exit = focusable('div', 'btn main', 'Salir y avisarme', pop), cancel = focusable('div', 'btn', 'Cancelar descarga', function () {
    if (!torrent) return toast('Aún no ha empezado');
    pane('¿Borrar esta descarga de tu cuenta de Real-Debrid?', [{ label: 'No, seguir descargando', sel: true, run: function () {} }, { label: 'Sí, borrarla', run: function () {
      rd('torrents/delete/' + torrent.id, 'DELETE').then(function () { over = true; unwatch(hash); toast('Descarga cancelada', true); if (!closed) leave(); }).catch(function () { toast('No se ha podido cancelar'); });
    } }]);
  });
  function leave() { while (top_().el !== el) pop(); pop(); }
  add(box, h('h2', '', title), h('p', 'dim sub', 'Descargando en Real-Debrid'), pct, add(h('div', 'track'), bar), info, note, add(h('div', 'acts'), exit, focusable('div', 'btn', 'Otro enlace', function () {
    leave(); if (!top_().el.classList.contains('pane')) streams(type, id, title, meta, ep);
  }), cancel));
  push(add(el, box), function () { closed = true; clearTimeout(timer); if (!over) { if (torrent && !picked) finish(torrent); else watch(hash, title, torrent && torrent.id); } }); focus(exit);
  function request() {
    asked = Date.now();
    return rd('torrents/addMagnet', 'POST', { magnet: 'magnet:?xt=urn:btih:' + hash }).then(function (r) { return rd('torrents/info/' + r.id); });
  }
  function choose(t) {
    var w = wanted(t, ep);
    if (!w.length) return stop('Este enlace no contiene ningún vídeo que se pueda reproducir.');
    rd('torrents/selectFiles/' + t.id, 'POST', { files: w.map(function (f) { return f.id; }).join(',') }).catch(function () { picked = false; });
  }
  // Si se sale mientras se prepara, hay que acabar de elegir los archivos o la descarga no empezaría.
  function finish(t) {
    watch(hash, title, t.id);
    if (t.status === 'waiting_files_selection') return choose(t);
    if (t.status === 'magnet_conversion') setTimeout(function () { rd('torrents/info/' + t.id).then(finish).catch(function () {}); }, 4000);
  }
  function stop(text) { over = true; unwatch(hash); info.textContent = text; note.textContent = 'Pulsa «Otro enlace» para elegir uno distinto.'; exit.textContent = 'Salir'; box.classList.add('bad'); if (document.activeElement === cancel) focus(exit); cancel.parentNode.removeChild(cancel); }
  function show(t) {
    torrent = t;
    if (t.status === 'downloaded') {
      over = true; unwatch(hash); info.textContent = 'Lista. Abriendo el vídeo…';
      return rdLink(t, ep).catch(function () { return s.url; }).then(function (url) { if (closed) return; leave(); play(Object.assign({}, s, { url: url }), type, id, title, meta, ep, addon); });
    }
    if (rdFailed(t)) return stop('Real-Debrid no ha podido descargar este enlace.');
    var p = t.progress || 0, size = t.bytes || t.original_bytes || 0, left = size * (1 - p / 100), on = t.status === 'downloading';
    pct.textContent = Math.floor(p) + ' %'; bar.style.width = p + '%';
    info.textContent = on ? [gb(size * p / 100) + ' de ' + gb(size), t.speed && (t.speed / 1e6).toFixed(1).replace('.', ',') + ' MB/s', t.speed && 'quedan unos ' + eta(left / t.speed), t.seeders != null && t.seeders + (t.seeders === 1 ? ' fuente' : ' fuentes')].filter(Boolean).join('  ·  ')
      : { queued: 'En cola en Real-Debrid…', compressing: 'Terminando…', uploading: 'Terminando…' }[t.status] || 'Preparando la descarga…';
    note.textContent = on && !t.speed && Date.now() - started > 30000 ? 'Ahora mismo no avanza. Puedes esperar o probar otro enlace.' : 'Puedes salir: la descarga sigue y Guimar te avisará al terminar.';
    if (t.status === 'waiting_files_selection' && !picked) { picked = true; choose(t); if (over) return; }
    timer = setTimeout(poll, 3000);
  }
  function poll() {
    (torrent ? rd('torrents/info/' + torrent.id) : rdFind(hash, ep).then(function (t) { return t || request(); })).then(function (t) {
      if (t && closed && !over && !torrent) { torrent = t; finish(t); }
      if (closed || over) return; fails = 0; show(t);
    }).catch(function (e) {
      if (closed && asked && !torrent && !over) { over = true; unwatch(hash); return notice('La descarga ha fallado', title); }
      if (closed || over) return;
      if (RD_ERRORS[e.code]) return stop(RD_ERRORS[e.code]);
      if (asked && !torrent && e.status) return stop('Real-Debrid no ha aceptado este enlace (error ' + (e.code || e.status) + ').');
      if (e.status === 401 || e.status === 403) return stop('Real-Debrid ha rechazado la clave. Revisa tu enlace de Torrentio en Ajustes.');
      if (e.status === 404) return stop('La descarga ya no está en tu cuenta de Real-Debrid.');
      if (++fails > 2) info.textContent = 'Sin conexión con Real-Debrid. Reintentando…';
      timer = setTimeout(poll, 5000);
    });
  }
  poll();
}
function eta(s) { return s < 60 ? 'segundos' : s < 3600 ? Math.round(s / 60) + ' min' : Math.floor(s / 3600) + ' h ' + Math.round(s % 3600 / 60) + ' min'; }
// Descargas de las que se ha salido: se vigilan en segundo plano y se avisa al terminar.
function watch(hash, title, tid) { unwatch(hash); save('downloads', load('downloads', []).concat({ hash: hash, title: title, id: tid || null, at: Date.now() }).slice(-20)); }
function unwatch(hash) { save('downloads', load('downloads', []).filter(function (d) { return d.hash !== hash; })); }
var checking = false;
function checkDownloads() {
  if (checking || !load('downloads', []).length || !rdKey()) return;
  checking = true;
  rd('torrents?limit=100').then(function (l) {
    load('downloads', []).forEach(function (d) {
      var t = (l || []).filter(function (x) { return d.id ? x.id === d.id : (x.hash || '').toLowerCase() === d.hash; })[0];
      if (!t) { if (Date.now() - d.at > 120000) unwatch(d.hash); return; }
      if (t.status === 'downloaded') { unwatch(d.hash); notice('Descarga lista', d.title); }
      else if (rdFailed(t)) { unwatch(d.hash); notice('La descarga ha fallado', d.title); }
    });
  }).catch(function () {}).then(function () { checking = false; });
}
setInterval(checkDownloads, 15000);
function notice(head, text) {
  var n = add(h('div', 'notice'), h('b', '', head), h('span', '', text));
  add(document.getElementById('notices'), n); setTimeout(function () { n.parentNode.removeChild(n); }, 10000);
}

// Al volver internet, si Inicio se había quedado a medias, se carga solo.
window.addEventListener('online', function () {
  if (!content.querySelector('.rows .retry')) return;
  loadAddons().then(function () { if (layers.length === 1 && content.querySelector('.rows .retry')) show('home', true); });
});

/* ---------- Arranque ---------- */
// El logo palpita hasta que Inicio tiene algo que enseñar. Los paquetes antiguos de la tele no lo traen en la página.
var splash = document.getElementById('splash');
if (!splash) { splash = h('div'); splash.id = 'splash'; var logo = h('img'); logo.alt = 'Guimar'; logo.src = 'logo.png'; document.body.appendChild(add(splash, logo)); }
function endSplash() {
  if (!splash) return; var s = splash; splash = null;
  s.className = 'out'; setTimeout(function () { s.parentNode.removeChild(s); }, 500);
}
document.addEventListener('keydown', function (ev) { // mientras carga, solo vale Atrás
  if (!splash) return; ev.stopPropagation(); ev.preventDefault();
  if (ev.keyCode === 461) exitApp();
}, true);
setTimeout(endSplash, 20000); // pase lo que pase, no se queda puesto
loadAddons(true).then(function () {
  show('home', true); checkDownloads(); sync();
  var since = Date.now(), wait = setInterval(function () {
    if (content.querySelector('.card') || Date.now() - since > 4000) { clearInterval(wait); endSplash(); }
  }, 100);
});
