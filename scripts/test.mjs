// Runs every test/*.test.mjs with the Node.js test runner. `node --test test/*.test.mjs` needs a shell that
// expands the star, or Node.js 21: Windows with Node.js 20 has neither.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = new URL("../test/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".test.mjs")).sort().map((f) => fileURLToPath(new URL(f, dir)));
const r = spawnSync(process.execPath, ["--test", ...process.argv.slice(2), ...files], { stdio: "inherit" });
process.exit(r.status ?? 1);
