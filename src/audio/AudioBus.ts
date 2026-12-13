import { ENGINE_WORKLET_SOURCE } from './engineWorklet';

/**
 * One shared AudioContext for the game. Browsers only allow audio after a user gesture,
 * so the context is created by `unlockAudio()` from a click/key handler; anything that
 * wants sound awaits `whenAudioReady()`.
 */
export interface AudioBus {
  ctx: AudioContext;
  /** Everything connects here; mute fades this. */
  master: GainNode;
}

const MUTE_KEY = 'saffron-bay:muted';
const VOLUME = 0.7;

let bus: AudioBus | null = null;
let resolveReady: (b: AudioBus) => void;
const ready = new Promise<AudioBus>((r) => { resolveReady = r; });
let muted = localStorage.getItem(MUTE_KEY) === '1';

/** Resolves once audio is unlocked and the engine worklet is loaded. Never rejects. */
export function whenAudioReady(): Promise<AudioBus> {
  return ready;
}

export function audioBus(): AudioBus | null {
  return bus;
}

/** Call from inside a user-gesture handler. Safe to call repeatedly. */
export function unlockAudio(): void {
  if (bus) {
    if (bus.ctx.state === 'suspended' && !document.hidden) void bus.ctx.resume();
    return;
  }
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return;
  const ctx = new Ctor({ latencyHint: 'interactive' });
  if (!ctx.audioWorklet) return; // very old browser: play silently

  const master = ctx.createGain();
  master.gain.value = muted ? 0 : VOLUME;
  // Gentle limiter so several sounds together never clip.
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 8;
  limiter.ratio.value = 6;
  limiter.attack.value = 0.004;
  limiter.release.value = 0.15;
  master.connect(limiter).connect(ctx.destination);
  bus = { ctx, master };

  // Silence the game while its tab is in the background.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void ctx.suspend();
    else void ctx.resume();
  });

  const url = URL.createObjectURL(new Blob([ENGINE_WORKLET_SOURCE], { type: 'text/javascript' }));
  ctx.audioWorklet.addModule(url)
    .then(() => resolveReady(bus!))
    .catch((err: unknown) => console.warn('Engine audio unavailable', err))
    .finally(() => URL.revokeObjectURL(url));
  void ctx.resume();
}

/** Unlocks audio on the first click, tap or key press anywhere. */
export function unlockAudioOnFirstGesture(): void {
  const go = () => {
    unlockAudio();
    window.removeEventListener('pointerdown', go, true);
    window.removeEventListener('keydown', go, true);
  };
  window.addEventListener('pointerdown', go, true);
  window.addEventListener('keydown', go, true);
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(m: boolean): void {
  muted = m;
  localStorage.setItem(MUTE_KEY, m ? '1' : '0');
  if (bus) bus.master.gain.setTargetAtTime(m ? 0 : VOLUME, bus.ctx.currentTime, 0.05);
}
