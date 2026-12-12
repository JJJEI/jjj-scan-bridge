// JJJ Scan Bridge: the setup program — install, update, status, dependencies, start, stop, logs, uninstall.
// The tests use their own folders (JJJ_SCAN_BRIDGE_HOME) and the simulated scanner. The Windows programs
// (reg, winget, NAPS2) are stand-ins: the tests check the commands that the setup program sends to them.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION } from "../core/config.mjs";
import {
  APP, FILES, NAPS2_RELEASE, NODE_SCRIPT, RECEIPT_PAGE, RECEIPT_PROFILE, RUN_KEY, SOURCE, SetupError, applyReceipts, autostart,
  context, dependencies, findFile, findNaps2, health, inside, install, installNaps2, installedVersion, isEpsonDs, listScanners,
  logLines, naps2ProfilesFile, naps2Version, pathsOf, pickNaps2, readSettings, receiptPlan, setAutostart, settings, start,
  startCommand, status, stop, uninstall, writeReceiptProfile, writeSettings,
} from "../setup/lib.mjs";
import { createHash } from "node:crypto";

const SETUP = fileURLToPath(new URL("../setup/setup.mjs", import.meta.url));
const ROOT = fileURLToPath(new URL("..", import.meta.url));
// A free port that the system does not give to another test meanwhile: below the range of the ports it gives out itself.
const freePort = async () => {
  for (;;) {
    const port = 20000 + Math.floor(Math.random() * 10000);
    const free = await new Promise((resolve) => { const s = http.createServer().once("error", () => resolve(false)).listen(port, "127.0.0.1", () => s.close(() => resolve(true))); });
    if (free) return port;
  }
};

/** A context with its own home folder and the simulated scanner on a free port. The bridge is stopped at the end. */
async function ctxFor(t, over = {}, config = {}) {
  const home = join(mkdtempSync(join(os.tmpdir(), "bridge-setup-")), "home");
  const port = await freePort();
  mkdirSync(home, { recursive: true });
  if (config !== null) writeFileSync(join(home, "config.json"), JSON.stringify({ driver: "simulated", port, ...config }));
  const ctx = context({ env: { JJJ_SCAN_BRIDGE_HOME: home }, platform: "linux", ...over });
  t.after(async () => { await stop(ctx).catch(() => {}); rmSync(join(home, ".."), { recursive: true, force: true }); });
  return { ctx, home, port };
}
/** A stand-in for the Windows programs: `answers(command, args)` gives { code, out, err } or undefined (code 0). */
function fakeRun(answers = () => undefined) {
  const calls = [];
  const run = async (command, args, opt = {}) => { calls.push({ command, args, opt }); return { code: 0, out: "", err: "", ...(answers(command, args) || {}) }; };
  return { run, calls };
}
/** Runs the setup program as a person does: the answers are typed lines. */
const runSetup = (args, { input = "", env = {} } = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, [SETUP, ...args], { env: { ...process.env, NO_COLOR: "1", ...env } });
  let out = "", err = "";
  child.stdout.on("data", (d) => { out += d; }); child.stderr.on("data", (d) => { err += d; });
  child.on("close", (code) => resolve({ code, out, err }));
  child.stdin.end(input);
});

test("the package: one version, every file of an install is there, the Windows files have Windows line ends", () => {
  assert.equal(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version, VERSION);
  for (const name of FILES) assert.ok(existsSync(join(ROOT, name)), `${name} is in FILES but not in the folder`);
  assert.equal(FILES.includes("test"), false);
  assert.equal(FILES.includes("config.json"), false, "an install never copies a settings file");
  for (const name of ["setup.cmd", "start-scan-bridge.cmd"]) {
    const text = readFileSync(join(ROOT, name), "utf8");
    assert.equal(/[^\r]\n/.test(text), false, `${name}: a line without a Windows line end (cmd.exe loses its labels)`);
  }
  const cmd = readFileSync(join(ROOT, "setup.cmd"), "utf8");
  assert.match(cmd, /%~dp0setup\\setup\.mjs/);
  assert.equal(/winget/i.test(cmd.replace(/^rem .*$/gm, "")), false, "setup.cmd uses no winget");
  assert.ok(cmd.includes('-File "%~dp0setup\\get-node.ps1" -Dest "%DEPS%"'), "setup.cmd gets the portable Node.js with the script of lib.mjs");
  assert.ok(existsSync(NODE_SCRIPT));
  assert.ok(cmd.includes('set "DEPS=%BRIDGE_HOME%\\deps"') && cmd.includes('set "BRIDGE_HOME=%LOCALAPPDATA%\\JJJ Scan Bridge"'), "the portable Node.js goes where pathsOf() puts deps");
  const ps = readFileSync(NODE_SCRIPT, "utf8");
  for (const step of ["SHASUMS256.txt", "Get-FileHash -Algorithm SHA256", "-ne $want", "--version"]) assert.ok(ps.includes(step), `get-node.ps1: ${step}`);
  assert.match(readFileSync(join(ROOT, ".gitattributes"), "utf8"), /\*\.ps1\s+eol=crlf/);
  // Windows, checked on the GitHub runner: a plain "exit /b" after "&" gives a script the exit code 0.
  assert.ok(cmd.includes('setup.mjs" %* & call exit /b %%errorlevel%%'), "setup.cmd gives the exit code of the setup program to a script");
  assert.match(readFileSync(join(ROOT, ".gitattributes"), "utf8"), /\*\.cmd\s+-text/);
});

