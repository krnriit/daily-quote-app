// Daily Quote app: everything runs on the phone. Data lives in IndexedDB.

const BG_LIB = 'https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.5.5/dist/index.mjs';
const W = 1080, H = 1350;

const PALETTES = [
  ['#1e3a8a', '#7c3aed'],
  ['#064e3b', '#0ea5e9'],
  ['#7c2d12', '#f59e0b'],
  ['#111827', '#be185d'],
  ['#422006', '#16a34a'],
  ['#0f172a', '#475569'],
];

// Font choices. Each poster picks one, so designs differ.
const FONTS = {
  te: [
    { f: '"Noto Sans Telugu"', w: 700, s: 'normal' },
    { f: 'Mandali', w: 400, s: 'normal' },
    { f: 'Gurajada', w: 400, s: 'normal' },
  ],
  en: [
    { f: '"Playfair Display"', w: 400, s: 'italic' },
    { f: 'Lora', w: 400, s: 'italic' },
    { f: 'Montserrat', w: 600, s: 'normal' },
  ],
};

const $ = id => document.getElementById(id);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const hasTelugu = s => /[\u0C00-\u0C7F]/.test(s || '');
const fontStr = (spec, size) => `${spec.s} ${spec.w} ${size}px ${spec.f}, sans-serif`;
const localDate = () => {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// ---------- storage (IndexedDB) ----------
let dbPromise;
function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('daily-quote-app', 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore('photos', { keyPath: 'id', autoIncrement: true });
        d.createObjectStore('quotes', { keyPath: 'id', autoIncrement: true });
        d.createObjectStore('names', { keyPath: 'id', autoIncrement: true });
        d.createObjectStore('meta', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}
const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function store(name, mode = 'readonly') {
  return (await openDB()).transaction(name, mode).objectStore(name);
}
async function getAll(name) { return reqP((await store(name)).getAll()); }
async function put(name, value) { return reqP((await store(name, 'readwrite')).put(value)); }
async function removeRec(name, id) { return reqP((await store(name, 'readwrite')).delete(id)); }
async function clearStore(name) { return reqP((await store(name, 'readwrite')).clear()); }
async function getMeta(key, def = null) {
  const r = await reqP((await store('meta')).get(key));
  return r ? r.value : def;
}
async function setMeta(key, value) { return put('meta', { key, value }); }
async function resetUsed(name) {
  for (const it of await getAll(name)) {
    if (it.used) { it.used = false; await put(name, it); }
  }
}

// ---------- adding content ----------
async function addQuotes(text) {
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  for (const line of lines) {
    await put('quotes', { text: line, lang: hasTelugu(line) ? 'te' : 'en', used: false });
  }
  return lines.length;
}

async function addNames(text) {
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  for (const line of lines) await put('names', { name: line, used: false });
  return lines.length;
}

// Background removal runs on the phone. The first use downloads the model.
async function tryCutout(blob) {
  try {
    const { removeBackground } = await import(BG_LIB);
    return await removeBackground(blob);
  } catch (e) {
    console.warn('Background removal failed', e);
    return null;
  }
}

// ---------- drawing ----------
function loadImage(blob) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => res({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('image load failed')); };
    img.src = url;
  });
}
function coverDraw(ctx, img, x, y, w, h) {
  const r = Math.max(w / img.width, h / img.height);
  const dw = img.width * r, dh = img.height * r;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}
