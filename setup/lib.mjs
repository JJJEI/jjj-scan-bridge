// JJJ Scan Bridge — what the setup program does (setup.mjs is the screen; this file is the work).
// Install or update, status, dependencies, start, stop, logs, uninstall. Node.js only, no packages.
//
// Where an installed bridge lives (one Windows user, no administrator rights necessary):
//   %LOCALAPPDATA%\JJJ Scan Bridge\app\          the program (an update replaces this folder only)
//   %LOCALAPPDATA%\JJJ Scan Bridge\config.json   the settings (kept by an update)
//   %LOCALAPPDATA%\JJJ Scan Bridge\logs\         bridge.log and one older file
//   %LOCALAPPDATA%\JJJ Scan Bridge\deps\         portable Node.js (setup.cmd) and portable NAPS2 (Dependencies), when
//                                                the setup downloaded them: no winget, no administrator rights
// The bridge starts when the user signs in to Windows: one value in the Run key of that user.
// Every function takes `ctx` (context()): tests give their own folders and a stand-in for the Windows programs.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../core/config.mjs";
import { parseDevices } from "../core/naps2.mjs";

export const APP = "JJJ Scan Bridge";
/** The folder this setup program is in: an unpacked download, or the installed copy. */
export const SOURCE = fileURLToPath(new URL("..", import.meta.url));
/** What an install copies. Tests, `config.json` and `node_modules` stay behind. */
export const FILES = ["bin", "core", "fixtures", "scripts", "setup", "package.json", "README.md", "CHANGELOG.md", "LICENSE", "config.example.json", "setup.cmd", "start-scan-bridge.cmd"];
export const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const NODE_MIN = 20;
/** Where the setup gets portable NAPS2: the latest release of the NAPS2 project on GitHub (its zip, with its SHA-256). */
export const NAPS2_RELEASE = "https://api.github.com/repos/cyanfish/naps2/releases/latest";

export class SetupError extends Error {}

