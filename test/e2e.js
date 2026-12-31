const { spawn, execFileSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const ROOT = path.join(__dirname, '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-test-'));
fs.chmodSync(DATA, 0o711);
const PORT = 3999, URL_ = 'http://127.0.0.1:' + PORT;
const env = { ...process.env, ORBIT_DATA: DATA, PORT: String(PORT), ORBIT_TICK: '1500' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0, panel;
const check = (name, ok, info = '') => { if (ok) passed++; else failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' ' + info}`); };
const created = [];

const mkuser = (email, pass, admin) => execFileSync('node', ['make-user.js'], { cwd: ROOT, env, input: `${email}\n${pass}\n${admin ? 'yes' : 'no'}\n` }).toString();
async function req(who, url, { body, raw, method = 'POST', headers = {} } = {}) {
  const h = { ...headers };
  if (who?.cookie) h.cookie = who.cookie;
  if (who?.key) h.authorization = 'Bearer ' + who.key;
  else if (method === 'POST' && !('x-orbit' in h)) h['x-orbit'] = '1';
  const r = await fetch(URL_ + url, { method, headers: h, body: method === 'POST' ? (raw ?? JSON.stringify(body || {})) : undefined });
  const buf = Buffer.from(await r.arrayBuffer());
  let data = {}; try { data = JSON.parse(buf); } catch {   }
  return { status: r.status, data, buf, cookie: r.headers.get('set-cookie')?.split(';')[0] };
}
const a = (who, name, body) => req(who, '/api/a/' + name, { body });
async function ok(who, name, body) {
  const r = await a(who, name, body);
  if (r.status !== 200) throw new Error(`${name}: ${r.status} ${r.data.error}`);
  return r.data;
}
async function login(email, password, code) {
  const r = await req(null, '/api/login', { body: { email, password, code } });
  return { status: r.status, cookie: r.cookie, email };
}
async function until(fn, ms = 20000) { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(500); } return false; }
const docker = (...args) => { try { return execFileSync('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString(); } catch (e) { return String(e.stderr); } };
function consoleRead(who, id, ms) {
  return new Promise((done) => {
    let out = '', status;
    const r = http.get(`${URL_}/api/console?id=${id}`, { headers: { cookie: who.cookie } }, (res) => { status = res.statusCode; res.on('data', (d) => { out += d; }); });
    setTimeout(() => { r.destroy(); done({ status, out }); }, ms);
  });
}
const startPanel = async () => {
  panel = spawn('node', ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'inherit', 'inherit'] });
  if (!(await until(() => fetch(URL_ + '/settings').then(() => true, () => false)))) throw new Error('Panel did not start');
};

async function main() {
  mkuser('admin@test.io', 'password123', true);
  mkuser('bob@test.io', 'password123', false);
  mkuser('eve@test.io', 'password123', false);
  await startPanel();
  const admin = await login('admin@test.io', 'password123');
  const bob = await login('bob@test.io', 'password123');
  const eve = await login('eve@test.io', 'password123');
  check('login works', admin.status === 200 && bob.status === 200);
  check('wrong password rejected', (await login('admin@test.io', 'nope-nope')).status === 401);
  check('no session rejected', (await a(null, 'me')).status === 401);
  check('POST without CSRF header rejected', (await req(admin, '/api/a/me', { headers: { 'x-orbit': '0' } })).status === 403);
  check('non admin cannot use admin actions', (await a(bob, 'admin.users')).status === 403);
  check('non admin cannot create server', (await a(bob, 'admin.servers.create', { name: 'x', memory: 256, cpu: 50 })).status === 403);
  check('unknown action', (await a(admin, 'constructor')).status === 404);

  const { id } = await ok(admin, 'admin.servers.create', { name: 'bot', owner: 'bob@test.io', memory: 256, cpu: 50, template: 'node', ports: '25111' });
  created.push(id);
  const { id: other } = await ok(admin, 'admin.servers.create', { name: 'other', owner: 'eve@test.io', memory: 256, cpu: 50, template: 'node' });
  created.push(other);
  check('duplicate port rejected', (await a(admin, 'network.set', { id: other, ports: '25111' })).status === 400);
  check('owner cannot set ports', (await a(bob, 'network.set', { id, ports: '22000' })).status === 403);
  for (const [name, body] of [['status', {}], ['files.list', {}], ['power', { action: 'start' }], ['backups.list', {}], ['users.list', {}]])
    check(`stranger blocked: ${name}`, (await a(eve, name, { id, ...body })).status === 404);
  check('stranger blocked: console stream', (await consoleRead(eve, id, 500)).status === 404);

  await ok(bob, 'power', { id, action: 'start' });
  check('server runs', (await ok(bob, 'status', { id })).running);
  const spec = JSON.parse(docker('inspect', 'orbit-' + id))[0];
  check('memory limit', spec.HostConfig.Memory === 256 * 1024 * 1024);
  check('cpu limit', spec.HostConfig.NanoCpus === 5e8);
  check('caps dropped, non root', spec.HostConfig.CapDrop.includes('ALL') && Number(spec.Config.User.split(':')[0]) >= 100000);
  check('port published', !!spec.HostConfig.PortBindings['25111/tcp']);
  check('isolated network', spec.HostConfig.NetworkMode === 'orbit-net');
  await sleep(1500);
  const stream = consoleRead(bob, id, 4000);
  await sleep(1000);
  await ok(bob, 'command', { id, text: 'hello-orbit' });
  const live = await stream;
  check('live console shows output', live.out.includes('Server is running'), live.out.slice(0, 200));
  check('command reaches the process', live.out.includes('You typed: hello-orbit'), live.out.slice(-300));
  check('metrics collected', await until(async () => (await ok(bob, 'metrics', { id })).points.length > 0));

  await ok(bob, 'files.mkdir', { id, path: 'src' });
  await ok(bob, 'files.save', { id, path: 'src/a.txt', text: 'hi' });
  check('edit and read file', (await ok(bob, 'files.read', { id, path: 'src/a.txt' })).text === 'hi');
  await ok(bob, 'files.move', { id, from: 'src/a.txt', to: 'src/b.txt' });
  const up = await req(bob, `/api/upload?id=${id}&path=up.bin`, { raw: Buffer.from('uploaded-data') });
  check('upload', up.status === 200, up.data.error);
  const down = await req(bob, `/api/download?id=${id}&path=up.bin`, { method: 'GET' });
  check('download', down.buf.toString() === 'uploaded-data');
  await ok(bob, 'files.trash', { id, paths: ['src/b.txt'] });
  const bin = (await ok(bob, 'trash.list', { id })).items;
  check('recycle bin holds file', bin[0]?.path === 'src/b.txt');
  await ok(bob, 'trash.restore', { id, item: bin[0].id });
  check('restore from bin', (await ok(bob, 'files.read', { id, path: 'src/b.txt' })).text === 'hi');
  const zip = (await ok(bob, 'files.compress', { id, path: '', names: ['src'] })).name;
  await ok(bob, 'files.trash', { id, paths: ['src'] });
  await ok(bob, 'files.extract', { id, path: zip });
  check('zip then extract', (await ok(bob, 'files.read', { id, path: 'src/b.txt' })).text === 'hi');

  const home = path.join(DATA, 'servers', id);
  fs.symlinkSync(DATA, path.join(home, 'leak'));
  check('symlink read blocked', (await a(bob, 'files.read', { id, path: 'leak/users.json' })).status === 400);
  check('symlink download blocked', (await req(bob, `/api/download?id=${id}&path=leak/users.json`, { method: 'GET' })).status === 400);
  check('symlink write blocked', (await a(bob, 'files.save', { id, path: 'leak/x', text: '1' })).status === 400);
  check('symlink hidden from list', !(await ok(bob, 'files.list', { id, path: '' })).items.some((f) => f.name === 'leak'));
  const trav = await a(bob, 'files.read', { id, path: '../../users.json' });
  check('path traversal blocked', trav.status !== 200);
  check('cannot delete server root', (await a(bob, 'files.trash', { id, paths: ['.'] })).status === 400);
  const entry = (name, text) => {
    const h = Buffer.alloc(512); h.write(name); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(text.length.toString(8).padStart(11, '0') + '\0', 124); h.write('00000000000\0', 136); h.fill(' ', 148, 156); h.write('0', 156); h.write('ustar\00000', 257);
    h.write(h.reduce((n, x) => n + x, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    const d = Buffer.alloc(512); d.write(text); return Buffer.concat([h, d]);
  };
  fs.writeFileSync(path.join(home, 'evil.tar'), Buffer.concat([entry('../../escaped.txt', 'x'), Buffer.alloc(1024)]));
  fs.chmodSync(path.join(home, 'evil.tar'), 0o644);
  fs.symlinkSync('/etc', path.join(home, 'etc-link'));
  await a(bob, 'files.extract', { id, path: 'evil.tar' });
  check('archive cannot write outside', !fs.existsSync(path.join(DATA, 'escaped.txt')) && !fs.existsSync(path.join(DATA, 'servers', 'escaped.txt')));
  check('archived link unreadable', (await a(bob, 'files.read', { id, path: 'etc-link/passwd' })).status === 400);

  await ok(bob, 'startup.set', { id, file: 'index.js', env: 'GREETING=salam; rm -rf x' });
  check('bad start file rejected', (await a(bob, 'startup.set', { id, file: '../x.js', env: '' })).status === 400);
  check('dash start file rejected', (await a(bob, 'startup.set', { id, file: '-e.js', env: '' })).status === 400);
  await ok(bob, 'power', { id, action: 'restart' });
  check('env var passed literally', docker('exec', 'orbit-' + id, 'node', '-p', 'process.env.GREETING').trim() === 'salam; rm -rf x');

  await ok(bob, 'files.save', { id, path: 'keep.txt', text: 'v1' });
  await ok(bob, 'backups.create', { id });
  const list = (await ok(bob, 'backups.list', { id })).items;
  check('backup created', list.length >= 1 && list[0].size > 0);
  await ok(bob, 'files.save', { id, path: 'keep.txt', text: 'v2' });
  await ok(bob, 'backups.restore', { id, name: list[0].name });
  check('backup restore', (await ok(bob, 'files.read', { id, path: 'keep.txt' })).text === 'v1');
  check('backup download', (await req(bob, `/api/backup?id=${id}&name=${list[0].name}`, { method: 'GET' })).buf.length === list[0].size);
  check('backup name traversal', (await a(bob, 'backups.delete', { id, name: '../../users.json' })).status === 404);

  await ok(bob, 'users.set', { id, email: 'eve@test.io', perms: ['console', 'files.read', 'users'] });
  check('subuser can read', (await a(eve, 'files.list', { id })).status === 200);
  check('subuser cannot write', (await a(eve, 'files.save', { id, path: 'z', text: '1' })).status === 403);
  check('subuser cannot power', (await a(eve, 'power', { id, action: 'start' })).status === 403);
  check('subuser cannot escalate', (await a(eve, 'users.set', { id, email: 'eve@test.io', perms: ['power'] })).status === 403);
  check('subuser cannot grant more', (await a(eve, 'users.set', { id, email: 'admin@test.io', perms: ['power'] })).status === 403);
  await ok(bob, 'users.remove', { id, email: 'eve@test.io' });
  check('removed subuser loses access', (await a(eve, 'files.list', { id })).status === 404);

  await ok(bob, 'schedules.add', { id, name: 'cmd', action: 'command', command: 'from-schedule', type: 'every', minutes: 1 });
  const file = path.join(DATA, 'schedules.json');
  const tasks = JSON.parse(fs.readFileSync(file)); tasks[0].last = 0; fs.writeFileSync(file, JSON.stringify(tasks));
  await ok(bob, 'power', { id, action: 'start' });
  check('schedule runs', await until(async () => docker('logs', 'orbit-' + id).includes('You typed: from-schedule')));

  docker('kill', 'orbit-' + id);
  check('crash recovery restarts', await until(async () => (await ok(bob, 'status', { id })).running));
  check('crash notification', (await ok(bob, 'notifications')).items.some((n) => n.text.includes('restarted')));
  await ok(bob, 'files.save', { id, path: 'index.js', text: 'process.exit(1)' });
  await ok(bob, 'power', { id, action: 'restart' });
  check('crash loop stops the server', await until(async () => (await ok(bob, 'status', { id })).want === 'stopped', 40000));
  check('alert recorded', (await ok(admin, 'admin.alerts')).items.some((x) => x.text.includes('keeps crashing')));
  await ok(bob, 'power', { id, action: 'stop' });

  const hits = [];
  const hook = http.createServer((q, s) => { let d = ''; q.on('data', (c) => { d += c; }); q.on('end', () => { hits.push(JSON.parse(d)); s.end(); }); }).listen(3998);
  await ok(admin, 'admin.webhooks.add', { url: 'http://127.0.0.1:3998/', events: ['ticket.new'] });
  await ok(bob, 'tickets.add', { subject: 'help', text: 'it broke' });
  check('webhook delivered', await until(async () => hits.length === 1, 5000));
  hook.close();
  const t = (await ok(bob, 'tickets')).items[0];
  check('ticket private', (await ok(eve, 'tickets')).items.length === 0 && (await a(eve, 'tickets.reply', { id: t.id, text: 'x' })).status === 404);

  const { key } = await ok(bob, 'keys.add', { name: 'ci' });
  check('api key works', (await a({ key }, 'status', { id })).status === 200);
  check('api key cannot change security', (await a({ key }, 'password', { current: 'password123', password: 'newpassword1' })).status === 403);
  check('api key has no admin rights', (await a({ key }, 'admin.users')).status === 403);
  const { key: adminKey } = await ok(admin, 'keys.add', { name: 'x' });
  check('admin api key cannot use admin actions', (await a({ key: adminKey }, 'admin.users')).status === 403);
  check('api key stored hashed', !fs.readFileSync(path.join(DATA, 'apikeys.json'), 'utf8').includes(key));

  const auth = (() => { process.env.ORBIT_DATA = DATA; return require('../lib/auth'); })();
  const { secret } = await ok(eve, '2fa.start', { password: 'password123' });
  const { recovery } = await ok(eve, '2fa.enable', { code: auth.totp(secret, Math.floor(Date.now() / 30000) - 1) });
  check('2FA required', (await login('eve@test.io', 'password123')).status === 401);
  check('2FA code accepted', (await login('eve@test.io', 'password123', auth.totp(secret, Math.floor(Date.now() / 30000)))).status === 200);
  check('2FA code replay rejected', (await login('eve@test.io', 'password123', auth.totp(secret, Math.floor(Date.now() / 30000)))).status === 401);
  check('recovery code once', (await login('eve@test.io', 'password123', recovery[0])).status === 200 && (await login('eve@test.io', 'password123', recovery[0])).status === 401);

  await ok(admin, 'admin.roles.save', { name: 'support', perms: ['users'] });
  const role = (await ok(admin, 'admin.roles')).items[0].id;
  await ok(admin, 'admin.users.add', { email: 'mod@test.io', password: 'password123', role });
  const mod = await login('mod@test.io', 'password123');
  check('role can list users', (await a(mod, 'admin.users')).status === 200);
  check('role cannot reset admin password', (await a(mod, 'admin.users.edit', { email: 'admin@test.io', password: 'hacked12345' })).status === 403);
  check('role cannot create admin', (await a(mod, 'admin.users.add', { email: 'x@test.io', password: 'password123', admin: true })).status === 403);
  check('role has no server access', (await a(mod, 'files.list', { id })).status === 404);

  const { id: copy } = await ok(admin, 'admin.servers.clone', { id, name: 'copy' });
  created.push(copy);
  check('clone copies files', (await ok(admin, 'files.read', { id: copy, path: 'keep.txt' })).text === 'v1');
  await ok(bob, 'transfer', { id, owner: 'eve@test.io' });
  check('transfer moves access', (await a(bob, 'status', { id })).status === 404);
  check('dashboard', (await ok(admin, 'admin.dashboard')).servers === 3);
  await ok(admin, 'admin.appearance', { name: 'My Panel' });
  check('appearance', (await (await fetch(URL_ + '/settings')).json()).name === 'My Panel');
  check('data files private', (fs.statSync(path.join(DATA, 'users.json')).mode & 0o077) === 0);
  for (const s of created) await ok(admin, 'admin.servers.delete', { id: s });
  check('delete removes folder and container', !fs.existsSync(home) && docker('inspect', 'orbit-' + id).includes('o such'));
  let limited = false;
  for (let i = 0; i < 15; i++) if ((await login('admin@test.io', 'wrong-pass')).status === 429) { limited = true; break; }
  check('login rate limit', limited);
}

main().catch((e) => { failed++; console.error('FAIL', e.message); }).finally(() => {
  panel?.kill();
  for (const id of created) docker('rm', '-f', 'orbit-' + id);
  fs.rmSync(DATA, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
