// JJJ Scan Bridge — the small web server on the scanner PC.
// The JJJ ERP page in the browser of this PC asks it to scan and gets the pages; the page then uploads them the usual
// way. The bridge never talks to the internet and holds no password or key.
//
// Protocol 1 (the web side is src/lib/scanner.js):
//   GET    /v1/status                 → { ok, name, version, protocol, driver, devices, default_device, sources, colors, paper, busy, jobs }
//   POST   /v1/scans  { device, source, color, wait }  → 201 { ok, id, state: "scanning" | "waiting" }   (409 while another scan runs)
//          wait: true (Auto Scan, feature "wait"): the bridge waits for paper in the feeder, then scans the whole stack
//   GET    /v1/scans/:id              → { ok, id, state: waiting | scanning | done | failed | cancelled, pages: [{ n, name, type, size }], code, error }
//   GET    /v1/scans/:id/pages/:n     → the bytes of page n
//   DELETE /v1/scans/:id              → stops the scan when it runs, and deletes its pages
// An error is { ok: false, code, error } with a sentence a person can read.
// For a person and for the setup program on this PC (no web page can read them):
//   GET    /                          → the status page (HTML): on or off, the scanners, the last scans, the log lines
//   GET    /health                    → { ok, name, version, protocol, pid, port, driver, started_at, home, config_file, log_file }
//
// Safety:
//   - it listens on 127.0.0.1 only: no other computer reaches it;
//   - every request must come from a web page of `origins` (the Origin header), so no other website can scan or read;
//   - the Host header must be this PC's own address (stops DNS rebinding);
//   - pages live in a temporary folder and are deleted at pickup, or after `keepMinutes`;
//   - a copy on this PC is made only when the admin turned `backup` on (setup program, Settings).
import http from "node:http";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { BridgeError } from "./errors.mjs";
import { COLORS, FEATURES, PROTOCOL, SOURCES, VERSION } from "./config.mjs";
import { prune, savePages } from "./backup.mjs";
import { naps2Driver } from "./naps2.mjs";
import { simulatedDriver } from "./simulated.mjs";
import { mayBeCut, pageSizeMm, paperSize, sizeText } from "./imagesize.mjs";
import { stamp } from "./log.mjs";
import { statusPage } from "./page.mjs";

export const NAME = "JJJ Scan Bridge";
const TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".pdf": "application/pdf", ".tif": "image/tiff", ".tiff": "image/tiff", ".bmp": "image/bmp" };
const LIVE = new Set(["waiting", "scanning"]); // a job in these states holds the scanner
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new BridgeError("cancelled", "The scan was cancelled."));
  const t = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
  const stop = () => { clearTimeout(t); reject(new BridgeError("cancelled", "The scan was cancelled.")); };
  signal?.addEventListener("abort", stop, { once: true });
});
const byName = (a, b) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }); // page.2 before page.10

