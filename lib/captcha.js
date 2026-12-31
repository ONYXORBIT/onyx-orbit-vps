const { load } = require('../db');
const { need } = require('./error');
const config = () => (process.env.CAPTCHA_OFF ? {} : load('captcha', {}));
async function check(token, ip) {
  const c = config();
  if (!c.site || !c.secret) return;
  need(token, 'Complete the captcha.', 400);
  const r = await fetch(c.provider === 'recaptcha' ? 'https://www.google.com/recaptcha/api/siteverify' : 'https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', signal: AbortSignal.timeout(8000), body: new URLSearchParams({ secret: c.secret, response: String(token), remoteip: ip }),
  }).then((x) => x.json()).catch(() => null);
  need(r?.success, 'Captcha failed. Try again.', 400);
}
module.exports = { config, check };
