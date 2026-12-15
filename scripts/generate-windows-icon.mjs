import fs from "node:fs/promises";
import sharp from "sharp";

const svgPath = new URL("../public/aetherscribe.svg", import.meta.url);
const iconPath = new URL("../assets/aetherscribe.ico", import.meta.url);
const svg = await fs.readFile(svgPath);

const { data, info } = await sharp(svg)
  .resize(256, 256, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });

const width = info.width;
const height = info.height;
if (width !== 256 || height !== 256 || info.channels !== 4) {
  throw new Error(`Expected 256x256 RGBA icon, got ${width}x${height} with ${info.channels} channels.`);
}

// Windows ICO entry containing a classic 32-bit BI_RGB DIB (not PNG-compressed).
const xorBitmap = Buffer.alloc(width * height * 4);
const maskStride = Math.ceil(width / 32) * 4;
const andMask = Buffer.alloc(maskStride * height);

for (let y = 0; y < height; y++) {
  const bottomY = height - 1 - y;
  for (let x = 0; x < width; x++) {
    const source = (y * width + x) * 4;
    const target = (bottomY * width + x) * 4;
    const r = data[source];
    const g = data[source + 1];
    const b = data[source + 2];
    const a = data[source + 3];

    xorBitmap[target] = b;
    xorBitmap[target + 1] = g;
    xorBitmap[target + 2] = r;
    xorBitmap[target + 3] = a;

    if (a < 128) {
      andMask[bottomY * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
}

const dibHeader = Buffer.alloc(40);
dibHeader.writeUInt32LE(40, 0);                 // BITMAPINFOHEADER size
dibHeader.writeInt32LE(width, 4);
dibHeader.writeInt32LE(height * 2, 8);          // XOR bitmap + AND mask
dibHeader.writeUInt16LE(1, 12);                 // planes
dibHeader.writeUInt16LE(32, 14);                // 32 bits per pixel
dibHeader.writeUInt32LE(0, 16);                 // BI_RGB
dibHeader.writeUInt32LE(xorBitmap.length, 20);

const dib = Buffer.concat([dibHeader, xorBitmap, andMask]);
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0);                  // reserved
icoHeader.writeUInt16LE(1, 2);                  // icon resource
icoHeader.writeUInt16LE(1, 4);                  // one image

const directoryEntry = Buffer.alloc(16);
directoryEntry.writeUInt8(0, 0);                // 256 pixels is encoded as 0
directoryEntry.writeUInt8(0, 1);
directoryEntry.writeUInt8(0, 2);                // palette size
directoryEntry.writeUInt8(0, 3);
directoryEntry.writeUInt16LE(1, 4);
directoryEntry.writeUInt16LE(32, 6);
directoryEntry.writeUInt32LE(dib.length, 8);
directoryEntry.writeUInt32LE(22, 12);           // header (6) + directory entry (16)

await fs.writeFile(iconPath, Buffer.concat([icoHeader, directoryEntry, dib]));
console.log("Generated classic 256x256 BMP-based AetherScribe Windows icon.");
