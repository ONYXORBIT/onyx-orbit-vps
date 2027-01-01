const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process'), { pipeline } = require('stream/promises');
const { DIR } = require('../db');
const { need } = require('./error');
const WORK = path.join(DIR, 'update'), LOG = path.join(WORK, 'log');
const running = () => { try { execFileSync('systemctl', ['is-active', '--quiet', 'onyx-update']); return true; } catch { return false; } };
let busy = false;
async function start(req) {
  need(process.getuid?.() === 0, 'Updates work only on an installed server.');
  need(!busy && !running(), 'An update is already running.');
  need(Number(req.headers['content-length']) <= 50e6, 'The file must be under 50 MB.');
  busy = true;
  try {
    fs.rmSync(WORK, { recursive: true, force: true });
    fs.mkdirSync(WORK, { mode: 0o700 });
    const zip = path.join(WORK, 'new.zip'), out = path.join(WORK, 'src');
    await pipeline(req, fs.createWriteStream(zip, { mode: 0o600 }));
    try { execFileSync('unzip', ['-q', zip, '-d', out]); } catch { need(false, 'Could not open the zip file.'); }
    const src = [out, ...fs.readdirSync(out).map((d) => path.join(out, d))].find((d) => ['server.js', 'update.sh', 'db.js'].every((f) => fs.existsSync(path.join(d, f))));
    need(src, 'This zip is not a panel version.');
    execFileSync('systemd-run', ['--unit=onyx-update', '--collect', '--setenv=HOME=/root', '--setenv=ORBIT_APP=' + path.join(__dirname, '..'),
      '/bin/bash', '-c', 'bash "$1" > "$2" 2>&1', 'update', path.join(src, 'update.sh'), LOG]);
  } finally { busy = false; }
}
const status = () => { let log = ''; try { log = fs.readFileSync(LOG, 'utf8').slice(-2000); } catch {} return { running: running(), log }; };
module.exports = { start, status };
