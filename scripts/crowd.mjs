// Close-up crowd screenshots, calm and hyped (needs `npm run preview` on 4173).
import { chromium } from 'playwright';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto('http://localhost:4173/?car=vanta');
await page.waitForFunction(() => window.__saffron?.ready === true, null, { timeout: 90_000 });
await page.keyboard.press('KeyH');
const c = await page.evaluate(() => window.__saffron.standCenter(0));
const car = await page.evaluate(() => window.__saffron.position());
// Stand faces the track: put the camera between the car and the stand, looking at the stand.
const dx = c[0] - car.x, dz = c[2] - car.z, d = Math.hypot(dx, dz);
const pos = [c[0] - (dx / d) * 14, 2.2, c[2] - (dz / d) * 14];
const look = [c[0], 2.6, c[2]];
await page.evaluate(([pos, look]) => window.__saffron.freeCam({ pos, look }), [pos, look]);
for (const [name, h] of [['calm', 0], ['hyped', 1]]) {
  await page.evaluate((v) => window.__saffron.hype(v), h);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `screenshots/crowd-${name}.png` });
}
await browser.close();