test("where an installed bridge lives: one folder of the Windows user", () => {
  const p = pathsOf({ LOCALAPPDATA: "/Users/ana/AppData/Local" }, "win32");
  assert.equal(p.home, join("/Users/ana/AppData/Local", APP));
  assert.deepEqual([p.app, p.config, p.log], [join(p.home, "app"), join(p.home, "config.json"), join(p.home, "logs", "bridge.log")]);
  assert.equal(pathsOf({ USERPROFILE: "/Users/ana" }, "win32").home, join("/Users/ana", "AppData", "Local", APP));
  assert.equal(pathsOf({ JJJ_SCAN_BRIDGE_HOME: "/data/bridge", LOCALAPPDATA: "/x" }, "win32").home, "/data/bridge");
  assert.equal(SOURCE, ROOT);
});

test("install, update, stop, start and uninstall: the whole life of a bridge on one PC", async (t) => {
  const { ctx, home, port } = await ctxFor(t);
  assert.equal(installedVersion(ctx), "");
  assert.deepEqual(await health(ctx), { on: false, foreign: false });

  const first = await install(ctx, { sources: ["feeder", "duplex"] });
  assert.deepEqual({ was: first.was, now: first.now, autostart: first.autostart, running: first.running }, { was: "", now: VERSION, autostart: "none", running: true });
  assert.deepEqual(readdirSync(home).sort(), ["app", "config.json", "logs"]);
  assert.deepEqual(readdirSync(join(home, "app")).sort(), [...FILES].sort(), "the program files, and no test, no settings file");
  assert.deepEqual(readSettings(ctx), { driver: "simulated", port, sources: ["feeder", "duplex"] }, "the paper sources are saved; the other settings stay");

  const h = await health(ctx);
  assert.deepEqual({ on: h.on, version: h.version, port: h.port, home: h.home, log: h.log_file }, { on: true, version: VERSION, port, home, log: join(home, "logs", "bridge.log") });
  assert.notEqual(h.pid, process.pid, "the bridge is its own process: it stays on when the setup program ends");
  assert.match(logLines(ctx).join("\n"), /JJJ Scan Bridge \d+\.\d+\.\d+ is running on this PC/);
  assert.match(await (await fetch(`http://127.0.0.1:${port}/`)).text(), /The bridge is on and ready/);

  // an update: the same steps again; the bridge is stopped, replaced and started; the settings stay
  writeFileSync(join(home, "app", "old-file.txt"), "a file of the old version");
  const again = await install(ctx);
  assert.equal(again.was, VERSION);
  assert.ok(again.notes.some((n) => /was on\. It was stopped for the update/.test(n)));
  assert.equal(existsSync(join(home, "app", "old-file.txt")), false, "the program folder is replaced, not mixed");
  assert.deepEqual(readSettings(ctx).sources, ["feeder", "duplex"]);
  const h2 = await health(ctx);
  assert.equal(h2.on, true);
  assert.notEqual(h2.pid, h.pid);

  assert.deepEqual(await start(ctx), { already: true, pid: h2.pid, port, version: VERSION });
  assert.deepEqual(await stop(ctx), { wasOn: true, pid: h2.pid });
  assert.equal((await health(ctx)).on, false);
  assert.deepEqual(await stop(ctx), { wasOn: false, foreign: false });
  const s = await status(ctx);
  assert.deepEqual({ installed: s.installed, on: s.bridge.on, autostart: s.autostart, sources: s.sources, simulated: s.deps.simulated }, { installed: VERSION, on: false, autostart: "none", sources: ["feeder", "duplex"], simulated: true });
  assert.equal((await start(ctx)).started, true);

  const kept = await uninstall(ctx, { keepSettings: true });
  assert.deepEqual(kept, { wasInstalled: true, kept: home });
  assert.equal((await health(ctx)).on, false, "an uninstall stops the bridge");
  assert.deepEqual(readdirSync(home).sort(), ["config.json", "logs"]);
  assert.deepEqual(await uninstall(ctx), { wasInstalled: true, kept: "" });
  assert.equal(existsSync(home), false);
  assert.deepEqual(await uninstall(ctx), { wasInstalled: false, kept: "" });
});

test("an install stops before a file changes: an old Node.js, the installed copy, a settings file that is not JSON", async (t) => {
  const old = await ctxFor(t, { nodeVersion: "18.19.1" });
  await assert.rejects(() => install(old.ctx), (e) => e instanceof SetupError && /Node\.js 18\.19\.1 is too old/.test(e.message));
  assert.equal(existsSync(old.ctx.paths.app), false);

  const self = await ctxFor(t);
  await assert.rejects(() => install(context({ env: self.ctx.env, platform: "linux", source: self.ctx.paths.app })), /This is the installed copy/);

  const bad = await ctxFor(t, {}, null);
  writeFileSync(bad.ctx.paths.config, "{ port: 47826,, }");
  await assert.rejects(() => install(bad.ctx), /The settings file is not correct JSON/);
  assert.equal(existsSync(bad.ctx.paths.app), false);
  const st = await status(bad.ctx);
  assert.match(st.settingsError, /not correct JSON/);
  assert.equal(st.deps, undefined);
});

