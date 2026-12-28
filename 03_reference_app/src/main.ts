import './styles.css';
import presetsData from './data/presets_spec.json';
import tracksData from './data/demo_synth_tracks.json';
import type {
  AspectRatio,
  AudioAnalysisFrame,
  DemoSynthTracksFile,
  PresetId,
  PresetSpec,
  PresetsSpecFile,
  PulseFrameState
} from './types';
import { AudioAnalyzer } from './audio/analyzer';
import { AudioEngine } from './audio/synthEngine';
import { PulseFrameRenderer } from './visuals/renderer';
import { WebMRecorder } from './recording/recorder';
import { installReadOnlyStateExposure } from './state/exposure';

const PRESETS_SPEC = presetsData as unknown as PresetsSpecFile;
const TRACKS_SPEC = tracksData as unknown as DemoSynthTracksFile;

function formatTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '--';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatRecClock(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildWorkbenchMarkup(
  presets: PresetSpec[],
  defaultPresetId: PresetId,
  defaultSubtitle: string,
  testMode: boolean
): string {
  const tracksHtml = TRACKS_SPEC.tracks
    .map(
      (track, idx) => `
        <button
          type="button"
          class="track-card ${idx === 0 ? 'active' : ''}"
          data-track-id="${escapeHtml(track.id)}"
          data-testid="track-${escapeHtml(track.id)}"
        >
          <span class="track-title">${escapeHtml(track.title)}</span>
          <span class="track-meta">${track.bpm} BPM · ${escapeHtml(track.key)}</span>
        </button>
      `
    )
    .join('');

  const presetsHtml = presets
    .map((preset) => {
      const swatchBg = `linear-gradient(135deg, ${preset.palette.primary}, ${preset.palette.secondary})`;
      return `
        <button
          type="button"
          class="preset-card ${preset.id === defaultPresetId ? 'active' : ''}"
          data-preset-id="${escapeHtml(preset.id)}"
          data-testid="preset-${escapeHtml(preset.id)}"
        >
          <span class="preset-swatch" style="background: ${swatchBg};"></span>
          <span class="preset-info">
            <span class="preset-name">${escapeHtml(preset.name)}</span>
            <span class="preset-desc">${escapeHtml(preset.englishName)} · ${escapeHtml(preset.description)}</span>
          </span>
        </button>
      `;
    })
    .join('');

  return `
    <div class="studio-shell">
      <header class="studio-header">
        <div class="brand-group">
          <svg class="brand-icon" viewBox="0 0 40 40" aria-hidden="true">
            <defs>
              <linearGradient id="pfBrandGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#22d3ee" />
                <stop offset="50%" stop-color="#818cf8" />
                <stop offset="100%" stop-color="#e879f9" />
              </linearGradient>
            </defs>
            <rect width="40" height="40" rx="10" fill="#0b1120" stroke="#243250" stroke-width="1.5" />
            <circle cx="20" cy="20" r="11" fill="none" stroke="url(#pfBrandGrad)" stroke-width="3" />
            <circle cx="20" cy="20" r="4.5" fill="#22d3ee" />
          </svg>
          <div>
            <h1 class="brand-title">PulseFrame Studio</h1>
            <p class="brand-subtitle">程序化多模式音乐可视化与视频导出工作台 · 100% 本地离线零依赖</p>
          </div>
        </div>

        <div class="header-controls">
          <div class="ratio-switch" role="group" aria-label="画布比例切换">
            <button
              type="button"
              id="ratio-16-9-btn"
              class="ratio-btn active"
              data-ratio="16:9"
              data-testid="ratio-16-9"
            >
              16:9 横屏
            </button>
            <button
              type="button"
              id="ratio-9-16-btn"
              class="ratio-btn"
              data-ratio="9:16"
              data-testid="ratio-9-16"
            >
              9:16 竖屏
            </button>
          </div>

          <div class="status-pill" id="engine-status-pill">
            <span class="status-dot ${testMode ? 'test-mode' : ''}" id="engine-status-dot"></span>
            <span id="engine-status-text">${testMode ? 'TEST MODE · DETERMINISTIC' : 'OFFLINE READY'}</span>
          </div>

          <button
            type="button"
            id="record-toggle-btn"
            class="record-cta"
            data-testid="record-toggle"
          >
            <span class="record-indicator"></span>
            <span id="record-cta-label">录制并导出 WebM</span>
          </button>
        </div>
      </header>

      <main class="studio-main">
        <section class="stage-panel" aria-label="实时可视化画布舞台">
          <div class="stage-meta-bar">
            <div class="stage-heading">
              <span>实时 Canvas 2D 预览</span>
              <span class="beat-led" id="beat-led">
                <span class="beat-led-dot"></span>
                <span id="beat-energy-text">BEAT 0%</span>
              </span>
            </div>
            <span class="framing-badge" id="framing-badge">16:9 · 1280×720 HD</span>
          </div>

          <div class="canvas-viewport">
            <div class="canvas-frame ratio-16-9" id="canvas-frame">
              <canvas
                id="visualizer-canvas"
                width="1280"
                height="720"
                aria-label="PulseFrame 实时音乐可视化画布"
              ></canvas>
            </div>
          </div>

          <div class="transport-bar">
            <button
              type="button"
              id="play-toggle-btn"
              class="play-btn"
              data-testid="play-toggle"
              aria-label="播放或暂停音乐"
              title="播放 / 暂停"
            >
              ▶
            </button>

            <div class="timeline-area">
              <div class="timeline-top">
                <span class="now-playing-label" id="now-playing-label">
                  ${escapeHtml(TRACKS_SPEC.tracks[0].title)} (${escapeHtml(TRACKS_SPEC.tracks[0].englishTitle)})
                </span>
                <span class="time-readout" id="time-readout">00:00.0 / 00:32.0</span>
              </div>

              <input
                type="range"
                id="timeline-scrubber"
                class="timeline-scrubber"
                min="0"
                max="1000"
                value="0"
                aria-label="播放进度时间轴"
              />

              <div class="bands-meter-row">
                <span class="bands-caption">6-BAND FFT: SUB · BASS · LOW-MID · MID · HIGH-MID · TREBLE</span>
                <div class="bands-bars" id="bands-bars" aria-hidden="true">
                  <span class="band-meter"><span class="band-meter-fill" data-band="subBass"></span></span>
                  <span class="band-meter"><span class="band-meter-fill" data-band="bass"></span></span>
                  <span class="band-meter"><span class="band-meter-fill" data-band="lowMid"></span></span>
                  <span class="band-meter"><span class="band-meter-fill" data-band="mid"></span></span>
                  <span class="band-meter"><span class="band-meter-fill" data-band="highMid"></span></span>
                  <span class="band-meter"><span class="band-meter-fill" data-band="treble"></span></span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <aside class="control-sidebar" aria-label="声画控制面板">
          <section class="control-section">
            <div class="section-header">
              <h2 class="section-title">1. 程序化曲目 &amp; 本地音频</h2>
              <span class="section-tag">WEB AUDIO</span>
            </div>

            <div class="tracks-grid" id="tracks-grid">
              ${tracksHtml}
            </div>

            <label class="dropzone" id="upload-dropzone" for="audio-file-input">
              <input
                type="file"
                id="audio-file-input"
                accept="audio/*"
                hidden
              />
              <span class="dropzone-main">拖拽本地音频文件到此处，或点击选择</span>
              <span class="dropzone-sub">MP3 / WAV / OGG / FLAC · 本地离线解码</span>
            </label>
            <div class="upload-status" id="upload-status" role="status"></div>
          </section>

          <section class="control-section">
            <div class="section-header">
              <h2 class="section-title">2. 视觉主题预设</h2>
              <span class="section-tag">3 MODES</span>
            </div>
            <div class="presets-list" id="presets-list">
              ${presetsHtml}
            </div>
          </section>

          <section class="control-section">
            <div class="section-header">
              <h2 class="section-title">3. 声画灵敏度与平滑度</h2>
              <span class="section-tag">REALTIME FFT</span>
            </div>

            <div class="slider-field">
              <div class="slider-label-row">
                <label for="sensitivity-slider">灵敏度 (Sensitivity)</label>
                <span class="slider-value" id="sensitivity-value">1.20x</span>
              </div>
              <input
                type="range"
                id="sensitivity-slider"
                class="studio-slider"
                min="0.4"
                max="2.5"
                step="0.05"
                value="1.2"
              />
            </div>

            <div class="slider-field">
              <div class="slider-label-row">
                <label for="smoothing-slider">平滑度 (Smoothing)</label>
                <span class="slider-value" id="smoothing-value">0.72</span>
              </div>
              <input
                type="range"
                id="smoothing-slider"
                class="studio-slider"
                min="0.1"
                max="0.95"
                step="0.01"
                value="0.72"
              />
            </div>
          </section>

          <section class="control-section">
            <div class="section-header">
              <h2 class="section-title">4. 画布实时字幕叠加</h2>
              <span class="section-tag">BURNED INTO VIDEO</span>
            </div>
            <input
              type="text"
              id="subtitle-input"
              class="subtitle-input"
              maxlength="90"
              value="${escapeHtml(defaultSubtitle)}"
              placeholder="输入将直接绘制在画布及导出视频中的字幕…"
              aria-label="画布实时字幕"
            />
            <div class="subtitle-chips">
              <button type="button" class="chip-btn" data-subtitle-chip="PulseFrame Studio · 午夜脉冲 (124 BPM · A Minor)">曲目信息</button>
              <button type="button" class="chip-btn" data-subtitle-chip="原创电子音乐 · 戴上耳机感受低频律动">短视频引导</button>
              <button type="button" class="chip-btn" data-subtitle-chip="Producer Cut · 100% Offline Visual Synth">英文署名</button>
              <button type="button" class="chip-btn" data-subtitle-chip="">清空字幕</button>
            </div>
          </section>

          <section class="control-section">
            <div class="section-header">
              <h2 class="section-title">5. WebM 视频录制与导出</h2>
              <span class="section-tag">30 FPS</span>
            </div>

            <div class="recording-meta-grid">
              <div class="meta-box">
                <span class="meta-key">录制状态</span>
                <span class="meta-val" id="rec-status-val">待机</span>
              </div>
              <div class="meta-box">
                <span class="meta-key">录制时长</span>
                <span class="meta-val" id="rec-elapsed-val">00:00</span>
              </div>
              <div class="meta-box">
                <span class="meta-key">上次导出体积</span>
                <span class="meta-val" id="rec-size-val">--</span>
              </div>
              <div class="meta-box">
                <span class="meta-key">容器 / 编码</span>
                <span class="meta-val" id="rec-mime-val">video/webm</span>
              </div>
            </div>

            <div class="recording-actions-row">
              <button type="button" id="sidebar-record-btn" class="secondary-btn">开始录制</button>
              <a
                id="download-last-btn"
                class="secondary-btn disabled"
                href="#"
                download="pulseframe-studio.webm"
              >
                重新下载 WebM
              </a>
            </div>
            <div class="recording-notice" id="recording-notice">
              录制直接捕获当前画布（含字幕与进度条）及可用音频轨，点击停止后自动下载 .webm 文件。
            </div>
          </section>
        </aside>
      </main>
    </div>
  `;
}

function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) {
    throw new Error('Root #app container not found.');
  }

  const params = new URLSearchParams(window.location.search);
  const testMode = params.get('testMode') === '1';

  const presetMap = new Map<PresetId, PresetSpec>();
  for (const preset of PRESETS_SPEC.presets) {
    presetMap.set(preset.id, preset);
  }

  let activePresetId: PresetId = PRESETS_SPEC.defaultPresetId;
  let aspectRatio: AspectRatio = '16:9';
  let sensitivity = 1.2;
  let smoothing = 0.72;
  let subtitle = TRACKS_SPEC.tracks[0].defaultSubtitle;
  let frameCount = 0;
  let currentTime = 0;
  let duration = TRACKS_SPEC.tracks[0].durationSeconds;
  let latestFrame: AudioAnalysisFrame = {
    spectrum: new Float32Array(512),
    waveform: new Float32Array(512),
    bands: { subBass: 0, bass: 0, lowMid: 0, mid: 0, highMid: 0, treble: 0 },
    lowEnergy: 0,
    beatEnergy: 0,
    beatPulse: 0,
    isBeat: false,
    overallEnergy: 0
  };

  root.innerHTML = buildWorkbenchMarkup(PRESETS_SPEC.presets, activePresetId, subtitle, testMode);

  // Query DOM nodes
  const canvas = document.getElementById('visualizer-canvas') as HTMLCanvasElement;
  const canvasFrame = document.getElementById('canvas-frame') as HTMLDivElement;
  const framingBadge = document.getElementById('framing-badge') as HTMLSpanElement;
  const playToggleBtn = document.getElementById('play-toggle-btn') as HTMLButtonElement;
  const nowPlayingLabel = document.getElementById('now-playing-label') as HTMLSpanElement;
  const timeReadout = document.getElementById('time-readout') as HTMLSpanElement;
  const timelineScrubber = document.getElementById('timeline-scrubber') as HTMLInputElement;
  const beatLed = document.getElementById('beat-led') as HTMLSpanElement;
  const beatEnergyText = document.getElementById('beat-energy-text') as HTMLSpanElement;
  const engineStatusDot = document.getElementById('engine-status-dot') as HTMLSpanElement;
  const engineStatusText = document.getElementById('engine-status-text') as HTMLSpanElement;

  const sensitivitySlider = document.getElementById('sensitivity-slider') as HTMLInputElement;
  const sensitivityValue = document.getElementById('sensitivity-value') as HTMLSpanElement;
  const smoothingSlider = document.getElementById('smoothing-slider') as HTMLInputElement;
  const smoothingValue = document.getElementById('smoothing-value') as HTMLSpanElement;
  const subtitleInput = document.getElementById('subtitle-input') as HTMLInputElement;

  const uploadDropzone = document.getElementById('upload-dropzone') as HTMLLabelElement;
  const audioFileInput = document.getElementById('audio-file-input') as HTMLInputElement;
  const uploadStatus = document.getElementById('upload-status') as HTMLDivElement;

  const recordToggleBtn = document.getElementById('record-toggle-btn') as HTMLButtonElement;
  const recordCtaLabel = document.getElementById('record-cta-label') as HTMLSpanElement;
  const sidebarRecordBtn = document.getElementById('sidebar-record-btn') as HTMLButtonElement;
  const downloadLastBtn = document.getElementById('download-last-btn') as HTMLAnchorElement;
  const recStatusVal = document.getElementById('rec-status-val') as HTMLSpanElement;
  const recElapsedVal = document.getElementById('rec-elapsed-val') as HTMLSpanElement;
  const recSizeVal = document.getElementById('rec-size-val') as HTMLSpanElement;
  const recMimeVal = document.getElementById('rec-mime-val') as HTMLSpanElement;
  const recordingNotice = document.getElementById('recording-notice') as HTMLDivElement;

  const ratioButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.ratio-btn'));
  const trackButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.track-card'));
  const presetButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.preset-card'));
  const subtitleChips = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-subtitle-chip]'));
  const bandMeterFills = Array.from(
    document.querySelectorAll<HTMLSpanElement>('.band-meter-fill')
  );

  // Initialize core engines
  const audioEngine = new AudioEngine(TRACKS_SPEC.tracks, testMode);
  const analyzer = new AudioAnalyzer();
  const renderer = new PulseFrameRenderer(canvas);
  const recorder = new WebMRecorder();

  const getCurrentPreset = (): PresetSpec => {
    return presetMap.get(activePresetId) ?? PRESETS_SPEC.presets[0];
  };

  const readStateSnapshot = (): PulseFrameState => ({
    testMode,
    isPlaying: audioEngine.getIsPlaying(),
    activeTrackId: audioEngine.getActiveTrackId(),
    activePresetId,
    aspectRatio,
    sensitivity,
    smoothing,
    subtitle,
    currentTime: Number(currentTime.toFixed(3)),
    duration: Number(duration.toFixed(3)),
    beatEnergy: Number(latestFrame.beatEnergy.toFixed(4)),
    isBeat: latestFrame.isBeat,
    frameCount,
    isRecording: recorder.getIsRecording(),
    lastRecordingSizeBytes: recorder.getLastSizeBytes(),
    lastRecordingMimeType: recorder.getLastMimeType(),
    audioSource: audioEngine.getSourceKind()
  });

  installReadOnlyStateExposure(readStateSnapshot);

  function syncPlayUi(): void {
    const playing = audioEngine.getIsPlaying();
    playToggleBtn.textContent = playing ? '❚❚' : '▶';
    nowPlayingLabel.textContent = audioEngine.getDisplayTitle();
    syncEngineStatusPill();
  }

  function syncEngineStatusPill(): void {
    if (recorder.getIsRecording()) {
      engineStatusDot.className = 'status-dot recording';
      engineStatusText.textContent = `RECORDING · ${aspectRatio}`;
    } else if (testMode) {
      engineStatusDot.className = 'status-dot test-mode';
      engineStatusText.textContent = 'TEST MODE · DETERMINISTIC';
    } else if (audioEngine.getIsPlaying()) {
      engineStatusDot.className = 'status-dot';
      engineStatusText.textContent =
        audioEngine.getSourceKind() === 'upload' ? 'LIVE UPLOAD AUDIO' : 'LIVE SYNTH AUDIO';
    } else {
      engineStatusDot.className = 'status-dot';
      engineStatusText.textContent = 'OFFLINE READY';
    }
  }

  function applyAspectRatio(nextRatio: AspectRatio): void {
    if (recorder.getIsRecording()) {
      recordingNotice.textContent = '录制进行中已锁定画幅比例，停止录制后可自由切换。';
      return;
    }
    aspectRatio = nextRatio;
    const dims = renderer.applyAspectRatio(nextRatio);
    canvasFrame.classList.toggle('ratio-16-9', nextRatio === '16:9');
    canvasFrame.classList.toggle('ratio-9-16', nextRatio === '9:16');
    framingBadge.textContent =
      nextRatio === '16:9'
        ? `16:9 · ${dims.width}×${dims.height} HD`
        : `9:16 · ${dims.width}×${dims.height} 竖屏`;

    for (const btn of ratioButtons) {
      btn.classList.toggle('active', btn.dataset.ratio === nextRatio);
    }
    syncEngineStatusPill();
  }

  function setActivePreset(nextPresetId: PresetId): void {
    if (!presetMap.has(nextPresetId)) return;
    activePresetId = nextPresetId;
    for (const btn of presetButtons) {
      btn.classList.toggle('active', btn.dataset.presetId === nextPresetId);
    }
  }

  function syncTrackButtons(): void {
    const activeId = audioEngine.getActiveTrackId();
    for (const btn of trackButtons) {
      btn.classList.toggle('active', btn.dataset.trackId === activeId);
    }
  }

  function syncRecordingButtons(): void {
    const recording = recorder.getIsRecording();
    recordToggleBtn.classList.toggle('is-recording', recording);
    recordCtaLabel.textContent = recording ? '停止并导出 WebM' : '录制并导出 WebM';
    sidebarRecordBtn.textContent = recording ? '停止录制' : '开始录制';
    recStatusVal.textContent = recording ? '录制中…' : '待机';

    for (const btn of ratioButtons) {
      btn.disabled = recording;
    }
    syncEngineStatusPill();
  }

  async function handleToggleRecording(): Promise<void> {
    if (recorder.getIsRecording()) {
      try {
        recStatusVal.textContent = '正在封装…';
        const result = await recorder.stop();
        recStatusVal.textContent = '导出完成';
        recElapsedVal.textContent = formatRecClock(result.durationMs);
        recSizeVal.textContent = formatBytes(result.sizeBytes);
        recMimeVal.textContent = result.mimeType;
        downloadLastBtn.href = result.url;
        downloadLastBtn.download = result.filename;
        downloadLastBtn.classList.remove('disabled');
        recordingNotice.textContent = `已导出 ${result.filename}（${formatBytes(result.sizeBytes)}，${result.mimeType}）。`;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        recStatusVal.textContent = '录制失败';
        recordingNotice.textContent = `导出异常：${message}`;
      } finally {
        syncRecordingButtons();
      }
      return;
    }

    try {
      // Ensure playback is active when user clicks record so recorded clip is lively
      if (!audioEngine.getIsPlaying()) {
        await audioEngine.play();
        syncPlayUi();
      }

      const audioStream = audioEngine.getMediaStream();
      const started = recorder.start(canvas, audioStream, 30);
      recMimeVal.textContent = started.mimeType;
      recordingNotice.textContent = started.hasAudio
        ? `正在以 30fps 录制画布与实时音频（${started.mimeType}）…`
        : `正在以 30fps 录制画布视频流（${started.mimeType}）…`;
      syncRecordingButtons();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      recStatusVal.textContent = '不可用';
      recordingNotice.textContent = `无法启动录制：${message}`;
      syncRecordingButtons();
    }
  }

  async function handleFileUpload(file: File): Promise<void> {
    uploadStatus.classList.remove('error');
    uploadStatus.textContent = `正在本地解码：${file.name}…`;
    try {
      const info = await audioEngine.loadLocalFile(file);
      duration = info.duration;
      currentTime = 0;
      analyzer.reset();
      uploadStatus.textContent = `已加载本地音频：${info.fileName} (${formatTime(info.duration)})`;
      subtitle = `正在播放 · ${info.fileName}`;
      subtitleInput.value = subtitle;
      syncTrackButtons();
      syncPlayUi();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '音频解码失败，请确认文件格式有效。';
      uploadStatus.classList.add('error');
      uploadStatus.textContent = `加载失败：${msg}`;
    }
  }

  // Wire event handlers
  playToggleBtn.addEventListener('click', () => {
    void audioEngine.togglePlay().then(() => {
      syncPlayUi();
    });
  });

  for (const btn of ratioButtons) {
    btn.addEventListener('click', () => {
      const ratio = btn.dataset.ratio as AspectRatio | undefined;
      if (ratio === '16:9' || ratio === '9:16') {
        applyAspectRatio(ratio);
      }
    });
  }

  for (const btn of trackButtons) {
    btn.addEventListener('click', () => {
      const trackId = btn.dataset.trackId;
      if (!trackId) return;
      void audioEngine.selectTrack(trackId).then((track) => {
        duration = track.durationSeconds;
        currentTime = 0;
        subtitle = track.defaultSubtitle;
        subtitleInput.value = subtitle;
        uploadStatus.textContent = '';
        analyzer.reset();
        syncTrackButtons();
        syncPlayUi();
        if (!audioEngine.getIsPlaying()) {
          void audioEngine.play().then(() => syncPlayUi());
        }
      });
    });
  }

  for (const btn of presetButtons) {
    btn.addEventListener('click', () => {
      const presetId = btn.dataset.presetId as PresetId | undefined;
      if (presetId) {
        setActivePreset(presetId);
      }
    });
  }

  sensitivitySlider.addEventListener('input', () => {
    sensitivity = parseFloat(sensitivitySlider.value);
    sensitivityValue.textContent = `${sensitivity.toFixed(2)}x`;
  });

  smoothingSlider.addEventListener('input', () => {
    smoothing = parseFloat(smoothingSlider.value);
    smoothingValue.textContent = smoothing.toFixed(2);
  });

  subtitleInput.addEventListener('input', () => {
    subtitle = subtitleInput.value;
  });

  for (const chip of subtitleChips) {
    chip.addEventListener('click', () => {
      const value = chip.dataset.subtitleChip ?? '';
      subtitle = value;
      subtitleInput.value = value;
    });
  }

  timelineScrubber.addEventListener('input', () => {
    const ratio = parseFloat(timelineScrubber.value) / 1000;
    const targetSec = ratio * audioEngine.getDuration();
    audioEngine.seek(targetSec);
    currentTime = targetSec;
  });

  audioFileInput.addEventListener('change', () => {
    const file = audioFileInput.files?.[0];
    if (file) {
      void handleFileUpload(file);
      audioFileInput.value = '';
    }
  });

  uploadDropzone.addEventListener('dragover', (event) => {
    event.preventDefault();
    uploadDropzone.classList.add('drag-over');
  });

  uploadDropzone.addEventListener('dragleave', () => {
    uploadDropzone.classList.remove('drag-over');
  });

  uploadDropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    uploadDropzone.classList.remove('drag-over');
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void handleFileUpload(file);
    }
  });

  recordToggleBtn.addEventListener('click', () => {
    void handleToggleRecording();
  });

  sidebarRecordBtn.addEventListener('click', () => {
    void handleToggleRecording();
  });

  // In ?testMode=1, auto-start deterministic playback immediately for headless verification
  if (testMode) {
    void audioEngine.play().then(() => {
      syncPlayUi();
    });
  } else {
    syncPlayUi();
  }

  // Main animation loop
  let lastFrameMs = performance.now();
  const startBootMs = lastFrameMs;

  function renderLoop(nowMs: number): void {
    const dtSec = Math.min(0.1, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;
    const elapsedSec = (nowMs - startBootMs) / 1000;

    duration = audioEngine.getDuration();
    currentTime = audioEngine.getCurrentTime(nowMs);
    const activePreset = getCurrentPreset();

    latestFrame = analyzer.analyze({
      analyser: audioEngine.getAnalyser(),
      useDeterministic: audioEngine.shouldUseDeterministicAnalysis(),
      isPlaying: audioEngine.getIsPlaying(),
      track: audioEngine.getActiveTrack(),
      playbackTimeSec: currentTime,
      nowMs,
      dtSec,
      preset: activePreset,
      sensitivity,
      userSmoothing: smoothing,
      sampleRate: audioEngine.getSampleRate()
    });

    const recElapsedMs = recorder.getElapsedMs(nowMs);
    renderer.render({
      preset: activePreset,
      aspectRatio,
      frame: latestFrame,
      subtitle,
      trackLabel: audioEngine.getDisplayTitle(),
      currentTime,
      duration,
      isRecording: recorder.getIsRecording(),
      recordingElapsedMs: recElapsedMs,
      dtSec,
      elapsedSec
    });

    frameCount += 1;

    // Lightweight DOM telemetry updates
    timeReadout.textContent = `${formatTime(currentTime)} / ${formatTime(duration)}`;
    const scrubVal = duration > 0 ? Math.round((currentTime / duration) * 1000) : 0;
    if (document.activeElement !== timelineScrubber) {
      timelineScrubber.value = String(scrubVal);
    }

    beatEnergyText.textContent = `BEAT ${Math.round(latestFrame.beatEnergy * 100)}%`;
    beatLed.classList.toggle('beat-active', latestFrame.isBeat || latestFrame.beatPulse > 0.45);

    for (const fill of bandMeterFills) {
      const bandKey = fill.dataset.band as keyof typeof latestFrame.bands | undefined;
      if (bandKey) {
        const pct = Math.max(8, Math.round(latestFrame.bands[bandKey] * 100));
        fill.style.height = `${pct}%`;
      }
    }

    if (recorder.getIsRecording()) {
      recElapsedVal.textContent = formatRecClock(recElapsedMs);
    }

    window.requestAnimationFrame(renderLoop);
  }

  window.requestAnimationFrame(renderLoop);
}

bootstrap();
