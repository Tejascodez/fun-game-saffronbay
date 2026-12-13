/**
 * AudioWorklet that synthesises an engine from its firing pulses.
 *
 * Every time a cylinder fires, a short exhaust "pulse" starts: a damped sine at the
 * exhaust resonance plus a burst of noise. At idle the pulses are separate thumps; as rpm
 * climbs they overlap into a tone at the firing frequency (rpm/60 × cylinders/2), which is
 * what gives each engine layout its character. Inline as a string so it loads from a Blob
 * URL without a separate build step.
 */
export const ENGINE_WORKLET_NAME = 'saffron-engine';

export const ENGINE_WORKLET_SOURCE = /* js */ `
const MAX_PULSES = 48;

class EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 1000, minValue: 0, maxValue: 20000, automationRate: 'k-rate' },
      { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor(options) {
    super();
    const p = options.processorOptions;
    this.firing = p.firing;
    this.resonance = p.resonance;
    this.decay = p.decay;
    this.noise = p.noise;
    this.roughness = p.roughness;
    this.redline = p.redlineRpm;
    this.pops = p.pops;
    this.phase = 0;
    // Pulse pool: age in samples (-1 = free), amplitude, noise share, decay envelope and its per-sample factor.
    this.t = new Float32Array(MAX_PULSES).fill(-1);
    this.amp = new Float32Array(MAX_PULSES);
    this.nz = new Float32Array(MAX_PULSES);
    this.env = new Float32Array(MAX_PULSES);
    this.mul = new Float32Array(MAX_PULSES);
    this.att = new Float32Array(MAX_PULSES);
    this.attMul = Math.exp(-4000 / sampleRate); // ~0.25 ms attack so pulses don't click
    this.next = 0;
    this.seed = 12345;
    this.alive = true;
    this.port.onmessage = (e) => { if (e.data === 'stop') this.alive = false; };
  }

  rand() { // xorshift, -1..1
    let x = this.seed;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.seed = x;
    return ((x >>> 0) / 4294967295) * 2 - 1;
  }

  fire(load, rpm, firingRate) {
    const i = this.next;
    this.next = (this.next + 1) % MAX_PULSES;
    const jitter = 1 + this.rand() * this.roughness;
    let amp = (0.5 + 0.5 * load) * jitter;
    let nz = this.noise * (0.6 + 0.6 * load);
    // Pulses get shorter as they come faster, so high revs stay clean instead of smearing.
    let dk = Math.max(this.decay, firingRate * 1.3);
    // Overrun crackle: lifting off at high revs sometimes lights fuel in the exhaust.
    if (this.pops > 0 && load < 0.08 && rpm > this.redline * 0.4 && Math.random() < this.pops * 0.05) {
      amp = 1.6 + Math.random();
      nz = 1.2;
      dk = Math.max(25, this.decay * 0.5);
    }
    this.t[i] = 0; this.amp[i] = amp; this.nz[i] = nz;
    this.env[i] = 1; this.mul[i] = Math.exp(-dk / sampleRate); this.att[i] = 1;
  }

  process(_inputs, outputs, params) {
    const out = outputs[0][0];
    if (!out) return this.alive;
    const rpm = params.rpm[0];
    const load = params.load[0];
    const sr = sampleRate;
    const cycleStep = rpm / 120 / sr; // four-stroke cycle = two crank turns
    const firingRate = (rpm / 120) * this.firing.length;
    const w = 2 * Math.PI * this.resonance / sr;

    for (let s = 0; s < out.length; s++) {
      const prev = this.phase;
      this.phase += cycleStep;
      if (this.phase >= 1) this.phase -= 1;
      for (let k = 0; k < this.firing.length; k++) {
        const f = this.firing[k];
        const crossed = prev <= this.phase ? prev < f && f <= this.phase : prev < f || f <= this.phase;
        if (crossed) this.fire(load, rpm, firingRate);
      }
      let sum = 0;
      for (let i = 0; i < MAX_PULSES; i++) {
        const t = this.t[i];
        if (t < 0) continue;
        const e = (this.env[i] *= this.mul[i]);
        if (e < 0.0008) { this.t[i] = -1; continue; }
        const a = (this.att[i] *= this.attMul);
        sum += this.amp[i] * e * (1 - a) * (Math.sin(w * t) + this.nz[i] * this.rand());
        this.t[i] = t + 1;
      }
      out[s] = sum * 0.32;
    }
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return this.alive;
  }
}

registerProcessor('${'saffron-engine'}', EngineProcessor);
`;
