const tls = require('tls');
const { load } = require('../db');
const b64 = (t) => Buffer.from(String(t)).toString('base64');
const addr = (e) => /^[^\s@<>"]+@[^\s@<>"]+$/.test(e);
const config = () => load('mail', {});
function send(to, subject, text, c = config()) {
  return new Promise((ok, fail) => {
    if (!c.host || !addr(to) || !addr(c.from)) return fail(new Error('Email is not set up.'));
    const steps = [[220], [250, 'EHLO orbit'], [334, 'AUTH LOGIN'], [334, b64(c.user)], [235, b64(c.pass)],
      [250, `MAIL FROM:<${c.from}>`], [250, `RCPT TO:<${to}>`], [354, 'DATA'],
      [250, [`From: <${c.from}>`, `To: <${to}>`, `Subject: =?UTF-8?B?${b64(String(subject).slice(0, 150))}?=`, `Date: ${new Date().toUTCString()}`,
        'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(text).replace(/.{76}/g, '$&\r\n'), '.'].join('\r\n')]];
    let i = 0, buf = '';
    const s = tls.connect({ host: c.host, port: c.port || 465, servername: c.host });
    const stop = (e) => { s.destroy(); e ? fail(e) : ok(); };
    s.setTimeout(10000, () => stop(new Error('Mail server timed out.')));
    s.on('error', stop);
    s.on('close', () => fail(new Error('Mail server closed the connection.')));
    s.setEncoding('utf8').on('data', (d) => {
      buf += d;
      const m = /(?:^|\n)(\d{3}) [^\n]*\n$/.exec(buf);
      if (!m) return;
      buf = '';
      if (Number(m[1]) !== steps[i][0]) return stop(new Error('Mail server replied ' + m[1] + '.'));
      if (++i === steps.length) return stop();
      s.write(steps[i][1] + '\r\n');
    });
  });
}
module.exports = { send, config, addr };
