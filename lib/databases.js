const { load, save, update, newId } = require('../db');
const { docker } = require('./docker');
const { need } = require('./error');
const BOX = 'orbit-mariadb', MAIN = 'orbit-db';
const net = (id) => 'orbit-db-' + id;
const list = (id) => load('databases').filter((d) => d.server === id);
const quiet = (p) => p.catch((e) => { if (!/already exists|No such|not connected|is not found/i.test(e.message)) throw e; });
const hide = (p) => p.catch(() => need(false, 'The database service failed. Check Docker on the host.', 500));
const sql = (q) => docker(['exec', BOX, 'sh', '-c', 'MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb -uroot -h127.0.0.1 -e "$1"', 'sql', q]);

async function ensure() {
  if (await docker(['start', BOX]).then(() => true, () => false)) return;
  let { root } = load('dbroot', {});
  if (!root) save('dbroot', { root: (root = newId(24)) });
  await quiet(docker(['network', 'create', '-o', 'com.docker.network.bridge.enable_icc=false', MAIN]));
  await hide(docker(['run', '-d', '--name', BOX, '--restart', 'unless-stopped', '--network', MAIN, '--memory', '512m',
    '-v', 'orbit-mariadb:/var/lib/mysql', '-e', 'MARIADB_ROOT_PASSWORD=' + root, 'mariadb:11'], 600000));
}
async function ready() {
  await ensure();
  for (let i = 0; i < 30; i++) {
    if (await sql('SELECT 1').then(() => true, () => false)) return;
    await new Promise((r) => setTimeout(r, 2000));
  }
  need(false, 'The database is still starting. Try again in a minute.', 503);
}
async function attach(id, box) {
  await ensure();
  await quiet(docker(['network', 'create', net(id)]));
  await quiet(docker(['network', 'connect', net(id), BOX]));
  await quiet(docker(['network', 'connect', net(id), box]));
}
async function create(id, box) {
  const max = load('servers').find((s) => s.id === id)?.databaseLimit ?? 3;
  need(list(id).length < max, `Up to ${max} databases per server.`);
  await ready();
  const name = `s${id}_${newId(4)}`.slice(0, 60), password = newId(16);
  await hide(sql(`CREATE DATABASE \`${name}\`; CREATE USER '${name}'@'%' IDENTIFIED BY '${password}'; GRANT ALL ON \`${name.replace(/_/g, '\\_')}\`.* TO '${name}'@'%'`));
  update('databases', (a) => a.push({ server: id, name, password, created: new Date().toISOString() }));
  await attach(id, box).catch((e) => { if (!/No such container/i.test(e.message)) throw e; });
}
async function drop(id, name) {
  need(list(id).some((d) => d.name === name), 'Not found.', 404);
  await ready();
  await hide(sql(`DROP DATABASE IF EXISTS \`${name}\`; DROP USER IF EXISTS '${name}'@'%'`));
  update('databases', (a) => a.splice(a.findIndex((d) => d.name === name), 1));
}
async function removeAll(id) {
  if (!list(id).length) return;
  for (const d of list(id)) await drop(id, d.name);
  await quiet(docker(['network', 'disconnect', net(id), BOX]));
  await quiet(docker(['network', 'rm', net(id)]));
}
module.exports = { HOST: BOX, list, create, drop, attach, removeAll };
