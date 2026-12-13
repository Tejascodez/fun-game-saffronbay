// Renders the player car from several angles (needs `npm run preview` running on 4173).
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
mkdirSync('screenshots', { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(`http://localhost:4173/${process.argv[2] ?? '?car=vanta'}`);
await page.waitForFunction(() => window.__saffron?.ready === true, null, { timeout: 90_000 });
await page.keyboard.press('KeyH');
for (const [name, angleDeg, distance, height] of [['front34', 30, 6, 0.9], ['front', 0, 6.5, 1.2], ['side', 90, 7, 1.0], ['rear34', 215, 6.5, 1.8], ['top', 120, 4, 5], ['crowd', 170, 30, 9]]) {
  await page.evaluate((v) => window.__saffron.inspect(v), { angleDeg, distance, height });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `screenshots/car-${name}.png` });
}
await browser.close();
