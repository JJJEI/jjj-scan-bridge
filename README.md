# JJJ Scan Bridge

JJJ Scan Bridge is a small program for the PC that a scanner is connected to.
With it, the button **Scan from the scanner** in JJJ ERP starts the scanner and gets the pages.
A person does not save the scans to a folder first.

- It uses Node.js only. There are no packages to install.
- It is not a part of the JJJ ERP app. JJJ ERP holds the button; this repository holds the program for the PC.
- It started as a feature request in JJJ ERP. `CHANGELOG.md` has the versions.

## How it works

1. The bridge runs on the scanner PC, without a window. It listens on `http://127.0.0.1:47826`, on this PC only.
2. A person opens JJJ ERP in the browser of the same PC and selects **Scan from the scanner**.
3. The page asks the bridge for the scanners. The person selects the scanner, the paper source and the colour.
4. The bridge runs NAPS2 (`NAPS2.Console.exe`). NAPS2 talks to the scanner through WIA or TWAIN.
5. The page gets the pages from the bridge. The bridge then deletes them.
6. The page uploads the pages the usual way. The checks, the upload and the OCR are the same as for picked files.

The bridge never talks to the internet. It holds no password and no key. It never signs in to JJJ ERP.

## What the PC needs

- Windows 10 or 11.
- Node.js 20 or later. The setup program offers to install it.
- NAPS2 7 or later. The setup program offers to install it.
- The driver of the scanner from its maker (Epson DS-410: *Epson Scan 2*). You install this one yourself.
- Chrome or Edge.

## Install (the admin of the scanner PC)

1. Get the folder of the bridge: on GitHub, select **Code**, then **Download ZIP**. Unpack the zip file.
2. Double-click `setup.cmd`. A window with a menu opens.
3. If the window says that Node.js is not on the PC, type `Y`. Windows installs Node.js.
4. Type `1` and press Enter (**Install or update**).
5. Answer the question about the paper sources of the scanner. For an Epson DS-410, type `2` (a feeder only).
6. The setup then checks NAPS2 and the scanner. If it offers to install NAPS2, type `y`.
7. Read the lines. Each line starts with `[ OK ]`, `[ !! ]` (do something) or `[ -- ]` (a note).
8. Open `http://127.0.0.1:47826/` in the browser. Expect the status page with *The bridge is on and ready*.
9. Open JJJ ERP on the same PC. Open a record and select **Scan from the scanner**.
10. If the browser asks to connect to apps on this device, select **Allow**.

After the install, the bridge starts when the user signs in to Windows. No window stays open.
The install is for one Windows user and needs no administrator rights. Install it for each user who scans.

## The setup program

`setup.cmd` opens this menu. Type a number, then press Enter.

| Number | Name | What it does |
| --- | --- | --- |
| 1 | Install or update | Copies the program to the PC, saves the start at sign-in, and starts the bridge. An update keeps the settings and the logs. |
| 2 | Check status | Shows if the bridge is installed and on, its address, the start at sign-in, Node.js, NAPS2, the scanners and the last log line. |
| 3 | Check or install dependencies | Looks for Node.js, NAPS2 and the scanner. Offers to install NAPS2 with `winget`. Offers to change to the driver (WIA or TWAIN) that lists the scanner. |
| 4 | Check logs | Shows the last 40 lines of the log. Lines with an error are red. |
| 5 | Start or stop the bridge | Starts the bridge without a window, or stops it. |
| 6 | Uninstall | Stops the bridge, removes the start at sign-in and the program. You can keep the settings and the logs. |
| 0 | Exit | Closes the menu. The bridge stays on. |

To open the menu again after the install, open `setup.cmd` in the installed copy:
`%LOCALAPPDATA%\JJJ Scan Bridge\app\setup.cmd`.

For a script, each task has a word. The exit code is 0 when the task is done.

