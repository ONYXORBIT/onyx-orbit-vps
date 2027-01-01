# Onyx Orbit v0.8.0

A hosting panel for running servers and bots on Docker.

## What's New
- **Nodes:** Run servers across multiple VPS machines, with a console, text files, and backups.
- **SQLite database** replaces JSON files, and existing data is migrated automatically.
- **Security:** Weak passwords are rejected, passwords are hidden in the terminal, and 169.254.169.254 is blocked.
- **Install alongside nginx** without replacing your configuration.
- **Update from the panel** by uploading a zip file.
- Admins can view users' servers, plus profile pictures.
- The sidebar and page now stay in place, with more generous spacing.

## Installation (Ubuntu 24.04)
    unzip onyx-orbit-v0.8.0.zip && sudo bash vps/install.sh

## Updating
    unzip onyx-orbit-v0.8.0.zip -d onyx-new && sudo bash onyx-new/vps/update.sh

## Notes
- Beta release: still needs full testing on a real VPS. Back up the data folder first.
- Node servers are admin-only and don't yet support file uploads/downloads, metrics, databases, or SFTP.
- After updating, generate a new pairing command for each Node.
