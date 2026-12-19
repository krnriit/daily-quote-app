// Daily Quote app: everything runs on the phone. Data lives in IndexedDB.

const BG_LIB = 'https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.5.5/dist/index.mjs';
const W = 1080, H = 1350, PAD = 90;

const PALETTES = [
  ['#1e3a8a', '#7c3aed'],
  ['#064e3b', '#0ea5e9'],
  ['#7c2d12', '#f59e0b'],
  ['#111827', '#be185d'],
  ['#422006', '#16a34a'],
  ['#0f172a', '#475569'],
];

// Background scenes. A quote is matched to a scene by the words it contains.
const MOODS = {
  sunrise:  { label: 'Sunrise (hope, new start)', words: ['morning', 'dawn', 'sun', 'light', 'new', 'hope', 'begin', 'bright', 'rise', 'day'] },
  ocean:    { label: 'Ocean (peace, calm)', words: ['peace', 'calm', 'water', 'river', 'sea', 'ocean', 'rest', 'breathe', 'quiet', 'flow'] },
  mountain: { label: 'Mountain (courage, goals)', words: ['mountain', 'climb', 'courage', 'strong', 'strength', 'goal', 'brave', 'summit', 'victory', 'win'] },
  night:    { label: 'Starry night (dreams, faith)', words: ['night', 'star', 'moon', 'dream', 'faith', 'silent', 'dark', 'sleep', 'wish', 'sky'] },
  forest:   { label: 'Forest (growth, patience)', words: ['grow', 'tree', 'root', 'nature', 'patience', 'seed', 'green', 'earth', 'life', 'leaf'] },
  abstract: { label: 'Soft abstract', words: [] },
};
const MOOD_KEYS = Object.keys(MOODS);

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

const POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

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
async function addQuotes(text, mood) {
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  for (const line of lines) {
    await put('quotes', { text: line, lang: hasTelugu(line) ? 'te' : 'en', mood, used: false });
  }
  return lines.length;
}

async function addNames(text) {
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  for (const line of lines) await put('names', { name: line, used: false });
  return lines.length;
}

// Optional background removal for a cut-out person. Runs on the phone; first use downloads a model.
async function tryCutout(blob) {
  try {
    const { removeBackground } = await import(BG_LIB);
    return await removeBackground(blob);
  } catch (e) {
    console.warn('Background removal failed', e);
    return null;
  }
}

// ---------- drawing helpers ----------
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
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s += 0x6D2B79F5;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Average brightness (0 dark .. 1 light) of a region, sampled on a grid.
function avgLuminance(ctx, x, y, w, h) {
  const data = ctx.getImageData(Math.max(0, Math.floor(x)), Math.max(0, Math.floor(y)),
    Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h))).data;
  let sum = 0, n = 0;
  for (let i = 0; i < data.length; i += 4 * 97) {
    sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    n++;
  }
  return n ? sum / n : 0.5;
}

// Text colour and backing panel chosen from the background brightness, so text stays readable.
function contrastFor(lum) {
  const dark = lum < 0.55;
  return {
    text: dark ? '#ffffff' : '#14161f',
    panel: dark ? 'rgba(0,0,0,0.38)' : 'rgba(255,255,255,0.7)',
  };
}

