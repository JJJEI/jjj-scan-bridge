// JJJ Scan Bridge: the Windows installer (installer/jjj-scan-bridge.iss) agrees with the setup program.
// Inno Setup runs on Windows only. These checks read the script, so they run on every system with `npm test`.
// The workflow .github/workflows/installer.yml builds the installer and runs it for real (test/installer.e2e.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { APP, FILES, RUN_KEY } from "../setup/lib.mjs";
import { DEFAULTS, SOURCES } from "../core/config.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(`${ROOT}${file}`, "utf8");
const ISS = read("installer/jjj-scan-bridge.iss");
const FLOW = read(".github/workflows/installer.yml");
/** The lines of one [Section] of the script, without the comments. */
const section = (name) => {
  const out = [];
  let on = false;
  for (const line of ISS.split(/\r?\n/)) {
    const head = /^\[(\w+)\]\s*$/.exec(line);
    if (head) { on = head[1] === name; continue; }
    if (on && line.trim() && !line.trim().startsWith(";")) out.push(line.trim());
  }
  return out;
};
const setting = (name) => section("Setup").find((l) => l.startsWith(`${name}=`))?.slice(name.length + 1);

test("install.ps1 runs the same setup commands as the installer, and the release makes the zip that it downloads", () => {
  const PS = read("install.ps1");
  assert.match(PS, /'install', '--no-start'/);
  assert.match(PS, /deps --install/);
  assert.match(PS, /\$installed start/);
  assert.match(PS, /\(feeder\|duplex\|glass\)/, "the same paper sources as the setup program");
  assert.match(PS, /jjj-scan-bridge-\$v\.zip/);
  assert.match(FLOW, /jjj-scan-bridge-\$v\.zip/, "the workflow attaches the zip that install.ps1 asks for");
  assert.match(FLOW, /jjj-scan-bridge-\$v\.zip\.sha256/);
  assert.doesNotMatch(PS, /[^\x00-\x7f]/, "plain ASCII: Windows PowerShell 5.1 reads a file without a mark as ANSI");
  for (const a of ["menu", "install", "status", "start", "stop", "deps", "deps-install", "receipts", "settings", "logs", "uninstall"]) assert.match(PS, new RegExp(`['" ,(]${a}['" ,)]`), `install.ps1 knows the action ${a}`);
  assert.match(PS, /-is \[byte\[\]\]/, "a release file comes as bytes in Windows PowerShell 5.1: the .sha256 must be decoded");
  assert.match(FLOW, /verify-release:/, "the release is installed with install.ps1 after it is made");
  assert.match(PS, /function Show-JJJTui/, "the menu with the arrow keys");
  assert.match(PS, /function Show-JJJTextMenu/, "and the numbered menu for a pipe or a small window");
  assert.match(PS, /\[switch\]\$Plain/);
  assert.match(PS, /Action = 'exit'/, "Exit is a row of the menu, so the arrow keys reach it");
  assert.match(PS, /function Invoke-JJJSpinner/, "a loading indicator");
  assert.match(PS, /finally \{[^}]*Clear-Host/, "leaving the menu clears the screen");
  assert.match(read("README.md"), /irm https:\/\/raw\.githubusercontent\.com\/JJJEI\/jjj-scan-bridge\/main\/install\.ps1 \| iex/);
});

test("install.ps1 uninstall keeps the settings unless the admin says no", () => {
  const PS = read("install.ps1");
  assert.match(PS, /\[switch\]\$KeepSettings/, "-KeepSettings for a script");
  assert.match(PS, /JJJ_KEEP_SETTINGS/, "and its environment variable for | iex");
  assert.match(PS, /if \(\$Yes\) \{ if \(\$KeepSettings\) \{ \$words \+= ' --keep-settings' \} \}/, "-Yes -KeepSettings passes --keep-settings");
  assert.match(PS, /Confirm-JJJ 'Keep the settings and the logs\?' \$true/, "the question keeps them when the admin presses Enter");
  assert.match(PS, /if \(\$a -match '\^\\s\*\$'\) \{ return \$Default \}/, "Enter alone gives the default answer");
});

test("the installer brings every file that the setup program copies (FILES in setup/lib.mjs)", () => {
  const brought = section("Files").map((l) => /^Source:\s*"\.\.\\([^"\\*]+)(?:\\\*)?";\s*DestDir:\s*"\{tmp\}\\bridge/.exec(l)?.[1]).filter(Boolean);
  assert.deepEqual([...brought].sort(), [...FILES].sort());
});