// The status page: no script, no frame, nothing from another address.
const PAGE_HEADERS = { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Cross-Origin-Resource-Policy": "same-origin" };
/**
 * A request that a person or a program on this PC made itself: the address typed or opened in a tab, or a program
 * without a browser (the setup program). A web page that loads the address in the background (a picture, a frame,
 * a fetch) is not direct: the browser says so in the Sec-Fetch headers.
 */
export function direct(req) {
  const site = String(req.headers["sec-fetch-site"] || ""), dest = String(req.headers["sec-fetch-dest"] || ""), mode = String(req.headers["sec-fetch-mode"] || "");
  if (!site) return true; // not a browser
  if (site === "none" || site === "same-origin") return dest !== "iframe" && dest !== "frame" && dest !== "embed" && dest !== "object";
  return mode === "navigate" && dest === "document"; // a link that opens the page in a tab
}

export const driverOf = (config) => (config.driver === "simulated" ? simulatedDriver(config) : naps2Driver(config));

/** The files of one scan folder as pages, in page order. Files that are not a picture or a PDF are left out. */
export async function pagesOf(dir) {
  const names = (await readdir(dir)).filter((f) => TYPES[extname(f).toLowerCase()]).sort(byName);
  const pages = [];
  for (const [i, file] of names.entries()) pages.push({ n: i + 1, file, name: `page-${i + 1}${extname(file).toLowerCase()}`, type: TYPES[extname(file).toLowerCase()], size: (await stat(join(dir, file))).size });
  return pages;
}

/**
 * Makes the bridge. `listen()` starts it and resolves with the port; `close()` stops it and deletes every page.
 * `log(line)` gets one line for each event (no page content).
 */
export function createBridge({ config, driver = driverOf(config), log = () => {}, journal = null, info = {}, tmp = os.tmpdir(), now = () => Date.now() }) {
  const jobs = new Map(); // id → { id, state, dir, pages, code, error, at, abort }
  const history = []; // the last scans, newest first, for the status page: { at, device, source, color, pages, state, error }
  const startedAt = now();
  const offered = config.sources || SOURCES; // the paper sources this scanner has
  let port = config.port;
  const origins = new Set(config.origins);
  const hosts = () => new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const view = (j) => ({ ok: true, id: j.id, state: j.state, pages: j.pages.map(({ n, name, type, size }) => ({ n, name, type, size })), code: j.code || "", error: j.error || "" });
  let starting = 0; // scans that passed the checks and have no job yet (a second request must see them as busy)
  const running = () => starting > 0 || [...jobs.values()].some((j) => LIVE.has(j.state));

  const drop = async (job) => {
    jobs.delete(job.id);
    if (LIVE.has(job.state)) { job.state = "cancelled"; job.abort.abort(); }
    await job.settled?.catch(() => {});
    await rm(job.dir, { recursive: true, force: true }).catch(() => {});
  };
  /** Deletes the scans the web app did not get in `keepMinutes`. */
  const sweep = async () => { for (const j of [...jobs.values()]) if (!LIVE.has(j.state) && now() - j.at > config.keepMinutes * 60000) { log(`scan ${j.id.slice(0, 8)}: not picked up, pages deleted`); await drop(j); } };

  // The list of scanners is kept for 10 seconds: the window of the web app asks for the status, then starts the scan.
  let listed = { at: -Infinity, names: [] };
  const devicesNow = async () => { if (now() - listed.at > 10000) listed = { names: await driver.devices(), at: now() }; return listed.names; };

  // The feeder sensor for the status and the status page: one read in 2 seconds (each read can start PowerShell). Auto Scan
  // reads the sensor itself, with driver.paper, so that it always sees paper that was just put in.
  let sensed = { at: -Infinity, device: "", value: "unknown" };
  const paperNow = async (device) => {
    if (sensed.device !== device || now() - sensed.at > 2000) sensed = { at: now(), device, value: await driver.paper(device) };
    return sensed.value;
  };

  const status = async () => {
    const devices = await devicesNow();
    const first = devices[0] || "";
    return { ok: true, name: NAME, version: VERSION, protocol: PROTOCOL, driver: driver.name, devices, default_device: first, sources: offered, colors: COLORS, paper: first ? await paperNow(first) : "unknown", busy: running(), jobs: jobs.size, features: FEATURES, wait_minutes: config.wait.minutes };
  };

  /** The local copy of one scan, when the admin turned it on. Never fails the scan. */
  let prunedAt = -Infinity;
  const backup = async (job) => {
    const b = config.backup;
    if (!b?.enabled) return;
    try {
      await savePages({ folder: b.folder, dir: job.dir, pages: job.pages, id: job.id, at: new Date(now()) });
      log(`scan ${job.id.slice(0, 8)}: copy saved on this PC`);
      if (now() - prunedAt > 3600000) { prunedAt = now(); const n = await prune({ folder: b.folder, keepDays: b.keepDays, now: new Date(now()) }); if (n) log(`backup: ${n} day folder(s) older than ${b.keepDays} days deleted`); }
    } catch (e) { log(`error: backup: the copy of scan ${job.id.slice(0, 8)} was not saved (${e?.code || e?.message || e})`); }
  };

  /**
   * Auto Scan: waits until the feeder has paper, then scans. A scanner whose sensor says "unknown" gets a scan try
   * every few seconds; a try without pages (or with an error, as an empty feeder can give) keeps the wait on.
   * Resolves when the pages are in the folder; throws wait_timeout when no paper came in `wait.minutes`.
   */
  const waitAndScan = async (job, note, scanOnce, device) => {
    const w = config.wait, until = now() + w.minutes * 60000;
    let lastTry = -Infinity, lastError = "";
    for (;;) {
      if (job.state !== "waiting") return;
      if (now() > until) throw new BridgeError("wait_timeout", `No paper came in ${w.minutes} minute(s). Auto Scan stopped. Select Auto Scan to wait again.`, 408);
      const paper = await driver.paper(device).catch(() => "unknown");
      if (job.state !== "waiting") return;
      if (paper === "ready") {
        await sleep(w.settleMs, job.abort.signal);
        job.state = note.state = "scanning";
        log(`scan ${job.id.slice(0, 8)}: paper in the feeder, scanning`);
        return scanOnce();
      }
      if (paper === "unknown" && now() - lastTry >= w.tryEverySeconds * 1000) {
        lastTry = now();
        try { await scanOnce(); } catch (e) {
          if (e?.code === "cancelled") throw e;
          const text = e instanceof BridgeError ? e.message : String(e?.message || e);
          if (text !== lastError) log(`scan ${job.id.slice(0, 8)}: still waiting for paper (${text.slice(0, 160)})`);
          lastError = text;
        }
        if (job.state !== "waiting") return;
        if ((await pagesOf(job.dir)).length) { job.state = note.state = "scanning"; return; }
      }
      await sleep(w.checkMs, job.abort.signal);
    }
  };

  const start = async (body) => {
    const source = body.source || offered[0], color = body.color || "color";
    if (!SOURCES.includes(source)) throw new BridgeError("bad_request", `Paper source must be one of: ${SOURCES.join(", ")}.`);
    if (!offered.includes(source)) throw new BridgeError("bad_request", "This scanner does not have this paper source. Select another paper source.");
    if (!COLORS.includes(color)) throw new BridgeError("bad_request", `Colour must be one of: ${COLORS.join(", ")}.`);
    if (running()) throw new BridgeError("busy", "The scanner is busy with another scan. Wait until it is done, then scan again.", 409);
    // Hold the scanner from here to the moment the job is in `jobs`: the awaits below must not let a second scan in.
    starting += 1;
    let device, wait, job;
    try {
      const devices = await devicesNow();
      if (!devices.length) throw new BridgeError("no_scanner", "No scanner was found. Turn the scanner on, connect it to this PC, then try again.", 503);
      device = String(body.device || devices[0]);
      if (!devices.includes(device)) throw new BridgeError("no_scanner", `The scanner "${device.slice(0, 80)}" is not connected to this PC. Select a scanner from the list.`, 404);
      wait = body.wait === true;
      job = { id: randomUUID(), state: wait ? "waiting" : "scanning", dir: await mkdtemp(join(tmp, "jjj-scan-")), pages: [], code: "", error: "", at: now(), abort: new AbortController() };
      jobs.set(job.id, job);
    } finally { starting -= 1; }
    const note = { at: stamp(new Date(now())), device, source, color, pages: 0, state: job.state, auto: wait, error: "" };
    history.unshift(note);
    if (history.length > 10) history.pop();
    log(`scan ${job.id.slice(0, 8)}: ${wait ? "Auto Scan, waiting for paper" : "started"} (${device}, ${source}, ${color})`);
    const say = (text) => log(`scan ${job.id.slice(0, 8)}: ${text}`);
    const scanOnce = () => driver.scan({ device, source, color, dir: job.dir, signal: job.abort.signal, say });
    job.settled = (async () => {
      try {
        if (wait) await waitAndScan(job, note, scanOnce, device); else await scanOnce();
        if (job.state !== "scanning") return; // cancelled meanwhile
        const pages = await pagesOf(job.dir);
        if (!pages.length) throw new BridgeError("no_pages", source === "glass" ? "The scanner gave no page. Put the page on the glass, then scan again." : offered.includes("glass") ? "The scanner gave no pages. Put the paper in the feeder, or select Flatbed, then scan again." : "The scanner gave no pages. Put the paper in the feeder, then scan again.");
        if (pages.length > config.maxPages) throw new BridgeError("too_many_pages", `The scan has ${pages.length} pages. One scan takes ${config.maxPages} pages at most. Scan a smaller stack.`);
        const sizes = await sizesOf(job.dir, pages);
        if (job.state !== "scanning") return; // cancelled meanwhile
        job.pages = pages; job.state = "done"; note.sizes = sizes;
        log(`scan ${job.id.slice(0, 8)}: done, ${pages.length} page(s)${sizes.length ? `: ${sizes.map((z) => `${z.text}${z.cut ? " (may be cut)" : ""}`).join("; ")}` : ""}`);
        await backup(job);
      } catch (e) {
        if (!LIVE.has(job.state)) return;
        job.state = e.code === "cancelled" ? "cancelled" : "failed";
        job.code = e.code || "scan_failed";
        job.error = e instanceof BridgeError ? e.message : "The scan failed. Check the scanner, then scan again.";
        log(`scan ${job.id.slice(0, 8)}: ${job.state} (${job.code}) ${e instanceof BridgeError ? "" : e?.message || ""}`.trim());
      } finally {
        job.at = now();
        Object.assign(note, { state: job.state, pages: job.pages.length, error: job.state === "failed" ? job.error : "" });
      }
    })();
    return job;
  };

  /**
   * The size on paper of each page, for the status page and the log (never for the web app: the protocol stays).
   * cut: the page is as long as the page size of the settings, so the paper can be longer.
   */
  const sizesOf = async (dir, pages) => {
    const page = config.driver === "naps2" ? pageSizeMm(config.naps2?.pageSize) : null, out = [];
    for (const p of pages.slice(0, 20)) {
      const size = /^image\/(jpeg|png)$/.test(p.type) ? paperSize(await readFile(join(dir, p.file)).catch(() => null), config.naps2?.dpi || 300) : null;
      out.push({ n: p.n, text: sizeText(size), cut: mayBeCut(size, page) });
    }
    return out;
  };

  const health = () => ({ ok: true, name: NAME, version: VERSION, protocol: PROTOCOL, pid: process.pid, port, driver: driver.name, started_at: new Date(startedAt).toISOString(), home: info.home || "", config_file: info.configFile || "", log_file: journal?.file || "" });
  /** What the status page shows. A driver that cannot list the scanners is a line on the page, not an error page. */
  const pageView = async () => {
    let devices = [], devicesError = "", paper = "unknown";
    try { devices = await devicesNow(); if (devices[0]) paper = await paperNow(devices[0]); }
    catch (e) { devicesError = e instanceof BridgeError ? e.message : "The bridge could not ask for the scanners. Look at the log lines below."; }
    let check = { ok: true, text: "" };
    try { check = (await driver.check?.()) || check; } catch { /* the page still shows */ }
    return { name: NAME, version: VERSION, port, driver: driver.name, check, backup: config.backup, waitMinutes: config.wait.minutes, devices, devicesError, paper, sources: offered, origins: [...origins], startedAt: stamp(new Date(startedAt)), busy: running(), scans: history.map((h) => ({ ...h })), lines: (journal?.lines() || []).slice(-60), logFile: journal?.file || "", logProblem: journal?.problem() || "", configFile: info.configFile || "", naps2: config.driver === "naps2" ? { pageSize: config.naps2.pageSize || "", profile: config.naps2.profile || "" } : null, refresh: 15 };
  };

  const readBody = (req) => new Promise((resolve, reject) => {
    let text = "", over = false;
    req.on("data", (d) => { if (over) return; text += d; if (text.length > 4096) { over = true; text = ""; reject(new BridgeError("bad_request", "The request is too long.", 413)); } }); // the rest is read and dropped
    req.on("end", () => { if (over) return; if (!text) return resolve({}); try { const v = JSON.parse(text); resolve(v && typeof v === "object" ? v : {}); } catch { reject(new BridgeError("bad_request", "The request is not correct JSON.")); } });
    req.on("error", reject);
  });

  const handle = async (req, res) => {
    const origin = req.headers.origin || "";
    const base = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", Vary: "Origin" };
    const send = (code, body, headers = {}) => { const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)); res.writeHead(code, { ...base, "Content-Type": "application/json; charset=utf-8", ...headers, "Content-Length": data.length }); res.end(data); };
    try {
      if (!hosts().has(String(req.headers.host || "").toLowerCase())) throw new BridgeError("host_refused", "This address is not the bridge's own address.", 403);
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      // A person who opens the address in the browser of this PC sees the status page; the setup program reads /health.
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/health") && !origin) {
        if (!direct(req)) throw new BridgeError("origin_refused", "This web page may not use the scanner bridge.", 403);
        if (url.pathname === "/health") return send(200, health());
        return send(200, Buffer.from(statusPage(await pageView())), PAGE_HEADERS);
      }
      if (!origins.has(origin)) throw new BridgeError("origin_refused", "This web page may not use the scanner bridge.", 403);
      base["Access-Control-Allow-Origin"] = origin;
      if (req.method === "OPTIONS") { res.writeHead(204, { ...base, "Access-Control-Allow-Methods": "GET, POST, DELETE", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Private-Network": "true", "Access-Control-Max-Age": "600" }); return res.end(); }
      const m = url.pathname.match(/^\/v1\/scans\/([0-9a-f-]{36})(?:\/pages\/(\d{1,4}))?$/);
      if (req.method === "GET" && url.pathname === "/v1/status") return send(200, await status());
      if (req.method === "POST" && url.pathname === "/v1/scans") { const job = await start(await readBody(req)); return send(201, view(job)); }
      if (m) {
        const job = jobs.get(m[1]);
        if (!job) throw new BridgeError("not_found", "This scan is not on the bridge any more. Scan again.", 404);
        if (req.method === "DELETE" && !m[2]) { await drop(job); log(`scan ${job.id.slice(0, 8)}: pages deleted`); return send(200, { ok: true }); }
        if (req.method === "GET" && !m[2]) return send(200, view(job));
        if (req.method === "GET") {
          const page = job.state === "done" && job.pages.find((p) => p.n === Number(m[2]));
          if (!page) throw new BridgeError("not_found", "This page is not on the bridge. Scan again.", 404);
          return send(200, await readFile(join(job.dir, page.file)), { "Content-Type": page.type });
        }
      }
      throw new BridgeError("not_found", "The bridge does not know this address.", 404);
    } catch (e) {
      if (!(e instanceof BridgeError)) log(`error: ${e?.message || e}`);
      send(e instanceof BridgeError ? e.status : 500, { ok: false, code: e.code || "error", error: e instanceof BridgeError ? e.message : "The bridge had an error. Look at its window on this PC." });
    }
  };

  /**
   * Deletes scan folders that an earlier bridge left behind (it was stopped by force, or the PC lost power).
   * A folder is old when nothing changed in it for longer than a scan and its pickup can take.
   */
  const sweepOld = async () => {
    const limit = config.keepMinutes * 60000 + (config.scanTimeoutSeconds || 300) * 1000 + 60000;
    let n = 0;
    for (const name of await readdir(tmp).catch(() => [])) {
      if (!name.startsWith("jjj-scan-")) continue;
      const dir = join(tmp, name);
      const at = (await stat(dir).catch(() => null))?.mtimeMs;
      if (at && now() - at > limit && ![...jobs.values()].some((j) => j.dir === dir)) { await rm(dir, { recursive: true, force: true }).catch(() => {}); n += 1; }
    }
    if (n) log(`start: ${n} old scan folder(s) deleted`);
    return n;
  };

  const server = http.createServer(handle);
  let timer = null;
  return {
    server, jobs, sweep, sweepOld, history,
    listen: () => new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, "127.0.0.1", () => { port = server.address().port; timer = setInterval(() => sweep().catch(() => {}), 30000); timer.unref(); sweepOld().catch(() => {}).then(() => resolve(port)); });
    }),
    close: async () => { clearInterval(timer); for (const j of [...jobs.values()]) await drop(j); await new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); }); },
  };
}
