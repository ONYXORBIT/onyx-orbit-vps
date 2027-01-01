const fs = require('fs'), path = require('path');
const { spawn } = require('child_process');
const { DIR, load, update, newId } = require('../db');
const { need, Fail } = require('./error');
const { docker, tool, LOCK } = require('./docker');
const { asUser, ROOT } = require('./safe');
const templates = require('./templates');
const vault = require('./vault');
const { log, alert, webhook } = require('./notify');

const SERVERS = path.join(DIR, 'servers'), BACKUPS = path.join(DIR, 'backups'), TRASH = path.join(DIR, 'trash');
const home = (s) => path.join(SERVERS, s.id);
const box = (s) => 'orbit-' + s.id;
const NET = 'orbit-net';
const busy = new Map(), history = new Map(), crashes = new Map();

const get = (id) => { const s = load('servers').find((x) => x.id === id); need(s, 'Server not found.', 404); return s; };
const patch = (id, fn) => update('servers', (a) => { const s = a.find((x) => x.id === id); need(s, 'Server not found.', 404); fn(s, a); return s; });
async function locked(id, fn) {
  const end = Date.now() + 60000;
  while (busy.has(id)) {
    need(Date.now() < end, 'Another operation is running on this server. Try again.', 409);
    await new Promise((r) => setTimeout(r, 200));
  }
  busy.set(id, true);
  try { return await fn(); } finally { busy.delete(id); }
}
const nextUid = (all) => (ROOT ? Math.max(100000, ...all.map((s) => s.uid || 0)) + 1 : process.getuid?.() || 1000);
function makeDir(dir, uid) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (ROOT) fs.chownSync(dir, uid, uid);
  fs.chmodSync(dir, 0o700);
}
function chownTree(p, uid) {
  if (!ROOT) return;
  fs.lchownSync(p, uid, uid);
  if (fs.lstatSync(p).isDirectory()) for (const f of fs.readdirSync(p)) chownTree(path.join(p, f), uid);
}
async function init() {
  fs.chmodSync(DIR, 0o711);
  for (const d of [SERVERS, TRASH]) { fs.mkdirSync(d, { recursive: true }); fs.chmodSync(d, 0o711); }
  fs.mkdirSync(BACKUPS, { recursive: true, mode: 0o700 });
  if (ROOT) {
    try { asUser(100000, () => fs.statSync(SERVERS)); } catch { throw new Error(`Data folder ${DIR} must be reachable by other users. Install under /opt (not /root).`); }
  }
  for (const s of load('servers').filter((x) => !x.uid)) {
    const running = await docker(['inspect', '-f', '{{.State.Running}}', box(s)]).then((o) => o.trim() === 'true', () => false);
    await docker(['rm', '-f', box(s)]).catch(() => {});
    const x = patch(s.id, (y, all) => { y.uid = nextUid(all); y.want = running ? 'running' : 'stopped'; y.template ||= 'node'; y.file ||= 'index.js'; });
    chownTree(home(x), x.uid);
    if (ROOT) fs.chmodSync(home(x), 0o700);
  }
}
const databases = require('./databases');
const mounts = require('./mounts');
async function network() {
  await docker(['network', 'inspect', NET]).catch(() => docker(['network', 'create', '-o', 'com.docker.network.bridge.enable_icc=false', NET]));
}
function runArgs(s) {
  const t = templates.get(s.template);
  need(t, 'The template of this server no longer exists.');
  const env = { ...t.env, ...s.env, HOME: '/tmp' };
  if (s.ports?.length) env.SERVER_PORT = String(s.ports[0]);
  if (t.nest === 'Minecraft') env.MEMORY = Math.floor(s.memory * 0.75) + 'M';
  return ['run', '-d', '-i', '--init', '--name', box(s), '--network', NET, '--memory', s.memory + 'm', '--memory-swap', s.memory + (s.swap || 0) + 'm',
    ...(s.cpuset ? ['--cpuset-cpus', s.cpuset] : []),
    '--cpus', String(s.cpu / 100), '--pids-limit', t.nest === 'Minecraft' ? '1000' : '200', ...LOCK, '--user', `${s.uid}:${s.uid}`,
    '--log-opt', 'max-size=10m', '--log-opt', 'max-file=3', '-v', `${home(s)}:${t.dataDir}`, '-w', t.dataDir,
    ...(s.ports || []).flatMap((p, i) => { const map = `${p}:${i === 0 && t.innerPort ? t.innerPort : p}`; return t.udp ? ['-p', map, '-p', map + '/udp'] : ['-p', map]; }),
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    ...mounts.args(s.id),
    imageFor(t, s, env), ...(s.command ? s.command.split(/\s+/).filter(Boolean) : t.argv ? t.argv(s) : [])];
}
// Git needs a full image: the small alpine ones do not include it.
function imageFor(t, s, env) {
  const image = s.image || t.image;
  return t.vars && env.GIT_ADDRESS && env.USER_UPLOAD !== '1' && t.images.some(([i]) => i === image) ? image.replace(/-alpine$/, '-bookworm') : image;
}
async function launch(s) {
  await network();
  await docker(['rm', '-f', box(s)]).catch(() => {});
  if (!databases.list(s.id).length) return docker(runArgs(s), 600000);
  await docker(['create', ...runArgs(s).slice(2)], 600000);
  await databases.attach(s.id, box(s));
  await docker(['start', box(s)]);
}
const halt = (s) => docker(['stop', '-t', '10', box(s)]).catch((e) => { if (!/No such container/i.test(e.message)) throw e; });