test("the bridge that does not start: the reason comes from its log", async (t) => {
  const { ctx } = await ctxFor(t);
  await install(ctx, { start: false });
  // a bridge that stops at its start and writes the reason to its log
  writeFileSync(join(ctx.paths.app, "bin", "scan-bridge.mjs"), `import { mkdirSync, appendFileSync } from "node:fs"; mkdirSync(${JSON.stringify(ctx.paths.logs)}, { recursive: true }); appendFileSync(${JSON.stringify(ctx.paths.log)}, "2026-12-09 08:00:00  error: JJJ Scan Bridge did not start: the test stopped it\\n"); process.exit(1);`);
  await assert.rejects(() => start({ ...ctx, wait: () => new Promise((r) => setTimeout(r, 20)) }), (e) => e instanceof SetupError && /The bridge did not start\. The last log lines:\n.*the test stopped it/.test(e.message));
  const s = await status(ctx, { deep: false });
  assert.match(s.lastError, /did not start/);
});

test("start and stop touch the bridge only: another program on the port is named and never stopped", async (t) => {
  const { ctx, port } = await ctxFor(t);
  await assert.rejects(() => start(ctx), /The bridge is not installed on this PC/);
  await install(ctx, { start: false });
  const other = http.createServer((q, r) => r.end("<html>another program</html>")).listen(port, "127.0.0.1");
  await new Promise((r) => other.once("listening", r));
  t.after(() => other.close());
  const killed = [];
  const spy = { ...ctx, kill: (pid) => killed.push(pid) };
  assert.deepEqual(await health(spy), { on: false, foreign: true });
  await assert.rejects(() => start(spy), new RegExp(`Another program uses the port ${port}`));
  assert.deepEqual(await stop(spy), { wasOn: false, foreign: true });
  assert.deepEqual(killed, []);
  // an answer that looks like JSON but is not the bridge
  other.removeAllListeners("request"); other.on("request", (q, r) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ ok: true, name: "Some other tool", pid: 1 })); });
  assert.deepEqual(await stop(spy), { wasOn: false, foreign: true });
  assert.deepEqual(killed, []);
});

test("Windows: the bridge starts at sign-in through one value in the Run key of the user", async (t) => {
  const { run, calls } = fakeRun((c, a) => (a[0] === "query" ? { code: 1 } : undefined));
  const { ctx } = await ctxFor(t, { platform: "win32", run, node: "C:\\Program Files\\nodejs\\node.exe" });
  assert.equal(RUN_KEY, "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run");
  assert.equal(startCommand(ctx), `"C:\\Program Files\\nodejs\\node.exe" "${join(ctx.paths.app, "setup", "setup.mjs")}" start --quiet`);
  assert.equal(await autostart(ctx), "off");
  assert.equal(await setAutostart(ctx, true), "on");
  assert.equal(await setAutostart(ctx, false), "off");
  assert.deepEqual(calls.map((c) => [c.command, ...c.args]), [
    ["reg", "query", RUN_KEY, "/v", APP],
    ["reg", "add", RUN_KEY, "/v", APP, "/t", "REG_SZ", "/d", startCommand(ctx), "/f"],
    ["reg", "delete", RUN_KEY, "/v", APP, "/f"],
  ]);
  const on = await ctxFor(t, { platform: "win32", run: fakeRun().run });
  assert.equal(await autostart(on.ctx), "on");
  const refused = await ctxFor(t, { platform: "win32", run: fakeRun(() => ({ code: 1, err: "ERROR: Access is denied.\r\n" })).run });
  await assert.rejects(() => setAutostart(refused.ctx, true), /Windows did not save the start at sign-in: ERROR: Access is denied\./);
  const linux = await ctxFor(t, { run: fakeRun().run });
  assert.equal(await setAutostart(linux.ctx, true), "none", "not Windows: nothing is run");
});

test("Windows: an install saves the start at sign-in; an uninstall removes it", async (t) => {
  const { run, calls } = fakeRun();
  const { ctx } = await ctxFor(t, { platform: "win32", run });
  const r = await install(ctx);
  assert.deepEqual({ autostart: r.autostart, running: r.running }, { autostart: "on", running: true });
  assert.ok(calls.some((c) => c.args[0] === "add" && c.args.includes(startCommand(ctx))));
  calls.length = 0;
  await install(ctx, { autostart: false, start: false });
  assert.deepEqual(calls.map((c) => c.args[0]), ["query"], "--no-autostart: the value is read, not written");
  calls.length = 0;
  await uninstall(ctx);
  assert.deepEqual(calls.map((c) => c.args[0]), ["delete"]);
});

test("dependencies: NAPS2 is found where Windows put it; the driver that lists the scanner is advised", async (t) => {
  const x86 = join("C:/Program Files (x86)", "NAPS2", "NAPS2.Console.exe");
  const lists = { wia: { code: 0, out: "\r\n" }, twain: { code: 0, out: "EPSON DS-410\r\n" } };
  const { run, calls } = fakeRun((c, a) => (a.includes("--listdevices") ? lists[a[a.indexOf("--driver") + 1]] : undefined));
  const { ctx } = await ctxFor(t, { platform: "win32", run, exists: (p) => p === x86, env: { ProgramFiles: "C:/Program Files", "ProgramFiles(x86)": "C:/Program Files (x86)" } }, null);
  ctx.paths = pathsOf({ JJJ_SCAN_BRIDGE_HOME: mkdtempSync(join(os.tmpdir(), "bridge-deps-")) }, "win32");
  t.after(() => rmSync(ctx.paths.home, { recursive: true, force: true }));
  assert.equal(findNaps2(ctx, settings(ctx)), x86);
  const d = await dependencies(ctx);
  assert.deepEqual(d.node, { ok: true, version: process.versions.node, portable: false });
  assert.deepEqual(d.naps2, { ok: true, path: x86, inSettings: false, portable: false });
  assert.deepEqual(d.scanners, { wia: { names: [], error: "" }, twain: { names: ["EPSON DS-410"], error: "" } });
  assert.deepEqual([d.driver, d.advice], ["wia", { driver: "twain" }]);
  assert.deepEqual(calls.filter((c) => c.command === x86).map((c) => c.args), [["--listdevices", "--driver", "wia"], ["--listdevices", "--driver", "twain"]]);

  // the corrections are saved in the settings file, and the other settings stay
  writeSettings(ctx, { naps2: { command: d.naps2.path } });
  writeSettings(ctx, { naps2: { driver: "twain" } });
  assert.deepEqual(readSettings(ctx), { naps2: { command: x86, driver: "twain" } });
  const after = await dependencies(ctx);
  assert.deepEqual([after.naps2.inSettings, after.driver, after.advice], [true, "twain", {}]);
  assert.throws(() => writeSettings(ctx, { sources: ["tray"] }), /sources must be/);
  assert.deepEqual(readSettings(ctx), { naps2: { command: x86, driver: "twain" } }, "a wrong value is never written");
});