/** Runs a program to its end. Never throws: a program that is not on the PC gives { missing: true }. */
export function runProgram(command, args, { timeoutMs = 60000, inherit = false } = {}) {
  return new Promise((done) => {
    let child, out = "", err = "", ended = false;
    const end = (v) => { if (ended) return; ended = true; clearTimeout(timer); done(v); };
    try { child = spawn(command, args, { windowsHide: true, stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"] }); }
    catch { return end({ code: -1, out, err, missing: true }); }
    const timer = setTimeout(() => { child.kill(); end({ code: -1, out, err, timeout: true }); }, timeoutMs);
    child.stdout?.on("data", (d) => { out += d; });
    child.stderr?.on("data", (d) => { err += d; });
    child.on("error", () => end({ code: -1, out, err, missing: true }));
    child.on("close", (code) => end({ code, out, err }));
  });
}

/** Starts a program that keeps running after the setup program ends, without a window. */
export function startDetached(command, args, { cwd } = {}) {
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true, cwd });
  child.on("error", () => {}); // start() sees that the bridge does not answer
  child.unref();
  return child.pid;
}

/** The folders of an installed bridge. `JJJ_SCAN_BRIDGE_HOME` puts them somewhere else (tests; a special PC). */
export function pathsOf(env = process.env, platform = process.platform) {
  const home = env.JJJ_SCAN_BRIDGE_HOME
    || (platform === "win32" ? join(env.LOCALAPPDATA || join(env.USERPROFILE || os.homedir(), "AppData", "Local"), APP) : join(env.XDG_DATA_HOME || join(os.homedir(), ".local", "share"), "jjj-scan-bridge"));
  const deps = join(home, "deps");
  return { home, app: join(home, "app"), config: join(home, "config.json"), logs: join(home, "logs"), log: join(home, "logs", "bridge.log"), deps, nodeDir: join(deps, "node"), naps2Dir: join(deps, "naps2") };
}

export function context(over = {}) {
  const env = over.env || process.env, platform = over.platform || process.platform;
  return {
    env, platform, source: SOURCE, node: process.execPath, nodeVersion: process.versions.node,
    run: runProgram, startDetached, fetch: globalThis.fetch, exists: existsSync, unzip,
    wait: (ms) => new Promise((r) => setTimeout(r, ms)), kill: (pid) => process.kill(pid),
    ...over, paths: over.paths || pathsOf(env, platform),
  };
}

const readJson = (file) => { try { return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { return null; } }; // Notepad can put a mark (BOM) at the start
export const versionIn = (folder) => String(readJson(join(folder, "package.json"))?.version || "");
export const sourceVersion = (ctx) => versionIn(ctx.source);
export const installedVersion = (ctx) => versionIn(ctx.paths.app);

/** The settings file of the installed bridge as written ({} when there is none). Throws SetupError on bad JSON. */
export function readSettings(ctx) {
  if (!existsSync(ctx.paths.config)) return {};
  const v = readJson(ctx.paths.config);
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new SetupError(`The settings file is not correct JSON: ${ctx.paths.config}. Correct it, or delete it to use the defaults.`);
  return v;
}
/** Changes some settings and keeps the others. `patch`: { sources } or { naps2: { driver } } or { backup: { enabled } } … */
export function writeSettings(ctx, patch) {
  const now = readSettings(ctx);
  const next = { ...now, ...patch };
  for (const k of ["naps2", "backup", "wait"]) if (patch[k]) next[k] = { ...(now[k] || {}), ...patch[k] };
  loadConfig({ over: next }); // a wrong value stops here with a plain sentence
  mkdirSync(ctx.paths.home, { recursive: true });
  writeFileSync(ctx.paths.config, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}
/** The settings the bridge will use: the defaults and the settings file. */
export const settings = (ctx) => loadConfig({ over: readSettings(ctx) });

/**
 * Who answers on the port of the bridge: { on: true, ...health } for the bridge, { on: false, foreign: true } for
 * another program, { on: false } for nobody.
 */
export async function health(ctx, port = settings(ctx).port) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 2000);
  try {
    const res = await ctx.fetch(`http://127.0.0.1:${port}/health`, { signal: stop.signal, cache: "no-store" });
    const body = await res.json().catch(() => null);
    return body && body.name === APP ? { on: true, ...body } : { on: false, foreign: true };
  } catch (e) { return { on: false, foreign: e?.name === "SyntaxError" }; }
  finally { clearTimeout(timer); }
}

// ---- starts when the user signs in (Windows) ----
/** The command Windows runs at sign-in: the setup program of the installed copy starts the bridge without a window. */
export const startCommand = (ctx) => `"${ctx.node}" "${join(ctx.paths.app, "setup", "setup.mjs")}" start --quiet`;
/** "on", "off", or "none" (not Windows: start the bridge yourself). */
export async function autostart(ctx) {
  if (ctx.platform !== "win32") return "none";
  const r = await ctx.run("reg", ["query", RUN_KEY, "/v", APP], { timeoutMs: 15000 });
  return r.code === 0 ? "on" : "off";
}
export async function setAutostart(ctx, on) {
  if (ctx.platform !== "win32") return "none";
  const r = on
    ? await ctx.run("reg", ["add", RUN_KEY, "/v", APP, "/t", "REG_SZ", "/d", startCommand(ctx), "/f"], { timeoutMs: 15000 })
    : await ctx.run("reg", ["delete", RUN_KEY, "/v", APP, "/f"], { timeoutMs: 15000 });
  if (on && r.code !== 0) throw new SetupError(`Windows did not save the start at sign-in: ${(r.err || r.out || "reg.exe failed").trim().slice(0, 200)}`);
  return on ? "on" : "off";
}

// ---- start and stop ----
const tailOf = (file, n) => { try { return readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).slice(-n); } catch { return []; } };
/** The last `n` lines of the log of the installed bridge, oldest first. */
export const logLines = (ctx, n = 40) => tailOf(ctx.paths.log, n);

