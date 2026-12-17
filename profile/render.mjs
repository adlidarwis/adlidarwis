// Draws every profile card twice (light and dark) into profile/cards/ and writes README.md.
// Everything comes from profile/config.json and, when it exists, profile/data/github.json.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CARDS = path.join(HERE, 'cards');
const config = JSON.parse(await readFile(path.join(HERE, 'config.json'), 'utf8'));
const DATA_FILE = path.join(HERE, 'data', 'github.json');
const fetched = existsSync(DATA_FILE) ? JSON.parse(await readFile(DATA_FILE, 'utf8')) : null;
const SAMPLE = !fetched;
const data = fetched ?? sampleData();
const USER = config.username;

// ---------- small helpers ----------
const f = (n) => String(Math.round(n * 10) / 10);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const cw = (size) => size * 0.6; // JetBrains Mono advance width
const fmtDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const num = (n) => n.toLocaleString('en-US');

function rng(seed) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function luminance(hex) {
  const c = hex.replace('#', '');
  const ch = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

function wrap(str, max) {
  const lines = [];
  let line = '';
  for (const word of String(str).split(/\s+/)) {
    if (!line) line = word;
    else if ((line + ' ' + word).length <= max) line += ' ' + word;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}
const trunc = (s, max) => (s.length > max ? s.slice(0, max - 1) + '…' : s);

function theme(mode) {
  const c = config.colors[mode];
  return { mode, ...c, accent: c.squares[3], lit: mode === 'dark' ? c.squares[4] : c.squares[3] };
}

// ---------- font (JetBrains Mono, cut down to the letters each card uses) ----------
const FONT_DIR = path.join(ROOT, 'node_modules', '@fontsource', 'jetbrains-mono', 'files');
const FONT_SRC = {
  400: await readFile(path.join(FONT_DIR, 'jetbrains-mono-latin-400-normal.woff2')),
  700: await readFile(path.join(FONT_DIR, 'jetbrains-mono-latin-700-normal.woff2')),
};
const fontCache = new Map();
async function fontFace(weight, chars) {
  const text = [...chars].sort().join('');
  const key = `${weight}|${text}`;
  if (!fontCache.has(key)) {
    const buf = await subsetFont(FONT_SRC[weight], text, { targetFormat: 'woff2' });
    fontCache.set(key, `@font-face{font-family:JBM;font-weight:${weight};src:url(data:font/woff2;base64,${buf.toString('base64')}) format('woff2')}`);
  }
  return fontCache.get(key);
}

// ---------- icons ----------
const ICONS = Object.fromEntries(Object.values(simpleIcons).filter((i) => i && i.slug && i.path).map((i) => [i.slug, i]));
const LINE_ICONS = {
  java: { color: '#E76F00', d: 'M5 10h11v4a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 11.5h1.5a2.5 2.5 0 0 1 0 5H15.5M8 2.5c-1 1.5 1 2.5 0 4.5M11 2.5c-1 1.5 1 2.5 0 4.5M14 2.5c-1 1.5 1 2.5 0 4.5M4 22h14' },
  linkedin: { color: '#0A66C2', d: 'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM8 10v7M8 7v.01M12 17v-7M12 13.5a3 3 0 0 1 6 0V17' },
  email: { color: null, d: 'M3 6h18v12H3zM3 7l9 6 9-6' },
  link: { color: null, d: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1' },
  box: { color: null, d: 'M4 4h16v16H4z' },
};
function icon(slug, x, y, size, t, bg) {
  const s = (size / 24).toFixed(3);
  const tr = `translate(${f(x)} ${f(y)}) scale(${s})`;
  const si = ICONS[slug];
  const pick = (color) => (color && contrast(color, bg) >= 1.9 ? color : t.text);
  if (si) return `<path transform="${tr}" d="${si.path}" fill="${pick('#' + si.hex)}"/>`;
  const li = LINE_ICONS[slug] ?? LINE_ICONS.box;
  return `<path transform="${tr}" d="${li.d}" fill="none" stroke="${pick(li.color ?? t.accent)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
}
const ARROW = 'M7 17L17 7M9 7h8v8';

// Language colours for the project cards (GitHub's own colours).
const LANG_COLORS = {
  Kotlin: '#A97BFF', Java: '#B07219', HTML: '#E34C26', CSS: '#663399', JavaScript: '#F1E05A', TypeScript: '#3178C6',
  Go: '#00ADD8', Python: '#3572A5', PHP: '#4F5D95', Dart: '#00B4AB', 'C++': '#F34B7D', Swift: '#F05138', Vue: '#41B883',
};

// ---------- 5x7 pixel font for the name ----------
const PIXEL = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '10001', '11001', '10101', '10011', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '-': ['000', '000', '000', '111', '000', '000', '000'],
  '.': ['00', '00', '00', '00', '00', '11', '11'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  ' ': ['000', '000', '000', '000', '000', '000', '000'],
};

// ---------- animation ----------
// Every card loops: build, hold, clear, build again. An element enters at `at` (seconds) and
// leaves at `until`; the finished card is always the resting state (no animation = finished card).
function keyframes(name, type, hold, T, x) {
  const P = (s) => `${((clamp(s, 0, T) / T) * 100).toFixed(2)}%`;
  const OUT = 0.3;
  const end = Math.min(hold + OUT, T - 0.05);
  const holdE = Math.min(hold, end - 0.05);
  const k = (frames) => `@keyframes ${name}{${frames.map(([t, css]) => `${typeof t === 'string' ? t : P(t)}{${css}}`).join('')}}`;
  switch (type) {
    case 'pop': {
      const IN = 0.38, hid = 'opacity:0;transform:scale(.2)';
      return k([['0%', hid], [IN * 0.6, 'opacity:1;transform:scale(1.15)'], [IN, 'opacity:1;transform:scale(1)'], [holdE, 'opacity:1;transform:scale(1)'], [end, hid], ['100%', hid]]);
    }
    case 'lit': {
      const IN = 0.38, hid = 'opacity:0;transform:scale(.2)', b = x.bump;
      return k([['0%', hid], [IN * 0.6, 'opacity:1;transform:scale(1.15)'], [IN, 'opacity:1;transform:scale(1)'], [b, 'opacity:1;transform:scale(1)'], [b + 0.15, 'opacity:1;transform:scale(1.35)'], [b + 0.4, 'opacity:1;transform:scale(1)'], [holdE, 'opacity:1;transform:scale(1)'], [end, hid], ['100%', hid]]);
    }
    case 'ofade': {
      const IN = 0.38, hid = 'opacity:0;transform:scale(.2)';
      const fadeEnd = Math.min(hold + 0.45, T - 0.1);
      return k([['0%', hid], [IN * 0.6, 'opacity:1;transform:scale(1.15)'], [IN, 'opacity:1;transform:scale(1)'], [hold, 'opacity:1;transform:scale(1)'], [fadeEnd, 'opacity:0;transform:scale(1)'], ['100%', 'opacity:0;transform:scale(1)']]);
    }
    case 'fade': {
      const IN = 0.5;
      return k([['0%', 'opacity:0;transform:translateY(8px)'], [IN, 'opacity:1;transform:translateY(0)'], [holdE, 'opacity:1;transform:translateY(0)'], [end, 'opacity:0;transform:translateY(-6px)'], ['100%', 'opacity:0;transform:translateY(-6px)']]);
    }
    case 'slide': {
      const IN = 0.45;
      return k([['0%', 'opacity:0;transform:translateX(-18px)'], [IN, 'opacity:1;transform:translateX(0)'], [holdE, 'opacity:1;transform:translateX(0)'], [end, 'opacity:0;transform:translateX(0)'], ['100%', 'opacity:0;transform:translateX(0)']]);
    }
    case 'flip': {
      const IN = 0.5, hid = 'opacity:0;transform:scaleX(0)';
      return k([['0%', hid], [IN * 0.7, 'opacity:1;transform:scaleX(1.06)'], [IN, 'opacity:1;transform:scaleX(1)'], [holdE, 'opacity:1;transform:scaleX(1)'], [end, hid], ['100%', hid]]);
    }
    case 'drop': {
      const IN = 0.5;
      return k([['0%', 'opacity:0;transform:translateY(-90px)'], [IN * 0.75, 'opacity:1;transform:translateY(3px)'], [IN, 'opacity:1;transform:translateY(0)'], [holdE, 'opacity:1;transform:translateY(0)'], [end, 'opacity:0;transform:translateY(8px)'], ['100%', 'opacity:0;transform:translateY(8px)']]);
    }
    case 'sweep':
      return k([['0%', 'opacity:0;transform:translateX(0)'], [0.15, 'opacity:1'], [x.dur - 0.15, 'opacity:1'], [x.dur, `opacity:0;transform:translateX(${x.dx}px)`], ['100%', `opacity:0;transform:translateX(${x.dx}px)`]]);
    case 'draw':
      return k([['0%', `opacity:1;stroke-dashoffset:${x.L}`], [x.dur, 'opacity:1;stroke-dashoffset:0'], [holdE, 'opacity:1;stroke-dashoffset:0'], [end, 'opacity:0;stroke-dashoffset:0'], ['100%', `opacity:0;stroke-dashoffset:${x.L}`]]);
    case 'type':
      return k([['0%', `opacity:1;transform:translateX(0);animation-timing-function:steps(${x.n},end)`], [x.dur, `opacity:1;transform:translateX(${x.dx}px)`], [holdE, `opacity:1;transform:translateX(${x.dx}px)`], [holdE + 0.02, 'opacity:1;transform:translateX(0)'], ['100%', 'opacity:1;transform:translateX(0)']]);
    default:
      throw new Error(`Unknown animation ${type}`);
  }
}

class Card {
  constructor(id, w, h, t, T = 12) {
    Object.assign(this, { id, w, h, t, T });
    this.body = [];
    this.defs = [];
    this.css = [];
    this.chars = { 400: new Set(), 700: new Set() };
    this.kf = new Map();
    this.delays = new Map();
    this.clearStart = T - 1.4;
    this.alt = id;
  }
  add(...s) {
    this.body.push(...s);
  }
  // When an element leaves: the clear ripples across the card in build order (frac 0..1).
  clear(frac = 0) {
    return this.clearStart + clamp(frac, 0, 1) * 0.6;
  }
  anim(type, at, until, extra = {}) {
    at = Math.max(0, at);
    const hold = Math.round(Math.max(0.6, until - at) * 10) / 10;
    const ex = Object.values(extra).map((v) => Math.round(v * 10)).join('_');
    const key = `${type}${ex ? ex + '_' : ''}${Math.round(hold * 10)}`;
    if (!this.kf.has(key)) this.kf.set(key, keyframes(key, type, hold, this.T, extra));
    const dq = Math.round(at * 50) / 50;
    const dk = `d${Math.round(dq * 50)}`;
    this.delays.set(dk, dq);
    return `${key} ${dk}`;
  }
  text(x, y, str, o = {}) {
    const { size = 20, weight = 400, fill = this.t.text, anchor, cls } = o;
    str = String(str);
    for (const ch of str) this.chars[weight].add(ch);
    return `<text x="${f(x)}" y="${f(y)}" font-size="${size}"${weight !== 400 ? ` font-weight="${weight}"` : ''} fill="${fill}"${anchor ? ` text-anchor="${anchor}"` : ''}${cls ? ` class="${cls}"` : ''}>${esc(str)}</text>`;
  }
  frame() {
    return `<rect x="1" y="1" width="${this.w - 2}" height="${this.h - 2}" rx="18" fill="${this.t.card}" stroke="${this.t.border}" stroke-width="2"/>`;
  }
  label(title, sub, x = 40, y = 56, at = 0.05) {
    const t = this.t;
    let s = `<rect x="${x}" y="${y - 15}" width="16" height="16" rx="3" fill="${t.accent}" class="${this.anim('pop', at, this.clear(0))}"/>`;
    s += this.text(x + 28, y, title, { size: 22, weight: 700, cls: this.anim('fade', at + 0.05, this.clear(0)) });
    if (sub) s += this.text(x + 28 + (title.length + 1) * cw(22), y, sub, { size: 20, fill: t.muted, cls: this.anim('fade', at + 0.15, this.clear(0.02)) });
    return s;
  }
  sampleBadge() {
    if (!SAMPLE) return '';
    const label = 'Sample data', w = label.length * cw(16) + 26, x = this.w - 32 - w, y = 34;
    return `<rect x="${f(x)}" y="${y}" width="${f(w)}" height="28" rx="14" fill="none" stroke="${this.t.accent}" stroke-width="1.5"/>` + this.text(x + w / 2, y + 19.5, label, { size: 16, fill: this.t.accent, anchor: 'middle' });
  }
  async svg() {
    const style = [];
    for (const w of [400, 700]) if (this.chars[w].size) style.push(await fontFace(w, this.chars[w]));
    style.push('text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}');
    style.push(...this.css);
    for (const k of this.kf.keys()) style.push(`.${k}{transform-box:fill-box;transform-origin:50% 50%;animation:${k} ${this.T}s cubic-bezier(.2,.7,.3,1) infinite backwards}`);
    for (const [k, v] of [...this.delays].sort((a, b) => a[1] - b[1])) style.push(`.${k}{animation-delay:${v}s}`);
    style.push(...this.kf.values());
    style.push('@media (prefers-reduced-motion:reduce){*{animation:none!important}}');
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-label="${esc(this.alt)}">\n` +
      `<style><![CDATA[\n${style.join('\n')}\n]]></style>\n` +
      (this.defs.length ? `<defs>${this.defs.join('')}</defs>\n` : '') +
      this.body.join('\n') +
      '\n</svg>\n'
    );
  }
}

// ---------- photo -> 40x40 grid ----------
async function faceGrid() {
  const N = clamp(Math.round(config.photo?.grid ?? 40), 16, 64);
  const p = config.photo ?? {};
  // source "github": use the profile picture fetch.mjs downloaded; otherwise (or if it is missing) the file in profile/.
  const fromGithub = path.join(HERE, 'data', 'avatar');
  const file = (p.source ?? 'github') === 'github' && existsSync(fromGithub) ? fromGithub : path.join(HERE, p.file ?? 'avatar.jpg');
  if (!existsSync(file)) {
    console.warn(`No photo at ${file}: the header shows an empty grid.`);
    const empty = Array.from({ length: N }, () => Array(N).fill(-1));
    return { light: empty, dark: empty };
  }
  const img = sharp(file).rotate();
  const { width: W, height: H } = await sharp(await img.toBuffer()).metadata();
  const crop = p.crop ?? { x: 0, y: 0, size: 1 };
  const size = Math.round(clamp(crop.size, 0.05, 1) * Math.min(W, H));
  const left = clamp(Math.round(crop.x * W), 0, W - size);
  const top = clamp(Math.round(crop.y * H), 0, H - size);
  // Local contrast (CLAHE) on a larger copy first, so eyes, glasses and hair edges survive the shrink to 40x40.
  let mid = sharp(file).rotate().extract({ left, top, width: size, height: size }).greyscale().resize(200, 200);
  if (p.localContrast !== false) mid = mid.clahe({ width: 50, height: 50, maxSlope: 3 });
  const { data: px, info } = await sharp(await mid.png().toBuffer())
    .resize(N, N, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const m = p.mask ?? { type: 'none' };
  const inside = (i, j) => {
    if (m.type !== 'ellipse') return true;
    const u = (j + 0.5) / N, v = (i + 0.5) / N;
    return ((u - m.cx) / m.rx) ** 2 + ((v - m.cy) / m.ry) ** 2 <= 1;
  };
  // Brightness range. Light mode draws the dark parts (hair, glasses), so it uses the whole photo.
  // Dark mode draws the bright parts (skin), so with a vignette it takes the range from the middle
  // (the person), not from a bright background at the edges.
  const core = (i, j) => {
    if (!p.vignette || m.type !== 'ellipse') return inside(i, j);
    const r = Math.hypot(((j + 0.5) / N - m.cx) / m.rx, ((i + 0.5) / N - m.cy) / m.ry);
    return r <= 1 - p.vignette;
  };
  const grid = (use) => {
    const vals = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (use(i, j)) vals.push(px[(i * N + j) * info.channels]);
    vals.sort((a, b) => a - b);
    const lo = vals[Math.floor(vals.length * 0.04)] ?? 0;
    const hi = vals[Math.floor(vals.length * 0.96)] ?? 255;
    const g = p.gamma ?? 1;
    return Array.from({ length: N }, (_, i) =>
      Array.from({ length: N }, (_, j) => (inside(i, j) ? clamp((px[(i * N + j) * info.channels] - lo) / Math.max(1, hi - lo), 0, 1) ** g : -1)),
    );
  };
  return { light: grid(inside), dark: grid(core) };
}
const FACE = await faceGrid();

// ---------- cards ----------
function header(t) {
  const c = new Card('header', 1280, 420, t, 12);
  c.alt = `${config.fullName ?? config.name}: ${config.role}, ${config.location}`;
  c.add(c.frame());

  // Photo as a 40x40 grid of squares.
  const N = FACE.light.length, pitch = 344 / N, cell = pitch * 0.84, fx = 38, fy = 38;
  const rf = rng(`face:${USER}`);
  // Vignette: squares near the edge of the mask fade toward the lightest shade, so a busy background
  // doesn't compete with the person in the middle. 0 turns it off.
  const vig = config.photo?.vignette ?? 0;
  const m = config.photo?.mask ?? {};
  const fade = (i, j) => {
    if (!vig || m.type !== 'ellipse') return 1;
    const r = Math.hypot(((j + 0.5) / N - m.cx) / m.rx, ((i + 0.5) / N - m.cy) / m.ry);
    return clamp((1 - r) / vig, 0, 1);
  };
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const v = FACE[t.mode][i][j];
      const fill = v < 0 ? t.squares[0] : t.face[Math.min(6, Math.floor((t.mode === 'dark' ? v : 1 - v) * fade(i, j) * 7))];
      const dist = Math.hypot(i - (N - 1) / 2, j - (N - 1) / 2) / (N * 0.69);
      const at = 0.1 + dist * 1.2 + rf() * 0.18;
      c.add(`<rect x="${f(fx + j * pitch)}" y="${f(fy + i * pitch)}" width="${f(cell)}" height="${f(cell)}" rx="${f(cell * 0.22)}" fill="${fill}" class="${c.anim('pop', at, c.clear(dist))}"/>`);
    }
  }

  // Name on a contribution-graph grid.
  const gx0 = 430, gw = 810, gh = 218;
  c.add(c.label(USER, '/ README.md', gx0, 70, 0.1));
  const glyphs = [...String(config.name).toUpperCase().slice(0, 8)].map((ch) => PIXEL[ch] ?? PIXEL[' ']);
  const fontCols = glyphs.reduce((s, g) => s + g[0].length, 0) + Math.max(0, glyphs.length - 1);
  // Pick the letter size (1 or 2 squares per font pixel) that draws the name biggest; the grid is
  // at least 52 columns wide, like a year of contributions, and widens for longer names.
  const layout = (s) => {
    const cols = Math.max(52, fontCols * s + 2);
    const pitch = Math.min(gw / cols, gh / (7 * s));
    return { s, cols, pitch, size: pitch * s };
  };
  const best = [layout(2), layout(1)].sort((p, q) => q.size - p.size)[0];
  const scale = best.s, COLS = best.cols, ROWS = 7 * scale;
  const pitchN = best.pitch, cellN = pitchN * 0.8;
  const gw2 = COLS * pitchN;
  const gy0 = 92 + (gh - ROWS * pitchN) / 2;
  const offset = Math.floor((COLS - fontCols * scale) / 2);
  const colMap = []; // font column -> [glyph, column in glyph] or null for gaps
  glyphs.forEach((g, gi) => {
    for (let k = 0; k < g[0].length; k++) colMap.push([g, k]);
    if (gi < glyphs.length - 1) colMap.push(null);
  });
  const isOn = (r, col) => {
    const fc = Math.floor((col - offset) / scale);
    if (fc < 0 || fc >= colMap.length || !colMap[fc]) return false;
    const [g, k] = colMap[fc];
    return g[Math.floor(r / scale)][k] === '1';
  };
  const rn = rng(`name:${USER}`);
  const K = 2.0; // seconds the random graph shows before the name lights up
  const clip = [];
  let last = 0;
  for (let col = 0; col < COLS; col++) {
    for (let r = 0; r < ROWS; r++) {
      const x = gx0 + col * pitchN, y = gy0 + r * pitchN;
      const on = isOn(r, col);
      const q = rn();
      const lvl = q < 0.42 ? 0 : q < 0.66 ? 1 : q < 0.82 ? 2 : q < 0.94 ? 3 : 4;
      const at = 0.15 + (col / COLS) * 1.15 + rn() * 0.25;
      last = Math.max(last, at + K);
      const rect = `x="${f(x)}" y="${f(y)}" width="${f(cellN)}" height="${f(cellN)}" rx="${f(cellN * 0.2)}"`;
      const until = c.clear(col / COLS);
      c.add(`<rect ${rect} fill="${on ? t.lit : t.squares[0]}" class="${on ? c.anim('lit', at, until, { bump: K }) : c.anim('pop', at, until)}"/>`);
      c.add(`<rect ${rect} fill="${t.squares[lvl]}" opacity="0" class="${c.anim('ofade', at, at + K)}"/>`);
      if (on) clip.push(`<rect ${rect}/>`);
    }
  }
  // Soft light sweeping across the name.
  const sw = 180, tSweep = last + 0.4;
  c.defs.push(
    `<linearGradient id="sw" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="${t.mode === 'dark' ? 0.7 : 0.55}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`,
    `<clipPath id="nc">${clip.join('')}</clipPath>`,
  );
  c.add(`<g clip-path="url(#nc)"><rect x="${gx0 - sw}" y="${f(gy0)}" width="${sw}" height="${f(ROWS * pitchN)}" fill="url(#sw)" opacity="0" class="${c.anim('sweep', tSweep, tSweep + 1.5, { dx: Math.round(gw2 + sw), dur: 1.4 })}"/></g>`);

  c.add(c.text(gx0, 356, config.role, { size: 26, weight: 700, cls: c.anim('fade', 2.4, c.clear(0.5)) }));
  c.add(c.text(gx0, 392, `${config.location} · github.com/${USER}`, { size: 20, fill: t.muted, cls: c.anim('fade', 2.7, c.clear(0.55)) }));
  return c;
}

