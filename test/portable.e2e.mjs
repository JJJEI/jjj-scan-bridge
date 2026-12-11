// JJJ Scan Bridge: the portable NAPS2, for real (Windows, the workflow). It downloads the latest NAPS2 zip from
// GitHub, checks its SHA-256, unpacks it, runs NAPS2.Console.exe once, and prints the name of the zip.
// It uses its own folder (JJJ_SCAN_BRIDGE_HOME) and the network. Not a part of `npm test`.
import { mkdtempSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { context, installNaps2, readSettings } from "../setup/lib.mjs";

const home = mkdtempSync(join(os.tmpdir(), "bridge-portable-"));
const ctx = context({ env: { ...process.env, JJJ_SCAN_BRIDGE_HOME: home } });
const r = await installNaps2(ctx, { say: (l) => console.log(`  ${l}`) });
console.log(`NAPS2 ${r.version}: ${r.path}`);
if (readSettings(ctx).naps2?.command !== r.path) throw new Error("the settings do not name the portable NAPS2");
console.log("ALL PASS");
