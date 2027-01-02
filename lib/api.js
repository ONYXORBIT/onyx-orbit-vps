const fs = require('fs'), os = require('os'), path = require('path');
const { DIR, load, save, update, newId } = require('../db');
const { need } = require('./error');
const auth = require('./auth');
const servers = require('./servers');
const files = require('./files');
const templates = require('./templates');
const jobs = require('./jobs');
const { docker } = require('./docker');
const notices = require('./notices');
const imagetheme = require('./imagetheme');
const { reqCtx, EVENTS, log, notify, webhook } = require('./notify');

const actions = {};
const server = (name, perm, fn) => { actions[name] = { server: perm, fn }; };
const admin = (name, perm, fn) => { actions[name] = { admin: perm, fn }; };
const account = (name, fn, sessionOnly = false) => { actions[name] = { fn, sessionOnly }; };

const mail = require('./mail');
const captcha = require('./captcha');
const settings = () => { const s = load('settings', {}); return { captcha: captcha.config().site || '', captchaProvider: captcha.config().provider || 'turnstile', require2fa: s.require2fa || 'none', units: s.units || 'decimal', name: (!Array.isArray(s) && s.name) || 'Onyx Orbit', theme: s.theme || {}, notice: s.notice || '', maintenance: !!s.maintenance, sso: Object.entries(load('oauth', {})).filter(([, c]) => c.on !== false).map(([n]) => n) }; };
const emailOk = (e) => /^[^\s@<>"]+@[^\s@<>"]+\.\w+$/.test(e);
const liveStats = (s) => { const p = servers.history.get(s.id)?.at(-1); return p && s.want === 'running' && Date.now() - p.time < 60000 ? p : null; };
const publicServer = (u, s) => ({ installing: (s.installingUntil || 0) > Date.now(), disk: s.disk || 0, diskUsed: s.diskUsed || 0, suspended: !!s.suspended, id: s.id, name: s.name, description: s.description || '', owner: s.owner, memory: s.memory, cpu: s.cpu, template: s.template, ports: s.ports || [], want: s.want, perms: auth.serverPerms(u, s),
  live: auth.serverPerms(u, s).includes('metrics') ? liveStats(s) : null });
const editUser = (email, fn) => update('users', (a) => { const u = a.find((x) => x.email === email); need(u, 'User not found.', 404); fn(u, a); });
const text = (v, max, what) => { const t = String(v ?? '').trim(); need(t && t.length <= max, `Enter ${what} (up to ${max} characters).`); return t; };

account('me', ({ user }) => ({
  email: user.email, name: user.name || '', admin: !!user.admin, adminPerms: auth.adminPerms(user), photo: user.photo || '', twoFactor: !!user.totp, need2fa: needs2fa(user),
  counts: Object.fromEntries(Object.entries({ alerts: 'alerts', servers: 'servers', users: 'users', roles: 'roles', templates: 'templates' })
    .filter(([p]) => auth.adminPerms(user).includes(p === 'roles' ? 'users' : p)).map(([p, n]) => [p, load(n).length])),
  banners: notices.visible(user),
  unread: load('notifications').filter((n) => n.email === user.email && !n.read).length,
  servers: load('servers').filter((s) => auth.serverPerms(user, s).length).map((s) => publicServer(user, s)),
}));

server('status', null, async ({ s }) => ({ running: await servers.state(s), want: s.want }));
server('power', 'power', async ({ s, b, user }) => { need(['start', 'stop', 'restart', 'kill'].includes(b.action), 'Unknown action.'); await servers.power(s.id, b.action, user.email); });
server('command', 'console', async ({ s, b, user }) => { await servers.command(s, b.text); log(s.id, user.email, 'Command: ' + String(b.text).slice(0, 80)); });

server('files.list', 'files.read', ({ s, b }) => ({ items: files.list(s, b.path) }));
server('files.read', 'files.read', ({ s, b }) => ({ text: files.read(s, b.path) }));
server('files.search', 'files.read', ({ s, b }) => files.search(s, b.path, b.q));
const fileChange = (name, what, fn) => server(name, 'files.write', async (c) => { const r = await fn(c); log(c.s.id, c.user.email, `${what} ${String(c.b.path || c.b.from || (c.b.paths || c.b.names || []).join(', ')).slice(0, 100)}`); return r; });
fileChange('files.save', 'Saved', ({ s, b }) => { need(typeof b.text === 'string', 'No content.'); files.write(s, b.path, b.text); });
fileChange('files.mkdir', 'Created folder', ({ s, b }) => files.mkdir(s, b.path));
fileChange('files.move', 'Moved', ({ s, b }) => files.move(s, b.from, b.to));
fileChange('files.chmod', 'Changed permissions of', ({ s, b }) => files.chmod(s, b.path, b.mode));
fileChange('files.trash', 'Deleted', ({ s, b }) => files.trash(s, b.paths));
fileChange('files.extract', 'Extracted', ({ s, b }) => servers.locked(s.id, () => files.extract(s, b.path)));
fileChange('files.compress', 'Compressed', ({ s, b }) => servers.locked(s.id, async () => ({ name: await files.compress(s, b.path, b.names, b.format) })));
server('trash.list', 'files.read', ({ s }) => ({ items: files.trashList(s) }));
server('trash.restore', 'files.write', ({ s, b }) => files.restore(s, b.item));
server('trash.purge', 'files.write', ({ s, b }) => files.purge(s, b.item));

server('startup.get', 'startup', ({ s }) => {
  const t = templates.get(s.template);
  const all = { ...t?.env, ...s.env }, known = (t?.vars || []).map(([k]) => k);
  const vars = (t?.vars || []).map(([key, label, help, type = 'text']) =>
    ({ key, label, help, type, value: type === 'secret' ? '' : all[key] || '', set: !!all[key] }));
  const images = [...(t?.images || (t ? [[t.image, t.image]] : []))];
  if (s.image && !images.some(([i]) => i === s.image)) images.push([s.image, s.image]);
  return { template: t?.name, image: s.image || t?.image, images, vars, hasFile: !!t?.startFile, file: s.file,
    command: s.command || t?.command?.(s.file) || (t?.custom && t.argv ? t.argv(s).join(' ') : ''),
    env: Object.fromEntries(Object.entries(all).filter(([k]) => !known.includes(k))) };
});
server('startup.set', 'startup', ({ s, b, user }) => {
  const t = templates.get(s.template);
  const known = (t?.vars || []).map(([k]) => k);
  const env = {};
  for (const line of String(b.env || '').split('\n').map((l) => l.trim()).filter(Boolean)) {
    const m = /^([A-Za-z_]\w{0,60})=(.{0,2000})$/.exec(line);
    need(m, 'Each variable must look like NAME=value.');
    if (!known.includes(m[1])) env[m[1]] = m[2];
  }
  for (const [key, label, , type] of t?.vars || []) {
    const sent = b.vars?.[key];
    let v = String(sent ?? s.env?.[key] ?? '').trim();
    if (type === 'secret' && !v) v = s.env?.[key] || '';
    need(v.length <= 2000 && !/[\r\n\0]/.test(v), `${label}: invalid value.`);
    if (type === 'switch') v = v === '1' ? '1' : '';
    if (v) env[key] = v;
  }
  if (env.GIT_ADDRESS) need(/^https:\/\/[^\s@]+$/.test(env.GIT_ADDRESS), 'The Git address must start with https:// and contain no password.');
  need(!env.BRANCH || /^[\w][\w./-]{0,100}$/.test(env.BRANCH), 'Invalid branch name.');
  // A saved token belongs to one host: never send it to another one.
  const host = (u) => { try { return new URL(u).host; } catch { return ''; } };
  if (!String(b.vars?.GIT_TOKEN || '').trim() && (b.clearToken || host(env.GIT_ADDRESS) !== host(s.env?.GIT_ADDRESS))) delete env.GIT_TOKEN;
  need(Object.keys(env).length <= 50, 'Too many variables.');
  let file = s.file;
  if (t?.startFile) {
    file = String(b.file || '');
    need(/^[\w][\w./-]{0,100}$/.test(file) && !file.includes('..') && (!t.ext || t.ext.test(file)), `Enter a valid start file, like ${t.startFile}.`);
  }
  let image = s.image;
  if (b.image !== undefined && b.image !== (s.image || t?.image)) {
    need(t?.images?.some(([i]) => i === b.image), 'Choose an image from the list.');
    image = b.image === t.image ? '' : b.image;
  }
  servers.patch(s.id, (x) => { x.env = env; x.file = file; x.image = image; });
  log(s.id, user.email, 'Changed startup settings');
});

