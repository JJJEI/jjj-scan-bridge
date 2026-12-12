#!/usr/bin/env node
// JJJ Scan Bridge — the setup program: a menu in the terminal for the admin of the scanner PC.
// Windows: double-click setup.cmd. It finds Node.js (and offers a portable copy), then opens this menu.
//   1. Install or update   2. Check status   3. Check or install dependencies   4. Check logs
//   5. Start or stop the bridge   6. Uninstall   7. Settings
// The same work without the menu (for a script):
//   setup.cmd install [--sources feeder,duplex] [--no-start] [--no-autostart]
//   setup.cmd status | deps [--install] | receipts | logs [--lines 40] | start [--quiet] | stop
//   setup.cmd settings [--backup on|off] [--backup-folder <folder>] [--keep-days 30] [--page-size <size>|none]
//                      [--profile <NAPS2 profile>|none] [--driver wia|twain] [--wait-minutes 30]
//   setup.cmd uninstall --yes [--keep-settings]
// The work is in lib.mjs. This file only asks and prints.
import { mkdirSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pageSizeMm } from "../core/imagesize.mjs";
import {
  APP, NODE_MIN, RECEIPT_PROFILE, SetupError, applyReceipts, context, dependencies, install, installNaps2, logLines,
  readSettings, receiptPlan, setAutostart, settings, sourceVersion, start, status, stop, uninstall, writeSettings,
} from "./lib.mjs";

const ctx = context();
const argv = process.argv.slice(2);
const has = (name) => argv.includes(`--${name}`);
const valueOf = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const VALUED = /^--(sources|lines|backup|backup-folder|keep-days|page-size|profile|driver|wait-minutes)$/;
const command = argv.find((a, i) => !a.startsWith("--") && !VALUED.test(argv[i - 1] || "")) || "";
const quiet = has("quiet");