test("dependencies: no NAPS2, a NAPS2 that fails — each one is said plainly", async (t) => {
  const none = await ctxFor(t, { platform: "win32", run: fakeRun().run, exists: () => false }, {});
  writeFileSync(none.ctx.paths.config, "{}");
  const d = await dependencies(none.ctx);
  assert.deepEqual({ naps2: d.naps2, scanners: d.scanners }, { naps2: { ok: false, path: "", inSettings: true, portable: false }, scanners: {} });
  assert.equal("winget" in d, false, "the setup does not use winget any more");

  assert.deepEqual(await listScanners({ run: async () => ({ code: 1, out: "", err: "Unhandled exception\r\nThe TWAIN driver is not installed.\r\n" }) }, "naps2", "twain"), { names: [], error: "The TWAIN driver is not installed." });
  assert.deepEqual(await listScanners({ run: async () => ({ code: -1, missing: true, out: "", err: "" }) }, "naps2", "wia"), { names: [], error: "NAPS2 did not start." });
  assert.deepEqual(await listScanners({ run: async () => ({ code: -1, timeout: true, out: "", err: "" }) }, "naps2", "wia"), { names: [], error: "NAPS2 did not answer in 45 seconds." });
});

test("the menu: a person types numbers; the screen shows the status, the log and what was done", async (t) => {
  const { home, port } = await ctxFor(t);
  const env = { JJJ_SCAN_BRIDGE_HOME: home };
  // 1 install (2: a feeder only), 2 status, 4 logs, 5 stop, 6 uninstall (y, keep settings: n), then the input ends
  const r = await runSetup([], { env, input: "1\n2\n\n2\n\n4\n\n5\n\n6\ny\nn\n\n" });
  assert.equal(r.code, 0, r.err);
  for (const text of [
    `JJJ Scan Bridge setup ${VERSION}`, "1. Install or update", "2. Check status", "3. Check or install dependencies", "4. Check logs", "6. Uninstall", "0. Exit",
    "2. A feeder only (for example Epson DS-410)", "Paper sources saved: feeder, duplex.", `Version ${VERSION} is installed in ${home}`, `The bridge is ON at http://127.0.0.1:${port}/`,
    `[ OK ] Bridge: ON at http://127.0.0.1:${port}/ (version ${VERSION}, process `, "Paper sources: Feeder; Feeder, both sides",
    "Log: the last 40 lines", "is running on this PC", "5. Stop the bridge", "The bridge is OFF.", "JJJ Scan Bridge is removed from this PC.",
  ]) assert.ok(r.out.includes(text), `the screen must show: ${text}\n${r.out}`);
  assert.equal(existsSync(home), false);
  assert.equal((await health(context({ env, platform: "linux" }), port)).on, false);
});

test("without the menu: one word does one thing and the exit code tells a script the result", async (t) => {
  const { home, port } = await ctxFor(t);
  const env = { JJJ_SCAN_BRIDGE_HOME: home };
  const st0 = await runSetup(["status"], { env });
  assert.equal(st0.code, 1, "not installed");
  assert.match(st0.out, /\[ !! \] Installed: no\. Select Install or update\./);
  const inst = await runSetup(["install", "--sources", "glass", "--no-start"], { env });
  assert.equal(inst.code, 0, inst.err);
  assert.match(inst.out, /Paper sources saved: glass\./);
  assert.equal((await runSetup(["status"], { env })).code, 1, "installed, but off");
  const quiet = await runSetup(["start", "--quiet"], { env });
  assert.deepEqual([quiet.code, quiet.out], [0, ""], "the start at sign-in prints nothing");
  const st1 = await runSetup(["status"], { env });
  assert.equal(st1.code, 0);
  assert.match(st1.out, new RegExp(`Open http://127\\.0\\.0\\.1:${port}/ in the browser of this PC`));
  assert.match((await runSetup(["logs", "--lines", "1"], { env })).out, /Log: the last 1 lines[\s\S]*Scanner driver: simulated/);
  assert.equal((await runSetup(["deps"], { env })).code, 0);
  const refused = await runSetup(["uninstall"], { env });
  assert.equal(refused.code, 1);
  assert.match(refused.err, /add --yes/);
  assert.equal(existsSync(join(home, "app")), true);
  assert.equal((await runSetup(["uninstall", "--yes", "--keep-settings"], { env })).code, 0);
  assert.deepEqual(readdirSync(home).sort(), ["config.json", "logs"]);
  assert.match((await runSetup(["help"], { env })).out, /setup\.cmd install/);
  const unknown = await runSetup(["reinstall"], { env });
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /Unknown command: reinstall/);
});