server('network.set', 'network', ({ s, b, user }) => {
  need(auth.can(user, 'servers', 'edit'), 'Only an admin can assign ports.', 403);
  const ports = servers.validPorts(b.ports, s.id);
  servers.patch(s.id, (x) => { x.ports = ports; });
  log(s.id, user.email, 'Changed ports to ' + (ports.join(', ') || 'none'));
});
server('metrics', 'metrics', ({ s }) => ({ points: servers.history.get(s.id) || [] }));

server('schedules.list', 'schedules', ({ s }) => ({ items: load('schedules').filter((t) => t.server === s.id) }));
server('schedules.add', 'schedules', ({ s, b, user, perms }) => {
  need(Object.hasOwn(jobs.ACTIONS, b.action), 'Choose an action.');
  need(perms.includes(jobs.ACTIONS[b.action]), 'You do not have permission for this action.', 403);
  const t = { id: newId(), server: s.id, name: text(b.name, 40, 'a name'), action: b.action, type: b.type, on: true, by: user.email, last: Date.now() };
  if (b.type === 'every') { t.minutes = Math.floor(Number(b.minutes)); need(t.minutes >= 1 && t.minutes <= 525600, 'Minutes must be 1 or more.'); }
  else { need(b.type === 'daily' && /^([01]\d|2[0-3]):[0-5]\d$/.test(b.at), 'Enter a time like 04:30.'); t.at = b.at; t.last = 0; }
  if (b.action === 'command') t.command = text(b.command, 500, 'the command');
  update('schedules', (a) => { need(a.filter((x) => x.server === s.id).length < 20, 'Up to 20 schedules per server.'); a.push(t); });
  log(s.id, user.email, `Added schedule "${t.name}"`);
});
const task = (s, tid, fn) => update('schedules', (a) => { const i = a.findIndex((x) => x.id === tid && x.server === s.id); need(i >= 0, 'Not found.', 404); fn(a, i); });
server('schedules.toggle', 'schedules', ({ s, b, user, perms }) => task(s, b.task, (a, i) => {
  need(perms.includes(jobs.ACTIONS[a[i].action]), 'You do not have permission for this action.', 403);
  a[i].on = !a[i].on; a[i].by = user.email; if (a[i].type === 'every') a[i].last = Date.now();
}));
server('schedules.delete', 'schedules', ({ s, b }) => task(s, b.task, (a, i) => a.splice(i, 1)));

server('backups.list', 'backups', ({ s }) => ({ items: servers.backups(s.id), every: s.backupEvery ?? 24, keep: s.backupKeep || 5 }));
server('backups.create', 'backups', async ({ s, user }) => { await servers.backup(s.id, user.email); });
server('backups.restore', 'backups', async ({ s, b, user, perms }) => { need(perms.includes('files.write'), 'Restoring needs file write permission.', 403); await servers.restore(s.id, b.name, user.email); });
server('backups.verify', 'backups', async ({ s, b, user }) => { await servers.verify(s.id, b.name, user.email); });
server('backups.delete', 'backups', ({ s, b, user }) => { fs.rmSync(servers.backupFile(s.id, b.name)); log(s.id, user.email, 'Deleted a backup'); });
server('backups.settings', 'backups', ({ s, b }) => {
  const every = Math.floor(Number(b.every)), keep = Math.floor(Number(b.keep));
  need(every >= 0 && every <= 720 && keep >= 1 && keep <= 30, 'Hours: 0 to 720. Keep: 1 to 30.');
  servers.patch(s.id, (x) => { x.backupEvery = every; x.backupKeep = keep; });
});

const sftp = require('./sftp');
const ownerOnly = (s, user) => need(s.owner === user.email || auth.can(user, 'servers', 'edit'), 'Only the owner or an admin can use SFTP.', 403);
server('sftp.get', 'settings', ({ s, user }) => { ownerOnly(s, user); const x = sftp.get(s.id); return x ? { on: true, port: x.port, password: x.password } : { on: false }; });
server('sftp.enable', 'settings', ({ s, user }) => { ownerOnly(s, user); return servers.locked(s.id, async () => { await sftp.enable(s, servers.home(s)); log(s.id, user.email, 'Enabled SFTP with a new password'); }); });
server('sftp.disable', 'settings', ({ s, user }) => { ownerOnly(s, user); return servers.locked(s.id, async () => { await sftp.disable(s.id); log(s.id, user.email, 'Disabled SFTP'); }); });
const databases = require('./databases');
server('databases.list', 'databases', ({ s }) => ({ host: databases.HOST, port: 3306, items: databases.list(s.id) }));
server('databases.add', 'databases', ({ s, user }) => servers.locked(s.id, async () => { await databases.create(s.id, servers.box(s)); log(s.id, user.email, 'Created a database'); }));
server('databases.delete', 'databases', ({ s, b, user }) => servers.locked(s.id, async () => { await databases.drop(s.id, String(b.name)); log(s.id, user.email, 'Deleted a database'); }));
server('users.list', 'users', ({ s }) => ({ owner: s.owner, items: s.subusers || [], all: auth.SERVER_PERMS }));
const subuser = (name, fn) => server(name, 'users', ({ s, b, user, perms }) => {
  const email = String(b.email || '').trim().toLowerCase();
  need(email !== user.email && email !== s.owner, 'You cannot change this user.', 403);
  const current = s.subusers?.find((x) => x.email === email)?.perms || [];
  need(current.every((p) => perms.includes(p)), 'This user has permissions you do not have.', 403);
  fn({ s, b, email, perms, user });
});
subuser('users.set', ({ s, b, email, perms, user }) => {
  need(load('users').some((u) => u.email === email), 'No account has this email. Ask an admin to create it.');
  const list = [...new Set(Array.isArray(b.perms) ? b.perms : [])];
  need(list.length && list.every((p) => perms.includes(p)), 'You can only give permissions that you have.', 403);
  servers.patch(s.id, (x) => { x.subusers = [...(x.subusers || []).filter((u) => u.email !== email), { email, perms: list }]; });
  log(s.id, user.email, 'Set permissions for ' + email);
  notify(email, `You now have access to the server ${s.name}.`);
});
subuser('users.remove', ({ s, email, user }) => { servers.patch(s.id, (x) => { x.subusers = (x.subusers || []).filter((u) => u.email !== email); }); log(s.id, user.email, 'Removed ' + email); });

