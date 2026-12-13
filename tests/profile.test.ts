import { describe, expect, it } from 'vitest';
import { Profile, STARTING_COINS, levelFromXp, xpForLevel } from '../src/game/Profile';
import { isUnlocked, starsFor } from '../src/game/RaceProgress';
import { MAX_UPGRADE, STAT_KEYS, UPGRADE_COSTS, applyUpgrades, statPercent } from '../src/game/Upgrades';
import { loadVehicleTable, validateVehicle } from '../src/vehicles/VehicleStats';

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

const table = loadVehicleTable();
const vanta = table.get('vanta')!;
const all = [...table.values()];

describe('upgrades', () => {
  it('no upgrades leaves stats unchanged', () => {
    expect(applyUpgrades(vanta, {})).toEqual(vanta);
  });

  it('each stat improves the matching physics value', () => {
    const up = applyUpgrades(vanta, { speed: 2, acceleration: 2, handling: 2, grip: 2 });
    expect(up.topSpeedKmh).toBeGreaterThan(vanta.topSpeedKmh);
    expect(up.zeroTo100s).toBeLessThan(vanta.zeroTo100s);
    expect(up.sideGrip).toBeGreaterThan(vanta.sideGrip);
    expect(up.steerRate).toBeGreaterThan(vanta.steerRate);
    expect(up.grip).toBeGreaterThan(vanta.grip);
  });

  it('fully upgraded vehicles are still valid', () => {
    const max = Object.fromEntries(STAT_KEYS.map((k) => [k, MAX_UPGRADE]));
    for (const v of all) expect(validateVehicle(applyUpgrades(v, max))).toEqual([]);
  });

  it('levels are clamped', () => {
    expect(applyUpgrades(vanta, { speed: 99 })).toEqual(applyUpgrades(vanta, { speed: MAX_UPGRADE }));
  });

  it('percentages stay within 1..100 and the best full build hits 100', () => {
    for (const k of STAT_KEYS) {
      for (const v of all) {
        const p = statPercent(v, k, all);
        expect(p).toBeGreaterThan(0);
        expect(p).toBeLessThanOrEqual(100);
      }
      const best = Math.max(...all.map((v) => statPercent(applyUpgrades(v, { [k]: MAX_UPGRADE }), k, all)));
      expect(best).toBe(100);
    }
  });
});

describe('profile', () => {
  it('starts with coins and level 1', () => {
    const p = new Profile(memoryStorage());
    expect(p.data.coins).toBe(STARTING_COINS);
    expect(levelFromXp(p.data.xp).level).toBe(1);
  });

  it('buying an upgrade spends coins and saves', () => {
    const st = memoryStorage();
    const p = new Profile(st);
    expect(p.buyUpgrade('vanta', 'speed')).toBe(true);
    expect(p.data.coins).toBe(STARTING_COINS - UPGRADE_COSTS[0]);
    expect(new Profile(st).levels('vanta').speed).toBe(1);
  });

  it('refuses upgrades it cannot afford or that are maxed', () => {
    const p = new Profile(memoryStorage());
    p.data.coins = 100;
    expect(p.buyUpgrade('vanta', 'grip')).toBe(false);
    p.data.coins = 1e9;
    for (let i = 0; i < MAX_UPGRADE; i++) expect(p.buyUpgrade('vanta', 'grip')).toBe(true);
    expect(p.buyUpgrade('vanta', 'grip')).toBe(false);
    expect(p.nextCost('vanta', 'grip')).toBeNull();
  });

  it('driving earns coins and xp, and reports level-ups', () => {
    const p = new Profile(memoryStorage());
    expect(p.earn(1000)).toBe(0); // 1 km → 100 coins, 200 xp
    expect(Math.floor(p.data.coins)).toBe(STARTING_COINS + 100);
    expect(p.earn(5 * xpForLevel(1))).toBe(1);
  });

  it('level maths', () => {
    expect(levelFromXp(0)).toEqual({ level: 1, into: 0, need: 1000 });
    expect(levelFromXp(1500)).toEqual({ level: 2, into: 500, need: 2000 });
    expect(levelFromXp(3000)).toEqual({ level: 3, into: 0, need: 3000 });
  });

  it('survives a corrupt save', () => {
    const st = memoryStorage();
    st.setItem('saffron-bay:profile', '{nope');
    expect(new Profile(st).data.coins).toBe(STARTING_COINS);
  });
});

describe('race progress', () => {
  it('starts with only level 1 open', () => {
    const p = new Profile(memoryStorage());
    expect(p.data.race.unlocked).toBe(1);
    expect(isUnlocked(p.data.race, 1)).toBe(true);
    expect(isUnlocked(p.data.race, 2)).toBe(false);
  });

  it('stars: finish = 1, top 3 = 2, win = 3, DNF = 0', () => {
    expect(starsFor(1, true)).toBe(3);
    expect(starsFor(3, true)).toBe(2);
    expect(starsFor(4, true)).toBe(1);
    expect(starsFor(1, false)).toBe(0);
  });

  it('finishing unlocks the next level, keeps best stars and times, pays a prize, and saves', () => {
    const store = memoryStorage();
    const p = new Profile(store);
    const coins = p.data.coins;
    const a = p.recordRace(1, 4, true, 120);
    expect(a.unlockedLevel).toBe(2);
    expect(a.stars).toBe(1);
    expect(p.data.coins).toBe(coins + a.prize);
    const b = p.recordRace(1, 1, true, 130);
    expect(b.stars).toBe(3);
    expect(b.unlockedLevel).toBeNull();
    expect(b.newBest).toBe(false);
    p.recordRace(1, 5, true, 110);
    expect(p.data.race.stars['1']).toBe(3); // worse result doesn't lower stars
    expect(p.data.race.best['1']).toBe(110);
    // Persisted and reloaded.
    const again = new Profile(store);
    expect(again.data.race).toEqual(p.data.race);
  });

  it('a wrecked / unfinished race unlocks nothing', () => {
    const p = new Profile(memoryStorage());
    const o = p.recordRace(1, 4, false, 50);
    expect(o.unlockedLevel).toBeNull();
    expect(o.prize).toBe(0);
    expect(p.data.race.unlocked).toBe(1);
  });

  it('old saves without race data load with defaults; bad values are cleaned', () => {
    const store = memoryStorage();
    store.setItem('saffron-bay:profile', JSON.stringify({ coins: 42, xp: 0, car: 'sparrow', paints: {}, upgrades: {} }));
    expect(new Profile(store).data.race).toEqual({ unlocked: 1, stars: {}, best: {} });
    store.setItem('saffron-bay:profile', JSON.stringify({ coins: 42, race: { unlocked: 99, stars: { 1: 7 }, best: { 1: -3 } } }));
    expect(new Profile(store).data.race).toEqual({ unlocked: 10, stars: { 1: 3 }, best: {} });
  });
});
