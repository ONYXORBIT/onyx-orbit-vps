const { load, update, newId } = require('../db');
const { need } = require('./error');
const PAGES = ['dashboard', 'server', 'account', 'signin'];
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const list = (v) => str(v, 2000).toLowerCase().split(/[\s,]+/).filter(Boolean);
const safeUrl = (u) => /^(https?:\/\/|#|\/(?!\/))[^\s"'<>]*$/.test(u);
const date = (v) => (v && !isNaN(Date.parse(v)) ? new Date(v).toISOString() : '');
const num = (v) => Math.max(0, Math.min(3650, Math.floor(Number(v)) || 0));
const pick = (v, all) => (all.includes(v) ? v : all[0]);
function clean(b) {
  const n = {
    name: str(b.name, 60), type: pick(b.type, ['info', 'success', 'warning', 'danger']), title: str(b.title, 100),
    color: /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '', message: str(b.message, 2000),
    buttons: (Array.isArray(b.buttons) ? b.buttons : []).slice(0, 3).map((x) => ({ label: str(x.label, 30), url: str(x.url, 300) })).filter((x) => x.label),
    hideOnClick: !!b.hideOnClick, enabled: !!b.enabled, dismissible: !!b.dismissible,
    showOn: PAGES.filter((p) => b.showOn?.includes(p)), priority: num(b.priority), again: num(b.again), start: date(b.start), end: date(b.end),
    who: pick(b.who, ['everyone', 'admins', 'users']), twofa: pick(b.twofa, ['any', 'on', 'off']), users: list(b.users), languages: list(b.languages),
    minAge: num(b.minAge), maxAge: num(b.maxAge), access: pick(b.access, ['any', 'with', 'without']), eggs: (Array.isArray(b.eggs) ? b.eggs : []).map(String).slice(0, 100),
  };
  need(n.name && n.message, 'Enter a name and a message.');
  need(n.showOn.length, 'Choose at least one page to show it on.');
  need(n.buttons.every((x) => safeUrl(x.url)), 'Button links must start with https://, / or #.');
  need(!n.start || !n.end || n.start < n.end, 'The end time must be after the start time.');
  return n;
}
const status = (n, t = Date.now()) => (!n.enabled ? 'Disabled' : n.start && t < Date.parse(n.start) ? 'Scheduled' : n.end && t >= Date.parse(n.end) ? 'Ended' : 'Active');
const restricted = (n) => n.who !== 'everyone' || n.twofa !== 'any' || n.access !== 'any' || n.users.length || n.languages.length || n.minAge || n.maxAge || n.eggs.length;
function matches(n, u, servers) {
  const age = (Date.now() - Date.parse(u.created || 0)) / 86400000, staff = !!(u.admin || u.role);
  return (n.who === 'everyone' || (n.who === 'admins') === staff)
    && (n.twofa === 'any' || (n.twofa === 'on') === !!u.totp)
    && (!n.users.length || n.users.includes(u.email))
    && (!n.languages.length || n.languages.includes(u.language || 'en'))
    && (!n.minAge || age >= n.minAge) && (!n.maxAge || age <= n.maxAge)
    && (n.access === 'any' || (n.access === 'with') === servers.length > 0)
    && (!n.eggs.length || servers.some((s) => n.eggs.includes(s.template)));
}
const view = ({ id, type, title, color, message, buttons, hideOnClick, dismissible, showOn }) => ({ id, type, title, color, message, buttons, hideOnClick, dismissible, showOn });
const sorted = () => load('notices').sort((a, b) => b.priority - a.priority);
function visible(u) {
  const mine = load('servers').filter((s) => s.owner === u.email || s.subusers?.some((x) => x.email === u.email));
  return sorted().filter((n) => {
    const d = n.dismissed?.[u.email];
    return status(n) === 'Active' && matches(n, u, mine) && !(d && (!n.again || Date.now() - d < n.again * 86400000));
  }).map(view);
}
const signin = () => sorted().filter((n) => status(n) === 'Active' && n.showOn.includes('signin') && !restricted(n)).map(view);
const all = () => sorted().map(({ dismissed, ...n }) => ({ ...n, status: status(n), dismissedCount: Object.keys(dismissed || {}).length, clicks: n.clicks || 0 }));
const edit = (id, fn) => update('notices', (a) => { const i = a.findIndex((x) => x.id === id); need(i >= 0, 'Alert not found.', 404); fn(a, i); });
function save(b) {
  const data = clean(b);
  if (b.id) return edit(b.id, (a, i) => Object.assign(a[i], data));
  update('notices', (a) => { need(a.length < 50, 'Up to 50 alerts.'); a.push({ id: newId(), ...data }); });
}
const seen = (u, id) => visible(u).find((n) => n.id === id);
function dismiss(u, id) { const n = seen(u, id); need(n && (n.dismissible || n.hideOnClick), 'You cannot dismiss this alert.'); edit(id, (a, i) => { a[i].dismissed = { ...a[i].dismissed, [u.email]: Date.now() }; }); }
function click(u, id) { if (seen(u, id)) edit(id, (a, i) => { a[i].clicks = (a[i].clicks || 0) + 1; }); }
module.exports = { visible, signin, all, save, dismiss, click, toggle: (id) => edit(id, (a, i) => { a[i].enabled = !a[i].enabled; }), remove: (id) => edit(id, (a, i) => a.splice(i, 1)) };
