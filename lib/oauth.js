const { load, update, newId } = require('../db');
const { need } = require('./error');
const auth = require('./auth');

const P = {
  discord: { auth: 'https://discord.com/oauth2/authorize', token: 'https://discord.com/api/oauth2/token', scope: 'identify email',
    email: async (get) => { const u = await get('https://discord.com/api/users/@me'); get.discordId = u.id; return u.verified && u.email; } },
  google: { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'openid email',
    email: async (get) => { const u = await get('https://openidconnect.googleapis.com/v1/userinfo'); return u.email_verified && u.email; } },
  github: { auth: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', scope: 'user:email',
    email: async (get) => (await get('https://api.github.com/user/emails')).find((e) => e.primary && e.verified)?.email },
};

const linking = new Map();
async function handle(req, res, url, headers) {
  const [, , name, step] = url.pathname.split('/');
  const p = Object.hasOwn(P, name) && P[name], c = load('oauth', {})[name];
  need(p && c && c.on !== false, 'This sign-in method is off.', 404);
  const secure = req.headers['x-forwarded-proto'] === 'https';
  const redirect_uri = `${secure ? 'https' : 'http'}://${req.headers.host}/auth/${name}/callback`;
  const cookie = (v) => v + '; HttpOnly; Path=/' + (secure ? '; Secure' : '');
  if (step !== 'callback') {
    const state = newId(16);
    if (name === 'discord' && url.searchParams.get('link')) {
      const me = auth.identify(req);
      need(me && !me.apiKey, 'Sign in first.', 401);
      for (const [k, v] of linking) if (v.until < Date.now()) linking.delete(k);
      linking.set(state, { email: me.user.email, until: Date.now() + 600000 });
    }
    res.writeHead(302, { ...headers, 'Set-Cookie': cookie(`ost=${state}; SameSite=Lax; Max-Age=600`),
      Location: p.auth + '?' + new URLSearchParams({ client_id: c.id, redirect_uri, response_type: 'code', scope: p.scope, state }) });
    return res.end();
  }
  const state = /(?:^|; )ost=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
  need(state && state === url.searchParams.get('state'), 'Sign-in expired. Go back and try again.', 400);
  const t = await (await fetch(p.token, { method: 'POST', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri }) })).json();
  need(t.access_token, 'The provider refused the sign-in.', 401);
  const get = async (u) => (await fetch(u, { headers: { Authorization: 'Bearer ' + t.access_token, 'User-Agent': 'onyx-orbit' }, signal: AbortSignal.timeout(10000) })).json();
  const email = await p.email(get);
  const link = linking.get(state);
  linking.delete(state);
  if (link && link.until > Date.now()) {
    need(get.discordId && !load('users').some((x) => x.discordId === get.discordId && x.email !== link.email), 'That Discord account is already linked.', 400);
    update('users', (a) => { const x = a.find((y) => y.email === link.email); if (x) x.discordId = get.discordId; });
    res.writeHead(200, { ...headers, 'Content-Type': 'text/html', 'Set-Cookie': cookie('ost=; Max-Age=0') });
    return res.end('<meta http-equiv="refresh" content="0;url=/#profile">');
  }
  const linked = get.discordId && load('users').find((x) => x.discordId === get.discordId);
  const u = linked || (email && auth.findUser(String(email).toLowerCase()));
  need(u && !u.disabled, 'No panel account uses this verified email. Ask an admin to create it.', 403);
  need(!u.totp, 'This account has 2FA. Sign in with your password and code.', 403);
  res.writeHead(200, { ...headers, 'Content-Type': 'text/html', 'Set-Cookie': [cookie(`sid=${auth.startSession(u.email)}; SameSite=Strict; Max-Age=86400`), cookie('ost=; Max-Age=0')] });
  res.end('<meta http-equiv="refresh" content="0;url=/">');
}
module.exports = { handle, NAMES: Object.keys(P) };