/** Starts the installed bridge. Returns { already } | { started, pid, port }. Throws SetupError with the reason. */
export async function start(ctx) {
  if (!installedVersion(ctx)) throw new SetupError("The bridge is not installed on this PC. Select Install first.");
  const port = settings(ctx).port;
  const h = await health(ctx, port);
  if (h.on) return { already: true, pid: h.pid, port, version: h.version };
  if (h.foreign) throw new SetupError(`Another program uses the port ${port} on this PC. Stop that program, or change "port" in ${ctx.paths.config} (the web app must then use the same port).`);
  mkdirSync(ctx.paths.logs, { recursive: true });
  ctx.startDetached(ctx.node, [join(ctx.paths.app, "bin", "scan-bridge.mjs"), "--home", ctx.paths.home], { cwd: ctx.paths.home });
  for (let i = 0; i < 24; i++) {
    await ctx.wait(500);
    const now = await health(ctx, port);
    if (now.on) return { started: true, pid: now.pid, port, version: now.version };
  }
  const lines = logLines(ctx, 5);
  throw new SetupError(`The bridge did not start.${lines.length ? ` The last log lines:\n${lines.map((l) => `    ${l}`).join("\n")}` : ` Look at the log: ${ctx.paths.log}`}`);
}

/** Stops the bridge that answers on the port. Returns { wasOn }. Only a process that says it is the bridge is stopped. */
export async function stop(ctx) {
  let port;
  try { port = settings(ctx).port; } catch { port = loadConfig().port; }
  const h = await health(ctx, port);
  if (!h.on) return { wasOn: false, foreign: !!h.foreign };
  try { ctx.kill(h.pid); } catch (e) { throw new SetupError(`Windows did not stop the bridge (process ${h.pid}): ${e.message}`); }
  for (let i = 0; i < 20; i++) {
    await ctx.wait(250);
    if (!(await health(ctx, port)).on) return { wasOn: true, pid: h.pid };
  }
  throw new SetupError(`The bridge (process ${h.pid}) did not stop. Stop it in the Task Manager (node.exe), then try again.`);
}

// ---- install, update, uninstall ----
const major = (v) => Number(String(v).split(".")[0]) || 0;
/** Is `file` in `folder` (or in one of its folders)? */
export const inside = (file, folder) => { if (!file || !folder) return false; const r = relative(resolve(folder), resolve(file)); return !!r && !r.startsWith("..") && !isAbsolute(r); };
const same = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();

/**
 * Installs the bridge from the folder of this setup program, or updates the installed one. The settings and the logs
 * are kept. `opt`: { sources: ["feeder","duplex"] to save the paper sources, autostart (true), start (true) }.
 * Returns { was, now, autostart, running, notes }.
 */
