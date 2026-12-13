// Browser smoke test: serves the production build, drives the car with simulated
// keyboard input in headless Chromium, checks behaviour and saves screenshots.
// Usage: npm run build && npm run smoke
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 4173;
const URL = `http://localhost:${PORT}/?car=vanta&quality=${process.env.QUALITY ?? 'high'}`;
const SHOTS = 'screenshots';
mkdirSync(SHOTS, { recursive: true });

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(URL)).ok) return; } catch {}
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

  await page.goto(URL);
  await page.waitForFunction(() => window.__saffron?.ready === true, null, { timeout: 90_000 });
  check('game boots and exposes debug hook', true);

  const g = (expr) => page.evaluate(expr);
  const sim = () => g(() => window.__saffron.simTime);
  const waitSim = async (seconds) => {
    const start = await sim();
    await page.waitForFunction((t) => window.__saffron.simTime >= t, start + seconds, { timeout: 120_000, polling: 50 });
  };

  await waitSim(1.5); // settle on suspension
  const rest = await g(() => ({ wheels: window.__saffron.wheelsOnGround(), y: window.__saffron.position().y, up: window.__saffron.upY() }));
  check('car settles on 4 wheels', rest.wheels === 4 && rest.up > 0.99, `wheels=${rest.wheels} y=${rest.y.toFixed(2)} up=${rest.up.toFixed(3)}`);
  await page.screenshot({ path: `${SHOTS}/01-spawn.png` });

  const p0 = await g(() => window.__saffron.position());
  await page.keyboard.down('KeyW');
  await waitSim(4);
  const v4 = await g(() => window.__saffron.speedKmh());
  await waitSim(4);
  const v8 = await g(() => window.__saffron.speedKmh());
  check('accelerates with W', v4 > 45 && v8 > v4, `4s=${v4.toFixed(0)} km/h, 8s=${v8.toFixed(0)} km/h`);
  await page.screenshot({ path: `${SHOTS}/02-driving.png` });

  const pA = await g(() => window.__saffron.position());
  const dirA = Math.atan2(pA.x - p0.x, pA.z - p0.z);
  await page.keyboard.down('KeyA');
  await waitSim(1.5);
  await page.keyboard.up('KeyA');
  await waitSim(0.5);
  const pB = await g(() => window.__saffron.position());
  await waitSim(0.5);
  const pC = await g(() => window.__saffron.position());
  const dirC = Math.atan2(pC.x - pB.x, pC.z - pB.z);
  let turn = dirC - dirA;
  while (turn > Math.PI) turn -= 2 * Math.PI;
  while (turn < -Math.PI) turn += 2 * Math.PI;
  // Heading yaw (atan2(x, z)) increases when turning left (toward +X when facing +Z).
  check('A steers left', turn > 0.15, `heading change ${(turn * 57.3).toFixed(0)}°`);
  await page.screenshot({ path: `${SHOTS}/03-cornering.png` });

  const spin = await g(() => window.__saffron.wheelSpin());
  check('wheel spin sign is positive when driving forward', spin > 0, `rotation=${spin.toFixed(1)} rad`);

  await page.keyboard.up('KeyW');
  const vb0 = await g(() => window.__saffron.speedKmh());
  await page.keyboard.down('KeyS');
  await waitSim(2);
  const vb2 = await g(() => window.__saffron.speedKmh());
  check('S brakes while moving forward', vb0 > 30 && vb2 < vb0 - 30, `${vb0.toFixed(0)} → ${vb2.toFixed(0)} km/h in 2 s`);
  await waitSim(5);
  const vr = await g(() => window.__saffron.speedKmh());
  check('S reverses once stopped', vr < -5, `${vr.toFixed(1)} km/h`);
  await page.keyboard.up('KeyS');
  await waitSim(2);

  // Handbrake turn from roughly 60 km/h
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__saffron.speedKmh() > 60, null, { timeout: 120_000, polling: 50 });
  const yaw0 = await g(() => window.__saffron.yaw());
  await page.keyboard.down('Space');
  await page.keyboard.down('KeyD');
  const tHb = await sim();
  await waitSim(1.0);
  const yaw1 = await g(() => window.__saffron.yaw());
  const hbTime = (await sim()) - tHb;
  await page.keyboard.up('Space');
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyW');
  await page.screenshot({ path: `${SHOTS}/04-handbrake.png` });
  let dyaw = yaw1 - yaw0;
  while (dyaw > Math.PI) dyaw -= 2 * Math.PI;
  while (dyaw < -Math.PI) dyaw += 2 * Math.PI;
  const upAfterDrift = await g(() => window.__saffron.upY());
  check('handbrake turn rotates the car and stays upright', Math.abs(dyaw) > 0.5 && upAfterDrift > 0.8,
    `yaw ${(dyaw * 57.3).toFixed(0)}° in ${hbTime.toFixed(2)} s, up=${upAfterDrift.toFixed(2)}`);
  await waitSim(3);

  const modes = [];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('KeyC');
    await waitSim(0.6);
    modes.push(await g(() => window.__saffron.cameraMode()));
    await page.screenshot({ path: `${SHOTS}/05-camera-${modes.at(-1)}.png` });
  }
  check('C cycles cameras', modes.join(',') === 'far,hood,chase', modes.join(','));

  const hasMini = await page.locator('#minimap canvas').isVisible();
  const spectators = await g(() => window.__saffron.spectators());
  check('grandstands populated with spectators', spectators > 500, `${spectators} spectators`);
  await page.keyboard.press('KeyM');
  await waitSim(0.5);
  const mapOpen = await g(() => window.__saffron.mapOpen());
  await page.screenshot({ path: `${SHOTS}/06-fullmap.png` });
  await page.keyboard.press('KeyM');
  await waitSim(0.3);
  const mapClosed = !(await g(() => window.__saffron.mapOpen()));
  check('square minimap visible, M expands to whole track', hasMini && mapOpen && mapClosed, `mini=${hasMini} open=${mapOpen} closed=${mapClosed}`);

  await page.keyboard.press('KeyR');
  await waitSim(1.5);
  const afterReset = await g(() => ({ up: window.__saffron.upY(), wheels: window.__saffron.wheelsOnGround() }));
  check('R resets the car upright', afterReset.up > 0.99 && afterReset.wheels === 4, `up=${afterReset.up.toFixed(3)} wheels=${afterReset.wheels}`);

  const fps = await g(() => window.__saffron.fps);
  console.log(`info  headless software-GL fps: ${fps.toFixed(1)} (not representative of real GPU)`);
  check('no console or page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
} catch (e) {
  check('smoke run completed', false, e instanceof Error ? e.message : String(e));
} finally {
  await browser?.close();
  server.kill();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed. Screenshots in ${SHOTS}/`);
process.exit(failed ? 1 : 0);
