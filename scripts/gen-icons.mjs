import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const resDir = path.join(root, 'android', 'app', 'src', 'main', 'res');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcBuf), 0);
  return Buffer.concat([len, t, data, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blend(dst, idx, r, g, b, a) {
  const sa = Math.max(0, Math.min(1, a));
  if (sa <= 0) return;
  const da = dst[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  dst[idx] = Math.round((r * sa + dst[idx] * da * (1 - sa)) / outA);
  dst[idx + 1] = Math.round((g * sa + dst[idx + 1] * da * (1 - sa)) / outA);
  dst[idx + 2] = Math.round((b * sa + dst[idx + 2] * da * (1 - sa)) / outA);
  dst[idx + 3] = Math.round(outA * 255);
}

function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function sdEllipse(px, py, cx, cy, rx, ry) {
  const dx = (px - cx) / rx;
  const dy = (py - cy) / ry;
  return (Math.sqrt(dx * dx + dy * dy) - 1) * Math.min(rx, ry);
}

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdSegment(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1, vy = y2 - y1;
  const wx = px - x1, wy = py - y1;
  const t = clamp01((wx * vx + wy * vy) / (vx * vx + vy * vy + 1e-9));
  return Math.hypot(wx - t * vx, wy - t * vy);
}

function renderOrangeMascot(size, { mode = 'square', transparent = false, scale = 1.0 } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  const inv = 512 / size;
  const s = scale;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const ux = (x + 0.5) * inv;
      const uy = (y + 0.5) * inv;

      // Background mask
      if (!transparent) {
        let maskA = 1;
        if (mode === 'opaque') {
          maskA = 1;
        } else if (mode === 'round') {
          maskA = 1 - smoothstep(-1.5, 1.5, Math.hypot(ux - 256, uy - 256) - 248);
        } else if (mode === 'square') {
          maskA = 1 - smoothstep(-1.5, 1.5, sdRoundedBox(ux, uy, 256, 256, 244, 244, 108));
        }
        if (maskA > 0) {
          const t = (ux + uy) / 1024;
          const br = 255;
          const bg = Math.round(247 - 10 * t);
          const bb = Math.round(237 - 24 * t);
          blend(buf, idx, br, bg, bb, maskA);
          // Warm ambient glow behind orange
          const gd = Math.hypot(ux - 256, uy - 290);
          const glow = clamp01(1 - gd / 195) * 0.24 * maskA;
          blend(buf, idx, 253, 186, 116, glow);
        } else {
          continue;
        }
      }

      // Apply mascot scale around center
      const px = 256 + (ux - 256) / s;
      const py = 256 + (uy - 256) / s;

      // Ground shadow (non-transparent only)
      if (!transparent) {
        const sh = sdEllipse(px, py, 256, 422, 108, 17);
        if (sh < 8) blend(buf, idx, 194, 65, 12, (1 - smoothstep(-6, 8, sh)) * 0.14);
      }

      // Stem
      const stemD = sdSegment(px, py, 254, 158, 232, 98) - 9;
      if (stemD < 1.5) blend(buf, idx, 120, 53, 15, 1 - smoothstep(-1.2, 1.2, stemD));

      // Right big leaf (rotated ellipse approximation)
      {
        const lx = px - 314, ly = py - 120;
        const ca = Math.cos(0.42), sa = Math.sin(0.42);
        const rx = lx * ca + ly * sa;
        const ry = -lx * sa + ly * ca;
        const d = sdEllipse(rx, ry, 0, 0, 62, 27);
        if (d < 1.5) {
          const lt = clamp01((px - 260) / 110);
          blend(buf, idx, Math.round(74 - 52 * lt), Math.round(222 - 59 * lt), Math.round(128 - 54 * lt), 1 - smoothstep(-1.2, 1.2, d));
        }
      }

      // Left small sprout leaf
      {
        const lx = px - 206, ly = py - 128;
        const ca = Math.cos(-0.62), sa = Math.sin(-0.62);
        const rx = lx * ca + ly * sa;
        const ry = -lx * sa + ly * ca;
        const d = sdEllipse(rx, ry, 0, 0, 36, 17);
        if (d < 1.5) blend(buf, idx, 34, 197, 94, 1 - smoothstep(-1.2, 1.2, d));
      }

      // Orange body
      const bodyD = sdEllipse(px, py, 256, 284, 146, 136);
      if (bodyD < 1.5) {
        const ba = 1 - smoothstep(-1.2, 1.2, bodyD);
        const gd = clamp01(Math.hypot((px - 205) / 210, (py - 222) / 200));
        let r, g, b;
        if (gd < 0.4) {
          const k = gd / 0.4;
          r = 255; g = Math.round(208 - 58 * k); b = Math.round(127 - 76 * k);
        } else {
          const k = (gd - 0.4) / 0.6;
          r = Math.round(255 - 21 * k); g = Math.round(150 - 62 * k); b = Math.round(51 - 39 * k);
        }
        blend(buf, idx, r, g, b, ba);

        // Glossy highlight
        const hx = px - 198, hy = py - 212;
        const ca = Math.cos(0.42), sa = Math.sin(0.42);
        const rxh = hx * ca + hy * sa;
        const ryh = -hx * sa + hy * ca;
        const hd = sdEllipse(rxh, ryh, 0, 0, 46, 24);
        if (hd < 2) blend(buf, idx, 255, 251, 235, (1 - smoothstep(-3, 2, hd)) * 0.50 * ba);

        // Rosy cheeks
        const c1 = Math.hypot((px - 174) / 29, (py - 316) / 18);
        const c2 = Math.hypot((px - 338) / 29, (py - 316) / 18);
        if (c1 < 1) blend(buf, idx, 255, 107, 107, (1 - c1 * c1) * 0.52 * ba);
        if (c2 < 1) blend(buf, idx, 255, 107, 107, (1 - c2 * c2) * 0.52 * ba);

        // Sparkling eyes
        for (const [ex, ey] of [[204, 284], [308, 284]]) {
          const ed = Math.hypot(px - ex, py - ey) - 20;
          if (ed < 1.5) blend(buf, idx, 59, 29, 14, 1 - smoothstep(-1.2, 1.2, ed));
          const s1 = Math.hypot(px - (ex - 7), py - (ey - 8)) - 7;
          if (s1 < 1.2) blend(buf, idx, 255, 255, 255, 1 - smoothstep(-1, 1, s1));
          const s2 = Math.hypot(px - (ex + 7), py - (ey + 7)) - 3.6;
          if (s2 < 1.2) blend(buf, idx, 255, 255, 255, (1 - smoothstep(-1, 1, s2)) * 0.85);
        }

        // Cute smile arc
        const smD = Math.abs(Math.hypot(px - 256, py - 304) - 28) - 5.2;
        if (smD < 1.5 && py > 316 && Math.abs(px - 256) < 26) {
          blend(buf, idx, 59, 29, 14, 1 - smoothstep(-1.2, 1.2, smD));
        }
        // Round smile end caps
        for (const cx of [233, 279]) {
          const cd = Math.hypot(px - cx, py - 318) - 5.2;
          if (cd < 1.5) blend(buf, idx, 59, 29, 14, 1 - smoothstep(-1.2, 1.2, cd));
        }
      }
    }
  }
  return encodePng(size, size, buf);
}

const DENSITIES = [
  ['mipmap-mdpi', 48, 108],
  ['mipmap-hdpi', 72, 162],
  ['mipmap-xhdpi', 96, 216],
  ['mipmap-xxhdpi', 144, 324],
  ['mipmap-xxxhdpi', 192, 432],
];

for (const [folder, iconSize, fgSize] of DENSITIES) {
  const dir = path.join(resDir, folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ic_launcher.png'), renderOrangeMascot(iconSize, { mode: 'square', scale: 0.94 }));
  fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), renderOrangeMascot(iconSize, { mode: 'round', scale: 0.92 }));
  fs.writeFileSync(path.join(dir, 'ic_launcher_foreground.png'), renderOrangeMascot(fgSize, { transparent: true, scale: 0.68 }));
}

const publicDir = path.join(root, 'public');
fs.mkdirSync(publicDir, { recursive: true });
fs.writeFileSync(path.join(publicDir, 'apple-touch-icon.png'), renderOrangeMascot(180, { mode: 'opaque', scale: 0.88 }));
fs.writeFileSync(path.join(publicDir, 'icon-192.png'), renderOrangeMascot(192, { mode: 'opaque', scale: 0.88 }));
fs.writeFileSync(path.join(publicDir, 'icon-512.png'), renderOrangeMascot(512, { mode: 'opaque', scale: 0.88 }));

console.log('[gen-icons] generated launcher icons for all Android mipmap densities and iOS/PWA public icons');