export async function install(ctx, opt = {}) {
  if (major(ctx.nodeVersion) < NODE_MIN) throw new SetupError(`Node.js ${ctx.nodeVersion} is too old. The bridge needs Node.js ${NODE_MIN} or later. Select Check or install dependencies.`);
  if (same(ctx.source, ctx.paths.app)) throw new SetupError("This is the installed copy. To update, open setup.cmd in the folder of the new version.");
  const now = sourceVersion(ctx);
  if (!now) throw new SetupError(`This folder is not complete (no package.json): ${ctx.source}. Unpack the download again.`);
  readSettings(ctx); // bad JSON in the settings file stops the install before a file changes
  const was = installedVersion(ctx);
  const notes = [];
  await stop(ctx).then((r) => { if (r.wasOn) notes.push("The bridge was on. It was stopped for the update."); });

  const fresh = `${ctx.paths.app}.new`;
  mkdirSync(ctx.paths.home, { recursive: true });
  rmSync(fresh, { recursive: true, force: true });
  mkdirSync(fresh, { recursive: true });
  for (const name of FILES) if (existsSync(join(ctx.source, name))) cpSync(join(ctx.source, name), join(fresh, name), { recursive: true });
  try { rmSync(ctx.paths.app, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  catch (e) { rmSync(fresh, { recursive: true, force: true }); throw new SetupError(`Windows did not let the setup replace the program folder (${e.code || e.message}). Close every window that uses ${ctx.paths.app}, then try again.`); }
  renameSync(fresh, ctx.paths.app);
  mkdirSync(ctx.paths.logs, { recursive: true });

  if (opt.sources) { writeSettings(ctx, { sources: opt.sources }); notes.push(`Paper sources saved: ${opt.sources.join(", ")}.`); }
  const auto = opt.autostart === false ? await autostart(ctx) : await setAutostart(ctx, true);
  let running = false;
  if (opt.start !== false) { const r = await start(ctx); running = !!(r.started || r.already); }
  return { was, now, autostart: auto, running, notes };
}

/** Removes the bridge. `keepSettings`: the settings file and the logs stay. Returns { wasInstalled, kept }. */
export async function uninstall(ctx, { keepSettings = false } = {}) {
  const wasInstalled = !!installedVersion(ctx) || existsSync(ctx.paths.home);
  await stop(ctx);
  await setAutostart(ctx, false);
  try { process.chdir(os.tmpdir()); } catch { /* the folder can still be removed */ }
  const target = keepSettings ? ctx.paths.app : ctx.paths.home;
  // The portable Node.js that runs this setup program cannot be deleted while it runs: it stays, and the person is told.
  const busy = !keepSettings && inside(ctx.node, ctx.paths.home) ? ctx.paths.nodeDir : "";
  const remove = (p) => rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  try {
    if (!busy) remove(target);
    else for (const p of [...readdirSync(ctx.paths.home).filter((n) => n !== "deps").map((n) => join(ctx.paths.home, n)), ...readdirSync(ctx.paths.deps).filter((n) => n !== "node").map((n) => join(ctx.paths.deps, n))]) remove(p);
  } catch (e) { throw new SetupError(`Windows did not let the setup remove ${target} (${e.code || e.message}). Close every window that uses this folder, then delete it yourself.`); }
  return { wasInstalled, kept: keepSettings && existsSync(ctx.paths.home) ? ctx.paths.home : "", ...(busy ? { left: busy } : {}) };
}

// ---- dependencies ----
/** Where NAPS2's command-line program can be on a Windows PC. The path of the settings comes first. */
export function naps2Places(ctx, cfg) {
  const e = ctx.env, at = (base) => (base ? join(base, "NAPS2", "NAPS2.Console.exe") : "");
  const portable = ctx.paths?.naps2Dir ? findFile(ctx.paths.naps2Dir, CONSOLE) : "";
  return [...new Set([cfg.naps2.command, portable, at(e.ProgramFiles), at(e["ProgramFiles(x86)"]), at(e.ProgramW6432), e.LOCALAPPDATA ? join(e.LOCALAPPDATA, "Programs", "NAPS2", "NAPS2.Console.exe") : ""].filter(Boolean))];
}
const CONSOLE = "NAPS2.Console.exe";
/** The first file with this name in `dir` or in its folders (3 levels at most). "" when there is none. */
export function findFile(dir, name, depth = 3) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return ""; }
  const hit = entries.find((e) => e.isFile() && e.name.toLowerCase() === name.toLowerCase());
  if (hit) return join(dir, hit.name);
  if (depth <= 0) return "";
  for (const e of entries) if (e.isDirectory()) { const f = findFile(join(dir, e.name), name, depth - 1); if (f) return f; }
  return "";
}
export const findNaps2 = (ctx, cfg) => naps2Places(ctx, cfg).find((p) => ctx.exists(p)) || "";