function about(t) {
  const items = config.about ?? [];
  const n = items.length, rowH = 50, y0 = 112;
  const c = new Card('about', 1280, y0 + (n - 1) * rowH + 52, t, 12);
  c.alt = `About: ${items.map((i) => i.message).join('; ')}`;
  c.add(c.frame(), c.label('about', 'git log --graph'));
  const gx = 58, step = 0.45, start = 0.4;
  if (n > 1) {
    const ya = y0 - 8, yb = y0 + (n - 1) * rowH - 8, L = Math.round(yb - ya);
    c.add(`<path d="M${gx} ${ya}V${yb}" stroke="${t.squares[2]}" stroke-width="3" fill="none" stroke-dasharray="${L}" class="${c.anim('draw', start, c.clear(0), { L, dur: step * (n - 1) + 0.2 })}"/>`);
  }
  items.forEach((it, i) => {
    const y = y0 + i * rowH, at = start + i * step, until = c.clear(i / n);
    const hash = createHash('sha1').update(it.message).digest('hex').slice(0, 7);
    c.add(`<rect x="${gx - 8}" y="${y - 16}" width="16" height="16" rx="3" fill="${i === 0 ? t.accent : t.card}" stroke="${t.accent}" stroke-width="3" class="${c.anim('pop', at, until)}"/>`);
    let x = 92;
    c.add(c.text(x, y, hash, { size: 22, fill: t.muted, cls: c.anim('slide', at + 0.05, until) }));
    x += 8 * cw(22);
    if (i === 0) {
      c.add(c.text(x, y, '(HEAD -> main)', { size: 22, weight: 700, fill: t.accent, cls: c.anim('slide', at + 0.1, until) }));
      x += 15 * cw(22);
    }
    const max = Math.floor((1240 - 120 - x) / cw(22));
    c.add(c.text(x, y, trunc(it.message, max), { size: 22, cls: c.anim('slide', at + 0.12, until) }));
    c.add(c.text(1240, y, it.date, { size: 20, fill: t.muted, anchor: 'end', cls: c.anim('fade', at + 0.2, until) }));
  });
  return c;
}