async function power(id, action, actor) {
  return locked(id, async () => {
    patch(id, (s) => { s.want = 'stopped'; });
    if (action === 'stop') await halt(get(id));
    else if (action === 'kill') await docker(['kill', box({ id })]).catch((e) => { if (!/No such container|not running/i.test(e.message)) throw e; });
    else {
      if (action === 'restart') await halt(get(id));
      need(!get(id).suspended, 'This server is suspended.', 403);
      need(!(await measure(id)), 'This server is over its disk limit. Delete some files first.');
      await launch(get(id));
      patch(id, (s) => { s.want = 'running'; });
    }
    crashes.delete(id);
    log(id, actor, `Power: ${action}`);
    webhook(action === 'stop' || action === 'kill' ? 'server.stop' : 'server.start', `${get(id).name}: ${action} by ${actor}`);
  });
}
const state = (s) => docker(['inspect', '-f', '{{.State.Running}}', box(s)]).then((o) => o.trim() === 'true', () => false);

function command(s, text) {
  text = String(text || '').replace(/[\r\n]+/g, ' ').slice(0, 1000);
  need(text.trim(), 'Type a command.');
  return new Promise((ok, fail) => {
    state(s).then((up) => {
      if (!up) return fail(new Fail('Start the server first.'));
      const p = spawn('docker', ['attach', '--sig-proxy=false', box(s)], { stdio: ['pipe', 'ignore', 'ignore'] });
      p.on('error', () => {}); p.stdin.on('error', () => {});
      p.stdin.write(text + '\n');
      setTimeout(() => { p.kill('SIGKILL'); ok(); }, 700);
    });
  });
}

function validPorts(ports, selfId) {
  const list = [...new Set(String(ports ?? '').split(/[\s,]+/).filter(Boolean).map(Number))];
  need(list.length <= 10, 'Up to 10 ports per server.');
  const panel = Number(process.env.PORT || 3000);
  for (const p of list) {
    need(Number.isInteger(p) && p >= 1024 && p <= 65535 && p !== panel, `Port ${p} is not allowed (use 1024 to 65535).`);
    need(!load('servers').some((s) => s.id !== selfId && s.ports?.includes(p)), `Port ${p} is used by another server.`);
  }
  return list;
}
function validDisk(v) {
  const n = Math.floor(Number(v || 0));
  need(n === 0 || (n >= 100 && n <= 10485760), 'Disk limit must be 0 (no limit) or at least 100 MB.');
  return n;
}
const usedMb = (s) => new Promise((ok) => require('child_process').execFile('du', ['-sk', home(s)], { timeout: 60000 },
  (e, out) => ok(Math.ceil((parseInt(out, 10) || 0) / 1024))));
