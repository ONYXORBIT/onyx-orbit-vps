const readline = require('readline');
const { load, update } = require('./db');
const auth = require('./lib/auth');
(async () => {
  const rl = readline.createInterface({ input: process.stdin });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (q) => { process.stdout.write(q); return ((await lines.next()).value || '').trim(); };
  const email = (await ask('Email: ')).toLowerCase();
  const echo = (on) => process.stdin.isTTY && require('child_process').spawnSync('stty', [on ? 'echo' : '-echo'], { stdio: 'inherit' });
  process.on('SIGINT', () => { echo(true); process.exit(130); });
  const secret = async (q) => { echo(false); const v = await ask(q); echo(true); process.stdout.write('\n'); return v; };
  const password = await secret('Password (10+ characters, letters and numbers): ');
  if (process.stdin.isTTY && password !== await secret('Repeat password: ')) { rl.close(); return console.log('Passwords do not match.'); }
  const admin = /^y(es)?$/i.test(await ask('Admin? (yes/no): '));
  const exists = load('users').some((u) => u.email === email);
  const reset = exists && /^y(es)?$/i.test(await ask('This email exists. Reset password and turn off 2FA? (yes/no): '));
  rl.close();
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.\w+$/.test(email)) return console.log('Invalid email.');
  if (exists && !reset) return console.log('Nothing changed.');
  try {
    update('users', (users) => {
      let u = users.find((x) => x.email === email);
      if (!u) users.push((u = { email }));
      auth.setPassword(u, password);
      u.admin = admin; delete u.totp; delete u.recovery; delete u.disabled;
    });
  } catch (e) { return console.log(e.message); }
  console.log(reset ? 'User updated.' : 'User created.');
})();
