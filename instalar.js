// Instala dist/guimar_<versión>.ipk en la tele LG por SSH y lo abre.
// Uso: node instalar.js <IP de la tele>, con Key Server activo en la app Developer Mode.
// ssh pide la Passphrase que muestra la tele; este programa no la ve ni la guarda.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const ip = process.argv[2], info = JSON.parse(fs.readFileSync(path.join(__dirname, 'app/appinfo.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip || '')) { console.log('Uso: node instalar.js <IP de la tele>'); process.exit(1); }

(async () => {
  const ipk = fs.readFileSync(path.join(__dirname, 'dist', `guimar_${info.version}.ipk`)), md5 = crypto.createHash('md5').update(ipk).digest('hex');
  const dir = path.join(os.homedir(), '.ssh'), key = path.join(dir, 'guimar_tv');
  const r = await fetch(`http://${ip}:9991/webos_rsa`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (r && r.ok) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(key, await r.text(), { mode: 0o600 }); }
  else if (!fs.existsSync(key)) { console.log('La tele no da la clave. Activa Key Server en Developer Mode.'); process.exit(1); }

  const file = '/media/developer/temp/guimar.ipk', luna = '/usr/bin/luna-send-pub';
  const remote = [
    'echo "[1/4] Conectado"', 'mkdir -p /media/developer/temp', `cat > ${file}`,
    `if [ "$(md5sum ${file} | cut -d" " -f1)" = "${md5}" ]; then echo "[2/4] Archivo copiado"; else echo "ERROR: copia incompleta"; exit 3; fi`,
    'echo "[3/4] Instalando..."',
    `${luna} -i luna://com.webos.appInstallService/dev/install '{"id":"com.ares.defaultName","ipkUrl":"${file}","subscribe":true}'`
  ].join('; ');
  const win = 'C:\\Windows\\System32\\OpenSSH\\ssh.exe', ssh = fs.existsSync(win) ? win : 'ssh';
  const opts = ['-i', key, '-p', '9922', '-o', 'IdentitiesOnly=yes', '-o', 'HostKeyAlgorithms=+ssh-rsa', '-o', 'PubkeyAcceptedAlgorithms=+ssh-rsa', '-o', 'PreferredAuthentications=publickey',
    '-o', 'StrictHostKeyChecking=accept-new', '-o', 'UserKnownHostsFile=' + path.join(dir, 'guimar_known_hosts').replace(/\\/g, '/'), '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=10', `prisoner@${ip}`];

  console.log('Escribe la Passphrase de la tele (en mayúsculas; no se ve al escribir) y pulsa Intro.');
  const p = spawn(ssh, [...opts, remote], { stdio: ['pipe', 'pipe', 'inherit'] });
  let all = '', timer, state = 0;
  const finish = (code, text) => { if (state) return; state = 1; clearTimeout(timer); console.log(text); p.kill(); process.exitCode = code; };
  p.stdin.on('error', () => {}); p.stdin.end(ipk);
  p.stdout.on('data', d => {
    process.stdout.write(d); all += d;
    if (!timer && all.includes('[1/4]')) timer = setTimeout(() => finish(2, '\nLa tele no ha terminado en 60 segundos. Último paso: ' + (all.match(/\[\d\/4\][^\n]*/g) || []).pop()), 60000);
    if (/"state"\s*:\s*"installed"|"statusValue"\s*:\s*30\b/i.test(all)) finish(0, '\n[4/4] GUIMAR INSTALADO. Ábrelo desde la barra de aplicaciones de la tele.');
    else if (/"state"\s*:\s*"[^"]*fail|"returnValue"\s*:\s*false|"errorCode"\s*:\s*-?[1-9]/i.test(all)) setTimeout(() => finish(4, '\nLa tele ha rechazado la instalación.'), 500);
  });
  p.on('close', c => finish(c || 5, '\nLa conexión se ha cerrado antes de terminar (código ' + c + ').'));
})();
