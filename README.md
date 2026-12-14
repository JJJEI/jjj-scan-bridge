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

- Windows 10 or 11 (64-bit).
- Node.js 20 or later. The installer brings a portable copy. Without the installer, `setup.cmd` offers a portable copy from nodejs.org.
- NAPS2 7 or later (8.5 or later for Auto-crop, which the receipt settings use). The setup program offers a portable copy from GitHub.
- The driver of the scanner from its maker (Epson DS-410: *Epson Scan 2*). You install this one yourself.
- Chrome or Edge.

## Install with the installer (the easiest way)

The admin of the scanner PC does these steps. The installer needs no administrator rights.

1. Install the driver of the scanner from its maker (Epson DS-410: *Epson Scan 2*). Connect the scanner.
2. Download the installer: [JJJ-Scan-Bridge-Setup.exe](https://github.com/JJJEI/jjj-scan-bridge/releases/latest/download/JJJ-Scan-Bridge-Setup.exe). The [Releases](https://github.com/JJJEI/jjj-scan-bridge/releases) page has each version.
3. Open the file. If Windows shows *Windows protected your PC*, select **More info**, then **Run anyway**. The installer has no code signature yet. If Windows *Smart App Control* blocks it with no **Run anyway**, use *One line of PowerShell* below.
4. Select **Next**. Select the paper sources of the scanner. For an Epson DS-410, select *A feeder only*.
5. Keep the check box *Download the portable NAPS2* on. Select **Install**.
6. On the last page, read the notes. Keep *Open the status page* on and select **Finish**.
7. Expect the status page with *The bridge is on and ready*. Its address is `http://127.0.0.1:47826/`.
8. Open JJJ ERP on the same PC. Open a record and select **Scan from the scanner**.
9. If the browser asks to connect to apps on this device, select **Allow**.

The installer:

- Puts the bridge in `%LOCALAPPDATA%\JJJ Scan Bridge`, with a portable Node.js. The PC needs no Node.js before.
- Saves the start at sign-in and starts the bridge. No window stays open.
- Adds **JJJ Scan Bridge** to the Start menu: *Status page*, *Setup menu* (the menu below) and *Uninstall*.
- Writes what it did to `%LOCALAPPDATA%\JJJ Scan Bridge\logs\installer.log`.

To update, download and open the installer of the new version. The settings and the logs stay.
To uninstall, use Windows **Settings > Apps > Installed apps > JJJ Scan Bridge > Uninstall**, or the Start menu. The uninstaller asks if you want to keep the settings and the logs.

For a script (one PC or many), the installer runs without a window:

```
JJJ-Scan-Bridge-Setup.exe /VERYSILENT /SOURCES=feeder,duplex
```

- `/SOURCES=feeder,duplex,glass` (a feeder and a flatbed), `feeder,duplex` (a feeder only) or `glass` (a flatbed only). Without it, the setting stays as it is.
- `/MERGETASKS="!naps2"`: do not download the portable NAPS2.
- `/LOG=<file>`: the log of the installer itself.
- `unins000.exe /VERYSILENT` in the folder of the bridge uninstalls it, with the settings.

## One line of PowerShell: a menu to install and manage the bridge

This is a tool for the PC of the scanner. One line opens a menu that you use with the keyboard: install or update the bridge, check its status, start or stop it, check or install the dependencies, change the settings, read the logs, uninstall. It needs no .exe, so it works where Windows blocks the installer (*Smart App Control*, a company policy). It does the same work as the installer and as `setup.cmd`: the same folder, the same settings, the same start at sign-in. It needs no administrator rights.

1. Install the driver of the scanner from its maker, as for the installer.
2. Open **PowerShell** (Start, type `powershell`). Copy this line, paste it, and press Enter:

```
irm https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/main/install.ps1 | iex
```

3. A menu opens. The top line says if the bridge is installed and on. Move with the **Up** and **Down** arrow keys and press **Enter**, or press a number or a letter to go straight to a choice. Choose **Install or update** (`1`). Read the lines. Expect *Done. JJJ Scan Bridge is installed.* Press a key to go back to the menu. Choose **Exit** (the last row) or press **Esc** to leave: the screen is cleared. A small spinner shows while the menu checks the bridge.
4. Choose **Check status** (`2`), or open `http://127.0.0.1:47826/`: the status page says *The bridge is on and ready*.

From a Command Prompt (cmd), use: `powershell -NoProfile -Command "irm https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/main/install.ps1 | iex"`.

The menu:

| Choice | What it does | Needs the bridge installed |
| --- | --- | --- |
| 1 Install or update | Downloads the latest release, checks its SHA-256, installs it, gets the portable NAPS2 and the receipt settings, starts the bridge. An update keeps the settings and the logs. | No |
| 2 Check status | Installed or not, on or off, the start at sign-in, Node.js, NAPS2, the scanners. | Yes |
| 3 Start, 4 Stop | Starts or stops the bridge. | Yes |
| 5 Check dependencies | Looks for Node.js, NAPS2 and the scanner. | Yes |
| 6 Install or repair dependencies | Downloads the portable NAPS2 (SHA-256 checked) and saves the receipt settings. | Yes |
| 7 Receipt settings only | TWAIN for an Epson DS scanner, a receipt-long page, Auto-crop. | Yes |
| 8 Show or change the settings | Shows the settings. To change them, run the action `settings` with flags (`-SetupArgs`, below), or open `setup.cmd` in the folder of the bridge and choose **Settings**. | Yes |
| 9 Check logs | The last lines of the log. | Yes |
| U Uninstall | Asks, then removes the bridge. The second question keeps the settings and the logs: press Enter to keep them, or type `n` to remove them too. | Yes |

Every choice but 1 runs the setup program that the install put on the PC. It downloads nothing. A choice that needs the bridge says so when it is not installed.

For a script, name the action and the menu does not open:

```
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/main/install.ps1))) -Action status
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/main/install.ps1))) -Action stop
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/main/install.ps1))) -Action settings -SetupArgs "--backup on --keep-days 30"
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/main/install.ps1))) -Action uninstall -Yes -KeepSettings
```

`| iex` cannot take parameters, so a script block is used. The exit code of the action comes back when the script runs as a file (`-File install.ps1`): for `status`, 0 means installed and on.

| Option | What it does | Environment variable |
| --- | --- | --- |
| `-Action <name>` | `menu`, `install`, `status`, `start`, `stop`, `deps`, `deps-install`, `receipts`, `settings`, `logs`, `uninstall`. Without it: the menu, unless an install option is given. | `JJJ_ACTION` |
| `-SetupArgs "<flags>"` | More flags for the setup program, for example `--lines 100` for `logs`, or the settings for `settings`. The list is in *The setup program*. | `JJJ_SETUP_ARGS` |
| `-Plain` | The menu as a numbered list (type a number, press Enter), not with the arrow keys. A small window (less than 76 columns or 26 lines), a pipe and a run without a console get the list too. | `JJJ_PLAIN=1` |
| `-Yes` | `uninstall`: do not ask. Without it, a script gets an error, not a question. `-Yes` alone removes the settings and the logs too. | `JJJ_YES=1` |
| `-KeepSettings` | `uninstall -Yes`: keep the settings and the logs (`config.json`, `logs`). A later install uses them again. | `JJJ_KEEP_SETTINGS=1` |
| `-Version 0.4.1` | Install this release, not the latest. | `JJJ_VERSION` |
| `-Sources feeder,duplex` | Install: the paper sources of the scanner (a feeder only). Without it, the setting stays as it is. | `JJJ_SOURCES` |
| `-NoNaps2` | Install: do not download the portable NAPS2. | `JJJ_NO_NAPS2=1` |
| `-NoStart` | Install: do not start the bridge. | `JJJ_NO_START=1` |
| `-NoAutostart` | Install: do not save the start at sign-in. | `JJJ_NO_AUTOSTART=1` |
| `-From <zip or folder>` | Install from a zip or a folder on this PC: no download (an offline PC, a test). | — |
| `-Ref main` | Install a branch or tag of the repository. **No SHA-256 check**: use it to test a change only. | — |

An install option (`-Version`, `-Sources`, `-NoNaps2`, `-NoStart`, `-NoAutostart`, `-From`, `-Ref`) without `-Action` installs at once, without the menu. So does a run with no console (input from a file or a pipe).

What the menu changes, and what it keeps:

- **Install or update** keeps `config.json` and the logs. It stops the bridge, replaces the `app` folder, and starts the bridge again. Bad JSON in `config.json` stops the install before a file changes. `-Sources` changes only the paper sources.
- **Uninstall** asks twice. Enter at the second question keeps the settings and the logs. Only `n`, or `-Yes` without `-KeepSettings`, removes them.
- It writes only in `%LOCALAPPDATA%\JJJ Scan Bridge`, the start at sign-in of this user (`HKCU\...\Run`) and a temporary folder that it deletes.
- It needs no npm packages and no administrator rights. Node.js and NAPS2 are portable copies in the `deps` folder (SHA-256 checked), or a Node.js 20 or later that the PC already has.

About trust: a line that runs a script from the internet trusts that script. Read [install.ps1](install.ps1) first: it is short. To pin it to one version, use the address of a commit or of a tag after `v0.4.1`, for example `https://raw.githubusercontent.com/JJJEI/jjj-scan-bridge/<commit>/install.ps1`. Do not pin to the tag `v0.4.1`: its `install.ps1` refuses every download in Windows PowerShell 5.1. The install uses only a zip whose SHA-256 matches the one that the same release lists.

Windows Smart App Control checks scripts too. This way is not tested with it on. If Windows blocks the line, or the paper hint says *Not known* (the feeder check uses a PowerShell script that Windows can limit), tell us in an issue, with the message.

## Install with setup.cmd (without the installer)

1. Get the folder of the bridge: on GitHub, select **Code**, then **Download ZIP**. Unpack the zip file.
2. Double-click `setup.cmd`. A window with a menu opens.
3. If the window says that the PC has no Node.js 20 or later, type `Y`. The setup downloads a portable Node.js into the folder of the bridge. It checks the SHA-256 of the download and runs the new `node.exe` once.
4. Type `1` and press Enter (**Install or update**).
5. Answer the question about the paper sources of the scanner. For an Epson DS-410, type `2` (a feeder only).
6. The setup then checks NAPS2 and the scanner. If it offers to download the portable NAPS2, type `y`. It checks the SHA-256 and that NAPS2 runs, then saves its place in the settings.
7. Read the lines. Each line starts with `[ OK ]`, `[ !! ]` (do something) or `[ -- ]` (a note).
8. Open `http://127.0.0.1:47826/` in the browser. Expect the status page with *The bridge is on and ready*.
9. Open JJJ ERP on the same PC. Open a record and select **Scan from the scanner**.
10. If the browser asks to connect to apps on this device, select **Allow**.

After the install, the bridge starts when the user signs in to Windows. No window stays open.
The install is for one Windows user and needs no administrator rights. Install it for each user who scans.
The setup does not use `winget`. A step is done only when its check passes: the setup says *ready* only after the program ran.

## The setup program

`setup.cmd` opens this menu. Type a number, then press Enter.

| Number | Name | What it does |
| --- | --- | --- |
| 1 | Install or update | Copies the program to the PC, saves the start at sign-in, and starts the bridge. An update keeps the settings and the logs. |
| 2 | Check status | Shows if the bridge is installed and on, its address, the start at sign-in, Node.js, NAPS2, the scanners and the last log line. |
| 3 | Check or install dependencies | Looks for Node.js, NAPS2 and the scanner. Offers to download a portable NAPS2 (SHA-256 checked, run once before it is used). Offers to change to the driver (WIA or TWAIN) that lists the scanner. Offers the receipt settings (see *Long and small receipts*). |
| 4 | Check logs | Shows the last 40 lines of the log. Lines with an error are red. |
| 5 | Start or stop the bridge | Starts the bridge without a window, or stops it. |
| 6 | Uninstall | Stops the bridge, removes the start at sign-in, the program and the portable copies. You can keep the settings and the logs. |
| 7 | Settings | The copy of the scans on this PC (on or off, the folder, the days), the page size and the profile for NAPS2, how long Auto Scan waits, the scanner driver (WIA or TWAIN). A bridge that is on starts again with the new settings. |
| 0 | Exit | Closes the menu. The bridge stays on. |

To open the menu again after the install, select **Start > JJJ Scan Bridge > Setup menu** (after the installer), or open `setup.cmd` in the installed copy:
`%LOCALAPPDATA%\JJJ Scan Bridge\app\setup.cmd`.

For a script, each task has a word. The exit code is 0 when the task is done.

```
setup.cmd install [--sources feeder,duplex] [--no-start] [--no-autostart]
setup.cmd status            exit code 0: installed and on
setup.cmd deps [--install]  --install: download the portable NAPS2 and save the corrections without a question,
                            the receipt settings included
setup.cmd receipts          the receipt settings only (see Long and small receipts)
setup.cmd settings [--backup on|off] [--backup-folder <folder>] [--keep-days 30] [--page-size <size>|none] [--profile <name>|none]
                   [--driver wia|twain] [--wait-minutes 30]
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
| `%LOCALAPPDATA%\JJJ Scan Bridge\deps\node\` | The portable Node.js, from the installer or from `setup.cmd`. An update keeps it (the installer puts its own version). |
| `%LOCALAPPDATA%\JJJ Scan Bridge\deps\naps2\` | The portable NAPS2, when the setup downloaded it. An update keeps it. |
| `%LOCALAPPDATA%\JJJ Scan Bridge\unins000.exe`, `status-page.url` | The uninstaller and the link of the Start menu, after the installer. |
| Registry, `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, value `JJJ Scan Bridge` | The start at sign-in. |

### Update

With the installer: download and open the installer of the new version (*Install with the installer*, steps 2 to 7).

With `setup.cmd`: the installed copy cannot update itself. Its `setup.cmd` refuses with *This is the installed copy*. Always start the update from the folder of the new version.

1. On GitHub, select **Code**, then **Download ZIP**. Unpack the zip file to a new folder, for example your Downloads folder.
2. Double-click `setup.cmd` in that new folder.
3. Type `1` (**Install or update**). The settings, the logs and the portable Node.js and NAPS2 stay.
4. Type `2` (**Check status**). Expect *Installed: version* with the new version number, and *Bridge: ON*.
5. Open `http://127.0.0.1:47826/`. Expect the new version at the top of the status page.
6. In JJJ ERP, close the window **Scan from the scanner** and open it again. The web app reads the abilities of the bridge each time the window opens.

Auto Scan needs version 0.3.0 or later. With an older bridge, the window in JJJ ERP shows Manual Scan only, with a note that gives these steps.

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
| `naps2.driver` | `wia` | The NAPS2 driver (`wia` or `twain`). The receipt settings use `twain` for an Epson DS scanner. |
| `naps2.device` | empty | The scanner to offer first. Empty: the first scanner that NAPS2 lists. |
| `naps2.dpi` | `300` | The resolution. |
| `naps2.output` | `page.jpg` | The file name NAPS2 gets. Each page is one picture in the folder of the scan. |
| `naps2.sources` | `feeder`, `duplex`, `glass` | The word NAPS2 takes for each paper source (`--source`). |
| `naps2.pageSize` | empty | The page size NAPS2 gives the scanner (`--pagesize`): `a4`, `letter`, `legal`, or width x length, for example `215.9x393.7mm` or `8.5x14in`. Empty: no option. The receipt settings use `215.9x393.7mm` for an Epson DS scanner. |
| `naps2.profile` | empty | A NAPS2 profile name (`--profile`) instead of `--noprofile`. The receipt settings make and use **JJJ Receipts** (Auto-crop, NAPS2 8.5 or later). The options of the bridge win over the same settings of the profile. |
| `naps2.extraArgs` | none | More NAPS2 options, added at the end. |
| `paper.enabled` | `true` | Ask Windows (WIA) if paper is in the feeder. The window then shows a hint, and Auto Scan waits for it. It never blocks a Manual Scan. |
| `wait.minutes` | `30` | Auto Scan: how long a scan waits for paper. Then the wait ends (`wait_timeout`). |
| `wait.checkMs` | `1000` | Auto Scan: how often the bridge reads the feeder sensor. |
| `wait.settleMs` | `1500` | Auto Scan: the time between *paper is in* and the scan, so that the person can put the whole stack in. |
| `wait.tryEverySeconds` | `5` | Auto Scan on a scanner whose sensor says nothing: the bridge tries a scan this often. A try without a page keeps the wait on. |
| `backup.enabled` | `false` | Keep a copy of each scan on this PC. |
| `backup.folder` | empty | The folder of the copies (a full path). Each day has a folder `YYYY-MM-DD`. |
| `backup.keepDays` | `30` | Day folders older than this are deleted. Other files in the folder are never touched. |

The bridge starts NAPS2 like this for one scan:

```
NAPS2.Console.exe -o <folder of the scan>\page.jpg --noprofile --driver wia --device "<scanner>" --source feeder --dpi 300 --bitdepth color --force
```

With the receipt settings (an Epson DS scanner):

```
NAPS2.Console.exe -o <folder of the scan>\page.jpg --profile "JJJ Receipts" --driver twain --device "EPSON DS-410" --source feeder --dpi 300 --bitdepth color --pagesize 215.9x393.7mm --force
```

## Manual Scan and Auto Scan

JJJ ERP offers two triggers in its scanner window.

- **Manual Scan**: the scan starts when the person selects **Scan**. This is the scan of version 0.2.0.
- **Auto Scan**: the bridge waits until paper is in the feeder, then scans the whole stack. In Batch upload, the web app then waits again, so each stack fed becomes one record, until the person selects **Stop**.

Auto Scan reads the feeder sensor through WIA (`paper`). A scanner whose sensor says nothing gets a scan try every `wait.tryEverySeconds`. The hint of the window and the status page read the sensor at most once in 2 seconds; Auto Scan reads it every `wait.checkMs`. The web app offers Auto Scan only when the status of the bridge lists the feature `wait`.

## Long and small receipts

The scanner decides the size of each page, before JJJ ERP gets it. With WIA, NAPS2 scans a fixed page (Letter or A4):

- A receipt longer than the page is cut at the bottom. JJJ ERP cannot bring the cut part back.
- A receipt shorter than the page gets blank space. JJJ ERP can cut plain borders off (*Cut off the blank space*).

The receipt settings scan the whole receipt at its own size. **Check or install dependencies** offers them (the
installer and `setup.cmd deps --install` do them without a question; `setup.cmd receipts` does only them):

1. An Epson DS scanner that TWAIN lists: the bridge scans with TWAIN (Epson Scan 2). The user guide of the Epson DS
   scanners says not to use WIA.
2. The page is `215.9x393.7mm`, the longest receipt of the Epson DS-410 (width 215.9 mm, length 393.7 mm).
3. The NAPS2 profile **JJJ Receipts** has **Auto-crop** (NAPS2 8.5 or later). NAPS2 cuts each page to the paper, so a
   short receipt gets no blank space.

A page size or a profile that you set yourself stays as it is. Close the NAPS2 window before the setup changes the
profile: an open NAPS2 window can save its own list over it.

To check a scan, open the status page (`http://127.0.0.1:47826/`). **Last scans** shows the size on paper of each page,
width x length in millimetres. Measure the receipt and compare. A page as long as the page size is marked **may be
cut**: the paper can be longer. Set a longer page size (**Settings**, **Page size**), for example `215.9x600mm`. Epson
lists long paper up to 3048 mm for one side at 300 dpi or less: confirm a longer length on your scanner.

## Try it without a scanner

The simulated scanner sends two sample pages. Use it for a demonstration or a test.

1. Double-click `start-scan-bridge.cmd`, or run `node bin/scan-bridge.mjs --driver simulated`. This needs no install.
2. Open JJJ ERP on the same PC and select **Scan from the scanner**.
3. Expect the scanner *Simulated scanner*. Select **Scan**. Expect two sample pages in the record.

To see the window for a scanner with a feeder only, add `--sources feeder,duplex` to the command.
To try Auto Scan, set `"simulated": { "paperEveryMs": 4000 }` in `config.json`: the feeder is empty after each scan and has paper again 4 seconds later.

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

Auto Scan, the page size and the copy (version 0.3.0):

12. Select **Auto Scan** with an empty feeder. Put a stack in. Expect the scan to start by itself, after about 2 seconds.
13. In Batch upload, feed 3 stacks one after the other. Expect 3 records. Select **Stop**. Expect the wait to end.
14. Note if the status page says *Not known* for the paper. Auto Scan then tries a scan every 5 seconds: note if the scanner makes a noise at each try.
15. Scan a long receipt and a small one. Note the blank space and the size on paper on the status page.
16. Turn on **Copy of the scans** (**Settings**). Scan. Expect the pages in the folder, in a folder with today's date.
17. Download the portable NAPS2 (**Check or install dependencies**). Note the name of the zip file it says.

The receipt settings (version 0.4.0, an Epson DS scanner):

18. Select **Check or install dependencies**, then **y** at *Use the receipt settings?*. Expect *TWAIN*, the page `215.9 x 393.7 mm` and the profile *JJJ Receipts*.
19. Scan a receipt of about 300 mm. Expect the whole receipt, and its length on the status page within 5 mm of the paper.
20. Scan a receipt of about 80 x 120 mm. Expect no blank space, and about 80 x 120 mm on the status page.
21. Scan a full page (Letter or A4). Expect the whole page, without blank space below it.
22. JJJ ERP: select the scanner again (the TWAIN name). Note if the name differs from the WIA name.

When a check fails, change the setting. No code change is necessary.

| What you see | What to change |
| --- | --- |
| No scanner with WIA, but one with TWAIN | **Check or install dependencies** offers the change (`naps2.driver`) |
| NAPS2 does not accept the paper source | `naps2.sources` (the word NAPS2 takes for the feeder, both sides and the glass) |
| Only the last page arrives | `naps2.output` (for example `page.$(nnn).jpg`), or `page.pdf` for one PDF with all pages |
| The paper hint is wrong or slow | `paper.enabled`: `false` |
| The scan is too large or too slow | `naps2.dpi`: `200` |
| The web app offers a paper source that the scanner does not have | `sources` (**Install or update** asks for it) |
| Auto Scan does not start when paper goes in | `wait.tryEverySeconds`, or `paper.enabled` (the sensor answer) |
| NAPS2 refuses `--pagesize` or `--profile` | `naps2.pageSize` or `naps2.profile`: empty |
| A long receipt is still cut (*may be cut* on the status page) | `naps2.pageSize`: longer, for example `215.9x600mm` |
| TWAIN does not scan, or shows a window of Epson Scan 2 | `naps2.driver`: `wia` (**Settings**, item 6), and tell us what happened |
| A page is cut inside the paper (Auto-crop) | `naps2.profile`: none, then compare |

## Safety

- The bridge listens on `127.0.0.1` only. No other computer can reach it.
- Each scan request must come from a web page in `origins`. Another website cannot start a scan or read a page.
- The `Host` of each request must be this PC's own address.
- The status page and `/health` answer only a person or a program on this PC. A web page that loads them in the background gets nothing. The page has no script and cannot show in a frame.
- Pages stay in a temporary folder of Windows. The bridge deletes them at pickup, after `keepMinutes`, and when it stops.
- A copy stays on the PC only when the admin turns on `backup`. The bridge then deletes the copies after `backup.keepDays`.
- The setup downloads only from nodejs.org and from the NAPS2 releases on GitHub, checks the SHA-256 of each file, and runs the program once before it uses it.
- A bridge that was stopped by force deletes its old scan folders at its next start.
- The log and the status page show the time, the scanner and the page count of each scan. They never show a page.
- The setup program stops only a process that answers as the bridge. It never stops another program on the port.
- Do not add an address to `origins` that you do not own.

## The protocol (version 1)

JJJ ERP speaks this protocol (`src/lib/scanner.js` in its repository). Every call needs an `Origin` from `origins`.

| Call | Answer |
| --- | --- |
| `GET /v1/status` | `{ ok, name, version, protocol, driver, devices, default_device, sources, colors, paper, busy, jobs, features, wait_minutes }`; `features` (0.3.0): `wait`, `backup` |
| `POST /v1/scans` with `{ device, source, color, wait }` | `201 { ok, id, state }`: `scanning`, or `waiting` with `wait: true` (Auto Scan); `409` while another scan runs or waits |
| `GET /v1/scans/:id` | `{ ok, id, state, pages: [{ n, name, type, size }], code, error }`; `state` is `waiting`, `scanning`, `done`, `failed` or `cancelled` |
| `GET /v1/scans/:id/pages/:n` | The bytes of page `n` |
| `DELETE /v1/scans/:id` | Stops the scan when it runs, and deletes its pages |

An error is `{ ok: false, code, error }`. `error` is a sentence for the person. The codes are `no_scanner`, `no_pages`, `too_many_pages`, `busy`, `naps2_missing`, `scan_failed`, `timeout`, `wait_timeout`, `cancelled`, `origin_refused`, `host_refused`, `bad_request` and `not_found`.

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
- `core/naps2.mjs` — the NAPS2 driver. `core/simulated.mjs` — the simulated scanner. `core/backup.mjs` — the copy of the scans.
- `core/config.mjs` — the settings, the version and the protocol number.
- `installer/jjj-scan-bridge.iss` — the Windows installer (Inno Setup 6). It brings a portable Node.js and runs `setup/setup.mjs`: it does no install work of its own.
- `install.ps1` — the one line of PowerShell: a menu (install or update, status, start, stop, dependencies, settings, logs, uninstall). Install downloads the zip of a release, checks its SHA-256, and runs `setup/setup.mjs`; the other choices run the installed `setup/setup.mjs`.
- `setup.cmd` — finds Node.js (or gets a portable copy with `setup/get-node.ps1`), then opens `setup/setup.mjs` (the menu). `setup/lib.mjs` — the work of the setup.
- `scripts/feeder-status.ps1` — asks WIA if paper is in the feeder. It changes nothing.
- `fixtures/` — the two sample pages of the simulated scanner.

### Tests

```
npm test                  the server, the log, the NAPS2 driver against a stand-in, the setup program
npm run test:installed    one whole life of an installed bridge, through setup.cmd (the workflow runs it)
npm run test:installer    the same with the Windows installer: node test/installer.e2e.mjs <the .exe> (Windows only)
```

- The workflow `.github/workflows/installer.yml` builds the installer with Inno Setup and runs `test:installer` on Windows.
- The workflow `.github/workflows/test.yml` also runs `install.ps1` on Windows (job `script-installer`): install, its actions, an update, uninstall.
- `test/installer.test.mjs` (in `npm test`) checks that the installer and the setup program agree: the files, the commands, the paper sources.

- The workflow `.github/workflows/test.yml` runs both on Windows and Linux for each push and pull request.
- Do not run `npm run test:installed` on a PC that has the bridge installed. It uses the real start at sign-in.
- A new scanner driver: add a file beside `core/naps2.mjs` with `devices()`, `paper()`, `check()` and `scan()`, and name it in `driverOf` (`core/server.mjs`).

### The contract with JJJ ERP

JJJ ERP (`JJJEI/JJJEI-AUTOMATION`) holds the other side: `src/lib/scanner.js` and `src/lib/ScannerButton.jsx`.

- The two sides agree on the port (`47826`), the protocol number (`1`), the paper sources, the colours and the sentences of the errors.
- JJJ ERP tests its side against a stand-in: `tests/fixtures/scan-bridge/standin.mjs` in its repository.
- A change that an old web app or an old bridge cannot read needs a new protocol number. Change `PROTOCOL` in `core/config.mjs`, `BRIDGE_PROTOCOL` in the web app, and the stand-in together. The web app then tells the user to update the bridge.
- A new field in an answer needs no new number. A new ability goes in `features` (`FEATURES` in `core/config.mjs`): the web app offers it only when the bridge lists it.

### A new version

1. Change `version` in `package.json` and `VERSION` in `core/config.mjs`. A test fails when they differ.
2. Add the version to `CHANGELOG.md`.
3. Merge to `main` after the workflows are green.
4. Make the release. Do one of these:
   - On GitHub, select **Releases**, then **Draft a new release**. In **Choose a tag**, type `v<version>` and select **Create new tag**. The target is `main`. Select **Publish release**.
   - Or push a tag: `git tag v<version>`, then `git push origin v<version>`.
5. The workflow `installer` builds and tests the installer again, then attaches `JJJ-Scan-Bridge-Setup.exe`, `jjj-scan-bridge-<version>.zip` (for `install.ps1`) and their SHA-256 files to the release. This takes about 5 minutes. The link *releases/latest/download/JJJ-Scan-Bridge-Setup.exe* then gives the new version.
6. The zip file is still there for `setup.cmd`: `npm run zip`, or **Code → Download ZIP** on GitHub.

`setup.cmd`, `start-scan-bridge.cmd`, `install.ps1` and `setup/get-node.ps1` must keep Windows line ends (CRLF). `.gitattributes` and a test keep them.

## Contribute

Contributions are welcome through a fork and a pull request. [CONTRIBUTING.md](CONTRIBUTING.md) gives the steps and the checks.

## Not done — to confirm

- A system tray icon. The status page and **Check status** show the same facts today.
- A Windows service for all users of a PC. Today the install is for each Windows user.
- A code signature for the installer. It needs a code-signing certificate. Without it, Windows SmartScreen asks before the first run, and Smart App Control blocks the .exe (use the one line of PowerShell then).
- An installer for Windows on ARM with a native Node.js. Today the x64 installer runs there with the x64 emulation of Windows.
- Other scanner drivers than NAPS2.
- The receipt settings are not confirmed on an Epson DS-410 yet: TWAIN without the window of Epson Scan 2, the page `215.9x393.7mm`, and Auto-crop on long and small receipts (see *Confirm on the scanner PC*, steps 18 to 22). The profile format comes from the NAPS2 8.6.1 source code.
- The portable zip name of NAPS2 is not confirmed on a scanner PC (step 17).

## Licence

MIT. See `LICENSE`. The installed copy of the bridge includes `LICENSE`.
