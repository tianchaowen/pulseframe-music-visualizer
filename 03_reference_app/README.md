# PulseFrame Studio (`03_reference_app`)

**PulseFrame Studio** 是一款 100% 本地离线、零外部资源依赖的程序化多模式音乐可视化与 WebM 视频导出工作台，基于 **TypeScript + Vite + HTML5 Canvas 2D + Web Audio API** 构建。

---

## 核心特性

- **内置程序化合成曲目 + 本地音频上传**：内置 2 首原创 Web Audio 合成电子曲目（《午夜脉冲》《琥珀地平线》），并支持拖拽或点击选择本地 `audio/*` 文件解码播放。
- **实时 6 频段 FFT 与节拍检测**：按 `02_inputs/audio_visual_spec.md` 实现六频段能量映射、快攻慢释 EMA 平滑与动态阈值低频节拍脉冲检测。
- **三套高辨识度视觉主题**：严格对齐 `presets_spec.json` 的配色与参数：
  1. `环形霓虹频谱`（Neon Ring Spectrum）
  2. `镜像柱状波形`（Mirrored Bar Waveform）
  3. `节拍粒子星云`（Beat Particle Nebula）
- **16:9 横屏 & 9:16 竖屏一键切换**：原生支持 `1280×720` 与 `720×1280` 构图切换，三套主题与字幕自动适配安全区。
- **实时字幕叠加 + 一键 WebM 录制导出**：字幕与进度条直接绘制到 Canvas 中，通过 `canvas.captureStream(30)` + `MediaRecorder`（VP9/VP8/WebM 降级）一键导出 `.webm` 视频。
- **无头测试模式（`?testMode=1`）**：无需物理声卡，自动使用确定性 JS 合成 FFT 与节拍帧驱动持续动画，并通过只读 `window.__PULSEFRAME_STATE__` 暴露实时状态，确保 `MediaRecorder` 稳定生成非空 `.webm`。

---

## 本地开发与校验命令

在 `03_reference_app/` 目录下执行：

```bash
# 1. 安装锁定依赖
npm ci

# 2. TypeScript 静态类型检查（零错误）
npm run typecheck

# 3. 生产构建（输出到 dist/）
npm run build

# 4. 启动本地开发服务器（默认 http://127.0.0.1:5173/）
npm run dev

# 5. 预览生产构建产物
npm run preview
```

---

## 无头测试模式与状态接口（`?testMode=1`）

访问以下 URL 即可启用无头测试模式：

```text
http://127.0.0.1:5173/?testMode=1
```

在 `?testMode=1` 模式下：
1. 页面加载后自动开始确定性程序化频谱与节拍动画播放（`isPlaying === true`）。
2. `window.__PULSEFRAME_STATE__` 为只读冻结对象，实时暴露以下字段：
   - `testMode`, `isPlaying`, `activeTrackId`, `activePresetId`, `aspectRatio`
   - `sensitivity`, `smoothing`, `subtitle`, `currentTime`, `duration`
   - `beatEnergy`, `isBeat`, `frameCount`
   - `isRecording`, `lastRecordingSizeBytes`, `lastRecordingMimeType`, `audioSource`
3. 点击顶部 **录制并导出 WebM**（`#record-toggle-btn`）开始录制，再次点击停止后即可生成 `size > 0` 的 `.webm` Blob，并更新 `lastRecordingSizeBytes` 与 `lastRecordingMimeType`。

---

## Docker 构建与运行

`03_reference_app/` 为自包含构建上下文，可直接在此目录内构建镜像（基于 `node:20-bookworm-slim`）：

```bash
cd 03_reference_app
docker build -t pulseframe-studio:latest .
docker run --rm -p 4173:4173 pulseframe-studio:latest
```

启动后访问 `http://127.0.0.1:4173/` 或 `http://127.0.0.1:4173/?testMode=1`。
