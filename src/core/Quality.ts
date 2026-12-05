export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra';

export interface QualitySettings {
  preset: QualityPreset;
  maxPixelRatio: number;
  shadowMapSize: number;
  shadowDistance: number;
  msaaSamples: number;
  bloom: boolean;
  anisotropy: number;
}

export const QUALITY: Record<QualityPreset, QualitySettings> = {
  low: { preset: 'low', maxPixelRatio: 1, shadowMapSize: 1024, shadowDistance: 30, msaaSamples: 0, bloom: false, anisotropy: 2 },
  medium: { preset: 'medium', maxPixelRatio: 1, shadowMapSize: 2048, shadowDistance: 40, msaaSamples: 2, bloom: true, anisotropy: 4 },
  high: { preset: 'high', maxPixelRatio: 1.5, shadowMapSize: 2048, shadowDistance: 50, msaaSamples: 4, bloom: true, anisotropy: 8 },
  ultra: { preset: 'ultra', maxPixelRatio: 2, shadowMapSize: 4096, shadowDistance: 70, msaaSamples: 4, bloom: true, anisotropy: 16 },
};

export function qualityFromString(s: string | null | undefined, fallback: QualityPreset = 'high'): QualitySettings {
  return s && s in QUALITY ? QUALITY[s as QualityPreset] : QUALITY[fallback];
}
