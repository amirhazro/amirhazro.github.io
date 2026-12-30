import { decode, sizeOf, cropFor, render, fit, parseRule, toPixels, maxBytesFor, minBytesFor } from './engine.js';

const $ = (id) => document.getElementById(id);
const tool = $('tool'), stage = $('stage'), file = $('file'), status = $('status');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const s = { src: null, bytes: 0, name: '', kb: 50, pan: { x: .5, y: .5, zoom: 1 }, run: 0, url: '', blob: null, moving: false };

// Rounds down, so a size never looks bigger or smaller than its limit.
const label = (b) => b >= 1e6 ? `${(Math.floor(b / 1e4) / 100).toFixed(2)} MB` : `${(Math.floor(b / 100) / 10).toFixed(1)} KB`;
const kbLabel = (kb) => kb >= 1000 ? `${+(kb / 1000).toFixed(2)} MB` : `${+kb.toFixed(1)} KB`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- The KB scale (log, 5 KB to 10 MB) ---------- */
const LO = Math.log(5e3), HI = Math.log(1e7);
const at = (bytes) => Math.min(100, Math.max(0, (Math.log(bytes) - LO) / (HI - LO) * 100));
function drawScale() {
  const g = goal();
  const left = g.minBytes ? at(g.minBytes) : 0;
  $('zone').style.left = `${left}%`;
  $('zone').style.width = `${Math.max(1.5, at(g.maxBytes) - left)}%`;
  $('marks').replaceChildren(...[['5 KB', 5e3], ['50 KB', 5e4], ['500 KB', 5e5], ['10 MB', 1e7]].map(([t, b]) => {
    const el = document.createElement('span'); el.textContent = t; el.style.left = `${at(b)}%`; return el;
  }));
}
function setPin(bytes, text, ok = false) {
  const p = at(bytes);
  $('pin').style.left = `${p}%`;
  $('pin').style.setProperty('--shift', p < 16 ? '-14%' : p > 84 ? '-86%' : '-50%');
  $('pin').classList.toggle('ok', ok);
  $('pin').classList.remove('wait');
  $('pinText').textContent = text;
}

/* ---------- Settings ---------- */
const num = (id) => { const v = parseFloat($(id).value.replace(',', '.')); return v > 0 ? v : 0; };
function goal() {
  const maxBytes = maxBytesFor(s.kb), minKb = num('min');
  const unit = $('unit').value, dpi = num('dpi') || (unit === 'px' ? 0 : 300);
  const w = num('w'), h = num('h');
  const px = (v) => toPixels(v, unit, dpi || 300);
  return {
    maxBytes, minBytes: minKb && minKb < s.kb ? minBytesFor(minKb, s.kb) : 0,
    width: w && h ? px(w) : 0, height: w && h ? px(h) : 0,
    dpi: dpi ? Math.round(dpi) : 0, w, h, unit, minKb,
  };
}
function setKb(kb, own = false) {
  s.kb = Math.min(20000, Math.max(5, kb));
  let hit = false;
  for (const b of $('chips').querySelectorAll('button')) {
    const on = !own && +b.dataset.kb === s.kb; hit ||= on;
    b.setAttribute('aria-pressed', on);
  }
  $('kb').parentElement.classList.toggle('on', !hit);
  if (hit) $('kb').value = ''; else if (!own) $('kb').value = +s.kb.toFixed(1);
  $('h1kb').textContent = kbLabel(s.kb).replace(' ', '');
  drawScale();
}

/* ---------- Run ---------- */
let timer;
const later = () => { clearTimeout(timer); timer = setTimeout(run, 350); };
function say(text, bad = false) { status.textContent = text; status.classList.toggle('bad', bad); }

async function run() {
  clearTimeout(timer);
  drawScale();
  const g = goal();
  if (!s.src) return;
  if (g.minKb && g.minKb >= s.kb) return stop(`The minimum (${kbLabel(g.minKb)}) must be smaller than the limit (${kbLabel(s.kb)}).`);
  if (Boolean(g.w) !== Boolean(g.h)) return stop('Enter both the width and the height.');
  if (g.width && (g.width > 4096 || g.height > 4096 || g.width < 8 || g.height < 8)) return stop('That width and height is outside 8 to 4096 pixels. Check the unit.');
  const id = ++s.run;
  tool.dataset.state = 'working';
  $('actions').hidden = $('checks').hidden = true;
  $('ticks').replaceChildren();
  say('Finding the best fit…');
  drawBefore(g);
  setPin(s.bytes, label(s.bytes));
  let r;
  try { r = await fit(s.src, { ...g, pan: s.pan }); } catch { if (id === s.run) stop('Your browser ran out of memory. Try a smaller photo.'); return; }
  if (id !== s.run) return;
  // Replay the real tries on the scale.
  for (const b of calm ? [] : r.tries) {
    const i = document.createElement('i'); i.style.left = `${at(b)}%`;
    $('ticks').append(i); setPin(b, label(b));
    await wait(Math.min(110, 1100 / r.tries.length));
    if (id !== s.run) return;
  }
  show(r, g);
}

