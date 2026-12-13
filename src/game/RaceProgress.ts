/** Saved race-career progress: which levels are open, best stars and times. */
export interface RaceProgress {
  /** Highest level that can be played (1-based). */
  unlocked: number;
  /** Best stars per level id. */
  stars: Record<string, number>;
  /** Best finishing time (s) per level id. */
  best: Record<string, number>;
}

export const LEVEL_COUNT = 10;

export function freshProgress(): RaceProgress {
  return { unlocked: 1, stars: {}, best: {} };
}

/** 0 = didn't finish, 1 = finished, 2 = top 3, 3 = won. */
export function starsFor(place: number, finished: boolean): number {
  if (!finished) return 0;
  return place === 1 ? 3 : place <= 3 ? 2 : 1;
}

/** Coins for a finish: more for higher places and harder levels. */
export function prizeFor(level: number, place: number, finished: boolean): number {
  if (!finished) return 0;
  const base = place === 1 ? 1500 : place === 2 ? 900 : place === 3 ? 600 : 300;
  return Math.round((base * (1 + 0.2 * (level - 1))) / 10) * 10;
}

export interface RecordOutcome {
  stars: number;
  /** Stars beat this level's previous best. */
  improved: boolean;
  newBest: boolean;
  /** A level opened by this result (or null). */
  unlockedLevel: number | null;
  prize: number;
}

/** Applies a race result to the progress (mutates it) and says what changed. */
export function recordResult(p: RaceProgress, level: number, place: number, finished: boolean, time: number): RecordOutcome {
  const key = String(level);
  const stars = starsFor(place, finished);
  const prev = p.stars[key] ?? 0;
  const improved = stars > prev;
  if (improved) p.stars[key] = stars;
  let newBest = false;
  if (finished && (p.best[key] === undefined || time < p.best[key]!)) {
    p.best[key] = time;
    newBest = true;
  }
  let unlockedLevel: number | null = null;
  // Finishing a race opens the next one.
  if (finished && level + 1 <= LEVEL_COUNT && p.unlocked < level + 1) {
    p.unlocked = level + 1;
    unlockedLevel = level + 1;
  }
  return { stars, improved, newBest, unlockedLevel, prize: prizeFor(level, place, finished) };
}

export function isUnlocked(p: RaceProgress, level: number): boolean {
  return level >= 1 && level <= Math.min(LEVEL_COUNT, p.unlocked);
}

/** Fills gaps in a saved (possibly older or hand-edited) progress object. */
export function normaliseProgress(raw: Partial<RaceProgress> | undefined): RaceProgress {
  const p = freshProgress();
  if (!raw || typeof raw !== 'object') return p;
  if (typeof raw.unlocked === 'number' && Number.isFinite(raw.unlocked)) p.unlocked = Math.max(1, Math.min(LEVEL_COUNT, Math.floor(raw.unlocked)));
  if (raw.stars && typeof raw.stars === 'object') for (const [k, v] of Object.entries(raw.stars)) if (typeof v === 'number') p.stars[k] = Math.max(0, Math.min(3, v));
  if (raw.best && typeof raw.best === 'object') for (const [k, v] of Object.entries(raw.best)) if (typeof v === 'number' && v > 0) p.best[k] = v;
  return p;
}
