// Uso: node android/compilar.js  ->  dist/guimar_<versión>.apk
// Antes hay que ejecutar «node empaquetar.js». La primera vez crea la firma de la app: guárdala, sin ella no se puede actualizar.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync, spawnSync } = require('child_process');
const tools = process.env.GUIMAR_ANDROID || path.join(require('os').homedir(), 'herramientas-android');
const one = d => path.join(tools, d, fs.readdirSync(path.join(tools, d))[0]), jdk = one('jdk'), gradle = one('gradle');
const props = path.join(__dirname, 'firma.properties'), store = path.join(__dirname, 'guimar.keystore');
if (!fs.existsSync(store)) {
  const pass = crypto.randomBytes(18).toString('hex');
  execFileSync(path.join(jdk, 'bin/keytool.exe'), ['-genkeypair', '-keystore', store, '-alias', 'guimar', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '18250', '-dname', 'CN=Guimar', '-storepass:env', 'P', '-keypass:env', 'P'], { env: { ...process.env, P: pass }, stdio: 'ignore' });
  fs.writeFileSync(props, `archivo=guimar.keystore\nclave=${pass}\n`); console.log('Firma creada en android/');
}
if (!fs.existsSync(path.join(__dirname, 'app/src/main/assets/index.html'))) throw new Error('Ejecuta antes «node empaquetar.js»');
fs.writeFileSync(path.join(__dirname, 'local.properties'), 'sdk.dir=' + path.join(tools, 'sdk').replace(/\\/g, '/') + '\n');
const r = spawnSync(path.join(jdk, 'bin/java.exe'), ['-cp', path.join(gradle, 'lib', fs.readdirSync(path.join(gradle, 'lib')).find(f => /^gradle-gradle-cli-main.*\.jar$|^gradle-launcher.*\.jar$/.test(f))), 'org.gradle.launcher.GradleMain', '--console=plain', '-q', '-g', path.join(tools, 'cache'), ...(process.argv.slice(2).length ? process.argv.slice(2) : ['assembleRelease'])], { cwd: __dirname, stdio: 'inherit', env: { ...process.env, JAVA_HOME: jdk } });
if (r.status) process.exit(r.status || 1);
const version = /versionName '([^']+)'/.exec(fs.readFileSync(path.join(__dirname, 'app/build.gradle'), 'utf8'))[1], out = path.join(__dirname, '../dist', `guimar_${version}.apk`);
fs.copyFileSync(path.join(__dirname, 'app/build/outputs/apk/release/app-release.apk'), out); const apk = fs.readFileSync(out), code = +/'guimarCode'\) \?: '(\d+)'/.exec(fs.readFileSync(path.join(__dirname, 'app/build.gradle'), 'utf8'))[1];
// Copiar a docs/ solo cuando el .apk ya esté en GitHub Releases: es lo que avisa a las teles.
fs.writeFileSync(path.join(__dirname, '../dist/android.json'), JSON.stringify({ code: code, name: version, sha256: crypto.createHash('sha256').update(apk).digest('hex') }));
console.log(out, (fs.statSync(out).size / 1e6).toFixed(1) + ' MB');
