const fs = require('fs'), path = require('path'), crypto = require('crypto');
const Database = require('better-sqlite3');
const DIR = path.resolve(process.env.ORBIT_DATA || path.join(__dirname, 'data'));
fs.mkdirSync(DIR, { recursive: true });
const dbFile = path.join(DIR, 'orbit.db');
fs.closeSync(fs.openSync(dbFile, 'a', 0o600));
const db = new Database(dbFile);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
db.exec('CREATE TABLE IF NOT EXISTS kv (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
const get = db.prepare('SELECT value FROM kv WHERE name = ?');
const put = db.prepare('INSERT INTO kv (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value');
const load = (n, def = []) => { const row = get.get(n); return row ? JSON.parse(row.value) : def; };
const save = (n, v) => { put.run(n, JSON.stringify(v)); };
const names = () => db.prepare('SELECT name FROM kv').all().map((r) => r.name);
const tx = db.transaction((n, fn, def) => { const v = load(n, def); const r = fn(v); save(n, v); return r; });
const update = (n, fn, def = []) => tx.immediate(n, fn, def);
// Imports the JSON files of older versions once. A damaged file stops the start instead of losing data.
const old = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'));
if (old.length) {
  db.transaction(() => { for (const f of old) if (!get.get(f.slice(0, -5))) save(f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(DIR, f)))); }).immediate();
  for (const f of old) try { fs.renameSync(path.join(DIR, f), path.join(DIR, f + '.migrated')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
const hash = (p, salt) => crypto.scryptSync(p, salt, 64).toString('hex');
const newId = (bytes = 4) => crypto.randomBytes(bytes).toString('hex');
// Daily copy of the panel's own data. Keeps the last 7.
async function snapshot() {
  const dir = path.join(DIR, 'panel-backups'), file = path.join(dir, new Date().toISOString().slice(0, 10) + '.db');
  if (fs.existsSync(file)) return;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  await db.backup(file + '.tmp');
  fs.chmodSync(file + '.tmp', 0o600);
  const copy = new Database(file + '.tmp'), ok = copy.pragma('integrity_check', { simple: true }) === 'ok';
  copy.close();
  if (!ok) throw new Error('Panel backup failed the integrity check.');
  fs.renameSync(file + '.tmp', file);
  fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort().reverse().slice(7).forEach((f) => fs.rmSync(path.join(dir, f)));
}
module.exports = { snapshot, DIR, load, save, update, names, hash, newId };
