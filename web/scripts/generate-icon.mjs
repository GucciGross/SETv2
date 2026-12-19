import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';

// With playwright-core installed, run CHROME_EXE=/path/to/chrome node scripts/generate-icon.mjs
const asset = name => fileURLToPath(new URL('../public/' + name, import.meta.url));
const browser = await chromium.launch({ executablePath: process.env.CHROME_EXE });
try {
  const page = await browser.newPage();
  for (const size of [16, 32, 180, 192, 512, 1024]) {
    await page.goto(new URL(size < 32 ? '../public/lookout-small.svg' : '../public/lookout.svg', import.meta.url).href);
    await page.setViewportSize({ width: size, height: size });
    if (size === 1024) {
      await page.screenshot({ path: fileURLToPath(new URL('../../mobile/icon.png', import.meta.url)) });
      break;
    }
    const name = size === 180 ? 'apple-touch-icon' : (size < 64 ? 'favicon-' : 'icon-') + size;
    await page.screenshot({ path: asset(name + '.png') });
    if (size >= 192) {
      // Keep all artwork inside the central maskable safe circle.
      await page.locator('svg').evaluate(svg => svg.setAttribute('viewBox', '-64 -64 384 384'));
      await page.screenshot({ path: asset('icon-maskable-' + size + '.png') });
      await page.reload();
    }
  }
} finally {
  await browser.close();
}
