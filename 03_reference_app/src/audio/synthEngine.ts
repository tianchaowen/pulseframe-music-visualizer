import type { AudioSourceKind, SynthTrackSpec } from '../types';

export interface UploadedAudioInfo {
  fileName: string;
  duration: number;
  buffer: AudioBuffer | null;
}

export class AudioEngine {
  private readonly tracks: SynthTrackSpec[];
  private readonly testMode: boolean;

  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private mediaStreamDest: MediaStreamAudioDestinationNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private activeTrack: SynthTrackSpec;
  private sourceKind: AudioSourceKind;
  private uploadedAudio: UploadedAudioInfo | null = null;
  private uploadBufferSource: AudioBufferSourceNode | null = null;
  private uploadStartCtxTime = 0;

  private isPlaying = false;
  private virtualTimeSec = 0;
  private lastClockMs = 0;

  // Step sequencer state
  private schedulerTimer: number | null = null;
  private nextStepCtxTime = 0;
  private currentStepIndex = 0;
  private currentBarIndex = 0;

  constructor(tracks: SynthTrackSpec[], testMode: boolean) {
    if (tracks.length === 0) {
      throw new Error('At least one synth track specification is required.');
    }
    this.tracks = tracks;
    this.testMode = testMode;
    this.activeTrack = tracks[0];
    this.sourceKind = testMode ? 'deterministic' : 'synth';
  }

  public getTracks(): SynthTrackSpec[] {
    return this.tracks;
  }

  public getActiveTrack(): SynthTrackSpec {
    return this.activeTrack;
  }

  public getActiveTrackId(): string {
    if (this.sourceKind === 'upload' && this.uploadedAudio) {
      return `upload:${this.uploadedAudio.fileName}`;
    }
    return this.activeTrack.id;
  }

  public getDisplayTitle(): string {
    if (this.sourceKind === 'upload' && this.uploadedAudio) {
      return `本地音频 · ${this.uploadedAudio.fileName}`;
    }
    return `${this.activeTrack.title} (${this.activeTrack.englishTitle})`;
  }

