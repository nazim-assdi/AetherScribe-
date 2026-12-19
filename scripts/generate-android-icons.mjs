import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const sourcePath = path.resolve("public/aetherscribe.svg");
const resourcesPath = path.resolve("android/app/src/main/res");

async function ensureDir(directory) {
  await fs.mkdir(directory, { recursive: true });
}

async function writeIcon(directory, fileName, size, svg) {
  await ensureDir(directory);
  await sharp(svg, { density: 384 })
    .resize(size, size, { fit: "contain", background: { r: 24, g: 24, b: 27, alpha: 1 } })
    .png()
    .toFile(path.join(directory, fileName));
}

async function main() {
  const svg = await fs.readFile(sourcePath);
  const densities = [
    ["mipmap-mdpi", 48],
    ["mipmap-hdpi", 72],
    ["mipmap-xhdpi", 96],
    ["mipmap-xxhdpi", 144],
    ["mipmap-xxxhdpi", 192],
  ];

  for (const [directoryName, size] of densities) {
    const directory = path.join(resourcesPath, directoryName);
    await writeIcon(directory, "ic_launcher.png", size, svg);
    await writeIcon(directory, "ic_launcher_round.png", size, svg);
  }

  const adaptiveDirectory = path.join(resourcesPath, "mipmap-anydpi-v26");
  const valuesDirectory = path.join(resourcesPath, "values");
  const foregroundDirectory = path.join(resourcesPath, "drawable-nodpi");
  await ensureDir(adaptiveDirectory);
  await ensureDir(valuesDirectory);
  await ensureDir(foregroundDirectory);

  await sharp(svg, { density: 384 })
    .resize(432, 432, { fit: "contain" })
    .png()
    .toFile(path.join(foregroundDirectory, "ic_launcher_foreground.png"));

  await fs.writeFile(
    path.join(valuesDirectory, "ic_launcher_background.xml"),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#18181B</color>
</resources>
`
  );

  const adaptiveIcon = (name) => `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
`;

  await fs.writeFile(path.join(adaptiveDirectory, "ic_launcher.xml"), adaptiveIcon("ic_launcher"));
  await fs.writeFile(path.join(adaptiveDirectory, "ic_launcher_round.xml"), adaptiveIcon("ic_launcher_round"));
  console.log("Generated AetherScribe launcher icons for Android.");
}

main().catch((error) => {
  console.error("Android icon generation failed:", error);
  process.exitCode = 1;
});