server('settings.save', 'settings', ({ s, b, user }) => {
  const name = text(b.name, 40, 'a name'), description = String(b.description || '').trim().slice(0, 200);
  servers.patch(s.id, (x) => { x.name = name; x.description = description; });
  log(s.id, user.email, 'Changed server settings');
});
server('transfer', 'settings', async ({ s, b, user }) => {
  need(s.owner === user.email || auth.can(user, 'servers', 'edit'), 'Only the owner or an admin can transfer.', 403);
  const email = String(b.owner || '').trim().toLowerCase();
  need(load('users').some((u) => u.email === email), 'No account has this email.');
  await sftp.disable(s.id);
  servers.patch(s.id, (x) => { x.owner = email; x.subusers = []; });
  update('schedules', (a) => a.filter((t) => t.server === s.id).forEach((t) => { t.on = false; }));
  log(s.id, user.email, 'Transferred the server to ' + email);
  notify(email, `The server ${s.name} is now yours.`);
});
server('activity', 'activity', ({ s }) => ({ items: load('activity').filter((a) => a.id === s.id).slice(-200).reverse() }));

account('profile.save', ({ user, b }) => editUser(user.email, (u) => { u.name = String(b.name || '').trim().slice(0, 40); }), true);
account('email', ({ user, b }) => {
  const next = String(b.email || '').trim().toLowerCase(), old = user.email;
  need(auth.checkPassword(user, b.password), 'Password is wrong.');
  need(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next) && next.length <= 100, 'Enter a valid email.');
  need(!load('users').some((u) => u.email === next), 'That email is already used.');
  const swap = (v) => v === old ? next : Array.isArray(v) ? v.map(swap) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [swap(k), swap(x)])) : v;
  const fs = require('fs');
  for (const n of require('../db').names()) save(n, swap(load(n)));
  auth.dropSessions(old);
}, true);
account('ssh.list', ({ user }) => ({ items: user.sshKeys || [] }), true);
account('ssh.add', ({ user, b }) => {
  const key = String(b.key || '').trim();
  need(/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)) [A-Za-z0-9+/=]{40,1200}( [^\r\n]{0,100})?$/.test(key), 'Paste one SSH public key.');
  const name = text(b.name, 40, 'a name');
  editUser(user.email, (u) => { u.sshKeys = u.sshKeys || []; need(u.sshKeys.length < 10, 'Up to 10 keys.'); u.sshKeys.push({ id: newId(), name, key }); });
}, true);
account('ssh.delete', ({ user, b }) => editUser(user.email, (u) => { u.sshKeys = (u.sshKeys || []).filter((k) => k.id !== b.id); }), true);
account('discord.status', ({ user }) => ({ linked: !!user.discordId }), true);
account('discord.unlink', ({ user }) => editUser(user.email, (u) => { delete u.discordId; }), true);
server('reinstall', 'settings', ({ s, user }) => {
  need(s.owner === user.email || auth.adminPerms(user).includes('servers'), 'Only the owner can reinstall.', 403);
  const fs = require('fs'), path = require('path');
  return servers.power(s.id, 'stop', user.email).then(() => {
    for (const d of ['node_modules', '.home', '.local']) fs.rmSync(path.join(servers.home(s), d), { recursive: true, force: true });
    log(s.id, user.email, 'Reinstalled the server');
    return servers.power(s.id, 'start', user.email);
  });
});
account('photo.save', ({ user, b }) => {
  const photo = String(b.photo || '');
  need(!photo || (photo.length <= 80000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(photo)), 'Choose a smaller picture.');
  editUser(user.email, (u) => { u.photo = photo; });
  return {};
}, true);
account('password', ({ user, b, session }) => {
  need(auth.checkPassword(user, b.current), 'Current password is wrong.');
  editUser(user.email, (u) => auth.setPassword(u, b.password));
  auth.dropSessions(user.email, session);
}, true);
account('2fa.start', ({ user, b }) => {
  need(!user.totp, '2FA is already on.');
  need(auth.checkPassword(user, b.password), 'Password is wrong.');
  const secret = auth.base32(require('crypto').randomBytes(20));
  editUser(user.email, (u) => { u.totpPending = secret; });
  return { secret, url: `otpauth://totp/${encodeURIComponent(settings().name)}:${encodeURIComponent(user.email)}?secret=${secret}&issuer=${encodeURIComponent(settings().name)}` };
}, true);
account('2fa.enable', ({ user, b, session }) => {
  need(user.totpPending, 'Start the setup first.');
  const step = auth.totpStep(user.totpPending, b.code);
  need(step, 'Wrong code. Check the time on your phone.');
  const recovery = Array.from({ length: 8 }, () => newId(5));
  editUser(user.email, (u) => { u.totp = u.totpPending; delete u.totpPending; u.totpLast = step; u.recovery = recovery.map(auth.sha); });
  auth.dropSessions(user.email, session);
  return { recovery };
}, true);
account('2fa.disable', ({ user, b }) => {
  need(auth.checkPassword(user, b.password), 'Password is wrong.');
  editUser(user.email, (u) => { delete u.totp; delete u.recovery; delete u.totpLast; });
}, true);
const passkey = require('./passkey');
account('passkeys', ({ user }) => ({ items: (user.passkeys || []).map(({ id, name, created }) => ({ id, name, created })) }), true);
account('passkeys.start', ({ user, b }) => { need(auth.checkPassword(user, b.password), 'Password is wrong.'); return { challenge: passkey.challenge(user.email) }; }, true);
account('passkeys.add', ({ user, b, origin }) => passkey.add(user, b, origin), true);
account('passkeys.delete', ({ user, b }) => editUser(user.email, (u) => { u.passkeys = (u.passkeys || []).filter((k) => k.id !== b.id); }), true);
account('keys.list', ({ user }) => ({ items: load('apikeys').filter((k) => k.email === user.email).map(({ id, name, created }) => ({ id, name, created })) }), true);
account('keys.add', ({ user, b }) => {
  const key = 'orb_' + newId(24);
  const name = text(b.name, 40, 'a name');
  const ips = String(b.ips || '').split(/[\s,]+/).filter(Boolean);
  need(ips.length <= 20 && ips.every((x) => require('net').isIP(x)), 'Enter valid IP addresses, one per line.');
  update('apikeys', (a) => { need(a.filter((k) => k.email === user.email).length < 10, 'Up to 10 keys.'); a.push({ id: newId(), email: user.email, name, ips, hash: auth.sha(key), created: new Date().toISOString() }); });
  return { key };
}, true);
account('keys.delete', ({ user, b }) => update('apikeys', (a) => { const i = a.findIndex((k) => k.id === b.id && k.email === user.email); need(i >= 0, 'Not found.', 404); a.splice(i, 1); }), true);
account('notifications', ({ user }) => ({ items: load('notifications').filter((n) => n.email === user.email).slice(-100).reverse() }));
account('notifications.read', ({ user }) => update('notifications', (a) => a.filter((n) => n.email === user.email).forEach((n) => { n.read = true; })));

account('api.docs', ({ user }) => ({
  client: Object.entries(actions).filter(([, a]) => !a.sessionOnly && !a.admin).map(([name, a]) => ({ name, perm: a.server || '', server: 'server' in a })),
  application: user.admin ? APP_ACTIONS : [],
}));

