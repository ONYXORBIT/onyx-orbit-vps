const fs = require('fs'), path = require('path');
const { load, update, newId } = require('../db');
const { need } = require('./error');
const { safe, asUser, ROOT } = require('./safe');
const { tool } = require('./docker');
const servers = require('./servers');

const MAX_UPLOAD = 100 * 1024 * 1024;
const inside = (s, rel, leaf) => { const h = servers.home(s), p = safe(h, rel, leaf); need(p !== h, 'Choose a file or folder.'); return p; };
const relOf = (s, p) => path.relative(servers.home(s), p).split(path.sep).join('/');
const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };

const list = (s, rel) => asUser(s.uid, () => {
  const dir = safe(servers.home(s), rel);
  return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => !d.isSymbolicLink()).map((d) => {
    const st = fs.lstatSync(path.join(dir, d.name));
    return { name: d.name, mode: (st.mode & 0o777).toString(8).padStart(3, '0'), dir: d.isDirectory(), size: d.isDirectory() ? 0 : st.size, time: st.mtimeMs };
  }).sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name));
});
const read = (s, rel) => asUser(s.uid, () => {
  const p = inside(s, rel), st = fs.statSync(p);
  need(st.isFile() && st.size <= 1024 * 1024, 'Only files up to 1 MB can be edited.');
  return fs.readFileSync(p, 'utf8');
});
const write = (s, rel, data) => asUser(s.uid, () => fs.writeFileSync(inside(s, rel), data));
const mkdir = (s, rel) => asUser(s.uid, () => { const p = inside(s, rel); need(!exists(p), 'Already exists.'); fs.mkdirSync(p); });
const move = (s, from, to) => asUser(s.uid, () => {
  const a = inside(s, from, true), b = inside(s, to, true);
  need(exists(a), 'Not found.');
  need(!exists(b), 'The destination already exists.');
  need(!b.startsWith(a + path.sep), 'You cannot move a folder into itself.');
  fs.renameSync(a, b);
});

function trashDir(s) {
  const d = path.join(servers.TRASH, s.id);
  if (!exists(d)) { fs.mkdirSync(d, { mode: 0o700 }); if (ROOT) fs.chownSync(d, s.uid, s.uid); }
  return d;
}
function trash(s, rels) {
  need(Array.isArray(rels) && rels.length && rels.length <= 500, 'Choose files to delete.');
  const d = trashDir(s);
  for (const rel of rels) {
    const id = newId(8);
    const orig = asUser(s.uid, () => { const p = inside(s, rel, true); need(exists(p), 'Not found.'); fs.renameSync(p, path.join(d, id)); return relOf(s, p); });
    update('trash', (a) => a.push({ id, server: s.id, path: orig, time: new Date().toISOString() }));
  }
}
const trashList = (s) => load('trash').filter((x) => x.server === s.id).reverse();
const trashItem = (s, id) => { const x = trashList(s).find((t) => t.id === id); need(x, 'Not found.', 404); return x; };
const forget = (ids) => update('trash', (a) => a.splice(0, a.length, ...a.filter((x) => !ids.includes(x.id))));
function restore(s, id) {
  const item = trashItem(s, id), d = trashDir(s);
  asUser(s.uid, () => {
    const to = inside(s, item.path, true);
    need(!exists(to), 'Something with this name already exists.');
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(path.join(d, item.id), to);
  });
  forget([id]);
}
function purge(s, id) {
  const ids = id ? [trashItem(s, id).id] : trashList(s).map((x) => x.id);
  const d = trashDir(s);
  asUser(s.uid, () => ids.forEach((i) => fs.rmSync(path.join(d, i), { recursive: true, force: true })));
  forget(ids);
}

async function extract(s, rel) {
  const p = asUser(s.uid, () => { const p = inside(s, rel); need(fs.statSync(p).isFile(), 'Not a file.'); return p; });
  need(/\.(zip|rar|7z|tar|tar\.gz|tgz|tar\.xz|tar\.bz2)$/i.test(p), 'Supported: zip, rar, 7z, tar, tar.gz.');
  const dir = path.posix.dirname('/data/' + relOf(s, p));
  await tool(s.uid, [`${servers.home(s)}:/data`], ['bsdtar', '-xf', '/data/' + relOf(s, p), '-C', dir]);
}
const chmod = (s, rel, mode) => asUser(s.uid, () => {
  need(typeof mode === 'string' && /^[0-7]{3}$/.test(mode), 'Use three digits from 0 to 7.');
  const p = inside(s, rel), bits = parseInt(mode, 8), min = fs.statSync(p).isDirectory() ? 0o700 : 0o400;
  need((bits & min) === min, 'The owner must keep access (folders 7xx, files at least 4xx).');
  fs.chmodSync(p, bits);
});
async function compress(s, dir, names, format = 'zip') {
  need(['zip', 'tar.gz'].includes(format), 'Unknown archive format.');
  const base = asUser(s.uid, () => safe(servers.home(s), dir));
  need(Array.isArray(names) && names.length && names.every((n) => typeof n === 'string' && n && !n.includes('/') && n !== '..' && n !== '.'), 'Choose files.');
  const out = `archive-${Date.now()}.${format}`;
  const inner = path.posix.join('/data', relOf(s, base));
  await tool(s.uid, [`${servers.home(s)}:/data`], ['bsdtar', ...(format === 'zip' ? ['--format', 'zip'] : ['-z']), '-cf', path.posix.join(inner, out), '-C', inner, ...names.map((n) => './' + n)]);
  return out;
}
// Text search inside files. Bounded so a large server cannot stall the panel.
const search = (s, rel, q) => asUser(s.uid, () => {
  const needle = String(q || '').toLowerCase();
  need(needle.length >= 2 && needle.length <= 100, 'Type 2 to 100 characters.');
  const root = servers.home(s), queue = [safe(root, rel)], items = [], end = Date.now() + 2000;
  let seen = 0;
  while (queue.length && items.length < 50 && seen < 3000 && Date.now() < end) {
    const dir = queue.shift();
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) { if (d.name !== 'node_modules') queue.push(p); continue; }
      if (!d.isFile() || items.length >= 50 || ++seen > 3000 || Date.now() > end || fs.lstatSync(p).size > 512 * 1024) continue;
      const text = fs.readFileSync(p, 'utf8');
      if (text.includes('\0')) continue;
      const n = text.split('\n').findIndex((l) => l.toLowerCase().includes(needle));
      if (n >= 0) items.push({ path: relOf(s, p), line: n + 1, text: text.split('\n')[n].trim().slice(0, 160) });
    }
  }
  return { items, partial: queue.length > 0 || items.length >= 50 };
});
function upload(req, s, rel) {
  inside(s, rel);
  return new Promise((ok, fail) => {
    const parts = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size <= MAX_UPLOAD) parts.push(c); });
    req.on('error', fail);
    req.on('end', () => {
      try { need(size <= MAX_UPLOAD, 'File is larger than 100 MB.', 413); write(s, rel, Buffer.concat(parts)); ok(); } catch (e) { fail(e); }
    });
  });
}
function openRead(s, rel) {
  return asUser(s.uid, () => {
    const p = inside(s, rel);
    const fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) { fs.closeSync(fd); need(false, 'Not a file.'); }
    return { fd, size: st.size, name: path.basename(p) };
  });
}
module.exports = { search, list, read, write, mkdir, move, chmod, trash, trashList, restore, purge, extract, compress, upload, openRead };
