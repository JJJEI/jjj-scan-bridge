# Changelog

## 0.2.0 — 2026-12-09

From the feedback after the first test.

- **A setup program.** `setup.cmd` opens a menu: Install or update, Check status, Check or install dependencies, Check logs, Start or stop the bridge, Uninstall. Each task also has a word for a script (`setup.cmd install`, `status`, `deps`, `logs`, `start`, `stop`, `uninstall --yes`).
- **The bridge runs without a window** and starts when the user signs in to Windows. The install is for one Windows user and needs no administrator rights.
- **Dependencies.** The setup offers to install Node.js and NAPS2 with `winget`. It finds NAPS2 in its usual folders. It lists the scanners with WIA and with TWAIN, and offers the driver that lists the scanner.
- **A status page** at `http://127.0.0.1:47826/`: on or off, the scanners, the last scans, the log lines. Before, the address showed one line of text.
- **A log file** with the date and the time, in the folder of the installed bridge. One older file is kept.
- **The paper sources of the scanner** (the setting `sources`, the flag `--sources`). A sheet-fed scanner (Epson DS-410) has no flatbed: the web app then offers no Flatbed.
- `GET /health` for the setup program. The status page and `/health` answer only a person or a program on this PC.
- A bridge that was stopped by force deletes its old scan folders at its next start.
- A settings file that Notepad saved with a mark (BOM) at its start is read correctly.
- The protocol number stays 1.

## 0.1.0 — 2026-12-08

- The first version, in the JJJ ERP repository (`apps/scan-bridge`): the server on `127.0.0.1:47826`, the NAPS2 driver, the simulated scanner, protocol 1.