```
setup.cmd install [--sources feeder,duplex] [--no-start] [--no-autostart]
setup.cmd status            exit code 0: installed and on
setup.cmd deps [--install]  --install: install NAPS2 and save the corrections without a question
setup.cmd logs [--lines 40]
setup.cmd start | stop
setup.cmd uninstall --yes [--keep-settings]
```

### Where the installed bridge is

| Place | What it holds |
| --- | --- |
| `%LOCALAPPDATA%\JJJ Scan Bridge\app\` | The program. An update replaces this folder only. |
| `%LOCALAPPDATA%\JJJ Scan Bridge\config.json` | The settings. The file is there only after a setting changed. |
| `%LOCALAPPDATA%\JJJ Scan Bridge\logs\bridge.log` | The log. At 1 MB it becomes `bridge.log.1` and a new file starts. |
| Registry, `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, value `JJJ Scan Bridge` | The start at sign-in. |

### Update

1. Download the new version and unpack it.
2. Double-click `setup.cmd` in the new folder.
3. Type `1` (**Install or update**). The settings and the logs stay.

## The status page

Open `http://127.0.0.1:47826/` in the browser of the scanner PC. The page shows:

- if the bridge is on and ready, or what is wrong (no scanner, NAPS2 not found);
- the scanners, the paper in the feeder and the paper sources;
- the last 10 scans: the time, the scanner, the page count and the result;
- the last log lines, and where the log file and the settings file are.

The page loads again every 15 seconds. It never shows a scanned page.
If the page does not open, the bridge is off: open `setup.cmd` and select **Start the bridge**.
The scanner window of JJJ ERP has a link to this page.

## Settings

The defaults need no file. The setup program writes the settings it changes.
To change another one, edit `config.json` (see `config.example.json`), then stop and start the bridge.

| Setting | Default | Meaning |
| --- | --- | --- |
| `port` | `47826` | The port on this PC. The web app calls this port (`BRIDGE_URL` in its `src/lib/scanner.js`). Change both together. |
| `origins` | `["https://jjj-automations.base44.app"]` | The only web pages that may use the bridge. |
| `driver` | `naps2` | `naps2` for a real scanner. `simulated` sends sample pages. |
| `sources` | `feeder`, `duplex`, `glass` | The paper sources of the scanner. The web app offers only these. A sheet-fed scanner has no `glass`. |
| `keepMinutes` | `10` | Pages that the web app did not get are deleted after this time. |
| `maxPages` | `50` | A scan with more pages is refused. |
| `scanTimeoutSeconds` | `300` | A scan that takes longer is stopped. |
| `logFile` | empty | Another place for the log. Empty: the log folder of the installed bridge. |
| `logMaxBytes` | `1000000` | The size at which a new log file starts. |
| `naps2.command` | `C:\Program Files\NAPS2\NAPS2.Console.exe` | Where NAPS2's command-line program is. |
| `naps2.driver` | `wia` | The NAPS2 driver (`wia` or `twain`). |
| `naps2.device` | empty | The scanner to offer first. Empty: the first scanner that NAPS2 lists. |
| `naps2.dpi` | `300` | The resolution. |
| `naps2.output` | `page.jpg` | The file name NAPS2 gets. Each page is one picture in the folder of the scan. |
| `naps2.sources` | `feeder`, `duplex`, `glass` | The word NAPS2 takes for each paper source (`--source`). |
| `naps2.extraArgs` | none | More NAPS2 options, added at the end. |
| `paper.enabled` | `true` | Ask Windows (WIA) if paper is in the feeder. The window then shows a hint. It never blocks a scan. |

The bridge starts NAPS2 like this for one scan:

```
NAPS2.Console.exe -o <folder of the scan>\page.jpg --noprofile --driver wia --device "<scanner>" --source feeder --dpi 300 --bitdepth color --force
```

## Try it without a scanner

The simulated scanner sends two sample pages. Use it for a demonstration or a test.

