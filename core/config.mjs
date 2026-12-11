// JJJ Scan Bridge — settings. The defaults work on a Windows PC with NAPS2 installed in its usual folder.
// A file `config.json` beside package.json changes them (see config.example.json); command-line flags change them last.
import { readFileSync, existsSync } from "node:fs";
import { posix, win32 } from "node:path";

export const VERSION = "0.3.0";
/** The protocol the web app speaks (src/lib/scanner.js BRIDGE_PROTOCOL). Change both together. */
export const PROTOCOL = 1;
export const SOURCES = ["feeder", "duplex", "glass"];
export const COLORS = ["color", "gray", "bw"];
/** What this bridge can do beyond protocol 1. The web app offers Auto Scan only when "wait" is in the list. */
export const FEATURES = ["wait", "backup"];

export const DEFAULTS = Object.freeze({
  port: 47826, // src/lib/scanner.js BRIDGE_URL names the same port
  origins: ["https://jjj-automations.base44.app"], // the only web pages that may use the bridge
  driver: "naps2", // "naps2" (a real scanner) or "simulated" (tests, a demo without a scanner)
  sources: [...SOURCES], // the paper sources the web app offers; a sheet-fed scanner has no glass: ["feeder", "duplex"]
  logFile: "", // where the log lines go; empty: the console only (the installed bridge logs to its folder, --home)
  logMaxBytes: 1000000, // at this size the log file becomes <file>.1 and a new one starts
  keepMinutes: 10, // pages that the web app did not get are deleted after this time
  maxPages: 50,
  scanTimeoutSeconds: 300,
  // Auto Scan: a scan with { wait: true } waits for paper in the feeder, then scans the whole stack.
  wait: {
    minutes: 30, // no paper in this time: the wait ends (state failed, code wait_timeout)
    checkMs: 1000, // how often the feeder sensor is read
    settleMs: 1500, // after the sensor says paper, wait this long: the person finishes putting the stack in
    tryEverySeconds: 5, // a scanner without a feeder sensor ("unknown"): the bridge tries a scan this often
  },
  // A copy of each scan on this PC (off at install). The bridge deletes copies older than keepDays.
  backup: { enabled: false, folder: "", keepDays: 30 },
  naps2: {
    command: "C:\\Program Files\\NAPS2\\NAPS2.Console.exe",
    commandArgs: [], // put before the NAPS2 options (tests run a stand-in through node)
    driver: "wia",
    device: "", // the scanner to offer first; empty: the first one that NAPS2 lists
    dpi: 300,
    output: "page.jpg", // NAPS2 writes each page as its own picture in the folder of one scan
    sources: { feeder: "feeder", duplex: "duplex", glass: "glass" }, // the words NAPS2 takes for --source
    pageSize: "", // NAPS2 --pagesize (for example "auto" where the scanner driver can find the size); empty: not sent
    profile: "", // the name of a NAPS2 profile (made in the NAPS2 window, for example with Auto-crop) instead of --noprofile
    extraArgs: [],
  },
  paper: { enabled: true, timeoutSeconds: 5, command: "", commandArgs: [] }, // feeder check (Windows, WIA); empty command: PowerShell
  simulated: { delayMs: 400, pages: { feeder: 2, duplex: 4, glass: 1 } },
});

/** A full path on Windows (C:\\… or \\\\server\\…) or on another system (/…). */
export const isAbsolutePath = (p) => win32.isAbsolute(p) || posix.isAbsolute(p);
const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
/** Deep merge of plain objects; arrays and values are replaced. */
export function merge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) out[k] = isObject(v) && isObject(base?.[k]) ? merge(base[k], v) : v;
  return out;
}

/** An origin as the browser sends it: scheme, host and port, nothing after it. Returns "" when it is not one. */
export function cleanOrigin(text) {
  try { const u = new URL(String(text || "").trim()); return /^https?:$/.test(u.protocol) ? u.origin : ""; } catch { return ""; }
}

/** The settings: defaults, then the file, then `over` (the flags). Throws a plain sentence on a bad value. */
export function loadConfig({ file = "", over = {} } = {}) {
  let fromFile = {};
  if (file && existsSync(file)) {
    // Notepad can put a mark (BOM) at the start of the file: it is not a part of the JSON
    try { fromFile = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch (e) { throw new Error(`The file ${file} is not correct JSON: ${e.message}`); }
    if (!isObject(fromFile)) throw new Error(`The file ${file} must hold one JSON object.`);
  }
  const cfg = merge(merge(DEFAULTS, fromFile), over);
  cfg.port = Number(cfg.port);
  if (!Number.isInteger(cfg.port) || cfg.port < 0 || cfg.port > 65535) throw new Error("port must be a number from 0 to 65535.");
  const origins = (Array.isArray(cfg.origins) ? cfg.origins : [cfg.origins]).map(cleanOrigin);
  if (!origins.length || origins.some((o) => !o)) throw new Error('origins must be a list of web addresses, for example ["https://jjj-automations.base44.app"].');
  cfg.origins = [...new Set(origins)];
  if (!["naps2", "simulated"].includes(cfg.driver)) throw new Error('driver must be "naps2" or "simulated".');
  const sources = Array.isArray(cfg.sources) ? [...new Set(cfg.sources)] : [];
  if (!sources.length || sources.some((s) => !SOURCES.includes(s))) throw new Error(`sources must be a list with one or more of: ${SOURCES.join(", ")}.`);
  cfg.sources = SOURCES.filter((s) => sources.includes(s)); // always in the same order
  const b = cfg.backup || {};
  const keepDays = Number(b.keepDays);
  if (!Number.isInteger(keepDays) || keepDays < 1 || keepDays > 3650) throw new Error("backup.keepDays must be a whole number of days from 1 to 3650.");
  if (b.enabled && !isAbsolutePath(String(b.folder || ""))) throw new Error('backup.folder must be a full folder path when backup.enabled is true, for example "C:\\Scans".');
  cfg.backup = { enabled: !!b.enabled, folder: String(b.folder || ""), keepDays };
  const w = cfg.wait || {};
  const minutes = Number(w.minutes);
  if (!(minutes > 0 && minutes <= 480)) throw new Error("wait.minutes must be a number from 1 to 480.");
  cfg.wait = { minutes, checkMs: Math.max(100, Number(w.checkMs) || 1000), settleMs: Math.max(0, Number(w.settleMs) || 0), tryEverySeconds: Math.max(1, Number(w.tryEverySeconds) || 5) };
  return cfg;
}
