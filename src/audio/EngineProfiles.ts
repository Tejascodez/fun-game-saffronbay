/**
 * Sound character for each engine id used in vehicles.json (`sound.engine`).
 * Pure data, so the gearbox can be unit tested without Web Audio.
 */
export interface EngineProfile {
  /** When each cylinder fires, as a fraction of the 720° four-stroke cycle. */
  firing: number[];
  idleRpm: number;
  redlineRpm: number;
  gears: number;
  /** Exhaust pulse ring frequency (Hz): low = deep, high = rasp. */
  resonance: number;
  /** Pulse decay (1/s) at idle; longer pulses sound lumpier. */
  decay: number;
  /** Share of noise in each pulse (0..1): grit and intake rasp. */
  noise: number;
  /** Random pulse-to-pulse variation (0..1): a single is lumpy, a V12 is silky. */
  roughness: number;
  /** Low-pass cutoff (Hz) at full load and redline. */
  brightness: number;
  /** Saturation drive (1 = clean). */
  drive: number;
  volume: number;
  /** Chance of crackles and pops when lifting off at high rpm (0..1). */
  pops: number;
}

const even = (n: number) => Array.from({ length: n }, (_, i) => i / n);

export const ENGINE_PROFILES: Record<string, EngineProfile> = {
  // Sparrow hatch: small four, a bit buzzy, no drama.
  inline4_small: {
    firing: even(4), idleRpm: 850, redlineRpm: 6600, gears: 5,
    resonance: 170, decay: 70, noise: 0.22, roughness: 0.08, brightness: 1500, drive: 1.6, volume: 0.75, pops: 0,
  },
  // Vanta V12: twelve even pulses → a smooth, high, howling tone.
  v12: {
    firing: even(12), idleRpm: 1000, redlineRpm: 8700, gears: 7,
    resonance: 260, decay: 95, noise: 0.16, roughness: 0.04, brightness: 3800, drive: 2.2, volume: 0.9, pops: 0.35,
  },
  // Kestrel RR: screaming 14,000 rpm four.
  inline4_sport: {
    firing: even(4), idleRpm: 1400, redlineRpm: 14000, gears: 6,
    resonance: 320, decay: 110, noise: 0.32, roughness: 0.07, brightness: 4200, drive: 2.6, volume: 0.8, pops: 0.6,
  },
  // Tempest GP: big-bang V4, uneven firing (0°, 90°, 290°, 380° of 720°) → hard, growly scream.
  v4_gp: {
    firing: [0, 0.125, 0.403, 0.528], idleRpm: 1800, redlineRpm: 18000, gears: 6,
    resonance: 300, decay: 100, noise: 0.34, roughness: 0.1, brightness: 4600, drive: 2.8, volume: 0.85, pops: 0.7,
  },
  // Nomad 900: parallel twin with a 270° crank → uneven "V-twin-like" beat.
  twin_adv: {
    firing: [0, 0.375], idleRpm: 1250, redlineRpm: 9800, gears: 6,
    resonance: 140, decay: 50, noise: 0.28, roughness: 0.14, brightness: 2200, drive: 2.1, volume: 0.85, pops: 0.3,
  },
  // Dune Rally 450: one big cylinder, thumpy and barky.
  single_rally: {
    firing: [0], idleRpm: 1600, redlineRpm: 10500, gears: 6,
    resonance: 115, decay: 36, noise: 0.38, roughness: 0.2, brightness: 2400, drive: 2.5, volume: 0.85, pops: 0.5,
  },
};

export function engineProfile(id: string): EngineProfile {
  return ENGINE_PROFILES[id] ?? ENGINE_PROFILES.inline4_small!;
}