1. Double-click `start-scan-bridge.cmd`, or run `node bin/scan-bridge.mjs --driver simulated`. This needs no install.
2. Open JJJ ERP on the same PC and select **Scan from the scanner**.
3. Expect the scanner *Simulated scanner*. Select **Scan**. Expect two sample pages in the record.

To see the window for a scanner with a feeder only, add `--sources feeder,duplex` to the command.

Use TEST records for this. Void the record after the test.

```
node bin/scan-bridge.mjs                 start the bridge in this window
node bin/scan-bridge.mjs devices         list the scanners that NAPS2 finds
node bin/scan-bridge.mjs version
```

Flags: `--config <file>`, `--port <number>`, `--origin <web address>` (can repeat; it replaces the list), `--driver naps2|simulated`, `--log <file>`, `--home <folder>` (the folder of an installed bridge).

## Confirm on the scanner PC

The tests run with a simulated scanner and a stand-in for NAPS2, on Windows and Linux (the GitHub workflow).
No test uses a real scanner. Do these checks on the scanner PC before the users get the button.
Tell the developers the result of each check.

The setup program:

1. Double-click `setup.cmd`. Expect the menu.
2. Select **Install or update**. Expect *The bridge is ON* and no window that stays open.
3. Select **Check or install dependencies**. Expect NAPS2 and the scanner by its name, with WIA or TWAIN.
4. Sign out of Windows and sign in again. Open `http://127.0.0.1:47826/`. Expect the status page.
5. Note if a window shows for a moment at sign-in.

The scanner (Epson DS-410: a feeder for both sides, no flatbed):

6. Scan 3 pages from the feeder. Expect 3 pages in the record, in the order of the stack.
7. Scan 2 sheets with **Feeder, both sides**. Expect 4 pages.
8. Start a scan with an empty feeder. Expect a message that says to put the paper in.
9. Read the hint below **Paper source**. Expect *Paper is in the feeder.* with paper, and *The feeder is empty.* without.
10. Note if the browser asks to connect to apps on this device, and that **Allow** is enough.
11. A scanner with a flatbed: scan 1 page from the flatbed. Expect 1 page.

When a check fails, change the setting. No code change is necessary.

| What you see | What to change |
| --- | --- |
| No scanner with WIA, but one with TWAIN | **Check or install dependencies** offers the change (`naps2.driver`) |
| NAPS2 does not accept the paper source | `naps2.sources` (the word NAPS2 takes for the feeder, both sides and the glass) |
| Only the last page arrives | `naps2.output` (for example `page.$(nnn).jpg`), or `page.pdf` for one PDF with all pages |
| The paper hint is wrong or slow | `paper.enabled`: `false` |
| The scan is too large or too slow | `naps2.dpi`: `200` |
| The web app offers a paper source that the scanner does not have | `sources` (**Install or update** asks for it) |

## Safety

- The bridge listens on `127.0.0.1` only. No other computer can reach it.
- Each scan request must come from a web page in `origins`. Another website cannot start a scan or read a page.
- The `Host` of each request must be this PC's own address.
- The status page and `/health` answer only a person or a program on this PC. A web page that loads them in the background gets nothing. The page has no script and cannot show in a frame.
- Pages stay in a temporary folder of Windows. The bridge deletes them at pickup, after `keepMinutes`, and when it stops.
- A bridge that was stopped by force deletes its old scan folders at its next start.
- The log and the status page show the time, the scanner and the page count of each scan. They never show a page.
- The setup program stops only a process that answers as the bridge. It never stops another program on the port.
- Do not add an address to `origins` that you do not own.

## The protocol (version 1)

JJJ ERP speaks this protocol (`src/lib/scanner.js` in its repository). Every call needs an `Origin` from `origins`.

