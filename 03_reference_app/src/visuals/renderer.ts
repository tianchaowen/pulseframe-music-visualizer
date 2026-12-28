import type {
  AspectRatio,
  AudioAnalysisFrame,
  CanvasDimensions,
  ColorStop,
  PresetSpec
} from '../types';

interface Shockwave {
  radius: number;
  maxRadius: number;
  alpha: number;
  color: string;
  lineWidth: number;
}

interface OrbitSpark {
  angle: number;
  radiusRatio: number;
  speed: number;
  size: number;
  phase: number;
}

interface NebulaParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  colorIndex: number;
  alpha: number;
  phase: number;
}

export interface RenderContextPayload {
  preset: PresetSpec;
  aspectRatio: AspectRatio;
  frame: AudioAnalysisFrame;
  subtitle: string;
  trackLabel: string;
  currentTime: number;
  duration: number;
  isRecording: boolean;
  recordingElapsedMs: number;
  dtSec: number;
  elapsedSec: number;
}

export function getDimensionsForAspect(aspectRatio: AspectRatio): CanvasDimensions {
  return aspectRatio === '16:9'
    ? { width: 1280, height: 720 }
    : { width: 720, height: 1280 };
}

function createDeterministicPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function addColorStops(gradient: CanvasGradient, stops: ColorStop[] | undefined): void {
  if (!stops || stops.length === 0) return;
  for (const stop of stops) {
    gradient.addColorStop(stop.offset, stop.color);
  }
}

