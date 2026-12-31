class Fail extends Error { constructor(message, code = 400) { super(message); this.code = code; } }
const need = (cond, message, code) => { if (!cond) throw new Fail(message, code); };
module.exports = { Fail, need };
