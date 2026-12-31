const fs = require('fs'), path = require('path'), crypto = require('crypto');
const DIR = path.resolve(process.env.ORBIT_DATA || path.join(__dirname, 'data'));
fs.mkdirSync(DIR, { recursive: true });
const file = (n) => path.join(DIR, n + '.json');
const load = (n, def = []) => { try { return JSON.parse(fs.readFileSync(file(n))); } catch (e) { if (e.code === 'ENOENT') return def; throw e; } };
const save = (n, v) => {
  const tmp = file(n) + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file(n));
};
const update = (n, fn, def = []) => { const v = load(n, def); const r = fn(v); save(n, v); return r; };
const hash = (p, salt) => crypto.scryptSync(p, salt, 64).toString('hex');
const newId = (bytes = 4) => crypto.randomBytes(bytes).toString('hex');
module.exports = { DIR, load, save, update, hash, newId };
