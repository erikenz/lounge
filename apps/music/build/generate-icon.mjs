/**
 * Generates `build/icon.png`, the app icon electron-builder picks up for the
 * Linux packages (AppImage, deb, pacman).
 *
 * Original artwork, drawn from signed distance fields and encoded as a PNG by
 * hand — no canvas, no image library, no design asset to license. Run it with
 * plain Node:
 *
 *   node build/generate-icon.mjs            # 1024x1024 -> build/icon.png
 *   node build/generate-icon.mjs 32 /tmp/i.png   # size / path override
 *
 * Mark: a warm (#e8a33d) play glyph inside a warm ring on the app's near-black
 * background. Tight, high-contrast geometry, so it still reads at 16 px; the
 * supersampled coverage ramp keeps the curves clean at 512 px and above.
 *
 * Every dimension below is a fraction of the canvas, so any size render is the
 * same drawing.
 */
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import path from "node:path";

const SIZE = Number(process.argv[2] ?? 1024);
const OUT = path.resolve(process.argv[3] ?? path.join(import.meta.dirname, "icon.png"));

// Palette: near-black background lifted just enough to read on a dark panel,
// and the warm accent the app already uses.
const BG_TOP = [0x12, 0x12, 0x16];
const BG_BOTTOM = [0x03, 0x03, 0x03];
const ACCENT_HI = [0xf0, 0xb1, 0x5c];
const ACCENT_LO = [0xd8, 0x8b, 0x2a];

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const mix = (a, b, t) => a + (b - a) * t;
const mixRgb = (a, b, t) => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
  mix(a[2], b[2], t),
];

/** Signed distance to a circle outline of `radius` and `thickness`. */
const ringDistance = (x, y, radius, thickness) =>
  Math.abs(Math.hypot(x, y) - radius) - thickness / 2;

/** Triangle with rounded corners: the shrunk triangle's field, offset back. */
const roundedTriangle = (x, y, points, radius) => {
  let distance = -Infinity;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const length = Math.hypot(ex, ey);
    const nx = -ey / length;
    const ny = ex / length;
    distance = Math.max(distance, (x - a[0]) * nx + (y - a[1]) * ny + radius);
  }
  return distance - radius;
};

/** Rounded square field, for a background that is not a hard-edged block. */
const roundedSquare = (x, y, half, radius) => {
  const dx = Math.abs(x) - (half - radius);
  const dy = Math.abs(y) - (half - radius);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  return outside + Math.min(Math.max(dx, dy), 0) - radius;
};

const pixel = (x, y) => {
  // Normalised coordinates: centre at 0, edges at ±0.5.
  const u = (x + 0.5) / SIZE - 0.5;
  const v = (y + 0.5) / SIZE - 0.5;
  // One device pixel in normalised units: the antialiasing ramp width.
  const edge = 1 / SIZE;

  // Background: rounded square over a vertical gradient.
  const tile = clamp01(0.5 - roundedSquare(u, v, 0.5, 0.22) / edge);
  const gradient = clamp01(v + 0.5);
  let color = mixRgb(BG_TOP, BG_BOTTOM, gradient);
  let alpha = tile;

  // Warm mark, drawn in the tile's inset so it never touches the edge.
  const mark = 0.95;
  const mx = u / mark;
  const my = v / mark;

  const glow = clamp01(1 - Math.hypot(mx, my) / 0.62);
  color = mixRgb(color, mixRgb(ACCENT_LO, ACCENT_HI, gradient), glow * glow * 0.16);

  const accent = mixRgb(ACCENT_HI, ACCENT_LO, clamp01(gradient * 0.9 + 0.1));

  const ring = clamp01(0.5 - ringDistance(mx, my, 0.4, 0.062) / edge);
  if (ring > 0) {
    color = mixRgb(color, accent, ring);
  }
  if (ring === 0) {
    // Play triangle: tip right, base left, optically centred in the ring.
    const play = clamp01(
      0.5 -
        roundedTriangle(
          mx + 0.015,
          my,
          [
            [-0.12, -0.175],
            [-0.12, 0.175],
            [0.185, 0],
          ],
          0.04
        ) /
          edge
    );
    color = mixRgb(color, accent, play);
  }

  return [...color, alpha * 255];
};

// --- PNG encoding -----------------------------------------------------------

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xed_b8_83_20 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

const crc32 = (buffer) => {
  let crc = 0xff_ff_ff_ff;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
};

const chunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};

const header = Buffer.alloc(13);
header.writeUInt32BE(SIZE, 0);
header.writeUInt32BE(SIZE, 4);
header.writeUInt8(8, 8); // bit depth
header.writeUInt8(6, 9); // truecolour with alpha
header.writeUInt8(0, 10); // deflate
header.writeUInt8(0, 11); // adaptive filtering
header.writeUInt8(0, 12); // no interlace

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
let offset = 0;
for (let y = 0; y < SIZE; y += 1) {
  raw[offset] = 0; // filter type: none
  offset += 1;
  for (let x = 0; x < SIZE; x += 1) {
    const [r, g, b, a] = pixel(x, y);
    raw[offset] = Math.round(r);
    raw[offset + 1] = Math.round(g);
    raw[offset + 2] = Math.round(b);
    raw[offset + 3] = Math.round(a);
    offset += 4;
  }
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", header),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

writeFileSync(OUT, png);
console.info(`wrote ${OUT} (${SIZE}x${SIZE}, ${png.length} bytes)`);
