const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const { DIR, load, update, newId } = require('../db');
const { docker } = require('./docker');
const { need } = require('./error');
const NET = 'orbit-sftp', box = (id) => 'orbit-sftp-' + id;
const get = (id) => load('sftp').find((x) => x.server === id);
const ignore = (p, re) => p.catch((e) => { if (!re.test(e.message)) throw e; });

async function disable(id) {
  await ignore(docker(['rm', '-f', box(id)]), /No such container/i);
  update('sftp', (a) => a.splice(0, a.length, ...a.filter((x) => x.server !== id)));
}
function keys(id) {
  const dir = path.join(DIR, 'sftp', id);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return ['ed25519', 'rsa'].flatMap((type) => {
    const file = path.join(dir, `ssh_host_${type}_key`);
    if (!fs.existsSync(file)) execFileSync('ssh-keygen', ['-q', '-t', type, '-N', '', '-f', file]);
    return ['-v', `${file}:/etc/ssh/ssh_host_${type}_key`];
  });
}
function userKeys(s) {
  const dir = path.join(DIR, 'sftp', s.id);
  return (load('users').find((u) => u.email === s.owner)?.sshKeys || []).flatMap((k, i) => {
    const file = path.join(dir, `user${i}.pub`);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, k.key + '\n', { mode: 0o644 });
    return ['-v', `${file}:/home/files/.ssh/keys/user${i}.pub:ro`];
  });
}
async function enable(s, home) {
  await disable(s.id);
  await ignore(docker(['network', 'create', '-o', 'com.docker.network.bridge.enable_icc=false', NET]), /already exists/i);
  const password = newId(16), used = new Set([...load('sftp').map((x) => x.port), ...load('servers').flatMap((x) => x.ports || [])].map(Number));
  let port = 22000, tries = 0;
  for (; port < 23000; port++) {
    if (used.has(port)) continue;
    const ok = await docker(['run', '-d', '--name', box(s.id), '--restart', 'unless-stopped', '--network', NET, '--memory', '128m', '--pids-limit', '64',
      '-p', `${port}:22`, '-v', `${home}:/home/files/data`, ...keys(s.id), ...userKeys(s), 'atmoz/sftp:alpine', `files:${password}:${s.uid}:${s.uid}`], 600000).then(() => true, () => false);
    if (ok) break;
    await ignore(docker(['rm', '-f', box(s.id)]), /No such container/i);
    if (++tries === 3) break;
  }
  need(get(s.id) === undefined && tries < 3 && port < 23000, 'Could not start SFTP. Check Docker on the host.', 500);
  update('sftp', (a) => a.push({ server: s.id, port, password }));
}
module.exports = { get, enable, disable };