async function measure(id) {
  const s = get(id), used = s.disk ? await usedMb(s) : 0, over = !!s.disk && used > s.disk;
  patch(id, (x) => { x.diskUsed = used; x.overDisk = over; });
  return over;
}
async function checkDisk() {
  for (const s of load('servers').filter((x) => x.disk || x.overDisk)) {
    try {
      const was = s.overDisk;
      if (!(await measure(s.id))) continue;
      await require('./sftp').disable(s.id);
      if (get(s.id).want === 'running') await power(s.id, 'stop', 'system');
      if (!was) alert('alert', s, `${s.name} is over its disk limit and was stopped.`);
    } catch (e) { console.error('Disk check:', e.message); }
  }
}
async function reinstall(id, actor) {
  await locked(id, async () => {
    const s = patch(id, (x) => { x.want = 'stopped'; });
    await docker(['rm', '-f', box(s)]).catch((e) => { if (!/No such container/i.test(e.message)) throw e; });
    const t = templates.get(s.template);
    need(t, 'The template of this server no longer exists.');
    asUser(s.uid, () => {
      for (const f of fs.readdirSync(home(s))) fs.rmSync(path.join(home(s), f), { recursive: true, force: true });
      for (const [f, text] of Object.entries(t.seed)) fs.writeFileSync(path.join(home(s), f), text);
    });
    await measure(id);
  });
  log(id, actor, 'Reinstalled the server');
}
function validLimits(memory, cpu) {
  memory = Number(memory); cpu = Number(cpu);
  need(memory >= 128 && memory <= 1048576 && cpu >= 10 && cpu <= 6400, 'Check memory (128+ MB) and CPU (10 to 6400%).');
  return { memory: Math.floor(memory), cpu: Math.floor(cpu) };
}
function extras(b) {
  const x = {};
  const int = (k, key, min, max, what) => { if (b[k] === undefined || b[k] === '') return; const n = Number(b[k]); need(Number.isInteger(n) && n >= min && n <= max, `${what}: ${min} to ${max}.`); x[key] = n; };
  int('swap', 'swap', 0, 1048576, 'Swap (MB)');
  int('databaseLimit', 'databaseLimit', 0, 20, 'Database limit');
  int('backupLimit', 'backupKeep', 1, 50, 'Backup limit');
  if (b.description !== undefined) x.description = String(b.description).trim().slice(0, 200);
  if (b.cpuset !== undefined) { x.cpuset = String(b.cpuset).trim(); need(/^(\d{1,3}(-\d{1,3})?(,\d{1,3}(-\d{1,3})?)*)?$/.test(x.cpuset), 'CPU pinning looks like 0 or 0-1,3.'); }
  if (b.image !== undefined) { x.image = String(b.image).trim(); need(!x.image || /^[a-z0-9][\w./:@-]{0,200}$/i.test(x.image), 'Invalid Docker image.'); }
  if (b.env && typeof b.env === 'object') x.env = Object.fromEntries(Object.entries(b.env).slice(0, 50).filter(([k]) => /^[A-Z_][A-Z0-9_]{0,60}$/i.test(k)).map(([k, v]) => [k, String(v).slice(0, 500)]));
  if (b.command !== undefined) x.command = String(b.command).trim().slice(0, 500);
  return x;
}
function create(b, actor) {
  const name = String(b.name || '').trim().slice(0, 40);
  const owner = String(b.owner || actor).toLowerCase();
  const t = templates.get(b.template);
  need(name && t, 'Enter a name and choose a template.');
  need(load('users').some((u) => u.email === owner), 'Owner email does not exist.');
  const limits = { ...validLimits(b.memory, b.cpu), disk: validDisk(b.disk) }, ports = validPorts(b.ports), more = extras(b);
  const s = update('servers', (all) => {
    const s = { id: newId(), name, owner, ...limits, ports, template: t.id, file: t.startFile || '', env: {}, uid: nextUid(all), want: 'stopped', backupEvery: 24, backupKeep: 5, subusers: [], ...more };
    all.push(s);
    return s;
  });
  makeDir(home(s), s.uid);
  asUser(s.uid, () => { for (const [f, text] of Object.entries(t.seed)) fs.writeFileSync(path.join(home(s), f), text); });
  log(s.id, actor, 'Server created');
  return s;
}
async function remove(id) {
  await locked(id, async () => {
    const s = get(id);
    await docker(['rm', '-f', box(s)]).catch((e) => { if (!/No such container/i.test(e.message)) throw e; });
    await databases.removeAll(id);
    await require('./sftp').disable(id);
    for (const dir of [SERVERS, BACKUPS, TRASH]) fs.rmSync(path.join(dir, id), { recursive: true, force: true });
    update('servers', (a) => a.splice(a.findIndex((x) => x.id === id), 1));
    for (const n of ['schedules', 'activity']) update(n, (a) => a.splice(0, a.length, ...a.filter((x) => (n === 'activity' ? x.id : x.server) !== id)));
    update('trash', (a) => a.splice(0, a.length, ...a.filter((x) => x.server !== id)));
    history.delete(id); crashes.delete(id);
  });
}