const staff = (u) => auth.adminPerms(u).includes('tickets');
account('tickets', ({ user }) => ({ items: load('tickets').filter((t) => staff(user) || t.email === user.email).reverse() }));
account('tickets.add', ({ user, b }) => {
  const t = { id: newId(), email: user.email, subject: text(b.subject, 100, 'a subject'), open: true, messages: [{ by: user.email, text: text(b.text, 3000, 'a message'), time: new Date().toISOString() }] };
  update('tickets', (a) => { need(a.filter((x) => x.email === user.email && x.open).length < 10, 'You have too many open tickets.'); a.push(t); });
  load('users').filter((u) => staff(u) && u.email !== user.email).forEach((u) => notify(u.email, 'New ticket: ' + t.subject));
  webhook('ticket.new', 'New ticket: ' + t.subject);
});
const ticket = (user, id, fn) => update('tickets', (a) => { const t = a.find((x) => x.id === id && (staff(user) || x.email === user.email)); need(t, 'Not found.', 404); return fn(t); });
account('tickets.reply', ({ user, b }) => ticket(user, b.id, (t) => {
  need(t.messages.length < 200, 'This ticket is full.');
  t.messages.push({ by: user.email, text: text(b.text, 3000, 'a message'), time: new Date().toISOString() }); t.open = true;
  if (t.email !== user.email) notify(t.email, 'New reply on ticket: ' + t.subject);
}));
account('tickets.close', ({ user, b }) => ticket(user, b.id, (t) => { t.open = false; }));

admin('admin.dashboard', 'dashboard', async () => {
  const all = load('servers');
  const running = await docker(['ps', '--filter', 'name=orbit-', '--format', '{{.Names}}']).then((o) => all.filter((s) => o.split('\n').includes('orbit-' + s.id)).length, () => null);
  let disk = null;
  try { const st = fs.statfsSync(DIR); disk = { total: st.blocks * st.bsize, free: st.bavail * st.bsize }; } catch {   }
  return { users: load('users').length, servers: all.length, running, memTotal: os.totalmem(), memFree: os.freemem(), load: os.loadavg()[0], cpus: os.cpus().length, disk,
    allocated: all.reduce((n, s) => n + s.memory, 0), alerts: load('alerts').slice(-5).reverse() };
});

const manageable = (me, u) => need(me.admin || (!u.admin && !u.role), 'Only a full admin can change this account.', 403);
admin('admin.users', 'users', () => ({ items: load('users').map((u, i) => ({ id: i + 1, email: u.email, username: u.username || u.email.split('@')[0], name: u.name || '', firstName: u.firstName || '', lastName: u.lastName || '', externalId: u.externalId || '', language: u.language || 'en', created: u.created || null, lastSeen: u.lastSeen || null, admin: !!u.admin, role: u.role || '', disabled: !!u.disabled, twoFactor: !!u.totp })), roles: load('roles') }));
function profile(u, b, all) {
  for (const [k, max] of [['username', 40], ['firstName', 40], ['lastName', 40], ['externalId', 80], ['language', 5]]) {
    if (k in b) u[k] = String(b[k] ?? '').trim().slice(0, max) || undefined;
  }
  need(!u.username || !all.some((x) => x !== u && x.email !== u.email && x.username?.toLowerCase() === u.username.toLowerCase()), 'This username is taken.');
  if ('firstName' in b || 'lastName' in b) u.name = [u.firstName, u.lastName].filter(Boolean).join(' ') || undefined;
}
const roleOk = (role) => !role || load('roles').some((r) => r.id === role);
admin('admin.users.add', 'users', ({ user, b }) => {
  const email = String(b.email || '').trim().toLowerCase();
  need(emailOk(email), 'Invalid email.');
  need(user.admin || (!b.admin && !b.role), 'Only a full admin can give admin rights or roles.', 403);
  need(roleOk(b.role), 'Unknown role.');
  const u = { email, admin: !!b.admin, role: b.role || undefined, created: new Date().toISOString() };
  auth.setPassword(u, b.password || newId(24));
  update('users', (a) => { need(!a.some((x) => x.email === email), 'This email already exists.'); profile(u, b, a); a.push(u); });
  log(null, user.email, 'Added user ' + email);
});
admin('admin.users.edit', 'users', ({ user, b, session }) => {
  editUser(b.email, (u, all) => {
    manageable(user, u);
    profile(u, b, all);
    if (b.password) auth.setPassword(u, b.password);
    if ('admin' in b || 'role' in b || 'disabled' in b) need(u.email !== user.email, 'You cannot change your own rights.', 403);
    if ('admin' in b || 'role' in b) { need(user.admin, 'Only a full admin can change rights.', 403); need(roleOk(b.role), 'Unknown role.'); }
    if ('admin' in b) u.admin = !!b.admin;
    if ('role' in b) u.role = b.role || undefined;
    if ('disabled' in b) u.disabled = !!b.disabled;
    if (b.reset2fa) { delete u.totp; delete u.recovery; delete u.passkeys; }
  });
  if (b.password || b.reset2fa || ['admin', 'role', 'disabled'].some((k) => k in b)) auth.dropSessions(b.email, b.email === user.email ? session : undefined);
  if (b.disabled) load('servers').filter((s) => s.owner === b.email).forEach((s) => sftp.disable(s.id).catch((e) => console.error(e.message)));
  log(null, user.email, 'Edited user ' + b.email);
});
admin('admin.users.delete', 'users', ({ user, b }) => {
  need(b.email !== user.email, 'You cannot delete yourself.');
  need(!load('servers').some((s) => s.owner === b.email), 'Delete or transfer their servers first.');
  update('users', (a) => { const i = a.findIndex((u) => u.email === b.email); need(i >= 0, 'Not found.', 404); manageable(user, a[i]); a.splice(i, 1); });
  auth.dropSessions(b.email);
  update('apikeys', (a) => a.splice(0, a.length, ...a.filter((k) => k.email !== b.email)));
  update('servers', (a) => a.forEach((s) => { s.subusers = (s.subusers || []).filter((x) => x.email !== b.email); }));
  log(null, user.email, 'Deleted user ' + b.email);
});

admin('admin.roles', 'users', () => ({ items: load('roles').map((r) => ({ ...r, users: load('users').filter((u) => u.role === r.id).length })), matrix: auth.MATRIX }));
admin('admin.roles.save', 'users', ({ user, b }) => {
  need(user.admin, 'Only a full admin can edit roles.', 403);
  const name = text(b.name, 30, 'a role name'), description = String(b.description || '').trim().slice(0, 200);
  const all = Object.entries(auth.MATRIX).flatMap(([a, verbs]) => [a, ...verbs.map((v) => a + '.' + v)]);
  const perms = new Set((Array.isArray(b.perms) ? b.perms : []).filter((p) => all.includes(p)));
  for (const p of [...perms]) { const [a, v] = p.split('.'); if (v && auth.MATRIX[a].includes('view')) perms.add(a + '.view'); }
  update('roles', (a) => {
    need(!a.some((r) => r.id !== b.id && r.name.toLowerCase() === name.toLowerCase()), 'A role with this name exists.');
    const r = a.find((x) => x.id === b.id);
    if (r) Object.assign(r, { name, description, perms: [...perms] }); else a.push({ id: newId(), name, description, perms: [...perms] });
  });
  log(null, user.email, 'Saved role ' + name);
});
admin('admin.roles.delete', 'users', ({ user, b }) => {
  need(user.admin, 'Only a full admin can edit roles.', 403);
  need(!load('users').some((u) => u.role === b.id), 'This role is in use.');
  update('roles', (a) => a.splice(0, a.length, ...a.filter((r) => r.id !== b.id)));
});

