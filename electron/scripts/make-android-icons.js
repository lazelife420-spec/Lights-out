// Renders the Android launcher icon from the desktop app icon master
// (assets/brand/app-icon/lights-out-app-256.svg), so the APK icon is the same
// mark as the Windows icon: the lamp leaning over the teal broken O on the
// night badge. Run with: node scripts/make-android-icons.js (needs sharp,
// like npm run icons). Output is committed; the Android build needs no tools.
//
// Adaptive icon (API 26+): the badge's gradient is the background layer and
// the lamp, beam and O are the foreground. Android masks the 108dp canvas to
// the launcher's shape and shows about the middle 72dp, so the 240-unit badge
// is drawn at 72dp to keep the lamp's base and the O inside the mask.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const master = fs.readFileSync(path.join(root, 'assets', 'brand', 'app-icon', 'lights-out-app-256.svg'), 'utf8');
const res = path.join(root, '..', 'companion-android', 'app', 'src', 'main', 'res');

const DENSITIES = Object.freeze({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 });
const CANVAS_DP = 108;
const BADGE_DP = 72;
const BADGE_UNITS = 240;
const CENTER = 128;

function viewBox() {
  const units = CANVAS_DP * BADGE_UNITS / BADGE_DP;
  const at = CENTER - units / 2;
  return `${at.toFixed(2)} ${at.toFixed(2)} ${units.toFixed(2)} ${units.toFixed(2)}`;
}

// The master with its badge rects taken out and the canvas widened.
function foregroundSvg() {
  const withoutBadge = master
    .replace(/<rect x="8" y="8" width="240" height="240"[^>]*\/>/, '')
    .replace(/<rect x="8\.75" y="8\.75"[^>]*\/>/, '');
  if (withoutBadge.includes('width="240" height="240"')) throw new Error('badge rect still present');
  return withoutBadge
    .replace(/width="256" height="256" viewBox="0 0 256 256"/, `width="${CANVAS_DP}" height="${CANVAS_DP}" viewBox="${viewBox()}"`)
    .replace(/filterUnits="userSpaceOnUse" x="0" y="0" width="256" height="256"/g, 'filterUnits="userSpaceOnUse" x="-100" y="-100" width="456" height="456"');
}

// The badge's own radial gradient, full bleed.
function backgroundSvg() {
  const gradient = master.match(/<radialGradient id="bg"[\s\S]*?<\/radialGradient>/)[0];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS_DP}" height="${CANVAS_DP}" viewBox="0 0 108 108"><defs>${gradient}</defs><rect width="108" height="108" fill="url(#bg)"/></svg>`;
}

async function render(sharp, svg, px) {
  return sharp(Buffer.from(svg), { density: 72 * (px / CANVAS_DP) * 4 })
    .resize(px, px, { kernel: 'lanczos3', fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function main() {
  const sharp = require('sharp');
  const fg = foregroundSvg();
  const bg = backgroundSvg();
  for (const [name, scale] of Object.entries(DENSITIES)) {
    const dir = path.join(res, `mipmap-${name}`);
    fs.mkdirSync(dir, { recursive: true });
    const px = Math.round(CANVAS_DP * scale);
    fs.writeFileSync(path.join(dir, 'ic_launcher_foreground.png'), await render(sharp, fg, px));
    fs.writeFileSync(path.join(dir, 'ic_launcher_background.png'), await render(sharp, bg, px));
    console.log(`Wrote mipmap-${name} (${px}px)`);
  }
}

module.exports = { foregroundSvg, backgroundSvg, viewBox, DENSITIES };

if (require.main === module) {
  main().catch(error => { console.error(error); process.exit(1); });
}