function stop(text) { s.run++; s.blob = null; tool.dataset.state = 'stopped'; $('actions').hidden = $('checks').hidden = true; say(text, true); }

function drawBefore(g) {
  const c = cropFor(s.src, g.width ? g.width / g.height : 0, s.pan);
  const k = Math.min(1, 1100 / Math.max(c.w, c.h));
  const big = render(s.src, c, Math.max(1, Math.round(c.w * k)), Math.max(1, Math.round(c.h * k)));
  const out = $('before'); out.width = big.width; out.height = big.height;
  out.getContext('2d').drawImage(big, 0, 0);
}

async function show(r, g) {
  const id = s.run;
  s.blob = r.blob;
  if (s.url) URL.revokeObjectURL(s.url);
  s.url = URL.createObjectURL(r.blob);
  $('after').src = s.url;
  // Read the finished file back, so the checks describe the file and not the plan.
  let real = { w: r.w, h: r.h };
  try { await $('after').decode(); real = sizeOf($('after')); } catch { /* keep planned size */ }
  if (id !== s.run) return;
  const ok = r.status === 'fits';
  setPin(r.blob.size, label(r.blob.size), ok);
  tool.dataset.state = 'done';
  if (ok) say(s.bytes > r.blob.size ? `Fits. ${label(s.bytes)} is now ${label(r.blob.size)}.` : `Fits at ${label(r.blob.size)}.`);
  else say(`Too big. ${label(r.blob.size)} is the smallest we can make at ${real.w} × ${real.h} pixels. Use a smaller width and height, or a bigger limit.`, true);
  const rows = [
    [r.status !== 'over', 'Size', `${label(r.blob.size)} of ${kbLabel(s.kb)}`],
    g.minBytes ? [r.blob.size >= g.minBytes, 'At least', kbLabel(g.minKb) + (r.filled ? ', with blank data' : '')] : null,
    [!g.width || (real.w === g.width && real.h === g.height), 'Pixels', `${real.w} × ${real.h}`],
    g.width && g.unit !== 'px' ? [true, 'Print size', `${g.w} × ${g.h} ${g.unit === 'in' ? 'inches' : g.unit}`] : null,
    g.dpi ? [true, 'Density', `${g.dpi} DPI`] : null,
    [r.blob.type === 'image/jpeg', 'File type', 'JPG'],
  ].filter(Boolean);
  $('checks').replaceChildren(...rows.map(([good, k, v]) => {
    const li = document.createElement('li'); if (!good) li.className = 'no';
    const a = document.createElement('span'), b = document.createElement('b'); a.textContent = k; b.textContent = v;
    li.append(a, b); return li;
  }));
  $('checks').hidden = false;
  const name = `${s.name}-${Math.floor(r.blob.size / 1000)}kb.jpg`;
  $('save').href = s.url; $('save').download = name;
  $('save').hidden = !ok;
  $('move').hidden = !g.width;
  const f = new File([r.blob], name, { type: 'image/jpeg' });
  $('share').hidden = !ok || !navigator.canShare?.({ files: [f] });
  $('share').onclick = () => navigator.share({ files: [f] }).catch(() => {});
  $('actions').hidden = false;
}

/* ---------- Getting a photo in ---------- */
async function open(f, name = f.name) {
  say('Opening your photo…');
  let src;
  try { src = await decode(f); } catch {
    const heic = /hei[cf]$/i.test(f.name || '') || /hei[cf]/i.test(f.type);
    stop(heic ? "This browser can't open HEIC photos. On an iPhone, open this page in Safari. On Android, the PixelFit app opens HEIC on phones that support it." : "We couldn't open that file. Choose a JPG, PNG or WebP photo.");
    return;
  }
  s.src?.close?.();
  s.src = src; s.bytes = f.size; s.pan = { x: .5, y: .5, zoom: 1 }; $('zoom').value = 1;
  s.name = (name || 'photo').replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40).replace(/^-+|-+$/g, '') || 'photo';
  moving(false);
  stage.querySelector('.idle').hidden = true; stage.querySelector('.view').hidden = false;
  setSlide(50);
  if (innerWidth < 900) stage.scrollIntoView({ block: 'start' });
  await run();
}
$('pick').onclick = $('again').onclick = () => file.click();
file.onchange = () => { if (file.files[0]) open(file.files[0]); file.value = ''; };
$('sample').onclick = async () => {
  say('Opening the sample…');
  try { open(await (await fetch('sample.jpg')).blob(), 'sample.jpg'); } catch { stop('The sample did not load. Choose your own photo.'); }
};
let depth = 0;
const hasFile = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', (e) => { if (hasFile(e)) { depth++; stage.classList.add('over'); } });
addEventListener('dragleave', (e) => { if (hasFile(e) && --depth <= 0) { depth = 0; stage.classList.remove('over'); } });
addEventListener('dragover', (e) => { if (hasFile(e)) e.preventDefault(); });
addEventListener('drop', (e) => { if (!hasFile(e)) return; e.preventDefault(); depth = 0; stage.classList.remove('over'); if (e.dataTransfer.files[0]) open(e.dataTransfer.files[0]); });
addEventListener('paste', (e) => { const f = e.clipboardData?.files[0]; if (f) { e.preventDefault(); open(f, 'photo'); } });