admin('admin.servers', 'servers', ({ user }) => ({ items: load('servers').map((s) => ({ ...publicServer(user, s), swap: s.swap || 0, cpuset: s.cpuset || '', image: s.image || '', command: s.command || '', databaseLimit: s.databaseLimit ?? 3, backupLimit: s.backupKeep || 5 })),
  users: load('users').map((u) => u.email), names: Object.fromEntries(load('users').map((u) => [u.email, u.name || ''])), templates: templates.all().map((t) => ({ id: t.id, name: t.name, nest: t.nest, image: t.image, env: t.env })) }));
admin('admin.servers.create', 'servers', ({ user, b }) => { fullOnly(user, b); require('./alloc').check('main', b.ports);
  const { id } = servers.create(b, user.email);
  const mark = (until) => update('servers', (a) => { const s = a.find((x) => x.id === id); if (s) s.installingUntil = until; });
  mark(Date.now() + 600000);
  // Create answers at once. The owner's card shows "Installing" until the first start is done.
  Promise.resolve(b.boot ? servers.power(id, 'start', user.email) : null)
    .catch((e) => log(id, user.email, 'First start failed: ' + e.message))
    .finally(() => setTimeout(() => mark(0), 30000).unref());
  return { id };
});
admin('admin.allocations', 'servers', () => ({ items: require('./alloc').list() }));
const fullOnly = (user, b) => need(user.admin || (!b.image && !b.command), 'Only a full admin can change the image or the start command.', 403);
admin('admin.servers.limits', 'servers', ({ user, b }) => {
  if (!user.admin) { const old = servers.get(b.id); need(['image', 'command'].every((k) => b[k] === undefined || b[k] === (old[k] || '')), 'Only a full admin can change the image or the start command.', 403); }
  const limits = { ...servers.validLimits(b.memory, b.cpu), ...servers.extras(b) };
  if (b.name !== undefined) limits.name = text(b.name, 40, 'a name');
  if (b.disk !== undefined) limits.disk = servers.validDisk(b.disk);
  servers.patch(b.id, (s) => Object.assign(s, limits));
  if ('disk' in limits) servers.measure(b.id).catch((e) => console.error(e.message));
  log(b.id, user.email, `Changed limits to ${limits.memory} MB, ${limits.cpu}% CPU`);
});
admin('admin.servers.suspend', 'servers', async ({ user, b }) => {
  const s = servers.get(b.id), on = !!b.on;
  servers.patch(s.id, (x) => { x.suspended = on; });
  if (on) { await require('./sftp').disable(s.id); await servers.power(s.id, 'stop', user.email); }
  log(s.id, user.email, on ? 'Suspended the server' : 'Unsuspended the server');
});
admin('admin.servers.reinstall', 'servers', ({ user, b }) => servers.reinstall(servers.get(b.id).id, user.email));
admin('admin.servers.clone', 'servers', async ({ user, b }) => ({ id: (await servers.clone(b.id, String(b.name || '').trim().slice(0, 40), user.email)).id }));
admin('admin.servers.delete', 'servers', async ({ user, b }) => { const s = servers.get(b.id); await servers.remove(s.id); log(null, user.email, 'Deleted server ' + s.name); });

admin('admin.templates', 'templates', () => ({ items: templates.all().map((t) => ({ nest: t.nest, servers: load('servers').filter((s) => (s.template || 'node') === t.id).length, id: t.id, name: t.name, image: t.image, dataDir: t.dataDir, custom: !!t.custom })) }));
const nestList = () => {
  const saved = load('nests'), eggs = templates.all().filter((t) => process.env.ORBIT_SHARED !== '1' || t.custom || ['node', 'python'].includes(t.id));
  const used = load('servers').map((s) => s.template || 'node');
  return [...new Set([...eggs.map((t) => t.nest), ...saved.map((n) => n.name)])].map((name) => {
    const own = eggs.filter((t) => t.nest === name), rec = saved.find((n) => n.name === name), builtin = own.some((t) => !t.custom);
    return { id: name, name, builtin, icon: rec?.icon || '', author: builtin ? 'Onyx Orbit' : rec?.author || '-', eggs: own.length, servers: used.filter((id) => own.some((t) => t.id === id)).length };
  });
};
admin('admin.nests', 'templates', () => ({ items: nestList() }));
admin('admin.nests.save', 'templates', ({ user, b }) => {
  const name = text(b.name, 30, 'a name'), old = nestList().find((n) => n.id === b.id), icon = String(b.icon || '');
  need(!icon || /^data:image\/png;base64,[A-Za-z0-9+/=]{1,140000}$/.test(icon), 'The icon must be a PNG under 100 KB.');
  need(!old?.builtin || name === old.name, 'Built-in nests cannot be renamed.');
  need(name === old?.name || !nestList().some((n) => n.name === name), 'That nest already exists.');
  update('nests', (a) => { const x = a.find((n) => n.name === old?.name); if (x) Object.assign(x, { name, icon: icon || x.icon }); else a.push({ name, icon, author: user.email }); });
  if (old && old.name !== name) update('templates', (a) => a.forEach((t) => { if (t.nest === old.name) t.nest = name; }));
});
admin('admin.nests.delete', 'templates', ({ b }) => {
  const n = nestList().find((x) => x.id === b.id);
  need(n && !n.builtin && !n.eggs, 'Delete the eggs in this nest first.');
  update('nests', (a) => a.splice(0, a.length, ...a.filter((x) => x.name !== n.name)));
});
admin('admin.templates.add', 'templates', ({ user, b }) => {
  const image = String(b.image || '').trim(), dataDir = String(b.dataDir || '/app').trim(), command = String(b.command || '').trim().slice(0, 500);
  need(/^[a-z0-9][a-z0-9._\/:@-]{0,200}$/i.test(image), 'Invalid image name.');
  need(/^\/[\w-]+(\/[\w-]+)*$/.test(dataDir), 'Data folder must look like /app.');
  const port = Number(b.port) || 0, nest = String(b.nest || '').trim().slice(0, 30) || 'Custom';
  need(Number.isInteger(port) && port >= 0 && port < 65536, 'Invalid port.');
  const env = {};
  for (const line of String(b.env || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 30)) {
    const m = /^([A-Za-z_]\w{0,60})=(.{0,500})$/.exec(line);
    need(m, 'Each variable must look like NAME=value.');
    env[m[1]] = m[2];
  }
  update('templates', (a) => a.push({ id: 'c-' + newId(), name: text(b.name, 40, 'a name'), nest, image, dataDir, command, env, innerPort: port || undefined }));
  log(null, user.email, 'Added template with image ' + image);
});
admin('admin.templates.delete', 'templates', ({ b }) => {
  need(!load('servers').some((s) => s.template === b.id), 'A server uses this template.');
  update('templates', (a) => a.splice(0, a.length, ...a.filter((t) => t.id !== b.id)));
});

