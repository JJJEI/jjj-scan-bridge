// A stand-in for NAPS2.Console.exe in the tests. It takes the same options that core/naps2.mjs sends.
//   --listdevices → one scanner name on each line
//   -o <folder>/page.jpg … → writes FAKE_NAPS2_PAGES pictures (page.1.jpg, page.2.jpg, …) after FAKE_NAPS2_WAIT ms
// FAKE_NAPS2_LOG: a file that gets the options as JSON. FAKE_NAPS2_FAIL: print it and stop with code 1.
import { writeFileSync } from "node:fs";
const a = process.argv.slice(2);
if (process.env.FAKE_NAPS2_LOG) writeFileSync(process.env.FAKE_NAPS2_LOG, JSON.stringify(a));
if (a.includes("--listdevices")) { console.log((process.env.FAKE_NAPS2_DEVICES ?? "EPSON DS-530\r\nEPSON L3250 Series").trim()); process.exit(0); }
if (process.env.FAKE_NAPS2_FAIL) { console.error(process.env.FAKE_NAPS2_FAIL); process.exit(1); }
const out = a[a.indexOf("-o") + 1];
await new Promise((r) => setTimeout(r, Number(process.env.FAKE_NAPS2_WAIT || 20)));
const n = Number(process.env.FAKE_NAPS2_PAGES ?? 3);
// 12 pages prove the page order: page.2 comes before page.10
for (let i = 1; i <= n; i++) writeFileSync(out.replace(/\.jpg$/, `.${i}.jpg`), Buffer.from([0xff, 0xd8, 0xff, i]));
