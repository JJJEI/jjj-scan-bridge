// JJJ Scan Bridge: the NAPS2 driver, against a stand-in for NAPS2.Console.exe (test/fixtures/fake-naps2.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../core/config.mjs";
import { naps2Driver, parseDevices, scanArgs } from "../core/naps2.mjs";
import { createBridge, pagesOf } from "../core/server.mjs";

const FAKE = fileURLToPath(new URL("./fixtures/fake-naps2.mjs", import.meta.url));
const ORIGIN = "https://jjj-automations.base44.app";
const configFor = (over = {}) => loadConfig({ over: { port: 0, naps2: { command: process.execPath, commandArgs: [FAKE], ...(over.naps2 || {}) }, paper: over.paper || { enabled: false } } });
const env = (t, vars) => { const old = {}; for (const [k, v] of Object.entries(vars)) { old[k] = process.env[k]; process.env[k] = v; } t.after(() => { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }); };

test("the options of one scan", () => {
  const c = loadConfig();
  const a = scanArgs(c.naps2, { device: "EPSON DS-530", source: "duplex", color: "bw", dir: "/tmp/x" });
  assert.deepEqual(a, ["-o", join("/tmp/x", "page.jpg"), "--noprofile", "--driver", "wia", "--device", "EPSON DS-530", "--source", "duplex", "--dpi", "300", "--bitdepth", "bw", "--force"]);
  const b = scanArgs({ ...c.naps2, dpi: 200, sources: { feeder: "adf" }, extraArgs: ["--jpegquality", "80"] }, { device: "X", source: "feeder", color: "color", dir: "d" });
  assert.equal(b[b.indexOf("--source") + 1], "adf", "config.json can change the word for a source");
  assert.equal(b[b.indexOf("--dpi") + 1], "200");
  assert.deepEqual(b.slice(-2), ["--jpegquality", "80"]);
  const c2 = scanArgs({ ...c.naps2, pageSize: "auto", profile: "JJJ receipts" }, { device: "X", source: "feeder", color: "color", dir: "d" });
  assert.equal(c2[c2.indexOf("--pagesize") + 1], "auto", "the page size of the settings goes to NAPS2");
  assert.equal(c2[c2.indexOf("--profile") + 1], "JJJ receipts", "a NAPS2 profile (Auto-crop) replaces --noprofile");
  assert.equal(c2.includes("--noprofile"), false);
  assert.equal(a.includes("--pagesize"), false, "no page size in the settings: NAPS2 gets no --pagesize");
});

test("the scanner names: one on each line, Windows line ends, no blank line, no twin", () => {
  assert.deepEqual(parseDevices("EPSON DS-530\r\n\r\n  EPSON L3250 Series \r\nEPSON DS-530\r\n"), ["EPSON DS-530", "EPSON L3250 Series"]);
  assert.deepEqual(parseDevices(""), []);
});

test("devices: asks NAPS2 with --listdevices; the scanner of config.json comes first", async (t) => {
  const dir = mkdtempSync(join(os.tmpdir(), "naps2-test-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  env(t, { FAKE_NAPS2_LOG: join(dir, "args.json") });
  assert.deepEqual(await naps2Driver(configFor()).devices(), ["EPSON DS-530", "EPSON L3250 Series"]);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "args.json"), "utf8")), ["--listdevices", "--driver", "wia"]);
  assert.deepEqual(await naps2Driver(configFor({ naps2: { device: "EPSON L3250 Series" } })).devices(), ["EPSON L3250 Series", "EPSON DS-530"]);
});

test("NAPS2 is not installed: a plain message", async () => {
  const d = naps2Driver(loadConfig({ over: { naps2: { command: join(os.tmpdir(), "no-such-folder", "NAPS2.Console.exe") } } }));
  await assert.rejects(() => d.devices(), (e) => e.code === "naps2_missing" && /NAPS2 is not installed/.test(e.message) && e.status === 503);
  await assert.rejects(() => d.scan({ device: "X", source: "feeder", color: "color", dir: os.tmpdir() }), (e) => e.code === "naps2_missing");
});

