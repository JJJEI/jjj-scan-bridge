// JJJ Scan Bridge: the portable NAPS2, for real (Windows, the workflow). It downloads the latest NAPS2 zip from
// GitHub, checks its SHA-256, unpacks it, runs NAPS2.Console.exe once, and prints the name of the zip.
// Then the receipt settings, against the real NAPS2: the profile "JJJ Receipts" goes in its Data folder, and NAPS2
// finds it (a scan with --profile gets past the profile and stops only at the scanner, which a runner does not have).
// It uses its own folder (JJJ_SCAN_BRIDGE_HOME) and the network. Not a part of `npm test`.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { RECEIPT_PAGE, RECEIPT_PROFILE, context, installNaps2, naps2ProfilesFile, naps2Version, readSettings, writeReceiptProfile } from "../setup/lib.mjs";

const home = mkdtempSync(join(os.tmpdir(), "bridge-portable-"));
const ctx = context({ env: { ...process.env, JJJ_SCAN_BRIDGE_HOME: home } });
const r = await installNaps2(ctx, { say: (l) => console.log(`  ${l}`) });
console.log(`NAPS2 ${r.version}: ${r.path}`);
if (readSettings(ctx).naps2?.command !== r.path) throw new Error("the settings do not name the portable NAPS2");

// the receipt profile, in the Data folder of the portable NAPS2 (beside App\)
const file = naps2ProfilesFile(ctx, r.path);
assert.equal(file, join(dirname(dirname(r.path)), "Data", "profiles.xml"), "Data\\ beside App\\ of the portable zip");
writeReceiptProfile(file, "wia");
console.log(`  profile: ${file}`);
const version = await naps2Version(ctx, r.path);
console.log(`  NAPS2 --version: ${version}`);
assert.match(version, /^\d+\.\d+/, "NAPS2 says its version");

const out = mkdtempSync(join(os.tmpdir(), "bridge-naps2-out-"));
const scan = async (profile) => {
  const x = await ctx.run(r.path, ["-o", join(out, "page.jpg"), "--profile", profile, "--driver", "wia", "--device", "No scanner of the test", "--source", "feeder", "--dpi", "300", "--bitdepth", "color", "--pagesize", RECEIPT_PAGE, "--force"], { timeoutMs: 120000 });
  const said = `${x.out}\n${x.err}`.trim();
  console.log(`  --profile "${profile}": code ${x.code}: ${said.split(/\r?\n/).slice(-2).join(" ")}`);
  return said;
};
// a profile that is not there: NAPS2 says so (the words the bridge looks for)
assert.match(await scan("No profile of the test"), /profile is unavailable or ambiguous/i, "NAPS2 names a missing profile");
// ours: NAPS2 reads it and the page size, and stops at the scanner
const ours = await scan(RECEIPT_PROFILE);
assert.doesNotMatch(ours, /profile is unavailable or ambiguous/i, "NAPS2 finds the profile that the setup wrote");
assert.doesNotMatch(ours, /page size/i, `NAPS2 takes the page size ${RECEIPT_PAGE}`);
console.log("ALL PASS");
