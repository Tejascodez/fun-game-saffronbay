import type { VehicleStats } from '../vehicles/VehicleStats';

/** The four stats shown in the garage, each upgradable from level 0 to MAX_UPGRADE. */
export const STAT_KEYS = ['speed', 'handling', 'acceleration', 'grip'] as const;
export type StatKey = (typeof STAT_KEYS)[number];
export type UpgradeLevels = Partial<Record<StatKey, number>>;

export const STAT_LABELS: Record<StatKey, string> = {
  speed: 'Speed', handling: 'Handling', acceleration: 'Acceleration', grip: 'Road Grip',
};

export const MAX_UPGRADE = 5;
/** Coins for the next level, indexed by the current level. */
export const UPGRADE_COSTS = [800, 1500, 2500, 4000, 6000] as const;

export function upgradeCost(level: number): number | null {
  return level >= MAX_UPGRADE ? null : UPGRADE_COSTS[level] ?? null;
}

/** Physics stats after upgrades. Each level is a modest step so a fully built car still feels like itself. */
export function applyUpgrades(base: VehicleStats, levels: UpgradeLevels = {}): VehicleStats {
  const lv = (k: StatKey) => Math.max(0, Math.min(MAX_UPGRADE, Math.round(levels[k] ?? 0)));
  const s = lv('speed'), h = lv('handling'), a = lv('acceleration'), g = lv('grip');
  return {
    ...base,
    topSpeedKmh: Math.round(base.topSpeedKmh * (1 + 0.04 * s)),
    zeroTo100s: +(base.zeroTo100s * (1 - 0.05 * a)).toFixed(2),
    sideGrip: +(base.sideGrip * (1 + 0.04 * h)).toFixed(3),
    steerRate: +(base.steerRate * (1 + 0.05 * h)).toFixed(3),
    grip: +(base.grip * (1 + 0.04 * g)).toFixed(3),
  };
}

/** Raw "bigger is better" figure for each stat, used for the garage bars. */
export function statValue(s: VehicleStats, key: StatKey): number {
  switch (key) {
    case 'speed': return s.topSpeedKmh;
    case 'acceleration': return 1 / s.zeroTo100s;
    case 'handling': return s.sideGrip * s.steerRate;
    case 'grip': return s.grip;
  }
}

/**
 * Stat as a percentage of the best any vehicle can reach fully upgraded, so bars
 * compare across the whole garage and the very best build reaches 100 %.
 */
export function statPercent(s: VehicleStats, key: StatKey, all: VehicleStats[]): number {
  const best = Math.max(...all.map((v) => statValue(applyUpgrades(v, { [key]: MAX_UPGRADE }), key)));
  return Math.round((statValue(s, key) / best) * 100);
}
