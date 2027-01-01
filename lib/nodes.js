const { load, update, newId } = require('../db');
const { need } = require('./error');
const { sha } = require('./auth');
const KEYS = ['load', 'cpus', 'memTotal', 'memFree', 'diskTotal', 'diskFree'];
const token = (req, p) => new RegExp('^Bearer (' + p + '_[a-f0-9]+)$').exec(req.headers.authorization || '')?.[1];
const clean = (v) => String(v || '').replace(/[^\w .+-]/g, '').slice(0, 60);
function join(req, b) {
  const t = token(req, 'orbj'), hash = t && sha(t);
  let node;
  update('joins', (a) => { const i = a.findIndex((x) => x.hash === hash && x.until > Date.now()); need(i >= 0, 'This command expired. Make a new one.', 401); node = a.splice(i, 1)[0].node; });
  const location = update('locations', (a) => { if (!a.length) a.push({ id: newId(), code: 'main', name: 'Main' }); return a[0].id; });
  const key = 'orbn_' + newId(24);
  if (node && load('nodes').some((n) => n.id === node)) { update('nodes', (a) => { a.find((n) => n.id === node).hash = sha(key); }); return { key }; }
  update('nodes', (a) => a.push({ id: newId(), name: clean(b.name) || 'node', location, hash: sha(key) }));
  return { key };
}
function heartbeat(req, b) {
  const t = token(req, 'orbn'), hash = t && sha(t);
  need(hash && load('nodes').some((n) => n.hash === hash), 'Unknown node.', 401);
  update('nodes', (a) => {
    const n = a.find((x) => x.hash === hash);
    n.seen = Date.now();
    n.stats = Object.fromEntries(KEYS.map((k) => [k, Math.max(0, Number(b[k]) || 0)]));
    n.info = { arch: clean(b.arch), kernel: clean(b.kernel), agent: clean(b.agent) };
  });
  return require('./remote').sync(load('nodes').find((n) => n.hash === hash).id, b);
}
const identify = (req) => { const t = token(req, 'orbn'); return t && load('nodes').find((n) => n.hash === sha(t)); };
module.exports = { identify, join, heartbeat };