/** The scanners that NAPS2 lists with one driver ("wia" or "twain"): { names, error }. */
export async function listScanners(ctx, command, driver, commandArgs = []) {
  const r = await ctx.run(command, [...commandArgs, "--listdevices", "--driver", driver], { timeoutMs: 45000 });
  if (r.missing) return { names: [], error: "NAPS2 did not start." };
  if (r.timeout) return { names: [], error: "NAPS2 did not answer in 45 seconds." };
  if (r.code !== 0) return { names: [], error: `${r.err}\n${r.out}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-1)[0]?.slice(0, 200) || `NAPS2 ended with the code ${r.code}.` };
  return { names: parseDevices(r.out), error: "" };
}

/**
 * What the bridge needs on this PC. Returns { node, naps2, scanners, driver, advice }:
 *   node:     { ok, version, portable }   portable: the Node.js that setup.cmd downloaded (deps\node)
 *   naps2:    { ok, path, inSettings }   inSettings false: found, but the settings name another place
 *   scanners: { wia: { names, error }, twain: { names, error } }   (only when NAPS2 is there)
 *   driver:   the NAPS2 driver of the settings; advice.driver: the driver that lists a scanner, when the other one does
 */
export async function dependencies(ctx) {
  const cfg = settings(ctx);
  const node = { ok: major(ctx.nodeVersion) >= NODE_MIN, version: ctx.nodeVersion, portable: inside(ctx.node, ctx.paths.deps) };
  if (cfg.driver === "simulated") return { node, simulated: true, naps2: { ok: true, path: "", inSettings: true }, scanners: {}, driver: "simulated", advice: {} };
  const path = findNaps2(ctx, cfg);
  const naps2 = { ok: !!path, path, inSettings: !path || path === cfg.naps2.command, portable: !!path && inside(path, ctx.paths.deps) };
  const scanners = {}, advice = {};
  if (path) {
    for (const d of ["wia", "twain"]) scanners[d] = await listScanners(ctx, path, d, cfg.naps2.commandArgs);
    const mine = cfg.naps2.driver || "wia", other = mine === "wia" ? "twain" : "wia";
    if (!scanners[mine]?.names.length && scanners[other]?.names.length) advice.driver = other;
  }
  return { node, naps2, scanners, driver: cfg.naps2.driver || "wia", advice };
}

// ---- the receipt settings: the whole receipt, at its own size ----
// A long receipt was cut at the bottom: WIA scanned a fixed page (Letter or A4). The user guide of the Epson DS
// scanners says to scan with Epson Scan 2 (TWAIN), not WIA. So, for an Epson DS scanner, the bridge scans with TWAIN on a
// page as long as a receipt can be, and NAPS2 then cuts each page to the paper (Auto-crop, NAPS2 8.5 or later).
/** The NAPS2 profile that the setup makes: Auto-crop on. The bridge still sends driver, device, source, dpi and colour. */
export const RECEIPT_PROFILE = "JJJ Receipts";
/** The longest receipt of the Epson DS-410 (215.9 x 393.7 mm). A shorter page gets white space, which Auto-crop cuts. */
export const RECEIPT_PAGE = "215.9x393.7mm";
/** An Epson DS scanner (for example "EPSON DS-410"). */
export const isEpsonDs = (name) => /\bEPSON\b.*\bDS-\d/i.test(String(name || ""));

/** Where NAPS2 keeps its profiles: Data\ beside App\ for the portable zip, else %APPDATA%\NAPS2 (NAPS2 Paths.cs). */
export function naps2ProfilesFile(ctx, command) {
  const portable = join(dirname(command), "..", "Data");
  if (ctx.exists(portable) || ctx.exists(join(dirname(command), "..", "NAPS2.Portable.exe"))) return join(portable, "profiles.xml");
  return join(ctx.env.APPDATA || join(ctx.env.USERPROFILE || os.homedir(), "AppData", "Roaming"), "NAPS2", "profiles.xml");
}

const PROFILE_XML = (driver) => `  <ScanProfile>
    <Version>2</Version>
    <DisplayName>${RECEIPT_PROFILE}</DisplayName>
    <DriverName>${driver}</DriverName>
    <AutoCrop>true</AutoCrop>
  </ScanProfile>`;
const MINE = new RegExp(`[ \\t]*<ScanProfile(?:\\s[^>]*)?>(?:(?!</ScanProfile>)[\\s\\S])*?<DisplayName>${RECEIPT_PROFILE}</DisplayName>[\\s\\S]*?</ScanProfile>`);

/**
 * Puts the profile "JJJ Receipts" in the profiles file of NAPS2 (profiles.xml: <ArrayOfScanProfile>, one <ScanProfile>
 * for each profile). The other profiles stay as they are; a profile with this name is replaced. The file before the
 * first change stays beside it as profiles.xml.before-jjj. Returns { file, changed }. Throws SetupError.
 */
export function writeReceiptProfile(file, driver = "twain") {
  const block = PROFILE_XML(driver === "wia" ? "wia" : "twain");
  const text = existsSync(file) ? readFileSync(file, "utf8").replace(/^\uFEFF/, "") : "";
  let next;
  if (!text.trim()) next = `<?xml version="1.0"?>\n<ArrayOfScanProfile xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">\n${block}\n</ArrayOfScanProfile>\n`;
  else if (MINE.test(text)) next = text.replace(MINE, block);
  else if (/<ArrayOfScanProfile\b[^>]*\/>/.test(text)) next = text.replace(/<ArrayOfScanProfile\b([^>]*?)\s*\/>/, `<ArrayOfScanProfile$1>\n${block}\n</ArrayOfScanProfile>`);
  else if (text.includes("</ArrayOfScanProfile>")) next = text.replace("</ArrayOfScanProfile>", `${block}\n</ArrayOfScanProfile>`);
  else throw new SetupError(`NAPS2 keeps its profiles in an older form in ${file}. Open the NAPS2 window once and close it, then try again.`);
  if (next === text) return { file, changed: false };
  mkdirSync(dirname(file), { recursive: true });
  if (text && !existsSync(`${file}.before-jjj`)) writeFileSync(`${file}.before-jjj`, text);
  writeFileSync(file, next);
  return { file, changed: true };
}

/** The version of a NAPS2 (from `--version`), for example "8.6.1"; "" when it does not say. */
export async function naps2Version(ctx, command, commandArgs = []) {
  const r = await ctx.run(command, [...commandArgs, "--version"], { timeoutMs: 30000 });
  return `${r.out || ""}\n${r.err || ""}`.match(/\b(\d+\.\d+(?:\.\d+)?)\b/)?.[1] || "";
}
const older = (v, than) => { const a = v.split(".").map(Number), b = than.split(".").map(Number); for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0); return false; };