// ---- the screen ----
const tty = !!process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, text) => (tty ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = (t) => paint("1", t), dim = (t) => paint("2", t);
const MARK = { ok: paint("32", "[ OK ]"), bad: paint("31", "[ !! ]"), note: paint("33", "[ -- ]") };
const out = (text = "") => { if (!quiet) process.stdout.write(`${text}\n`); };
const line = (mark, text) => out(`  ${MARK[mark]} ${text}`);
const title = (text) => { out(); out(`  ${bold(text)}`); out(`  ${"-".repeat(text.length)}`); };
const box = (text) => { const w = Math.max(56, text.length + 4); out(`  +${"-".repeat(w)}+`); out(`  |  ${bold(text)}${" ".repeat(w - text.length - 2)}|`); out(`  +${"-".repeat(w)}+`); };

// Lines the person types. They are kept in a list, so that lines which come early (a script, a test) are not lost.
const typed = [], waiting = [];
let closed = false, rl = null;
const openInput = () => {
  if (rl) return;
  rl = createInterface({ input: process.stdin });
  rl.on("line", (l) => { const w = waiting.shift(); if (w) w(l); else typed.push(l); });
  rl.on("close", () => { closed = true; for (const w of waiting.splice(0)) w(null); });
};
/** Asks one question. Returns the line without spaces at its ends; null when the window closed. */
const ask = (question) => {
  openInput();
  process.stdout.write(`\n  ${question} `);
  // Answers that do not come from a keyboard (a script, a test) are printed, so that the screen reads the same.
  const got = (l) => { if (!process.stdin.isTTY) process.stdout.write(`${l ?? ""}\n`); return l === null ? null : l.trim(); };
  if (typed.length) return Promise.resolve(got(typed.shift()));
  if (closed) return Promise.resolve(got(null));
  return new Promise((r) => waiting.push((l) => r(got(l))));
};
const yes = async (question) => /^y(es)?$/i.test((await ask(`${question} (y/n):`)) || "");
const pause = async () => { await ask(dim("Press Enter to go back to the menu.")); };

// ---- the reports ----
const SOURCE_NAME = { feeder: "Feeder", duplex: "Feeder, both sides", glass: "Flatbed" };
const address = (port) => `http://127.0.0.1:${port}/`;

function printDeps(d) {
  line(d.node.ok ? "ok" : "bad", `Node.js: ${d.node.version}${d.node.portable ? " (portable, in the folder of the bridge)" : ""}${d.node.ok ? "" : ` (the bridge needs ${NODE_MIN} or later)`}`);
  if (d.simulated) { line("note", "Scanner driver: simulated. The bridge sends sample pages. NAPS2 and a scanner are not necessary."); return; }
  if (d.naps2.ok) line("ok", `NAPS2: ${d.naps2.path}${d.naps2.portable ? " (portable)" : ""}${d.naps2.inSettings ? "" : " (the settings name another place)"}`);
  else line("bad", "NAPS2: not found on this PC. The bridge needs NAPS2 7 or later to use the scanner.");
  if (d.naps2.ok) {
    for (const [driver, r] of Object.entries(d.scanners)) {
      const name = driver.toUpperCase(), mine = driver === d.driver ? " (the bridge uses this driver)" : "";
      if (r.names.length) line(driver === d.driver ? "ok" : "note", `Scanners with ${name}${mine}: ${r.names.join("; ")}`);
      else line(driver === d.driver ? "bad" : "note", `Scanners with ${name}${mine}: none${r.error ? ` (${r.error})` : ""}`);
    }
    if (!Object.values(d.scanners).some((r) => r.names.length)) {
      out("         Windows sees no scanner. Do these steps:");
      out("         1. Install the driver of the scanner from its maker (Epson DS-410: Epson Scan 2).");
      out("         2. Connect the scanner to this PC and turn it on.");
      out("         3. Select Check or install dependencies again.");
    }
  }
}

async function printStatus(s) {
  title("Status");
  if (s.installed) line("ok", `Installed: version ${s.installed} in ${s.home}`);
  else line("bad", "Installed: no. Select Install or update.");
  if (s.installed && s.source && s.source !== s.installed && !s.fromInstalledCopy) line("note", `This folder has version ${s.source}. Select Install or update to use it.`);
  if (s.bridge.on) line("ok", `Bridge: ON at ${address(s.port)} (version ${s.bridge.version}, process ${s.bridge.pid})`);
  else if (s.bridge.foreign) line("bad", `Bridge: OFF. Another program uses the port ${s.port}.`);
  else line(s.installed ? "bad" : "note", "Bridge: OFF.");
  if (s.autostart === "on") line("ok", "Starts when you sign in to Windows: yes");
  else if (s.autostart === "off") line(s.installed ? "bad" : "note", "Starts when you sign in to Windows: no");
  else line("note", "Starts at sign-in: not on this system (Windows only). Start the bridge yourself.");
  if (s.settingsError) line("bad", s.settingsError);
  else line("note", `Settings: ${s.settingsFile || "the defaults (no settings file)"}`);
  if (s.sources.length) line("note", `Paper sources: ${s.sources.map((x) => SOURCE_NAME[x] || x).join("; ")}`);
  if (!s.settingsError) printSettings(settings(ctx));
  if (s.deps) printDeps(s.deps);
  line("note", `Log: ${s.logFile}`);
  if (s.lastError) out(`         Last error: ${s.lastError}`);
  else if (s.lastLine) out(`         Last line:  ${s.lastLine}`);
  if (s.bridge.on) out(`\n  Open ${address(s.port)} in the browser of this PC to see the status page.`);
}

const printLogs = (n) => {
  title(`Log: the last ${n} lines`);
  const lines = logLines(ctx, n);
  if (!lines.length) out("  No log line yet. The log starts when the installed bridge starts.");
  for (const l of lines) out(`  ${/\berror\b|failed/i.test(l) ? paint("31", l) : l}`);
  out(); out(dim(`  File: ${ctx.paths.log}`));
};

function printSettings(c) {
  line("note", `Copy of the scans: ${c.backup.enabled ? `on, ${c.backup.folder} (kept ${c.backup.keepDays} days)` : "off"}`);
  line("note", `Scanner driver: ${(c.naps2.driver || "wia").toUpperCase()}; page size for NAPS2: ${c.naps2.pageSize || "not set (the scanner decides)"}; NAPS2 profile: ${c.naps2.profile || "none"}`);
  line("note", `Auto Scan waits for paper: ${c.wait.minutes} minute(s) at most`);
}

// ---- the actions ----
async function doDeps({ interactive, fix }) {
  title("Dependencies");
  let d = await dependencies(ctx);
  printDeps(d);
  if (d.simulated) return d;
  if (!d.node.ok && ctx.platform === "win32") out(`\n  Close this window and open setup.cmd again: it offers a portable Node.js ${NODE_MIN} or later.`);
  if (!d.naps2.ok) {
    if (ctx.platform !== "win32" && !fix) { out("\n  NAPS2 and a scanner driver are for Windows. On this system, use the simulated scanner for a test."); return d; }
    out("\n  The setup can download a portable NAPS2 from GitHub (the NAPS2 project) into the folder of the bridge.");
    out("  It checks the SHA-256 of the download and that NAPS2 runs. It needs no winget and no administrator rights.");
    if (fix || (interactive && await yes("Download the portable NAPS2 now?"))) {
      try {
        const r = await installNaps2(ctx, { say: (t) => out(`  ${t}`) });
        line("ok", `NAPS2 ${r.version} is ready: ${r.path}`);
        line("ok", "The place of NAPS2 is saved in the settings. Stop and start the bridge to use it.");
      } catch (e) {
        if (!(e instanceof SetupError)) throw e;
        line("bad", e.message);
      }
      d = await dependencies(ctx); printDeps(d);
    }
  }
  if (d.naps2.ok && !d.naps2.inSettings && (fix || (interactive && await yes("Save this place of NAPS2 in the settings?")))) {
    writeSettings(ctx, { naps2: { command: d.naps2.path } });
    line("ok", "The place of NAPS2 is saved in the settings.");
  }
  if (d.advice.driver && (fix || (interactive && await yes(`Only the ${d.advice.driver.toUpperCase()} driver lists the scanner. Use ${d.advice.driver.toUpperCase()} for the bridge?`)))) {
    writeSettings(ctx, { naps2: { driver: d.advice.driver } });
    line("ok", `The bridge now uses the ${d.advice.driver.toUpperCase()} driver. Stop and start the bridge to use the change.`);
  }
  if (d.naps2.ok) await doReceipts(d, { interactive, fix });
  return d;
}

/**
 * The receipt settings: the whole receipt at its own size (TWAIN for an Epson DS scanner, a page as long as a
 * receipt, the NAPS2 profile with Auto-crop). Asks first in the menu; `fix` (deps --install, the installer) does it.
 */
async function doReceipts(d, { interactive, fix }) {
  const plan = receiptPlan(ctx, d);
  if (!plan.changes.length && !plan.profile) { for (const n of plan.notes) line("note", n); return plan; }
  if (plan.changes.length) {
    out("\n  The receipt settings scan the whole receipt at its own size:");
    plan.changes.forEach((c, i) => out(`    ${i + 1}. ${c}`));
  }
  if (plan.changes.length && !fix && !(interactive && await yes("Use the receipt settings?"))) { line("note", "The receipt settings are not changed."); return plan; }
  try {
    const r = await applyReceipts(ctx, d, plan);
    if (r.profileFile) line("ok", `The NAPS2 profile "${RECEIPT_PROFILE}" (Auto-crop) is in ${r.profileFile}`);
    if (r.changes.length) line("ok", "The receipt settings are saved.");
    for (const n of r.notes) line("note", n);
    if (r.changes.length && (await status(ctx, { deep: false })).bridge.on) { await stop(ctx); await start(ctx); line("ok", "The bridge was started again with the new settings."); }
  } catch (e) {
    if (!(e instanceof SetupError)) throw e;
    line("bad", e.message);
  }
  return plan;
}

async function doInstall({ interactive }) {
  title("Install or update");
  let sources;
  if (valueOf("sources")) sources = valueOf("sources").split(",").map((x) => x.trim()).filter(Boolean);
  else if (interactive) {
    out("  Which paper sources does the scanner have?");
    out("    1. A feeder and a flatbed (glass)");
    out("    2. A feeder only (for example Epson DS-410)");
    out("    3. A flatbed only");
    out("    Enter: keep the setting as it is");
    const a = await ask("Type 1, 2 or 3, then press Enter:");
    sources = { 1: ["feeder", "duplex", "glass"], 2: ["feeder", "duplex"], 3: ["glass"] }[a];
  }
  const r = await install(ctx, { sources, start: !has("no-start"), autostart: !has("no-autostart") });
  for (const n of r.notes) line("note", n);
  line("ok", r.was && r.was !== r.now ? `Updated from version ${r.was} to ${r.now}.` : r.was ? `Version ${r.now} is installed again. The settings are kept.` : `Version ${r.now} is installed in ${ctx.paths.home}`);
  if (r.autostart === "on") line("ok", "The bridge starts when you sign in to Windows.");
  else if (r.autostart === "none") line("note", "Start at sign-in is for Windows only. Start the bridge yourself on this system.");
  if (r.running) { const s = await status(ctx, { deep: false }); line("ok", `The bridge is ON at ${address(s.port)}`); }
  out(); out(`  To open this setup again: ${ctx.paths.app}${ctx.platform === "win32" ? "\\setup.cmd" : "/setup/setup.mjs"}`);
  if (interactive) { out("\n  Next: check NAPS2 and the scanner."); await doDeps({ interactive, fix: false }); }
}

/** Changes the settings of `patch`, then starts the bridge again when it is on, so that it uses them. */
async function saveSettings(patch) {
  writeSettings(ctx, patch);
  line("ok", "The settings are saved.");
  const s = await status(ctx, { deep: false });
  if (s.bridge.on) { await stop(ctx); await start(ctx); line("ok", "The bridge was started again with the new settings."); }
  printSettings(settings(ctx));
}
/** A page size that NAPS2 takes, or "none". Throws SetupError with the rule. */
const pageSizeOf = (v) => {
  if (/^none$/i.test(v)) return "";
  if (!pageSizeMm(v)) throw new SetupError(`NAPS2 does not take the page size "${v}". Use a4, letter, legal, a5, a3, b4 or b5, or width x length with mm, cm or in, for example 215.9x393.7mm.`);
  return v;
};
const docs = () => join(ctx.env.USERPROFILE || os.homedir(), "Documents", "JJJ Scans");

async function doSettings({ interactive }) {
  title("Settings");
  if (!interactive) {
    const patch = {};
    const b = valueOf("backup");
    if (b) {
      if (!/^(on|off)$/i.test(b)) throw new SetupError("--backup must be on or off.");
      patch.backup = { enabled: /^on$/i.test(b) };
      if (patch.backup.enabled) patch.backup.folder = valueOf("backup-folder") || readSettings(ctx).backup?.folder || docs();
    } else if (valueOf("backup-folder")) patch.backup = { folder: valueOf("backup-folder") };
    if (valueOf("keep-days")) patch.backup = { ...(patch.backup || {}), keepDays: Number(valueOf("keep-days")) };
    const ps = valueOf("page-size"), pr = valueOf("profile"), dr = valueOf("driver"), wm = valueOf("wait-minutes");
    if (dr && !/^(wia|twain)$/i.test(dr)) throw new SetupError("--driver must be wia or twain.");
    if (ps || pr || dr) patch.naps2 = { ...(ps ? { pageSize: pageSizeOf(ps) } : {}), ...(pr ? { profile: /^none$/i.test(pr) ? "" : pr } : {}), ...(dr ? { driver: dr.toLowerCase() } : {}) };
    if (wm) patch.wait = { minutes: Number(wm) };
    if (Object.keys(patch).length) {
      if (patch.backup?.folder) mkdirSync(patch.backup.folder, { recursive: true });
      await saveSettings(patch);
    } else printSettings(settings(ctx));
    return;
  }
  for (;;) {
    const c = settings(ctx);
    printSettings(c);
    out();
    out(`  1. Copy of the scans on this PC: ${c.backup.enabled ? "turn OFF" : "turn ON"}`);
    out("  2. Folder and days of the copies");
    out("  3. Page size for NAPS2");
    out("  4. NAPS2 profile (for example one with Auto-crop)");
    out("  5. How long Auto Scan waits for paper");
    out(`  6. Scanner driver: ${(c.naps2.driver || "wia").toUpperCase()} (Epson DS scanners: TWAIN)`);
    out("  0. Back");
    const a = await ask("Type a number, then press Enter:");
    if (a === null || a === "0" || a === "") return;
    try {
      if (a === "1") {
        if (c.backup.enabled) await saveSettings({ backup: { enabled: false } });
        else {
          const f = (await ask(`Folder for the copies (Enter: ${c.backup.folder || docs()}):`)) || c.backup.folder || docs();
          mkdirSync(f, { recursive: true });
          await saveSettings({ backup: { enabled: true, folder: f } });
        }
      } else if (a === "2") {
        const f = (await ask(`Folder for the copies (Enter: ${c.backup.folder || docs()}):`)) || c.backup.folder || docs();
        const days = (await ask(`Keep the copies for how many days? (Enter: ${c.backup.keepDays}):`)) || String(c.backup.keepDays);
        mkdirSync(f, { recursive: true });
        await saveSettings({ backup: { folder: f, keepDays: Number(days) } });
      } else if (a === "3") {
        out("  NAPS2 gives this value to the scanner driver (--pagesize): a4, letter, legal, or width x length, for example");
        out("  215.9x393.7mm (the longest receipt of an Epson DS-410). Scan your longest receipt to confirm it.");
        out("  Type none to send no page size. The scanner then decides.");
        const v = await ask(`Page size (Enter: keep ${c.naps2.pageSize || "none"}):`);
        if (v) await saveSettings({ naps2: { pageSize: pageSizeOf(v) } });
      } else if (a === "4") {
        out(`  "${RECEIPT_PROFILE}" is the profile that the setup makes (Auto-crop). Check or install dependencies makes it again.`);
        out("  Another profile: make it in the NAPS2 window first. Type none to scan without a profile.");
        const v = await ask(`NAPS2 profile name (Enter: keep ${c.naps2.profile || "none"}):`);
        if (v) await saveSettings({ naps2: { profile: /^none$/i.test(v) ? "" : v } });
      } else if (a === "6") {
        out("  WIA is the scanner layer of Windows. TWAIN is the driver of the scanner maker (Epson: Epson Scan 2).");
        out("  The user guide of the Epson DS scanners says to use TWAIN. Select a scanner again in JJJ ERP after a change.");
        const v = await ask(`Type wia or twain (Enter: keep ${(c.naps2.driver || "wia").toUpperCase()}):`);
        if (v && !/^(wia|twain)$/i.test(v)) line("note", `"${v}" is not wia or twain.`);
        else if (v) await saveSettings({ naps2: { driver: v.toLowerCase() } });
      } else if (a === "5") {
        const v = await ask(`Minutes, 1 to 480 (Enter: keep ${c.wait.minutes}):`);
        if (v) await saveSettings({ wait: { minutes: Number(v) } });
      } else line("note", `"${a}" is not in the menu.`);
    } catch (e) { line("bad", e instanceof SetupError ? e.message : e?.message || String(e)); }
  }
}

async function doStart() {
  const r = await start(ctx);
  line("ok", r.already ? `The bridge is already ON at ${address(r.port)} (process ${r.pid}).` : `The bridge is ON at ${address(r.port)} (process ${r.pid}).`);
}
async function doStop() {
  const r = await stop(ctx);
  line(r.wasOn ? "ok" : "note", r.wasOn ? "The bridge is OFF. It starts again at the next sign-in, or with Start." : r.foreign ? "The bridge is not on. Another program uses its port." : "The bridge was not on.");
}

async function doUninstall({ interactive }) {
  title("Uninstall");
  let keep = has("keep-settings");
  if (interactive) {
    if (!(await yes(`Remove ${APP} from this PC?`))) { line("note", "Nothing was removed."); return; }
    keep = await yes("Keep the settings and the logs?");
  } else if (!has("yes")) throw new SetupError("To uninstall without the menu, add --yes.");
  const r = await uninstall(ctx, { keepSettings: keep });
  line("ok", r.wasInstalled ? `${APP} is removed from this PC.` : `${APP} was not installed. Nothing was removed.`);
  if (r.kept) line("note", `The settings and the logs stay in ${r.kept}`);
  if (r.left) line("note", `The portable Node.js runs this window. Close the window, then delete the folder ${r.left}`);
  line("note", "A NAPS2 or a Node.js that was installed with its own installer, and the scanner driver, stay on the PC. Remove them in Windows Settings > Apps, if you want.");
}

// ---- the menu ----
async function menu() {
  for (;;) {
    const s = await status(ctx, { deep: false });
    if (tty) process.stdout.write("\x1b[2J\x1b[H");
    out(); box(`${APP} setup ${sourceVersion(ctx)}`); out();
    out(`  Installed : ${s.installed ? `yes, version ${s.installed}` : "no"}${s.installed && s.source !== s.installed && !s.fromInstalledCopy ? `  (this folder: ${s.source})` : ""}`);
    out(`  Bridge    : ${s.bridge.on ? `${paint("32", "ON")}  ${address(s.port)}` : paint("31", "OFF")}`);
    out(`  At sign-in: ${s.autostart === "on" ? "starts" : s.autostart === "off" ? "does not start" : "Windows only"}`);
    out();
    out("  1. Install or update");
    out("  2. Check status");
    out("  3. Check or install dependencies");
    out("  4. Check logs");
    out(`  5. ${s.bridge.on ? "Stop the bridge" : "Start the bridge"}`);
    out("  6. Uninstall");
    out("  7. Settings (copy of the scans, page size, driver, Auto Scan)");
    out("  0. Exit");
    const a = await ask("Type a number, then press Enter:");
    if (a === null || a === "0" || /^(q|exit)$/i.test(a)) return;
    try {
      if (a === "1") await doInstall({ interactive: true });
      else if (a === "2") await printStatus(await status(ctx));
      else if (a === "3") await doDeps({ interactive: true, fix: false });
      else if (a === "4") printLogs(40);
      else if (a === "5") { title(s.bridge.on ? "Stop the bridge" : "Start the bridge"); if (s.bridge.on) await doStop(); else await doStart(); }
      else if (a === "7") { await doSettings({ interactive: true }); continue; }
      else if (a === "6") { await doUninstall({ interactive: true }); if (s.fromInstalledCopy) { out("\n  This setup program was a part of the installed copy. It closes now."); return; } }
      else { line("note", `"${a}" is not in the menu.`); }
    } catch (e) { out(); line("bad", e instanceof SetupError ? e.message : `The setup had an error: ${e?.stack || e}`); }
    await pause();
    if (closed && !typed.length) return;
  }
}

const HELP = `${APP} setup ${sourceVersion(ctx)}
  setup.cmd                      the menu
  setup.cmd install              install or update  [--sources feeder,duplex] [--no-start] [--no-autostart]
  setup.cmd status               installed? on? dependencies, the last log line
  setup.cmd deps                 check NAPS2 and the scanner  [--install: download portable NAPS2 and save the corrections,
                                 the receipt settings included]
  setup.cmd receipts             the receipt settings only: TWAIN for an Epson DS scanner, a receipt-long page, Auto-crop
  setup.cmd settings             show or change: [--backup on|off] [--backup-folder <folder>] [--keep-days 30]
                                 [--page-size <size>|none] [--profile <NAPS2 profile>|none] [--driver wia|twain]
                                 [--wait-minutes 30]
  setup.cmd logs                 the last log lines  [--lines 40]
  setup.cmd start | stop         start or stop the bridge  [--quiet]
  setup.cmd uninstall --yes      remove the bridge  [--keep-settings]`;

let code = 0;
try {
  if (command === "" && !has("help")) await menu();
  else if (command === "help" || has("help")) out(HELP);
  else if (command === "install") await doInstall({ interactive: false });
  else if (command === "status") { const s = await status(ctx); await printStatus(s); code = s.installed && s.bridge.on ? 0 : 1; }
  else if (command === "deps") { const d = await doDeps({ interactive: false, fix: has("install") }); code = d.node.ok && d.naps2.ok && (d.simulated || Object.values(d.scanners).some((r) => r.names.length)) ? 0 : 1; }
  else if (command === "settings") await doSettings({ interactive: false });
  else if (command === "receipts") {
    title("Receipt settings");
    const d = await dependencies(ctx);
    if (!d.naps2.ok) throw new SetupError("NAPS2 is not on this PC. Run setup.cmd deps --install first.");
    const plan = await doReceipts(d, { interactive: false, fix: true });
    code = plan.changes.length || plan.profile ? 0 : 1;
  }
  else if (command === "logs") printLogs(Number(valueOf("lines")) || 40);
  else if (command === "start") await doStart();
  else if (command === "stop") await doStop();
  else if (command === "uninstall") await doUninstall({ interactive: false });
  else if (command === "autostart-off") { await setAutostart(ctx, false); line("ok", "The bridge does not start at sign-in."); }
  else throw new SetupError(`Unknown command: ${command}.\n${HELP}`);
} catch (e) {
  code = 1;
  // A start at sign-in has no window: the log file gets the reason.
  process.stderr.write(`\n  ${e instanceof SetupError ? e.message : `The setup had an error: ${e?.stack || e}`}\n`);
}
rl?.close();
process.exitCode = code;
