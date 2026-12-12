// JJJ Scan Bridge: the server's rules, with the simulated scanner.  node --test test/*.test.mjs
import test from "node:test";
import http from "node:http";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { loadConfig, cleanOrigin, merge, DEFAULTS, PROTOCOL, VERSION } from "../core/config.mjs";
import { BridgeError } from "../core/errors.mjs";
import { createLog } from "../core/log.mjs";
import { esc } from "../core/page.mjs";
import { createBridge, direct } from "../core/server.mjs";
import { simulatedDriver } from "../core/simulated.mjs";
import { dayOf, prune } from "../core/backup.mjs";
import { mayBeCut, pageSizeMm, paperSize, pictureSize, sizeText } from "../core/imagesize.mjs";

const ORIGIN = "https://jjj-automations.base44.app";
/** A bridge on a free port with its own temporary folder. */
async function bridgeFor(t, over = {}, extra = {}) {
  const tmp = mkdtempSync(join(os.tmpdir(), "bridge-test-"));
  const config = loadConfig({ over: { port: 0, driver: "simulated", simulated: { delayMs: 5, pages: { feeder: 2, duplex: 4, glass: 1 } }, ...over } });
  const lines = [];
  const bridge = createBridge({ config, tmp, log: (l) => lines.push(l), ...extra });
  const port = await bridge.listen();
  t.after(async () => { await bridge.close(); rmSync(tmp, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${port}`;
  const call = async (path, init = {}) => { const r = await fetch(base + path, { ...init, headers: { Origin: ORIGIN, ...(init.headers || {}) } }); return { r, body: /json/.test(r.headers.get("content-type") || "") ? await r.json() : await r.arrayBuffer() }; };
  const post = (body) => call("/v1/scans", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const done = async (id) => { for (let i = 0; i < 400; i++) { const { body } = await call(`/v1/scans/${id}`); if (body.state !== "scanning" && body.state !== "waiting") return body; await new Promise((s) => setTimeout(s, 10)); } throw new Error("the scan did not end"); };
  return { bridge, base, port, call, post, done, tmp, lines, config };
}

test("config: defaults, a merge, and bad values", () => {
  const c = loadConfig();
  assert.equal(c.port, 47826);
  assert.deepEqual(c.origins, [ORIGIN]);
  assert.equal(c.driver, "naps2");
  assert.equal(merge(DEFAULTS, { naps2: { dpi: 200 } }).naps2.driver, "wia", "a merge keeps the other values");
  assert.equal(cleanOrigin("https://jjj-automations.base44.app/some/page"), ORIGIN);
  assert.equal(cleanOrigin("ftp://x"), "");
  assert.throws(() => loadConfig({ over: { origins: ["not a web address"] } }), /origins must be/);
  assert.throws(() => loadConfig({ over: { driver: "twain-direct" } }), /driver must be/);
  assert.throws(() => loadConfig({ over: { port: 70000 } }), /port must be/);
  // a settings file that Notepad saved with a mark (BOM) at its start is read like every other
  const dir = mkdtempSync(join(os.tmpdir(), "bridge-config-"));
  writeFileSync(join(dir, "config.json"), "\uFEFF{ \"port\": 5001 }");
  assert.equal(loadConfig({ file: join(dir, "config.json") }).port, 5001);
  writeFileSync(join(dir, "config.json"), "{ port: 5001 }");
  assert.throws(() => loadConfig({ file: join(dir, "config.json") }), /is not correct JSON/);
  rmSync(dir, { recursive: true, force: true });
});

test("it listens on 127.0.0.1 only", async (t) => {
  const { bridge } = await bridgeFor(t);
  assert.equal(bridge.server.address().address, "127.0.0.1");
});

test("a web page that is not in the list is refused; so is a request with no origin", async (t) => {
  const { base, call } = await bridgeFor(t);
  const other = await fetch(`${base}/v1/status`, { headers: { Origin: "https://example.com" } });
  assert.equal(other.status, 403);
  assert.equal((await other.json()).code, "origin_refused");
  assert.equal(other.headers.get("access-control-allow-origin"), null, "no CORS header for a refused origin");
  const none = await fetch(`${base}/v1/status`);
  assert.equal(none.status, 403);
  const post = await fetch(`${base}/v1/scans`, { method: "POST", headers: { Origin: "https://example.com", "Content-Type": "application/json" }, body: "{}" });
  assert.equal(post.status, 403, "another website cannot start a scan");
  const { r } = await call("/v1/status");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("access-control-allow-origin"), ORIGIN);
});

test("the Host header must be the bridge's own address (DNS rebinding)", async (t) => {
  const { port } = await bridgeFor(t);
  const http = await import("node:http");
  const status = await new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/v1/status", headers: { Host: "evil.example.com", Origin: ORIGIN } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on("error", reject); req.end();
  });
  assert.equal(status, 403);
});

test("the status page: the address in the browser of this PC shows that the bridge is on", async (t) => {
  const journal = createLog({ keep: 50 });
  const { base, post, done } = await bridgeFor(t, {}, { journal, log: journal.write, info: { configFile: "C:\\bridge\\config.json" } });
  await done((await post({ source: "feeder", color: "gray" })).body.id);
  const r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /text\/html/);
  assert.match(r.headers.get("content-security-policy"), /default-src 'none'.*frame-ancestors 'none'/);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.equal(r.headers.get("access-control-allow-origin"), null, "no web page can read it");
  const html = await r.text();
  assert.match(html, /JJJ Scan Bridge \d+\.\d+\.\d+/);
  assert.match(html, /The bridge is on and ready/);
  assert.match(html, /Simulated scanner/);
  assert.match(html, /<td>Feeder<\/td><td>Grey<\/td><td>2<\/td><td>1: 210\.1 x 296\.9 mm<br>2: 210\.1 x 296\.9 mm<\/td><td>Done<\/td>/, "the last scan: names, never codes, and the size on paper of each page");
  assert.match(html, /Size on paper: the size of each page in millimetres/);
  assert.doesNotMatch(html, /may be cut/, "the simulated scanner sends no page size");
  assert.match(html, /scan [0-9a-f]{8}: done, 2 page\(s\)/, "the log lines");
  assert.match(html, /C:\\bridge\\config\.json/);
  assert.doesNotMatch(html, /<script/i, "no script on the page");
  assert.doesNotMatch(html, /page\.1\.jpg|jjj-scan-/, "never a file or a folder of a scan");
});

test("the status page says what is wrong: no scanner, a failed scan, a driver that cannot start", async (t) => {
  const none = await bridgeFor(t, { simulated: { devices: [] } });
  assert.match(await (await fetch(`${none.base}/`)).text(), /The bridge is on, but no scanner was found/);
  const empty = await bridgeFor(t, { simulated: { delayMs: 5, pages: { feeder: 0 } } });
  await empty.done((await empty.post({ source: "feeder" })).body.id);
  assert.match(await (await fetch(`${empty.base}/`)).text(), /Failed: The scanner gave no pages/);
  const broken = await bridgeFor(t, {}, { driver: { name: "naps2", devices: async () => { throw new BridgeError("naps2_missing", "NAPS2 is not installed on this PC.", 503); }, paper: async () => "unknown", check: async () => ({ ok: false, text: "NAPS2 was not found." }), scan: async () => {} } });
  const html = await (await fetch(`${broken.base}/`)).text();
  assert.match(html, /The bridge is on, but it cannot scan/);
  assert.match(html, /NAPS2 is not installed on this PC\./);
});

test("the status page escapes every name: a scanner name cannot put HTML on the page", async (t) => {
  const { base } = await bridgeFor(t, { simulated: { devices: ['<img src=x onerror="alert(1)">'] } });
  const html = await (await fetch(`${base}/`)).text();
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.equal(esc(`<a href='x'>&</a>`), "&lt;a href=&#39;x&#39;&gt;&amp;&lt;/a&gt;");
});

test("the status page and /health are for this PC: a web page that loads them in the background gets nothing", async (t) => {
  const { base } = await bridgeFor(t);
  // node:http sends the headers as written (fetch of Node.js writes its own Sec-Fetch-Mode)
  const get = (path, headers) => new Promise((resolve, reject) => { http.get(base + path, { headers }, (res) => { let text = ""; res.on("data", (d) => { text += d; }); res.on("end", () => resolve({ status: res.statusCode, json: async () => JSON.parse(text) })); }).on("error", reject); });
  // a person: the address typed, a link that opens in a tab, a reload
  assert.equal((await get("/", { "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" })).status, 200);
  assert.equal((await get("/", { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" })).status, 200);
  assert.equal((await get("/", { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" })).status, 200);
  // a web page in the background: a fetch, a picture, a frame
  for (const h of [{ "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "empty" }, { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" }, { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "iframe" }, { "Sec-Fetch-Site": "same-site", "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "script" }]) {
    for (const path of ["/", "/health"]) { const r = await get(path, h); assert.equal(r.status, 403, `${path} ${JSON.stringify(h)}`); assert.equal((await r.json()).code, "origin_refused"); }
  }
  // with an Origin header the two addresses are not there at all, also for the live app
  assert.equal((await get("/health", { Origin: ORIGIN })).status, 404);
  assert.equal((await get("/", { Origin: "https://example.com" })).status, 403);
  assert.equal(direct({ headers: {} }), true, "a program without a browser (the setup program)");
});

test("/health: what the setup program reads — the name, the version, the process, the files", async (t) => {
  const journal = createLog({ file: "" });
  const { base, port } = await bridgeFor(t, {}, { journal, info: { home: "C:\\home", configFile: "C:\\home\\config.json" } });
  const h = await (await fetch(`${base}/health`)).json();
  assert.deepEqual({ ok: h.ok, name: h.name, version: h.version, protocol: h.protocol, pid: h.pid, port: h.port, driver: h.driver, home: h.home, config_file: h.config_file }, { ok: true, name: "JJJ Scan Bridge", version: VERSION, protocol: PROTOCOL, pid: process.pid, port, driver: "simulated", home: "C:\\home", config_file: "C:\\home\\config.json" });
  assert.ok(!Number.isNaN(Date.parse(h.started_at)));
  assert.equal(JSON.stringify(h).includes("Simulated scanner"), false, "no scanner name: /health never starts the driver");
});

test("the paper sources of the scanner: a sheet-fed scanner has no flatbed", async (t) => {
  assert.deepEqual(loadConfig().sources, ["feeder", "duplex", "glass"]);
  assert.deepEqual(loadConfig({ over: { sources: ["duplex", "feeder", "feeder"] } }).sources, ["feeder", "duplex"], "one order, no twin");
  assert.throws(() => loadConfig({ over: { sources: [] } }), /sources must be/);
  assert.throws(() => loadConfig({ over: { sources: ["tray"] } }), /sources must be/);
  const { call, post, done, base } = await bridgeFor(t, { sources: ["feeder", "duplex"] });
  assert.deepEqual((await call("/v1/status")).body.sources, ["feeder", "duplex"]);
  const refused = await post({ source: "glass" });
  assert.equal(refused.r.status, 400);
  assert.match(refused.body.error, /does not have this paper source/);
  assert.equal((await done((await post({})).body.id)).pages.length, 2, "no source named: the first one of the scanner");
  assert.match(await (await fetch(`${base}/`)).text(), /<dd>Feeder; Feeder, both sides<\/dd>/);
  const empty = await bridgeFor(t, { sources: ["feeder", "duplex"], simulated: { delayMs: 5, pages: { feeder: 0 } } });
  assert.equal((await empty.done((await empty.post({})).body.id)).error, "The scanner gave no pages. Put the paper in the feeder, then scan again.", "no word about a flatbed that the scanner does not have");
  const flat = await bridgeFor(t, { sources: ["glass"] });
  assert.equal((await flat.done((await flat.post({})).body.id)).pages.length, 1);
});

test("a start deletes scan folders that an earlier bridge left behind, and only old ones", async (t) => {
  const { bridge, tmp, lines, post, done } = await bridgeFor(t, { keepMinutes: 10, scanTimeoutSeconds: 300 });
  const old = join(tmp, "jjj-scan-old1"), young = join(tmp, "jjj-scan-new1"), other = join(tmp, "holiday-photos");
  for (const d of [old, young, other]) { mkdirSync(d); writeFileSync(join(d, "page.1.jpg"), "x"); }
  const hourAgo = new Date(Date.now() - 3600_000);
  utimesSync(old, hourAgo, hourAgo); utimesSync(other, hourAgo, hourAgo);
  const job = await done((await post({})).body.id); // a scan of this bridge that waits for its pickup
  assert.equal(await bridge.sweepOld(), 1);
  const left = readdirSync(tmp);
  assert.equal(left.includes("jjj-scan-old1"), false, "the old folder is gone");
  assert.ok(left.includes("jjj-scan-new1") && left.includes("holiday-photos"), "a new scan folder and a folder of another program stay");
  assert.equal(left.length, 3, "the folder of the waiting scan stays");
  assert.equal(job.pages.length, 2);
  assert.ok(lines.some((l) => /1 old scan folder\(s\) deleted/.test(l)));
});

test("preflight: methods, the content-type header and the private network header", async (t) => {
  const { call } = await bridgeFor(t);
  const { r } = await call("/v1/scans", { method: "OPTIONS", headers: { "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type", "Access-Control-Request-Private-Network": "true" } });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("access-control-allow-origin"), ORIGIN);
  assert.match(r.headers.get("access-control-allow-methods"), /POST/);
  assert.match(r.headers.get("access-control-allow-methods"), /DELETE/);
  assert.equal(r.headers.get("access-control-allow-headers"), "content-type");
  assert.equal(r.headers.get("access-control-allow-private-network"), "true");
});

test("status: the scanner by name, the sources, the paper, protocol 1", async (t) => {
  const { call } = await bridgeFor(t);
  const { body } = await call("/v1/status");
  assert.equal(body.ok, true);
  assert.equal(body.name, "JJJ Scan Bridge");
  assert.equal(body.protocol, 1);
  assert.deepEqual(body.devices, ["Simulated scanner"]);
  assert.equal(body.default_device, "Simulated scanner");
  assert.deepEqual(body.sources, ["feeder", "duplex", "glass"]);
  assert.deepEqual(body.colors, ["color", "gray", "bw"]);
  assert.equal(body.paper, "ready");
  assert.equal(body.busy, false);
  assert.equal(body.jobs, 0);
  assert.deepEqual(body.features, ["wait", "backup"], "the web app offers Auto Scan only when the bridge can wait");
  assert.equal(body.wait_minutes, 30);
});

test("a scan: start, wait, get each page, delete — the folder is gone", async (t) => {
  const { call, post, done, tmp, base } = await bridgeFor(t);
  const { r, body } = await post({ source: "feeder", color: "gray" });
  assert.equal(r.status, 201);
  assert.equal(body.state, "scanning");
  const job = await done(body.id);
  assert.equal(job.state, "done");
  assert.deepEqual(job.pages.map((p) => [p.n, p.name, p.type]), [[1, "page-1.jpg", "image/jpeg"], [2, "page-2.jpg", "image/jpeg"]]);
  assert.ok(job.pages.every((p) => p.size > 1000));
  assert.equal(JSON.stringify(job).includes(tmp), false, "the answer does not name a folder of the PC");
  const page = await call(`/v1/scans/${body.id}/pages/1`);
  assert.equal(page.r.headers.get("content-type"), "image/jpeg");
  assert.equal(page.body.byteLength, job.pages[0].size);
  assert.deepEqual([...new Uint8Array(page.body).slice(0, 2)], [0xff, 0xd8], "a JPEG");
  assert.equal((await call(`/v1/scans/${body.id}/pages/3`)).r.status, 404);
  const other = await fetch(`${base}/v1/scans/${body.id}/pages/1`, { headers: { Origin: "https://example.com" } });
  assert.equal(other.status, 403, "another website cannot read a page");
  assert.equal(readdirSync(tmp).length, 1);
  assert.equal((await call(`/v1/scans/${body.id}`, { method: "DELETE" })).r.status, 200);
  assert.equal(readdirSync(tmp).length, 0, "the pages are deleted at pickup");
  assert.equal((await call(`/v1/scans/${body.id}`)).r.status, 404);
  assert.equal((await call("/v1/status")).body.jobs, 0);
});

test("flatbed gives 1 page; both sides gives 4", async (t) => {
  const { post, done } = await bridgeFor(t);
  assert.equal((await done((await post({ source: "glass" })).body.id)).pages.length, 1);
  assert.equal((await done((await post({ source: "duplex" })).body.id)).pages.length, 4);
});

test("refused: a wrong source, a wrong colour, a scanner that is not connected, a body that is not JSON", async (t) => {
  const { post, call } = await bridgeFor(t);
  assert.equal((await post({ source: "tray 9" })).r.status, 400);
  assert.equal((await post({ color: "sepia" })).r.status, 400);
  const gone = await post({ device: "EPSON of another room" });
  assert.equal(gone.r.status, 404);
  assert.equal(gone.body.code, "no_scanner");
  const bad = await call("/v1/scans", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json" });
  assert.equal(bad.r.status, 400);
  const long = await call("/v1/scans", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device: "x".repeat(5000) }) });
  assert.equal(long.r.status, 413);
  assert.equal((await call("/v1/scans/not-an-id")).r.status, 404);
});

test("no scanner connected: a plain message", async (t) => {
  const { post, call } = await bridgeFor(t, { simulated: { devices: [] } });
  const { r, body } = await post({});
  assert.equal(r.status, 503);
  assert.equal(body.code, "no_scanner");
  assert.match(body.error, /Turn the scanner on/);
  const s = (await call("/v1/status")).body;
  assert.deepEqual([s.devices, s.default_device, s.paper], [[], "", "unknown"]);
});

test("an empty feeder: the scan fails with no_pages and says what to do", async (t) => {
  const { post, done } = await bridgeFor(t, { simulated: { delayMs: 5, pages: { feeder: 0 } } });
  const job = await done((await post({ source: "feeder" })).body.id);
  assert.equal(job.state, "failed");
  assert.equal(job.code, "no_pages");
  assert.match(job.error, /Put the paper in the feeder/);
});

test("more pages than maxPages: refused", async (t) => {
  const { post, done } = await bridgeFor(t, { maxPages: 3, simulated: { delayMs: 1, pages: { feeder: 4 } } });
  const job = await done((await post({})).body.id);
  assert.equal(job.code, "too_many_pages");
});

test("one scan at a time; DELETE stops a scan that runs", async (t) => {
  const { post, call, tmp } = await bridgeFor(t, { simulated: { delayMs: 300, pages: { feeder: 5 } } });
  const first = await post({});
  assert.equal(first.r.status, 201);
  assert.equal((await call("/v1/status")).body.busy, true);
  const second = await post({});
  assert.equal(second.r.status, 409);
  assert.equal(second.body.code, "busy");
  assert.equal((await call(`/v1/scans/${first.body.id}`, { method: "DELETE" })).r.status, 200);
  assert.equal((await call("/v1/status")).body.busy, false);
  assert.equal(readdirSync(tmp).length, 0, "the folder of the stopped scan is gone");
  assert.equal((await post({})).r.status, 201, "the scanner is free again");
});

test("pages that nobody gets are deleted after keepMinutes", async (t) => {
  let clock = 1_000_000;
  const { post, done, bridge, tmp, call } = await bridgeFor(t, { keepMinutes: 10 }, { now: () => clock });
  const id = (await post({})).body.id;
  await done(id);
  clock += 9 * 60000; await bridge.sweep();
  assert.equal((await call(`/v1/scans/${id}`)).r.status, 200, "still there after 9 minutes");
  clock += 2 * 60000; await bridge.sweep();
  assert.equal((await call(`/v1/scans/${id}`)).r.status, 404);
  assert.equal(readdirSync(tmp).length, 0);
});

test("close deletes every page", async (t) => {
  const { post, done, bridge, tmp } = await bridgeFor(t);
  await done((await post({})).body.id);
  assert.equal(readdirSync(tmp).length, 1);
  await bridge.close();
  assert.equal(readdirSync(tmp).length, 0);
});

test("the log names the scan and the page count, never a file", async (t) => {
  const { post, done, lines, tmp } = await bridgeFor(t);
  await done((await post({})).body.id);
  assert.ok(lines.some((l) => /started \(Simulated scanner, feeder, color\)/.test(l)));
  assert.ok(lines.some((l) => /done, 2 page\(s\): 210\.1 x 296\.9 mm; 210\.1 x 296\.9 mm$/.test(l)), "the size on paper of each page");
  assert.ok(lines.every((l) => !l.includes(tmp)));
});

test("the command line: --sources names the paper sources; a wrong word stops the start with a plain message", async (t) => {
  const { spawn, spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const bin = fileURLToPath(new URL("../bin/scan-bridge.mjs", import.meta.url));
  const dir = mkdtempSync(join(os.tmpdir(), "bridge-cli-"));
  const settings = join(dir, "config.json");
  writeFileSync(settings, JSON.stringify({ port: 0, driver: "simulated" }));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bad = spawnSync(process.execPath, [bin, "--config", settings, "--sources", "feeder,tray"], { encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /did not start: sources must be/);

  const child = spawn(process.execPath, [bin, "--config", settings, "--sources", "feeder, duplex"], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill());
  const base = await new Promise((resolve, reject) => {
    let text = "";
    child.stdout.on("data", (d) => { text += d; const m = text.match(/http:\/\/127\.0\.0\.1:\d+/); if (m) resolve(m[0]); });
    child.on("exit", () => reject(new Error(`the bridge stopped: ${text}`)));
  });
  const status = await (await fetch(`${base}/v1/status`, { headers: { Origin: ORIGIN } })).json();
  assert.deepEqual(status.sources, ["feeder", "duplex"]);
});

// ---- Auto Scan (wait: true) ----
/** A simulated scanner whose feeder sensor the test sets: paper.now = "empty" | "ready" | "unknown". */
function feederDriver(config, paper, extra = {}) {
  const sim = simulatedDriver(config);
  return { ...sim, scans: 0, async paper() { return paper.now; }, async scan(a) { this.scans += 1; if (extra.scan) return extra.scan.call(this, a, sim); return sim.scan(a); } };
}
const waitConfig = { wait: { minutes: 1, checkMs: 100, settleMs: 0, tryEverySeconds: 1 } };
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error("the state did not come"); };

test("Auto Scan: the scan waits for paper, then scans the whole stack", async (t) => {
  const paper = { now: "empty" };
  const config = loadConfig({ over: { port: 0, driver: "simulated", simulated: { delayMs: 5, pages: { feeder: 3 } }, ...waitConfig } });
  const driver = feederDriver(config, paper);
  const { post, call, done } = await bridgeFor(t, { ...waitConfig, simulated: { delayMs: 5, pages: { feeder: 3 } } }, { driver });
  const { r, body } = await post({ source: "feeder", wait: true });
  assert.equal(r.status, 201);
  assert.equal(body.state, "waiting");
  await new Promise((s) => setTimeout(s, 350));
  assert.equal((await call(`/v1/scans/${body.id}`)).body.state, "waiting", "no paper: it still waits");
  assert.equal(driver.scans, 0, "an empty feeder is not scanned");
  assert.equal((await call("/v1/status")).body.busy, true, "a wait holds the scanner");
  assert.equal((await post({})).r.status, 409, "no other scan while Auto Scan waits");
  paper.now = "ready";
  const job = await done(body.id);
  assert.equal(job.state, "done");
  assert.equal(job.pages.length, 3);
  assert.equal(driver.scans, 1);
});

test("Auto Scan: Stop (DELETE) ends the wait; the scanner is free again", async (t) => {
  const paper = { now: "empty" };
  const { post, call, tmp, bridge } = await bridgeFor(t, waitConfig, { driver: feederDriver(loadConfig({ over: { driver: "simulated" } }), paper) });
  const { body } = await post({ wait: true });
  assert.equal((await call(`/v1/scans/${body.id}`, { method: "DELETE" })).r.status, 200);
  assert.equal((await call("/v1/status")).body.busy, false);
  assert.equal(readdirSync(tmp).length, 0);
  assert.equal(bridge.history[0].state, "cancelled");
});

test("Auto Scan: no paper in wait.minutes ends the wait with wait_timeout", async (t) => {
  const paper = { now: "empty" };
  const { post, done } = await bridgeFor(t, { wait: { ...waitConfig.wait, minutes: 0.005 } }, { driver: feederDriver(loadConfig({ over: { driver: "simulated" } }), paper) });
  const job = await done((await post({ wait: true })).body.id);
  assert.equal(job.state, "failed");
  assert.equal(job.code, "wait_timeout");
  assert.match(job.error, /No paper came/);
});

test("Auto Scan: a scanner without a feeder sensor gets a scan try; a try with no page keeps the wait on", async (t) => {
  const paper = { now: "unknown" };
  let fed = false;
  const config = loadConfig({ over: { driver: "simulated", simulated: { delayMs: 1, pages: { feeder: 2 } } } });
  const driver = feederDriver(config, paper, { async scan(a, sim) { if (!fed) throw new BridgeError("scan_failed", "The scanner did not scan. NAPS2 said: no pages in the feeder", 502); return sim.scan(a); } });
  const { post, call, done, lines } = await bridgeFor(t, waitConfig, { driver });
  const { body } = await post({ wait: true });
  await until(() => driver.scans >= 1);
  assert.equal((await call(`/v1/scans/${body.id}`)).body.state, "waiting", "a failed try is not the end of Auto Scan");
  fed = true;
  const job = await done(body.id);
  assert.equal(job.state, "done");
  assert.equal(job.pages.length, 2);
  assert.equal(lines.filter((l) => l.includes("still waiting for paper")).length, 1, "the same reason is one log line, not one line for each try");
});

test("Auto Scan: a scan without wait is the Manual Scan of before", async (t) => {
  const { post } = await bridgeFor(t, { simulated: { delayMs: 400, paper: "empty", pages: { feeder: 1 } } }); // long enough that the first scan still runs at the second request
  assert.equal((await post({ wait: false })).body.state, "scanning");
  assert.equal((await post({ wait: "yes" })).r.status, 409, "only wait: true waits; the scan before still runs");
});

test("two scans started at the same moment: one runs, the other gets 409 busy", async (t) => {
  const { post } = await bridgeFor(t, { simulated: { delayMs: 200, pages: { feeder: 1 } } });
  const codes = (await Promise.all([post({}), post({}), post({ wait: true })])).map((x) => x.r.status).sort();
  assert.deepEqual(codes, [201, 409, 409]);
});

test("the status and the status page read the feeder sensor at most once in 2 seconds", async (t) => {
  let reads = 0;
  const config = loadConfig({ over: { driver: "simulated" } });
  const sim = simulatedDriver(config);
  const driver = { ...sim, paper: async () => { reads += 1; return "ready"; } };
  const { call, base } = await bridgeFor(t, {}, { driver });
  for (let i = 0; i < 3; i++) assert.equal((await call("/v1/status")).body.paper, "ready");
  await fetch(base + "/");
  assert.equal(reads, 1);
});

// ---- the local copy of the scans ----
test("backup off (the default): no copy is made", async (t) => {
  const { post, done, config } = await bridgeFor(t);
  assert.deepEqual(config.backup, { enabled: false, folder: "", keepDays: 30 });
  assert.equal((await done((await post({})).body.id)).state, "done");
});

test("backup on: each page is copied to <folder>/<day>/, and the copy stays after the pickup", async (t) => {
  const folder = mkdtempSync(join(os.tmpdir(), "bridge-backup-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const { post, done, call, lines } = await bridgeFor(t, { backup: { enabled: true, folder, keepDays: 30 } });
  const id = (await post({ source: "feeder" })).body.id;
  assert.equal((await done(id)).state, "done");
  await call(`/v1/scans/${id}`, { method: "DELETE" });
  const day = readdirSync(folder);
  assert.deepEqual(day, [dayOf(new Date())]);
  const files = readdirSync(join(folder, day[0])).sort();
  assert.equal(files.length, 2);
  assert.match(files[0], new RegExp(`^\\d{6}-${id.slice(0, 8)}-page-1\\.jpg$`));
  assert.ok(lines.some((l) => l.includes("copy saved on this PC")));
});

test("backup: old day folders are deleted; other files and folders are never touched", async () => {
  const folder = mkdtempSync(join(os.tmpdir(), "bridge-backup-"));
  for (const d of ["2026-01-01", "2026-02-28", "2026-03-01", "my notes"]) mkdirSync(join(folder, d));
  writeFileSync(join(folder, "2026-01-02"), "a file with a date name");
  const n = await prune({ folder, keepDays: 30, now: new Date(2026, 2, 31) });
  assert.equal(n, 2);
  assert.deepEqual(readdirSync(folder).sort(), ["2026-01-02", "2026-03-01", "my notes"], "30 days back is kept; 31 days back is deleted");
  rmSync(folder, { recursive: true, force: true });
});

test("backup: a copy that fails is a log line; the scan is still done", async (t) => {
  const dir = mkdtempSync(join(os.tmpdir(), "bridge-backup-"));
  const file = join(dir, "a-file");
  writeFileSync(file, "x"); // a file where the folder must be: the copy cannot be made
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { post, done, lines } = await bridgeFor(t, { backup: { enabled: true, folder: file, keepDays: 30 } });
  assert.equal((await done((await post({})).body.id)).state, "done");
  assert.ok(lines.some((l) => /error: backup/.test(l)));
});

test("backup settings: a folder is necessary when it is on; keepDays is a whole number", () => {
  assert.throws(() => loadConfig({ over: { backup: { enabled: true, folder: "" } } }), /backup.folder must be a full folder path/);
  assert.throws(() => loadConfig({ over: { backup: { enabled: true, folder: "scans" } } }), /full folder path/);
  assert.throws(() => loadConfig({ over: { backup: { keepDays: 0 } } }), /keepDays/);
  assert.equal(loadConfig({ over: { backup: { enabled: true, folder: "C:\\Scans" } } }).backup.enabled, true);
  assert.throws(() => loadConfig({ over: { wait: { minutes: 0 } } }), /wait.minutes/);
});

test("the size on paper: from the header of a JPEG or a PNG; NAPS2's page sizes; 'may be cut'", () => {
  const u16 = (v) => [(v >> 8) & 255, v & 255], u32 = (v) => [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];
  // a JPEG with an EXIF block first, then JFIF at 300 dpi, then SOF2 (progressive)
  const exif = [0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0];
  const jfif = (unit, d) => [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, unit, ...u16(d), ...u16(d), 0, 0];
  const sof = (w, h) => [0xff, 0xc2, 0, 11, 8, ...u16(h), ...u16(w), 1, 1, 0x11, 0];
  const jpg = Buffer.from([0xff, 0xd8, ...exif, ...jfif(1, 300), ...sof(2550, 4650)]);
  assert.deepEqual(pictureSize(jpg), { width: 2550, height: 4650, dpiX: 300, dpiY: 300 });
  assert.deepEqual(paperSize(jpg), { widthMm: 215.9, heightMm: 393.7 });
  // dots per centimetre; no resolution: the dpi of the settings
  assert.deepEqual(paperSize(Buffer.from([0xff, 0xd8, ...jfif(2, 118), ...sof(945, 1417)])), { widthMm: 80.1, heightMm: 120.1 }, "118 dots per cm = 299.7 dpi");
  assert.deepEqual(paperSize(Buffer.from([0xff, 0xd8, ...jfif(0, 1), ...sof(945, 1417)]), 300), { widthMm: 80, heightMm: 120 });
  assert.deepEqual(paperSize(Buffer.from([0xff, 0xd8, ...jfif(0, 1), ...sof(945, 1417)]), 200), { widthMm: 120, heightMm: 180 });
  // a PNG with pHYs (11811 dots per metre = 300 dpi)
  const chunk = (type, data) => [...u32(data.length), ...Buffer.from(type), ...data, 0, 0, 0, 0];
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk("IHDR", [...u32(1181), ...u32(1772), 8, 2, 0, 0, 0]), ...chunk("pHYs", [...u32(11811), ...u32(11811), 1]), ...chunk("IEND", [])]);
  assert.deepEqual(paperSize(png), { widthMm: 100, heightMm: 150 });
  // not a picture, a cut file: null, never an error
  for (const b of [Buffer.from("%PDF-1.7 and more text here"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 200, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]), null]) assert.equal(paperSize(b), null);
  assert.equal(sizeText(null), "not known");
  assert.equal(sizeText({ widthMm: 80, heightMm: 120.04 }), "80.0 x 120.0 mm");
  // the page sizes that NAPS2 takes (PageSize.Parse), and no other
  assert.deepEqual(pageSizeMm("Letter"), { widthMm: 215.9, heightMm: 279.4 });
  assert.deepEqual(pageSizeMm("215.9x393.7mm"), { widthMm: 215.9, heightMm: 393.7 });
  assert.deepEqual(pageSizeMm("8.5x14 in"), { widthMm: 215.9, heightMm: 355.6 });
  for (const bad of ["auto", "215.9 x 393.7mm", "215.9x393.7MM", "215.9x393.7", "", null]) assert.equal(pageSizeMm(bad), null, String(bad));
  // may be cut: as long as the page size (1 % less is still as long); no page size: never
  assert.equal(mayBeCut({ heightMm: 277 }, pageSizeMm("letter")), true);
  assert.equal(mayBeCut({ heightMm: 250 }, pageSizeMm("letter")), false);
  assert.equal(mayBeCut({ heightMm: 900 }, null), false);
});
