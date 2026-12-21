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

// Search words for free background photos (landscape-only, so no people are fetched)
const SEARCH_TERMS = {
  sunrise: ['sunrise landscape', 'sunrise sky clouds', 'dawn sun landscape'],
  ocean: ['calm ocean waves', 'calm lake water landscape'],
  mountain: ['mountain landscape', 'mountain peak landscape'],
  night: ['starry night sky landscape', 'milky way landscape'],
  forest: ['forest landscape sunlight', 'green forest path landscape'],
  abstract: ['soft bokeh background', 'abstract gradient background'],
};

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

const POSITIONS = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'];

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
      const req = indexedDB.open('daily-quote-app', 2);
      req.onupgradeneeded = () => {
        const d = req.result;
        for (const name of ['photos', 'quotes', 'names', 'backgrounds']) {
          if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath: 'id', autoIncrement: true });
        }
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'key' });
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
// Where the AI model is downloaded from: the library's own server first, then the npm copy on jsDelivr
const MODEL_PATHS = [undefined, 'https://cdn.jsdelivr.net/npm/@imgly/background-removal-data@1.4.5/dist/'];
let lastCutoutError = '';
async function tryCutout(blob) {
  let removeBackground;
  try {
    ({ removeBackground } = await import(BG_LIB));
  } catch (e) {
    lastCutoutError = 'the background tool could not be downloaded (' + ((e && e.message) || e) + ')';
    return null;
  }
  for (const publicPath of MODEL_PATHS) {
    try {
      const out = await removeBackground(blob, publicPath ? { publicPath } : undefined);
      lastCutoutError = '';
      return out;
    } catch (e) {
      console.warn('Background removal attempt failed', publicPath, e);
      lastCutoutError = (e && e.message) || String(e);
    }
  }
  return null;
}

// ---------- reading text from a picture (OCR, Telugu + English) ----------
const TESS_LIB = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
const TESS_DATA = {
  eng: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int',
  tel: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/tel/4.0.0_best_int',
};
function loadTesseract() {
  return new Promise((res, rej) => {
    if (window.Tesseract) return res();
    const s = document.createElement('script');
    s.src = TESS_LIB;
    s.onload = () => res();
    s.onerror = () => rej(new Error('the text reader could not be downloaded'));
    document.head.appendChild(s);
  });
}
// Reads the picture with the Telugu and English models. Uses the Telugu result when it has Telugu letters.
async function readTextFromImage(file) {
  await loadTesseract();
  const results = {};
  for (const lang of ['tel', 'eng']) {
    const worker = await Tesseract.createWorker(lang, 1, { langPath: TESS_DATA[lang] });
    try {
      const { data } = await worker.recognize(file);
      results[lang] = data.text || '';
    } finally {
      await worker.terminate();
    }
  }
  const text = hasTelugu(results.tel) ? results.tel : results.eng;
  return text.split(/\r?\n/).map(s => s.trim()).filter(Boolean).join('\n');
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
// Re-save each photo as a standard JPEG, so any phone's format (e.g. iPhone HEIC) can be drawn on posters
async function normalizeImage(file) {
  const { img, url } = await loadImage(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((res, rej) =>
      c.toBlob(b => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.92));
  } finally {
    URL.revokeObjectURL(url);
  }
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

// Picks the text colour and backing panel from the actual picture behind the text.
// It tests white, near-black, and two tints of the picture's own colour, and keeps the one with the most contrast.
function textStyle(ctx, x, y, w, h) {
  const data = ctx.getImageData(Math.max(0, Math.floor(x)), Math.max(0, Math.floor(y)),
    Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h))).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < data.length; i += 4 * 37) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n++; }
  r /= n; g /= n; b /= n;
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const lumOf = c => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const bgLum = lumOf([r, g, b]);
  const lightTint = [r + (255 - r) * 0.8, g + (255 - g) * 0.8, b + (255 - b) * 0.8];
  const darkTint = [r * 0.2, g * 0.2, b * 0.2];
  const candidates = [[255, 255, 255], [20, 22, 31], lightTint, darkTint];
  let best = candidates[0], bestRatio = 0;
  for (const c of candidates) {
    const cl = lumOf(c);
    const ratio = (Math.max(cl, bgLum) + 0.05) / (Math.min(cl, bgLum) + 0.05);
    if (ratio > bestRatio) { bestRatio = ratio; best = c; }
  }
  const textIsLight = (best[0] + best[1] + best[2]) / 3 > 128;
  const panelColour = textIsLight ? darkTint : lightTint;
  const panelAlpha = textIsLight ? 0.45 : 0.6;
  return {
    text: `rgb(${best.map(v => Math.round(v)).join(',')})`,
    panel: `rgba(${panelColour.map(v => Math.round(v)).join(',')},${panelAlpha})`,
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

// Small credit line, required by the photo licence
function drawCredit(ctx, text) {
  ctx.save();
  let size = 22;
  ctx.font = `400 ${size}px sans-serif`;
  while (ctx.measureText(text).width > W - 2 * PAD && size > 12) {
    size -= 1;
    ctx.font = `400 ${size}px sans-serif`;
  }
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 6;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, W / 2, H - 28);
  ctx.restore();
}