  public getSourceKind(): AudioSourceKind {
    return this.sourceKind;
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  public getDuration(): number {
    if (this.sourceKind === 'upload' && this.uploadedAudio) {
      return Math.max(0.1, this.uploadedAudio.duration);
    }
    return this.activeTrack.durationSeconds;
  }

  public getCurrentTime(nowMs: number): number {
    if (!this.isPlaying) {
      return this.virtualTimeSec;
    }

    if (
      this.sourceKind === 'upload' &&
      this.uploadedAudio &&
      this.uploadBufferSource &&
      this.audioCtx &&
      this.audioCtx.state === 'running'
    ) {
      const elapsed = Math.max(0, this.audioCtx.currentTime - this.uploadStartCtxTime);
      const duration = this.getDuration();
      this.virtualTimeSec = duration > 0 ? elapsed % duration : 0;
      return this.virtualTimeSec;
    }

    const dtSec = Math.max(0, (nowMs - this.lastClockMs) / 1000);
    this.lastClockMs = nowMs;
    const duration = this.getDuration();
    this.virtualTimeSec = (this.virtualTimeSec + dtSec) % duration;
    return this.virtualTimeSec;
  }

  public getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  public getSampleRate(): number {
    return this.audioCtx?.sampleRate ?? 48000;
  }

  public isHardwareAudioRunning(): boolean {
    return !this.testMode && this.audioCtx !== null && this.audioCtx.state === 'running';
  }

  public shouldUseDeterministicAnalysis(): boolean {
    if (this.testMode) {
      return true;
    }
    return !this.isHardwareAudioRunning();
  }

  public getMediaStream(): MediaStream | null {
    if (!this.isHardwareAudioRunning()) {
      return null;
    }
    return this.mediaStreamDest?.stream ?? null;
  }

  public async play(): Promise<void> {
    if (this.isPlaying) {
      return;
    }

    this.lastClockMs = performance.now();
    this.isPlaying = true;

    if (this.testMode) {
      this.sourceKind = 'deterministic';
      return;
    }

    const ctxReady = await this.ensureAudioContext();
    if (!ctxReady || !this.audioCtx) {
      // Headless or audio-unavailable fallback: keep virtual playback alive
      this.sourceKind = 'deterministic';
      return;
    }

    if (this.sourceKind === 'upload' && this.uploadedAudio?.buffer) {
      this.startUploadedBufferPlayback(this.virtualTimeSec);
    } else {
      this.sourceKind = 'synth';
      this.startSynthSequencer();
    }
  }

  public pause(): void {
    if (!this.isPlaying) {
      return;
    }
    this.virtualTimeSec = this.getCurrentTime(performance.now());
    this.isPlaying = false;
    this.stopSynthSequencer();
    this.stopUploadedBufferPlayback();
  }

  public async togglePlay(): Promise<boolean> {
    if (this.isPlaying) {
      this.pause();
    } else {
      await this.play();
    }
    return this.isPlaying;
  }

  public async selectTrack(trackId: string): Promise<SynthTrackSpec> {
    const found = this.tracks.find((item) => item.id === trackId);
    if (!found) {
      return this.activeTrack;
    }
    const wasPlaying = this.isPlaying;
    this.pause();
    this.activeTrack = found;
    this.sourceKind = this.testMode ? 'deterministic' : 'synth';
    this.virtualTimeSec = 0;
    this.currentStepIndex = 0;
    this.currentBarIndex = 0;

    if (wasPlaying) {
      await this.play();
    }
    return this.activeTrack;
  }

  public seek(targetSec: number): void {
    const duration = this.getDuration();
    const clamped = Math.max(0, Math.min(duration - 0.01, targetSec));
    this.virtualTimeSec = clamped;
    this.lastClockMs = performance.now();

    if (this.sourceKind === 'upload' && this.isPlaying && this.uploadedAudio?.buffer) {
      this.stopUploadedBufferPlayback();
      this.startUploadedBufferPlayback(clamped);
    } else if (this.sourceKind === 'synth') {
      const stepsPerSec = (this.activeTrack.bpm / 60) * 4;
      const totalSteps = Math.floor(clamped * stepsPerSec);
      this.currentStepIndex = totalSteps % this.activeTrack.stepsPerBar;
      this.currentBarIndex =
        Math.floor(totalSteps / this.activeTrack.stepsPerBar) %
        this.activeTrack.patterns.padChordsHz.length;
    }
  }

  public async loadLocalFile(file: File): Promise<{ fileName: string; duration: number }> {
    const ctxReady = await this.ensureAudioContext();
    if (!ctxReady || !this.audioCtx) {
      throw new Error('当前环境无法初始化 Web Audio 解码器');
    }

    const arrayBuffer = await file.arrayBuffer();
    const decodedBuffer = await this.audioCtx.decodeAudioData(arrayBuffer.slice(0));

    this.pause();
    this.uploadedAudio = {
      fileName: file.name,
      duration: Math.max(0.1, decodedBuffer.duration),
      buffer: decodedBuffer
    };
    this.sourceKind = 'upload';
    this.virtualTimeSec = 0;

    await this.play();
    return {
      fileName: file.name,
      duration: this.uploadedAudio.duration
    };
  }

  private async ensureAudioContext(): Promise<boolean> {
    try {
      if (!this.audioCtx) {
        const AudioCtxCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtxCtor) {
          return false;
        }
        this.audioCtx = new AudioCtxCtor();
        this.masterGain = this.audioCtx.createGain();
        this.masterGain.gain.value = this.activeTrack.synth.masterGain;

        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 1024;
        this.analyser.smoothingTimeConstant = 0.72;

        this.masterGain.connect(this.analyser);
        this.analyser.connect(this.audioCtx.destination);

        if (typeof this.audioCtx.createMediaStreamDestination === 'function') {
          this.mediaStreamDest = this.audioCtx.createMediaStreamDestination();
          this.masterGain.connect(this.mediaStreamDest);
        }

        this.noiseBuffer = this.createNoiseBuffer(this.audioCtx);
      }

      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }

      return this.audioCtx.state === 'running';
    } catch {
      return false;
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Deterministic PRNG for zero external dependency noise burst
    let seed = 0x13579bdf;
    for (let i = 0; i < length; i += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    return buffer;
  }

  private startUploadedBufferPlayback(offsetSec: number): void {
    if (!this.audioCtx || !this.masterGain || !this.uploadedAudio?.buffer) {
      return;
    }
    this.stopUploadedBufferPlayback();

    const source = this.audioCtx.createBufferSource();
    source.buffer = this.uploadedAudio.buffer;
    source.loop = true;
    source.connect(this.masterGain);
    this.masterGain.gain.setTargetAtTime(0.85, this.audioCtx.currentTime, 0.02);

    const safeOffset = offsetSec % this.uploadedAudio.buffer.duration;
    this.uploadStartCtxTime = this.audioCtx.currentTime - safeOffset;
    source.start(0, safeOffset);
    this.uploadBufferSource = source;
  }

  private stopUploadedBufferPlayback(): void {
    if (this.uploadBufferSource) {
      try {
        this.uploadBufferSource.stop();
        this.uploadBufferSource.disconnect();
      } catch {
        // Ignore already-stopped source errors
      }
      this.uploadBufferSource = null;
    }
  }

  private startSynthSequencer(): void {
    if (!this.audioCtx || !this.masterGain) {
      return;
    }
    this.stopSynthSequencer();
    this.masterGain.gain.setTargetAtTime(
      this.activeTrack.synth.masterGain,
      this.audioCtx.currentTime,
      0.02
    );

    const stepsPerSec = (this.activeTrack.bpm / 60) * 4;
    const totalSteps = Math.floor(this.virtualTimeSec * stepsPerSec);
    this.currentStepIndex = totalSteps % this.activeTrack.stepsPerBar;
    this.currentBarIndex =
      Math.floor(totalSteps / this.activeTrack.stepsPerBar) %
      this.activeTrack.patterns.padChordsHz.length;
    this.nextStepCtxTime = this.audioCtx.currentTime + 0.03;

    this.schedulerTimer = window.setInterval(() => {
      this.schedulePendingSteps();
    }, 25);
  }

  private stopSynthSequencer(): void {
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private schedulePendingSteps(): void {
    if (!this.audioCtx || !this.masterGain || !this.isPlaying) {
      return;
    }
    const stepDurationSec = 60 / this.activeTrack.bpm / 4;
    const scheduleAheadSec = 0.12;

    while (this.nextStepCtxTime < this.audioCtx.currentTime + scheduleAheadSec) {
      this.scheduleStep(this.currentStepIndex, this.currentBarIndex, this.nextStepCtxTime, stepDurationSec);
      this.nextStepCtxTime += stepDurationSec;
      this.currentStepIndex += 1;
      if (this.currentStepIndex >= this.activeTrack.stepsPerBar) {
        this.currentStepIndex = 0;
        this.currentBarIndex =
          (this.currentBarIndex + 1) % this.activeTrack.patterns.padChordsHz.length;
      }
    }
  }

  private scheduleStep(step: number, bar: number, time: number, stepDurationSec: number): void {
    if (!this.audioCtx || !this.masterGain) {
      return;
    }
    const { patterns, synth } = this.activeTrack;

    if (patterns.kick[step] === 1) {
      this.triggerKick(time);
    }
    if (patterns.snare[step] === 1) {
      this.triggerSnare(time);
    }
    if (patterns.hihat[step] === 1) {
      this.triggerHiHat(time);
    }

    const bassHz = patterns.bassHz[step];
    if (bassHz && bassHz > 0) {
      this.triggerBass(time, bassHz, stepDurationSec * 1.45, synth.bassWaveform, synth.bassFilterCutoffHz);
    }

    const leadHz = patterns.leadHz[step];
    if (leadHz && leadHz > 0) {
      this.triggerLead(time, leadHz, stepDurationSec * 1.85, synth.leadWaveform, synth.leadFilterCutoffHz);
    }

    if (step === 0) {
      const chord = patterns.padChordsHz[bar];
      if (chord && chord.length > 0) {
        this.triggerPadChord(time, chord, stepDurationSec * this.activeTrack.stepsPerBar, synth.padWaveform);
      }
    }
  }

  private triggerKick(time: number): void {
    if (!this.audioCtx || !this.masterGain) return;
    const osc = this.audioCtx.createOscillator();
    const gain = this.audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(155, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.14);

    gain.gain.setValueAtTime(0.95, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.24);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.26);
  }

  private triggerSnare(time: number): void {
    if (!this.audioCtx || !this.masterGain || !this.noiseBuffer) return;

    // Noise snap
    const noise = this.audioCtx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1850, time);
    filter.Q.setValueAtTime(0.9, time);

    const noiseGain = this.audioCtx.createGain();
    noiseGain.gain.setValueAtTime(0.38, time);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.masterGain);
    noise.start(time);
    noise.stop(time + 0.18);