/**
 * What the receipt settings change on this PC, from dependencies(): { changes: [sentences], notes: [sentences],
 * driver, pageSize, profile }. No changes: nothing to do. The admin's own profile or page size is never replaced.
 *   driver:   "twain" when TWAIN lists an Epson DS scanner (the bridge then offers the TWAIN names)
 *   pageSize: RECEIPT_PAGE with TWAIN and an Epson DS scanner, when no page size is set
 *   profile:  RECEIPT_PROFILE, when no other profile is set
 */
export function receiptPlan(ctx, d) {
  const plan = { changes: [], notes: [], driver: "", pageSize: "", profile: "" };
  if (d.simulated || !d.naps2.ok) return plan;
  const cfg = settings(ctx);
  const epson = (d.scanners.twain?.names || []).find(isEpsonDs);
  const driver = epson ? "twain" : cfg.naps2.driver || "wia";
  if (epson && cfg.naps2.driver !== "twain") { plan.driver = "twain"; plan.changes.push(`Scan with TWAIN (Epson Scan 2): ${epson}. The user guide of the Epson DS scanners says not to use WIA.`); }
  if (epson && !cfg.naps2.pageSize) { plan.pageSize = RECEIPT_PAGE; plan.changes.push(`Scan a page of ${RECEIPT_PAGE.replace("x", " x ").replace("mm", " mm")}, the longest receipt of the scanner.`); }
  else if (cfg.naps2.pageSize && cfg.naps2.pageSize !== RECEIPT_PAGE) plan.notes.push(`The page size stays ${cfg.naps2.pageSize}: it was set in the settings.`);
  // The profile is written again each time: a new portable NAPS2 comes with an empty Data folder.
  if (cfg.naps2.profile === RECEIPT_PROFILE) plan.profile = RECEIPT_PROFILE;
  else if (!cfg.naps2.profile) { plan.profile = RECEIPT_PROFILE; plan.changes.push(`Use the NAPS2 profile "${RECEIPT_PROFILE}": NAPS2 cuts each page to the paper (Auto-crop).`); }
  else plan.notes.push(`The NAPS2 profile stays "${cfg.naps2.profile}": it was set in the settings.`);
  if (!epson && driver === "wia") plan.notes.push("TWAIN lists no Epson DS scanner. The driver and the page size stay as they are.");
  plan.forDriver = driver;
  return plan;
}

