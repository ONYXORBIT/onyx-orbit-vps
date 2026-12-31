const { load, update, newId } = require('../db');
const mail = require('./mail');
const reqCtx = new (require('async_hooks').AsyncLocalStorage)();
const EVENTS = ['server.crash', 'server.start', 'server.stop', 'backup.failed', 'ticket.new', 'alert'];
const push = (name, item, max) => update(name, (a) => { a.push(item); a.splice(0, Math.max(0, a.length - max)); });
const now = () => new Date().toISOString();

const log = (server, email, text, action) => { const c = reqCtx.getStore() || {}; push('activity', { id: server, email, text, action: action || c.action, ip: c.ip, time: now() }, 3000); };
const notify = (email, text) => {
  push('notifications', { nid: newId(), email, text, time: now(), read: false }, 1000);
  if (mail.config().host) mail.send(email, text.slice(0, 120), text).catch((e) => console.error('Email failed:', e.message));
};
function webhook(event, text) {
  for (const w of load('webhooks')) {
    if (w.on === false || !w.events.includes(event)) continue;
    const body = JSON.stringify(w.type === 'discord' ? { content: text } : { content: text, event, time: now() });
    const headers = { ...w.headers, 'Content-Type': 'application/json' };
    if (w.secret) headers['X-Webhook-Signature'] = 'sha256=' + require('crypto').createHmac('sha256', w.secret).update(body).digest('hex');
    const done = (ok, status) => update('webhooks', (a) => { const x = a.find((y) => y.id === w.id); if (x) x.last = { ok, status, time: Date.now() }; });
    Promise.resolve().then(() => fetch(w.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000), headers, body }))
      .then((r) => done(r.ok, r.status)).catch((e) => { done(false, 0); console.error('Webhook failed:', e.message); });
  }
}
function alert(event, server, text) {
  push('alerts', { server: server?.id, text, time: now() }, 500);
  const admins = load('users').filter((u) => u.admin).map((u) => u.email);
  for (const email of new Set([server?.owner, ...admins].filter(Boolean))) notify(email, text);
  webhook(event, text);
  if (event !== 'alert') webhook('alert', text);
}
module.exports = { reqCtx, EVENTS, log, notify, webhook, alert };