const adminOnly = (user) => need(user.admin, 'Only an administrator can do this.', 403);
admin('admin.settings.set', 'dashboard', ({ b, user }) => {
  adminOnly(user);
  const next = { ...settings() };
  if ('name' in b) {
    next.name = text(b.name, 40, 'the app name');
    next.require2fa = ['none', 'admins', 'all'].includes(b.require2fa) ? b.require2fa : 'none';
    next.units = b.units === 'binary' ? 'binary' : 'decimal';
    need(next.require2fa === 'none' || user.totp, 'Turn on 2FA for your own account first.');
    if (b.logo) {
      const png = Buffer.from(String(b.logo).split(',')[1] || '', 'base64');
      need(png.length <= 1e6 && png.subarray(1, 4).toString() === 'PNG', 'Logo must be a PNG under 1 MB.');
      require('fs').writeFileSync(require('path').join(require('../db').DIR, 'logo.png'), png, { mode: 0o600 });
    }
  } else Object.assign(next, { notice: String(b.notice || '').trim().slice(0, 300), maintenance: b.maintenance === 'on' });
  save('settings', next);
  log(null, user.email, 'Changed panel settings');
});
const mounts = require('./mounts');
admin('admin.mounts', 'servers', (ctx) => { sessionAdmin(ctx); return { base: mounts.BASE, items: load('mounts'), servers: load('servers').map((s) => ({ id: s.id, name: s.name })) }; });
admin('admin.mounts.save', 'servers', (ctx) => {
  sessionAdmin(ctx);
  const folder = String(ctx.b.folder || '').trim(), ids = load('servers').map((s) => s.id);
  mounts.source(folder);
  const chosen = (Array.isArray(ctx.b.servers) ? ctx.b.servers : []).filter((id) => ids.includes(id));
  update('mounts', (a) => { const m = a.find((x) => x.folder === folder); if (m) m.servers = chosen; else { need(a.length < 20, 'Up to 20 mounts.'); a.push({ folder, servers: chosen }); } });
  log(null, ctx.user.email, 'Saved mount ' + folder);
});
admin('admin.mounts.delete', 'servers', (ctx) => { sessionAdmin(ctx); update('mounts', (a) => a.splice(0, a.length, ...a.filter((m) => m.folder !== ctx.b.folder))); log(null, ctx.user.email, 'Deleted a mount'); });

admin('admin.mail', 'dashboard', (ctx) => {
  sessionAdmin(ctx);
  const { pass, ...m } = mail.config(), c = load('captcha', {});
  return { mail: m, hasPass: !!pass, site: c.site || '', hasSecret: !!c.secret, provider: c.provider || 'turnstile' };
});
admin('admin.mail.set', 'dashboard', (ctx) => {
  sessionAdmin(ctx);
  const b = ctx.b, str = (v) => String(v || '').trim().slice(0, 200), old = mail.config();
  const host = str(b.host), from = str(b.from), port = Number(b.port) || 465;
  need(!host || (/^[\w.-]+$/.test(host) && mail.addr(from) && port > 0 && port < 65536), 'Enter a valid server, port and sender email.');
  save('mail', host ? { host, port, from, user: str(b.user), pass: String(b.pass || (host === old.host ? old.pass : '') || '') } : {});
  log(null, ctx.user.email, 'Changed email settings');
});
admin('admin.captcha.set', 'dashboard', (ctx) => {
  sessionAdmin(ctx);
  const provider = ctx.b.provider === 'recaptcha' ? 'recaptcha' : 'turnstile', old = load('captcha', {});
  const site = ctx.b.provider === 'off' ? '' : String(ctx.b.site || '').trim(), secret = String(ctx.b.secret || '').trim() || ((old.provider || 'turnstile') === provider ? old.secret : '');
  need(!site || (/^[\w-]{10,100}$/.test(site) && /^[\w-]{10,100}$/.test(secret || '')), 'Enter both the site key and the secret key.');
  save('captcha', site ? { provider, site, secret } : {});
  log(null, ctx.user.email, 'Changed captcha settings');
});
admin('admin.mail.test', 'dashboard', async (ctx) => {
  sessionAdmin(ctx);
  await mail.send(ctx.user.email, 'Onyx Orbit test', 'Email works.').catch((e) => need(false, e.message));
});

