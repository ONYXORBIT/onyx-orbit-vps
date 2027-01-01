const crypto = require('crypto');
const { load, update, hash, newId } = require('../db');
const { need } = require('./error');

const SERVER_PERMS = ['console', 'power', 'files.read', 'files.write', 'startup', 'network', 'metrics', 'schedules', 'backups', 'users', 'settings', 'activity', 'databases'];
const ADMIN_PERMS = ['dashboard', 'users', 'servers', 'templates', 'alerts', 'webhooks', 'logs', 'appearance', 'tickets'];
const sessions = new Map(), tries = new Map();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const findUser = (email) => load('users').find((u) => u.email === email);

const MATRIX = { users: ['view', 'create', 'edit', 'delete'], servers: ['view', 'create', 'edit', 'delete'], templates: ['view', 'create', 'delete'], webhooks: ['view', 'create', 'edit', 'delete'], alerts: ['view', 'create', 'edit', 'delete'], logs: ['view'], dashboard: ['view', 'edit'], appearance: ['manage'], tickets: ['manage'] };
const rolePerms = (u) => load('roles').find((r) => r.id === u.role)?.perms || [];
function can(u, area, verb) {
  if (u.admin) return true;
  const p = rolePerms(u);
  return p.includes(area) || p.includes(area + '.' + (MATRIX[area]?.[0] === 'manage' ? 'manage' : verb));
}
function adminPerms(u) {
  if (u.admin) return ADMIN_PERMS;
  const p = rolePerms(u);
  return ADMIN_PERMS.filter((a) => p.some((x) => x === a || x.startsWith(a + '.')));
}
const verbOf = (name) => /\.(add|create|clone)$/.test(name) ? 'create' : /\.(delete|clear)$/.test(name) ? 'delete' : /\.(edit|save|limits|suspend|reinstall|set|test|invite|config|alloc|unalloc)$/.test(name) ? 'edit' : 'view';
function serverPerms(u, s) {
  if (!u || u.disabled || !s) return [];
  if (u.admin || s.owner === u.email || can(u, 'servers', 'edit')) return SERVER_PERMS;
  return s.subusers?.find((x) => x.email === u.email)?.perms || [];
}
function setPassword(u, password) {
  const p = String(password), word = p.toLowerCase().replace(/[^a-z]/g, ''), name = String(u.email || '').split('@')[0].toLowerCase();
  need(p.length >= 10 && p.length <= 200, 'Password needs 10 to 200 characters.');
  need(/\p{L}/u.test(p) && /[^\p{L}]/u.test(p) && new Set(p).size >= 5 && !/^(password|passw|qwerty|qwertyuiop|admin|administrator|welcome|letmein|iloveyou|abc|onyx)$/.test(word)
    && !(name.length >= 4 && p.toLowerCase().includes(name)), 'Weak password. Mix letters with numbers or symbols, and avoid common words or your email.');
  u.salt = crypto.randomBytes(16).toString('hex');
  u.hash = hash(String(password), u.salt);
}
function checkPassword(u, password) {
  const got = Buffer.from(hash(String(password).slice(0, 200), u?.salt || 'x'), 'hex');
  return !!u && crypto.timingSafeEqual(got, Buffer.from(u.hash, 'hex'));
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf) {
  let bits = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  return bits.match(/.{1,5}/g).map((c) => B32[parseInt(c.padEnd(5, '0'), 2)]).join('');
}
function totp(secret, counter) {
  let bits = '';
  for (const c of secret) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(msg).digest();
  return String((h.readUInt32BE(h[h.length - 1] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}
function totpStep(secret, code, last = 0) {
  const now = Math.floor(Date.now() / 30000);
  return [now - 1, now, now + 1].find((c) => c > last && totp(secret, c) === String(code).trim());
}

function limit(key, max) {
  const now = Date.now();
  if (tries.size > 5000) for (const [k, v] of tries) if (v.until < now) tries.delete(k);
  const t = tries.get(key)?.until > now ? tries.get(key) : { n: 0, until: now + 60000 };
  tries.set(key, t);
  need(++t.n <= max, 'Too many attempts. Wait one minute.', 429);
}
function login({ email, password, code }, ip) {
  email = String(email || '').toLowerCase();
  limit('ip:' + ip, 10); limit('mail:' + email, 10);
  const u = findUser(email);
  need(checkPassword(u, password) && !u.disabled, 'Wrong email or password.', 401);
  if (u.totp) {
    need(code, 'Enter your 2FA code.', 401);
    update('users', (all) => {
      const me = all.find((x) => x.email === email);
      const step = totpStep(me.totp, code, me.totpLast);
      if (step) { me.totpLast = step; return; }
      const i = (me.recovery || []).indexOf(sha(String(code).trim()));
      need(i >= 0, 'Wrong 2FA code.', 401);
      me.recovery.splice(i, 1);
    });
  }
  tries.delete('mail:' + email);
  const id = newId(32);
  sessions.set(sha(id), { email, until: Date.now() + 86400000 });
  return id;
}
function identify(req) {
  const app = /^Bearer (orba_[a-f0-9]+)$/.exec(req.headers.authorization || '')?.[1];
  if (app) {
    const k = load('appkeys').find((x) => x.hash === sha(app));
    const u = k && findUser(k.email);
    if (!u || !u.admin || u.disabled) return null;
    if (!(Date.now() - k.lastUsed < 60000)) update('appkeys', (a) => { const x = a.find((y) => y.id === k.id); if (x) x.lastUsed = Date.now(); });
    return { user: u, appKey: k };
  }
  const bearer = /^Bearer (orb_[a-f0-9]+)$/.exec(req.headers.authorization || '')?.[1];
  if (bearer) {
    const k = load('apikeys').find((x) => x.hash === sha(bearer));
    const u = k && findUser(k.email);
    const ip = require('./notify').reqCtx.getStore()?.ip;
    return u && !u.disabled && (!k.ips?.length || k.ips.includes(ip)) ? { user: u, apiKey: true } : null;
  }
  const sid = /(?:^|; )sid=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
  const s = sid && sessions.get(sha(sid));
  if (!s || s.until < Date.now()) return null;
  const u = findUser(s.email);
  if (u && !u.disabled && !(Date.now() - Date.parse(u.lastSeen) < 60000)) update('users', (a) => { const x = a.find((y) => y.email === u.email); if (x) x.lastSeen = new Date().toISOString(); });
  return u && !u.disabled ? { user: u, session: sha(sid) } : null;
}
const startSession = (email) => { const id = newId(32); sessions.set(sha(id), { email, until: Date.now() + 86400000 }); return id; };
const logout = (key) => sessions.delete(key);
const dropSessions = (email, keep) => { for (const [k, v] of sessions) if (v.email === email && k !== keep) sessions.delete(k); };

module.exports = { MATRIX, can, verbOf, limit, startSession, SERVER_PERMS, ADMIN_PERMS, adminPerms, serverPerms, setPassword, checkPassword, base32, totp, totpStep, sha, login, identify, logout, dropSessions, findUser };