// ---- portable NAPS2 ----
const ZIP_BYTES = Buffer.from("a stand-in for the NAPS2 zip");
const SHA = createHash("sha256").update(ZIP_BYTES).digest("hex");
const RELEASE = { tag_name: "v8.2.1", assets: [
  { name: "naps2-8.2.1-win-x64.exe", browser_download_url: "https://github.com/x/naps2-8.2.1-win-x64.exe", digest: `sha256:${"1".repeat(64)}` },
  { name: "naps2-8.2.1-win-x64.zip", size: 90 * 1048576, browser_download_url: "https://github.com/x/naps2-8.2.1-win-x64.zip", digest: `sha256:${SHA}` },
  { name: "naps2-8.2.1-win-arm64.zip", browser_download_url: "https://github.com/x/naps2-8.2.1-win-arm64.zip", digest: `sha256:${"2".repeat(64)}` },
] };
/** fetch for the setup: GitHub's release answer and the zip. `zip` changes the bytes of the download. */
const fakeFetch = ({ release = RELEASE, zip = ZIP_BYTES, fail = "" } = {}) => {
  const asked = [];
  const fetch = async (url, init) => {
    asked.push({ url, init });
    if (fail === "offline") throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
    if (url === NAPS2_RELEASE) return { ok: true, status: 200, json: async () => release };
    return { ok: true, status: 200, arrayBuffer: async () => zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) };
  };
  return { fetch, asked };
};
/** unzip for the setup: puts NAPS2.Console.exe in an App folder, as a zip can. */
const fakeUnzip = (withExe = true) => async (ctx, file, dest) => { mkdirSync(join(dest, "App"), { recursive: true }); if (withExe) writeFileSync(join(dest, "App", "NAPS2.Console.exe"), "exe"); };

test("portable NAPS2: the zip for this PC, with its SHA-256 from GitHub", () => {
  assert.deepEqual(pickNaps2(RELEASE), { name: "naps2-8.2.1-win-x64.zip", url: "https://github.com/x/naps2-8.2.1-win-x64.zip", sha256: SHA, version: "8.2.1", size: 90 * 1048576 });
  assert.equal(pickNaps2(RELEASE, "arm64").name, "naps2-8.2.1-win-arm64.zip");
  assert.equal(pickNaps2({ assets: [{ name: "naps2-8.2.1-win-x64.msi" }] }), null, "an installer is not a portable zip");
  assert.equal(pickNaps2({ tag_name: "v8.2.1", assets: [{ name: "naps2-8.2.1-win-x64.zip", browser_download_url: "u" }] }).sha256, "", "no digest: no SHA-256");
});

test("portable NAPS2: download, SHA-256, unpack, a run of NAPS2.Console.exe, then the settings", async (t) => {
  const { fetch, asked } = fakeFetch();
  const { run, calls } = fakeRun();
  const { ctx } = await ctxFor(t, { fetch, run, unzip: fakeUnzip() }, {});
  const said = [];
  const r = await installNaps2(ctx, { say: (l) => said.push(l) });
  const exe = join(ctx.paths.naps2Dir, "App", "NAPS2.Console.exe");
  assert.deepEqual(r, { version: "8.2.1", path: exe });
  assert.equal(asked[0].init.headers["User-Agent"], "jjj-scan-bridge-setup");
  assert.deepEqual(calls.map((c) => [c.command, ...c.args]), [[join(`${ctx.paths.naps2Dir}.new`, "App", "NAPS2.Console.exe"), "--listdevices", "--driver", "wia"]], "the new NAPS2 runs once before it replaces the copy before");
  assert.equal(readSettings(ctx).naps2.command, exe, "the settings name the portable NAPS2");
  assert.equal(findNaps2(ctx, settings(ctx)), exe);
  assert.deepEqual(readdirSync(ctx.paths.deps), ["naps2"], "no zip and no unpack folder stay behind");
  assert.ok(said.some((l) => l.includes(`SHA-256 is correct: ${SHA}`)));
  writeSettings(ctx, { driver: "naps2" });
  assert.equal((await dependencies({ ...ctx, platform: "win32" })).naps2.portable, true);
});