    // Body tone
    const osc = this.audioCtx.createOscillator();
    const bodyGain = this.audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(200, time);
    osc.frequency.exponentialRampToValueAtTime(115, time + 0.08);
    bodyGain.gain.setValueAtTime(0.28, time);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, time + 0.1);

    osc.connect(bodyGain);
    bodyGain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.12);
  }

  private triggerHiHat(time: number): void {
    if (!this.audioCtx || !this.masterGain || !this.noiseBuffer) return;
    const noise = this.audioCtx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.audioCtx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(7600, time);

    const gain = this.audioCtx.createGain();
    gain.gain.setValueAtTime(0.16, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.055);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(time);
    noise.stop(time + 0.06);
  }

  private triggerBass(
    time: number,
    freqHz: number,
    durationSec: number,
    waveform: OscillatorType,
    cutoffHz: number
  ): void {
    if (!this.audioCtx || !this.masterGain) return;
    const osc = this.audioCtx.createOscillator();
    const filter = this.audioCtx.createBiquadFilter();
    const gain = this.audioCtx.createGain();

    osc.type = waveform;
    osc.frequency.setValueAtTime(freqHz, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz * 1.9, time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(120, cutoffHz * 0.65), time + durationSec);
    filter.Q.setValueAtTime(2.6, time);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.36, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, time + durationSec);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + durationSec + 0.02);
  }

  private triggerLead(
    time: number,
    freqHz: number,
    durationSec: number,
    waveform: OscillatorType,
    cutoffHz: number
  ): void {
    if (!this.audioCtx || !this.masterGain) return;
    const osc = this.audioCtx.createOscillator();
    const filter = this.audioCtx.createBiquadFilter();
    const gain = this.audioCtx.createGain();

    osc.type = waveform;
    osc.frequency.setValueAtTime(freqHz, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, time);
    filter.Q.setValueAtTime(1.4, time);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.22, time + 0.016);
    gain.gain.exponentialRampToValueAtTime(0.001, time + durationSec);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + durationSec + 0.03);
  }

  private triggerPadChord(
    time: number,
    chordHz: number[],
    durationSec: number,
    waveform: OscillatorType
  ): void {
    if (!this.audioCtx || !this.masterGain) return;
    const chordGain = this.audioCtx.createGain();
    const filter = this.audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1100, time);

    chordGain.gain.setValueAtTime(0.001, time);
    chordGain.gain.linearRampToValueAtTime(0.085, time + 0.28);
    chordGain.gain.setValueAtTime(0.075, time + Math.max(0.35, durationSec - 0.35));
    chordGain.gain.exponentialRampToValueAtTime(0.001, time + durationSec);

    filter.connect(chordGain);
    chordGain.connect(this.masterGain);

    for (const freq of chordHz) {
      const osc = this.audioCtx.createOscillator();
      osc.type = waveform;
      osc.frequency.setValueAtTime(freq, time);
      osc.connect(filter);
      osc.start(time);
      osc.stop(time + durationSec + 0.05);
    }
  }
}
