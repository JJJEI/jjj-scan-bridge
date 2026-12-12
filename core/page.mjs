// The status page of the bridge: what a person sees at http://127.0.0.1:47826/ in the browser of the scanner PC.
// It shows if the bridge is on, the scanners, the last scans and the last log lines. It never shows a scanned page.
// One HTML text, no script: the page asks the browser to load it again after some seconds.

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Text that is safe inside HTML. Scanner names and log lines come from other programs: they are always escaped. */
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

export const SOURCE_NAME = { feeder: "Feeder", duplex: "Feeder, both sides", glass: "Flatbed" };
export const COLOR_NAME = { color: "Colour", gray: "Grey", bw: "Black and white" };
const PAPER_NAME = { ready: "Paper is in the feeder.", empty: "The feeder is empty.", unknown: "Not known (the scanner does not tell)." };
const STATE_NAME = { waiting: "Waiting for paper (Auto Scan)", scanning: "Scanning", done: "Done", failed: "Failed", cancelled: "Stopped" };

const CSS = `
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:#f6f8f7;color:#0f172a;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:880px;margin:0 auto;padding:24px 16px 48px}
header{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-bottom:16px}
h1{font-size:22px;margin:0;font-weight:650}
h2{font-size:15px;margin:0 0 10px;font-weight:650}
.pill{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:3px 12px;font-weight:600;font-size:13px}
.ok{background:#d1fae5;color:#065f46}.warn{background:#fef3c7;color:#92400e}.bad{background:#ffe4e6;color:#9f1239}
.dot{width:8px;height:8px;border-radius:50%;background:currentColor}
section{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:16px 18px;margin-bottom:14px}
dl{display:grid;grid-template-columns:minmax(120px,190px) 1fr;gap:6px 16px;margin:0}
dt{color:#475569}dd{margin:0;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top}
th{color:#475569;font-weight:600}
pre{margin:0;background:#0f172a;color:#e2e8f0;border-radius:10px;padding:12px;font:12.5px/1.5 ui-monospace,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:380px;overflow:auto}
.note{color:#475569;font-size:13px;margin:8px 0 0}
ul{margin:0;padding-left:18px}
@media (max-width:520px){dl{grid-template-columns:1fr}dt{font-weight:600}}
`;

/** The sizes of the pages of one scan: one line for each page. */
const sizes = (list) => (list?.length ? list.map((z) => `${list.length > 1 ? `${esc(z.n)}: ` : ""}${esc(z.text)}${z.cut ? ' <span class="pill warn">may be cut</span>' : ""}`).join("<br>") : "—");
const pill = (tone, text) => `<span class="pill ${tone}"><span class="dot"></span>${esc(text)}</span>`;
const list = (items) => (items.length ? `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : "—");

/**
 * `v`: { name, version, port, driver, check: { ok, text }, devices, devicesError, paper, sources, origins, startedAt,
 * busy, backup: { enabled, folder, keepDays }, waitMinutes, scans: [{ at, device, source, color, pages, state, auto, error, sizes }], lines,
 * logFile, logProblem, configFile, naps2: { pageSize, profile } | null, refresh }. sizes: [{ n, text, cut }].
 */
export function statusPage(v) {
  const noScanner = !v.devicesError && !v.devices.length;
  const tone = v.devicesError || !v.check.ok ? "bad" : noScanner ? "warn" : "ok";
  const headline = v.devicesError || !v.check.ok ? "The bridge is on, but it cannot scan" : noScanner ? "The bridge is on, but no scanner was found" : v.busy ? "The bridge is on: a scan runs or waits for paper" : "The bridge is on and ready";
  const scans = v.scans.length
    ? `<table><thead><tr><th>Time</th><th>Scanner</th><th>Paper source</th><th>Colour</th><th>Pages</th><th>Size on paper</th><th>Result</th></tr></thead><tbody>${v.scans.map((s) => `<tr><td>${esc(s.at)}</td><td>${esc(s.device)}</td><td>${esc(SOURCE_NAME[s.source] || s.source)}</td><td>${esc(COLOR_NAME[s.color] || s.color)}</td><td>${esc(s.state === "done" ? s.pages : "—")}</td><td>${sizes(s.sizes)}</td><td>${s.auto ? "Auto Scan: " : ""}${esc(STATE_NAME[s.state] || s.state)}${s.error ? `: ${esc(s.error)}` : ""}</td></tr>`).join("")}</tbody></table>`
    : `<p class="note">No scan since the bridge started.</p>`;
  const cutNote = v.scans.some((s) => s.sizes?.some((z) => z.cut)) ? `<p class="note"><strong>May be cut:</strong> the page is as long as the page size that the scanner scanned. Measure the paper. When the paper is longer, set a longer page size: setup.cmd, Settings, Page size.</p>` : "";
  const sizeNote = v.scans.some((s) => s.sizes?.length) ? `<p class="note">Size on paper: the size of each page in millimetres, width x length. Compare it with the paper.</p>` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="${Number(v.refresh) || 15}">
<meta name="robots" content="noindex">
<title>${esc(v.name)} — status</title>
<style>${CSS}</style></head>
<body><main>
<header><h1>${esc(v.name)} ${esc(v.version)}</h1>${pill(tone, headline)}</header>

<section><h2>This PC</h2><dl>
<dt>Address</dt><dd>http://127.0.0.1:${esc(v.port)}/ (this PC only)</dd>
<dt>Started</dt><dd>${esc(v.startedAt)}</dd>
<dt>Scanner driver</dt><dd>${esc(v.driver)}${v.check.text ? ` — ${esc(v.check.text)}` : ""}</dd>
<dt>Scanners</dt><dd>${v.devicesError ? esc(v.devicesError) : noScanner ? "No scanner was found. Turn the scanner on and connect it to this PC." : list(v.devices)}</dd>
<dt>Paper</dt><dd>${esc(PAPER_NAME[v.paper] || PAPER_NAME.unknown)}</dd>
<dt>Paper sources</dt><dd>${esc(v.sources.map((s) => SOURCE_NAME[s] || s).join("; "))}</dd>
<dt>Web pages that may scan</dt><dd>${list(v.origins)}</dd>
${v.naps2 ? `<dt>Page size for NAPS2</dt><dd>${esc(v.naps2.pageSize || "not set (the scanner decides)")}</dd>
<dt>NAPS2 profile</dt><dd>${esc(v.naps2.profile || "none")}</dd>
` : ""}<dt>Auto Scan</dt><dd>Waits up to ${esc(v.waitMinutes ?? 30)} minute(s) for paper in the feeder</dd>
<dt>Copy of the scans</dt><dd>${v.backup?.enabled ? `On: ${esc(v.backup.folder)} (kept ${esc(v.backup.keepDays)} days)` : "Off (the setup program, Settings, turns it on)"}</dd>
<dt>Settings file</dt><dd>${esc(v.configFile || "none (the defaults)")}</dd>
<dt>Log file</dt><dd>${esc(v.logFile || "none (the window of the bridge shows the lines)")}${v.logProblem ? ` — cannot write: ${esc(v.logProblem)}` : ""}</dd>
</dl></section>

<section><h2>Last scans</h2>${scans}${sizeNote}${cutNote}</section>

<section><h2>Last log lines</h2><pre>${esc(v.lines.join("\n") || "No line yet.")}</pre>
<p class="note">This page loads again every ${Number(v.refresh) || 15} seconds. It never shows a scanned page. To scan, open JJJ ERP and select “Scan from the scanner”.</p></section>
</main></body></html>
`;
}