function stack(t) {
  const items = (config.stack ?? []).slice(0, 16);
  const per = 8, gap = 14, tw = (1280 - 80 - gap * (per - 1)) / per;
  const rows = Math.max(1, Math.ceil(items.length / per));
  const c = new Card('stack', 1280, 84 + rows * tw + (rows - 1) * gap + 36, t, 12);
  c.alt = `Stack: ${items.map((i) => i.name).join(', ')}`;
  c.add(c.frame(), c.label('stack', 'ls ~/tools'));
  items.forEach((it, i) => {
    const x = 40 + (i % per) * (tw + gap), y = 84 + Math.floor(i / per) * (tw + gap);
    const at = 0.3 + i * 0.12;
    const name = trunc(it.name, Math.floor((tw - 12) / cw(17)));
    c.add(
      `<g class="${c.anim('flip', at, c.clear(i / items.length))}">` +
        `<rect x="${f(x)}" y="${f(y)}" width="${f(tw)}" height="${f(tw)}" rx="14" fill="${t.squares[0]}" stroke="${t.border}" stroke-width="1.5"/>` +
        icon(it.icon, x + tw / 2 - 26, y + 24, 52, t, t.squares[0]) +
        c.text(x + tw / 2, y + tw - 22, name, { size: 17, anchor: 'middle' }) +
        '</g>',
    );
  });
  return c;
}

