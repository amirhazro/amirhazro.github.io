// PixelFit web engine. Everything here runs in the visitor's browser.
// Limits are "safe both ways": some forms count 1 KB as 1000 bytes, others as
// 1024. A maximum uses 1000 and a minimum uses 1024, so the file passes either.
export const maxBytesFor = (kb) => Math.floor(kb * 1000);
export const minBytesFor = (kb, maxKb) => {
  const strict = Math.ceil(kb * 1024);
  return strict < maxBytesFor(maxKb) ? strict : Math.ceil(kb * 1000);
};

const GOOD = 0.72; // below this, faces start to look blocky: shrink pixels first
const BEST = 0.95;
const FLOOR = 0.2;
const MAX_EDGE = 4096;

export async function decode(file) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch { /* fall through: some browsers only decode through <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const sizeOf = (src) => ({
  w: src.naturalWidth || src.width,
  h: src.naturalHeight || src.height,
});

// The part of the photo that fills a w × h frame. x and y run 0–1.
export function cropFor(src, ratio, { x = 0.5, y = 0.5, zoom = 1 } = {}) {
  const s = sizeOf(src);
  let w = s.w, h = s.h;
  if (ratio) { if (w / h > ratio) w = h * ratio; else h = w / ratio; }
  w /= zoom; h /= zoom;
  return { x: (s.w - w) * x, y: (s.h - h) * y, w, h };
}

export function render(src, crop, w, h) {
  let from = src, box = crop;
  // Halve in steps: one big jump makes thin lines and text jagged.
  let cw = Math.round(crop.w), ch = Math.round(crop.h);
  while (cw > w * 2 && ch > h * 2) {
    cw = Math.max(w, Math.round(cw / 2)); ch = Math.max(h, Math.round(ch / 2));
    from = paint(from, box, cw, ch);
    box = { x: 0, y: 0, w: cw, h: ch };
  }
  return paint(from, box, w, h);
}

function paint(src, c, w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; // JPG has no transparency
  g.fillRect(0, 0, w, h);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, c.x, c.y, c.w, c.h, 0, 0, w, h);
  return canvas;
}

async function encode(canvas, quality, dpi) {
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
  if (!blob) throw new Error('encode');
  return withDensity(blob, dpi);
}

// Writes the print density into the JPG header, where forms look for it.
export async function withDensity(blob, dpi) {
  if (!dpi) return blob;
  const b = new Uint8Array(await blob.arrayBuffer());
  const hi = dpi >> 8, lo = dpi & 255;
  const jfif = b[2] === 0xff && b[3] === 0xe0 && b[6] === 0x4a && b[7] === 0x46;
  if (jfif) {
    b.set([1, hi, lo, hi, lo], 13);
    return new Blob([b], { type: 'image/jpeg' });
  }
  const app0 = new Uint8Array([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, hi, lo, hi, lo, 0, 0]);
  return new Blob([b.subarray(0, 2), app0, b.subarray(2)], { type: 'image/jpeg' });
}

// Adds JPG comment segments (ignored by every viewer) up to the wanted size.
export async function padded(blob, bytes) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let need = Math.max(4, bytes - b.length);
  // After the first segment, so the JFIF header stays first.
  const cut = b[2] === 0xff && b[3] === 0xe0 ? 4 + (b[4] << 8 | b[5]) : 2;
  const parts = [b.subarray(0, cut)];
  while (need > 0) {
    let size = Math.min(65537, need);
    if (need - size > 0 && need - size < 4) size -= 4;
    const seg = new Uint8Array(size).fill(32);
    seg.set([0xff, 0xfe, (size - 2) >> 8, (size - 2) & 255]);
    parts.push(seg); need -= size;
  }
  return new Blob([...parts, b.subarray(cut)], { type: 'image/jpeg' });
}

/**
 * Finds the best-looking JPG between minBytes and maxBytes.
 * With width and height the pixels are fixed and only quality moves.
 * Returns { blob, w, h, quality, tries, filled, status: 'fits' | 'over' }.
 */
export async function fit(src, { maxBytes, minBytes = 0, width, height, pan, dpi }) {
  const tries = [];
  const fixed = Boolean(width && height);
  const crop = cropFor(src, fixed ? width / height : 0, pan);
  const cap = Math.min(1, MAX_EDGE / Math.max(crop.w, crop.h));
  const full = fixed ? { w: width, h: height } : { w: crop.w * cap, h: crop.h * cap };
  let canvas, at = '';

  const attempt = async (scale, quality) => {
    const w = Math.max(1, Math.round(full.w * scale)), h = Math.max(1, Math.round(full.h * scale));
    if (at !== `${w}x${h}`) { canvas = render(src, crop, w, h); at = `${w}x${h}`; }
    const blob = await encode(canvas, quality, dpi);
    tries.push(blob.size);
    return { blob, w, h, quality, scale };
  };

  // Highest quality between lo and hi that still fits. null if lo is too big.
  const bestQuality = async (scale, lo, hi, rounds = 6) => {
    let best = await attempt(scale, hi);
    if (best.blob.size <= maxBytes) return best;
    best = null;
    for (let i = 0; i < rounds; i++) {
      const q = (lo + hi) / 2, t = await attempt(scale, q);
      if (t.blob.size <= maxBytes) { best = t; lo = q; } else hi = q;
    }
    return best;
  };

  let best = null, smallest = null;
  if (fixed) {
    best = await bestQuality(1, GOOD, BEST);
    if (!best) best = await bestQuality(1, FLOOR, GOOD, 7);
    if (!best) {
      smallest = await attempt(1, FLOOR);
      if (smallest.blob.size <= maxBytes) best = smallest;
    }
  } else {
    // 1. The most pixels we can keep at a good quality.
    const px = full.w * full.h;
    let s = Math.min(1, Math.sqrt(maxBytes / (0.09 * px))), good = 0, bad = Infinity;
    const min = Math.min(1, 48 / Math.max(full.w, full.h));
    for (let i = 0; i < 7; i++) {
      const t = await attempt(s, GOOD);
      if (t.blob.size <= maxBytes) {
        good = s; best = t;
        if (s === 1 || t.blob.size > maxBytes * 0.93) break;
      } else { bad = s; smallest = t; if (s === min) break; }
      let next = s * Math.pow((maxBytes * 0.97) / t.blob.size, 0.58);
      if (next >= bad || next <= good) next = bad === Infinity ? next : (good + bad) / 2;
      next = Math.min(1, Math.max(min, next));
      if (Math.abs(next - s) / s < 0.01) break;
      s = next;
    }
    // 2. Then the best quality at that size.
    if (best) best = (await bestQuality(best.scale, GOOD, BEST)) || best;
  }
  if (!best) return { ...smallest, tries, status: 'over' };

  if (best.blob.size < minBytes) {
    // Too small for the form's minimum: more quality first, then more pixels.
    let t = await attempt(best.scale, 1);
    if (t.blob.size <= maxBytes) best = t;
    else best = (await bestQuality(best.scale, best.quality, 1)) || best;
    for (let s = 1.2; !fixed && best.blob.size < minBytes && s <= 3; s *= 1.2) {
      t = await attempt(best.scale * 1.2, 1);
      if (t.blob.size > maxBytes) { best = (await bestQuality(t.scale, GOOD, 1)) || best; break; }
      best = t;
    }
  }
  let filled = 0;
  if (best.blob.size < minBytes) {
    // Tiny pictures (a 140 × 60 signature, say) can't reach the minimum on
    // quality alone. Blank comment bytes make up the rest; the picture is the same.
    filled = minBytes - best.blob.size;
    best = { ...best, blob: await padded(best.blob, minBytes) };
    tries.push(best.blob.size);
  }
  return { ...best, tries, filled, status: best.blob.size > maxBytes ? 'over' : 'fits' };
}

const NUM = '(\\d+(?:[.,]\\d+)?)';
const n = (s) => Number(String(s).replace(',', '.'));
const kb = (v, unit) => n(v) * (/m/i.test(unit) ? 1000 : 1);

// Reads instructions such as "JPG only, 20–50 KB, 3.5 × 4.5 cm, 300 dpi".
export function parseRule(text) {
  const t = ` ${text.replace(/\s+/g, ' ')} `, out = { notes: [] };
  let m = t.match(new RegExp(`${NUM} ?(kb|mb)? ?(?:-|–|—|to|and) ?${NUM} ?(kb|mb)`, 'i'));
  if (m) {
    const a = kb(m[1], m[2] || m[4]), b = kb(m[3], m[4]);
    out.minKb = Math.min(a, b); out.maxKb = Math.max(a, b);
  } else {
    const all = [...t.matchAll(new RegExp(`${NUM} ?(kb|mb)`, 'gi'))];
    for (const x of all) {
      const before = t.slice(Math.max(0, x.index - 26), x.index);
      const v = kb(x[1], x[2]);
      if (/(min|minimum|at least|more than|not less than|above)[^.;,]*$/i.test(before)) out.minKb ??= v;
      else out.maxKb ??= v;
    }
  }
  const U = '(px|pixels?|cm|mm|in|inch(?:es)?|")?';
  m = t.match(new RegExp(`${NUM} ?${U} ?(?:\\([wh]\\))? ?(?:x|×|\\*|by) ?${NUM} ?${U}(?![a-z])`, 'i'))
    || t.match(new RegExp(`width[^\\d]{0,12}${NUM} ?${U}[^\\d]{1,16}height[^\\d]{0,12}${NUM} ?${U}`, 'i'));
  if (m) {
    const u = (m[4] || m[2] || '').toLowerCase();
    out.width = n(m[1]); out.height = n(m[3]);
    out.unit = u.startsWith('cm') ? 'cm' : u.startsWith('mm') ? 'mm' : /^(in|")/.test(u) ? 'in' : 'px';
    if (!u && Math.max(out.width, out.height) < 20) out.unit = 'cm';
  }
  m = t.match(new RegExp(`${NUM} ?(?:dpi|ppi)`, 'i'));
  if (m) out.dpi = Math.round(n(m[1]));
  if (/\bpng\b/i.test(t) && !/jpe?g/i.test(t)) out.notes.push('This page saves JPG. The rule asks for PNG.');
  for (const [re, what] of [[/background/i, 'background colour'], [/recent|months? old/i, 'how recent the photo is'], [/spectacles|glasses|cap\b|face/i, 'how the face looks']])
    if (re.test(t)) out.notes.push(`We can't check ${what}.`);
  return out;
}

export function toPixels(v, unit, dpi) {
  const k = { px: 1, cm: dpi / 2.54, mm: dpi / 25.4, in: dpi }[unit];
  return Math.round(v * k);
}