/**
 * Does the receipt plan: the profile in the profiles file of NAPS2 (again, when it is there), then the settings. Returns the plan with
 * { profileFile, version }. Throws SetupError (nothing in the settings changes then).
 */
export async function applyReceipts(ctx, d, plan = receiptPlan(ctx, d)) {
  if (!plan.changes.length && !plan.profile) return plan;
  const cfg = settings(ctx);
  if (plan.profile) {
    plan.profileFile = writeReceiptProfile(naps2ProfilesFile(ctx, d.naps2.path), plan.forDriver).file;
    plan.version = await naps2Version(ctx, d.naps2.path, cfg.naps2.commandArgs);
    if (plan.version && older(plan.version, "8.5")) plan.notes.push(`NAPS2 ${plan.version} has no Auto-crop (NAPS2 8.5 or later has it). Remove this NAPS2, then select Check or install dependencies to get the portable NAPS2.`);
  }
  writeSettings(ctx, { naps2: { ...(plan.driver ? { driver: plan.driver } : {}), ...(plan.pageSize ? { pageSize: plan.pageSize } : {}), ...(plan.profile ? { profile: plan.profile } : {}) } });
  return plan;
}

// ---- portable NAPS2 (no winget, no administrator rights) ----
/** Unpacks a zip file into `dest`: tar.exe on Windows 10 and 11, unzip on other systems. Throws SetupError. */
export async function unzip(ctx, file, dest) {
  mkdirSync(dest, { recursive: true });
  const r = ctx.platform === "win32"
    ? await ctx.run(join(ctx.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), ["-xf", file, "-C", dest], { timeoutMs: 10 * 60000 })
    : await ctx.run("unzip", ["-q", "-o", file, "-d", dest], { timeoutMs: 10 * 60000 });
  if (r.code !== 0) throw new SetupError(`The zip file was not unpacked (${(r.err || r.out || `code ${r.code}`).trim().slice(0, 200)}).`);
}

/** The portable zip of NAPS2 for this PC in a GitHub release, with its SHA-256: { name, url, sha256, version } or null. */
export function pickNaps2(release, arch = "x64") {
  const want = arch === "arm64" ? "arm64" : "x64";
  const asset = (release?.assets || []).find((a) => new RegExp(`^naps2-[\\d.]+(-[a-z0-9.]+)?-win-${want}\\.zip$`, "i").test(a.name || ""));
  if (!asset) return null;
  const sha256 = String(asset.digest || "").match(/^sha256:([0-9a-f]{64})$/i)?.[1]?.toLowerCase() || "";
  return { name: asset.name, url: asset.browser_download_url, sha256, version: String(release.tag_name || "").replace(/^v/, ""), size: asset.size || 0 };
}

/**
 * Downloads portable NAPS2 into deps\naps2, checks its SHA-256, unpacks it, and checks that NAPS2.Console.exe runs.
 * Only then it replaces the copy before and saves its place in the settings. `say(line)` shows the progress.
 * Returns { version, path }. Throws SetupError with the reason; nothing changes on a failure.
 */
