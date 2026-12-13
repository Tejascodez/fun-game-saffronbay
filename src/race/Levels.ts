import type { LayoutId } from '../world/TrackLayouts';

/** How a bot races. */
export type Personality = 'aggressive' | 'balanced' | 'defensive' | 'competitive';

export interface LevelDef {
  id: number;
  name: string;
  /** One-line challenge shown on the level card. */
  challenge: string;
  /** 1 (easy) .. 10 (hardest), shown as pips. */
  difficulty: number;
  layout: LayoutId;
  /** Asphalt width in metres. */
  width: number;
  laps: number;
  /** One entry per bot racer (3–5). */
  bots: Personality[];
  /** Bot skill 0..1: pace on straights, corner speed and how cleanly they drive. */
  skill: number;
  /** Slow non-racing cars on the circuit (lapped traffic to weave through). */
  traffic?: number;
  /** Tyre grip multiplier for every car (1 = dry). */
  grip?: number;
  wet?: boolean;
  /** Road obstacles per kilometre. */
  obstacles?: number;
  /** Speed-boost pads per lap. */
  boosts?: number;
  /** Hits (cars, obstacles, walls) allowed before the car is wrecked and the race is lost. */
  maxMistakes?: number;
  /** The first bot is a named rival a notch faster than the rest. */
  rival?: boolean;
}

export const LEVELS: readonly LevelDef[] = [
  {
    id: 1, name: 'Rookie Run', challenge: 'Learn the ropes on the wide Bay Circuit against 3 easy bots.',
    difficulty: 1, layout: 'bay', width: 14, laps: 2, bots: ['defensive', 'balanced', 'defensive'], skill: 0,
  },
  {
    id: 2, name: 'Speed Rush', challenge: 'Quicker rivals on the twisty Harbour Loop.',
    difficulty: 2, layout: 'harbour', width: 13, laps: 2, bots: ['balanced', 'aggressive', 'balanced'], skill: 0.2,
  },
  {
    id: 3, name: 'Traffic Chaos', challenge: '5 racers plus slow traffic cars to weave through.',
    difficulty: 3, layout: 'bay', width: 14, laps: 2, bots: ['balanced', 'defensive', 'aggressive', 'balanced', 'competitive'],
    skill: 0.3, traffic: 4,
  },
  {
    id: 4, name: 'Sharp Corners', challenge: 'Hairpin switchbacks on a narrow 10 m road.',
    difficulty: 4, layout: 'needle', width: 10, laps: 2, bots: ['balanced', 'competitive', 'defensive', 'aggressive'], skill: 0.42,
  },
  {
    id: 5, name: 'Obstacle Course', challenge: 'Barriers and tyre stacks block the racing line.',
    difficulty: 5, layout: 'harbour', width: 13, laps: 2, bots: ['balanced', 'defensive', 'competitive', 'aggressive'],
    skill: 0.5, obstacles: 7,
  },
  {
    id: 6, name: 'Rival Challenge', challenge: 'Aggressive bots and a rival who hunts you down.',
    difficulty: 6, layout: 'bay', width: 13, laps: 3, bots: ['competitive', 'aggressive', 'aggressive', 'competitive', 'balanced'],
    skill: 0.6, rival: true,
  },
  {
    id: 7, name: 'Slippery Roads', challenge: 'Rain-soaked asphalt: less grip, brake early.',
    difficulty: 7, layout: 'needle', width: 12, laps: 2, bots: ['balanced', 'competitive', 'aggressive', 'defensive'],
    skill: 0.66, grip: 0.62, wet: true,
  },
  {
    id: 8, name: 'Turbo Madness', challenge: 'Hit the boost pads; so will the bots.',
    difficulty: 8, layout: 'grandprix', width: 13, laps: 2, bots: ['aggressive', 'competitive', 'balanced', 'aggressive', 'competitive'],
    skill: 0.76, boosts: 7,
  },
  {
    id: 9, name: 'Survival Race', challenge: 'Obstacles, aggressive bots and only 5 hits allowed.',
    difficulty: 9, layout: 'harbour', width: 12, laps: 2, bots: ['aggressive', 'aggressive', 'competitive', 'aggressive', 'balanced'],
    skill: 0.85, obstacles: 9, maxMistakes: 5, rival: true,
  },
  {
    id: 10, name: 'Championship', challenge: 'The Grand Prix: 3 laps, narrow road, the strongest field.',
    difficulty: 10, layout: 'grandprix', width: 11, laps: 3, bots: ['competitive', 'aggressive', 'balanced', 'competitive', 'aggressive'],
    skill: 1, obstacles: 3, boosts: 4, rival: true,
  },
];

export function levelById(id: number): LevelDef | undefined {
  return LEVELS.find((l) => l.id === id);
}

/** Display names for bots (fictional). */
export const BOT_NAMES = ['Vex', 'Marlo', 'Juno', 'Kade', 'Rook', 'Sable', 'Nova', 'Dex'];
/** Bot paint colours, picked to read clearly against each other and the asphalt. */
export const BOT_COLORS = ['#e8322c', '#2f7bff', '#ffd21f', '#21c47a', '#b05cff', '#19d3e6', '#ff8ac6', '#f4f4f4'];
export const RIVAL_NAME = 'Razor';