| Call | Answer |
| --- | --- |
| `GET /v1/status` | `{ ok, name, version, protocol, driver, devices, default_device, sources, colors, paper, busy, jobs }` |
| `POST /v1/scans` with `{ device, source, color }` | `201 { ok, id, state: "scanning" }`; `409` while another scan runs |
| `GET /v1/scans/:id` | `{ ok, id, state, pages: [{ n, name, type, size }], code, error }`; `state` is `scanning`, `done`, `failed` or `cancelled` |
| `GET /v1/scans/:id/pages/:n` | The bytes of page `n` |
| `DELETE /v1/scans/:id` | Stops the scan when it runs, and deletes its pages |

An error is `{ ok: false, code, error }`. `error` is a sentence for the person. The codes are `no_scanner`, `no_pages`, `too_many_pages`, `busy`, `naps2_missing`, `scan_failed`, `timeout`, `cancelled`, `origin_refused`, `host_refused`, `bad_request` and `not_found`.

For this PC only, without an `Origin`:

| Call | Answer |
| --- | --- |
| `GET /` | The status page (HTML) |
| `GET /health` | `{ ok, name, version, protocol, pid, port, driver, started_at, home, config_file, log_file }`. The setup program reads it. |

## For developers

### Files

- `bin/scan-bridge.mjs` — the command line of the bridge.
- `core/server.mjs` — the web server, the scans and the safety checks.
- `core/page.mjs` — the status page. `core/log.mjs` — the log.
- `core/naps2.mjs` — the NAPS2 driver. `core/simulated.mjs` — the simulated scanner.
- `core/config.mjs` — the settings, the version and the protocol number.
- `setup.cmd` — finds Node.js, then opens `setup/setup.mjs` (the menu). `setup/lib.mjs` — the work of the setup.
- `scripts/feeder-status.ps1` — asks WIA if paper is in the feeder. It changes nothing.
- `fixtures/` — the two sample pages of the simulated scanner.

### Tests

```
npm test                  the server, the log, the NAPS2 driver against a stand-in, the setup program
npm run test:installed    one whole life of an installed bridge, through setup.cmd (the workflow runs it)
```

- The workflow `.github/workflows/test.yml` runs both on Windows and Linux for each push and pull request.
- Do not run `npm run test:installed` on a PC that has the bridge installed. It uses the real start at sign-in.
- A new scanner driver: add a file beside `core/naps2.mjs` with `devices()`, `paper()`, `check()` and `scan()`, and name it in `driverOf` (`core/server.mjs`).

### The contract with JJJ ERP

JJJ ERP (`JJJEI/JJJEI-AUTOMATION`) holds the other side: `src/lib/scanner.js` and `src/lib/ScannerButton.jsx`.

- The two sides agree on the port (`47826`), the protocol number (`1`), the paper sources, the colours and the sentences of the errors.
- JJJ ERP tests its side against a stand-in: `tests/fixtures/scan-bridge/standin.mjs` in its repository.
- A change that an old web app or an old bridge cannot read needs a new protocol number. Change `PROTOCOL` in `core/config.mjs`, `BRIDGE_PROTOCOL` in the web app, and the stand-in together. The web app then tells the user to update the bridge.
- A new field in an answer needs no new number.

### A new version

1. Change `version` in `package.json` and `VERSION` in `core/config.mjs`. A test fails when they differ.
2. Add the version to `CHANGELOG.md`.
3. Merge to `main` after the workflow is green.
4. Make the zip file for the admins: `npm run zip`, or **Code → Download ZIP** on GitHub.

`setup.cmd` and `start-scan-bridge.cmd` must keep Windows line ends (CRLF). `.gitattributes` and a test keep them.

## Not done — to confirm

- A system tray icon. The status page and **Check status** show the same facts today.
- A Windows service for all users of a PC. Today the install is for each Windows user.
- An installer file (`.msi` or `.exe`) and a code signature.
- Other scanner drivers than NAPS2.

## Licence

MIT. See `LICENSE`. The installed copy of the bridge includes `LICENSE`.
