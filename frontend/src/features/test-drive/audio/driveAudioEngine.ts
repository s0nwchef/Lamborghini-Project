import { getCarSoundUrl } from '../../configurator/audio/engineAudio';
import type { CarModelSlug } from '../../configurator/data/modelCatalog';

/**
 * Real-time RPM-modulated supercar audio engine for Test Drive.
 * - Initializes lazily on the first user gesture (compliant with browser autoplay rules).
 * - Blends a Web Audio V10/V12 harmonic synth layer + real recorded Lamborghini `sound.mp3`
 *   with pitch modulation, gear-shift exhaust pop, and subtle drift tire screech.
 */
export class DriveAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Synthetic V12 / V10 dual-oscillator harmonic roar
  private oscPrimary: OscillatorNode | null = null;
  private oscHarmonic: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  // Real recorded Lamborghini sound sample loop (pitch-shifted with RPM)
  private sampleSource: AudioBufferSourceNode | null = null;
  private sampleGain: GainNode | null = null;
  private sampleCache = new Map<string, AudioBuffer>();
  private currentSlug: CarModelSlug = 'revuelto';

  // Drift tire screech (bandpass filtered noise)
  private screechGain: GainNode | null = null;

  private muted = false;
  private started = false;

  public unlockAndStart(slug: CarModelSlug) {
    this.currentSlug = slug;
    if (this.started) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.42;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Engine harmonic synth chain
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 380;
      filter.Q.value = 2.4;

      const engGain = ctx.createGain();
      engGain.gain.value = 0.22;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 68;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 136;

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(engGain);
      engGain.connect(master);

      osc1.start();
      osc2.start();

      this.oscPrimary = osc1;
      this.oscHarmonic = osc2;
      this.engineFilter = filter;
      this.engineGain = engGain;

      // Tire screech noise loop
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuf;
      noiseSrc.loop = true;

      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 1350;
      screechFilter.Q.value = 5.5;

      const screechGain = ctx.createGain();
      screechGain.gain.value = 0;

      noiseSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(master);
      noiseSrc.start();
      this.screechGain = screechGain;

      this.started = true;
      void this.loadCarSample(slug);
    } catch {
      // Ignore Web Audio errors on restricted devices
    }
  }

  public setCarSlug(slug: CarModelSlug) {
    if (slug === this.currentSlug) return;
    this.currentSlug = slug;
    if (this.started) {
      void this.loadCarSample(slug);
    }
  }

  private async loadCarSample(slug: CarModelSlug) {
    if (!this.ctx || !this.masterGain) return;
    const url = getCarSoundUrl(slug);

    try {
      let buffer = this.sampleCache.get(url);
      if (!buffer) {
        const res = await fetch(url);
        if (!res.ok) return;
        const arr = await res.arrayBuffer();
        buffer = await this.ctx.decodeAudioData(arr);
        this.sampleCache.set(url, buffer);
      }

      if (!this.ctx || !this.masterGain || this.currentSlug !== slug) return;

      if (this.sampleSource) {
        try {
          this.sampleSource.stop();
          this.sampleSource.disconnect();
        } catch {
          // ignore
        }
      }

      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;

      const gain = this.ctx.createGain();
      gain.gain.value = 0.24;

      src.connect(gain);
      gain.connect(this.masterGain);
      src.start();

      this.sampleSource = src;
      this.sampleGain = gain;
    } catch {
      // Synth layer continues smoothly if mp3 fails to decode
    }
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.05);
    }
  }

  public update(rpm: number, maxRpm: number, throttle: number, isDrifting: boolean, paused: boolean) {
    if (!this.ctx || !this.started) return;
    const now = this.ctx.currentTime;

    if (paused) {
      this.engineGain?.gain.setTargetAtTime(0.02, now, 0.08);
      this.sampleGain?.gain.setTargetAtTime(0.02, now, 0.08);
      this.screechGain?.gain.setTargetAtTime(0, now, 0.05);
      return;
    }

    const rpmNorm = Math.max(0, Math.min(rpm / Math.max(maxRpm, 1), 1.05));

    // V12 / V10 rising scream from deep idle rumble to 9,000 RPM howl
    const baseFreq = 52 + rpmNorm * 235;
    this.oscPrimary?.frequency.setTargetAtTime(baseFreq, now, 0.035);
    this.oscHarmonic?.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.035);

    const cutoff = 260 + rpmNorm * 2200 + throttle * 650;
    this.engineFilter?.frequency.setTargetAtTime(cutoff, now, 0.04);

    const synthVol = 0.12 + throttle * 0.14 + rpmNorm * 0.12;
    this.engineGain?.gain.setTargetAtTime(synthVol, now, 0.05);

    if (this.sampleSource && this.sampleGain) {
      const rate = 0.72 + rpmNorm * 0.95;
      this.sampleSource.playbackRate.setTargetAtTime(rate, now, 0.05);
      this.sampleGain.gain.setTargetAtTime(0.14 + throttle * 0.18 + rpmNorm * 0.1, now, 0.06);
    }

    if (this.screechGain) {
      this.screechGain.gain.setTargetAtTime(isDrifting ? 0.16 : 0, now, 0.06);
    }
  }

  /** Short exhaust crackle on upshift/downshift. */
  public triggerShiftPop() {
    if (!this.ctx || !this.masterGain || this.muted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.09);

      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.1);
    } catch {
      // ignore
    }
  }

  public dispose() {
    try {
      this.oscPrimary?.stop();
      this.oscHarmonic?.stop();
      this.sampleSource?.stop();
      void this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.started = false;
  }
}