test("a scan through the bridge: 12 pages in page order (page.2 before page.10)", async (t) => {
  const tmp = mkdtempSync(join(os.tmpdir(), "naps2-test-")); t.after(() => rmSync(tmp, { recursive: true, force: true }));
  env(t, { FAKE_NAPS2_PAGES: "12", FAKE_NAPS2_LOG: join(tmp, "args.json") });
  const bridge = createBridge({ config: configFor(), tmp: mkdtempSync(join(tmp, "jobs-")) });
  const port = await bridge.listen(); t.after(() => bridge.close());
  const call = async (path, init = {}) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { Origin: ORIGIN, "Content-Type": "application/json" } }); return { r, body: /json/.test(r.headers.get("content-type")) ? await r.json() : new Uint8Array(await r.arrayBuffer()) }; };
  const status = (await call("/v1/status")).body;
  assert.equal(status.driver, "naps2");
  assert.equal(status.default_device, "EPSON DS-530");
  assert.equal(status.paper, "unknown", "the feeder check is off here");
  const id = (await call("/v1/scans", { method: "POST", body: JSON.stringify({ device: "EPSON L3250 Series", source: "feeder", color: "gray" }) })).body.id;
  let job; for (let i = 0; i < 300; i++) { job = (await call(`/v1/scans/${id}`)).body; if (job.state !== "scanning") break; await new Promise((s) => setTimeout(s, 10)); }
  assert.equal(job.state, "done");
  assert.equal(job.pages.length, 12);
  for (const n of [1, 2, 10, 12]) assert.equal((await call(`/v1/scans/${id}/pages/${n}`)).body[3], n, `page ${n} is the ${n}th sheet`);
  const args = JSON.parse(readFileSync(join(tmp, "args.json"), "utf8"));
  assert.equal(args[args.indexOf("--device") + 1], "EPSON L3250 Series");
  assert.equal(args[args.indexOf("--bitdepth") + 1], "gray");
});

test("NAPS2 stops with an error: the scan fails and the message has NAPS2's words", async (t) => {
  env(t, { FAKE_NAPS2_FAIL: "The selected scanner is offline." });
  const dir = mkdtempSync(join(os.tmpdir(), "naps2-test-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  await assert.rejects(() => naps2Driver(configFor()).scan({ device: "EPSON DS-530", source: "feeder", color: "color", dir }), (e) => e.code === "scan_failed" && /NAPS2 said: The selected scanner is offline\./.test(e.message));
});

test("a scan can be stopped; a scan that is too slow times out", async (t) => {
  env(t, { FAKE_NAPS2_WAIT: "5000" });
  const dir = mkdtempSync(join(os.tmpdir(), "naps2-test-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stop = new AbortController();
  const p = naps2Driver(configFor()).scan({ device: "EPSON DS-530", source: "feeder", color: "color", dir, signal: stop.signal });
  setTimeout(() => stop.abort(), 100);
  await assert.rejects(() => p, (e) => e.code === "cancelled");
  const slow = configFor(); slow.scanTimeoutSeconds = 0.2;
  await assert.rejects(() => naps2Driver(slow).scan({ device: "EPSON DS-530", source: "feeder", color: "color", dir }), (e) => e.code === "timeout");
});

test("paper in the feeder: ready, empty, and unknown for any other answer or a check that is off", async (t) => {
  const paper = (out) => configFor({ paper: { enabled: true, timeoutSeconds: 5, command: process.execPath, commandArgs: ["-e", `console.log(${JSON.stringify(out)} + (process.env.JJJ_SCAN_DEVICE === "EPSON DS-530" ? "" : " wrong device"))`] } });
  assert.equal(await naps2Driver(paper("ready")).paper("EPSON DS-530"), "ready");
  assert.equal(await naps2Driver(paper("empty")).paper("EPSON DS-530"), "empty");
  assert.equal(await naps2Driver(paper("Exception calling Connect")).paper("EPSON DS-530"), "unknown");
  assert.equal(await naps2Driver(configFor({ paper: { enabled: true, command: join(os.tmpdir(), "no-such-program") } })).paper("EPSON DS-530"), "unknown");
  assert.equal(await naps2Driver(configFor()).paper("EPSON DS-530"), "unknown");
});

test("the folder of a scan: only pictures and PDF are pages", async (t) => {
  const { writeFileSync } = await import("node:fs");
  const dir = mkdtempSync(join(os.tmpdir(), "naps2-test-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const f of ["page.10.jpg", "page.2.JPG", "page.1.jpg", "notes.txt", "scan.pdf"]) writeFileSync(join(dir, f), "x");
  assert.deepEqual((await pagesOf(dir)).map((p) => [p.file, p.name, p.type]), [["page.1.jpg", "page-1.jpg", "image/jpeg"], ["page.2.JPG", "page-2.jpg", "image/jpeg"], ["page.10.jpg", "page-3.jpg", "image/jpeg"], ["scan.pdf", "page-4.pdf", "application/pdf"]]);
});
