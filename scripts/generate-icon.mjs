import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'build', 'icon.ico');
const size = 256;
const scale = 2;
const highSize = size * scale;
const rgba = Buffer.alloc(highSize * highSize * 4);

const background = [36, 36, 40, 255];
const foreground = [246, 246, 247, 255];

function setPixel(x, y, color) {
  if (x < 0 || y < 0 || x >= highSize || y >= highSize) return;
  const offset = (y * highSize + x) * 4;
  rgba[offset] = color[0];
  rgba[offset + 1] = color[1];
  rgba[offset + 2] = color[2];
  rgba[offset + 3] = color[3];
}

function roundedDistance(x, y, left, top, right, bottom, radius) {
  const cx = Math.max(left + radius, Math.min(x, right - radius));
  const cy = Math.max(top + radius, Math.min(y, bottom - radius));
  const dx = x - cx;
  const dy = y - cy;
  return Math.hypot(dx, dy);
}

function drawSegment(x1, y1, x2, y2, width, color) {
  const minX = Math.max(0, Math.floor(Math.min(x1, x2) - width));
  const maxX = Math.min(highSize - 1, Math.ceil(Math.max(x1, x2) + width));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2) - width));
  const maxY = Math.min(highSize - 1, Math.ceil(Math.max(y1, y2) + width));
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lengthSquared = vx * vx + vy * vy;
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const projection = lengthSquared === 0
        ? 0
        : Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / lengthSquared));
      const closestX = x1 + projection * vx;
      const closestY = y1 + projection * vy;
      if (Math.hypot(px - closestX, py - closestY) <= width / 2) {
        setPixel(x, y, color);
      }
    }
  }
}

function drawPolyline(points, width, color) {
  for (let index = 1; index < points.length; index += 1) {
    drawSegment(points[index - 1][0], points[index - 1][1], points[index][0], points[index][1], width, color);
  }
}

// Dark rounded square background with a simple monochrome open-book mark.
for (let y = 0; y < highSize; y += 1) {
  for (let x = 0; x < highSize; x += 1) {
    const px = x + 0.5;
    const py = y + 0.5;
    if (roundedDistance(px, py, 28 * scale, 28 * scale, 228 * scale, 228 * scale, 46 * scale) <= 46 * scale) {
      setPixel(x, y, background);
    }
  }
}

const s = scale;
const stroke = 14 * s;
drawPolyline([
  [128 * s, 76 * s],
  [111 * s, 69 * s],
  [88 * s, 65 * s],
  [65 * s, 67 * s],
  [55 * s, 72 * s],
  [55 * s, 169 * s],
  [78 * s, 164 * s],
  [101 * s, 166 * s],
  [128 * s, 178 * s],
], stroke, foreground);
drawPolyline([
  [128 * s, 76 * s],
  [145 * s, 69 * s],
  [168 * s, 65 * s],
  [191 * s, 67 * s],
  [201 * s, 72 * s],
  [201 * s, 169 * s],
  [178 * s, 164 * s],
  [155 * s, 166 * s],
  [128 * s, 178 * s],
], stroke, foreground);
drawSegment(128 * s, 76 * s, 128 * s, 178 * s, 12 * s, foreground);
drawSegment(70 * s, 101 * s, 105 * s, 110 * s, 8 * s, foreground);
drawSegment(70 * s, 126 * s, 105 * s, 135 * s, 8 * s, foreground);
drawSegment(151 * s, 110 * s, 186 * s, 101 * s, 8 * s, foreground);
drawSegment(151 * s, 135 * s, 186 * s, 126 * s, 8 * s, foreground);

// 2x2 box downsample gives clean anti-aliased 256px artwork.
const finalPixels = Buffer.alloc(size * size * 4);
for (let y = 0; y < size; y += 1) {
  for (let x = 0; x < size; x += 1) {
    const target = (y * size + x) * 4;
    for (let channel = 0; channel < 4; channel += 1) {
      const source = [
        ((y * 2) * highSize + x * 2) * 4 + channel,
        ((y * 2) * highSize + x * 2 + 1) * 4 + channel,
        (((y * 2) + 1) * highSize + x * 2) * 4 + channel,
        (((y * 2) + 1) * highSize + x * 2 + 1) * 4 + channel,
      ];
      finalPixels[target + channel] = Math.round(
        (rgba[source[0]] + rgba[source[1]] + rgba[source[2]] + rgba[source[3]]) / 4,
      );
    }
  }
}

const crcTable = new Uint32Array(256);
for (let index = 0; index < 256; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value & 1) ? (0xEDB88320 ^ (value >>> 1)) : (value >>> 1);
  }
  crcTable[index] = value >>> 0;
}

function crc32(buffer) {
  let crc = 0xFFFFFFFF;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, checksum]);
}

const scanlines = Buffer.alloc(size * (1 + size * 4));
for (let y = 0; y < size; y += 1) {
  const rowOffset = y * (1 + size * 4);
  scanlines[rowOffset] = 0; // PNG filter: None.
  finalPixels.copy(scanlines, rowOffset + 1, y * size * 4, (y + 1) * size * 4);
}

const header = Buffer.alloc(13);
header.writeUInt32BE(size, 0);
header.writeUInt32BE(size, 4);
header[8] = 8;
header[9] = 6; // RGBA
header[10] = 0;
header[11] = 0;
header[12] = 0;

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk('IHDR', header),
  pngChunk('IDAT', deflateSync(scanlines, { level: 9 })),
  pngChunk('IEND', Buffer.alloc(0)),
]);

// Windows ICO directory containing a 256x256 PNG image.
const iconHeader = Buffer.alloc(22);
iconHeader.writeUInt16LE(0, 0);
iconHeader.writeUInt16LE(1, 2);
iconHeader.writeUInt16LE(1, 4);
iconHeader[6] = 0; // 256px width encoded as 0.
iconHeader[7] = 0; // 256px height encoded as 0.
iconHeader[8] = 0;
iconHeader[9] = 0;
iconHeader.writeUInt16LE(1, 10);
iconHeader.writeUInt16LE(32, 12);
iconHeader.writeUInt32LE(png.length, 14);
iconHeader.writeUInt32LE(22, 18);

await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, Buffer.concat([iconHeader, png]));

console.log(`Generated ${output} (${size}x${size}, ${png.length} byte PNG payload)`);