test("the installer is for one Windows user, in the folder and with the start at sign-in of setup.cmd", () => {
  assert.equal(setting("PrivilegesRequired"), "lowest");
  assert.equal(setting("DefaultDirName"), "{code:HomeDir}");
  assert.equal(setting("DisableDirPage"), "yes");
  assert.match(ISS, new RegExp(`#define AppName "${APP}"`));
  assert.match(ISS, /ExpandConstant\('\{localappdata\}\\\{#AppName\}'\)/);
  assert.match(ISS, /GetEnv\('JJJ_SCAN_BRIDGE_HOME'\)/);
  // the portable Node.js goes where setup.cmd looks for it first
  assert.ok(section("Files").some((l) => /node\.exe";\s*DestDir:\s*"\{app\}\\deps\\node"/.test(l)));
  assert.match(read("setup.cmd"), /DEPS%\\node\\node\.exe/);
  // the second try of the uninstaller removes the same value as setup/lib.mjs
  assert.equal(`HKCU\\${/RunKey = '([^']+)'/.exec(ISS)[1]}`, RUN_KEY);
  assert.match(ISS, /RegDeleteValue\(HKEY_CURRENT_USER, RunKey, '\{#AppName\}'\)/);
});

test("the installer runs the commands of the setup program: install, deps, start, and uninstall", () => {
  assert.match(ISS, /'install --no-start'/);
  assert.match(ISS, /' --sources '/);
  assert.match(ISS, /'deps --install'/);
  assert.match(ISS, /RunSetup\(Home \+ '\\app\\setup\\setup\.mjs', 'start'\)/);
  assert.match(ISS, /RunSetup\(Home \+ '\\app\\setup\\setup\.mjs', 'stop'\)/);
  const uninstall = section("UninstallRun").join("\n");
  assert.match(uninstall, /\{app\}\\deps\\node\\node\.exe/);
  assert.match(uninstall, /\{app\}\\app\\setup\\setup\.mjs"" uninstall --yes --keep-settings/);
  // each of these is a word that setup.mjs knows
  const help = read("setup/setup.mjs");
  for (const word of ["--no-start", "--sources", "--install", "--yes", "--keep-settings"]) assert.ok(help.includes(word), word);
});

test("the paper-source choices are the same as in the menu of setup.mjs, and valid settings", () => {
  const menu = /sources = \{ 1: (\[[^\]]+\]), 2: (\[[^\]]+\]), 3: (\[[^\]]+\]) \}/.exec(read("setup/setup.mjs"));
  assert.ok(menu, "the menu choices in setup.mjs");
  const fromMenu = menu.slice(1).map((s) => JSON.parse(s.replaceAll("'", '"')).join(","));
  const fromIss = [...ISS.matchAll(/^\s+\d: Result := '([a-z,]+)';/gm)].map((m) => m[1]);
  assert.deepEqual(fromIss, fromMenu);
  for (const list of fromIss) for (const s of list.split(",")) assert.ok(SOURCES.includes(s), s);
  // the first choice of a new install is the default of the bridge
  assert.equal(fromIss[0], DEFAULTS.sources.join(","));
});

test("the status page address of the installer is the port of the bridge", () => {
  assert.match(ISS, new RegExp(`#define StatusUrl "http://127\\.0\\.0\\.1:${DEFAULTS.port}/"`));
});

test("the workflow builds the file that the README links to, and attaches it to a release", () => {
  const name = `${setting("OutputBaseFilename")}.exe`;
  assert.equal(name, "JJJ-Scan-Bridge-Setup.exe");
  assert.ok(FLOW.includes(`dist\\${name}`), "the workflow tests the built file");
  assert.match(FLOW, /gh release create/);
  // a release that a person publishes on GitHub gets the files too
  assert.match(FLOW, /release:\s*\n\s*types: \[published\]/);
  assert.match(FLOW, /gh release upload "\$GITHUB_REF_NAME" .*--clobber/);
  assert.ok(read("README.md").includes(`https://github.com/JJJEI/jjj-scan-bridge/releases/latest/download/${name}`), "the download link in the README");
  // the tag must be the version of package.json
  assert.match(FLOW, /refs\/tags\/v/);
});
