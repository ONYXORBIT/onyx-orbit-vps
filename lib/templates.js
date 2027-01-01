const fs = require('fs'), path = require('path');
const { load } = require('../db');
const sh = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
const script = (lang) => (s) => ['sh', '-c', sh('startup.sh') + sh(`startup-${lang}.sh`), './' + s.file];

// [key, title, help, type]
const GIT_VARS = [
  ['GIT_ADDRESS', 'Git repo address', 'Repository to clone, like https://github.com/user/repo', 'url'],
  ['BRANCH', 'Install branch', 'Empty means the default branch.'],
  ['USER_UPLOAD', 'User uploaded files', 'Skip Git and run only the files you uploaded.', 'switch'],
  ['AUTO_UPDATE', 'Auto update', 'Pull the latest commits on every start.', 'switch'],
  ['GIT_USERNAME', 'Git username', 'Only for private repositories.'],
  ['GIT_TOKEN', 'Git access token', 'Personal access token. It is never shown again.', 'secret'],
];
const NODE_VARS = [...GIT_VARS,
  ['NODE_PACKAGES', 'Additional node packages', 'Installed on start. Separate with spaces.'],
  ['UNNODE_PACKAGES', 'Uninstall node packages', 'Removed on start. Separate with spaces.'],
  ['NODE_ARGS', 'Additional arguments', 'Options passed to Node, like --max-old-space-size=256'],
];
const PY_VARS = [...GIT_VARS,
  ['PY_PACKAGES', 'Additional Python packages', 'Installed on start. Separate with spaces.'],
  ['PY_UNPACKAGES', 'Uninstall Python packages', 'Removed on start. Separate with spaces.'],
  ['PY_ARGS', 'Additional arguments', 'Options passed to Python.'],
];
const BUILTIN = [
  { id: 'node', name: 'Node.js bot', image: 'node:22-alpine', dataDir: '/app', env: {}, startFile: 'index.js', ext: /\.((c|m)?js|ts)$/,
    images: [['node:22-alpine', 'Node.js 22'], ['node:25-bookworm', 'Node.js 25'], ['node:24-bookworm', 'Node.js 24'], ['node:20-bookworm', 'Node.js 20']],
    vars: NODE_VARS, command: (f) => `npm install; node ${f}`, argv: script('node'),
    seed: { 'index.js': "console.log('Server is running');\nprocess.stdin.on('data', (d) => console.log('You typed: ' + String(d).trim()));\nsetInterval(() => console.log(new Date().toISOString()), 10000);\n" } },
  { id: 'python', name: 'Python bot', image: 'python:3.12-alpine', dataDir: '/app', env: {}, startFile: 'main.py', ext: /\.py$/,
    images: [['python:3.12-alpine', 'Python 3.12'], ['python:3.13-bookworm', 'Python 3.13'], ['python:3.11-bookworm', 'Python 3.11']],
    vars: PY_VARS, command: (f) => `pip install -r requirements.txt; python ${f}`, argv: script('python'),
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
