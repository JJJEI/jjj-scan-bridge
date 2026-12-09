#!/usr/bin/env node
// JJJ Scan Bridge — the command line (Node.js only, no packages to install).
//   node bin/scan-bridge.mjs                  start the bridge (keep the window open)
//   node bin/scan-bridge.mjs devices          list the scanners that the driver finds, then stop
//   node bin/scan-bridge.mjs version
// Flags: --config <file>  --port <n>  --origin <web address> (can repeat; replaces the list)  --driver naps2|simulated
//        --sources feeder,duplex   the paper sources the scanner has (a sheet-fed scanner has no glass)
//        --log <file>     write the log lines to this file too
//        --home <folder>  the folder of an installed bridge: its settings are <folder>/config.json and its log is
//                         <folder>/logs/bridge.log (the setup program starts the bridge with this flag)
// To install the bridge on a PC, use setup.cmd (setup/setup.mjs): it starts the bridge without a window.
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, VERSION } from "../core/config.mjs";
import { createLog } from "../core/log.mjs";
import { createBridge, driverOf, NAME } from "../core/server.mjs";

const args = process.argv.slice(2);
const flag = (name) => { const out = []; for (let i = 0; i < args.length; i++) if (args[i] === `--${name}` && args[i + 1] !== undefined) out.push(args[++i]); return out; };
const command = args.find((a, i) => !a.startsWith("--") && !(args[i - 1] || "").startsWith("--")) || "start";
let journal = createLog({ echo: (line) => console.log(line) });

try {
  const over = {};
  if (flag("port").length) over.port = Number(flag("port").at(-1));
  if (flag("origin").length) over.origins = flag("origin");
  if (flag("driver").length) over.driver = flag("driver").at(-1);
  if (flag("sources").length) over.sources = flag("sources").at(-1).split(",").map((x) => x.trim()).filter(Boolean);
  const home = flag("home").at(-1) ? resolve(flag("home").at(-1)) : "";
  const configFile = flag("config").at(-1) || (home ? join(home, "config.json") : fileURLToPath(new URL("../config.json", import.meta.url)));
  const config = loadConfig({ file: configFile, over });

  if (command === "version") { console.log(`${NAME} ${VERSION}`); process.exit(0); }
  if (command === "devices") {
    const names = await driverOf(config).devices();
    console.log(names.length ? names.map((n, i) => `${i + 1}. ${n}`).join("\n") : "No scanner was found. Turn the scanner on and connect it to this PC.");
    process.exit(names.length ? 0 : 1);
  }
  if (command !== "start") throw new Error(`Unknown command: ${command}. Use start, devices or version.`);

  const logFile = flag("log").at(-1) || config.logFile || (home ? join(home, "logs", "bridge.log") : "");
  journal = createLog({ file: logFile, maxBytes: config.logMaxBytes, echo: (line) => console.log(line) });
  const say = journal.write;
  // An error that nothing caught: the log gets the reason, then the bridge stops (the setup program shows the log).
  process.on("uncaughtException", (e) => { say(`error: the bridge stopped: ${e?.stack || e}`); process.exit(1); });
  process.on("unhandledRejection", (e) => { say(`error: ${e?.stack || e}`); });

  const bridge = createBridge({ config, log: say, journal, info: { home, configFile } });
  const port = await bridge.listen();
  say(`${NAME} ${VERSION} is running on this PC: http://127.0.0.1:${port}/ (open this address to see the status)`);
  say(`Scanner driver: ${config.driver}. Web pages that may use it: ${config.origins.join(", ")}`);
  if (process.stdout.isTTY) say("Keep this window open. Press Ctrl+C to stop.");
  bridge.server.on("error", (e) => say(`error: ${e.message}`));
  const stop = async () => { say("Stopping. The pages on the bridge are deleted."); await bridge.close(); process.exit(0); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
} catch (e) {
  const text = e?.code === "EADDRINUSE" ? `${NAME} is already running on this PC (the port is in use). Use that one, or stop it first.` : `${NAME} did not start: ${e?.message || e}`;
  if (journal.file) journal.write(`error: ${text}`); else console.error(text);
  process.exit(1);
}