/* ---------- Compare and position ---------- */
function setSlide(v) { $('slide').value = v; $('compare').style.setProperty('--at', `${v}%`); }
$('slide').oninput = (e) => setSlide(e.target.value);
function moving(on) {
  s.moving = on;
  $('compare').classList.toggle('moving', on);
  $('mover').hidden = $('zoomrow').hidden = !on;
}
$('move').onclick = () => { moving(true); stage.scrollIntoView({ block: innerWidth < 900 ? 'start' : 'nearest' }); $('mover').focus({ preventScroll: true }); };
$('done').onclick = () => { moving(false); run(); };
function nudge(dx, dy) { // in parts of the visible frame
  const g = goal(), c = cropFor(s.src, g.width / g.height, s.pan), z = sizeOf(s.src);
  const step = (v, d, part, whole) => whole - part < 1 ? .5 : Math.min(1, Math.max(0, v - d * part / (whole - part)));
  s.pan.x = step(s.pan.x, dx, c.w, z.w); s.pan.y = step(s.pan.y, dy, c.h, z.h);
  drawBefore(g);
}
let last = null;
$('mover').onpointerdown = (e) => { last = [e.clientX, e.clientY]; $('mover').setPointerCapture(e.pointerId); };
$('mover').onpointermove = (e) => {
  if (!last) return;
  const box = $('mover').getBoundingClientRect();
  nudge((e.clientX - last[0]) / box.width, (e.clientY - last[1]) / box.height);
  last = [e.clientX, e.clientY];
};
$('mover').onpointerup = $('mover').onpointercancel = () => { last = null; };
$('mover').onkeydown = (e) => {
  const d = { ArrowLeft: [-.03, 0], ArrowRight: [.03, 0], ArrowUp: [0, -.03], ArrowDown: [0, .03] }[e.key];
  if (d) { e.preventDefault(); nudge(...d); }
};
$('zoom').oninput = (e) => { s.pan.zoom = +e.target.value; drawBefore(goal()); };

/* ---------- Controls ---------- */
$('chips').onclick = (e) => { const b = e.target.closest('button'); if (b) { setKb(+b.dataset.kb); run(); } };
$('kb').oninput = () => { const v = num('kb'); if (v >= 5) { setKb(v, true); later(); } };
$('kb').onchange = () => { const v = num('kb'); if (!v) setKb(50); else if (v !== s.kb) setKb(v); run(); };
for (const id of ['w', 'h', 'unit', 'dpi', 'min']) $(id).addEventListener('input', () => { moving(false); if (s.src) later(); else drawScale(); });
$('clear').onclick = () => { for (const id of ['w', 'h', 'dpi', 'min']) $(id).value = ''; $('unit').value = 'px'; moving(false); run(); };
$('ruleGo').onclick = () => {
  const text = $('ruleText').value, r = parseRule(text), got = [];
  if (r.maxKb) got.push(r.minKb ? `${kbLabel(r.minKb)} to ${kbLabel(r.maxKb)}` : `up to ${kbLabel(r.maxKb)}`);
  else if (r.minKb) got.push(`at least ${kbLabel(r.minKb)}`);
  if (r.width) got.push(`${r.width} × ${r.height} ${r.unit}`);
  if (r.dpi) got.push(`${r.dpi} DPI`);
  if (!got.length) { $('ruleOut').textContent = "We couldn't find a size in that text. Look for numbers like “50 KB” or “3.5 x 4.5 cm”."; return; }
  for (const id of ['w', 'h', 'dpi', 'min']) $(id).value = '';
  $('unit').value = r.unit || 'px';
  if (r.width) { $('w').value = r.width; $('h').value = r.height; }
  if (r.dpi) $('dpi').value = r.dpi;
  if (r.minKb) $('min').value = r.minKb;
  if (r.maxKb) setKb(r.maxKb);
  $('ruleOut').textContent = [`Set: ${got.join(', ')}.`, ...r.notes, s.src ? '' : 'Now choose your photo.'].filter(Boolean).join(' ');
  moving(false); run();
};

/* ---------- App links ---------- */
for (const a of document.querySelectorAll('[data-play]'))
  a.href += `&referrer=${encodeURIComponent(`utm_source=web&utm_medium=tool&utm_campaign=resize_50kb&utm_content=${a.dataset.play}`)}`;
$('save').onclick = () => { $('sticky').hidden = false; };
$('stickyClose').onclick = () => $('sticky').remove();

setKb(50);
$('pin').classList.add('wait');
