// Build the Windows icon from Aria's transparent portrait.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
if (!process.versions.electron) {
  const run = spawnSync(require('electron'), [__filename], { stdio: 'inherit', windowsHide: true });
  process.exit(run.status ?? 1);
}
const { nativeImage, app } = require('electron');
const assets = path.resolve(__dirname, '../assets');
const image = nativeImage.createFromPath(path.join(assets, 'icon.png'));
if (image.isEmpty()) throw Error('Missing icon.png');
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
const frames = sizes.map((size, index) => {
  const png = image.resize({ width: size, height: size, quality: 'best' }).toPNG();
  const pos = 6 + index * 16;
  header[pos] = header[pos + 1] = size % 256;
  header.writeUInt16LE(1, pos + 4);
  header.writeUInt16LE(32, pos + 6);
  header.writeUInt32LE(png.length, pos + 8);
  header.writeUInt32LE(offset, pos + 12);
  offset += png.length;
  return png;
});
fs.writeFileSync(path.join(assets, 'aria.ico'), Buffer.concat([header, ...frames]));
fs.writeFileSync(path.join(assets, 'aria-avatar.png'), frames.at(-1));
app.exit(0);