function formatClock(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export class PulseFrameRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  private width = 1280;
  private height = 720;
  private ringRotation = 0;

  private shockwaves: Shockwave[] = [];
  private orbitSparks: OrbitSpark[] = [];
  private peakCaps: Float32Array = new Float32Array(64);
  private barMotes: NebulaParticle[] = [];
  private nebulaParticles: NebulaParticle[] = [];

  constructor(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) {
      throw new Error('Unable to initialize 2D rendering context.');
    }
    this.canvas = canvas;
    this.ctx = context;
    this.applyAspectRatio('16:9');
    this.initRingSparks(48);
    this.initBarMotes(24);
    this.initNebulaParticles(140);
  }

  public applyAspectRatio(aspectRatio: AspectRatio): CanvasDimensions {
    const dims = getDimensionsForAspect(aspectRatio);
    this.width = dims.width;
    this.height = dims.height;
    if (this.canvas.width !== dims.width || this.canvas.height !== dims.height) {
      this.canvas.width = dims.width;
      this.canvas.height = dims.height;
    }
    // Re-seed particle coordinates to fit new frame dimensions cleanly
    this.initNebulaParticles(Math.max(this.nebulaParticles.length, 140));
    this.initBarMotes(Math.max(this.barMotes.length, 24));
    return dims;
  }

  public render(payload: RenderContextPayload): void {
    const { preset, frame, dtSec } = payload;

    // Ensure particle counts match active preset spec
    if (preset.id === 'neon-ring' && this.orbitSparks.length !== preset.effects.particleCount) {
      this.initRingSparks(preset.effects.particleCount);
    } else if (
      preset.id === 'particle-nebula' &&
      this.nebulaParticles.length !== preset.effects.particleCount
    ) {
      this.initNebulaParticles(preset.effects.particleCount);
    } else if (preset.id === 'mirrored-bars' && this.barMotes.length !== preset.effects.particleCount) {
      this.initBarMotes(preset.effects.particleCount);
    }

    if (frame.isBeat) {
      const minDim = Math.min(this.width, this.height);
      this.shockwaves.push({
        radius: minDim * (preset.id === 'neon-ring' ? 0.21 : 0.08),
        maxRadius: minDim * 0.56,
        alpha: 0.78,
        color: preset.id === 'particle-nebula' ? preset.palette.accent : preset.palette.primary,
        lineWidth: preset.id === 'neon-ring' ? 3.2 : 2.4
      });
      if (this.shockwaves.length > 6) {
        this.shockwaves.shift();
      }
    }

    this.ctx.save();
    this.drawBackdrop(preset, frame);

    if (preset.id === 'neon-ring') {
      this.renderNeonRing(payload);
    } else if (preset.id === 'mirrored-bars') {
      this.renderMirroredBars(payload);
    } else {
      this.renderParticleNebula(payload);
    }

    this.updateAndDrawShockwaves(preset, dtSec);
    this.drawCanvasOverlays(payload);
    this.ctx.restore();
  }

  private drawBackdrop(preset: PresetSpec, frame: AudioAnalysisFrame): void {
    const { ctx, width, height } = this;
    const bgGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.48,
      Math.min(width, height) * 0.04,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.78
    );
    bgGrad.addColorStop(0, preset.palette.backgroundEnd);
    bgGrad.addColorStop(1, preset.palette.backgroundStart);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Subtle low-mid breathing ambient vignette
    const breathAlpha = 0.06 + frame.bands.lowMid * 0.12 + frame.beatPulse * 0.08;
    const ambientGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.46,
      10,
      width * 0.5,
      height * 0.46,
      Math.min(width, height) * 0.55
    );
    ambientGrad.addColorStop(0, this.hexWithAlpha(preset.palette.accent, breathAlpha));
    ambientGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = ambientGrad;
    ctx.fillRect(0, 0, width, height);
  }

  private renderNeonRing(payload: RenderContextPayload): void {
    const { preset, frame, dtSec, elapsedSec, aspectRatio } = payload;
    const { ctx, width, height } = this;
    const cx = width * 0.5;
    const cy = aspectRatio === '9:16' ? height * 0.44 : height * 0.47;
    const minDim = Math.min(width, height);

    const segments = preset.effects.ringSegments ?? 96;
    const baseRadius = minDim * (preset.effects.baseRadiusRatio ?? 0.23);
    const maxBarLen = minDim * (preset.effects.maxBarLengthRatio ?? 0.19);
    const beatScale = 1 + frame.beatPulse * preset.fft.beatBoost * 0.34;
    const radius = baseRadius * beatScale;

    this.ringRotation +=
      dtSec * (preset.effects.rotationSpeed ?? 0.24) * (1 + frame.bands.mid * 0.8);

    // Subtle concentric harmonic grid rings
    ctx.save();
    ctx.strokeStyle = preset.palette.grid;
    ctx.lineWidth = 1;
    for (let r = 1; r <= 3; r += 1) {
      ctx.beginPath();
      ctx.arc(cx, cy, baseRadius * (0.75 + r * 0.46), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // Glowing volumetric core
    const coreGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius * 1.35);
    addColorStops(coreGrad, preset.gradients.coreStops);
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.35, 0, Math.PI * 2);
    ctx.fill();

    // Orbiting micro-sparks
    ctx.save();
    ctx.shadowColor = preset.palette.primary;
    ctx.shadowBlur = preset.effects.secondaryGlowBlur;
    for (let i = 0; i < this.orbitSparks.length; i += 1) {
      const spark = this.orbitSparks[i];
      spark.angle +=
        dtSec *
        spark.speed *
        preset.effects.particleSpeed *
        (0.55 + frame.beatEnergy * 1.6);
      const orbitR =
        radius * (1.06 + spark.radiusRatio * 0.95) +
        Math.sin(elapsedSec * 2.5 + spark.phase) * 10;
      const sx = cx + Math.cos(spark.angle) * orbitR;
      const sy = cy + Math.sin(spark.angle) * orbitR;
      const alpha = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(elapsedSec * 4 + spark.phase));
      ctx.fillStyle =
        i % 3 === 0
          ? this.hexWithAlpha(preset.palette.secondary, alpha)
          : this.hexWithAlpha(preset.palette.primary, alpha);
      ctx.beginPath();
      ctx.arc(sx, sy, spark.size * (0.85 + frame.bands.treble * 0.8), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Outer & inner radial spectrum bars
    const ringGrad = ctx.createLinearGradient(cx - radius - maxBarLen, cy, cx + radius + maxBarLen, cy);
    addColorStops(ringGrad, preset.gradients.ringStops);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.ringRotation);
    ctx.strokeStyle = ringGrad;
    ctx.shadowColor = preset.palette.primary;
    ctx.shadowBlur = preset.effects.glowBlur * (0.7 + frame.beatPulse * 0.5);
    ctx.lineCap = 'round';

    const minBin = preset.fft.minBin;
    const maxBin = preset.fft.maxBin;
    const binSpan = Math.max(1, maxBin - minBin);

    for (let i = 0; i < segments; i += 1) {
      // Mirror spectrum around the circle for visual symmetry
      const halfIdx = i < segments / 2 ? i : segments - 1 - i;
      const ratio = halfIdx / (segments / 2);
      const binIndex = Math.min(
        frame.spectrum.length - 1,
        Math.floor(minBin + Math.pow(ratio, 1.35) * binSpan)
      );
      const magnitude = frame.spectrum[binIndex];
      const barLength = 8 + magnitude * maxBarLen * (1 + frame.beatPulse * 0.22);
      const innerTail = 4 + magnitude * (maxBarLen * 0.24);

      const angle = (i / segments) * Math.PI * 2;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      ctx.lineWidth = aspectRatio === '9:16' ? 3.2 : 3.8;
      ctx.beginPath();
      ctx.moveTo(cosA * (radius - innerTail), sinA * (radius - innerTail));
      ctx.lineTo(cosA * (radius + barLength), sinA * (radius + barLength));
      ctx.stroke();
    }

    // Crisp neon core ring outline
    ctx.lineWidth = 3.0;
    ctx.strokeStyle = preset.palette.highlight;
    ctx.shadowColor = preset.palette.secondary;
    ctx.shadowBlur = preset.effects.secondaryGlowBlur;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.96, 0, Math.PI * 2);
    ctx.stroke();

    // Inner counter-rotating harmonic waveform ribbon
    ctx.rotate(-this.ringRotation * 2.1);
    ctx.strokeStyle = this.hexWithAlpha(preset.palette.secondary, 0.85);
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    const wavePoints = 96;
    for (let i = 0; i <= wavePoints; i += 1) {
      const idx = Math.floor((i / wavePoints) * (frame.waveform.length - 1));
      const angle = (i / wavePoints) * Math.PI * 2;
      const waveOffset = frame.waveform[idx] * (radius * 0.26);
      const r = radius * 0.72 + waveOffset;
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();

    // Center typography emblem
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = preset.palette.highlight;
    ctx.font = `700 ${Math.round(minDim * 0.032)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.fillText(preset.name, cx, cy - 8);
    ctx.fillStyle = this.hexWithAlpha(preset.palette.primary, 0.9);
    ctx.font = `600 ${Math.round(minDim * 0.017)}px ui-monospace, Consolas, monospace`;
    ctx.fillText(`BEAT ${(frame.beatEnergy * 100).toFixed(0)}%`, cx, cy + 18);
    ctx.restore();
  }

  private renderMirroredBars(payload: RenderContextPayload): void {
    const { preset, frame, aspectRatio, dtSec } = payload;
    const { ctx, width, height } = this;
    const cy = aspectRatio === '9:16' ? height * 0.45 : height * 0.48;
    const sidePadding = aspectRatio === '9:16' ? width * 0.07 : width * 0.08;
    const usableWidth = width - sidePadding * 2;
    const barCount =
      aspectRatio === '9:16'
        ? (preset.effects.barCountPortrait ?? 40)
        : (preset.effects.barCountLandscape ?? 64);

    if (this.peakCaps.length !== barCount) {
      this.peakCaps = new Float32Array(barCount);
    }

    // Subtle studio grid lines
    ctx.save();
    ctx.strokeStyle = preset.palette.grid;
    ctx.lineWidth = 1;
    const gridSteps = 5;
    const maxBarHeight = height * (preset.effects.maxBarHeightRatio ?? 0.34);
    for (let g = 1; g <= gridSteps; g += 1) {
      const offset = (maxBarHeight / gridSteps) * g;
      ctx.beginPath();
      ctx.moveTo(sidePadding, cy - offset);
      ctx.lineTo(width - sidePadding, cy - offset);
      ctx.moveTo(sidePadding, cy + offset);
      ctx.lineTo(width - sidePadding, cy + offset);
      ctx.stroke();
    }
    ctx.restore();

    // Floating background motes
    ctx.save();
    for (let i = 0; i < this.barMotes.length; i += 1) {
      const m = this.barMotes[i];
      m.y -= dtSec * 24 * preset.effects.particleSpeed * (0.5 + frame.beatEnergy);
      if (m.y < 40) {
        m.y = height - 80;
        m.x = sidePadding + ((i * 97) % Math.max(100, usableWidth));
      }
      ctx.fillStyle = this.hexWithAlpha(
        i % 2 === 0 ? preset.palette.primary : preset.palette.secondary,
        0.18 + frame.bands.treble * 0.3
      );
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Center horizon glow
    const centerGlow = ctx.createRadialGradient(
      width * 0.5,
      cy,
      10,
      width * 0.5,
      cy,
      usableWidth * 0.52
    );
    addColorStops(centerGlow, preset.gradients.centerGlowStops);
    ctx.fillStyle = centerGlow;
    ctx.fillRect(0, cy - maxBarHeight * 0.6, width, maxBarHeight * 1.2);

    const slotWidth = usableWidth / barCount;
    const gapRatio = preset.effects.barGapRatio ?? 0.28;
    const barWidth = Math.max(3, slotWidth * (1 - gapRatio));
    const minBin = preset.fft.minBin;
    const maxBin = preset.fft.maxBin;
    const binSpan = Math.max(1, maxBin - minBin);
    const gravity = (preset.effects.peakGravity ?? 0.012) * (dtSec * 60);

    const upGrad = ctx.createLinearGradient(0, cy, 0, cy - maxBarHeight);
    addColorStops(upGrad, preset.gradients.barStops);
    const downGrad = ctx.createLinearGradient(0, cy, 0, cy + maxBarHeight);
    addColorStops(downGrad, preset.gradients.barStops);

    ctx.save();
    ctx.shadowColor = preset.palette.primary;
    ctx.shadowBlur = preset.effects.glowBlur * (0.65 + frame.beatPulse * 0.5);

    const halfCount = barCount / 2;
    for (let i = 0; i < barCount; i += 1) {
      // Center-symmetric frequency distribution (low frequencies near center)
      const distFromCenter = Math.abs(i - (halfCount - 0.5)) / halfCount;
      const binIndex = Math.min(
        frame.spectrum.length - 1,
        Math.floor(minBin + Math.pow(distFromCenter, 1.45) * binSpan)
      );
      const rawVal = frame.spectrum[binIndex];
      const boosted = Math.min(1, rawVal * (1 + frame.beatPulse * preset.fft.beatBoost));

      if (boosted > this.peakCaps[i]) {
        this.peakCaps[i] = boosted;
      } else {
        this.peakCaps[i] = Math.max(0, this.peakCaps[i] - gravity);
      }

      const barH = Math.max(4, boosted * maxBarHeight);
      const x = sidePadding + i * slotWidth + (slotWidth - barWidth) * 0.5;
      const radius = Math.min(barWidth * 0.45, 5);

      // Top mirrored bar
      ctx.fillStyle = upGrad;
      this.fillRoundedRect(x, cy - 3 - barH, barWidth, barH, radius);

      // Bottom mirrored bar (reflection with slightly softer opacity)
      ctx.save();
      ctx.globalAlpha = 0.72;
      ctx.fillStyle = downGrad;
      this.fillRoundedRect(x, cy + 3, barWidth, barH * 0.86, radius);
      ctx.restore();

      // Peak-hold cap
      const peakY = cy - 8 - this.peakCaps[i] * maxBarHeight;
      ctx.fillStyle = preset.palette.highlight;
      ctx.fillRect(x, peakY, barWidth, 3);
    }
    ctx.restore();

    // Centerline oscilloscope waveform
    ctx.save();
    ctx.strokeStyle = preset.palette.highlight;
    ctx.lineWidth = preset.effects.waveStrokeWidth ?? 2.2;
    ctx.shadowColor = preset.palette.secondary;
    ctx.shadowBlur = preset.effects.secondaryGlowBlur;
    ctx.beginPath();
    const samples = 140;
    for (let s = 0; s <= samples; s += 1) {
      const idx = Math.floor((s / samples) * (frame.waveform.length - 1));
      const x = sidePadding + (s / samples) * usableWidth;
      const y = cy + frame.waveform[idx] * (maxBarHeight * 0.24);
      if (s === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  private renderParticleNebula(payload: RenderContextPayload): void {
    const { preset, frame, dtSec, elapsedSec, aspectRatio } = payload;
    const { ctx, width, height } = this;
    const cx = width * 0.5;
    const cy = aspectRatio === '9:16' ? height * 0.45 : height * 0.48;
    const minDim = Math.min(width, height);

    // Layered volumetric nebula glow clouds
    const primaryCloudR = minDim * (0.34 + frame.bands.bass * 0.16 + frame.beatPulse * 0.12);
    const cloud1X = cx + Math.cos(elapsedSec * 0.42) * minDim * 0.1;
    const cloud1Y = cy + Math.sin(elapsedSec * 0.35) * minDim * 0.08;
    const cloud1 = ctx.createRadialGradient(cloud1X, cloud1Y, 8, cloud1X, cloud1Y, primaryCloudR);
    addColorStops(cloud1, preset.gradients.nebulaCloudStops);
    ctx.fillStyle = cloud1;
    ctx.beginPath();
    ctx.arc(cloud1X, cloud1Y, primaryCloudR, 0, Math.PI * 2);
    ctx.fill();

    const secondaryCloudR = minDim * (0.3 + frame.bands.mid * 0.15);
    const cloud2X = cx - Math.cos(elapsedSec * 0.31) * minDim * 0.14;
    const cloud2Y = cy + Math.cos(elapsedSec * 0.46) * minDim * 0.1;
    const cloud2 = ctx.createRadialGradient(cloud2X, cloud2Y, 8, cloud2X, cloud2Y, secondaryCloudR);
    addColorStops(cloud2, preset.gradients.secondaryCloudStops);
    ctx.fillStyle = cloud2;
    ctx.beginPath();
    ctx.arc(cloud2X, cloud2Y, secondaryCloudR, 0, Math.PI * 2);
    ctx.fill();

    const speedMult = preset.effects.particleSpeed * (0.6 + frame.overallEnergy * 1.45);
    const orbitPull = preset.effects.orbitPull ?? 0.018;
    const turbulence = preset.effects.turbulence ?? 0.65;
    const burstForce = preset.effects.burstForce ?? 4.8;
    const linkDistance = preset.effects.linkDistance ?? 118;
    const paletteColors = [
      preset.palette.primary,
      preset.palette.secondary,
      preset.palette.accent,
      preset.palette.highlight
    ];

    // Update particle physics
    const stepScale = Math.min(dtSec * 60, 2.5);
    for (let i = 0; i < this.nebulaParticles.length; i += 1) {
      const p = this.nebulaParticles[i];
      const dx = cx - p.x;
      const dy = cy - p.y;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = dx / dist;
      const ny = dy / dist;

      // Gentle orbital swirl + gravity toward center
      const tangentX = -ny;
      const tangentY = nx;
      p.vx += (nx * orbitPull * 2.2 + tangentX * orbitPull * 3.1) * stepScale;
      p.vy += (ny * orbitPull * 2.2 + tangentY * orbitPull * 3.1) * stepScale;

      // Organic turbulence
      p.vx += Math.cos(elapsedSec * 1.6 + p.phase) * 0.045 * turbulence * stepScale;
      p.vy += Math.sin(elapsedSec * 1.4 + p.phase) * 0.045 * turbulence * stepScale;

      // Radial burst on beat
      if (frame.isBeat) {
        const push = (burstForce * (0.45 + frame.beatEnergy * 0.85)) / Math.max(0.55, dist / (minDim * 0.3));
        p.vx -= nx * Math.min(push, 6.5);
        p.vy -= ny * Math.min(push, 6.5);
      }

      // Damping
      p.vx *= 0.965;
      p.vy *= 0.965;

      p.x += p.vx * speedMult * stepScale;
      p.y += p.vy * speedMult * stepScale;

      // Soft wrap around canvas edges
      const margin = 36;
      if (p.x < -margin) p.x = width + margin;
      else if (p.x > width + margin) p.x = -margin;
      if (p.y < -margin) p.y = height + margin;
      else if (p.y > height + margin) p.y = -margin;
    }

    // Draw constellation links between nearby particles
    ctx.save();
    ctx.lineWidth = 1.0;
    const maxLinkDistSq = linkDistance * linkDistance;
    const linkCheckLimit = Math.min(this.nebulaParticles.length, 92);
    for (let i = 0; i < linkCheckLimit; i += 1) {
      const a = this.nebulaParticles[i];
      for (let j = i + 1; j < linkCheckLimit; j += 1) {
        const b = this.nebulaParticles[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < maxLinkDistSq) {
          const proximity = 1 - Math.sqrt(distSq) / linkDistance;
          const alpha = proximity * (0.14 + frame.bands.mid * 0.28 + frame.beatPulse * 0.18);
          ctx.strokeStyle = this.hexWithAlpha(preset.palette.primary, alpha);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }
    ctx.restore();

    // Draw luminous nebula particles
    ctx.save();
    ctx.shadowBlur = preset.effects.glowBlur * 0.55;
    for (let i = 0; i < this.nebulaParticles.length; i += 1) {
      const p = this.nebulaParticles[i];
      const specIdx = Math.min(
        frame.spectrum.length - 1,
        preset.fft.minBin + ((i * 3) % Math.max(1, preset.fft.maxBin - preset.fft.minBin))
      );
      const energy = frame.spectrum[specIdx];
      const twinkle = 0.72 + 0.28 * Math.sin(elapsedSec * 4.5 + p.phase);
      const radius = p.size * (0.75 + energy * 1.45 + frame.beatPulse * 0.55);
      const color = paletteColors[p.colorIndex % paletteColors.length];

      ctx.shadowColor = color;
      ctx.fillStyle = this.hexWithAlpha(color, Math.min(1, (p.alpha + energy * 0.4) * twinkle));
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Central pulsing harmonic ring in nebula core
    ctx.save();
    const coreRadius = minDim * (0.065 + frame.bands.subBass * 0.045 + frame.beatPulse * 0.05);
    ctx.strokeStyle = this.hexWithAlpha(preset.palette.highlight, 0.55 + frame.beatPulse * 0.35);
    ctx.lineWidth = 2.2;
    ctx.shadowColor = preset.palette.accent;
    ctx.shadowBlur = preset.effects.glowBlur;
    ctx.beginPath();
    ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private updateAndDrawShockwaves(preset: PresetSpec, dtSec: number): void {
    const { ctx, width, height } = this;
    const cx = width * 0.5;
    const cy = height > width ? height * 0.45 : height * 0.47;
    const decay = preset.effects.shockwaveDecay ?? 0.92;
    const frameFactor = Math.min(dtSec * 60, 2.5);

    ctx.save();
    for (let i = this.shockwaves.length - 1; i >= 0; i -= 1) {
      const wave = this.shockwaves[i];
      wave.radius += (wave.maxRadius - wave.radius) * 0.09 * frameFactor + 3.2 * frameFactor;
      wave.alpha *= Math.pow(decay, frameFactor);

      if (wave.alpha <= 0.02 || wave.radius >= wave.maxRadius) {
        this.shockwaves.splice(i, 1);
        continue;
      }

      ctx.strokeStyle = this.hexWithAlpha(wave.color, wave.alpha);
      ctx.lineWidth = wave.lineWidth;
      ctx.beginPath();
      ctx.arc(cx, cy, wave.radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawCanvasOverlays(payload: RenderContextPayload): void {
    const {
      preset,
      aspectRatio,
      subtitle,
      trackLabel,
      currentTime,
      duration,
      isRecording,
      recordingElapsedMs
    } = payload;
    const { ctx, width, height } = this;
    const isPortrait = aspectRatio === '9:16';
    const marginX = isPortrait ? 32 : 42;
    const marginTop = isPortrait ? 32 : 28;

    // Top-left minimal Studio badge
    ctx.save();
    ctx.font = `600 ${isPortrait ? 15 : 14}px ui-monospace, Consolas, monospace`;
    const badgeText = `PULSEFRAME · ${preset.name}`;
    const badgeTextW = ctx.measureText(badgeText).width;
    const badgeW = badgeTextW + 28;
    const badgeH = 32;

    ctx.fillStyle = preset.palette.subtitleBg;
    this.fillRoundedRect(marginX, marginTop, badgeW, badgeH, 16);
    ctx.strokeStyle = this.hexWithAlpha(preset.palette.primary, 0.42);
    ctx.lineWidth = 1;
    this.strokeRoundedRect(marginX, marginTop, badgeW, badgeH, 16);

    ctx.fillStyle = preset.palette.primary;
    ctx.beginPath();
    ctx.arc(marginX + 14, marginTop + badgeH * 0.5, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = preset.palette.subtitleText;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(badgeText, marginX + 24, marginTop + badgeH * 0.5 + 0.5);

    // Top-right Aspect / REC badge
    const rightText = isRecording
      ? `REC ${formatClock(recordingElapsedMs / 1000)}`
      : `${aspectRatio} · ${width}×${height}`;
    const rightTextW = ctx.measureText(rightText).width;
    const rightW = rightTextW + (isRecording ? 32 : 22);
    const rightX = width - marginX - rightW;

    ctx.fillStyle = isRecording ? 'rgba(190, 18, 60, 0.84)' : preset.palette.subtitleBg;
    this.fillRoundedRect(rightX, marginTop, rightW, badgeH, 16);
    ctx.strokeStyle = isRecording
      ? 'rgba(251, 113, 133, 0.85)'
      : this.hexWithAlpha(preset.palette.secondary, 0.35);
    this.strokeRoundedRect(rightX, marginTop, rightW, badgeH, 16);

    if (isRecording) {
      ctx.fillStyle = '#fff1f2';
      ctx.beginPath();
      ctx.arc(rightX + 14, marginTop + badgeH * 0.5, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(rightText, rightX + 25, marginTop + badgeH * 0.5 + 0.5);
    } else {
      ctx.fillStyle = preset.palette.subtitleText;
      ctx.fillText(rightText, rightX + 11, marginTop + badgeH * 0.5 + 0.5);
    }
    ctx.restore();

    // Bottom embedded Subtitle Overlay (rendered directly into canvas & exported WebM)
    const cleanSubtitle = subtitle.trim();
    const progressBarY = height - (isPortrait ? 44 : 30);

    if (cleanSubtitle.length > 0) {
      ctx.save();
      const fontSize = isPortrait ? 24 : 22;
      ctx.font = `600 ${fontSize}px system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
      const maxTextWidth = width - marginX * 2 - 44;
      const lines = this.wrapText(cleanSubtitle, maxTextWidth, 2);
      const lineHeight = fontSize * 1.38;
      let widestLine = 0;
      for (const line of lines) {
        widestLine = Math.max(widestLine, ctx.measureText(line).width);
      }

      const pillW = Math.min(width - marginX * 2, widestLine + 44);
      const pillH = lines.length * lineHeight + 22;
      const pillX = (width - pillW) * 0.5;
      const pillY = progressBarY - pillH - (isPortrait ? 34 : 22);

      ctx.fillStyle = preset.palette.subtitleBg;
      this.fillRoundedRect(pillX, pillY, pillW, pillH, 18);
      ctx.strokeStyle = this.hexWithAlpha(preset.palette.primary, 0.45);
      ctx.lineWidth = 1.2;
      this.strokeRoundedRect(pillX, pillY, pillW, pillH, 18);

      ctx.fillStyle = preset.palette.subtitleText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
      ctx.shadowBlur = 8;

      const startY = pillY + pillH * 0.5 - ((lines.length - 1) * lineHeight) * 0.5;
      for (let i = 0; i < lines.length; i += 1) {
        ctx.fillText(lines[i], width * 0.5, startY + i * lineHeight);
      }
      ctx.restore();
    }

    // Bottom Canvas Timeline Strip (track label + time + thin progress bar)
    ctx.save();
    const barW = width - marginX * 2;
    const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

    ctx.font = `500 ${isPortrait ? 13 : 12}px ui-monospace, Consolas, monospace`;
    ctx.fillStyle = this.hexWithAlpha(preset.palette.subtitleText, 0.72);
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillText(trackLabel, marginX, progressBarY - 6);

    ctx.textAlign = 'right';
    ctx.fillText(
      `${formatClock(currentTime)} / ${formatClock(duration)}`,
      width - marginX,
      progressBarY - 6
    );

    // Track rail
    ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
    this.fillRoundedRect(marginX, progressBarY, barW, 5, 2.5);

    // Active progress fill
    const progGrad = ctx.createLinearGradient(marginX, 0, marginX + barW, 0);
    progGrad.addColorStop(0, preset.palette.primary);
    progGrad.addColorStop(1, preset.palette.secondary);
    ctx.fillStyle = progGrad;
    this.fillRoundedRect(marginX, progressBarY, Math.max(6, barW * progress), 5, 2.5);
    ctx.restore();
  }

  private wrapText(text: string, maxWidth: number, maxLines: number): string[] {
    const { ctx } = this;
    if (ctx.measureText(text).width <= maxWidth) {
      return [text];
    }
    const lines: string[] = [];
    let current = '';
    for (const char of text) {
      const candidate = current + char;
      if (ctx.measureText(candidate).width > maxWidth && current.length > 0) {
        lines.push(current);
        current = char;
        if (lines.length === maxLines - 1) {
          break;
        }
      } else {
        current = candidate;
      }
    }
    if (current.length > 0) {
      if (lines.length < maxLines) {
        let remainder = text.slice(lines.join('').length);
        while (remainder.length > 1 && ctx.measureText(remainder + '…').width > maxWidth) {
          remainder = remainder.slice(0, -1);
        }
        lines.push(remainder.length < text.slice(lines.join('').length).length ? `${remainder}…` : remainder);
      }
    }
    return lines.slice(0, maxLines);
  }

  private fillRoundedRect(x: number, y: number, w: number, h: number, r: number): void {
    const { ctx } = this;
    const radius = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
    ctx.fill();
  }

  private strokeRoundedRect(x: number, y: number, w: number, h: number, r: number): void {
    const { ctx } = this;
    const radius = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
    ctx.stroke();
  }

  private initRingSparks(count: number): void {
    const rand = createDeterministicPrng(4019);
    this.orbitSparks = Array.from({ length: count }, () => ({
      angle: rand() * Math.PI * 2,
      radiusRatio: rand(),
      speed: 0.25 + rand() * 0.7,
      size: 1.4 + rand() * 2.4,
      phase: rand() * Math.PI * 2
    }));
  }

  private initBarMotes(count: number): void {
    const rand = createDeterministicPrng(7919);
    this.barMotes = Array.from({ length: count }, () => ({
      x: rand() * this.width,
      y: rand() * this.height,
      vx: 0,
      vy: -(0.3 + rand() * 0.6),
      size: 1.5 + rand() * 2.5,
      colorIndex: Math.floor(rand() * 4),
      alpha: 0.35 + rand() * 0.4,
      phase: rand() * Math.PI * 2
    }));
  }

  private initNebulaParticles(count: number): void {
    const rand = createDeterministicPrng(9371);
    this.nebulaParticles = Array.from({ length: count }, () => ({
      x: rand() * this.width,
      y: rand() * this.height,
      vx: (rand() - 0.5) * 1.4,
      vy: (rand() - 0.5) * 1.4,
      size: 1.8 + rand() * 3.4,
      colorIndex: Math.floor(rand() * 4),
      alpha: 0.35 + rand() * 0.45,
      phase: rand() * Math.PI * 2
    }));
  }

  private hexWithAlpha(color: string, alpha: number): string {
    const clampedAlpha = Math.max(0, Math.min(1, alpha));
    if (color.startsWith('#')) {
      const hex = color.slice(1);
      if (hex.length === 6) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        return `rgba(${r}, ${g}, ${b}, ${clampedAlpha.toFixed(3)})`;
      }
    }
    return color;
  }
}
