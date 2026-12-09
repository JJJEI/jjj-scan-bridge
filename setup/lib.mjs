// JJJ Scan Bridge — what the setup program does (setup.mjs is the screen; this file is the work).
// Install or update, status, dependencies, start, stop, logs, uninstall. Node.js only, no packages.
//
// Where an installed bridge lives (one Windows user, no administrator rights necessary):
//   %LOCALAPPDATA%\JJJ Scan Bridge\app\          the program (an update replaces this folder only)
//   %LOCALAPPDATA%\JJJ Scan Bridge\config.json   the settings (kept by an update)
//   %LOCALAPPDATA%\JJJ Scan Bridge\logs\         bridge.log and one older file
// The bridge starts when the user signs in to Windows: one value in the Run key of that user.
// Every function takes `ctx` (context()): tests give their own folders and a stand-in for the Windows programs.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../core/config.mjs";
import { parseDevices } from "../core/naps2.mjs";

export const APP = "JJJ Scan Bridge";
/** The folder this setup program is in: an unpacked download, or the installed copy. */
export const SOURCE = fileURLToPath(new URL("..", import.meta.url));
/** What an install copies. Tests, `config.json` and `node_modules` stay behind. */
export const FILES = ["bin", "core", "fixtures", "scripts", "setup", "package.json", "README.md", "CHANGELOG.md", "LICENSE", "config.example.json", "setup.cmd", "start-scan-bridge.cmd"];
export const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const WINGET = { node: "OpenJS.NodeJS.LTS", naps2: "Cyanfish.NAPS2" };
export const NODE_MIN = 20;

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
  return { home, app: join(home, "app"), config: join(home, "config.json"), logs: join(home, "logs"), log: join(home, "logs", "bridge.log") };
}

export function context(over = {}) {
  const env = over.env || process.env, platform = over.platform || process.platform;
  return {
    env, platform, source: SOURCE, node: process.execPath, nodeVersion: process.versions.node,
    run: runProgram, startDetached, fetch: globalThis.fetch, exists: existsSync,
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
/** Changes some settings and keeps the others. `patch`: { sources } or { naps2: { driver } } … */
export function writeSettings(ctx, patch) {
  const now = readSettings(ctx);
  const next = { ...now, ...patch };
  if (patch.naps2) next.naps2 = { ...(now.naps2 || {}), ...patch.naps2 };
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
  try { rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  catch (e) { throw new SetupError(`Windows did not let the setup remove ${target} (${e.code || e.message}). Close every window that uses this folder, then delete it yourself.`); }
  return { wasInstalled, kept: keepSettings && existsSync(ctx.paths.home) ? ctx.paths.home : "" };
}

// ---- dependencies ----
/** Where NAPS2's command-line program can be on a Windows PC. The path of the settings comes first. */
export function naps2Places(ctx, cfg) {
  const e = ctx.env, at = (base) => (base ? join(base, "NAPS2", "NAPS2.Console.exe") : "");
  return [...new Set([cfg.naps2.command, at(e.ProgramFiles), at(e["ProgramFiles(x86)"]), at(e.ProgramW6432), e.LOCALAPPDATA ? join(e.LOCALAPPDATA, "Programs", "NAPS2", "NAPS2.Console.exe") : ""].filter(Boolean))];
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
 * What the bridge needs on this PC. Returns { node, winget, naps2, scanners, driver, advice }:
 *   node:     { ok, version }
 *   winget:   { ok }            (Windows' program installer; the setup uses it to install NAPS2)
 *   naps2:    { ok, path, inSettings }   inSettings false: found, but the settings name another place
 *   scanners: { wia: { names, error }, twain: { names, error } }   (only when NAPS2 is there)
 *   driver:   the NAPS2 driver of the settings; advice.driver: the driver that lists a scanner, when the other one does
 */
export async function dependencies(ctx) {
  const cfg = settings(ctx);
  const node = { ok: major(ctx.nodeVersion) >= NODE_MIN, version: ctx.nodeVersion };
  if (cfg.driver === "simulated") return { node, simulated: true, winget: { ok: true }, naps2: { ok: true, path: "", inSettings: true }, scanners: {}, driver: "simulated", advice: {} };
  const winget = { ok: ctx.platform === "win32" && (await ctx.run("winget", ["--version"], { timeoutMs: 15000 })).code === 0 };
  const path = findNaps2(ctx, cfg);
  const naps2 = { ok: !!path, path, inSettings: !path || path === cfg.naps2.command };
  const scanners = {}, advice = {};
  if (path) {
    for (const d of ["wia", "twain"]) scanners[d] = await listScanners(ctx, path, d, cfg.naps2.commandArgs);
    const mine = cfg.naps2.driver || "wia", other = mine === "wia" ? "twain" : "wia";
    if (!scanners[mine]?.names.length && scanners[other]?.names.length) advice.driver = other;
  }
  return { node, winget, naps2, scanners, driver: cfg.naps2.driver || "wia", advice };
}

/** Installs a program with winget, in this window (the person sees the progress and Windows' questions). */
export async function wingetInstall(ctx, id) {
  const r = await ctx.run("winget", ["install", "--id", id, "--exact", "--source", "winget", "--accept-source-agreements", "--accept-package-agreements"], { timeoutMs: 15 * 60000, inherit: true });
  return r.code === 0;
}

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
