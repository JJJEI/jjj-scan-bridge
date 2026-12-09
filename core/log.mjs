// The log of the bridge: one line for each event, with the date and the time. It never holds the content of a page.
// The lines go to the console (when the bridge has a window), to a file (when one is set) and to a short list in
// memory, which the status page shows. A log that cannot be written never stops the bridge.
import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";

const two = (n) => String(n).padStart(2, "0");
/** "2026-12-09 14:30:05" in the time of this PC. */
export const stamp = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;

/**
 * `file`: where the lines go ("" : no file). `maxBytes`: at this size the file becomes `<file>.1` and a new one starts
 * (one old file is kept). `keep`: how many lines stay in memory. `echo(line)`: the console.
 * Returns { write(text), lines(), file, problem() }.
 */
export function createLog({ file = "", maxBytes = 1_000_000, keep = 200, echo = null, now = () => new Date() } = {}) {
  const recent = [];
  let problem = "";
  if (file) { try { mkdirSync(dirname(file), { recursive: true }); } catch (e) { problem = e.message; } }
  const toFile = (line) => {
    if (!file) return;
    try {
      let size = 0;
      try { size = statSync(file).size; } catch { /* no file yet */ }
      if (size > maxBytes) renameSync(file, `${file}.1`);
      appendFileSync(file, `${line}\n`);
      problem = "";
    } catch (e) { problem = e.message; }
  };
  return {
    file,
    write(text) {
      const line = `${stamp(now())}  ${String(text).replace(/[\r\n]+/g, " ")}`;
      recent.push(line);
      if (recent.length > keep) recent.shift();
      toFile(line);
      try { echo?.(line); } catch { /* a closed console */ }
    },
    /** The last lines, oldest first. */
    lines: () => [...recent],
    /** Why the file could not be written ("" : no problem). */
    problem: () => problem,
  };
}