// ---------- poster layout ----------
// Photo box on one side (top or bottom, left or right), name under it, quote in the rest of the space.
function geometry(pos, hasPhoto, nameAbove, scale = 1, shape = 'rounded') {
  if (!hasPhoto) {
    return {
      photo: null,
      quote: { x: PAD, y: PAD + 80, w: W - 2 * PAD, h: H - 2 * PAD - 260 },
      caption: { x: PAD, y: H - PAD - 70, w: W - 2 * PAD, h: 60 },
    };
  }
  const pw = Math.round(440 * scale);
  const ph = shape === 'rounded' ? Math.round(500 * scale) : pw;
  const cap = 90;
  const top = pos.startsWith('top');
  const left = pos.endsWith('left');
  const centre = pos.endsWith('center');
  const px = centre ? (W - pw) / 2 : left ? PAD : W - PAD - pw;
  const blockH = cap + ph;
  const blockY = top ? PAD : H - PAD - blockH;
  const quoteY = top ? blockY + blockH + 50 : PAD;
  const quoteH = top ? H - PAD - quoteY : blockY - 50 - PAD;
  const py = nameAbove ? blockY + cap : blockY;
  const capY = nameAbove ? blockY : blockY + ph + 10;
  return {
    photo: { x: px, y: py, w: pw, h: ph },
    caption: { x: px, y: capY, w: pw, h: cap - 10 },
    quote: { x: PAD, y: quoteY, w: W - 2 * PAD, h: quoteH },
  };
}

// Frame outline for the chosen shape: rounded rectangle, square or circle
function shapePath(ctx, shape, box) {
  if (shape === 'circle') {
    ctx.beginPath();
    ctx.arc(box.x + box.w / 2, box.y + box.h / 2, Math.min(box.w, box.h) / 2, 0, Math.PI * 2);
    return;
  }
  roundRect(ctx, box.x, box.y, box.w, box.h, shape === 'square' ? 24 : 36);
}

function drawPhoto(ctx, img, box, cutout, shape) {
  const path = () => shapePath(ctx, shape, box);
  if (cutout) {
    containDraw(ctx, img, box.x, box.y, box.w, box.h);
    return;
  }
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 12;
  path();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
  ctx.save();
  path();
  ctx.clip();
  coverDraw(ctx, img, box.x, box.y, box.w, box.h);
  ctx.restore();
  ctx.save();
  path();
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
  if (d.bg) {
    try {
      const bgImg = await loadImage(d.bg.blob);
      coverDraw(ctx, bgImg.img, 0, 0, W, H);
      URL.revokeObjectURL(bgImg.url);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(0, 0, W, H);
    } catch (e) {
      drawScene(ctx, d.mood, d.palette[0], d.palette[1], d.seed);
    }
  } else {
    drawScene(ctx, d.mood, d.palette[0], d.palette[1], d.seed);
  }

  let photo = null;
  if (d.imgBlob) {
    try { photo = await loadImage(d.imgBlob); } catch (e) { photo = null; }
  }
  const shape = d.style === 'cutout' ? 'rounded' : (d.shape || 'rounded');
  const geo = geometry(d.pos, !!photo, d.nameAbove, d.scale || 1, shape);
  if (photo) {
    drawPhoto(ctx, photo.img, geo.photo, d.style === 'cutout', shape);
    URL.revokeObjectURL(photo.url);
  }

  // Quote: panel + text colour chosen from the background behind it
  const q = geo.quote;
  const qc = textStyle(ctx, q.x, q.y, q.w, q.h);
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
    const nc = textStyle(ctx, cap.x, cap.y, cap.w, cap.h);
    ctx.font = fontStr(d.nameFont, 46);
    ctx.fillStyle = nc.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.name, cap.x + cap.w / 2, cap.y + cap.h / 2);
  }

  if (d.bg && d.bg.credit) drawCredit(ctx, d.bg.credit);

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
    style: layout === 'cutout' ? 'cutout' : 'frame',
    origBlob: photo ? photo.blob : null,
    photoId: photo ? photo.id : null,
    shape: 'rounded',
    scale: 1,
    seed: Math.floor(Math.random() * 1e9),
    pos: pick(POSITIONS),
    palette: pick(PALETTES),
    font,
    nameLang,
    nameFont: nameLang === lang ? font : pick(FONTS[nameLang]),
  };
}