// Shrinks the font until the quote fits the box (max 110px, min 34px).
function layoutQuote(ctx, text, spec, maxW, maxH) {
  let size = 110, lines = [];
  for (;;) {
    ctx.font = fontStr(spec, size);
    lines = wrapLines(ctx, text, maxW);
    if (lines.length * size * 1.35 <= maxH || size <= 34) break;
    size -= 4;
  }
  return { size, lines, lh: size * 1.35 };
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

// ---------- background scenes (drawn by the app, matched to the quote's meaning) ----------
function drawScene(ctx, mood, c1, c2, seed) {
  const r = rng(seed);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  if (mood === 'sunrise') {
    const sx = W * (0.3 + r() * 0.4), sy = H * 0.6;
    const glow = ctx.createRadialGradient(sx, sy, 40, sx, sy, 800);
    glow.addColorStop(0, 'rgba(255,240,180,0.85)');
    glow.addColorStop(1, 'rgba(255,240,180,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,236,170,0.95)';
    ctx.beginPath(); ctx.arc(sx, sy, 190, 0, Math.PI * 2); ctx.fill();
    drawHills(ctx, H * 0.72, 'rgba(0,0,0,0.22)', r, 90);
    drawHills(ctx, H * 0.86, 'rgba(0,0,0,0.38)', r, 60);
  } else if (mood === 'ocean') {
    for (let i = 0; i < 9; i++) {
      ctx.strokeStyle = `rgba(255,255,255,${0.06 + i * 0.012})`;
      ctx.lineWidth = 8;
      ctx.beginPath();
      const y0 = H * 0.12 + i * H * 0.09;
      for (let x = 0; x <= W; x += 20) {
        const y = y0 + Math.sin(x / 130 + i) * 34;
        if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
  } else if (mood === 'mountain') {
    for (let i = 0; i < 4; i++) {
      const base = H * (0.5 + i * 0.14);
      ctx.fillStyle = `rgba(0,0,0,${0.1 + i * 0.12})`;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W + 360; x += 360) {
        ctx.lineTo(x, base - 60 - r() * 280);
        ctx.lineTo(x + 180, base + 60);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fill();
    }
  } else if (mood === 'night') {
    for (let i = 0; i < 170; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.3 + r() * 0.7})`;
      ctx.beginPath();
      ctx.arc(r() * W, r() * H * 0.8, 1 + r() * 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,250,220,0.9)';
    ctx.beginPath(); ctx.arc(W * 0.8, H * 0.18, 70, 0, Math.PI * 2); ctx.fill();
  } else if (mood === 'forest') {
    for (let i = 0; i < 45; i++) {
      ctx.fillStyle = r() < 0.5 ? `rgba(20,90,45,${0.2 + r() * 0.3})` : `rgba(140,210,130,${0.12 + r() * 0.2})`;
      ctx.beginPath();
      ctx.ellipse(r() * W, H * 0.45 + r() * H * 0.6, 40 + r() * 130, 20 + r() * 60, r() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    for (let i = 0; i < 14; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.04 + r() * 0.08})`;
      ctx.beginPath();
      ctx.arc(r() * W, r() * H, 120 + r() * 320, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
function drawHills(ctx, baseY, color, r, amp) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 40) ctx.lineTo(x, baseY - Math.sin(x / 230 + r() * 2) * amp - r() * 20);
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();
}

// Picks a scene from the quote's words; falls back to a random one (e.g. Telugu quotes).
function detectMood(text) {
  const t = (text || '').toLowerCase();
  for (const key of MOOD_KEYS) {
    if (MOODS[key].words.some(w => t.includes(w))) return key;
  }
  return null;
}

// ---------- poster layout ----------
// Photo box on one side (top or bottom, left or right), name under it, quote in the rest of the space.
function geometry(pos, hasPhoto) {
  if (!hasPhoto) {
    return {
      photo: null,
      quote: { x: PAD, y: PAD + 80, w: W - 2 * PAD, h: H - 2 * PAD - 260 },
      caption: { x: PAD, y: H - PAD - 70, w: W - 2 * PAD, h: 60 },
    };
  }
  const pw = 440, ph = 500, cap = 90;
  const top = pos.startsWith('top');
  const left = pos.endsWith('left');
  const px = left ? PAD : W - PAD - pw;
  let py, quoteY, quoteH;
  if (top) {
    py = PAD;
    quoteY = PAD + ph + cap + 50;
    quoteH = H - PAD - quoteY;
  } else {
    py = H - PAD - cap - ph;
    quoteY = PAD;
    quoteH = py - 50 - PAD;
  }
  return {
    photo: { x: px, y: py, w: pw, h: ph },
    caption: { x: px, y: py + ph + 10, w: pw, h: cap - 10 },
    quote: { x: PAD, y: quoteY, w: W - 2 * PAD, h: quoteH },
  };
}

function drawPhoto(ctx, img, box, cutout) {
  if (cutout) {
    containDraw(ctx, img, box.x, box.y, box.w, box.h);
    return;
  }
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 12;
  roundRect(ctx, box.x, box.y, box.w, box.h, 36);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, box.x, box.y, box.w, box.h, 36);
  ctx.clip();
  coverDraw(ctx, img, box.x, box.y, box.w, box.h);
  ctx.restore();
  ctx.save();
  roundRect(ctx, box.x, box.y, box.w, box.h, 36);
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.stroke();
  ctx.restore();
}

// Renders one poster on a canvas and returns a PNG blob.
async function renderPoster(d) {
  await Promise.all([
    document.fonts.load(fontStr(d.font, 48)),
    document.fonts.load(fontStr(d.nameFont, 48)),
  ]).catch(() => {});

  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  drawScene(ctx, d.mood, d.palette[0], d.palette[1], d.seed);

  let photo = null;
  if (d.imgBlob) {
    try { photo = await loadImage(d.imgBlob); } catch (e) { photo = null; }
  }
  const geo = geometry(d.pos, !!photo);
  if (photo) {
    drawPhoto(ctx, photo.img, geo.photo, d.layout === 'cutout');
    URL.revokeObjectURL(photo.url);
  }

  // Quote: panel + text colour chosen from the background behind it
  const q = geo.quote;
  const qc = contrastFor(avgLuminance(ctx, q.x, q.y, q.w, q.h));
  ctx.save();
  roundRect(ctx, q.x - 30, q.y - 30, q.w + 60, q.h + 60, 40);
  ctx.fillStyle = qc.panel;
  ctx.fill();
  ctx.restore();
  const { size, lines, lh } = layoutQuote(ctx, d.text, d.font, q.w - 60, q.h - 40);
  ctx.font = fontStr(d.font, size);
  ctx.fillStyle = qc.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const top = q.y + (q.h - lines.length * lh) / 2 + lh / 2;
  lines.forEach((l, i) => ctx.fillText(l, q.x + q.w / 2, top + i * lh));

  // Name under the photo (or at the bottom when there is no photo)
  if (d.name) {
    const cap = geo.caption;
    const nc = contrastFor(avgLuminance(ctx, cap.x, cap.y, cap.w, cap.h));
    ctx.font = fontStr(d.nameFont, 46);
    ctx.fillStyle = nc.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.name, cap.x + cap.w / 2, cap.y + cap.h / 2);
  }

  return new Promise(res => c.toBlob(res, 'image/png'));
}

// ---------- choosing content (no repeats until used up) ----------
function buildDesign(quote, name, photo) {
  const text = quote.text;
  const lang = quote.lang;
  let layout = 'text', imgBlob = null;
  if (photo) {
    if (photo.mode === 'cutout' && photo.cutout) { layout = 'cutout'; imgBlob = photo.cutout; }
    else { layout = 'framed'; imgBlob = photo.blob; }
  }
  const mood = quote.mood && quote.mood !== 'auto'
    ? quote.mood
    : (detectMood(text) || pick(MOOD_KEYS));
  const nameLang = hasTelugu(name) ? 'te' : lang;
  const font = pick(FONTS[lang]);
  return {
    text, lang, name, layout, imgBlob, mood,
    seed: Math.floor(Math.random() * 1e9),
    pos: pick(POSITIONS),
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

  return buildDesign(quote, name ? name.name : '', photo);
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

// Same quote and photo, new layout, colours and font
$('nextBtn').onclick = async () => {
  if (!current) return;
  current.seed = Math.floor(Math.random() * 1e9);
  current.pos = pick(POSITIONS.filter(p => p !== current.pos));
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
    [['framed', 'Framed photo'], ['cutout', 'Cut out person']].forEach(([v, t]) => sel.add(new Option(t, v)));
    sel.value = p.mode === 'cutout' ? 'cutout' : 'framed';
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
  const n = await addQuotes($('quoteText').value, $('quoteMood').value);
  $('quoteText').value = '';
  $('quoteStatus').textContent = n ? `Added ${n} quote(s).` : 'Nothing to add.';
  renderQuotes();
};
$('quoteFile').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  const n = await addQuotes(await f.text(), $('quoteMood').value);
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
    const moodName = q.mood && q.mood !== 'auto' ? MOODS[q.mood].label.split(' (')[0] : 'Auto background';
    tag.textContent = `${q.lang === 'te' ? 'Telugu' : 'English'} · ${moodName} · ${q.used ? 'used' : 'ready'}`;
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

function fillMoodOptions() {
  const sel = $('quoteMood');
  if (sel.options.length) return;
  sel.add(new Option('Auto (match the quote\'s meaning)', 'auto'));
  for (const k of MOOD_KEYS) sel.add(new Option(MOODS[k].label, k));
}

function renderAll() {
  fillMoodOptions();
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
