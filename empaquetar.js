// Uso: node empaquetar.js
// - docs/: la versión que GitHub Pages publica y la tele descarga sola. No lleva claves.
// - dist/guimar_<versión>.ipk: el instalador para la tele LG.
// - android/app/src/main/assets/: la misma app, para el instalador de Android TV (node android/compilar.js).
// El paquete incluye app/config.js (tu clave de TMDB): no lo compartas.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto'), { execFileSync } = require('child_process');
const info = JSON.parse(fs.readFileSync(path.join(__dirname, 'app/appinfo.json'), 'utf8')), now = Math.floor(Date.now() / 1000);

function header(name, size, dir) {
  const b = Buffer.alloc(512), oct = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
  if (Buffer.byteLength(name) > 100) throw new Error('Ruta demasiado larga: ' + name);
  b.write(name, 0); b.write(oct(dir ? 0o755 : 0o644, 8), 100); b.write(oct(0, 8), 108); b.write(oct(0, 8), 116);
  b.write(oct(size, 12), 124); b.write(oct(now, 12), 136); b.write('        ', 148); b.write(dir ? '5' : '0', 156);
  b.write('ustar\x0000', 257, 'latin1'); b.write('root', 265); b.write('root', 297);
  b.write(b.reduce((a, c) => a + c, 0).toString(8).padStart(6, '0') + '\0 ', 148);
  return b;
}
function tar(files) { // files: { ruta: Buffer }
  const out = [], dirs = new Set();
  for (const [name, data] of Object.entries(files)) {
    const parts = name.split('/').slice(0, -1);
    parts.forEach((_, i) => { const d = './' + parts.slice(0, i + 1).join('/') + '/'; if (!dirs.has(d)) { dirs.add(d); out.push(header(d, 0, true)); } });
    out.push(header('./' + name, data.length), data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  return zlib.gzipSync(Buffer.concat([...out, Buffer.alloc(1024)]));
}
function ar(files) {
  const out = [Buffer.from('!<arch>\n')];
  for (const [name, data] of files) out.push(Buffer.from(name.padEnd(16) + String(now).padEnd(12) + '0     0     100644  ' + String(data.length).padEnd(10) + '`\n'), data, Buffer.from(data.length % 2 ? '\n' : ''));
  return Buffer.concat(out);
}

const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
const page = read('app/index.html'), body = page.slice(page.indexOf('<body>') + 6, page.indexOf('<script src="config.js">')).trim();
// El logo de carga queda fuera de #app: así no parpadea cuando entra la versión nueva.
const splash = (/<div id="splash">.*<\/div>\n/.exec(page) || [''])[0];
const code = { html: body.replace(splash, ''), css: read('app/style.css'), js: read('app/app.js') };
const version = crypto.createHash('sha256').update(JSON.stringify(code)).digest('hex').slice(0, 12);

// Dirección de GitHub Pages, deducida del repositorio (o pasada como argumento).
let url = process.argv[2] || '';
if (!url) try {
  const m = /github\.com[/:]([^/]+)\/(.+?)(\.git)?$/.exec(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim());
  if (m) url = `https://${m[1].toLowerCase()}.github.io/${m[2]}/`;
} catch (e) {}

const key = (/tmdb:\s*'([^']+)'/.exec(fs.existsSync(path.join(__dirname, 'app/config.js')) ? read('app/config.js') : '') || [])[1];
const bundle = JSON.stringify(Object.assign({ version, date: new Date().toISOString() }, code));
if (key && bundle.includes(key)) throw new Error('La clave de TMDB está dentro del código: no se publica');
fs.mkdirSync(path.join(__dirname, 'docs'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'docs/guimar.json'), bundle);
fs.writeFileSync(path.join(__dirname, 'docs/version.json'), JSON.stringify({ version }));
fs.writeFileSync(path.join(__dirname, 'docs/.nojekyll'), '');
fs.copyFileSync(path.join(__dirname, 'app/trailer.html'), path.join(__dirname, 'docs/trailer.html')); // la tele lo abre desde aquí
fs.copyFileSync(path.join(__dirname, 'app/enlace.html'), path.join(__dirname, 'docs/enlace.html')); // la abre el móvil con el código QR

const data = {}; let size = 0;
const tvPage = page.replace(body, () => splash + '<div id="app">' + body.replace(splash, '') + '</div>').replace('<script src="app.js"></script>', '<script src="arranque.js"></script>');
const extra = { 'index.html': tvPage, 'arranque.js': `var GUIMAR_URL = ${JSON.stringify(url)}, GUIMAR_VERSION = ${JSON.stringify(version)};\n` + read('tv/arranque.js') };
for (const f of [...new Set([...fs.readdirSync(path.join(__dirname, 'app')), ...Object.keys(extra)])].sort()) { const b = extra[f] ? Buffer.from(extra[f]) : fs.readFileSync(path.join(__dirname, 'app', f)); size += b.length; data[`usr/palm/applications/${info.id}/${f}`] = b; }

// Android: los mismos archivos que lleva el .ipk, menos los que son solo de LG.
const assets = path.join(__dirname, 'android/app/src/main/assets');
fs.rmSync(assets, { recursive: true, force: true }); fs.mkdirSync(assets, { recursive: true });
for (const [f, b] of Object.entries(data)) { const n = path.basename(f); if (!/^(appinfo\.json|icon\.png|largeIcon\.png)$/.test(n) || n === 'icon.png') fs.writeFileSync(path.join(assets, n), b); }
data[`usr/palm/packages/${info.id}/packageinfo.json`] = Buffer.from(JSON.stringify({ app: info.id, id: info.id, loc_name: info.title, package_format_version: 2, vendor: info.vendor, version: info.version }, null, 2));
const control = `Package: ${info.id}\nVersion: ${info.version}\nSection: misc\nPriority: optional\nArchitecture: all\nInstalled-Size: ${size}\nMaintainer: N/A <nobody@example.com>\nDescription: This is a webOS application.\nwebOS-Package-Format-Version: 2\nwebOS-Packager-Version: x.y.x\n`;
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
const out = path.join(__dirname, 'dist', `guimar_${info.version}.ipk`);
fs.writeFileSync(out, ar([['debian-binary', Buffer.from('2.0\n')], ['control.tar.gz', tar({ control: Buffer.from(control) })], ['data.tar.gz', tar(data)]]));
console.log(out, fs.statSync(out).size + ' bytes');
console.log('Versión ' + version + (url ? ', se actualiza desde ' + url : ', SIN actualización automática: falta el repositorio'));
