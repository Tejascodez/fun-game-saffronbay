import { kmhToMs } from '../core/math';
import type { VehicleStats } from '../vehicles/VehicleStats';
import { type AudioBus, whenAudioReady } from './AudioBus';
import { type EngineProfile, engineProfile } from './EngineProfiles';
import { ENGINE_WORKLET_NAME } from './engineWorklet';
import { Gearbox } from './Gearbox';

/** Smoothing time constant for parameter changes (s). */
const GLIDE = 0.03;

/**
 * One engine voice: pulse synth → saturation → low-pass (opens with load and revs)
 * → high-pass (removes rumble) → gain → master.
 */
export class Voice {
  readonly node: AudioWorkletNode;
  private filter: BiquadFilterNode;
  private gain: GainNode;
  private rpmParam: AudioParam;
  private loadParam: AudioParam;

  constructor(private bus: AudioBus, private p: EngineProfile) {
    const { ctx } = bus;
    this.node = new AudioWorkletNode(ctx, ENGINE_WORKLET_NAME, {
      numberOfInputs: 0,
      outputChannelCount: [1],
      processorOptions: { ...p },
    });
    this.rpmParam = this.node.parameters.get('rpm')!;
    this.loadParam = this.node.parameters.get('load')!;
    this.rpmParam.value = p.idleRpm;

    const shaper = ctx.createWaveShaper();
    shaper.curve = saturationCurve(p.drive);
    shaper.oversample = '2x';
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.Q.value = 0.9;
    this.filter.frequency.value = p.brightness * 0.3;
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 35;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.node.connect(shaper).connect(this.filter).connect(highpass).connect(this.gain).connect(bus.master);
  }

  set(rpm: number, load: number, at = this.bus.ctx.currentTime): void {
    const p = this.p;
    const revs = (rpm - p.idleRpm) / (p.redlineRpm - p.idleRpm);
    this.rpmParam.setTargetAtTime(rpm, at, GLIDE);
    this.loadParam.setTargetAtTime(load, at, GLIDE);
    this.filter.frequency.setTargetAtTime(p.brightness * (0.25 + 0.45 * load + 0.3 * revs), at, GLIDE);
    this.gain.gain.setTargetAtTime(p.volume * (0.5 + 0.32 * load + 0.18 * revs), at, GLIDE);
  }

  fadeOutAndStop(seconds = 0.25): void {
    const t = this.bus.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setTargetAtTime(0, t, seconds / 4);
    setTimeout(() => {
      this.node.port.postMessage('stop');
      this.node.disconnect();
    }, seconds * 1000 + 100);
  }
}

function saturationCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(n);
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

/** The player vehicle's engine: a sound-only gearbox driving one synth voice. */
export class EngineSound {
  readonly profile: EngineProfile;
  private gearbox: Gearbox;
  private voice: Voice | null = null;
  private disposed = false;
  rpm: number;
  gearLabel = 'N';

  constructor(stats: VehicleStats) {
    this.profile = engineProfile(stats.sound.engine);
    this.gearbox = new Gearbox(this.profile, kmhToMs(stats.topSpeedKmh), kmhToMs(stats.reverseTopKmh));
    this.rpm = this.profile.idleRpm;
    void whenAudioReady().then((bus) => {
      if (!this.disposed) this.voice = new Voice(bus, this.profile);
    });
  }

  /** Call once per rendered frame with the vehicle's state. */
  update(dt: number, forwardSpeedMs: number, throttle: number, reversing: boolean): void {
    const s = this.gearbox.update(dt, forwardSpeedMs, throttle, reversing);
    this.rpm = s.rpm;
    this.gearLabel = s.gearLabel;
    this.voice?.set(s.rpm, s.load);
  }

  dispose(): void {
    this.disposed = true;
    this.voice?.fadeOutAndStop();
    this.voice = null;
  }
}

let previewVoice: Voice | null = null;

/** Short "blip" of an engine for the start screen: idle, rev, settle, fade. */
export function previewEngine(stats: VehicleStats): void {
  void whenAudioReady().then((bus) => {
    previewVoice?.fadeOutAndStop(0.15);
    const p = engineProfile(stats.sound.engine);
    const v = (previewVoice = new Voice(bus, p));
    const t = bus.ctx.currentTime;
    const peak = p.idleRpm + (p.redlineRpm - p.idleRpm) * 0.72;
    v.set(p.idleRpm, 0.1, t);
    v.set(peak, 1, t + 0.25);
    v.set(p.idleRpm * 1.15, 0, t + 0.6);
    v.set(p.idleRpm, 0.05, t + 1.1);
    setTimeout(() => { if (previewVoice === v) { v.fadeOutAndStop(0.5); previewVoice = null; } }, 1900);
  });
}

export function stopEnginePreview(): void {
  previewVoice?.fadeOutAndStop(0.2);
  previewVoice = null;
}
