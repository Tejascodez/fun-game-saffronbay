import { type RaceProgress, type RecordOutcome, freshProgress, normaliseProgress, recordResult } from './RaceProgress';
import { type StatKey, type UpgradeLevels, MAX_UPGRADE, upgradeCost } from './Upgrades';

/** The player's saved progress (browser localStorage; no backend). */
export interface ProfileData {
  coins: number;
  xp: number;
  car: string;
  paints: Record<string, string>;
  upgrades: Record<string, UpgradeLevels>;
  /** Race career: unlocked levels, stars, best times. */
  race: RaceProgress;
}

const KEY = 'saffron-bay:profile';
const OLD_CHOICE_KEY = 'saffron-bay:choice';
export const STARTING_COINS = 5000;
/** Driving rewards. */
export const METERS_PER_COIN = 10;
export const METERS_PER_XP = 5;

/** XP needed to go from `level` to the next one. */
export function xpForLevel(level: number): number {
  return 1000 * level;
}

/** Level (from 1), XP into that level, and XP the level needs. */
export function levelFromXp(xp: number): { level: number; into: number; need: number } {
  let level = 1;
  let left = Math.max(0, Math.floor(xp));
  while (left >= xpForLevel(level)) {
    left -= xpForLevel(level);
    level++;
  }
  return { level, into: left, need: xpForLevel(level) };
}

function fresh(storage: Pick<Storage, 'getItem'>): ProfileData {
  const p: ProfileData = { coins: STARTING_COINS, xp: 0, car: 'vanta', paints: {}, upgrades: {}, race: freshProgress() };
  // Carry over the car and colours picked on the old start screen.
  try {
    const old = JSON.parse(storage.getItem(OLD_CHOICE_KEY) ?? 'null') as { car?: string; paints?: Record<string, string> } | null;
    if (old?.car) p.car = old.car;
    if (old?.paints) p.paints = { ...old.paints };
  } catch { /* ignore */ }
  return p;
}

export class Profile {
  data: ProfileData;

  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
    this.data = this.load();
  }

  private load(): ProfileData {
    try {
      const raw = JSON.parse(this.storage.getItem(KEY) ?? 'null') as Partial<ProfileData> | null;
      if (raw && typeof raw.coins === 'number') {
        return { ...fresh(this.storage), ...raw, paints: { ...raw.paints }, upgrades: { ...raw.upgrades }, race: normaliseProgress(raw.race) };
      }
    } catch { /* corrupt save: start over */ }
    return fresh(this.storage);
  }

  save(): void {
    this.storage.setItem(KEY, JSON.stringify(this.data));
  }

  levels(carId: string): UpgradeLevels {
    return this.data.upgrades[carId] ?? {};
  }

  /** Cost of the next level of a stat, or null when maxed. */
  nextCost(carId: string, key: StatKey): number | null {
    return upgradeCost(this.levels(carId)[key] ?? 0);
  }

  /** Buys one level if affordable. Returns whether it happened. */
  buyUpgrade(carId: string, key: StatKey): boolean {
    const cost = this.nextCost(carId, key);
    if (cost === null || this.data.coins < cost) return false;
    const lv = { ...this.levels(carId) };
    lv[key] = Math.min(MAX_UPGRADE, (lv[key] ?? 0) + 1);
    this.data.upgrades[carId] = lv;
    this.data.coins -= cost;
    this.save();
    return true;
  }

  /** Records a finished (or failed) race: stars, best time, unlocks and prize money. Saves. */
  recordRace(level: number, place: number, finished: boolean, time: number): RecordOutcome {
    const out = recordResult(this.data.race, level, place, finished, time);
    this.data.coins += out.prize;
    this.save();
    return out;
  }

  /** Rewards for distance driven. Returns how many levels were gained. */
  earn(meters: number): number {
    if (meters <= 0) return 0;
    const before = levelFromXp(this.data.xp).level;
    this.data.coins += meters / METERS_PER_COIN;
    this.data.xp += meters / METERS_PER_XP;
    return levelFromXp(this.data.xp).level - before;
  }
}

/** One shared profile for the page. */
let shared: Profile | null = null;
export function profile(): Profile {
  return (shared ??= new Profile());
}
