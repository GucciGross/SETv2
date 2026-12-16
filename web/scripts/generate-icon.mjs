import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';

// With playwright-core installed, run CHROME_EXE=/path/to/chrome node scripts/generate-icon.mjs
const asset = name => fileURLToPath(new URL('../public/' + name, import.meta.url));
const browser = await chromium.launch({ executablePath: process.env.CHROME_EXE });
try {
  const page = await browser.newPage();
  await page.goto(new URL('../public/lookout.svg', import.meta.url).href);
  for (const size of [16, 32, 180, 192, 512]) {
    await page.setViewportSize({ width: size, height: size });
    const name = size === 180 ? 'apple-touch-icon' : (size < 64 ? 'favicon-' : 'icon-') + size;
    await page.screenshot({ path: asset(name + '.png') });
    if (size >= 192) {
      // Keep all artwork inside the central maskable safe circle.
      await page.locator('svg').evaluate(svg => svg.setAttribute('viewBox', '-8 -8 48 48'));
      await page.locator('rect').evaluate(rect => rect.style.cssText = 'x:-8px;y:-8px;width:48px;height:48px');
      await page.screenshot({ path: asset('icon-maskable-' + size + '.png') });
      await page.reload();
    }
  }
} finally {
  await browser.close();
}
