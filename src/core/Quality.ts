export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra';

export interface QualitySettings {
  preset: QualityPreset;
  maxPixelRatio: number;
  shadowMapSize: number;
  shadowDistance: number;
  msaaSamples: number;
  bloom: boolean;
  anisotropy: number;
  /** Screen-space ambient occlusion (GTAO): costs a second geometry pass, so ultra only. */
  ao: boolean;
  /** Number of trees planted around the circuit. */
  trees: number;
}

export const QUALITY: Record<QualityPreset, QualitySettings> = {
  low: { preset: 'low', maxPixelRatio: 1.25, shadowMapSize: 1024, shadowDistance: 30, msaaSamples: 0, bloom: false, anisotropy: 2, ao: false, trees: 1200 },
  medium: { preset: 'medium', maxPixelRatio: 1, shadowMapSize: 2048, shadowDistance: 40, msaaSamples: 2, bloom: true, anisotropy: 4, ao: false, trees: 2200 },
  high: { preset: 'high', maxPixelRatio: 1.5, shadowMapSize: 2048, shadowDistance: 50, msaaSamples: 4, bloom: true, anisotropy: 8, ao: false, trees: 3000 },
  ultra: { preset: 'ultra', maxPixelRatio: 2, shadowMapSize: 4096, shadowDistance: 70, msaaSamples: 4, bloom: true, anisotropy: 16, ao: true, trees: 3500 },
};

/** Phones and tablets: touch-first devices with small screens. */
export function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const small = Math.min(window.screen.width, window.screen.height) < 900;
  return (coarse && small) || /Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent);
}

/** Preset from ?quality=…, else low on phones and high elsewhere. */
export function defaultQuality(param: string | null): QualitySettings {
  return qualityFromString(param, isMobileDevice() ? 'low' : 'high');
}

export function qualityFromString(s: string | null | undefined, fallback: QualityPreset = 'high'): QualitySettings {
  return s && s in QUALITY ? QUALITY[s as QualityPreset] : QUALITY[fallback];
}
