// Temporary files passed between the panel and nodes. Removed after 2 hours.
const fs = require('fs'), path = require('path'), { pipeline } = require('stream/promises'), { Transform } = require('stream');
const { DIR, load, update, newId } = require('../db');
const { need } = require('./error');
const ROOT = path.join(DIR, 'blobs'), MAX = 2 * 1024 ** 3;
const file = (id) => path.join(ROOT, id);
function make(node, name) {
  fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 });
  const id = newId(24);
  update('blobs', (a) => {
    for (const b of a.filter((x) => Date.now() - x.time > 7200000)) fs.rmSync(file(b.id), { force: true });
    a.splice(0, a.length, ...a.filter((x) => Date.now() - x.time <= 7200000), { id, node, name, time: Date.now() });
  });
  return id;
}
const get = (id) => { const b = load('blobs').find((x) => x.id === id); need(b, 'File expired or not found.', 404); return b; };
async function receive(req, id) {
  let size = 0;
  const limit = new Transform({ transform(c, _, cb) { cb((size += c.length) > MAX ? new Error('Larger than 2 GB.') : null, c); } });
  await pipeline(req, limit, fs.createWriteStream(file(id) + '.part', { mode: 0o600 }));
  fs.renameSync(file(id) + '.part', file(id));
}
module.exports = { make, get, receive, file };
