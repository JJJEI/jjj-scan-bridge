// A stand-in for NAPS2.Console.exe in the tests. It takes the same options that core/naps2.mjs sends.
//   --version → "NAPS2 8.6.1" on stderr, as NAPS2 prints it (FAKE_NAPS2_VERSION changes the number)
//   --listdevices → one scanner name on each line (FAKE_NAPS2_DEVICES changes them)
//   -o <folder>/page.jpg … → writes FAKE_NAPS2_PAGES pictures (page.1.jpg, page.2.jpg, …) after FAKE_NAPS2_WAIT ms
// FAKE_NAPS2_LOG: a file that gets the options as JSON (each run adds one line). FAKE_NAPS2_FAIL: print it and stop with code 1.
// FAKE_NAPS2_NO_PROFILE: --profile fails as NAPS2 does when the profile is not there.
// FAKE_NAPS2_SIZE: "<width>x<height>@<dpi>": each page is the header of a JPEG of that size (pixels) and resolution.
import { appendFileSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2);
if (process.env.FAKE_NAPS2_LOG) { writeFileSync(process.env.FAKE_NAPS2_LOG, JSON.stringify(a)); appendFileSync(`${process.env.FAKE_NAPS2_LOG}.all`, `${JSON.stringify(a)}\n`); }
if (a.includes("--version")) { console.error(`NAPS2 ${process.env.FAKE_NAPS2_VERSION || "8.6.1"}`); process.exit(0); }
if (a.includes("--listdevices")) { console.log((process.env.FAKE_NAPS2_DEVICES ?? "EPSON DS-530\r\nEPSON L3250 Series").trim()); process.exit(0); }
if (process.env.FAKE_NAPS2_NO_PROFILE && a.includes("--profile")) { console.error("The specified profile is unavailable or ambiguous.\nUse the --profile option to specify a profile by name."); process.exit(1); }
if (process.env.FAKE_NAPS2_FAIL) { console.error(process.env.FAKE_NAPS2_FAIL); process.exit(1); }
const out = a[a.indexOf("-o") + 1];
await new Promise((r) => setTimeout(r, Number(process.env.FAKE_NAPS2_WAIT || 20)));
const n = Number(process.env.FAKE_NAPS2_PAGES ?? 3);
// 12 pages prove the page order: page.2 comes before page.10
const [, w, h, dpi] = String(process.env.FAKE_NAPS2_SIZE || "").match(/^(\d+)x(\d+)@(\d+)$/) || [];
const u16 = (v) => [(v >> 8) & 255, v & 255];
const header = w && Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, ...u16(+dpi), ...u16(+dpi), 0, 0,
  0xff, 0xc0, 0, 17, 8, ...u16(+h), ...u16(+w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
for (let i = 1; i <= n; i++) writeFileSync(out.replace(/\.jpg$/, `.${i}.jpg`), header || Buffer.from([0xff, 0xd8, 0xff, i]));
