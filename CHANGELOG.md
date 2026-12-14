# Changelog

## 0.4.1 — 2026-12-14

*Fixed on 2026-12-14, after the release, in `install.ps1` only (the one-line install reads it from `main`, so the fix needs no new release): the first version read the `.sha256` file of a release as bytes and refused every download (`expected 48`). The uninstall change below is also in `install.ps1` on `main` only. The tag `v0.4.1` still holds the first `install.ps1`: do not pin to it. The workflow `installer` now installs each new release with `install.ps1` after it is made (job `verify-release`).*

A one-line install for PCs that block the .exe, and two fixes from a review of the code. No change for the web app: the protocol number stays 1, and `features` is the same.

- **A menu and an install in one line of PowerShell.** `install.ps1` is a tool that a person starts with one line, with no .exe: `irm https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/main/install.ps1 | iex`. It shows a menu that works with the keyboard: the arrow keys and Enter, or a number or a letter. The head of the menu says whether the bridge is installed and on, and a small spinner shows while it loads. **Exit** is a row of the menu, so the arrow keys reach it. Leaving the menu clears the screen. The menu is a plain numbered list in a small window, in a pipe, or with `-Plain`. The choices: install or update, check status, start, stop, check or install dependencies, the receipt settings, settings, logs, uninstall. Install and update download the bridge from GitHub; every other choice runs the setup program that is already installed (nothing is downloaded). For a script: `-Action status | start | stop | deps | deps-install | receipts | settings | logs | uninstall`, with `-SetupArgs "--backup on"` for more flags of the setup program and `-Yes` for `uninstall`. An install option (`-Sources`, `-Version`, ...) without `-Action` installs at once, without the menu. It is for a PC where Windows (Smart App Control, a company policy) blocks the unsigned installer. It downloads the zip of the latest release and compares its SHA-256, finds or downloads a portable Node.js, and runs the same setup program as the installer: install, the portable NAPS2, start. Install options: `-Version`, `-Sources`, `-NoNaps2`, `-NoStart`, `-NoAutostart`, `-From` (a zip or a folder, no download). The same choices come as environment variables for `| iex` (`JJJ_ACTION`, `JJJ_SETUP_ARGS`, `JJJ_YES`, `JJJ_SOURCES`, `JJJ_VERSION`, `JJJ_NO_NAPS2`, `JJJ_NO_START`, `JJJ_NO_AUTOSTART`).
- **Uninstall keeps the settings unless you say no.** In the menu, Enter at *Keep the settings and the logs?* now keeps them (before, Enter removed them). For a script, `-Action uninstall -Yes -KeepSettings` (or `JJJ_KEEP_SETTINGS=1`) keeps them; `-Yes` alone removes them, as before. The workflow `test` checks both.
- **Each release now has `jjj-scan-bridge-<version>.zip` and its `.sha256`**, made by the workflow `installer`. `install.ps1` needs them: it works from the first release that has them (0.4.1). An older release gives a clear message.
- The workflow `test` runs `install.ps1` on Windows: install, the actions status, stop and start, an update that keeps the settings, uninstall, a wrong `-Sources`, a wrong `-Action`, and an action without an install.
- **One scan at a time, for sure.** Two requests to start a scan that came at the same moment could both pass the busy check, because the bridge asks for the list of scanners before it makes the job. The second one now gets `409 busy`.
- **Fewer reads of the feeder sensor.** The status of the bridge and the status page read the sensor (a PowerShell run) at most once in 2 seconds. Before, each call read it. Auto Scan still reads it every `wait.checkMs`, so it sees paper at once. The bridge also reads `feeder-status.ps1` once, not at each read.
- **Tests.** The test for Manual Scan and `wait: "yes"` used a scanner that was done in 5 ms and failed when the scan ended before the second request. New tests for two scans at the same moment and for the sensor reads.

## 0.4.0 — 2026-12-12

Long receipts were cut at the bottom, and small ones had blank space. The cause is at scan time: with WIA, NAPS2 scans a
fixed page (Letter or A4). The web app can cut blank space off, but it cannot bring back a part that the scanner cut off.