function stats(t) {
  const s = data.stats;
  const metrics = [['commits', s.commits], ['PRs', s.prs], ['issues', s.issues], ['stars', s.stars], ['repos', s.repos]];
  const c = new Card('stats', 630, 420, t, 12);
  c.alt = `Stats: ${s.commits} commits, ${s.prs} pull requests, ${s.issues} issues, ${s.stars} stars, ${s.repos} public repos${SAMPLE ? ' (sample data)' : ''}`;
  c.add(c.frame(), c.label('stats', 'all time'), c.sampleBadge());
  const maxV = Math.max(...metrics.map((m) => m[1]));
  const base = 336, bw = 60, bh = 18, gap = 4, colW = 550 / metrics.length;
  metrics.forEach(([label, v], col) => {
    const cx = 40 + colW * col + colW / 2;
    const n = v > 0 ? Math.max(1, Math.round((10 * Math.log10(v + 1)) / Math.log10(maxV + 1))) : 0;
    const until = c.clear(col / metrics.length);
    for (let k = 0; k < n; k++) {
      const y = base - (k + 1) * (bh + gap);
      const fill = k === n - 1 ? t.accent : t.squares[1 + Math.min(2, Math.floor((k / Math.max(1, n - 1)) * 3))];
      c.add(`<rect x="${f(cx - bw / 2)}" y="${f(y)}" width="${bw}" height="${bh}" rx="3" fill="${fill}" class="${c.anim('drop', 0.3 + col * 0.22 + k * 0.07, until)}"/>`);
    }
    if (n === 0) c.add(`<rect x="${f(cx - bw / 2)}" y="${base - bh - gap}" width="${bw}" height="${bh}" rx="3" fill="${t.squares[0]}" class="${c.anim('drop', 0.3 + col * 0.22, until)}"/>`);
    const top = base - Math.max(1, n) * (bh + gap);
    c.add(c.text(cx, top - 14, num(v), { size: 26, weight: 700, anchor: 'middle', cls: c.anim('fade', 0.4 + col * 0.22 + n * 0.07, until) }));
    c.add(c.text(cx, base + 30, label, { size: 18, fill: t.muted, anchor: 'middle', cls: c.anim('fade', 0.3 + col * 0.22, until) }));
  });
  c.add(c.text(590, 396, 'log scale', { size: 15, fill: t.muted, anchor: 'end' }));
  return c;
}