admin('admin.system', 'dashboard', ({ user }) => { adminOnly(user); return { version: require('../package.json').version, node: process.version, os: os.type() + ' ' + os.release(), uptime: Math.round(process.uptime() / 60) }; });
admin('admin.alerts', 'alerts', () => ({ items: load('alerts').slice(-200).reverse() }));
admin('admin.alerts.clear', 'alerts', () => save('alerts', []));
admin('admin.webhooks', 'webhooks', ({ user }) => ({ items: load('webhooks').map(({ secret, headers, ...w }) => ({ ...w, hasSecret: !!secret, headers: user.admin ? headers || {} : {} })), events: EVENTS }));
function hookData(user, b, old = {}) {
  let url; try { url = new URL(b.url); } catch { need(false, 'Invalid URL.'); }
  need(['http:', 'https:'].includes(url.protocol), 'URL must start with http or https.');
  const events = (Array.isArray(b.events) ? b.events : []).filter((e) => EVENTS.includes(e));
  need(events.length, 'Choose at least one event.');
  const str = (v, max) => String(v || '').trim().slice(0, max);
  let headers = old.url && old.url !== url.href ? {} : old.headers || {};
  if (user.admin && Array.isArray(b.headers)) {
    headers = {};
    for (const [k, v] of b.headers.slice(0, 10)) {
      const name = str(k, 60), value = str(v, 500);
      if (!name) continue;
      need(/^[A-Za-z0-9-]+$/.test(name) && !/^(host|content-length|content-type|connection|transfer-encoding|cookie|x-webhook-signature)$/i.test(name) && /^[\x20-\x7e]*$/.test(value), `Header ${name} is not allowed.`);
      headers[name] = value;
    }
  }
  const secret = str(b.secret, 200) || (old.url === url.href ? old.secret : undefined);
  return { name: str(b.name, 40) || url.hostname, description: str(b.description, 200), url: url.href, type: b.type === 'discord' ? 'discord' : 'standard', events, headers, secret, on: b.on !== false };
}
admin('admin.webhooks.add', 'webhooks', ({ user, b }) => {
  const data = hookData(user, b);
  update('webhooks', (a) => { need(a.length < 20, 'Up to 20 webhooks.'); a.push({ id: newId(), ...data }); });
  log(null, user.email, 'Added a webhook');
});
admin('admin.webhooks.save', 'webhooks', ({ user, b }) => {
  update('webhooks', (a) => {
    const w = a.find((x) => x.id === b.id); need(w, 'Not found.', 404);
    if (b.toggle) w.on = w.on === false; else Object.assign(w, hookData(user, { ...b, on: b.on }, w));
  });
  log(null, user.email, 'Edited a webhook');
});
admin('admin.webhooks.delete', 'webhooks', ({ b }) => update('webhooks', (a) => a.splice(0, a.length, ...a.filter((w) => w.id !== b.id))));
admin('admin.update.status', 'dashboard', ({ user }) => { need(user.admin, 'Only a full administrator can update the panel.', 403); return require('./update').status(); });
const fullAdmin = (name, fn) => admin(name, 'dashboard', ({ b, user }) => { need(user.admin, 'Only a full administrator can do this.', 403); return fn(b); });
fullAdmin('admin.remote', () => ({ ...require('./remote').list(), moves: load('moves'), templates: require('./templates').all().map((t) => [t.id, t.name || t.id]) }));
fullAdmin('admin.allocations.add', (b) => { require('./alloc').add(b); return {}; });
fullAdmin('admin.allocations.remove', (b) => { require('./alloc').remove(b.node, b.port); return {}; });
fullAdmin('admin.remote.add', (b) => { require('./remote').create(b); return {}; });
fullAdmin('admin.remote.power', (b) => { require('./remote').power(b.id, b.action); return {}; });
fullAdmin('admin.remote.move', (b) => { require('./remote').transfer(b.id, b.to); return {}; });
fullAdmin('admin.remote.send', (b) => { require('./remote').send(b.id, b.text); return {}; });
fullAdmin('admin.remote.op', (b) => require('./remote').op(b.id, b.op, b.path, b.text));
fullAdmin('admin.remote.output', (b) => require('./remote').output(b.id));
admin('admin.logs', 'logs', () => {
  const names = new Map(load('users').map((u) => [u.email, u.username || u.email.split('@')[0]]));
  return { items: load('activity').slice(-1000).reverse().map((a) => ({ ...a, name: names.get(a.email) || '' })) };
});
admin('admin.monitor', 'dashboard', ({ b }) => {
  const nodes = load('nodes').map((n) => ({ id: n.id, name: n.name }));
  if (!b.node) return { nodes };
  if (b.node === 'local') return { nodes, online: true, stats: { load: os.loadavg()[0], cpus: os.cpus().length, memTotal: os.totalmem(), memFree: os.freemem() },
    servers: load('servers').map((s) => ({ name: s.name, owner: s.owner, memory: s.memory, cpu: s.cpu, live: liveStats(s) })) };
  const n = load('nodes').find((x) => x.id === b.node);
  need(n, 'Node not found.', 404);
  return { nodes, online: Date.now() - n.seen < 30000, stats: n.stats || null, servers: [] };
});
admin('admin.notices', 'alerts', () => ({ items: notices.all(), eggs: load('templates').map((t) => [t.id, t.name || t.image]) }));
admin('admin.notices.save', 'alerts', ({ user, b }) => { notices.save(b); log(null, user.email, 'Saved alert ' + b.name); });
admin('admin.notices.set', 'alerts', ({ b }) => notices.toggle(b.id));
admin('admin.notices.delete', 'alerts', ({ user, b }) => { notices.remove(b.id); log(null, user.email, 'Deleted an alert'); });
account('notices.dismiss', ({ user, b }) => notices.dismiss(user, b.id));
account('notices.click', ({ user, b }) => notices.click(user, b.id));
admin('admin.appearance.ai', 'appearance', () => imagetheme.status());
admin('admin.appearance.ai.set', 'appearance', ({ user, b }) => { adminOnly(user); imagetheme.setConfig(b); });
admin('admin.appearance.ai.image.test', 'appearance', ({ b }) => imagetheme.fromImage(b.image));
admin('admin.appearance', 'appearance', ({ b, user }) => {
  const name = text(b.name, 40, 'a name');
  if (b.logo) {
    const png = Buffer.from(String(b.logo).split(',')[1] || '', 'base64');
    need(png.length <= 1e6 && png.subarray(1, 4).toString() === 'PNG', 'Logo must be a PNG under 1 MB.');
    fs.writeFileSync(path.join(DIR, 'logo.png'), png, { mode: 0o600 });
  }
  let theme = settings().theme;
  if (b.theme) {
    const t = b.theme; theme = {};
    for (const k of ['bg', 'side', 'card', 'card2', 'blue', 'text']) if (/^#[0-9a-f]{6}$/i.test(t[k])) theme[k] = t[k];
    for (const [k, min, max] of [['radius', 0, 28], ['font', 12, 18]]) if (Number.isFinite(t[k])) theme[k] = Math.min(max, Math.max(min, Math.round(t[k])));
    if (t.nav === 'right') theme.nav = 'right';
    if (['classic', 'compact', 'accent', 'top'].includes(t.menu)) theme.menu = t.menu;
    for (const [k, list] of Object.entries({ cards: 'grid bars compact tiles boxes pro mini', look: 'glass outline shadow', button: 'pill square outline', field: 'pill line', table: 'striped separate', avatar: 'circle square', density: 'tight roomy', family: 'serif mono rounded', edge: 'attached' })) if (list.split(' ').includes(t[k])) theme[k] = t[k];
    if (t.footer) theme.footer = String(t.footer).slice(0, 100);
    if (Array.isArray(t.hide)) theme.hide = t.hide.filter((x) => ['cpu', 'mem', 'net', 'addr', 'io'].includes(x));
    if (t.css) { need(typeof t.css === 'string' && t.css.length <= 20000, 'Custom CSS is too long.'); theme.css = t.css; }
    if (t.wallpaper) { need(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]{1,1400000}$/.test(t.wallpaper), 'Wallpaper must be an image under 1 MB.'); theme.wallpaper = t.wallpaper; }
  }
  save('settings', { ...load('settings', {}), name, theme });
  log(null, user.email, 'Changed appearance');
});

const APP_ACTIONS = ['admin.users', 'admin.users.add', 'admin.servers', 'admin.servers.create', 'admin.servers.limits', 'admin.servers.delete'];
const APP_RESOURCE = (name) => name.split('.')[1];
const appAllows = (key, name) => APP_ACTIONS.includes(name) && (!key.perms || (name.split('.').length === 2 ? ['read', 'write'] : ['write']).includes(key.perms[APP_RESOURCE(name)]));
const sessionAdmin = (ctx) => need(ctx.user.admin && ctx.session, 'Only a signed-in administrator can do this.', 403);
admin('admin.appkeys', 'dashboard', (ctx) => { sessionAdmin(ctx); return { items: load('appkeys').map(({ hash, ...k }) => k) }; });
admin('admin.appkeys.add', 'dashboard', (ctx) => {
  sessionAdmin(ctx);
  const key = 'orba_' + newId(24), name = text(ctx.b.name, 40, 'a name');
  const perms = Object.fromEntries(['users', 'servers'].map((r) => [r, ['read', 'write'].includes(ctx.b.perms?.[r]) ? ctx.b.perms[r] : 'none']));
  need(Object.values(perms).some((v) => v !== 'none'), 'Give the key at least one permission.');
  update('appkeys', (a) => { need(a.length < 20, 'Up to 20 keys.'); a.push({ id: newId(), name, email: ctx.user.email, hash: auth.sha(key), created: Date.now(), perms, hint: key.slice(0, 10) }); });
  log(null, ctx.user.email, 'Created application key ' + name);
  return { key };
});
admin('admin.appkeys.delete', 'dashboard', (ctx) => { sessionAdmin(ctx); update('appkeys', (a) => a.splice(0, a.length, ...a.filter((k) => k.id !== ctx.b.id))); log(null, ctx.user.email, 'Deleted an application key'); });

admin('admin.sso', 'dashboard', (ctx) => { sessionAdmin(ctx); return { items: Object.fromEntries(Object.entries(load('oauth', {})).map(([n, c]) => [n, { id: c.id, on: c.on !== false }])) }; });
admin('admin.sso.set', 'dashboard', (ctx) => {
  sessionAdmin(ctx);
  const name = String(ctx.b.provider), id = String(ctx.b.clientId || '').trim(), secret = String(ctx.b.secret || '').trim(), on = ctx.b.on === 'on';
  need(require('./oauth').NAMES.includes(name) && id.length <= 200 && secret.length <= 200, 'Invalid values.');
  update('oauth', (all) => {
    const keep = secret || all[name]?.secret;
    need(!on || (id && keep), 'Enter the client ID and the secret to turn it on.');
    if (id && keep) all[name] = { id, secret: keep, on }; else delete all[name];
  }, {});
  log(null, ctx.user.email, (on ? 'Turned on ' : 'Turned off ') + name + ' sign-in');
});

