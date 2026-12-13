// Browser smoke test for race mode: serves the production build, starts level 1, checks the
// countdown, live rankings and AI racers, lets the autopilot finish the race (fast-forwarded),
// then checks the results screen, saved progress, Retry and the level select.
// Usage: npm run build && node scripts/race-smoke.mjs
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 4173;
const BASE = `http://localhost:${PORT}/`;
const Q = `quality=${process.env.QUALITY ?? 'low'}`;
const SHOTS = 'screenshots';
mkdirSync(SHOTS, { recursive: true });

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('preview server did not start');
}

let browser;
try {
  await waitForServer();
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  const race = () => page.evaluate(() => window.__saffron.race());

  // --- Level 1 boots straight into a race ---
  await page.goto(`${BASE}?race=1&car=sparrow&${Q}`);
  await page.waitForFunction(() => window.__saffron?.ready === true, null, { timeout: 120_000 });
  let r = await race();
  check('race boots with the player and 3 bots', r && r.level === 1 && r.field === 4, JSON.stringify({ field: r?.field, phase: r?.phase }));
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOTS}/race-01-grid.png` });
  check('leaderboard lists every racer', (await page.locator('.r-board li').count()) === 4);

  await page.waitForFunction(() => window.__saffron.race().phase === 'racing', null, { timeout: 60_000, polling: 100 });
  check('countdown ends in racing', true);

  // Drive for a while with the keyboard.
  await page.keyboard.down('KeyW');
  const t0 = (await race()).time;
  await page.waitForFunction((t) => window.__saffron.race().time > t + 6, t0, { timeout: 90_000, polling: 100 });
  await page.keyboard.up('KeyW');
  r = await race();
  const bots = r.standings.filter((s) => s.name !== 'You');
  check('bots are racing (all moved > 40 m)', bots.every((b) => b.progress > -40 + 40), bots.map((b) => `${b.name}:${b.progress.toFixed(0)}`).join(' '));
  const places = r.standings.map((s) => s.place).sort();
  check('positions are 1..N with no duplicates', places.join(',') === '1,2,3,4', places.join(','));
  const posText = await page.locator('.r-pos-n').textContent();
  check('HUD position matches the race', posText === String(r.place), `hud=${posText} race=${r.place}`);
  await page.screenshot({ path: `${SHOTS}/race-02-racing.png` });

  // Pause and resume.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const tp = (await race()).time;
  await page.waitForTimeout(700);
  const paused = await race();
  check('Esc pauses the race', paused.paused && Math.abs(paused.time - tp) < 1e-6);
  await page.screenshot({ path: `${SHOTS}/race-03-paused.png` });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check('Esc resumes', !(await race()).paused);

  // --- Autopilot to the finish (physics fast-forwarded) ---
  await page.evaluate(() => window.__saffron.autopilot(true, 8));
  await page.waitForFunction(() => window.__saffron.race().finished, null, { timeout: 300_000, polling: 250 });
  await page.evaluate(() => window.__saffron.autopilot(false, 1));
  r = await race();
  check('player finishes the race', r.finished, `place ${r.place}/${r.field} in ${r.time.toFixed(1)} s`);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${SHOTS}/race-04-finish.png` });
  await page.waitForFunction(() => window.__saffron.race().resultsShown, null, { timeout: 20_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/race-05-results.png` });
  const prof = await page.evaluate(() => JSON.parse(localStorage.getItem('saffron-bay:profile')).race);
  check('level 2 unlocked and stars saved', prof.unlocked === 2 && prof.stars['1'] >= 1, JSON.stringify(prof));
  const statText = await page.locator('.rr-stats').innerText();
  check('results show time, distance, overtakes, collisions', /Time/i.test(statText) && /km/.test(statText) && /Overtakes/i.test(statText) && /Collisions/i.test(statText));

  // Retry restarts in place.
  await page.click('.rr-btn[data-a="retry"]');
  await page.waitForTimeout(500);
  r = await race();
  check('Retry goes back to the grid', r.phase === 'countdown' && !r.finished && (await page.locator('.race-results').count()) === 0);

  // --- Level select ---
  await page.goto(`${BASE}?levels=1&car=sparrow&${Q}`);
  await page.waitForSelector('.lv-card');
  const cards = await page.locator('.lv-card').count();
  const locked = await page.locator('.lv-card.locked').count();
  check('level select shows 10 levels, 8 locked', cards === 10 && locked === 8, `cards=${cards} locked=${locked}`);
  await page.screenshot({ path: `${SHOTS}/race-06-levels.png` });

  // A locked level can't be started from the URL.
  await page.goto(`${BASE}?race=7&car=sparrow&${Q}`);
  await page.waitForSelector('.lv-card');
  check('locked level from URL falls back to level select', true);

  // Garage still works and has the Race button.
  await page.goto(`${BASE}?${Q}`);
  await page.waitForSelector('.g-race');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/race-07-garage.png` });
  check('garage shows Race and Play', (await page.locator('.g-race').count()) === 1 && (await page.locator('.g-play').count()) === 1);

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  console.error(e);
  results.push({ name: 'exception', ok: false });
} finally {
  await browser?.close();
  server.kill();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
