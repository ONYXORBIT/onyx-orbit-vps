const http = require('http'), fs = require('fs'), path = require('path');
const { spawn } = require('child_process');
const { DIR, load } = require('./db');
const { need } = require('./lib/error');
const auth = require('./lib/auth');
const passkey = require('./lib/passkey');
const captcha = require('./lib/captcha');
const api = require('./lib/api');
const oauth = require('./lib/oauth');
const nodes = require('./lib/nodes');
const files = require('./lib/files');
const servers = require('./lib/servers');
const jobs = require('./lib/jobs');
const { log, reqCtx } = require('./lib/notify');
const notices = require('./lib/notices');

const SECURITY = {
  'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/; frame-src 'self' https://challenges.cloudflare.com https://www.google.com/recaptcha/; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
};
const send = (res, code, body, type = 'application/json', extra = {}) => {
  res.writeHead(code, { 'Content-Type': type, ...SECURITY, ...extra });
  res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
};
const readBody = (req) => new Promise((ok, fail) => {
  const parts = []; let size = 0;
  req.on('data', (c) => { if ((size += c.length) > 3e6) req.destroy(); else parts.push(c); });
  req.on('end', () => {
    try {
      const v = JSON.parse(Buffer.concat(parts).toString() || '{}');
      need(v && typeof v === 'object' && !Array.isArray(v), 'Invalid request.');
      ok(v);
    } catch (e) { e.code = 400; fail(e); }
  });
});
function clientIp(req) {
  const ip = req.socket.remoteAddress;
  return (ip === '127.0.0.1' && req.headers['x-forwarded-for']?.split(',').pop().trim()) || ip;
}
function serverFor(who, id, ...perms) {
  need(!who.user || !api.needs2fa(who.user), 'Turn on 2FA first.', 403);
  const s = load('servers').find((x) => x.id === id);
  const have = auth.serverPerms(who.user, s);
  need(s && have.length, 'Server not found.', 404);
  need(perms.every((p) => have.includes(p)), 'You do not have permission.', 403);
  need(!s.suspended || auth.can(who.user, 'servers', 'edit'), 'This server is suspended.', 403);
  need(!(s.overDisk && perms.includes('files.write')), 'Over the disk limit. Delete some files first.', 403);
  return s;
}
function download(res, fd, size, name) {
  res.writeHead(200, { ...SECURITY, 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` });
  const stream = fs.createReadStream(null, { fd });
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}
function consoleStream(req, res, who, id) {
  const s = serverFor(who, id, 'console');
  res.writeHead(200, { ...SECURITY, 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  let proc, closed = false, retry;
  const emit = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const follow = async (first) => {
    if (closed) return;
    const up = await servers.state(s);
    if (closed) return;
    emit('state', up);
    if (up || first) {
      if (!first) emit('clear', '');
      proc = spawn('docker', ['logs', '-f', '--tail', '300', servers.box(s)], { stdio: ['ignore', 'pipe', 'pipe'] });
      const out = (d) => { if (res.writableLength < 2e6) emit('log', String(d)); };
      proc.stdout.setEncoding('utf8').on('data', out);
      proc.stderr.setEncoding('utf8').on('data', (d) => { if (!/No such container/.test(d)) out(d); });
      proc.on('error', () => {});
      proc.on('close', () => { proc = null; if (!closed) { emit('state', false); wait(); } });
    } else wait();
  };
  const wait = () => {
    retry = setTimeout(async () => { if (await servers.state(s)) follow(false); else wait(); }, 2000);
  };
  const check = setInterval(() => {
    const now = auth.identify(req);
    try { serverFor(now || { user: null }, id, 'console'); res.write(': ping\n\n'); } catch { res.end(); }
  }, 5000);
  res.on('close', () => { closed = true; clearInterval(check); clearTimeout(retry); proc?.kill('SIGKILL'); });
  follow(true);
}

async function handle(req, res, url) {
  const q = url.searchParams, p = url.pathname;
  if (req.method === 'POST') {
    need(req.headers['x-orbit'] === '1' || req.headers.authorization, 'Missing request header.', 403);
  }
  if (p === '/api/login' && req.method === 'POST') {
    const body = await readBody(req);
    await captcha.check(body.captcha, clientIp(req));
    let id;
    try { id = auth.login(body, clientIp(req)); }
    catch (e) { if (e.code === 401 && e.message !== 'Enter your 2FA code.') log(null, '', 'Failed sign in for ' + String(body.email || '').slice(0, 100), 'auth:fail'); throw e; }
    log(null, String(body.email).toLowerCase(), 'Signed in', 'auth:success');
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return send(res, 200, {}, undefined, { 'Set-Cookie': `sid=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400${secure}` });
  }
  if (p === '/api/passkey/challenge' && req.method === 'POST') { auth.limit('pk:' + clientIp(req), 20); return send(res, 200, { challenge: passkey.challenge() }); }
  if (p === '/api/passkey/login' && req.method === 'POST') {
    auth.limit('pk:' + clientIp(req), 20);
    const id = passkey.login(await readBody(req));
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return send(res, 200, {}, undefined, { 'Set-Cookie': `sid=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400${secure}` });
  }
  const who = auth.identify(req);
  need(who, 'Please sign in.', 401);
  need(!api.settings().maintenance || who.user.admin || ['/api/a/me', '/api/logout'].includes(p), 'The panel is under maintenance. Try again soon.', 503);
  need(!who.appKey || (req.method === 'POST' && api.appAllows(who.appKey, p.replace('/api/a/', ''))), 'Application keys cannot do this.', 403);
  if (req.method === 'GET') {
    if (p === '/api/node-download') {
      need(who.session && who.user.admin, 'Only a full administrator can do this.', 403);
      const blobs = require('./lib/blobs'), b = blobs.get(q.get('blob'));
      need(fs.existsSync(blobs.file(b.id)), 'The node has not sent the file yet.', 404);
      return download(res, fs.openSync(blobs.file(b.id), 'r'), fs.statSync(blobs.file(b.id)).size, b.name);
    }
    if (p === '/api/console') return consoleStream(req, res, who, q.get('id'));
    if (p === '/api/download') {
      const f = files.openRead(serverFor(who, q.get('id'), 'files.read'), q.get('path'));
      return download(res, f.fd, f.size, f.name);
    }
    if (p === '/api/backup') {
      const s = serverFor(who, q.get('id'), 'backups', 'files.read');
      const file = servers.backupFile(s.id, q.get('name'));
      const plain = await require('./lib/vault').open(file);
      const fd = fs.openSync(plain.file, 'r'), size = fs.fstatSync(fd).size;
      plain.done();
      return download(res, fd, size, q.get('name'));
    }
  }
  need(req.method === 'POST', 'Use POST.', 405);
  if (p === '/api/logout') { if (who.session) auth.logout(who.session); return send(res, 200, {}); }
  if (p === '/api/update') {
    need(who.session && who.user.admin, 'Only a full administrator can update the panel.', 403);
    auth.limit('update:' + clientIp(req), 5);
    let password = '';
    try { password = decodeURIComponent(req.headers['x-password'] || ''); } catch {}
    need(auth.checkPassword(who.user, password), 'Password is wrong.');
    await require('./lib/update').start(req);
    return send(res, 200, {});
  }
  if (p === '/api/node-upload' || p === '/api/node-download') {
    need(who.session && who.user.admin, 'Only a full administrator can do this.', 403);
    const blobs = require('./lib/blobs');
    if (p === '/api/node-download') return need(false, 'Use GET.', 405);
    const s = require('./db').load('remote').find((x) => x.id === q.get('id')), file = String(q.get('path') || '').replace(/^\/+/, '');
    need(s && file && file.length < 300 && !/[\r\n\0]/.test(file) && !file.split('/').includes('..'), 'Invalid path.');
    const id = blobs.make(s.node, 'upload');
    await blobs.receive(req, id);
    require('./lib/remote').put(s.id, id, file);
    return send(res, 200, {});
  }
  if (p === '/api/upload') {
    const s = serverFor(who, q.get('id'), 'files.write');
    await files.upload(req, s, q.get('path'));
    log(s.id, who.user.email, 'Uploaded ' + String(q.get('path')).slice(0, 100), 'server:file.upload');
    return send(res, 200, {});
  }
  const m = /^\/api\/a\/([\w.]+)$/.exec(p);
  need(m, 'Not found.', 404);
  send(res, 200, await api.run(m[1], { ...who, origin: req.headers.origin, b: await readBody(req) }));
}

const server = http.createServer((req, res) => {
  const fail = (e) => {
    const expected = typeof e.code === 'number';
    if (res.headersSent) return res.destroy();
    const fsMsg = { ENOENT: 'Not found.', EEXIST: 'Already exists.', EACCES: 'Access denied.', EPERM: 'Access denied.', ENOTDIR: 'Not a folder.', EISDIR: 'This is a folder.', ENOSPC: 'Disk is full.' }[e.code];
    if (!expected && !fsMsg) console.error(e);
    send(res, expected ? e.code : fsMsg ? 400 : 500, { error: expected ? e.message : fsMsg || 'Something went wrong. Check the panel logs.' });
  };
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return reqCtx.run({ ip: clientIp(req) }, () => handle(req, res, url)).catch(fail);
    if (url.pathname === '/agent.sh') return send(res, 200, fs.readFileSync(path.join(__dirname, 'lib/agent.sh'), 'utf8'), 'text/plain; charset=utf-8');
    if (url.pathname === '/node/heartbeat' && req.method === 'POST') return readBody(req).then((b) => { send(res, 200, { servers: nodes.heartbeat(req, b) }); }).catch(fail);
    if (url.pathname === '/node/blob') return Promise.resolve().then(async () => {
      const node = nodes.identify(req), blobs = require('./lib/blobs'), b = blobs.get(url.searchParams.get('id'));
      need(node && b.node === node.id, 'Not allowed.', 403);
      if (req.method === 'POST') { await blobs.receive(req, b.id); return send(res, 200, {}); }
      download(res, fs.openSync(blobs.file(b.id), 'r'), fs.statSync(blobs.file(b.id)).size, 'blob');
    }).catch(fail);
    if (url.pathname === '/node/join' && req.method === 'POST') return readBody(req).then((b) => send(res, 200, nodes.join(req, b))).catch(fail);
    if (url.pathname.startsWith('/auth/')) return reqCtx.run({ ip: clientIp(req) }, () => oauth.handle(req, res, url, SECURITY)).catch(fail);
    if (url.pathname === '/settings') return send(res, 200, { ...api.settings(), alerts: notices.signin() });
    if (url.pathname === '/logo.png' || url.pathname === '/wordmark.png') {
      const custom = path.join(DIR, 'logo.png');
      return send(res, 200, fs.readFileSync(fs.existsSync(custom) ? custom : path.join(__dirname, 'public', url.pathname.slice(1))), 'image/png');
    }
    send(res, 200, fs.readFileSync(path.join(__dirname, 'public/index.html')), 'text/html; charset=utf-8');
  } catch (e) { fail(e); }
});

servers.init().then(() => {
  jobs.start();
  const port = process.env.PORT || 3000;
  server.listen(port, process.env.HOST || '127.0.0.1', () => console.log('Onyx Orbit: http://localhost:' + port));
}).catch((e) => { console.error(e.message); process.exit(1); });
