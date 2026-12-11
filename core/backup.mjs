// The local copy of the scans (setting `backup`, off at install). After each scan the bridge copies its pages to
//   <backup.folder>\<YYYY-MM-DD>\<HHMMSS>-<scan>-page-<n>.<ext>
// and deletes the day folders that are older than `backup.keepDays`. It deletes only folders with a date as their
// name: other files in the backup folder are never touched. A copy that fails is a log line; the scan still works.
import { copyFile, mkdir, readdir, rm } from "node:fs/promises";
import { extname, join } from "node:path";

const two = (n) => String(n).padStart(2, "0");
export const dayOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Copies the pages of one scan. `pages`: [{ n, file }] in `dir`. Returns the folder of the copies. */
export async function savePages({ folder, dir, pages, id, at = new Date() }) {
  const day = join(folder, dayOf(at));
  await mkdir(day, { recursive: true });
  const time = `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  for (const p of pages) await copyFile(join(dir, p.file), join(day, `${time}-${String(id).slice(0, 8)}-page-${p.n}${extname(p.file).toLowerCase()}`));
  return day;
}

/** Deletes the day folders older than `keepDays` days. Returns how many it deleted. */
export async function prune({ folder, keepDays, now = new Date() }) {
  const limit = new Date(now.getFullYear(), now.getMonth(), now.getDate() - keepDays);
  let n = 0;
  for (const e of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const m = e.isDirectory() && e.name.match(DAY);
    if (!m) continue;
    if (new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) < limit) { await rm(join(folder, e.name), { recursive: true, force: true }); n += 1; }
  }
  return n;
}