- **The receipt settings.** *Check or install dependencies* (and `setup.cmd deps --install`, which the installer runs)
  now does this, and asks first in the menu:
  1. An Epson DS scanner that TWAIN lists: the bridge scans with TWAIN (Epson Scan 2). The user guide of the Epson DS
     scanners says not to use WIA.
  2. With it, the page is `215.9x393.7mm`, the longest receipt of the Epson DS-410.
  3. The NAPS2 profile **JJJ Receipts** with **Auto-crop** (NAPS2 8.5 or later): NAPS2 cuts each page to the paper.
     The setup writes it in the profiles file of NAPS2 (`Data\profiles.xml` of the portable NAPS2, else
     `%APPDATA%\NAPS2\profiles.xml`). Other profiles stay; the file before the first change stays beside it
     (`profiles.xml.before-jjj`). The options that the bridge sends (driver, scanner, paper source, dpi, colour, page
     size) still win over the profile.
  A page size or a profile that the admin set stays as it is. `setup.cmd receipts` does the receipt settings only.
- **The size on paper.** The status page and the log show the width and the length of each page in millimetres. A page
  as long as the page size is marked *may be cut*: measure the paper. The protocol does not change.
- **A scan without the profile.** When NAPS2 has no profile of the settings (a new portable NAPS2 has an empty `Data`
  folder), the bridge scans again without it and writes an error line in the log that says how to make it again.
- **The driver in the settings**: menu 7, item 6, or `setup.cmd settings --driver wia|twain`. The status page shows the
  page size and the profile.
- The sample pages of the simulated scanner say their resolution (100 dpi): the status page shows them as A4.
- Corrected: NAPS2 has no page size `auto`. The README said so before.

## 0.3.1 — 2026-12-11

- **A Windows installer.** `JJJ-Scan-Bridge-Setup.exe`, on the page of each release. Open it and follow the steps: the paper sources of the scanner, the portable NAPS2 (a check box), then Finish. It brings its own portable Node.js: the PC needs no Node.js before. One Windows user, no administrator rights.
- The installer uses the setup program: the same folder (`%LOCALAPPDATA%\JJJ Scan Bridge`), the same start at sign-in, the same settings. An update keeps the settings and the logs. Its output goes to `logs\installer.log`.
- The Start menu gets **JJJ Scan Bridge** with *Status page*, *Setup menu* and *Uninstall*. Windows Settings > Apps lists the bridge.
- A silent install for a script: `JJJ-Scan-Bridge-Setup.exe /VERYSILENT /SOURCES=feeder,duplex`.
- The workflow `installer.yml` builds the installer and tests it on Windows: install, update while the bridge is on, uninstall. A tag `v<version>`, or a release published on GitHub, gets the installer and its SHA-256.
- The installer has no code signature yet. Windows SmartScreen can show *Windows protected your PC*: select **More info**, then **Run anyway**.
- `setup.cmd` and the bridge did not change.

## 0.3.0 — 2026-12-11

From the feedback after the second test.

- **Auto Scan.** `POST /v1/scans` takes `wait: true`. The scan then waits (state `waiting`) until the feeder sensor says that paper is in, and scans the whole stack. A scanner whose sensor says nothing gets a scan try every 5 seconds; a try without a page keeps the wait on. `DELETE` ends the wait. No paper in `wait.minutes` (30) ends it with `wait_timeout`. A scan without `wait` is the Manual Scan of before.
- **`features`** in `GET /v1/status`: `wait` and `backup`. The web app offers Auto Scan only when the bridge lists `wait`. The protocol number stays 1.
- **Page size.** The settings `naps2.pageSize` (`--pagesize`) and `naps2.profile` (a NAPS2 profile, for example with Auto-crop, instead of `--noprofile`). Both are empty by default: the scan is the same as before until the admin sets them.
- **No winget.** `setup.cmd` offers a portable Node.js from nodejs.org (`setup/get-node.ps1`), and **Check or install dependencies** offers a portable NAPS2 from the NAPS2 releases on GitHub. Each download is checked with its SHA-256, and each program runs once before the setup says that it is ready. They go to `deps\` in the folder of the bridge. No administrator rights.
- **A copy of the scans on this PC** (`backup`, off at install). When on, each scan is copied to `<folder>\<YYYY-MM-DD>\`, and day folders older than `backup.keepDays` (30) are deleted.
- **Settings in the setup program** (menu 7, `setup.cmd settings`): the copy of the scans, the page size, the NAPS2 profile and the Auto Scan wait. A bridge that is on starts again with them.
- The status page shows Auto Scan, the copy of the scans, and a scan that waits for paper.
- The simulated scanner can show Auto Scan: `simulated.paperEveryMs`.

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