const without = (list, id) => update(list, (a) => a.splice(0, a.length, ...a.filter((x) => x.id !== id)));
admin('admin.nodes', 'dashboard', (ctx) => { sessionAdmin(ctx); return { locations: load('locations'), items: load('nodes').map(({ hash, ...n }) => ({ ...n, online: Date.now() - (n.seen || 0) < 35000 })) }; });
admin('admin.locations.save', 'dashboard', (ctx) => {
  sessionAdmin(ctx);
  const code = text(ctx.b.code, 20, 'a short code'), name = String(ctx.b.name || '').trim().slice(0, 100);
  update('locations', (a) => { const l = a.find((x) => x.id === ctx.b.id); if (l) Object.assign(l, { code, name }); else a.push({ id: newId(), code, name }); });
});
admin('admin.locations.delete', 'dashboard', (ctx) => { sessionAdmin(ctx); need(!load('nodes').some((n) => n.location === ctx.b.id), 'Delete its nodes first.'); without('locations', ctx.b.id); });
admin('admin.nodes.invite', 'dashboard', (ctx) => {
  sessionAdmin(ctx);
  const key = 'orbj_' + newId(24);
  update('joins', (a) => { a.splice(0, a.length, ...a.filter((x) => x.until > Date.now()).slice(-9), { hash: auth.sha(key), until: Date.now() + 3600000, node: ctx.b.id }); });
  return { key };
});
admin('admin.nodes.save', 'dashboard', (ctx) => {
  sessionAdmin(ctx);
  const name = text(ctx.b.name, 40, 'a name');
  need(load('locations').some((l) => l.id === ctx.b.location), 'Choose a location.');
  update('nodes', (a) => { const n = a.find((x) => x.id === ctx.b.id); need(n, 'Not found.', 404); Object.assign(n, { name, location: ctx.b.location, description: String(ctx.b.description || '').trim().slice(0, 200) }); });
});
admin('admin.nodes.create', 'dashboard', (ctx) => {
  sessionAdmin(ctx);
  const name = text(ctx.b.name, 40, 'a name'), id = newId();
  need(load('locations').some((l) => l.id === ctx.b.location), 'Choose a location.');
  update('nodes', (a) => { need(a.length < 100, 'Up to 100 nodes.'); a.push({ id, name, location: ctx.b.location, description: String(ctx.b.description || '').trim().slice(0, 200) }); });
  try { actions['admin.nodes.config'].fn({ ...ctx, b: { id, values: ctx.b.values || {} } }); } catch (e) { without('nodes', id); throw e; }
  log(null, ctx.user.email, 'Added node ' + name);
  return { id };
});
admin('admin.nodes.delete', 'dashboard', (ctx) => { sessionAdmin(ctx); without('nodes', ctx.b.id); log(null, ctx.user.email, 'Deleted a node'); });

const NODE_KEYS = { public: 'bool', maintenance: 'bool', memory: 'num', memoryOver: 'num', disk: 'num', diskOver: 'num', upload: 'num', baseDir: 'text', daemonPort: 'port', sftpPort: 'port', prefix: 'text', fqdn: 'text', ssl: 'bool', proxy: 'bool' };
const editNode = (id, fn) => update('nodes', (a) => { const n = a.find((x) => x.id === id); need(n, 'Not found.', 404); fn(n); });
admin('admin.nodes.config', 'dashboard', (ctx) => {
  sessionAdmin(ctx);
  const out = {};
  for (const [k, v] of Object.entries(ctx.b.values || {})) {
    const type = Object.hasOwn(NODE_KEYS, k) && NODE_KEYS[k], n = Number(v);
    if (type === 'bool') out[k] = !!v;
    else if (type === 'num') { need(Number.isInteger(n) && n >= -1 && n <= 1e9, 'Enter a whole number.'); out[k] = n; }
    else if (type === 'port') { need(Number.isInteger(n) && n > 0 && n < 65536, 'Ports are 1 to 65535.'); out[k] = n; }
    else if (type === 'text') { const t = String(v).trim(); need(/^[\w./@~:-]{0,120}$/.test(t), 'That value has characters that are not allowed.'); out[k] = t; }
  }
  editNode(ctx.b.id, (n) => { n.config = { ...n.config, ...out }; });
});
admin('admin.nodes.alloc', 'dashboard', (ctx) => {
  sessionAdmin(ctx);
  const ip = String(ctx.b.ip || '').trim(), alias = String(ctx.b.alias || '').trim().slice(0, 80);
  need(require('net').isIP(ip), 'Enter a valid IP address.');
  const ports = [];
  for (const part of String(ctx.b.ports || '').split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(part), from = Number(m?.[1]), to = Number(m?.[2] || m?.[1]);
    need(m && from > 0 && to < 65536 && from <= to && to - from < 200, 'Use ports like 25565, 25570-25580.');
    for (let p = from; p <= to; p++) ports.push(p);
  }
  need(ports.length, 'Enter at least one port.');
  editNode(ctx.b.id, (n) => {
    const all = n.allocations || [];
    for (const port of ports) if (!all.some((x) => x.ip === ip && x.port === port)) all.push({ ip, alias, port });
    need(all.length <= 500, 'Up to 500 ports per node.');
    n.allocations = all;
  });
});
admin('admin.nodes.unalloc', 'dashboard', (ctx) => { sessionAdmin(ctx); editNode(ctx.b.id, (n) => (n.allocations || []).splice(Number(ctx.b.index), 1)); });

const needs2fa = (u) => { const r = settings().require2fa; return !u.totp && (r === 'all' || (r === 'admins' && (u.admin || auth.adminPerms(u).length > 0))); };
const BEFORE_2FA = ['me', 'passkeys', 'password', 'profile.save', '2fa.start', '2fa.enable'];
async function run(name, ctx) {
  const a = Object.hasOwn(actions, name) && actions[name];
  need(a, 'Unknown action.', 404);
  const { user, b } = ctx;
  need(!needs2fa(user) || BEFORE_2FA.includes(name), 'Turn on 2FA first (Security page).', 403);
  if (ctx.appKey) { delete b.admin; delete b.role; }
  need(!(ctx.apiKey && (a.sessionOnly || a.admin)), 'API keys cannot change account security or use admin actions.', 403);
  if (a.admin) need(auth.can(user, a.admin, auth.verbOf(name)), 'You do not have permission.', 403);
  if ('server' in a) {
    const s = load('servers').find((x) => x.id === b.id);
    const perms = auth.serverPerms(user, s);
    need(s && perms.length, 'Server not found.', 404);
    need(a.server === null || perms.includes(a.server), 'You do not have permission.', 403);
    need(!s.suspended || auth.can(user, 'servers', 'edit'), 'This server is suspended.', 403);
    need(!(s.overDisk && a.server === 'files.write' && !['files.trash', 'trash.purge'].includes(name)), 'Over the disk limit. Delete some files first.', 403);
    ctx = { ...ctx, s, perms };
  }
  const store = reqCtx.getStore();
  if (store) {
    const [first, ...rest] = name.replace(/^admin\./, '').split('.');
    store.action = a.admin ? first.replace(/s$/, '') + ':' + (rest.join('.') || 'update') : ('server' in a ? 'server:' : 'user:') + name;
  }
  return (await a.fn(ctx)) || {};
}
module.exports = { appAllows, needs2fa, APP_ACTIONS, run, settings };