function languagePercents() {
  const max = config.languages?.max ?? 5;
  const ignore = new Set(config.languages?.ignore ?? []);
  const list = (data.languages ?? []).filter((l) => !ignore.has(l.name) && l.size > 0);
  const total = list.reduce((s, l) => s + l.size, 0);
  if (!total) return [];
  let rows = list.slice(0, max).map((l) => ({ name: l.name, size: l.size }));
  const rest = list.slice(max).reduce((s, l) => s + l.size, 0);
  if (rest > 0) rows.push({ name: 'Other', size: rest });
  // Largest remainder, so the squares add up to exactly 100.
  rows = rows.map((r) => ({ ...r, exact: (r.size / total) * 100 }));
  rows.forEach((r) => (r.pct = Math.floor(r.exact)));
  let left = 100 - rows.reduce((s, r) => s + r.pct, 0);
  [...rows].sort((a, b) => (b.exact - b.pct) - (a.exact - a.pct)).forEach((r) => {
    if (left > 0) {
      r.pct++;
      left--;
    }
  });
  return rows.filter((r) => r.pct > 0);
}

function languages(t) {
  const rows = languagePercents();
  const c = new Card('languages', 630, 420, t, 12);
  c.alt = `Languages: ${rows.map((r) => `${r.name} ${r.pct}%`).join(', ')}${SAMPLE ? ' (sample data)' : ''}`;
  c.add(c.frame(), c.label('languages', 'by code size'), c.sampleBadge());
  const colorOf = (i) => t.series[Math.min(i, t.series.length - 1)];
  const owner = [];
  rows.forEach((r, i) => {
    for (let k = 0; k < r.pct; k++) owner.push(i);
  });
  const gx = 40, gy = 92, pitch = 25, cell = 21;
  for (let idx = 0; idx < 100; idx++) {
    const x = gx + (idx % 10) * pitch, y = gy + Math.floor(idx / 10) * pitch;
    const li = owner[idx];
    c.add(`<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="4" fill="${li === undefined ? t.squares[0] : colorOf(li)}" class="${c.anim('pop', 0.3 + idx * 0.022, c.clear(idx / 100))}"/>`);
  }
  let startIdx = 0;
  rows.forEach((r, i) => {
    const y = 116 + i * 40, at = 0.3 + startIdx * 0.022, until = c.clear(startIdx / 100);
    c.add(`<rect x="316" y="${y - 15}" width="18" height="18" rx="4" fill="${colorOf(i)}" class="${c.anim('pop', at, until)}"/>`);
    c.add(c.text(346, y, trunc(r.name, 14), { size: 20, cls: c.anim('fade', at + 0.05, until) }));
    c.add(c.text(590, y, `${r.pct}%`, { size: 20, weight: 700, anchor: 'end', cls: c.anim('fade', at + 0.1, until) }));
    startIdx += r.pct;
  });
  if (!rows.length) c.add(c.text(316, 116, 'No language data yet', { size: 18, fill: t.muted }));
  c.add(c.text(40, 386, '1 square = 1% of code', { size: 15, fill: t.muted }));
  return c;
}

