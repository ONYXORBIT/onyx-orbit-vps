const fs = require('fs'), path = require('path');
const { load } = require('../db');
const { need } = require('./error');
const BASE = process.env.ORBIT_MOUNTS || '/var/lib/onyx-mounts';
const NAME = /^[A-Za-z0-9][\w-]{0,40}$/;
function source(folder) {
  need(NAME.test(folder), 'Use letters, numbers, - and _ in the folder name.');
  let real, base;
  try { base = fs.realpathSync(BASE); real = fs.realpathSync(path.join(BASE, folder)); } catch { need(false, `Create the folder ${BASE}/${folder} on the host first.`); }
  need(real.startsWith(base + path.sep) && !real.includes(':') && fs.statSync(real).isDirectory(), 'This folder is not allowed.');
  return real;
}
const args = (id) => load('mounts').filter((m) => m.servers.includes(id)).flatMap((m) => ['-v', `${source(m.folder)}:/mnt/${m.folder}:ro`]);
module.exports = { BASE, source, args };