test("portable NAPS2: nothing changes on a wrong SHA-256, no SHA-256, no zip, a NAPS2 that does not run, or no internet", async (t) => {
  const { ctx } = await ctxFor(t, { run: fakeRun().run, unzip: fakeUnzip() }, {});
  const before = readSettings(ctx);
  const cases = [
    [{ fetch: fakeFetch({ zip: Buffer.from("changed on the way") }).fetch }, /is not correct \(SHA-256 [0-9a-f]{64}, expected [0-9a-f]{64}\)\. Nothing was installed/],
    [{ fetch: fakeFetch({ release: { tag_name: "v8", assets: [{ name: "naps2-8-win-x64.zip", browser_download_url: "u" }] } }).fetch }, /GitHub gave no SHA-256/],
    [{ fetch: fakeFetch({ release: { tag_name: "v8", assets: [] } }).fetch }, /has no portable zip for Windows x64/],
    [{ fetch: fakeFetch().fetch, unzip: fakeUnzip(false) }, /has no NAPS2\.Console\.exe/],
    [{ fetch: fakeFetch().fetch, run: fakeRun(() => ({ code: -532462766, err: "You must install .NET to run this application." })).run }, /The new NAPS2 does not run \(You must install \.NET/],
    [{ fetch: fakeFetch({ fail: "offline" }).fetch }, /could not reach api\.github\.com .*ENOTFOUND/],
  ];
  for (const [over, error] of cases) {
    await assert.rejects(installNaps2({ ...ctx, ...over }), (e) => e instanceof SetupError && error.test(e.message));
    assert.deepEqual(readSettings(ctx), before);
    assert.equal(existsSync(ctx.paths.naps2Dir), false);
    assert.deepEqual(existsSync(ctx.paths.deps) ? readdirSync(ctx.paths.deps) : [], [], "no zip and no unpack folder stay behind");
  }
});

test("files in folders: findFile looks 3 levels down; inside() knows a folder from a name that starts the same", () => {
  const dir = mkdtempSync(join(os.tmpdir(), "bridge-find-"));
  mkdirSync(join(dir, "a", "b"), { recursive: true });
  writeFileSync(join(dir, "a", "b", "NAPS2.Console.exe"), "");
  assert.equal(findFile(dir, "naps2.console.exe"), join(dir, "a", "b", "NAPS2.Console.exe"));
  assert.equal(findFile(dir, "NAPS2.Console.exe", 1), "");
  assert.equal(inside(join(dir, "a", "x"), dir), true);
  assert.equal(inside(`${dir}-other/x`, dir), false);
  assert.equal(inside(dir, dir), false);
  rmSync(dir, { recursive: true, force: true });
});

test("settings: the copy of the scans, the page size, the profile, the driver and the Auto Scan wait, with and without the menu", async (t) => {
  const { home } = await ctxFor(t);
  const env = { JJJ_SCAN_BRIDGE_HOME: home, USERPROFILE: home };
  const backup = join(home, "copies");
  const set = await runSetup(["settings", "--backup", "on", "--backup-folder", backup, "--keep-days", "14", "--page-size", "215.9x393.7mm", "--profile", "JJJ Receipts", "--driver", "TWAIN", "--wait-minutes", "20"], { env });
  assert.equal(set.code, 0, set.err);
  assert.match(set.out, new RegExp(`Copy of the scans: on, ${backup.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")} \\(kept 14 days\\)`));
  assert.match(set.out, /Scanner driver: TWAIN; page size for NAPS2: 215\.9x393\.7mm; NAPS2 profile: JJJ Receipts/);
  assert.match(set.out, /Auto Scan waits for paper: 20 minute/);
  const ctx = context({ env, platform: "linux" });
  assert.deepEqual(readSettings(ctx).backup, { enabled: true, folder: backup, keepDays: 14 });
  assert.equal(existsSync(backup), true, "the folder is made");
  assert.equal((await runSetup(["settings", "--page-size", "none", "--backup", "off"], { env })).code, 0);
  assert.equal(settings(ctx).naps2.pageSize, "");
  assert.equal(settings(ctx).backup.enabled, false);
  assert.equal(settings(ctx).backup.folder, backup, "off keeps the folder for the next time");
  const bad = await runSetup(["settings", "--keep-days", "0"], { env });
  assert.equal(bad.code, 1);
  assert.match(bad.err, /keepDays/);
  const badSize = await runSetup(["settings", "--page-size", "auto"], { env });
  assert.deepEqual([badSize.code, /NAPS2 does not take the page size "auto"/.test(badSize.err)], [1, true]);
  assert.equal(settings(ctx).naps2.pageSize, "", "a wrong page size changes nothing");
  const badDriver = await runSetup(["settings", "--driver", "escl"], { env });
  assert.deepEqual([badDriver.code, /--driver must be wia or twain/.test(badDriver.err)], [1, true]);
  assert.equal(settings(ctx).naps2.driver, "twain", "a wrong driver changes nothing");
  // the menu: 7 Settings, 1 copy on (Enter: the folder before), 5 wait 45, 6 driver wia, 0 back, 0 exit
  const menu = await runSetup([], { env, input: "7\n1\n\n5\n45\n6\nwia\n0\n0\n" });
  assert.equal(menu.code, 0, menu.err);
  assert.ok(menu.out.includes("7. Settings (copy of the scans, page size, driver, Auto Scan)"));
  assert.ok(menu.out.includes("6. Scanner driver: TWAIN (Epson DS scanners: TWAIN)"));
  assert.deepEqual([settings(ctx).backup.enabled, settings(ctx).wait.minutes, settings(ctx).naps2.driver], [true, 45, "wia"]);
});

// ---- the receipt settings ----
const FAKE_NAPS2 = fileURLToPath(new URL("./fixtures/fake-naps2.mjs", import.meta.url));
/** The <ScanProfile> blocks of a profiles file, as { name, autoCrop, driver }. */
const profilesIn = (file) => [...readFileSync(file, "utf8").matchAll(/<ScanProfile>([\s\S]*?)<\/ScanProfile>/g)].map(([, b]) => ({ name: b.match(/<DisplayName>(.*?)<\/DisplayName>/)?.[1], autoCrop: /<AutoCrop>true<\/AutoCrop>/.test(b), driver: b.match(/<DriverName>(.*?)<\/DriverName>/)?.[1] }));

test("the receipt profile: NAPS2's own file format; other profiles stay; the file before stays beside it", (t) => {
  const dir = mkdtempSync(join(os.tmpdir(), "naps2-profiles-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "Data", "profiles.xml");
  // no file: a new one, as NAPS2 writes it (root ArrayOfScanProfile, one ScanProfile; NAPS2 ProfileManagerTests)
  assert.deepEqual(writeReceiptProfile(file, "twain"), { file, changed: true });
  const text = readFileSync(file, "utf8");
  assert.match(text, /^<\?xml version="1\.0"\?>\n<ArrayOfScanProfile xmlns:xsi="http:\/\/www\.w3\.org\/2001\/XMLSchema-instance"/);
  assert.match(text, /<Version>2<\/Version>/, "ScanProfile.CURRENT_VERSION: NAPS2 does not upgrade it");
  assert.deepEqual(profilesIn(file), [{ name: RECEIPT_PROFILE, autoCrop: true, driver: "twain" }]);
  assert.equal(existsSync(`${file}.before-jjj`), false, "there was no file before");
  assert.deepEqual(writeReceiptProfile(file, "twain"), { file, changed: false }, "the second time: no change");

  // a file of the person: their profiles stay, ours comes last; a BOM is no problem
  const theirs = `﻿<?xml version="1.0" encoding="utf-8"?>\n<ArrayOfScanProfile xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n  <ScanProfile>\n    <Device>\n      <ID>{6BDD1FC6}\\0000</ID>\n      <Name>EPSON DS-410</Name>\n    </Device>\n    <DriverName>wia</DriverName>\n    <DisplayName>My scans</DisplayName>\n    <IsDefault>true</IsDefault>\n  </ScanProfile>\n</ArrayOfScanProfile>\n`;
  writeFileSync(file, theirs);
  writeReceiptProfile(file, "wia");
  assert.deepEqual(profilesIn(file), [{ name: "My scans", autoCrop: false, driver: "wia" }, { name: RECEIPT_PROFILE, autoCrop: true, driver: "wia" }]);
  assert.match(readFileSync(file, "utf8"), /<IsDefault>true<\/IsDefault>/, "the default profile of the person stays the default");
  assert.equal(readFileSync(`${file}.before-jjj`, "utf8"), theirs.slice(1), "the file before the first change");
  // ours again with another driver: replaced, not added; the copy of the first file stays
  writeReceiptProfile(file, "twain");
  assert.deepEqual(profilesIn(file).map((p) => [p.name, p.driver]), [["My scans", "wia"], [RECEIPT_PROFILE, "twain"]]);
  assert.equal(readFileSync(`${file}.before-jjj`, "utf8"), theirs.slice(1));
  // an empty list that NAPS2 wrote as <ArrayOfScanProfile ... />
  writeFileSync(file, `<?xml version="1.0"?>\n<ArrayOfScanProfile xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" />\n`);
  writeReceiptProfile(file);
  assert.deepEqual(profilesIn(file).map((p) => p.name), [RECEIPT_PROFILE]);
  // the very old form (NAPS2 4): never changed
  writeFileSync(file, `<?xml version="1.0"?>\n<ArrayOfScanSettings></ArrayOfScanSettings>\n`);
  assert.throws(() => writeReceiptProfile(file), (e) => e instanceof SetupError && /older form/.test(e.message));
  assert.match(readFileSync(file, "utf8"), /ArrayOfScanSettings/);
});

test("the receipt profile: in Data\\ of the portable NAPS2, else in the NAPS2 folder of the Windows user", (t) => {
  const dir = mkdtempSync(join(os.tmpdir(), "naps2-place-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const portable = join(dir, "deps", "naps2", "App", "NAPS2.Console.exe");
  mkdirSync(join(dir, "deps", "naps2", "Data"), { recursive: true });
  const ctx = context({ env: { APPDATA: join(dir, "Roaming") }, platform: "linux" });
  assert.equal(naps2ProfilesFile(ctx, portable), join(dir, "deps", "naps2", "Data", "profiles.xml"));
  assert.equal(naps2ProfilesFile(ctx, join(dir, "Program Files", "NAPS2", "NAPS2.Console.exe")), join(dir, "Roaming", "NAPS2", "profiles.xml"));
  assert.equal(isEpsonDs("EPSON DS-410"), true);
  assert.equal(isEpsonDs("TWAIN2 FreeImage Software Scanner"), false);
  assert.equal(isEpsonDs("EPSON L3250 Series"), false, "a printer with a flatbed is not a DS scanner");
});

test("the receipt plan: an Epson DS scanner on TWAIN gets TWAIN, a receipt-long page and Auto-crop; the admin's choices stay", async (t) => {
  const { ctx } = await ctxFor(t, {}, null);
  const d = (twain, wia = twain) => ({ naps2: { ok: true, path: "/x/NAPS2.Console.exe" }, scanners: { wia: { names: wia, error: "" }, twain: { names: twain, error: "" } } });
  let plan = receiptPlan(ctx, d(["EPSON DS-410"]));
  assert.deepEqual([plan.driver, plan.pageSize, plan.profile], ["twain", RECEIPT_PAGE, RECEIPT_PROFILE]);
  assert.deepEqual(plan.changes, [
    "Scan with TWAIN (Epson Scan 2): EPSON DS-410. The user guide of the Epson DS scanners says not to use WIA.",
    "Scan a page of 215.9 x 393.7 mm, the longest receipt of the scanner.",
    `Use the NAPS2 profile "${RECEIPT_PROFILE}": NAPS2 cuts each page to the paper (Auto-crop).`,
  ]);
  // another scanner: Auto-crop only, the driver and the page size stay
  plan = receiptPlan(ctx, d([], ["Canon DR-C225"]));
  assert.deepEqual([plan.driver, plan.pageSize, plan.profile, plan.changes.length], ["", "", RECEIPT_PROFILE, 1]);
  assert.match(plan.notes.join(" "), /TWAIN lists no Epson DS scanner/);
  // the admin set a page size and their own profile: both stay, and the plan says so
  writeSettings(ctx, { naps2: { driver: "twain", pageSize: "a4", profile: "My scans" } });
  plan = receiptPlan(ctx, d(["EPSON DS-410"]));
  assert.deepEqual([plan.driver, plan.pageSize, plan.profile, plan.changes], ["", "", "", []]);
  assert.deepEqual(plan.notes, ["The page size stays a4: it was set in the settings.", 'The NAPS2 profile stays "My scans": it was set in the settings.']);
  // no NAPS2, the simulated scanner: nothing
  assert.deepEqual(receiptPlan(ctx, { naps2: { ok: false } }).changes, []);
  assert.deepEqual(receiptPlan(ctx, { simulated: true, naps2: { ok: true } }).changes, []);
});

test("the receipt settings: the profile file, then the settings; an old NAPS2 is named; a run again changes nothing", async (t) => {
  const { ctx } = await ctxFor(t, {}, null);
  const dir = mkdtempSync(join(os.tmpdir(), "naps2-apply-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const exe = join(dir, "naps2", "App", "NAPS2.Console.exe");
  mkdirSync(join(dir, "naps2", "Data"), { recursive: true });
  let version = "NAPS2 8.6.1";
  const { run, calls } = fakeRun((c, a) => (a.includes("--version") ? { err: version } : undefined));
  const c = { ...ctx, run };
  const d = { naps2: { ok: true, path: exe }, scanners: { wia: { names: ["EPSON DS-410"], error: "" }, twain: { names: ["EPSON DS-410"], error: "" } } };
  const r = await applyReceipts(c, d);
  assert.equal(r.profileFile, join(dir, "naps2", "Data", "profiles.xml"));
  assert.deepEqual(profilesIn(r.profileFile), [{ name: RECEIPT_PROFILE, autoCrop: true, driver: "twain" }]);
  assert.deepEqual(readSettings(ctx).naps2, { driver: "twain", pageSize: RECEIPT_PAGE, profile: RECEIPT_PROFILE });
  assert.deepEqual(calls.map((x) => x.args), [["--version"]]);
  assert.equal(r.version, "8.6.1");
  assert.deepEqual(r.notes, []);
  // again (a new portable NAPS2 has an empty Data folder): the profile is written again, the settings do not change
  rmSync(r.profileFile);
  const again = await applyReceipts(c, d);
  assert.deepEqual([again.changes, existsSync(r.profileFile)], [[], true]);
  // NAPS2 7: the profile is written, and the note says that Auto-crop needs 8.5 or later
  version = "NAPS2 7.4.3";
  assert.match((await applyReceipts(c, d)).notes.join(" "), /NAPS2 7\.4\.3 has no Auto-crop \(NAPS2 8\.5 or later has it\)/);
  assert.equal(await naps2Version({ run: async () => ({ code: 0, out: "", err: "" }) }, "x"), "", "no version: no note");
});

test("setup.cmd receipts and deps --install: the receipt settings without a question (the installer runs deps --install)", async (t) => {
  const { home } = await ctxFor(t, {}, null);
  const appdata = join(home, "Roaming");
  writeFileSync(join(home, "config.json"), JSON.stringify({ driver: "naps2", port: await freePort(), naps2: { command: process.execPath, commandArgs: [FAKE_NAPS2] } }));
  const env = { JJJ_SCAN_BRIDGE_HOME: home, APPDATA: appdata, FAKE_NAPS2_DEVICES: "EPSON DS-410" };
  const r = await runSetup(["receipts"], { env });
  assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out, /The receipt settings scan the whole receipt at its own size:\n {4}1\. Scan with TWAIN \(Epson Scan 2\): EPSON DS-410/);
  assert.match(r.out, /The NAPS2 profile "JJJ Receipts" \(Auto-crop\) is in .*NAPS2.profiles\.xml/);
  assert.match(r.out, /The receipt settings are saved\./);
  const ctx = context({ env, platform: "linux" });
  assert.deepEqual([settings(ctx).naps2.driver, settings(ctx).naps2.pageSize, settings(ctx).naps2.profile], ["twain", RECEIPT_PAGE, RECEIPT_PROFILE]);
  assert.deepEqual(profilesIn(join(appdata, "NAPS2", "profiles.xml")).map((p) => p.name), [RECEIPT_PROFILE]);
  // deps --install does the same, and a second time it changes no setting
  const deps = await runSetup(["deps", "--install"], { env });
  assert.equal(deps.code, 0, deps.err + deps.out);
  assert.match(deps.out, /The NAPS2 profile "JJJ Receipts" \(Auto-crop\) is in/);
  assert.doesNotMatch(deps.out, /The receipt settings are saved/);
  // the menu asks first: "n" changes nothing
  writeFileSync(join(home, "config.json"), JSON.stringify({ driver: "naps2", port: await freePort(), naps2: { command: process.execPath, commandArgs: [FAKE_NAPS2] } }));
  const menu = await runSetup([], { env, input: "3\nn\n\n0\n" });
  assert.equal(menu.code, 0, menu.err);
  assert.match(menu.out, /Use the receipt settings\? \(y\/n\):/);
  assert.match(menu.out, /The receipt settings are not changed\./);
  assert.equal(settings(ctx).naps2.driver, "wia");
});
