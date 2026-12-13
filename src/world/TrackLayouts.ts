/**
 * Circuit centre-lines (x, z control points of a closed centripetal Catmull-Rom spline).
 * All fit inside the ±600 m world and keep at least ~35 m between non-adjacent sections
 * (checked in tests/track.test.ts).
 */
export type LayoutId = 'bay' | 'harbour' | 'needle' | 'grandprix';

export interface TrackLayout {
  id: LayoutId;
  name: string;
  points: [number, number][];
}

export const LAYOUTS: Record<LayoutId, TrackLayout> = {
  /** The original phase-1 test circuit: long straight, hairpin, fast sweepers and a chicane (~1.6 km). */
  bay: {
    id: 'bay',
    name: 'Bay Circuit',
    points: [
      [0, -200], [120, -200], [220, -150], [250, -40], [200, 40], [120, 60], [80, 130],
      [140, 200], [60, 260], [-80, 250], [-160, 180], [-200, 60], [-150, -40], [-220, -120], [-150, -200],
    ],
  },
  /** Tighter and twistier, with an S-bend and a double-apex right (~2.0 km). */
  harbour: {
    id: 'harbour',
    name: 'Harbour Loop',
    points: [
      [0, -260], [150, -260], [260, -200], [300, -90], [220, -20], [280, 60], [260, 170], [150, 220],
      [90, 150], [10, 180], [-60, 280], [-180, 250], [-230, 140], [-160, 60], [-250, -30], [-250, -170], [-140, -250],
    ],
  },
  /** Two hairpin switchbacks and a narrow infield (~2.1 km). */
  needle: {
    id: 'needle',
    name: 'Needle Switchbacks',
    points: [
      [0, -230], [170, -230], [230, -190], [210, -140], [80, -120], [60, -70], [190, -45], [240, 10],
      [200, 70], [60, 85], [40, 140], [180, 165], [210, 230], [140, 275], [-100, 270], [-185, 205],
      [-120, 120], [-210, 50], [-215, -150], [-120, -225],
    ],
  },
  /** The longest, most technical lap: fast esses, a hairpin and a long back straight (~2.8 km). */
  grandprix: {
    id: 'grandprix',
    name: 'Saffron Grand Prix',
    points: [
      [0, -340], [200, -340], [340, -280], [380, -160], [300, -90], [360, 0], [420, 120], [340, 220],
      [220, 200], [160, 280], [40, 340], [-120, 330], [-220, 260], [-160, 170], [-260, 110], [-360, 160],
      [-420, 60], [-380, -80], [-280, -140], [-300, -260], [-180, -340],
    ],
  },
};