const bdir = (id) => path.join(BACKUPS, id);
const backups = (id) => (fs.existsSync(bdir(id)) ? fs.readdirSync(bdir(id)).filter((f) => f.endsWith('.tar.gz')).sort().reverse()
  .map((name) => ({ name, size: fs.statSync(path.join(bdir(id), name)).size })) : []);
function backupFile(id, name) {
  need(backups(id).some((b) => b.name === name), 'Backup not found.', 404);
  return path.join(bdir(id), name);
}
async function pack(s, target) {
  const tmp = target + '.part';
  try {
    await tool(s.uid, [`${home(s)}:/data:ro`], ['bsdtar', '-czf', '-', '--exclude', 'node_modules', '-C', '/data', '.'], { out: tmp });
    fs.chmodSync(tmp, 0o644);
    fs.renameSync(tmp, target);
  } finally { fs.rmSync(tmp, { force: true }); }
}
const unpack = (s, file) => tool(s.uid, [`${home(s)}:/data`, `${file}:/backup.tar.gz:ro`], ['bsdtar', '-xzf', '/backup.tar.gz', '-C', '/data']);
async function backup(id, actor) {
  const name = new Date().toISOString().replace(/[:.]/g, '-') + '.tar.gz';
  await locked(id, async () => {
    const s = get(id);
    fs.mkdirSync(bdir(id), { recursive: true, mode: 0o700 });
    const raw = path.join(bdir(id), name + '.raw');
    try { await pack(s, raw); await vault.encrypt(raw, path.join(bdir(id), name)); } finally { fs.rmSync(raw, { force: true }); }
    backups(id).slice(s.backupKeep || 5).forEach((b) => fs.rmSync(path.join(bdir(id), b.name)));
  });
  log(id, actor, 'Created a backup');
  return name;
}
async function restore(id, name, actor) {
  const file = backupFile(id, name);
  await locked(id, async () => {
    const plain = await vault.open(file);
    try {
    const s = patch(id, (x) => { x.want = 'stopped'; });
    await docker(['rm', '-f', box(s)]).catch((e) => { if (!/No such container/i.test(e.message)) throw e; });
    await tool(s.uid, [`${plain.file}:/backup.tar.gz:ro`], ['bsdtar', '-tzf', '/backup.tar.gz']);
    asUser(s.uid, () => { for (const f of fs.readdirSync(home(s))) fs.rmSync(path.join(home(s), f), { recursive: true, force: true }); });
    await unpack(s, plain.file);
    } finally { plain.done(); }
  });
  log(id, actor, 'Restored a backup');
}
// A real restore into a throwaway folder. The server itself is not touched.
async function verify(id, name, actor) {
  const file = backupFile(id, name);
  await locked(id, async () => {
    const s = get(id), scratch = { id: 'verify-' + newId(), uid: s.uid };
    const plain = await vault.open(file);
    try { makeDir(home(scratch), s.uid); await unpack(scratch, plain.file); }
    finally { plain.done(); fs.rmSync(home(scratch), { recursive: true, force: true }); }
  });
  log(id, actor, 'Verified a backup');
}
async function clone(id, name, actor) {
  const src = get(id);
  const tmp = path.join(BACKUPS, 'clone-' + newId() + '.tar.gz');
  const s = create({ name: name || src.name + ' copy', owner: src.owner, template: src.template, memory: src.memory, cpu: src.cpu }, actor);
  try {
    await locked(id, () => pack(src, tmp));
    await unpack(s, tmp);
  } catch (e) { await remove(s.id); throw e; } finally { fs.rmSync(tmp, { force: true }); }
  return patch(s.id, (x) => { x.env = { ...src.env }; x.file = src.file; });
}

