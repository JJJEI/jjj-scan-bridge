// The NAPS2 scanner driver: it runs NAPS2's command-line program (NAPS2.Console.exe), which talks to the scanner
// through WIA (the scanner layer of Windows) or TWAIN (the driver of the scanner maker, for example Epson Scan 2). One process for one scan; the pages land in the folder of that scan.
// The option names follow the NAPS2 command-line guide (naps2.com/doc/command-line). Each one can be changed in
// config.json (naps2.*) without a code change: confirm them on the scanner PC (README, "Confirm on the scanner PC").
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, posix, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { BridgeError } from "./errors.mjs";

const PAPER_SCRIPT = fileURLToPath(new URL("../scripts/feeder-status.ps1", import.meta.url));
let paperScript = ""; // feeder-status.ps1, read once
const BIT_DEPTH = { color: "color", gray: "gray", bw: "bw" };

/** Runs a program; resolves with { code, out, err }. A program that cannot start rejects with `missing`. */
export function run(command, args, { signal, timeoutMs = 0, env } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn(command, args, { windowsHide: true, env: env ? { ...process.env, ...env } : process.env }); } catch (e) { reject(e); return; }
    let out = "", err = "", done = false;
    const end = (fn, v) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener("abort", onAbort); fn(v); };
    const onAbort = () => { child.kill(); end(reject, new BridgeError("cancelled", "The scan was cancelled.")); };
    const timer = timeoutMs ? setTimeout(() => { child.kill(); end(reject, new BridgeError("timeout", "The scanner did not finish in time. Check the scanner, then scan again.", 504)); }, timeoutMs) : null;
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", (e) => end(reject, e));
    child.on("close", (code) => end(resolve, { code, out, err }));
  });
}

/** The NAPS2 options of one scan. */
export function scanArgs(naps2, { device, source, color, dir, noProfile = false }) {
  return [
    ...(naps2.commandArgs || []),
    "-o", join(dir, naps2.output || "page.jpg"),
    // A NAPS2 profile keeps settings that have no option of their own (Auto-crop, NAPS2 8.5 or later). The options
    // below override the same settings of the profile (NAPS2 AutomatedScanning.SetProfileOverrides).
    ...(naps2.profile && !noProfile ? ["--profile", naps2.profile] : ["--noprofile"]),
    "--driver", naps2.driver || "wia", "--device", device,
    "--source", naps2.sources?.[source] || source,
    "--dpi", String(naps2.dpi || 300), "--bitdepth", BIT_DEPTH[color] || "color",
    ...(naps2.pageSize ? ["--pagesize", naps2.pageSize] : []),
    "--force",
    ...(naps2.extraArgs || []),
  ];
}

/** The scanner names in the text that `--listdevices` prints: one name on each line. */
export const parseDevices = (text) => [...new Set(String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean))];

/** What NAPS2 says when --profile names no profile (ConsoleResources.ProfileUnavailableOrAmbiguous). */
const NO_PROFILE = /profile is unavailable or ambiguous/i;
const missing = (naps2) => new BridgeError("naps2_missing", `NAPS2 is not installed on this PC, or it is not at ${naps2.command}. Install NAPS2, or correct naps2.command in config.json.`, 503);
/** The last lines NAPS2 printed, in one line, for the message of a scan that failed. */
const tail = (r) => `${r.err}\n${r.out}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-2).join(" ").slice(0, 300);

export function naps2Driver(config) {
  const naps2 = config.naps2;
  return {
    name: "naps2",
    /** Is NAPS2 where the settings say? For the status page: { ok, text }. */
    async check() {
      const found = !(win32.isAbsolute(naps2.command) || posix.isAbsolute(naps2.command)) || existsSync(naps2.command); // a bare name is looked up in PATH
      return found ? { ok: true, text: `NAPS2 at ${naps2.command} (${naps2.driver || "wia"})` } : { ok: false, text: `NAPS2 was not found at ${naps2.command}. Run the setup program: Check or install dependencies.` };
    },
    async devices() {
      let r;
      try { r = await run(naps2.command, [...(naps2.commandArgs || []), "--listdevices", "--driver", naps2.driver || "wia"], { timeoutMs: 20000 }); }
      catch (e) { if (e instanceof BridgeError) throw e; throw missing(naps2); }
      const names = parseDevices(r.out);
      // the scanner of config.json first, when it is connected
      return naps2.device && names.includes(naps2.device) ? [naps2.device, ...names.filter((n) => n !== naps2.device)] : names;
    },
    /** Paper in the feeder? Windows only (WIA through PowerShell); every other case is "unknown". Never blocks a scan. */
    async paper(device) {
      const p = config.paper || {};
      if (!p.enabled) return "unknown";
      if (!p.command && process.platform !== "win32") return "unknown";
      try {
        const command = p.command || "powershell.exe";
        const args = p.command ? [...(p.commandArgs || [])] : ["-NoProfile", "-NonInteractive", "-Command", (paperScript ||= readFileSync(PAPER_SCRIPT, "utf8"))];
        const r = await run(command, args, { timeoutMs: (p.timeoutSeconds || 5) * 1000, env: { JJJ_SCAN_DEVICE: device || "" } });
        const word = r.out.trim().split(/\s+/).pop();
        return ["ready", "empty"].includes(word) ? word : "unknown";
      } catch { return "unknown"; }
    },
    /** `say(text)`: a line for the log (a scan without the profile). */
    async scan({ device, source, color, dir, signal, say = () => {} }) {
      const once = async (noProfile) => {
        try { return await run(naps2.command, scanArgs(naps2, { device, source, color, dir, noProfile }), { signal, timeoutMs: (config.scanTimeoutSeconds || 300) * 1000 }); }
        catch (e) { if (e instanceof BridgeError) throw e; throw missing(naps2); }
      };
      let r = await once(false);
      // The profile is gone (for example a new portable NAPS2 has an empty Data folder): scan without it, and say so.
      if (r.code !== 0 && naps2.profile && NO_PROFILE.test(`${r.err}\n${r.out}`)) {
        say(`error: NAPS2 has no profile "${naps2.profile}", so this scan has no Auto-crop. Open setup.cmd and select Check or install dependencies: it makes the profile again.`);
        r = await once(true);
      }
      if (r.code !== 0) throw new BridgeError("scan_failed", `The scanner did not scan. NAPS2 said: ${tail(r) || `exit code ${r.code}`}`, 502);
    },
  };
}
