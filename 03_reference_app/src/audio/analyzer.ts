import type {
  AudioAnalysisFrame,
  FrequencyBands,
  PresetSpec,
  SynthTrackSpec
} from '../types';

const FFT_BIN_COUNT = 512;
const ENERGY_HISTORY_SIZE = 43;
const BEAT_COOLDOWN_MS = 210;
const RISING_EDGE_MIN_DELTA = 0.035;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export class AudioAnalyzer {
  private readonly rawFreqBytes = new Uint8Array(FFT_BIN_COUNT);
  private readonly rawTimeBytes = new Uint8Array(FFT_BIN_COUNT * 2);
  private readonly smoothedSpectrum = new Float32Array(FFT_BIN_COUNT);
  private readonly waveform = new Float32Array(FFT_BIN_COUNT);
  private readonly energyHistory: number[] = [];
  private previousLowEnergy = 0;
  private lastBeatTimeMs = -1000;
  private beatPulse = 0;

  public reset(): void {
    this.smoothedSpectrum.fill(0);
    this.waveform.fill(0);
    this.energyHistory.length = 0;
    this.previousLowEnergy = 0;
    this.lastBeatTimeMs = -1000;
    this.beatPulse = 0;
  }

  public analyze(options: {
    analyser: AnalyserNode | null;
    useDeterministic: boolean;
    isPlaying: boolean;
    track: SynthTrackSpec;
    playbackTimeSec: number;
    nowMs: number;
    dtSec: number;
    preset: PresetSpec;
    sensitivity: number;
    userSmoothing: number;
    sampleRate: number;
  }): AudioAnalysisFrame {
    const {
      analyser,
      useDeterministic,
      isPlaying,
      track,
      playbackTimeSec,
      nowMs,
      dtSec,
      preset,
      sensitivity,
      userSmoothing,
      sampleRate
    } = options;

    if (!isPlaying) {
      this.fillIdleBreath(nowMs);
    } else if (!useDeterministic && analyser) {
      const nodeSmoothing = clamp(userSmoothing * 0.55 + preset.fft.smoothing * 0.35, 0.1, 0.92);
      analyser.smoothingTimeConstant = nodeSmoothing;
      analyser.getByteFrequencyData(this.rawFreqBytes);
      analyser.getByteTimeDomainData(this.rawTimeBytes);

      // Check if analyser returned non-zero signal; if completely silent due to audio graph warmup,
      // gently blend deterministic fallback so visualization never looks frozen.
      let signalSum = 0;
      for (let i = 0; i < 64; i += 1) {
        signalSum += this.rawFreqBytes[i];
      }
      if (signalSum < 4) {
        this.synthesizeDeterministic(track, playbackTimeSec, sampleRate);
      } else {
        for (let i = 0; i < FFT_BIN_COUNT; i += 1) {
          this.waveform[i] = (this.rawTimeBytes[i * 2] - 128) / 128;
        }
      }
    } else {
      this.synthesizeDeterministic(track, playbackTimeSec, sampleRate);
    }

    const alpha = clamp(0.65 * userSmoothing + 0.35 * preset.fft.smoothing, 0.1, 0.94);
    const gainScale = sensitivity * preset.fft.gain;

    let overallAccum = 0;
    for (let i = 0; i < FFT_BIN_COUNT; i += 1) {
      const normalized = this.rawFreqBytes[i] / 255;
      const target = clamp(normalized * gainScale, 0, 1);
      const prev = this.smoothedSpectrum[i];
      // Fast attack, smooth release
      const effectiveAlpha = target > prev ? alpha * 0.5 : alpha;
      const next = effectiveAlpha * prev + (1 - effectiveAlpha) * target;
      this.smoothedSpectrum[i] = next;
      if (i < 256) {
        overallAccum += next;
      }
    }

    const binWidthHz = sampleRate / (FFT_BIN_COUNT * 2);
    const bands: FrequencyBands = {
      subBass: this.computeBandEnergy(20, 60, binWidthHz),
      bass: this.computeBandEnergy(60, 250, binWidthHz),
      lowMid: this.computeBandEnergy(250, 500, binWidthHz),
      mid: this.computeBandEnergy(500, 2000, binWidthHz),
      highMid: this.computeBandEnergy(2000, 6000, binWidthHz),
      treble: this.computeBandEnergy(6000, 16000, binWidthHz)
    };

    const lowEnergy = clamp(0.45 * bands.subBass + 0.55 * bands.bass, 0, 1);

    let rollingAvg = 0;
    if (this.energyHistory.length > 0) {
      let sum = 0;
      for (let i = 0; i < this.energyHistory.length; i += 1) {
        sum += this.energyHistory[i];
      }
      rollingAvg = sum / this.energyHistory.length;
    }

    const thresholdMultiplier = clamp(1.38 - 0.12 * sensitivity, 1.12, 1.48);
    const dynamicThreshold = Math.max(0.24, rollingAvg * thresholdMultiplier);
    const risingDelta = lowEnergy - this.previousLowEnergy;
    const cooldownOk = nowMs - this.lastBeatTimeMs >= BEAT_COOLDOWN_MS;

    const isBeat =
      isPlaying &&
      lowEnergy > dynamicThreshold &&
      risingDelta > RISING_EDGE_MIN_DELTA &&
      cooldownOk;

    if (isBeat) {
      this.lastBeatTimeMs = nowMs;
      this.beatPulse = clamp(0.75 + lowEnergy * 0.45, 0.75, 1.0);
    } else {
      const clampedDt = clamp(dtSec, 0.001, 0.1);
      this.beatPulse *= Math.pow(0.86, clampedDt * 60);
      if (this.beatPulse < 0.004) {
        this.beatPulse = 0;
      }
    }

    if (isPlaying) {
      this.energyHistory.push(lowEnergy);
      if (this.energyHistory.length > ENERGY_HISTORY_SIZE) {
        this.energyHistory.shift();
      }
    }
    this.previousLowEnergy = lowEnergy;

    const beatEnergy = clamp(Math.max(lowEnergy, this.beatPulse * 0.9), 0, 1);
    const overallEnergy = clamp(overallAccum / 256, 0, 1);

    return {
      spectrum: this.smoothedSpectrum,
      waveform: this.waveform,
      bands,
      lowEnergy,
      beatEnergy,
      beatPulse: this.beatPulse,
      isBeat,
      overallEnergy
    };
  }

  private computeBandEnergy(minHz: number, maxHz: number, binWidthHz: number): number {
    const startBin = clamp(Math.floor(minHz / binWidthHz), 1, FFT_BIN_COUNT - 1);
    const endBin = clamp(Math.ceil(maxHz / binWidthHz), startBin, FFT_BIN_COUNT - 1);
    let sqSum = 0;
    const count = endBin - startBin + 1;
    for (let i = startBin; i <= endBin; i += 1) {
      const v = this.smoothedSpectrum[i];
      sqSum += v * v;
    }
    return clamp(Math.sqrt(sqSum / Math.max(1, count)), 0, 1);
  }

  private fillIdleBreath(nowMs: number): void {
    const t = nowMs * 0.001;
    for (let i = 0; i < FFT_BIN_COUNT; i += 1) {
      const wave =
        Math.sin(t * 1.4 + i * 0.07) * 0.5 +
        Math.cos(t * 0.7 - i * 0.03) * 0.5;
      const falloff = Math.exp(-i / 110);
      const val = clamp((0.06 + 0.07 * wave) * falloff, 0, 0.2);
      this.rawFreqBytes[i] = Math.round(val * 255);
      this.waveform[i] = Math.sin(t * 2.2 + i * 0.05) * 0.08;
    }
  }

  private synthesizeDeterministic(
    track: SynthTrackSpec,
    playbackTimeSec: number,
    sampleRate: number
  ): void {
    const stepsPerSec = (track.bpm / 60) * 4; // 16th-note resolution
    const continuousStep = playbackTimeSec * stepsPerSec;
    const stepIndex = ((Math.floor(continuousStep) % track.stepsPerBar) + track.stepsPerBar) % track.stepsPerBar;
    const stepPhase = continuousStep - Math.floor(continuousStep); // 0..1 within current 16th note
    const barIndex = Math.floor(continuousStep / track.stepsPerBar) % track.patterns.padChordsHz.length;

    const hasKick = track.patterns.kick[stepIndex] === 1;
    const hasSnare = track.patterns.snare[stepIndex] === 1;
    const hasHihat = track.patterns.hihat[stepIndex] === 1;
    const bassFreq = track.patterns.bassHz[stepIndex] ?? 0;
    const leadFreq = track.patterns.leadHz[stepIndex] ?? 0;
    const chord = track.patterns.padChordsHz[barIndex] ?? [220, 261.63, 329.63];

    const kickEnv = hasKick ? Math.exp(-stepPhase * 5.2) : Math.exp(-(stepPhase + 1) * 5.2) * 0.12;
    const snareEnv = hasSnare ? Math.exp(-stepPhase * 6.5) : 0;
    const hihatEnv = hasHihat ? Math.exp(-stepPhase * 10.0) : 0;
    const bassEnv = bassFreq > 0 ? Math.exp(-stepPhase * 2.4) : 0.14;
    const leadEnv = leadFreq > 0 ? Math.exp(-stepPhase * 1.9) : 0.1;

    const binWidthHz = sampleRate / (FFT_BIN_COUNT * 2);
    const bassBin = bassFreq > 0 ? bassFreq / binWidthHz : 2.5;
    const leadBin = leadFreq > 0 ? leadFreq / binWidthHz : 9.0;

    for (let i = 0; i < FFT_BIN_COUNT; i += 1) {
      let energy = 0.025 * Math.exp(-i / 180);

      // Sub-bass & kick punch in bins 1..14
      if (i >= 1 && i <= 14) {
        const kickShape = Math.exp(-Math.pow((i - 2.2) / 3.4, 2));
        energy += kickEnv * 0.92 * kickShape;
      }

      // Bass fundamental + 2nd/3rd harmonics
      const bassDist1 = Math.abs(i - bassBin);
      const bassDist2 = Math.abs(i - bassBin * 2);
      const bassDist3 = Math.abs(i - bassBin * 3);
      energy += bassEnv * 0.56 * Math.exp(-(bassDist1 * bassDist1) / 3.5);
      energy += bassEnv * 0.32 * Math.exp(-(bassDist2 * bassDist2) / 5.5);
      energy += bassEnv * 0.18 * Math.exp(-(bassDist3 * bassDist3) / 7.5);

      // Warm pad chords
      for (let c = 0; c < chord.length; c += 1) {
        const chordBin = chord[c] / binWidthHz;
        const d = Math.abs(i - chordBin);
        if (d < 6) {
          const padBreath = 0.18 + 0.08 * Math.sin(playbackTimeSec * 1.8 + c);
          energy += padBreath * Math.exp(-(d * d) / 4.0);
        }
      }

      // Melodic synth lead + harmonics
      const leadDist1 = Math.abs(i - leadBin);
      const leadDist2 = Math.abs(i - leadBin * 2);
      energy += leadEnv * 0.52 * Math.exp(-(leadDist1 * leadDist1) / 5.0);
      energy += leadEnv * 0.28 * Math.exp(-(leadDist2 * leadDist2) / 9.0);

      // Snare broadband transient in bins 16..96
      if (snareEnv > 0.01 && i >= 16 && i <= 96) {
        const pseudoNoise = 0.55 + 0.45 * Math.sin(i * 12.9898 + playbackTimeSec * 47.3);
        energy += snareEnv * 0.46 * pseudoNoise;
      }

      // Hi-hat shimmer in bins 110..260
      if (hihatEnv > 0.01 && i >= 110 && i <= 260) {
        const shimmer = 0.5 + 0.5 * Math.cos(i * 7.31 + playbackTimeSec * 61.7);
        energy += hihatEnv * 0.36 * shimmer;
      }

      // Organic spectral motion so upper bins stay vivid
      const organicRipple =
        0.05 *
        Math.exp(-i / 140) *
        (0.5 + 0.5 * Math.sin(playbackTimeSec * 5.2 + i * 0.19));
      energy += organicRipple;

      this.rawFreqBytes[i] = Math.round(clamp(energy, 0, 1) * 255);
    }

    // Synthesize coherent time-domain waveform for mirrored-bars / oscilloscope
    const baseOmega = (Math.PI * 2 * (bassFreq > 0 ? bassFreq : 110)) / sampleRate;
    const leadOmega = (Math.PI * 2 * (leadFreq > 0 ? leadFreq : 440)) / sampleRate;
    for (let i = 0; i < FFT_BIN_COUNT; i += 1) {
      const sampleIndex = i + playbackTimeSec * sampleRate * 0.05;
      const wKick = Math.sin(sampleIndex * 0.045) * kickEnv * 0.55;
      const wBass = Math.sin(sampleIndex * baseOmega * 8) * bassEnv * 0.3;
      const wLead = Math.sin(sampleIndex * leadOmega * 4) * leadEnv * 0.22;
      const wSnare = Math.sin(i * 19.7 + playbackTimeSec * 120) * snareEnv * 0.16;
      this.waveform[i] = clamp(wKick + wBass + wLead + wSnare, -1, 1);
    }
  }
}