async function watch() {
  const want = load('servers').filter((s) => s.want === 'running' && !busy.has(s.id));
  if (!want.length) return;
  const out = await docker(['ps', '-a', '--filter', 'name=orbit-', '--format', '{{.Names}} {{.State}}']);
  const states = Object.fromEntries(out.trim().split('\n').filter(Boolean).map((l) => l.split(' ')));
  for (const w of want) {
    if (['running', 'restarting', 'paused'].includes(states[box(w)])) continue;
    if (busy.has(w.id) || load('servers').find((x) => x.id === w.id)?.want !== 'running') continue;
    await locked(w.id, async () => {
      const times = (crashes.get(w.id) || []).filter((t) => Date.now() - t < 600000);
      times.push(Date.now()); crashes.set(w.id, times);
      if (times.length > 3) {
        patch(w.id, (s) => { s.want = 'stopped'; });
        alert('server.crash', w, `${w.name} keeps crashing and was stopped. Check the console.`);
        return;
      }
      if (states[box(w)]) await docker(['start', box(w)]); else await launch(w);
      log(w.id, 'system', 'Crash detected: restarted');
      alert('server.crash', w, `${w.name} stopped unexpectedly and was restarted (${times.length}/3).`);
    }).catch((e) => console.error('Crash recovery:', e.message));
  }
}
const warned = new Map();
async function sample() {
  const all = load('servers');
  if (!all.some((s) => s.want === 'running')) return;
  const out = await docker(['stats', '--no-stream', '--format', '{{json .}}']);
  for (const line of out.trim().split('\n').filter(Boolean)) {
    const d = JSON.parse(line), s = all.find((x) => box(x) === d.Name);
    if (!s) continue;
    const point = { time: Date.now(), cpu: parseFloat(d.CPUPerc) || 0, mem: parseFloat(d.MemPerc) || 0, memText: d.MemUsage, net: d.NetIO, disk: d.BlockIO };
    history.set(s.id, [...(history.get(s.id) || []), point].slice(-120));
    if (point.mem > 90 && Date.now() - (warned.get(s.id) || 0) > 3600000) { warned.set(s.id, Date.now()); alert('alert', s, `${s.name} is using ${d.MemPerc} of its memory.`); }
  }
}
module.exports = { verify, extras, validDisk, measure, checkDisk, reinstall, home, box, get, patch, locked, init, power, state, command, create, remove, clone, validPorts, validLimits, backups, backupFile, backup, restore, watch, sample, history, TRASH };