function containDraw(ctx, img, x, y, w, h) {
  const r = Math.min(w / img.width, h / img.height);
  const dw = img.width * r, dh = img.height * r;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function wrapLines(ctx, text, maxW) {
  const words = text.split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (ctx.measureText(t).width <= maxW) cur = t;
    else { if (cur) lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}
// Shrink the font until the quote fits the box.
function layoutQuote(ctx, text, spec, maxW, maxH) {
  let size = 96, lines = [];
  for (;;) {
    ctx.font = fontStr(spec, size);
    lines = wrapLines(ctx, text, maxW);
    if (lines.length * size * 1.35 <= maxH || size <= 36) break;
    size -= 4;
  }
  return { size, lines, lh: size * 1.35 };
}
function drawQuote(ctx, text, spec, x, y, maxW, maxH, color) {
  const { size, lines, lh } = layoutQuote(ctx, text, spec, maxW, maxH);
  ctx.font = fontStr(spec, size);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const top = y + (maxH - lines.length * lh) / 2 + lh / 2;
  lines.forEach((l, i) => ctx.fillText(l, x + maxW / 2, top + i * lh));
}

// Draws one poster on a canvas and returns a PNG blob.
async function renderPoster(d) {
  await Promise.all([
    document.fonts.load(fontStr(d.font, 48)),
    document.fonts.load(fontStr(d.nameFont, 48)),
  ]).catch(() => {});

  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const [c1, c2] = d.palette;

  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.beginPath();
  ctx.arc(W * 0.85, H * 0.15, 320, 0, Math.PI * 2);
  ctx.fill();

  const PAD = 90;
  let photo = null;
  if (d.imgBlob) {
    try { photo = await loadImage(d.imgBlob); } catch (e) { photo = null; }
  }
  const layout = photo ? d.layout : 'text';

  if (layout === 'blend') {
    coverDraw(ctx, photo.img, 0, 0, W, H);
    const ov = ctx.createLinearGradient(0, 0, 0, H);
    ov.addColorStop(0, hexA(c1, 0.85));
    ov.addColorStop(0.5, hexA(c1, 0.45));
    ov.addColorStop(1, hexA(c2, 0.9));
    ctx.fillStyle = ov;
    ctx.fillRect(0, 0, W, H);
    drawQuote(ctx, d.text, d.font, PAD, 260, W - 2 * PAD, H - 600, '#ffffff');
  } else if (layout === 'framed') {
    ctx.save();
    roundRect(ctx, PAD, PAD, W - 2 * PAD, 620, 36);
    ctx.clip();
    coverDraw(ctx, photo.img, PAD, PAD, W - 2 * PAD, 620);
    ctx.restore();
    drawQuote(ctx, d.text, d.font, PAD, 760, W - 2 * PAD, 420, '#ffffff');
  } else if (layout === 'cutout') {
    drawQuote(ctx, d.text, d.font, PAD, 130, W - 2 * PAD, 430, '#ffffff');
    containDraw(ctx, photo.img, W * 0.42, 634, W * 0.56, 540);
  } else {
    drawQuote(ctx, d.text, d.font, PAD, 170, W - 2 * PAD, H - 420, '#ffffff');
  }

  if (photo) URL.revokeObjectURL(photo.url);

  if (d.name) {
    ctx.font = fontStr(d.nameFont, 44);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.name, W / 2, H - 90);
  }

  return new Promise(res => c.toBlob(res, 'image/png'));
}

// ---------- choosing content (no repeats until used up) ----------
function buildDesign(text, lang, name, photo) {
  let layout = 'text', imgBlob = null;
  if (photo) {
    if (photo.mode === 'cutout' && photo.cutout) { layout = 'cutout'; imgBlob = photo.cutout; }
    else if (photo.mode === 'blend') { layout = 'blend'; imgBlob = photo.blob; }
    else { layout = 'framed'; imgBlob = photo.blob; }
  }
  const nameLang = hasTelugu(name) ? 'te' : lang;
  const font = pick(FONTS[lang]);
  return {
    text, lang, name, layout, imgBlob,
    palette: pick(PALETTES),
    font,
    nameLang,
    nameFont: nameLang === lang ? font : pick(FONTS[nameLang]),
  };
}

async function createPoster() {
  const quotes = (await getAll('quotes')).filter(q => !q.used);
  if (!quotes.length) return null;
  const quote = pick(quotes);
  const names = (await getAll('names')).filter(n => !n.used);
  const name = names.length ? pick(names) : null;
  const photos = (await getAll('photos')).filter(p => !p.used);
  const photo = photos.length ? pick(photos) : null;

  quote.used = true; await put('quotes', quote);
  if (name) { name.used = true; await put('names', name); }
  if (photo) { photo.used = true; await put('photos', photo); }

  return buildDesign(quote.text, quote.lang, name ? name.name : '', photo);
}

// ---------- UI ----------
let current = null;
let lastBlob = null;

async function showPoster() {
  lastBlob = await renderPoster(current);
  $('previewImg').src = URL.createObjectURL(lastBlob);
  $('preview').classList.remove('hidden');
}

$('createBtn').onclick = async () => {
  $('msg').textContent = '';
  const quotesAll = await getAll('quotes');
  if (!quotesAll.length) {
    $('msg').textContent = 'Add some quotes first (Quotes tab).';
    return;
  }
  const d = await createPoster();
  if (!d) {
    $('msg').textContent = 'All quotes are used up. Add new quotes, or tap "Reset" in Settings to use them again.';
    return;
  }
  current = d;
  await showPoster();
  await setMeta('lastMade', localDate());
  checkReminder();
  refreshStats();
};

$('nextBtn').onclick = async () => {
  if (!current) return;
  current.palette = pick(PALETTES);
  current.font = pick(FONTS[current.lang]);
  current.nameFont = current.nameLang === current.lang ? current.font : pick(FONTS[current.nameLang]);
  await showPoster();
};

function saveFile() {
  if (!lastBlob) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(lastBlob);
  a.download = 'daily-quote.png';
  a.click();
}
$('saveBtn').onclick = saveFile;

$('shareBtn').onclick = async () => {
  if (!lastBlob) return;
  const file = new File([lastBlob], 'daily-quote.png', { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { /* cancelled */ }
  } else {
    saveFile();
  }
};

async function checkReminder() {
  const t = await getMeta('reminderTime', '08:00');
  const [h, m] = t.split(':').map(Number);
  const now = new Date();
  const due = now.getHours() * 60 + now.getMinutes() >= h * 60 + m;
  const made = (await getMeta('lastMade')) === localDate();
  const b = $('banner');
  if (due && !made) {
    b.textContent = "Today's quote is not made yet. Tap the button below.";
    b.classList.remove('hidden');
  } else {
    b.classList.add('hidden');
  }
}

async function refreshStats() {
  const [q, p, n] = await Promise.all([getAll('quotes'), getAll('photos'), getAll('names')]);
  const left = a => a.filter(x => !x.used).length;
  $('stats').textContent =
    `Quotes left: ${left(q)} of ${q.length} · Photos left: ${left(p)} of ${p.length} · Names left: ${left(n)} of ${n.length}`;
}

// Tabs
document.querySelectorAll('nav button').forEach(b => {
  b.onclick = () => {
    document.querySelectorAll('nav button').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + b.dataset.view));
    renderAll();
  };
});

