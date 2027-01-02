// Port allocations per node. "main" is the panel's own machine.
const { load, update } = require('../db');
const { need } = require('./error');
const owner = (node, port) => (node === 'main'
  ? load('servers').find((s) => (s.ports || []).map(Number).includes(port))
  : load('remote').find((s) => s.node === node && s.port === port))?.name || '';
const list = () => load('allocations').map((a) => ({ ...a, server: owner(a.node, a.port) }));
function ports(text) {
  const out = new Set();
  for (const part of String(text || '').split(/[\s,]+/).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part), from = Number(m?.[1]), to = Number(m?.[2] || m?.[1]);
    need(m && from >= 1024 && to <= 65535 && to >= from && to - from < 1000, 'Use ports from 1024 to 65535, like 25565 or 25565-25600.');
    for (let p = from; p <= to; p++) out.add(p);
  }
  need(out.size && out.size <= 1000, 'Enter between 1 and 1000 ports.');
  return [...out];
}
function add(b) {
  const node = String(b.node), ip = String(b.ip || '').trim(), alias = String(b.alias || '').trim(), wanted = ports(b.ports);
  need(node === 'main' || load('nodes').some((n) => n.id === node), 'Pick a node.');
  need(/^[0-9a-fA-F.:]{3,45}$/.test(ip), 'Enter a valid IP address.');
  need(!alias || /^[\w.-]{1,100}$/.test(alias), 'The alias can use letters, numbers, dots and dashes.');
  update('allocations', (a) => {
    for (const port of wanted) if (!a.some((x) => x.node === node && x.port === port)) a.push({ node, ip, alias, port });
    need(a.length <= 5000, 'Too many allocations.');
  });
}
function remove(node, port) {
  need(!owner(node, Number(port)), 'A server is using this port.');
  update('allocations', (a) => { const i = a.findIndex((x) => x.node === node && x.port === Number(port)); if (i >= 0) a.splice(i, 1); });
}
// Enforced once a node has allocations, so older API scripts keep working until then.
function check(node, text) {
  const mine = load('allocations').filter((a) => a.node === node);
  if (!mine.length) return;
  const wanted = String(text || '').split(/[\s,]+/).filter(Boolean).map(Number);
  need(wanted.length, 'Pick a port.');
  for (const p of wanted) need(mine.some((a) => a.port === p) && !owner(node, p), `Port ${p} is not a free allocation on this node.`);
}
module.exports = { list, add, remove, check };
