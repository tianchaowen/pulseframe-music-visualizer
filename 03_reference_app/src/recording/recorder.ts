export interface RecordingResult {
  blob: Blob;
  sizeBytes: number;
  mimeType: string;
  url: string;
  filename: string;
  durationMs: number;
}

const MIME_CANDIDATES_WITH_AUDIO = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm'
];

const MIME_CANDIDATES_VIDEO_ONLY = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm'
];

export function selectSupportedWebMMimeType(hasAudio: boolean): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'video/webm';
  }
  const candidates = hasAudio ? MIME_CANDIDATES_WITH_AUDIO : MIME_CANDIDATES_VIDEO_ONLY;
  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return '';
}

export class WebMRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private activeStream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private isRecording = false;
  private startTimeMs = 0;

  private lastRecordingSizeBytes = 0;
  private lastRecordingMimeType = '';
  private lastRecordingUrl = '';
  private lastRecordingFilename = '';

  private stopResolver: ((result: RecordingResult) => void) | null = null;
  private stopRejecter: ((err: Error) => void) | null = null;

  public getIsRecording(): boolean {
    return this.isRecording;
  }

  public getElapsedMs(nowMs: number): number {
    if (!this.isRecording) {
      return 0;
    }
    return Math.max(0, nowMs - this.startTimeMs);
  }

  public getLastSizeBytes(): number {
    return this.lastRecordingSizeBytes;
  }

  public getLastMimeType(): string {
    return this.lastRecordingMimeType;
  }

  public getLastDownloadUrl(): string {
    return this.lastRecordingUrl;
  }

  public getLastFilename(): string {
    return this.lastRecordingFilename;
  }

  public start(
    canvas: HTMLCanvasElement,
    audioStream: MediaStream | null,
    fps = 30
  ): { mimeType: string; hasAudio: boolean } {
    if (this.isRecording) {
      return {
        mimeType: this.lastRecordingMimeType || 'video/webm',
        hasAudio: false
      };
    }

    if (typeof MediaRecorder === 'undefined') {
      throw new Error('当前浏览器不支持 MediaRecorder WebM 录制。');
    }

    if (typeof canvas.captureStream !== 'function') {
      throw new Error('当前浏览器不支持 canvas.captureStream()。');
    }

    const canvasStream = canvas.captureStream(fps);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
    let hasAudio = false;

    if (audioStream) {
      const audioTracks = audioStream.getAudioTracks().filter((t) => t.readyState === 'live');
      if (audioTracks.length > 0) {
        tracks.push(...audioTracks);
        hasAudio = true;
      }
    }

    const combinedStream = new MediaStream(tracks);
    const selectedMime = selectSupportedWebMMimeType(hasAudio);

    const recorderOptions: MediaRecorderOptions = {
      videoBitsPerSecond: 3_500_000
    };
    if (selectedMime) {
      recorderOptions.mimeType = selectedMime;
    }

    const recorder = new MediaRecorder(combinedStream, recorderOptions);
    this.chunks = [];
    this.activeStream = combinedStream;
    this.mediaRecorder = recorder;
    this.startTimeMs = performance.now();
    this.isRecording = true;

    const resolvedMime = recorder.mimeType || selectedMime || 'video/webm';
    this.lastRecordingMimeType = resolvedMime;

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        this.chunks.push(event.data);
      }
    };

    recorder.onerror = () => {
      this.cleanupTracks();
      this.isRecording = false;
      const err = new Error('WebM 录制过程中发生编码器错误。');
      if (this.stopRejecter) {
        this.stopRejecter(err);
        this.stopResolver = null;
        this.stopRejecter = null;
      }
    };

    recorder.onstop = () => {
      const durationMs = Math.max(0, performance.now() - this.startTimeMs);
      this.isRecording = false;
      this.cleanupTracks();

      const finalMime = recorder.mimeType || resolvedMime || 'video/webm';
      const blob = new Blob(this.chunks, { type: finalMime });

      if (this.lastRecordingUrl) {
        URL.revokeObjectURL(this.lastRecordingUrl);
      }

      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const filename = `pulseframe-studio-${stamp}.webm`;

      this.lastRecordingSizeBytes = blob.size;
      this.lastRecordingMimeType = finalMime;
      this.lastRecordingUrl = url;
      this.lastRecordingFilename = filename;

      this.triggerBrowserDownload(url, filename);

      if (this.stopResolver) {
        this.stopResolver({
          blob,
          sizeBytes: blob.size,
          mimeType: finalMime,
          url,
          filename,
          durationMs
        });
        this.stopResolver = null;
        this.stopRejecter = null;
      }
    };

    // Emit chunks periodically so even short recordings reliably produce non-empty data
    recorder.start(250);

    return { mimeType: resolvedMime, hasAudio };
  }

  public stop(): Promise<RecordingResult> {
    if (!this.isRecording || !this.mediaRecorder) {
      return Promise.reject(new Error('当前未在录制中。'));
    }

    return new Promise<RecordingResult>((resolve, reject) => {
      this.stopResolver = resolve;
      this.stopRejecter = reject;
      try {
        if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
          this.mediaRecorder.requestData();
          this.mediaRecorder.stop();
        }
      } catch (err) {
        this.isRecording = false;
        this.cleanupTracks();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private cleanupTracks(): void {
    if (this.activeStream) {
      for (const track of this.activeStream.getVideoTracks()) {
        track.stop();
      }
      this.activeStream = null;
    }
    this.mediaRecorder = null;
  }

  private triggerBrowserDownload(url: string, filename: string): void {
    try {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } catch {
      // Ignore synthetic download restrictions in automated headless contexts
    }
  }
}