// Photos
$('photoInput').onchange = async e => {
  const files = [...e.target.files];
  const mode = $('photoMode').value;
  for (const [i, file] of files.entries()) {
    $('photoStatus').textContent = `Adding photo ${i + 1} of ${files.length}…` +
      (mode === 'cutout' ? ' Removing background (first time may take a minute).' : '');
    const rec = { blob: file, mode, used: false, cutout: null };
    if (mode === 'cutout') rec.cutout = await tryCutout(file);
    await put('photos', rec);
  }
  $('photoStatus').textContent = `Added ${files.length} photo(s).`;
  e.target.value = '';
  renderPhotos();
};

async function renderPhotos() {
  const list = $('photoList');
  list.innerHTML = '';
  const items = await getAll('photos');
  if (!items.length) list.innerHTML = '<p class="hint">No photos yet.</p>';
  for (const p of items) {
    const div = document.createElement('div');
    div.className = 'item';
    const img = document.createElement('img');
    img.src = URL.createObjectURL(p.blob);
    const sel = document.createElement('select');
    [['blend', 'Blend into background'], ['cutout', 'Cut out person'], ['framed', 'Framed']]
      .forEach(([v, t]) => sel.add(new Option(t, v)));
    sel.value = p.mode;
    sel.onchange = async () => {
      p.mode = sel.value;
      if (p.mode === 'cutout' && !p.cutout) {
        $('photoStatus').textContent = 'Removing background…';
        p.cutout = await tryCutout(p.blob);
        $('photoStatus').textContent = p.cutout ? 'Done.' : 'Background removal not available right now; this photo will use the framed style.';
      }
      await put('photos', p);
      renderPhotos();
    };
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = p.used ? 'used' : 'ready';
    const del = document.createElement('button');
    del.textContent = 'Delete';
    del.onclick = async () => { await removeRec('photos', p.id); renderPhotos(); refreshStats(); };
    div.append(img, sel, tag, del);
    list.append(div);
  }
}

