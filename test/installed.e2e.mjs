// JJJ Scan Bridge: one whole life of an installed bridge, through the files a person uses (setup.cmd on Windows).
// The GitHub workflow runs it on Windows and on Linux:  npm run test:installed
// It installs into a temporary folder with the simulated scanner, but on Windows it uses the real start-at-sign-in
// value of the user. So it refuses to run on a PC that has the bridge installed (add --force to run it anyway).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION } from "../core/config.mjs";
import { APP, RUN_KEY } from "../setup/lib.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WIN = process.platform === "win32";
const ORIGIN = "https://jjj-automations.base44.app";
const step = (text) => console.log(`\n== ${text}`);
// A free port that the system does not give to another test meanwhile: below the range of the ports it gives out itself.
const freePort = async () => {
  for (;;) {
    const port = 20000 + Math.floor(Math.random() * 10000);
    const free = await new Promise((resolve) => { const s = http.createServer().once("error", () => resolve(false)).listen(port, "127.0.0.1", () => s.close(() => resolve(true))); });
    if (free) return port;
  }
};
const reg = (...args) => spawnSync("reg", args, { encoding: "utf8" });
const autostart = () => (WIN ? reg("query", RUN_KEY, "/v", APP) : { status: 1, stdout: "" });

if (WIN && autostart().status === 0 && !process.argv.includes("--force")) {
  console.error(`${APP} is installed for this Windows user (it starts at sign-in). This test would replace and then remove that start. Run it on another PC, or add --force.`);
  process.exit(2);
}

// a folder with a space in its name, like "JJJ Scan Bridge" below %LOCALAPPDATA%
const home = join(mkdtempSync(join(os.tmpdir(), "bridge e2e ")), "JJJ Scan Bridge");
const port = await freePort();
mkdirSync(home, { recursive: true });
writeFileSync(join(home, "config.json"), `﻿${JSON.stringify({ driver: "simulated", port, sources: ["feeder", "duplex"] })}`); // with Notepad's mark
const env = { ...process.env, JJJ_SCAN_BRIDGE_HOME: home, NO_COLOR: "1" };
/** Runs the setup program the way a person or a script does. */
const setup = (...args) => {
  const r = WIN ? spawnSync("cmd.exe", ["/d", "/c", join(ROOT, "setup.cmd"), ...args], { env, encoding: "utf8", cwd: os.tmpdir() }) : spawnSync(process.execPath, [join(ROOT, "setup", "setup.mjs"), ...args], { env, encoding: "utf8", cwd: os.tmpdir() });
  process.stdout.write(r.stdout || ""); process.stderr.write(r.stderr || "");
  return r;
};
// "Connection: close": fetch must not use a kept connection to a bridge that was stopped a moment ago
const get = async (path, headers = {}) => { try { return await fetch(`http://127.0.0.1:${port}${path}`, { headers: { Connection: "close", ...headers } }); } catch { return null; } };
const healthy = async () => (await get("/health"))?.json().catch(() => null);
const until = async (what, fn) => { for (let i = 0; i < 60; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 250)); } assert.fail(`did not happen in 15 seconds: ${what}`); };

try {
  step("status before the install: not installed, exit code 1");
  assert.equal(setup("status").status, 1);

  step("install: the bridge is copied, started without a window, and saved for the sign-in");
  const inst = setup("install");
  assert.equal(inst.status, 0);
  assert.match(inst.stdout, new RegExp(`Version ${VERSION.replaceAll(".", "\\.")} is installed`));
  assert.deepEqual(readdirSync(home).sort(), ["app", "config.json", "logs"]);
  const h = await healthy();
  assert.deepEqual({ name: h?.name, version: h?.version, port: h?.port, home: h?.home }, { name: APP, version: VERSION, port, home });
  if (WIN) {
    const a = autostart();
    assert.equal(a.status, 0, "the Run key has the value");
    assert.ok(a.stdout.includes(join(home, "app", "setup", "setup.mjs")) && /start --quiet/.test(a.stdout), a.stdout);
  }

  step("the status page, and a scan the way the web app makes it");
  const page = await (await get("/")).text();
  assert.match(page, /The bridge is on and ready/);
  assert.match(page, /Simulated scanner/);
  assert.equal((await get("/v1/status")).status, 403, "no origin: refused");
  const call = async (path, init = {}) => (await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { Origin: ORIGIN, "Content-Type": "application/json", Connection: "close" } })).json();
  assert.deepEqual((await call("/v1/status")).sources, ["feeder", "duplex"]);
  const job = await call("/v1/scans", { method: "POST", body: JSON.stringify({ source: "feeder" }) });
  await until("the scan ends", async () => (await call(`/v1/scans/${job.id}`)).state === "done");
  const bytes = Buffer.from(await (await fetch(`http://127.0.0.1:${port}/v1/scans/${job.id}/pages/1`, { headers: { Origin: ORIGIN } })).arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff], "page 1 is a JPEG picture");
  await call(`/v1/scans/${job.id}`, { method: "DELETE" });

  step("status and logs");
  const st = setup("status");
  assert.equal(st.status, 0);
  assert.match(st.stdout, /\[ OK \] Bridge: ON at/);
  assert.match(setup("logs").stdout, /done, 2 page\(s\)/);

  step("stop, then the start that Windows makes at sign-in");
  assert.equal(setup("stop").status, 0);
  await until("the bridge is off", async () => !(await healthy()));
  if (WIN) {
    // run the command exactly as the Run key holds it
    const command = autostart().stdout.split(/\r?\n/).find((l) => l.includes("REG_SZ")).split("REG_SZ")[1].trim();
    const r = spawnSync(command, { shell: true, env, encoding: "utf8", windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
  } else assert.equal(setup("start", "--quiet").status, 0);
  await until("the bridge is on again", async () => (await healthy())?.name === APP);
  const pid = (await healthy()).pid;

  step("update: install again; the settings stay, the bridge is a new process");
  writeFileSync(join(home, "app", "old-file.txt"), "old");
  assert.equal(setup("install").status, 0);
  assert.equal(existsSync(join(home, "app", "old-file.txt")), false);
  await until("the new bridge answers", async () => (await healthy())?.name === APP);
  assert.notEqual((await healthy()).pid, pid);
  assert.deepEqual((await call("/v1/status")).sources, ["feeder", "duplex"]);

  step("uninstall: everything is gone");
  assert.equal(setup("uninstall").status, 1, "refused without --yes");
  assert.equal(setup("uninstall", "--yes").status, 0);
  await until("the bridge is off", async () => !(await healthy()));
  assert.equal(existsSync(home), false);
  if (WIN) assert.notEqual(autostart().status, 0, "the Run key has no value any more");
  console.log("\nALL PASS");
} finally {
  setup("stop");
  if (WIN) reg("delete", RUN_KEY, "/v", APP, "/f");
  rmSync(join(home, ".."), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
