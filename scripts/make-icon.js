// 生成托盘/应用图标（纯 Node 手写 PNG，无第三方依赖）
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');

const SIZE = 256;
const SS = 4; // 超采样
const W = SIZE * SS;

const px = new Float32Array(W * W * 4);

function blend(i, r, g, b, a) {
  if (a <= 0) return;
  const dr = px[i], dg = px[i + 1], db = px[i + 2], da = px[i + 3];
  const na = a + da * (1 - a);
  px[i] = (r * a + dr * da * (1 - a)) / (na || 1);
  px[i + 1] = (g * a + dg * da * (1 - a)) / (na || 1);
  px[i + 2] = (b * a + db * da * (1 - a)) / (na || 1);
  px[i + 3] = na;
}

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

function circle(cx, cy, r, color, alpha = 1) {
  const [cr, cg, cb] = typeof color === 'string' ? hex(color) : color;
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(W - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d <= r) blend((y * W + x) * 4, cr, cg, cb, alpha);
    }
  }
}

function ellipse(cx, cy, rx, ry, color, alpha = 1) {
  const [cr, cg, cb] = typeof color === 'string' ? hex(color) : color;
  for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(W - 1, cy + ry); y++) {
    for (let x = Math.max(0, Math.floor(cx - rx)); x <= Math.min(W - 1, cx + rx); x++) {
      const d = ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2;
      if (d <= 1) blend((y * W + x) * 4, cr, cg, cb, alpha);
    }
  }
}

function tri(p1, p2, p3, color) {
  const [cr, cg, cb] = hex(color);
  const x0 = Math.max(0, Math.floor(Math.min(p1[0], p2[0], p3[0])));
  const x1 = Math.min(W - 1, Math.ceil(Math.max(p1[0], p2[0], p3[0])));
  const y0 = Math.max(0, Math.floor(Math.min(p1[1], p2[1], p3[1])));
  const y1 = Math.min(W - 1, Math.ceil(Math.max(p1[1], p2[1], p3[1])));
  const sign = (ax, ay, bx, by, cx2, cy2) => (ax - cx2) * (by - cy2) - (bx - cx2) * (ay - cy2);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d1 = sign(x, y, p1[0], p1[1], p2[0], p2[1]);
      const d2 = sign(x, y, p2[0], p2[1], p3[0], p3[1]);
      const d3 = sign(x, y, p3[0], p3[1], p1[0], p1[1]);
      const neg = d1 < 0 || d2 < 0 || d3 < 0;
      const pos = d1 > 0 || d2 > 0 || d3 > 0;
      if (!(neg && pos)) blend((y * W + x) * 4, cr, cg, cb, 1);
    }
  }
}

const S = (v) => v * SS;

// ---- 画一只猫头 ----
const tabby = '#a2948a';
const dark = '#4b3b32';
const white = '#fdf8f1';
const mint = '#a9e2ca';

// 耳朵（先画外轮廓，再画内部）
for (const s of [-1, 1]) {
  const bx = 128 + s * 52;
  tri([S(bx - 34), S(96)], [S(bx + 34), S(96)], [S(bx + s * 10), S(18)], dark);
  tri([S(bx - 27), S(93)], [S(bx + 27), S(93)], [S(bx + s * 8), S(30)], tabby);
  tri([S(bx - 15), S(86)], [S(bx + 15), S(86)], [S(bx + s * 6), S(46)], '#f3b9c0');
}

// 头（外描边 + 主色）
circle(S(128), S(142), S(92), dark);
circle(S(128), S(142), S(85), tabby);

// 虎斑纹
for (const [x, w] of [[92, 9], [112, 7], [148, 7], [168, 9]]) {
  ellipse(S(x), S(96), S(w), S(20), '#6d6157', 0.75);
}

// 白色下巴/口鼻
for (let y = S(150); y < S(226); y++) {
  for (let x = S(40); x < S(216); x++) {
    const dx = x + 0.5 - S(128), dy = y + 0.5 - S(142);
    if (dx * dx + dy * dy > S(85) * S(85)) continue;
    const edge = S(152) + Math.sin(x * 0.02) * S(4);
    if (y > edge) blend((y * W + x) * 4, 253, 248, 241, 1);
  }
}

// 眼睛
for (const s of [-1, 1]) {
  const ex = 128 + s * 34;
  circle(S(ex), S(134), S(21), dark);
  circle(S(ex), S(134), S(17.5), mint);
  circle(S(ex), S(134), S(7.5), '#241f1c');
  circle(S(ex + s * 5), S(127), S(4.2), '#ffffff');
}

// 鼻子 + 嘴
tri([S(120), S(166)], [S(136), S(166)], [S(128), S(176)], '#dd97a0');
ellipse(S(128), S(188), S(4), S(9), '#dd97a0', 0.9);

// ---- 降采样 ----
const out = Buffer.alloc(SIZE * SIZE * 4);
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const i = ((y * SS + sy) * W + (x * SS + sx)) * 4;
        r += px[i];
        g += px[i + 1];
        b += px[i + 2];
        a += px[i + 3];
      }
    }
    const n = SS * SS;
    const o = (y * SIZE + x) * 4;
    out[o] = Math.round(r / n);
    out[o + 1] = Math.round(g / n);
    out[o + 2] = Math.round(b / n);
    out[o + 3] = Math.round((a / n) * 255);
  }
}

// ---- PNG 编码 ----
const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0;
  out.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6;
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const outPath = path.join(__dirname, '..', 'assets', 'icon.png');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, png);
console.log('icon written:', outPath, png.length, 'bytes');
