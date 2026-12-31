<div align="center">

<a href="README.md"><img src="https://img.shields.io/badge/English-blue?style=for-the-badge" alt="English"></a> <a href="README.ar.md"><img src="https://img.shields.io/badge/%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-lightgrey?style=for-the-badge" alt="العربية"></a>

<img src="public/logo.png" width="96" alt="Onyx Orbit">

# Onyx Orbit (VPS)

A control panel for servers and bots, with every server isolated in Docker.

<p>
<img src="https://img.shields.io/badge/release-v0.6.0-blue?style=for-the-badge&logo=github" alt="release">
</p>

<p>
<img src="https://img.shields.io/badge/Node.js-%3E%3D18.15-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js">
<img src="https://img.shields.io/badge/JavaScript-ES2022-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript">
<img src="https://img.shields.io/badge/Docker-isolated-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker">
<img src="https://img.shields.io/badge/Caddy-HTTPS-1F88C0?style=for-the-badge&logo=caddy&logoColor=white" alt="Caddy">
<img src="https://img.shields.io/badge/Ubuntu-24.04-E95420?style=for-the-badge&logo=ubuntu&logoColor=white" alt="Ubuntu">
</p>

<img src="docs/dashboard.png" width="800" alt="Dashboard">

</div>

## Requirements

- Ubuntu 24.04 with root access
- A domain pointing to your server's IP
- Ports 80 and 443 open

## Installation

```bash
git clone https://github.com/ONYXORBIT/onyx-orbit-vps.git
cd onyx-orbit-vps
sudo bash install.sh
```

The script asks for your domain, installs Docker, Node.js and Caddy, and creates your admin account. Then open `https://your-domain`.

> [!NOTE]
> `install.sh` replaces `/etc/caddy/Caddyfile` and keeps a copy as `Caddyfile.before-orbit`. If you host other sites on the same server, check it afterwards.

## Updating

```bash
git clone https://github.com/ONYXORBIT/onyx-orbit-vps.git onyx-new
sudo bash onyx-new/update.sh
```

The current version is backed up to `/opt/onyx-orbit-backups`. If the new version does not start, the update is rolled back.

## Getting started

1. Sign in with your admin account.
2. Turn on 2FA from the **Security** page.
3. Go to `/admin`, create a server and pick a template.
4. Upload your files in **Files**, then press **Start** in **Console**.

## Screenshots

### Sign in
![Sign in](docs/login.png)

### Servers
![Servers](docs/dashboard.png)

### Console
![Console](docs/console.png)

### File manager
![File manager](docs/files.png)

### Admin dashboard
![Admin dashboard](docs/admin.png)

## Lost password or 2FA device

```bash
cd /opt/onyx-orbit && sudo node make-user.js
```

## Limitations

- Disk space per server is not strictly capped.
- Servers have internet access, so block them from `169.254.169.254` on cloud providers.
- Docker-published ports bypass `ufw`.
- Data is stored in JSON files, which suits a small number of users. Back up the `data` folder off the server.
- Anyone with the `users` permission can change regular users' passwords.

## Tests

```bash
docker build -t orbit-tools tools && docker pull node:22-alpine
sudo npm test
```

## Support

- Found a bug or have an idea? Open an [issue](../../issues).
- Like the project? Give it a ⭐.
