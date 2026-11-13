import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'icons');
const SIZES = [16, 32, 48, 128];
const SAMPLES = 4;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const mix = (a, b, t) => a + (b - a) * t;

function roundedRectSdf(x, y, half, radius) {
  const qx = Math.abs(x) - (half - radius);
  const qy = Math.abs(y) - (half - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - radius;
}

function inCapsule(px, py, ax, ay, bx, by, radius) {
  const vx = bx - ax;
  const vy = by - ay;
  const t = Math.min(1, Math.max(0, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t)) <= radius;
}

function sample(x, y) {
  const bg = roundedRectSdf(x, y, 0.985, 0.44);
  if (bg > 0) return [0, 0, 0, 0];

  const t = Math.min(1, Math.max(0, (x + y + 2) / 4));
  let r = mix(0x5b, 0x8b, t);
  let g = mix(0x5b, 0x5b, t);
  let b = mix(0xd6, 0xf0, t);
  let a = Math.min(1, -bg * 9 + 0.6);

  const dist = Math.hypot(x, y);
  const ring = Math.abs(dist - 0.62) <= 0.075;
  const minuteHand = inCapsule(x, y, 0, 0, 0, 0.42, 0.06);
  const hourHand = inCapsule(x, y, 0, 0, 0.3, 0, 0.06);
  const pivot = dist <= 0.1;

  if (ring || minuteHand || hourHand || pivot) {
    r = 255;
    g = 255;
    b = 255;
    a = 1;
  }

  return [r, g, b, a];
}

function render(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const total = SAMPLES * SAMPLES;

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < SAMPLES; sy += 1) {
        for (let sx = 0; sx < SAMPLES; sx += 1) {
          const x = ((px + (sx + 0.5) / SAMPLES) / size) * 2 - 1;
          const y = ((py + (sy + 0.5) / SAMPLES) / size) * 2 - 1;
          const [sr, sg, sb, sa] = sample(x, y);
          r += sr * sa;
          g += sg * sa;
          b += sb * sa;
          a += sa;
        }
      }

      const alpha = a / total;
      const offset = (py * size + px) * 4;
      rgba[offset] = alpha ? Math.round(r / a) : 0;
      rgba[offset + 1] = alpha ? Math.round(g / a) : 0;
      rgba[offset + 2] = alpha ? Math.round(b / a) : 0;
      rgba[offset + 3] = Math.round(alpha * 255);
    }
  }

  return encodePng(size, rgba);
}

for (const size of SIZES) {
  writeFileSync(join(OUT_DIR, `icon${size}.png`), render(size));
  console.log(`icons/icon${size}.png`);
}