function streakInfo() {
  const days = data.calendar.weeks.flat().sort((a, b) => a.date.localeCompare(b.date));
  let longest = { len: 0 }, run = null;
  for (const d of days) {
    if (d.count > 0) {
      run = run ? { ...run, end: d.date, len: run.len + 1 } : { start: d.date, end: d.date, len: 1 };
      if (run.len >= longest.len) longest = run;
    } else run = null;
  }
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--; // today may not be over yet
  let cur = { len: 0 };
  while (i >= 0 && days[i].count > 0) {
    cur = { start: days[i].date, end: cur.end ?? days[i].date, len: cur.len + 1 };
    i--;
  }
  return { days, longest, current: cur };
}

function streak(t) {
  const weeks = data.calendar.weeks;
  const { days, longest, current } = streakInfo();
  const c = new Card('streak', 1280, 410, t, 13);
  const range = days.length ? `${fmtDate(days[0].date)} – ${fmtDate(days[days.length - 1].date)}` : '';
  const span = (s) => (s.len ? (s.start === s.end ? fmtDate(s.start) : `${fmtDate(s.start)} – ${fmtDate(s.end)}`) : '—');
  c.alt = `${data.calendar.total} contributions in the last year. Current streak ${current.len} days, longest streak ${longest.len} days${SAMPLE ? ' (sample data)' : ''}`;
  c.add(c.frame(), c.label('streak', 'last 12 months'), c.sampleBadge());
  const cols = weeks.length, pitch = 1200 / Math.max(cols, 1), cell = pitch * 0.82, gx = 40, gy = 116;
  const pos = new Map();
  let lastMonth = null, lastLabelCol = -9;
  weeks.forEach((w, col) => {
    const m = w[0] ? new Date(`${w[0].date}T00:00:00Z`).getUTCMonth() : null;
    if (m !== lastMonth && col - lastLabelCol >= 3 && w[0] && Number(w[0].date.slice(8)) <= 7) {
      c.add(c.text(gx + col * pitch, 100, new Date(`${w[0].date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }), { size: 15, fill: t.muted }));
      lastLabelCol = col;
    }
    lastMonth = m;
    for (const d of w) {
      const x = gx + col * pitch, y = gy + d.weekday * pitch;
      pos.set(d.date, [x, y]);
      c.add(`<rect x="${f(x)}" y="${f(y)}" width="${f(cell)}" height="${f(cell)}" rx="3.5" fill="${t.squares[d.level]}" class="${c.anim('pop', 0.2 + col * 0.018 + d.weekday * 0.02, c.clear(col / cols))}"/>`);
    }
  });
  // The longest streak lights up one day at a time.
  if (longest.len) {
    const streakDays = days.filter((d) => d.date >= longest.start && d.date <= longest.end);
    const stepT = Math.min(0.12, 2.6 / streakDays.length);
    streakDays.forEach((d, i) => {
      const [x, y] = pos.get(d.date);
      c.add(`<rect x="${f(x)}" y="${f(y)}" width="${f(cell)}" height="${f(cell)}" rx="3.5" fill="${t.text}" class="${c.anim('pop', 1.9 + i * stepT, c.clear(0.6))}"/>`);
    });
  }
  const cols3 = [
    [num(data.calendar.total), 'contributions', range],
    [`${current.len} ${current.len === 1 ? 'day' : 'days'}`, 'current streak', span(current)],
    [`${longest.len} ${longest.len === 1 ? 'day' : 'days'}`, 'longest streak', span(longest)],
  ];
  cols3.forEach(([value, label, dates], i) => {
    const x = 40 + i * 410, at = 1.6 + i * 0.25, until = c.clear(0.7 + i * 0.1);
    if (i === 2) c.add(`<rect x="${x}" y="${308}" width="14" height="14" rx="3" fill="${t.text}" class="${c.anim('pop', at, until)}"/>`);
    c.add(c.text(i === 2 ? x + 24 : x, 322, value, { size: 34, weight: 700, cls: c.anim('fade', at, until) }));
    c.add(c.text(x, 354, label, { size: 19, fill: t.muted, cls: c.anim('fade', at + 0.1, until) }));
    c.add(c.text(x, 380, dates, { size: 16, fill: t.muted, cls: c.anim('fade', at + 0.2, until) }));
  });
  return c;
}

function projectsHeading(t) {
  const n = (config.projects ?? []).length;
  const c = new Card('projects', 1280, 96, t, 12);
  c.alt = 'Projects';
  c.add(c.frame(), c.label('projects', `${n} pinned ${n === 1 ? 'repo' : 'repos'}`, 40, 56));
  for (let i = 0; i < 12; i++) {
    const x = 1240 - (12 - i) * 22;
    c.add(`<rect x="${x}" y="40" width="16" height="16" rx="3" fill="${t.squares[1 + (i % 4)]}" class="${c.anim('pop', 0.3 + i * 0.06, c.clear(i / 12))}"/>`);
  }
  return c;
}

function project(t, p, i) {
  const c = new Card(`project-${i + 1}`, 630, 220, t, 12);
  c.alt = `${p.name}: ${p.description}`;
  c.add(c.frame());
  const until = c.clear(0.3);
  c.add(c.text(40, 64, trunc(p.name, 30), { size: 26, weight: 700, cls: c.anim('fade', 0.2, until) }));
  c.add(`<g class="${c.anim('pop', 0.35, until)}"><path transform="translate(560 40)" d="${ARROW}" fill="none" stroke="${t.muted}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></g>`);
  c.add(c.text(40, 92, trunc(`${USER}/${p.repo}`, 52), { size: 15, fill: t.muted, cls: c.anim('fade', 0.3, until) }));
  wrap(p.description, 48).slice(0, 2).forEach((line, k) => c.add(c.text(40, 132 + k * 26, line, { size: 19, cls: c.anim('fade', 0.45 + k * 0.1, until) })));
  const lang = p.language ?? data.repoLanguages?.[p.repo]?.name;
  let x = 40;
  if (lang) {
    const color = data.repoLanguages?.[p.repo]?.color ?? LANG_COLORS[lang] ?? t.accent;
    c.add(`<rect x="${x}" y="181" width="14" height="14" rx="3" fill="${color}" class="${c.anim('pop', 0.7, until)}"/>`);
    c.add(c.text(x + 22, 194, lang, { size: 17, cls: c.anim('fade', 0.75, until) }));
    x += 22 + lang.length * cw(17) + 22;
  }
  (p.tags ?? []).slice(0, 3).forEach((tag, k) => {
    const w = tag.length * cw(15) + 22;
    if (x + w > 590) return;
    c.add(
      `<g class="${c.anim('pop', 0.85 + k * 0.1, until)}"><rect x="${f(x)}" y="174" width="${f(w)}" height="28" rx="14" fill="${t.squares[0]}" stroke="${t.border}" stroke-width="1.5"/>` +
        c.text(x + w / 2, 193, tag, { size: 15, fill: t.muted, anchor: 'middle' }) +
        '</g>',
    );
    x += w + 10;
  });
  return c;
}

function linkCard(t, l, i) {
  const c = new Card(`link-${i + 1}`, 300, 84, t, 10);
  c.alt = l.label;
  c.add(c.frame());
  const until = c.clear(0.2);
  c.add(`<g class="${c.anim('pop', 0.2 + i * 0.1, until)}">${icon(l.icon, 26, 26, 32, t, t.card)}</g>`);
  c.add(c.text(74, 50, l.label, { size: 22, weight: 700, cls: c.anim('fade', 0.35 + i * 0.1, until) }));
  c.add(`<g class="${c.anim('pop', 0.5 + i * 0.1, until)}"><path transform="translate(250 30) scale(.9)" d="${ARROW}" fill="none" stroke="${t.muted}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></g>`);
  return c;
}

function footer(t) {
  const c = new Card('footer', 1280, 205, t, 12);
  c.alt = 'git push origin main: Everything up-to-date';
  c.add(c.frame());
  const cmd = 'git push origin main', size = 24, x0 = 40, y1 = 64;
  c.add(c.text(x0, y1, '$', { size, weight: 700, fill: t.accent, cls: c.anim('fade', 0.1, c.clear(0)) }));
  const cx = x0 + 2 * cw(size);
  c.add(c.text(cx, y1, cmd, { size }));
  const coverW = cmd.length * cw(size) + 6;
  c.add(`<rect x="${f(cx - 2)}" y="${y1 - 26}" width="${f(coverW)}" height="34" fill="${t.card}" opacity="0" class="${c.anim('type', 0.4, c.clear(0), { n: cmd.length, dx: Math.round(coverW), dur: 1.1 })}"/>`);
  c.add(c.text(x0, 112, 'Writing objects', { size: 18, fill: t.muted, cls: c.anim('fade', 1.6, c.clear(0.1)) }));
  const n = 37, px = 230, pitch = 25;
  for (let i = 0; i < n; i++) {
    c.add(`<rect x="${px + i * pitch}" y="95" width="20" height="20" rx="3.5" fill="${t.squares[Math.min(4, 1 + Math.floor((i / n) * 4))]}" class="${c.anim('pop', 1.7 + i * 0.045, c.clear(0.1 + (i / n) * 0.5))}"/>`);
  }
  c.add(c.text(1240, 112, '100%', { size: 18, weight: 700, anchor: 'end', cls: c.anim('fade', 1.7 + n * 0.045, c.clear(0.6)) }));
  c.add(c.text(x0, 160, 'Everything up-to-date', { size: 24, weight: 700, fill: t.accent, cls: c.anim('fade', 3.6, c.clear(0.7)) }));
  c.add(c.text(x0, 186, 'Thanks for stopping by · cards rebuild daily with GitHub Actions', { size: 16, fill: t.muted, cls: c.anim('fade', 3.9, c.clear(0.8)) }));
  return c;
}

// ---------- sample data (only used when nothing was fetched) ----------
function sampleData() {
  const r = rng(`sample:${config.username}`);
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 364);
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  const weeks = [];
  let wk = [], total = 0;
  for (const d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const q = r();
    const level = q < 0.5 ? 0 : q < 0.72 ? 1 : q < 0.86 ? 2 : q < 0.95 ? 3 : 4;
    const count = [0, 1 + Math.floor(r() * 2), 3 + Math.floor(r() * 3), 6 + Math.floor(r() * 4), 10 + Math.floor(r() * 6)][level];
    total += count;
    wk.push({ date: d.toISOString().slice(0, 10), count, level, weekday: d.getUTCDay() });
    if (d.getUTCDay() === 6) {
      weeks.push(wk);
      wk = [];
    }
  }
  if (wk.length) weeks.push(wk);
  return {
    stats: { commits: 128, prs: 12, issues: 6, stars: 8, repos: 19 },
    languages: [
      { name: 'Kotlin', size: 55 }, { name: 'Java', size: 15 }, { name: 'HTML', size: 12 },
      { name: 'CSS', size: 8 }, { name: 'JavaScript', size: 6 }, { name: 'Go', size: 4 },
    ],
    calendar: { total, weeks },
    repoLanguages: {},
  };
}

// ---------- build ----------
const projects = config.projects ?? [];
const links = config.links ?? [];
const builders = [
  header, about, stack, stats, languages, streak, projectsHeading,
  ...projects.map((p, i) => (t) => project(t, p, i)),
  ...links.map((l, i) => (t) => linkCard(t, l, i)),
  footer,
];

await rm(CARDS, { recursive: true, force: true });
await mkdir(CARDS, { recursive: true });
const alts = {};
let bytes = 0;
for (const build of builders) {
  for (const mode of ['light', 'dark']) {
    const card = build(theme(mode));
    const svg = await card.svg();
    // Check it: every card must parse and render as an SVG image.
    try {
      await sharp(Buffer.from(svg)).png().toBuffer();
    } catch (e) {
      throw new Error(`Card ${card.id}-${mode}.svg is not a valid SVG: ${e.message}`);
    }
    await writeFile(path.join(CARDS, `${card.id}-${mode}.svg`), svg);
    alts[card.id] = card.alt;
    bytes += svg.length;
  }
}

// ---------- README ----------
const pic = (id, width) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${id}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/${id}-light.svg"><img alt="${esc(alts[id])}" src="profile/cards/${id}-dark.svg" width="${width}"></picture>`;
const a = (url, inner) => `<a href="${esc(url)}">${inner}</a>`;
const projectUrl = (p) => p.url ?? `https://github.com/${USER}/${p.repo}`;
const blocks = [
  `<!-- Generated by profile/render.mjs. Edit profile/config.json, not this file. -->`,
  `<p align="center">${pic('header', '100%')}</p>`,
  `<p align="center">${pic('about', '100%')}</p>`,
  `<p align="center">${pic('stack', '100%')}</p>`,
  `<p align="center">${pic('stats', '49%')} ${pic('languages', '49%')}</p>`,
  `<p align="center">${pic('streak', '100%')}</p>`,
  `<p align="center">${pic('projects', '100%')}</p>`,
];
for (let i = 0; i < projects.length; i += 2) {
  blocks.push(`<p align="center">${projects.slice(i, i + 2).map((p, k) => a(projectUrl(p), pic(`project-${i + k + 1}`, '49%'))).join(' ')}</p>`);
}
if (links.length) blocks.push(`<p align="center">${links.map((l, i) => a(l.url, pic(`link-${i + 1}`, '23%'))).join(' ')}</p>`);
blocks.push(`<p align="center">${pic('footer', '100%')}</p>`);
await writeFile(path.join(ROOT, 'README.md'), blocks.join('\n\n') + '\n');

console.log(`Rendered ${builders.length * 2} cards (${Math.round(bytes / 1024)} KB) and README.md${SAMPLE ? ' with SAMPLE data' : ''}.`);
