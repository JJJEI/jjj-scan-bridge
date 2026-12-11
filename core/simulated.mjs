// The simulated scanner: no hardware. It copies sample pages into the folder of the scan after a short wait.
// Tests and the browser smoke use it; so can a demo on a PC without a scanner (--driver simulated).
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BridgeError } from "./errors.mjs";

const FIXTURES = fileURLToPath(new URL("../fixtures/", import.meta.url));
export const SIMULATED_NAME = "Simulated scanner";

const wait = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); reject(new BridgeError("cancelled", "The scan was cancelled.")); }, { once: true });
});

export function simulatedDriver(config) {
  const sim = config.simulated || {};
  // paperEveryMs (a demo of Auto Scan): the feeder is empty after each scan, and has paper again after this time
  let fedAt = Date.now();
  return {
    name: "simulated",
    async check() { return { ok: true, text: "sample pages, no scanner" }; },
    async devices() { return sim.devices || [SIMULATED_NAME]; },
    async paper() { if (sim.paperEveryMs > 0) return Date.now() - fedAt >= sim.paperEveryMs ? "ready" : "empty"; return sim.paper || "ready"; },
    async scan({ source, dir, signal }) {
      fedAt = Date.now();
      const n = Number(sim.pages?.[source] ?? 1);
      if (n < 1) { await wait(sim.delayMs ?? 400, signal); return; } // an empty feeder: no page
      for (let i = 1; i <= n; i++) {
        await wait(sim.delayMs ?? 400, signal);
        await copyFile(join(FIXTURES, `page-${((i - 1) % 2) + 1}.jpg`), join(dir, `page.${i}.jpg`));
      }
    },
  };
}
