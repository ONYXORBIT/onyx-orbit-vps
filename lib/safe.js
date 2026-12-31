const fs = require('fs'), path = require('path');
const { need } = require('./error');
const ROOT = process.getuid?.() === 0;
if (ROOT) process.setgroups([]);

function asUser(uid, fn) {
  if (!ROOT) return fn();
  process.setegid(uid); process.seteuid(uid);
  try {
    const r = fn();
    if (r?.then) throw new Error('asUser needs a synchronous function');
    return r;
  } finally { process.seteuid(0); process.setegid(0); }
}
function safe(home, rel, leaf = false) {
  rel = String(rel || '');
  need(!rel.includes('\0') && rel.length < 1000, 'Invalid path.');
  const full = path.resolve(home, '.' + path.posix.resolve('/', rel));
  need(full === home || full.startsWith(home + path.sep), 'Invalid path.');
  const parts = path.relative(home, full).split(path.sep).filter(Boolean);
  let cur = home;
  for (const [i, part] of parts.entries()) {
    cur = path.join(cur, part);
    let st;
    try { st = fs.lstatSync(cur); } catch { break; }
    need(!st.isSymbolicLink() || (leaf && i === parts.length - 1), 'Links are not allowed.');
  }
  return full;
}
module.exports = { ROOT, asUser, safe };
