<div align="center">

<img src="docs/media/banner.png" alt="Onyx Orbit" width="100%">

<p>
<a href="README.md"><img src="https://img.shields.io/badge/English-111827?style=for-the-badge" alt="English"></a>
<a href="README.ar.md"><img src="https://img.shields.io/badge/%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-2563eb?style=for-the-badge" alt="العربية"></a>
</p>

<p>
<img src="https://img.shields.io/badge/version-0.12.0-7c3aed" alt="Version 0.12.0">
<img src="https://img.shields.io/badge/status-beta-f59e0b" alt="Beta">
<img src="https://img.shields.io/badge/Ubuntu-24.04-E95420?logo=ubuntu&logoColor=white" alt="Ubuntu 24.04">
<img src="https://img.shields.io/badge/Docker-powered-2496ED?logo=docker&logoColor=white" alt="Docker">
<img src="https://img.shields.io/badge/license-MIT-10b981" alt="MIT license">
</p>

### A modern, self-hosted panel for running game servers and bots on Docker

Create a server in seconds, manage its files and console from the browser, and give every user a clean dashboard of their own.

[**Download**](../../releases) · [**Install**](#-quick-start) · [**Features**](#-features) · [**Report a bug**](../../issues)

</div>

---

## ✨ Features

| | |
|---|---|
| 🖥️ **Servers**<br>Node.js, Python and Minecraft templates, live console, schedules, databases, SFTP and clone. | 📁 **Files**<br>Code highlighting, drag and drop, search inside files and a recycle bin. |
| 💾 **Backups**<br>Encrypted backups with a “Test restore” button and a daily copy of panel data. | 🌐 **Nodes** *(experimental)*<br>Run servers on more than one VPS, move them between nodes and pick the best node automatically. |
| 🔐 **Security**<br>Two-step verification, passkeys, CAPTCHA, roles and permissions. | 🔑 **Sign in**<br>Discord, Google and GitHub. |
| 📊 **Monitoring**<br>CPU, memory and network charts, alerts and webhooks. | 🎨 **Your style**<br>Themes, logo, avatars, and an Arabic or English interface. |

## 📸 Screenshots

| Servers | Admin dashboard |
|---|---|
| <img src="docs/media/servers.png" alt="Servers page"> | <img src="docs/media/dashboard.png" alt="Admin dashboard"> |
| **Sign-in providers** | **Profile** |
| <img src="docs/media/oauth.png" alt="OAuth settings"> | <img src="docs/media/profile.png" alt="Profile page"> |

## 🚀 Quick start

You need a VPS running **Ubuntu 24.04**. Download the latest zip from [Releases](../../releases), then run:

```bash
unzip onyx-orbit-v0.12.0.zip && sudo bash vps/install.sh
```

## 🔄 Update

Open **Admin → Software update** and upload the new zip, or use the terminal:

```bash
unzip onyx-orbit-v0.12.0.zip -d onyx-new && sudo bash onyx-new/vps/update.sh
```

## ⚠️ Before you rely on it

- This is a **beta**. Test on a spare VPS first and back up the `data` folder.
- Keep a copy of `data/backup.key` off the server. Encrypted backups cannot be restored without it.
- After updating, reconnect each node with a new join command.
- Node features, moving servers and `quota.sh` are experimental.
- Servers on extra nodes are managed by admins only.

## 🤝 Contributing

Ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) and [SECURITY.md](SECURITY.md).

<div align="center">

Released under the [MIT License](LICENSE) · Made by **ONYXORBIT**

⭐ If you like Onyx Orbit, give it a star.

</div>
