// JJJ Scan Bridge: one whole life of the Windows installer, the way an admin uses it, but silent.
// Install, the status page, the start at sign-in, an update while the bridge is on, the uninstall.
// Windows only. The workflow .github/workflows/installer.yml runs it after it builds the installer:
//   node test/installer.e2e.mjs dist\JJJ-Scan-Bridge-Setup.exe
// It uses the real folder (%LOCALAPPDATA%\JJJ Scan Bridge), the real start at sign-in and the port 47826 of the user.
// So it refuses to run on a PC that has the bridge (add --force to run it anyway). The scanner is the simulated one.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join, resolve } from "node:path";
import { DEFAULTS, VERSION } from "../core/config.mjs";
import { APP, RUN_KEY } from "../setup/lib.mjs";

if (process.platform !== "win32") { console.log("The installer is for Windows. Nothing to test on this system."); process.exit(0); }
const exe = resolve(process.argv.slice(2).find((a) => !a.startsWith("--")) || "dist\\JJJ-Scan-Bridge-Setup.exe");
assert.ok(existsSync(exe), `no installer at ${exe}: build it first (see installer/jjj-scan-bridge.iss)`);

const home = join(process.env.LOCALAPPDATA, APP);
const port = DEFAULTS.port;
const UNINSTALL_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{8C1E3F2A-5B7D-4E9A-9C64-2F1D0B7A3E51}_is1";
const menu = join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", APP);
const logs = join(os.tmpdir(), "jjj-installer-logs");
mkdirSync(logs, { recursive: true });
const step = (text) => console.log(`\n== ${text}`);
const reg = (...args) => spawnSync("reg", args, { encoding: "utf8" });
const autostart = () => reg("query", RUN_KEY, "/v", APP);
const get = async (path) => { try { return await fetch(`http://127.0.0.1:${port}${path}`, { headers: { Connection: "close" } }); } catch { return null; } };
const healthy = async () => (await get("/health"))?.json().catch(() => null);
const until = async (what, fn, seconds = 60) => { for (let i = 0; i < seconds * 4; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 250)); } assert.fail(`did not happen in ${seconds} seconds: ${what}`); };
const settingsFile = () => JSON.parse(readFileSync(join(home, "config.json"), "utf8").replace(/^﻿/, ""));
/** Runs the installer silently. Inno Setup's own log goes to the folder of the logs (the workflow keeps it). */
const runInstaller = (name, ...args) => {
  const r = spawnSync(exe, ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", `/LOG=${join(logs, `${name}.log`)}`, ...args], { encoding: "utf8", timeout: 300000 });
  console.log(`installer ${args.join(" ")} -> exit code ${r.status}${r.error ? ` (${r.error.message})` : ""}`);
  return r;
};
const showLog = () => { const f = join(home, "logs", "installer.log"); if (existsSync(f)) console.log(readFileSync(f, "utf8")); };

if ((existsSync(home) || autostart().status === 0) && !process.argv.includes("--force")) {
  console.error(`${APP} is on this PC (${home}). This test would replace it and then remove it. Run it on another PC, or add --force.`);
  process.exit(2);
}

try {
  step("before: the simulated scanner, as an admin would set the driver in config.json");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "config.json"), JSON.stringify({ driver: "simulated" }));

  step("install: silent, a feeder only");
  assert.equal(runInstaller("install", "/SOURCES=feeder,duplex").status, 0);
  showLog();
  const h = await healthy();
  assert.equal(h?.name, APP, "the bridge answers on its port");
  assert.equal(h.version, VERSION);
  assert.equal(h.home.toLowerCase(), home.toLowerCase());
  assert.equal(h.driver, "simulated", "the settings of the admin stay");
  assert.deepEqual(settingsFile().sources, ["feeder", "duplex"], "the paper sources are saved");
  assert.ok(existsSync(join(home, "app", "setup.cmd")), "the program is in app\\");
  assert.ok(existsSync(join(home, "deps", "node", "node.exe")), "the portable Node.js is in deps\\node");

  step("the start at sign-in uses the portable Node.js of the installer");
  const run = autostart();
  assert.equal(run.status, 0, "the Run value is there");
  assert.match(run.stdout, /deps\\node\\node\.exe/i);
  assert.match(run.stdout, /app\\setup\\setup\.mjs" start/i);

  step("Windows knows the installed bridge: Settings > Apps, and the Start menu");
  const entry = reg("query", UNINSTALL_KEY, "/v", "DisplayVersion");
  assert.equal(entry.status, 0, "the uninstall entry is there");
  assert.match(entry.stdout, new RegExp(VERSION.replaceAll(".", "\\.")));
  for (const link of ["Status page.lnk", "Setup menu.lnk", `Uninstall ${APP}.lnk`]) assert.ok(existsSync(join(menu, link)), link);
  assert.match(readFileSync(join(home, "status-page.url"), "utf8"), new RegExp(`URL=http://127\\.0\\.0\\.1:${port}/`));

  step("the status page");
  const page = await get("/");
  assert.equal(page?.status, 200);
  assert.match(await page.text(), /JJJ Scan Bridge/);

  step("the setup menu of the installed copy works with the portable Node.js (no Node.js on the PATH needed)");
  const status = spawnSync("cmd.exe", ["/d", "/c", join(home, "app", "setup.cmd"), "status"], { encoding: "utf8", cwd: os.tmpdir(), env: { ...process.env, NO_COLOR: "1" } });
  process.stdout.write(status.stdout || "");
  assert.equal(status.status, 0, "setup.cmd status: installed and on");

  step("update: the installer again, while the bridge is on; without /SOURCES the setting stays");
  const pid = h.pid;
  assert.equal(runInstaller("update").status, 0);
  showLog();
  const h2 = await healthy();
  assert.equal(h2?.version, VERSION, "the bridge is on again after the update");
  assert.notEqual(h2.pid, pid, "a new process: the old one was stopped for the update");
  assert.deepEqual(settingsFile().sources, ["feeder", "duplex"]);
  assert.equal(settingsFile().driver, "simulated");

  step("uninstall: silent; the settings go too");
  const uninstaller = join(home, "unins000.exe");
  assert.ok(existsSync(uninstaller));
  const u = spawnSync(uninstaller, ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", `/LOG=${join(logs, "uninstall.log")}`], { encoding: "utf8", timeout: 300000 });
  console.log(`uninstaller -> exit code ${u.status}`);
  assert.equal(u.status, 0);
  // The uninstaller ends in a copy of itself in %TEMP%: wait for its last step.
  await until("the folder of the bridge is gone", () => !existsSync(home));
  await until("the bridge is off", async () => !(await healthy()), 15);
  assert.notEqual(autostart().status, 0, "the start at sign-in is gone");
  assert.notEqual(reg("query", UNINSTALL_KEY).status, 0, "the uninstall entry is gone");
  await until("the Start menu folder is gone", () => !existsSync(menu), 15);

  console.log("\nThe installer: all checks passed.");
} catch (e) {
  showLog();
  throw e;
}
