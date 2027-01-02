// Servers that run on other VPS nodes. The agent asks for the wanted state on every heartbeat.
const { load, update, newId } = require('../db');
const { need } = require('./error');
const templates = require('./templates');
const blobs = require('./blobs');
const int = (v, min, max, what) => { const n = Number(v); need(Number.isInteger(n) && n >= min && n <= max, `${what}: ${min} to ${max}.`); return n; };
// Online node with the most room left. Counts memory already promised to its servers, not just what is free now.
function best(memory, port) {
  const remote = load('remote');
  const fits = load('nodes').map((n) => {
    const st = n.stats || {}, mine = remote.filter((s) => s.node === n.id);
    const total = (st.memTotal || 0) / 1048576, promised = mine.reduce((sum, s) => sum + s.memory, 0);
    const room = Math.min(total - promised, (st.memFree || 0) / 1048576) - memory;
    const ok = Date.now() - (n.seen || 0) < 30000 && room >= 0 && st.diskFree >= 2 ** 30 && !mine.some((s) => s.port === port);
    return ok && { id: n.id, room, load: st.load / (st.cpus || 1) };
  }).filter(Boolean).sort((a, b) => (a.load > 1) - (b.load > 1) || b.room - a.room);
  need(fits.length, 'No online node has enough memory, disk space and a free port.');
  return fits[0].id;
}
function create(b) {
  if (b.node === 'auto') b = { ...b, node: best(Number(b.memory), Number(b.port)) };
  need(load('nodes').some((n) => n.id === b.node), 'Pick a node.');
  require('./alloc').check(b.node, b.port);
  const t = templates.get(b.template);
  need(t, 'Pick a template.');
  const name = String(b.name || '').trim().slice(0, 40), git = String(b.git || '').trim();
  need(name, 'Enter a name.');
  need(!git || /^https:\/\/[^\s@]+$/.test(git), 'The Git address must start with https://');
  const memory = int(b.memory, 128, 65536, 'Memory (MB)'), cpu = int(b.cpu, 10, 3200, 'CPU (%)'), port = int(b.port, 1024, 65535, 'Port');
  update('remote', (a) => {
    need(a.length < 200 && !a.some((x) => x.node === b.node && x.port === port), 'This port is already used on this node.');
    a.push({ id: newId(), node: b.node, name, template: b.template, memory, cpu, port, git, want: 'stopped', rev: 0, state: 'new' });
  });
}
function power(id, action) {
  need(['start', 'stop', 'delete'].includes(action), 'Unknown action.');
  update('remote', (a) => {
    const i = a.findIndex((x) => x.id === id);
    need(i >= 0, 'Server not found.', 404);
    if (action === 'delete' && !load('nodes').some((n) => n.id === a[i].node)) return a.splice(i, 1);
    need(!a[i].move, 'The server is being moved.');
    a[i].want = { start: 'running', stop: 'stopped', delete: 'deleted' }[action];
    if (action === 'start') a[i].rev++;
  });
}
function spec(s) {
  const t = templates.get(s.template);
  if (!t) return null;
  const env = { ...t.env, HOME: '/tmp', SERVER_PORT: String(s.port) };
  if (s.git) env.GIT_ADDRESS = s.git;
  if (t.nest === 'Minecraft') env.MEMORY = Math.floor(s.memory * 0.75) + 'M';
  const image = s.git && t.vars ? t.image.replace(/-alpine$/, '-bookworm') : t.image;
  return { id: s.id, want: s.want, rev: s.rev, image, memory: s.memory, cpus: s.cpu / 100, port: s.port, inner: t.innerPort || s.port, udp: !!t.udp,
    dir: t.dataDir, env: Object.entries(env).map(([k, v]) => `${k}=${v}`), cmd: t.argv ? t.argv({ ...s, file: t.startFile || '' }) : [], seed: t.seed || {}, cmds: s.cmds || [], ops: s.ops || [] };
}
function send(id, text) {
  text = String(text || '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, 1000);
  need(text, 'Type a command.');
  update('remote', (a) => {
    const s = a.find((x) => x.id === id);
    need(s && s.want === 'running', 'Start the server first.');
    s.cmds = [...(s.cmds || []), { n: Date.now(), text }].slice(-20);
  });
}
const OPS = ['list', 'read', 'save', 'remove', 'mkdir', 'move', 'get', 'extract', 'backup', 'backups', 'restore'];
function op(id, kind, file, text) {
  const path = String(file || '').replace(/^\/+/, ''), n = Date.now();
  const body = kind === 'move' ? String(text || '').trim().replace(/^\/+/, '') : String(text || '');
  need(kind !== 'move' || (body && body.length < 300 && !/[\r\n\0]/.test(body) && !body.split('/').includes('..')), 'Write the new path in the Content box.');
  need(OPS.includes(kind), 'Unknown action.');
  need(path.length < 300 && !/[\r\n\0]/.test(path) && !path.split('/').includes('..'), 'Invalid path.');
  need(!['read', 'save', 'remove', 'mkdir', 'move', 'get', 'extract'].includes(kind) || path.split('/').some((p) => p && p !== '.'), 'Enter a file name.');
  need(kind !== 'restore' || /^[0-9-]+\.tar\.gz$/.test(path), 'Enter a backup name from the list.');
  need(body.length <= 20000, 'The file is too large for this editor.');
  update('remote', (a) => {
    const s = a.find((x) => x.id === id);
    need(s, 'Server not found.', 404);
    need(kind !== 'restore' || (s.want === 'stopped' && s.state === 'stopped'), 'Stop the server first.');
    need((s.ops || []).length < 5, 'Wait for the previous actions to finish.');
    need(!s.move, 'The server is being moved.');
    const blob = kind === 'get' ? blobs.make(s.node, path.split('/').pop()) : undefined;
    s.ops = [...(s.ops || []), { n, op: kind, path, text: blob || body }];
  });
  return { n, blob: load('remote').find((x) => x.id === id).ops.at(-1).text };
}
const output = (id) => ({ log: load('remotelogs', {})[id] || '', result: load('remoteres', {})[id] || null });
function put(id, blob, file) {
  update('remote', (a) => {
    const s = a.find((x) => x.id === id);
    need(s && !s.move && (s.ops || []).length < 5, 'The server is busy.');
    s.ops = [...(s.ops || []), { n: Date.now(), op: 'put', path: file, text: blob }];
  });
}
// Move: the old node exports an archive, then the new node imports it. Old files stay on the old node.
function transfer(id, to) {
  need(load('nodes').some((n) => n.id === to && Date.now() - (n.seen || 0) < 30000), 'Pick an online node.');
  update('remote', (a) => {
    const s = a.find((x) => x.id === id);
    need(s && s.node !== to, 'Pick another node.');
    need(s.want === 'stopped' && s.state === 'stopped' && !s.move && !(s.ops || []).length, 'Stop the server and wait for file actions first.');
    need(!a.some((x) => x.node === to && x.port === s.port), 'This port is already used on that node.');
    const n = Date.now(), blob = blobs.make(s.node, 'move.tar.gz');
    s.move = { from: s.node, to, blob, n, step: 'export', started: n };
    s.ops = [{ n, op: 'export', path: '', text: blob }];
  });
}
function advance(s, r) {
  const m = s.move;
  if (!m || !r || Number(r.n) !== m.n) return;
  if (m.step === 'export' && r.ok) {
    update('blobs', (a) => { const b = a.find((x) => x.id === m.blob); if (b) b.node = m.to; });
    m.step = 'import'; m.n = Date.now(); s.node = m.to; s.rev++;
    s.ops = [{ n: m.n, op: 'import', path: '', text: m.blob }];
  } else {
    if (!r.ok) s.node = m.from;
    update('moves', (a) => { a.unshift({ name: s.name, from: m.from, to: m.to, ok: !!r.ok, secs: Math.round((Date.now() - m.started) / 1000) }); a.splice(20); });
    delete s.move; s.ops = [];
  }
}
function sync(node, { servers: states = {}, logs = {}, ack = {}, results = {}, done = {} } = {}) {
  if (!load('remote').some((s) => s.node === node)) return [];
  return update('remote', (a) => {
    for (let i = a.length - 1; i >= 0; i--) {
      const s = a[i];
      if (s.node !== node || !states[s.id]) continue;
      if (s.ops) s.ops = s.ops.filter((o) => o.n > Number(done[s.id] || 0));
      if (s.cmds) s.cmds = s.cmds.filter((c) => c.n > Number(ack[s.id] || 0));
      if (s.want === 'deleted' && states[s.id] === 'deleted') a.splice(i, 1);
      else s.state = String(states[s.id]).slice(0, 20);
      advance(s, results[s.id]);
    }
    update('remotelogs', (all) => {
      for (const s of a) if (s.node === node && typeof logs[s.id] === 'string') all[s.id] = logs[s.id].slice(-4000);
      for (const id of Object.keys(all)) if (!a.some((s) => s.id === id)) delete all[id];
    }, {});
    update('remoteres', (all) => {
      for (const s of a) { const r = results[s.id]; if (s.node === node && r) all[s.id] = { n: Number(r.n), ok: !!r.ok, out: String(r.out).slice(0, 20000) }; }
      for (const id of Object.keys(all)) if (!a.some((s) => s.id === id)) delete all[id];
    }, {});
    return a.filter((s) => s.node === node).map(spec).filter(Boolean);
  });
}
const list = () => ({ items: load('remote'), nodes: load('nodes').map((n) => ({ id: n.id, name: n.name, online: Date.now() - (n.seen || 0) < 30000 })) });
module.exports = { put, transfer, create, power, send, op, output, sync, list };