// Words from the quote used to search for a matching picture (English only; Telugu uses the mood search)
const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'you', 'your', 'that', 'this', 'what', 'when', 'will',
  'have', 'from', 'they', 'them', 'are', 'was', 'not', 'but', 'all', 'can', 'who', 'our', 'its', 'his', 'her',
  'into', 'than', 'then', 'just', 'only', 'every', 'each', 'be', 'been', 'being', 'let', 'make', 'makes', 'made',
  'does', 'did', 'also', 'more', 'most', 'some', 'there', 'where', 'which', 'would', 'should', 'could', 'about']);
function quoteKeywords(text) {
  const words = (text || '').toLowerCase().match(/[a-z]+/g) || [];
  const out = [];
  for (const w of words) {
    if (w.length > 3 && !STOP_WORDS.has(w) && !out.includes(w)) out.push(w);
  }
  return out.slice(0, 3);
}
// Skip pictures that are likely to show people
const PEOPLE_WORDS = /\b(portrait|person|people|man|woman|girl|boy|child|children|face|selfie|wedding|family|team|crowd|actor|singer|politician)\b/i;

// ---------- free background photos (Wikimedia Commons, free licences only) ----------
const stripHtml = s => String(s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

async function fetchCommonsBackground(query, mood, keywords = []) {
  const q = query;
  const api = 'https://commons.wikimedia.org/w/api.php?action=query&generator=search' +
    '&gsrnamespace=6&gsrlimit=20&prop=imageinfo&iiprop=url|mime|extmetadata' +
    '&iiurlwidth=1280&format=json&origin=*&gsrsearch=' + encodeURIComponent(q);
  const data = await (await fetch(api)).json();
  const pages = Object.values((data.query && data.query.pages) || {})
    .filter(p => p.imageinfo && p.imageinfo[0] && p.imageinfo[0].mime === 'image/jpeg' && p.imageinfo[0].thumburl);
  // Only images whose licence allows free use with credit (CC0, public domain, CC BY, CC BY-SA)
  const ok = pages.filter(p => {
    const lic = (p.imageinfo[0].extmetadata || {}).LicenseShortName;
    return lic && /^(CC0|Public domain|CC BY)/i.test(lic.value) && !PEOPLE_WORDS.test(p.title || '');
  });
  if (!ok.length) return null;
  const info = pick(ok).imageinfo[0];
  const meta = info.extmetadata;
  const lic = meta.LicenseShortName.value;
  const artist = stripHtml(meta.Artist && meta.Artist.value) || 'Unknown';
  const blob = await (await fetch(info.thumburl)).blob();
  return { blob, mood, keywords, used: false, credit: `Photo: ${artist} · ${lic} · Wikimedia Commons` };
}

// Returns an unused background for this mood. Fetches a new one when online; uses saved ones offline.
async function getBackground(quoteText, mood) {
  const kw = quoteKeywords(quoteText);
  // Online: find a picture of the quote's own words first, then a picture for its mood
  if (navigator.onLine !== false) {
    const attempts = [];
    if (kw.length) attempts.push(() => fetchCommonsBackground(kw.join(' ') + ' landscape', mood, kw));
    attempts.push(() => fetchCommonsBackground(pick(SEARCH_TERMS[mood] || SEARCH_TERMS.abstract), mood, []));
    for (const attempt of attempts) {
      try {
        const fresh = await attempt();
        if (fresh) {
          fresh.used = true;
          await put('backgrounds', fresh);
          // Save one spare picture for this mood, so offline posters still have a photo
          fetchCommonsBackground(pick(SEARCH_TERMS[mood] || SEARCH_TERMS.abstract), mood, [])
            .then(s => s && put('backgrounds', s)).catch(() => {});
          await pruneBackgrounds();
          return fresh;
        }
      } catch (e) {
        console.warn('Background search failed', e);
      }
    }
  }
  // Offline or search failed: a saved picture, preferring one whose words match the quote
  const saved = (await getAll('backgrounds')).filter(b => !b.used);
  const matched = saved.filter(b => (b.keywords || []).some(k => kw.includes(k)));
  const pool = matched.length ? matched : saved.filter(b => b.mood === mood);
  if (!pool.length) return null;
  const bg = pick(pool);
  bg.used = true;
  await put('backgrounds', bg);
  return bg;
}

async function pruneBackgrounds(max = 60) {
  const all = await getAll('backgrounds');
  if (all.length <= max) return;
  const usedOld = all.filter(b => b.used).sort((a, b) => a.id - b.id);
  for (const b of usedOld.slice(0, all.length - max)) await removeRec('backgrounds', b.id);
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

  const design = buildDesign(quote, name ? name.name : '', photo);
  design.bg = await getBackground(design.text, design.mood);
  const photoPos = await getMeta('photoPos', 'random');
  if (photoPos !== 'random') design.pos = photoPos;
  design.nameAbove = (await getMeta('nameSpot', 'below')) === 'above';
  design.shape = await getMeta('photoShape', 'rounded');
  design.scale = Number(await getMeta('photoSize', 1));
  return design;
}

// ---------- UI ----------
let current = null;
let lastBlob = null;

async function showPoster() {
  lastBlob = await renderPoster(current);
  $('previewImg').src = URL.createObjectURL(lastBlob);
  $('preview').classList.remove('hidden');
  $('layoutBar').classList.toggle('hidden', !current.origBlob);
  $('sizeSlider').value = String(Math.round(current.scale * 100));
  $('sizeLabel').textContent = Math.round(current.scale * 100) + '%';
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
  const allPhotos = await getAll('photos');
  if (!d.imgBlob) {
    $('msg').textContent = allPhotos.length
      ? 'No unused photo is left, so this poster has no photo. Add photos, or reset in Settings.'
      : 'No photo added yet, so this poster has no photo.';
  }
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

// Move the photo to a corner, or change where the name sits, for the poster on screen
async function applyLayout(change) {
  if (!current) return;
  Object.assign(current, change);
  await showPoster();
}
document.querySelectorAll('[data-pos]').forEach(b => { b.onclick = () => applyLayout({ pos: b.dataset.pos }); });
document.querySelectorAll('[data-name]').forEach(b => { b.onclick = () => applyLayout({ nameAbove: b.dataset.name === 'above' }); });
document.querySelectorAll('[data-shape]').forEach(b => {
  b.onclick = () => current && applyLayout({ style: 'frame', imgBlob: current.origBlob, shape: b.dataset.shape });
});
document.querySelectorAll('[data-size]').forEach(b => {
  b.onclick = () => {
    if (!current) return;
    const step = b.dataset.size === 'bigger' ? 0.1 : -0.1;
    applyLayout({ scale: Math.min(1.3, Math.max(0.4, Math.round((current.scale + step) * 100) / 100)) });
  };
});
$('sizeSlider').onchange = () => current && applyLayout({ scale: Number($('sizeSlider').value) / 100 });
// AI background removal for the photo on screen (saved with the photo, so it is done once)
$('cutoutBtn').onclick = async () => {
  if (!current || !current.photoId) return;
  const rec = await reqP((await store('photos')).get(current.photoId));
  if (!rec) return;
  if (!rec.cutout) {
    $('msg').textContent = 'Removing background… (first time may take a minute)';
    rec.cutout = await tryCutout(rec.blob);
    $('msg').textContent = '';
    if (rec.cutout) await put('photos', rec);
  }
  if (!rec.cutout) {
    $('msg').textContent = 'Background removal failed: ' + (lastCutoutError || 'unknown error') + '. Connect to the internet and try again.';
    return;
  }
  await applyLayout({ style: 'cutout', imgBlob: rec.cutout });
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
    let blob;
    try {
      blob = await normalizeImage(file);
    } catch (e) {
      $('photoStatus').textContent = `Photo ${i + 1} could not be read. Try a JPG or PNG copy of it.`;
      continue;
    }
    const rec = { blob, mode, used: false, cutout: null };
    if (mode === 'cutout') rec.cutout = await tryCutout(blob);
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

// Quotes from a picture: reads the text into the box so you can check it before adding
$('quoteImage').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  $('ocrStatus').textContent = 'Reading text from the picture… (first time needs internet)';
  try {
    $('quoteText').value = await readTextFromImage(file);
    $('ocrStatus').textContent = 'Text read. Check it and correct any mistakes, then tap Add quotes.';
  } catch (err) {
    $('ocrStatus').textContent = 'Could not read the picture: ' + (err.message || 'unknown error') + '. Try again when connected to the internet.';
  }
  e.target.value = '';
};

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
  await resetUsed('backgrounds');
  refreshStats();
  renderAll();
  alert('All items are available again.');
};
$('defaultPos').onchange = e => setMeta('photoPos', e.target.value);
$('nameSpot').onchange = e => setMeta('nameSpot', e.target.value);
$('photoShape').onchange = e => setMeta('photoShape', e.target.value);
$('photoSize').onchange = e => setMeta('photoSize', e.target.value);
$('clearAll').onclick = async () => {
  if (!confirm('Delete all photos, quotes and names from this phone? This cannot be undone.')) return;
  for (const s of ['photos', 'quotes', 'names', 'backgrounds']) await clearStore(s);
  current = null;
  $('preview').classList.add('hidden');
  refreshStats();
  renderAll();
};

async function renderSettings() {
  $('reminderTime').value = await getMeta('reminderTime', '08:00');
  $('defaultPos').value = await getMeta('photoPos', 'random');
  $('nameSpot').value = await getMeta('nameSpot', 'below');
  $('photoShape').value = await getMeta('photoShape', 'rounded');
  $('photoSize').value = String(await getMeta('photoSize', 1));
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
