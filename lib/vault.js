// Backup encryption (AES-256-GCM). File layout: magic, iv, data, tag. Old unencrypted backups still open.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { DIR, newId } = require('../db');
const { need } = require('./error');
const MAGIC = Buffer.from('ORBENC1\0'), KEY = path.join(DIR, 'backup.key'), TMP = path.join(DIR, 'vault-tmp');
function key() {
  try { fs.writeFileSync(KEY, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  return fs.readFileSync(KEY);
}
async function encrypt(src, dst) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv), part = dst + '.part';
  try {
    fs.writeFileSync(part, Buffer.concat([MAGIC, iv]), { mode: 0o600 });
    await pipeline(fs.createReadStream(src), c, fs.createWriteStream(part, { flags: 'a' }));
    fs.appendFileSync(part, c.getAuthTag());
    fs.renameSync(part, dst);
  } finally { fs.rmSync(part, { force: true }); }
}
function read(file, pos, len) {
  const b = Buffer.alloc(len), fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, b, 0, len, pos); } finally { fs.closeSync(fd); }
  return b;
}
// Returns a readable plain copy and a function that deletes it.
async function open(file) {
  const size = fs.statSync(file).size;
  if (size < 36 || !read(file, 0, 8).equals(MAGIC)) return { file, done() {} };
  fs.mkdirSync(TMP, { recursive: true, mode: 0o700 });
  const out = path.join(TMP, newId(8) + '.tar.gz'), done = () => fs.rmSync(out, { force: true });
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key(), read(file, 8, 12));
    d.setAuthTag(read(file, size - 16, 16));
    await pipeline(fs.createReadStream(file, { start: 20, end: size - 17 }), d, fs.createWriteStream(out, { mode: 0o644 }));
  } catch { done(); need(false, 'This backup is damaged or the key is wrong.'); }
  return { file: out, done };
}
module.exports = { encrypt, open };
