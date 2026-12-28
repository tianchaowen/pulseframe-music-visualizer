export type AspectRatio = '16:9' | '9:16';

export type PresetId = 'neon-ring' | 'mirrored-bars' | 'particle-nebula';

export type AudioSourceKind = 'synth' | 'upload' | 'deterministic';

export interface ColorStop {
  offset: number;
  color: string;
}

export interface PresetPalette {
  backgroundStart: string;
  backgroundEnd: string;
  primary: string;
  secondary: string;
  accent: string;
  highlight: string;
  grid: string;
  subtitleBg: string;
  subtitleText: string;
}

export interface PresetFftConfig {
  fftSize: number;
  minBin: number;
  maxBin: number;
  smoothing: number;
  gain: number;
  beatBoost: number;
}

export interface PresetEffects {
  glowBlur: number;
  secondaryGlowBlur: number;
  ringSegments?: number;
  baseRadiusRatio?: number;
  maxBarLengthRatio?: number;
  rotationSpeed?: number;
  shockwaveDecay?: number;
  barCountLandscape?: number;
  barCountPortrait?: number;
  barGapRatio?: number;
  maxBarHeightRatio?: number;
  peakGravity?: number;
  waveStrokeWidth?: number;
  particleCount: number;
  particleSpeed: number;
  linkDistance?: number;
  turbulence?: number;
  burstForce?: number;
  orbitPull?: number;
}

export interface PresetSpec {
  id: PresetId;
  name: string;
  englishName: string;
  description: string;
  palette: PresetPalette;
  gradients: Partial<Record<string, ColorStop[]>>;
  effects: PresetEffects;
  fft: PresetFftConfig;
}

export interface PresetsSpecFile {
  version: string;
  defaultPresetId: PresetId;
  presets: PresetSpec[];
}

export interface SynthTrackSynthConfig {
  bassWaveform: OscillatorType;
  leadWaveform: OscillatorType;
  padWaveform: OscillatorType;
  masterGain: number;
  bassFilterCutoffHz: number;
  leadFilterCutoffHz: number;
}

export interface SynthTrackPatterns {
  kick: number[];
  snare: number[];
  hihat: number[];
  bassHz: number[];
  leadHz: number[];
  padChordsHz: number[][];
}

export interface SynthTrackSpec {
  id: string;
  title: string;
  englishTitle: string;
  artist: string;
  genre: string;
  bpm: number;
  key: string;
  scale: string[];
  durationSeconds: number;
  stepsPerBar: number;
  defaultSubtitle: string;
  synth: SynthTrackSynthConfig;
  patterns: SynthTrackPatterns;
}

export interface DemoSynthTracksFile {
  version: string;
  tracks: SynthTrackSpec[];
}

export interface FrequencyBands {
  subBass: number;
  bass: number;
  lowMid: number;
  mid: number;
  highMid: number;
  treble: number;
}

export interface AudioAnalysisFrame {
  spectrum: Float32Array;
  waveform: Float32Array;
  bands: FrequencyBands;
  lowEnergy: number;
  beatEnergy: number;
  beatPulse: number;
  isBeat: boolean;
  overallEnergy: number;
}

export interface CanvasDimensions {
  width: number;
  height: number;
}

export interface PulseFrameState {
  readonly testMode: boolean;
  readonly isPlaying: boolean;
  readonly activeTrackId: string;
  readonly activePresetId: PresetId;
  readonly aspectRatio: AspectRatio;
  readonly sensitivity: number;
  readonly smoothing: number;
  readonly subtitle: string;
  readonly currentTime: number;
  readonly duration: number;
  readonly beatEnergy: number;
  readonly isBeat: boolean;
  readonly frameCount: number;
  readonly isRecording: boolean;
  readonly lastRecordingSizeBytes: number;
  readonly lastRecordingMimeType: string;
  readonly audioSource: AudioSourceKind;
}

declare global {
  interface Window {
    readonly __PULSEFRAME_STATE__?: Readonly<PulseFrameState>;
  }
}
