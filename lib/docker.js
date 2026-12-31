const fs = require('fs');
const { execFile, spawn } = require('child_process');
const { newId } = require('../db');
const { Fail } = require('./error');

const docker = (args, timeout = 120000) => new Promise((ok, fail) =>
  execFile('docker', args, { maxBuffer: 16e6, timeout }, (e, out, err) =>
    (e ? fail(new Fail((err || e.message).trim().slice(-300), 500)) : ok(out + err))));

const LOCK = ['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'];

function tool(uid, mounts, args, { out } = {}) {
  const name = 'orbit-tool-' + newId();
  const full = ['run', '--rm', '--name', name, '--network', 'none', '--user', `${uid}:${uid}`, ...LOCK,
    '--memory', '512m', '--cpus', '1', '--pids-limit', '64', ...mounts.flatMap((m) => ['-v', m]), 'orbit-tools', ...args];
  return new Promise((ok, fail) => {
    const p = spawn('docker', full, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '', stream, size = 0;
    const timer = setTimeout(() => { err = 'Timed out.'; docker(['rm', '-f', name]).catch(() => {}); }, 600000);
    p.stderr.on('data', (d) => { err = (err + d).slice(-500); });
    if (out) { stream = fs.createWriteStream(out, { mode: 0o644 }); p.stdout.pipe(stream); }
    else p.stdout.on('data', (d) => { if ((size += d.length) > 16e6) return; });
    const bad = (m) => { clearTimeout(timer); fail(new Fail(m.trim().slice(-300) || 'Tool failed.', 500)); };
    p.on('error', (e) => bad(e.message));
    p.on('close', (code) => {
      if (code !== 0) return bad(err);
      clearTimeout(timer);
      if (stream && !stream.writableFinished) stream.on('finish', () => ok()).on('error', (e) => bad(e.message));
      else ok();
    });
  });
}
module.exports = { docker, tool, LOCK };
