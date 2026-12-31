const crypto = require('crypto');
const { load, update, newId } = require('../db');
const { need } = require('./error');
const auth = require('./auth');
const pending = new Map();
const buf = (t) => Buffer.from(String(t || ''), 'base64url');
const sha = (d) => crypto.createHash('sha256').update(d).digest();

function challenge(email = '') {
  const now = Date.now();
  for (const [k, v] of pending) if (v.until < now || pending.size > 2000) pending.delete(k);
  const c = crypto.randomBytes(32).toString('base64url');
  pending.set(c, { email, until: now + 120000 });
  return c;
}
function verifyClient(b, type, origin, email = '') {
  let c;
  try { c = JSON.parse(buf(b.client)); } catch { need(false, 'Invalid passkey response.'); }
  const p = pending.get(c.challenge);
  pending.delete(c.challenge);
  need(c.type === type && c.origin === origin && p && p.until > Date.now() && p.email === email, 'Passkey check failed. Try again.', 401);
  const data = buf(b.data);
  need(data.length >= 37 && data.subarray(0, 32).equals(sha(new URL(origin).hostname)) && (data[32] & 5) === 5, 'Passkey check failed.', 401);
  return data;
}
function add(user, b, origin) {
  verifyClient(b, 'webauthn.create', origin, user.email);
  need([-7, -257].includes(b.alg) && /^[\w-]{10,400}$/.test(b.id || ''), 'This passkey is not supported.');
  try { crypto.createPublicKey({ key: buf(b.key), format: 'der', type: 'spki' }); } catch { need(false, 'Invalid key.'); }
  update('users', (a) => {
    need(!a.some((u) => (u.passkeys || []).some((k) => k.id === b.id)), 'This passkey is already added.');
    const u = a.find((x) => x.email === user.email);
    need((u.passkeys ||= []).length < 5, 'Up to 5 passkeys.');
    u.passkeys.push({ id: b.id, key: b.key, origin, name: String(b.name || 'Passkey').slice(0, 40), created: new Date().toISOString() });
  });
}
function login(b) {
  const u = load('users').find((x) => (x.passkeys || []).some((k) => k.id === b.id));
  need(u && !u.disabled, 'Unknown passkey.', 401);
  const k = u.passkeys.find((x) => x.id === b.id);
  const data = verifyClient(b, 'webauthn.get', k.origin);
  const signed = Buffer.concat([data, sha(buf(b.client))]);
  need(crypto.verify('sha256', signed, { key: buf(k.key), format: 'der', type: 'spki' }, buf(b.signature)), 'Passkey check failed.', 401);
  return auth.startSession(u.email);
}
module.exports = { challenge, add, login };