// Quotes
$('addQuotes').onclick = async () => {
  const n = await addQuotes($('quoteText').value);
  $('quoteText').value = '';
  $('quoteStatus').textContent = n ? `Added ${n} quote(s).` : 'Nothing to add.';
  renderQuotes();
};
$('quoteFile').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  const n = await addQuotes(await f.text());
  $('quoteStatus').textContent = `Imported ${n} quote(s) from file.`;
  e.target.value = '';
  renderQuotes();
};

async function renderQuotes() {
  const list = $('quoteList');
  list.innerHTML = '';
  const items = await getAll('quotes');
  if (!items.length) list.innerHTML = '<p class="hint">No quotes yet.</p>';
  for (const q of items) {
    const div = document.createElement('div');
    div.className = 'item';
    const t = document.createElement('div');
    t.className = 'text';
    t.textContent = q.text;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = `${q.lang === 'te' ? 'Telugu' : 'English'} · ${q.used ? 'used' : 'ready'}`;
    const del = document.createElement('button');
    del.textContent = 'Delete';
    del.onclick = async () => { await removeRec('quotes', q.id); renderQuotes(); refreshStats(); };
    div.append(t, tag, del);
    list.append(div);
  }
}

// Names
$('addNames').onclick = async () => {
  const n = await addNames($('nameText').value);
  $('nameText').value = '';
  $('nameStatus').textContent = n ? `Added ${n} name(s).` : 'Nothing to add.';
  renderNames();
};

async function renderNames() {
  const list = $('nameList');
  list.innerHTML = '';
  const items = await getAll('names');
  if (!items.length) list.innerHTML = '<p class="hint">No names yet.</p>';
  for (const n of items) {
    const div = document.createElement('div');
    div.className = 'item';
    const t = document.createElement('div');
    t.className = 'text';
    t.textContent = n.name;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = n.used ? 'used' : 'ready';
    const del = document.createElement('button');
    del.textContent = 'Delete';
    del.onclick = async () => { await removeRec('names', n.id); renderNames(); refreshStats(); };
    div.append(t, tag, del);
    list.append(div);
  }
}

// Settings
$('reminderTime').onchange = e => setMeta('reminderTime', e.target.value).then(checkReminder);
$('resetUsed').onclick = async () => {
  await resetUsed('quotes');
  await resetUsed('photos');
  await resetUsed('names');
  refreshStats();
  renderAll();
  alert('All items are available again.');
};
$('clearAll').onclick = async () => {
  if (!confirm('Delete all photos, quotes and names from this phone? This cannot be undone.')) return;
  for (const s of ['photos', 'quotes', 'names']) await clearStore(s);
  current = null;
  $('preview').classList.add('hidden');
  refreshStats();
  renderAll();
};

async function renderSettings() {
  $('reminderTime').value = await getMeta('reminderTime', '08:00');
  let info = '';
  if (navigator.storage && navigator.storage.estimate) {
    const e = await navigator.storage.estimate();
    info = `Phone storage used by the app: about ${Math.round((e.usage || 0) / 1048576)} MB.`;
  }
  $('storageInfo').textContent = info;
}

function renderAll() {
  refreshStats();
  checkReminder();
  renderPhotos();
  renderQuotes();
  renderNames();
  renderSettings();
}

// Touch icon for the home screen (generated here, so no image file is needed)
function makeIcon() {
  const c = document.createElement('canvas');
  c.width = 180; c.height = 180;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 180, 180);
  g.addColorStop(0, '#1e3a8a');
  g.addColorStop(1, '#7c3aed');
  x.fillStyle = g;
  x.fillRect(0, 0, 180, 180);
  x.fillStyle = '#ffffff';
  x.font = 'italic 110px serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText('\u201D', 90, 96);
  $('touchIcon').href = c.toDataURL('image/png');
}

// Start
makeIcon();
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
renderAll();
