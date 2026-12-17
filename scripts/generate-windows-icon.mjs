import fs from "node:fs/promises";
import sharp from "sharp";

const svgPath = new URL("../public/aetherscribe.svg", import.meta.url);
const iconPath = new URL("../assets/aetherscribe.ico", import.meta.url);
const svg = await fs.readFile(svgPath);
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = [];

for (const size of sizes) {
  const { data, info } = await sharp(svg)
    .resize(size, size, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (info.width !== size || info.height !== size || info.channels !== 4) {
    throw new Error(`Expected ${size}x${size} RGBA icon, got ${info.width}x${info.height} with ${info.channels} channels.`);
  }

  const xorBitmap = Buffer.alloc(size * size * 4);
  const maskStride = Math.ceil(size / 32) * 4;
  const andMask = Buffer.alloc(maskStride * size);

  for (let y = 0; y < size; y += 1) {
    const bottomY = size - 1 - y;
    for (let x = 0; x < size; x += 1) {
      const source = (y * size + x) * 4;
      const target = (bottomY * size + x) * 4;
      const alpha = data[source + 3];

      xorBitmap[target] = data[source + 2];
      xorBitmap[target + 1] = data[source + 1];
      xorBitmap[target + 2] = data[source];
      xorBitmap[target + 3] = alpha;

      if (alpha < 128) {
        andMask[bottomY * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }

  const dibHeader = Buffer.alloc(40);
  dibHeader.writeUInt32LE(40, 0);
  dibHeader.writeInt32LE(size, 4);
  dibHeader.writeInt32LE(size * 2, 8);
  dibHeader.writeUInt16LE(1, 12);
  dibHeader.writeUInt16LE(32, 14);
  dibHeader.writeUInt32LE(0, 16);
  dibHeader.writeUInt32LE(xorBitmap.length, 20);
  images.push({ size, dib: Buffer.concat([dibHeader, xorBitmap, andMask]) });
}

const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(images.length, 4);

let offset = 6 + images.length * 16;
const entries = [];
for (const image of images) {
  const entry = Buffer.alloc(16);
  entry.writeUInt8(image.size === 256 ? 0 : image.size, 0);
  entry.writeUInt8(image.size === 256 ? 0 : image.size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(image.dib.length, 8);
  entry.writeUInt32LE(offset, 12);
  entries.push(entry);
  offset += image.dib.length;
}

await fs.writeFile(iconPath, Buffer.concat([icoHeader, ...entries, ...images.map((image) => image.dib)]));
console.log(`Generated AetherScribe Windows icon with ${sizes.join(", ")} px variants.`);
