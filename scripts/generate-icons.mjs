import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Pure-Node antialiased PNG renderer for the minimal "Пульс" app icon:
// matte dark #090A0D background + three bold pure-white rounded ascending bars.

const BG_R = 9;
const BG_G = 10;
const BG_B = 13;

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw, {level: 9});
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function roundedRectSdf(px, py, cx, cy, halfW, halfH, r) {
  const dx = Math.abs(px - cx) - halfW + r;
  const dy = Math.abs(py - cy) - halfH + r;
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - r;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Renders the minimal 3-bar pulse icon.
 * @param {number} size Pixel width/height
 * @param {'bleed'|'rounded'|'circle'|'foreground'} mode
 * @param {number} glyphScale Relative size of the 3 bars (0..1)
 */
function renderIconRgba(size, mode, glyphScale) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;

  // Bar geometry normalized to [-0.5, 0.5] square (bottom-aligned at y = +0.25)
  const bars = [
    {x: -0.215, top: 0.04, bottom: 0.25, w: 0.13},
    {x: 0.0, top: -0.10, bottom: 0.25, w: 0.13},
    {x: 0.215, top: -0.25, bottom: 0.25, w: 0.13},
  ];

  const aa = Math.max(1.0, size * 0.004);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;

      let bgAlpha = 1;
      if (mode === 'foreground') {
        bgAlpha = 0;
      } else if (mode === 'rounded') {
        const d = roundedRectSdf(px, py, cx, cy, size / 2, size / 2, size * 0.22);
        bgAlpha = clamp01(0.5 - d / aa);
      } else if (mode === 'circle') {
        const d = Math.hypot(px - cx, py - cy) - size / 2;
        bgAlpha = clamp01(0.5 - d / aa);
      }

      let fgAlpha = 0;
      for (const b of bars) {
        const bcx = cx + b.x * size * glyphScale;
        const bcy = cy + ((b.top + b.bottom) / 2) * size * glyphScale;
        const bw = (b.w * size * glyphScale) / 2;
        const bh = ((b.bottom - b.top) * size * glyphScale) / 2;
        const br = Math.min(bw, bh) * 0.85;
        const d = roundedRectSdf(px, py, bcx, bcy, bw, bh, br);
        const a = clamp01(0.5 - d / aa);
        if (a > fgAlpha) fgAlpha = a;
      }

      const idx = (y * size + x) * 4;
      if (mode === 'foreground') {
        rgba[idx] = 255;
        rgba[idx + 1] = 255;
        rgba[idx + 2] = 255;
        rgba[idx + 3] = Math.round(fgAlpha * 255);
      } else {
        const outA = bgAlpha;
        const r = BG_R * (1 - fgAlpha) + 255 * fgAlpha;
        const g = BG_G * (1 - fgAlpha) + 255 * fgAlpha;
        const b = BG_B * (1 - fgAlpha) + 255 * fgAlpha;
        rgba[idx] = Math.round(r);
        rgba[idx + 1] = Math.round(g);
        rgba[idx + 2] = Math.round(b);
        rgba[idx + 3] = Math.round(outA * 255);
      }
    }
  }
  return rgba;
}

function writePng(targetPath, size, mode, glyphScale) {
  fs.mkdirSync(path.dirname(targetPath), {recursive: true});
  const buf = encodePng(size, size, renderIconRgba(size, mode, glyphScale));
  fs.writeFileSync(targetPath, buf);
  console.log(`Generated ${targetPath} (${size}x${size}, ${buf.length}B)`);
}

function writeSvg(targetPath) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none">
  <rect width="512" height="512" rx="112" fill="#090A0D"/>
  <rect x="118" y="276" width="66" height="108" rx="28" fill="#FFFFFF"/>
  <rect x="223" y="204" width="66" height="180" rx="28" fill="#FFFFFF"/>
  <rect x="328" y="128" width="66" height="256" rx="28" fill="#FFFFFF"/>
</svg>
`;
  fs.mkdirSync(path.dirname(targetPath), {recursive: true});
  fs.writeFileSync(targetPath, svg, 'utf8');
  console.log(`Generated ${targetPath}`);
}

const args = process.argv.slice(2);
const androidResIdx = args.indexOf('--android-res');

if (androidResIdx !== -1 && args[androidResIdx + 1]) {
  const resDir = path.resolve(args[androidResIdx + 1]);
  const densities = [
    {folder: 'mipmap-mdpi', launcher: 48, fg: 108},
    {folder: 'mipmap-hdpi', launcher: 72, fg: 162},
    {folder: 'mipmap-xhdpi', launcher: 96, fg: 216},
    {folder: 'mipmap-xxhdpi', launcher: 144, fg: 324},
    {folder: 'mipmap-xxxhdpi', launcher: 192, fg: 432},
  ];
  for (const d of densities) {
    const dir = path.join(resDir, d.folder);
    writePng(path.join(dir, 'ic_launcher.png'), d.launcher, 'rounded', 0.92);
    writePng(path.join(dir, 'ic_launcher_round.png'), d.launcher, 'circle', 0.84);
    writePng(path.join(dir, 'ic_launcher_foreground.png'), d.fg, 'foreground', 0.62);
  }
  const valuesDir = path.join(resDir, 'values');
  fs.mkdirSync(valuesDir, {recursive: true});
  fs.writeFileSync(
    path.join(valuesDir, 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#090A0D</color>
</resources>
`,
    'utf8',
  );
  console.log(`Updated ${path.join(valuesDir, 'ic_launcher_background.xml')}`);
} else {
  const publicDir = path.resolve('public');
  writeSvg(path.join(publicDir, 'icon.svg'));
  writePng(path.join(publicDir, 'apple-touch-icon.png'), 180, 'bleed', 0.92);
  writePng(path.join(publicDir, 'pwa-192x192.png'), 192, 'rounded', 0.96);
  writePng(path.join(publicDir, 'pwa-512x512.png'), 512, 'rounded', 0.96);
  writePng(path.join(publicDir, 'pwa-maskable-512x512.png'), 512, 'bleed', 0.72);
}
