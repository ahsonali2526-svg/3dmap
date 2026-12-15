// Renders the PNG app icons in public/ from the SVG artwork below.
// Run with `pnpm --filter @pk3d/web icons` after changing the artwork; the
// PNGs are committed, so this is not part of the build.
//
// Uses the Chromium that Playwright provides. Set PLAYWRIGHT_CHROMIUM_PATH to
// use a specific browser binary.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const BACKGROUND = '#0b141c';

/** The mark on a 64-unit canvas: three stacked map sheets and a survey marker. */
const MARK = `
  <g stroke-linejoin="round" stroke-width="1.5">
    <path d="M32 35 12 44.5 32 54l20-9.5L32 35Z" fill="#1d4a44" stroke="#2f7d6d"/>
    <path d="M32 25.5 12 35l20 9.5L52 35l-20-9.5Z" fill="#2c7f6e" stroke="#45a88f"/>
    <path d="M32 16 12 25.5 32 35l20-9.5L32 16Z" fill="#5fd6b0" stroke="#5fd6b0"/>
  </g>
  <path d="M32 8v17" stroke="#f0b548" stroke-width="3" stroke-linecap="round"/>
  <circle cx="32" cy="25.5" r="3.4" fill="#f0b548"/>`;

/**
 * @param {{ radius: number, scale: number }} options
 *   radius: corner radius of the background (0 = full bleed, for maskable and Apple icons).
 *   scale: size of the mark relative to the canvas (maskable icons keep it inside the safe zone).
 */
function svg({ radius, scale }) {
  const offset = (64 - 64 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="${radius}" fill="${BACKGROUND}"/>
  <g transform="translate(${offset} ${offset}) scale(${scale})">${MARK}</g>
</svg>`;
}

const ICONS = [
  { file: 'icons/icon-192.png', size: 192, radius: 14, scale: 1 },
  { file: 'icons/icon-512.png', size: 512, radius: 14, scale: 1 },
  { file: 'icons/icon-maskable-512.png', size: 512, radius: 0, scale: 0.68 },
  { file: 'apple-touch-icon.png', size: 180, radius: 0, scale: 0.82 },
];

const configuredPath = process.env['PLAYWRIGHT_CHROMIUM_PATH'];
const fallbackPath = '/opt/pw-browsers/chromium';

async function launch() {
  if (configuredPath !== undefined && configuredPath !== '') {
    return chromium.launch({ executablePath: configuredPath });
  }
  try {
    return await chromium.launch();
  } catch (error) {
    if (!existsSync(fallbackPath)) throw error;
    return chromium.launch({ executablePath: fallbackPath });
  }
}

await mkdir(new URL('icons/', `file://${PUBLIC_DIR}`), { recursive: true });
const browser = await launch();
try {
  for (const icon of ICONS) {
    const page = await browser.newPage({
      viewport: { width: icon.size, height: icon.size },
      deviceScaleFactor: 1,
    });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${svg(icon)}`,
    );
    const png = await page.screenshot({ omitBackground: true, type: 'png' });
    await writeFile(`${PUBLIC_DIR}${icon.file}`, png);
    await page.close();
    console.log(`wrote public/${icon.file} (${icon.size}x${icon.size})`);
  }
} finally {
  await browser.close();
}
