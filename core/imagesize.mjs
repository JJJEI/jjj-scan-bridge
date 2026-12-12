// The size of a scanned page on paper, in millimetres, from the header of its picture (JPEG or PNG).
// The status page and the log show it, so that a person can compare it with the receipt: a long receipt that the
// scanner cut at the bottom has the length of the page size, not the length of the paper.
// Only the header is read: no picture is decoded. A file that is not a JPEG or a PNG gives null.

const MM_PER_INCH = 25.4;

/** { width, height, dpiX, dpiY } of a JPEG (SOF marker, JFIF density) or a PNG (IHDR, pHYs); null for another file. */
export function pictureSize(buf) {
  if (!buf || buf.length < 24) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return jpeg(buf);
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) return png(buf);
  return null;
}

function jpeg(buf) {
  let dpiX = 0, dpiY = 0;
  for (let i = 2; i + 4 <= buf.length;) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xff) { i += 1; continue; } // fill byte
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; } // no length
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) return null;
    // JFIF APP0: units 1 = dots per inch, 2 = dots per centimetre
    if (marker === 0xe0 && len >= 16 && buf.toString("latin1", i + 4, i + 9) === "JFIF\0") {
      const unit = buf[i + 11], x = buf.readUInt16BE(i + 12), y = buf.readUInt16BE(i + 14);
      if (unit === 1) { dpiX = x; dpiY = y; } else if (unit === 2) { dpiX = x * 2.54; dpiY = y * 2.54; }
    }
    // SOF0 to SOF15, not DHT (C4), JPG (C8) or DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5), dpiX, dpiY };
    }
    if (marker === 0xda) return null; // the picture data starts before a size
    i += 2 + len;
  }
  return null;
}

function png(buf) {
  const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20);
  let dpiX = 0, dpiY = 0;
  for (let i = 8; i + 12 <= buf.length;) {
    const len = buf.readUInt32BE(i), type = buf.toString("latin1", i + 4, i + 8);
    if (type === "pHYs" && len >= 9 && buf[i + 16] === 1) { dpiX = buf.readUInt32BE(i + 8) * 0.0254; dpiY = buf.readUInt32BE(i + 12) * 0.0254; }
    if (type === "IDAT" || type === "IEND") break;
    i += 12 + len;
  }
  return { width, height, dpiX, dpiY };
}

/**
 * The size on paper: { widthMm, heightMm } (one decimal), or null. `dpi` is used when the picture does not say its
 * resolution (or says less than 50 dots per inch, which a scanner does not give): the dpi that the bridge asked for.
 */
export function paperSize(buf, dpi = 300) {
  const s = pictureSize(buf);
  if (!s || !s.width || !s.height) return null;
  const x = s.dpiX >= 50 ? s.dpiX : dpi, y = s.dpiY >= 50 ? s.dpiY : dpi;
  const mm = (px, d) => Math.round((px / d) * MM_PER_INCH * 10) / 10;
  return { widthMm: mm(s.width, x), heightMm: mm(s.height, y) };
}

const NAMED = { letter: [215.9, 279.4], legal: [215.9, 355.6], a4: [210, 297], a5: [148, 210], a3: [297, 420], b4: [250, 353], b5: [176, 250] };
const UNIT = { mm: 1, cm: 10, in: 25.4 };
/**
 * A NAPS2 page size ("a4", "letter", "215.9x393.7mm", "8.5x11in") in millimetres: { widthMm, heightMm }, or null.
 * The same rules as NAPS2 (PageSize.Parse): a name in any case; or width x length, then mm, cm or in (small letters).
 */
export function pageSizeMm(text) {
  const t = String(text || "");
  if (NAMED[t.toLowerCase()]) return { widthMm: NAMED[t.toLowerCase()][0], heightMm: NAMED[t.toLowerCase()][1] };
  const m = t.match(/^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?) ?(mm|cm|in)$/);
  const mm = (v) => Math.round(Number(v) * UNIT[m[3]] * 100) / 100;
  return m ? { widthMm: mm(m[1]), heightMm: mm(m[2]) } : null;
}

/** "80.0 x 152.4 mm" */
export const sizeText = (s) => (s ? `${s.widthMm.toFixed(1)} x ${s.heightMm.toFixed(1)} mm` : "not known");

/**
 * A page as long as the page that the scanner scanned (within 1 %): the paper can be longer, and the scanner cut it.
 * `page`: pageSizeMm() of the settings; null (no page size sent) always gives false.
 */
export const mayBeCut = (size, page) => !!(size && page && size.heightMm >= page.heightMm * 0.99);
