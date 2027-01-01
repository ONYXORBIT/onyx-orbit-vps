const { load, update, snapshot } = require('../db');
const servers = require('./servers');
const auth = require('./auth');
const { alert, log } = require('./notify');
const ACTIONS = { start: 'power', stop: 'power', restart: 'power', backup: 'backups', command: 'console' };

function due(t, now) {
  if (!t.on) return false;
  if (t.type === 'every') return now - t.last >= t.minutes * 60000;
  const [h, m] = t.at.split(':').map(Number);
  const at = new Date(now); at.setHours(h, m, 0, 0);
  return now >= at && now - at < 300000 && t.last < at.getTime();
}
async function runTask(t) {
  const s = load('servers').find((x) => x.id === t.server);
  if (!s) return;
  const perms = auth.serverPerms(auth.findUser(t.by), s);
  if (!perms.includes('schedules') || !perms.includes(ACTIONS[t.action])) return log(s.id, 'system', `Schedule "${t.name}" skipped: no permission`);
  if (t.action === 'backup') await servers.backup(s.id, 'schedule');
  else if (t.action === 'command') await servers.command(s, t.command);
  else await servers.power(s.id, t.action, 'schedule');
}
async function schedules() {
  const now = Date.now();
  for (const t of load('schedules').filter((x) => due(x, now))) {
    update('schedules', (a) => { const x = a.find((y) => y.id === t.id); if (x) x.last = now; });
    await runTask(t).catch((e) => log(t.server, 'system', `Schedule "${t.name}" failed: ${e.message}`));
  }
}
const failed = new Map();
async function autoBackup() {
  for (const s of load('servers')) {
    const every = (s.backupEvery ?? 24) * 3600000;
    if (!every) continue;
    const last = servers.backups(s.id)[0];
    const lastTime = last ? Date.parse(last.name.slice(0, 24).replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/, 'T$1:$2:$3.$4Z')) : 0;
    if (Date.now() - lastTime < every || Date.now() - (failed.get(s.id) || 0) < 3600000) continue;
    await servers.backup(s.id, 'system').catch((e) => { failed.set(s.id, Date.now()); alert('backup.failed', s, `Automatic backup of ${s.name} failed: ${e.message}`); });
  }
}
function every(ms, fn) {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try { await fn(); } catch (e) { console.error(fn.name + ':', e.message); } finally { running = false; }
  }, ms).unref();
}
function start() {
  const tick = Number(process.env.ORBIT_TICK) || 0;
  every(tick || 10000, servers.watch);
  every(tick || 15000, servers.sample);
  every(tick || 60000, servers.checkDisk);
  every(tick || 20000, schedules);
  every(tick || 300000, autoBackup);
  every(tick || 3600000, snapshot);
  snapshot().catch((e) => console.error(e.message));
}
module.exports = { start, ACTIONS };
