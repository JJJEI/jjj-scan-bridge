// JJJ Scan Bridge: the log — a file with the date and the time, one older file, the last lines in memory.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { createLog, stamp } from "../core/log.mjs";

const folder = (t) => { const d = mkdtempSync(join(os.tmpdir(), "bridge-log-")); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };

test("a line has the date and the time of this PC; a line break in the text cannot make a second line", (t) => {
  const file = join(folder(t), "logs", "bridge.log"); // the folder is made
  const echo = [];
  const log = createLog({ file, echo: (l) => echo.push(l), now: () => new Date(2026, 11, 9, 8, 5, 3) });
  log.write("scan 1a2b3c4d: started (EPSON DS-410, feeder, color)");
  log.write("error: line one\r\nline two");
  assert.equal(stamp(new Date(2026, 0, 2, 3, 4, 5)), "2026-01-02 03:04:05");
  assert.deepEqual(readFileSync(file, "utf8").split("\n"), ["2026-12-09 08:05:03  scan 1a2b3c4d: started (EPSON DS-410, feeder, color)", "2026-12-09 08:05:03  error: line one line two", ""]);
  assert.deepEqual(echo, log.lines());
  assert.equal(log.problem(), "");
});

test("a full file becomes <file>.1 and a new file starts: one old file, never more", (t) => {
  const dir = folder(t), file = join(dir, "bridge.log");
  const log = createLog({ file, maxBytes: 200 });
  for (let i = 0; i < 40; i++) log.write(`line ${i} ${"x".repeat(20)}`);
  assert.deepEqual(readdirSync(dir).sort(), ["bridge.log", "bridge.log.1"]);
  assert.ok(readFileSync(file, "utf8").length < 400);
  assert.match(readFileSync(file, "utf8"), /line 39/);
});

test("the last lines stay in memory for the status page", () => {
  const log = createLog({ keep: 3 });
  for (const n of [1, 2, 3, 4, 5]) log.write(`line ${n}`);
  assert.deepEqual(log.lines().map((l) => l.slice(-6)), ["line 3", "line 4", "line 5"]);
  assert.equal(log.file, "");
});

test("a log that cannot be written never stops the bridge: it says why", (t) => {
  const dir = folder(t);
  writeFileSync(join(dir, "taken"), "a file where the folder must be");
  const log = createLog({ file: join(dir, "taken", "bridge.log"), echo: () => { throw new Error("closed console"); } });
  assert.doesNotThrow(() => log.write("still works"));
  assert.notEqual(log.problem(), "");
  assert.equal(log.lines().length, 1);
});
