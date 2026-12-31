const { load } = require('../db');
const BUILTIN = [
  { id: 'node', name: 'Node.js bot', image: 'node:22-alpine', dataDir: '/app', env: {}, startFile: 'index.js', ext: /\.(c|m)?js$/,
    argv: (s) => ['sh', '-c', 'if [ -f package.json ]; then npm install --omit=dev || exit 1; fi; exec node "$0"', './' + s.file],
    seed: { 'index.js': "console.log('Server is running');\nprocess.stdin.on('data', (d) => console.log('You typed: ' + String(d).trim()));\nsetInterval(() => console.log(new Date().toISOString()), 10000);\n" } },
  { id: 'python', name: 'Python bot', image: 'python:3.12-alpine', dataDir: '/app', env: {}, startFile: 'main.py', ext: /\.py$/,
    argv: (s) => ['sh', '-c', 'if [ -f requirements.txt ]; then pip install --user -r requirements.txt || exit 1; fi; exec python -u "$0"', './' + s.file],
    seed: { 'main.py': "import time\nprint('Server is running')\nwhile True:\n    time.sleep(10)\n    print(time.ctime())\n" } },
  { id: 'minecraft', name: 'Minecraft (Java)', image: 'itzg/minecraft-server', dataDir: '/data', innerPort: 25565,
    env: { EULA: 'FALSE', TYPE: 'PAPER', VERSION: 'LATEST' }, seed: {} },
];
const NEST = { node: 'Discord Bots', python: 'Discord Bots', minecraft: 'Minecraft' };
BUILTIN.forEach((t) => { t.nest = NEST[t.id]; });
const mc = BUILTIN.find((t) => t.id === 'minecraft');
mc.name = 'Minecraft Paper';
for (const type of ['Vanilla', 'Purpur', 'Fabric', 'Forge'])
  BUILTIN.push({ ...mc, id: 'mc-' + type.toLowerCase(), name: 'Minecraft ' + type, env: { ...mc.env, TYPE: type.toUpperCase() } });
BUILTIN.push(
  { id: 'teamspeak', nest: 'Voice Servers', name: 'TeamSpeak 3', image: 'teamspeak', dataDir: '/var/ts3server', innerPort: 9987, udp: true, env: { TS3SERVER_LICENSE: '' }, seed: {} },
  { id: 'mumble', nest: 'Voice Servers', name: 'Mumble', image: 'mumblevoip/mumble-server', dataDir: '/data', innerPort: 64738, udp: true, env: {}, seed: {} },
);
const custom = () => load('templates').map((t) => ({ ...t, nest: t.nest || 'Custom', custom: true, argv: t.command ? () => t.command.split(/\s+/).filter(Boolean) : null, seed: {} }));
const all = () => [...BUILTIN, ...custom()];
const get = (id) => all().find((t) => t.id === (id || 'node'));
module.exports = { all, get };