export async function installNaps2(ctx, { say = () => {}, arch = ctx.env.PROCESSOR_ARCHITECTURE === "ARM64" ? "arm64" : "x64" } = {}) {
  const get = async (url, what, accept) => {
    let res;
    try { res = await ctx.fetch(url, { headers: { "User-Agent": "jjj-scan-bridge-setup", ...(accept ? { Accept: accept } : {}) } }); }
    catch (e) { throw new SetupError(`The setup could not reach ${new URL(url).host} for ${what} (${e?.cause?.code || e?.message || e}). Check the internet connection of this PC, then try again.`); }
    if (!res.ok) throw new SetupError(`${new URL(url).host} answered ${res.status} for ${what}. Try again later.`);
    return res;
  };
  say("Asking GitHub for the latest NAPS2 ...");
  const pick = pickNaps2(await (await get(NAPS2_RELEASE, "the NAPS2 release", "application/vnd.github+json")).json(), arch);
  if (!pick) throw new SetupError(`The latest NAPS2 release has no portable zip for Windows ${arch}. Install NAPS2 yourself from naps2.com, then check again.`);
  if (!pick.sha256) throw new SetupError(`GitHub gave no SHA-256 for ${pick.name}. The setup installs no file that it cannot check. Install NAPS2 yourself from naps2.com, then check again.`);
  say(`Downloading ${pick.name}${pick.size ? ` (${Math.round(pick.size / 1048576)} MB)` : ""} ...`);
  const bytes = Buffer.from(await (await get(pick.url, pick.name)).arrayBuffer());
  const got = createHash("sha256").update(bytes).digest("hex");
  if (got !== pick.sha256) throw new SetupError(`The download of ${pick.name} is not correct (SHA-256 ${got}, expected ${pick.sha256}). Nothing was installed. Try again.`);
  say(`SHA-256 is correct: ${got}`);
  const fresh = `${ctx.paths.naps2Dir}.new`, zip = join(ctx.paths.deps, pick.name);
  rmSync(fresh, { recursive: true, force: true });
  mkdirSync(ctx.paths.deps, { recursive: true });
  writeFileSync(zip, bytes);
  try {
    await ctx.unzip(ctx, zip, fresh);
    const exe = findFile(fresh, CONSOLE);
    if (!exe) throw new SetupError(`${pick.name} has no ${CONSOLE}. Install NAPS2 yourself from naps2.com, then check again.`);
    say(`Checking that ${CONSOLE} runs ...`);
    const r = await ctx.run(exe, ["--listdevices", "--driver", "wia"], { timeoutMs: 60000 });
    if (r.missing || r.timeout || r.code !== 0) throw new SetupError(`The new NAPS2 does not run (${r.missing ? "it did not start" : r.timeout ? "no answer in 60 seconds" : (r.err || r.out || `code ${r.code}`).trim().split(/\r?\n/).slice(-1)[0].slice(0, 200)}). Nothing was changed.`);
    rmSync(ctx.paths.naps2Dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    renameSync(fresh, ctx.paths.naps2Dir);
  } finally { rmSync(fresh, { recursive: true, force: true }); rmSync(zip, { force: true }); }
  const path = findFile(ctx.paths.naps2Dir, CONSOLE);
  writeSettings(ctx, { naps2: { command: path } });
  return { version: pick.version, path };
}

/** The PowerShell script that setup.cmd runs for a portable Node.js (nodejs.org, SHA-256 from SHASUMS256.txt). */
export const NODE_SCRIPT = join(SOURCE, "setup", "get-node.ps1");

// ---- status ----
/** Everything "Check status" shows. `deep`: also ask NAPS2 for the scanners (some seconds). */
export async function status(ctx, { deep = true } = {}) {
  let cfg = null, settingsError = "";
  try { cfg = settings(ctx); } catch (e) { settingsError = e.message; }
  const port = cfg?.port ?? loadConfig().port;
  const h = await health(ctx, port);
  const out = {
    installed: installedVersion(ctx), source: sourceVersion(ctx), fromInstalledCopy: same(ctx.source, ctx.paths.app),
    home: ctx.paths.home, port, bridge: h, autostart: await autostart(ctx),
    settingsFile: existsSync(ctx.paths.config) ? ctx.paths.config : "", settingsError,
    sources: cfg?.sources || [], logFile: ctx.paths.log, lastLine: logLines(ctx, 1)[0] || "",
    lastError: logLines(ctx, 200).filter((l) => /\berror\b|failed/i.test(l)).slice(-1)[0] || "",
  };
  if (deep && cfg) out.deps = await dependencies(ctx);
  return out;
}
