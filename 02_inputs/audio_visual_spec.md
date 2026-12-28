# PulseFrame Studio — 音频分析与声画映射技术规范

本文档定义 PulseFrame Studio 中从 Web Audio `AnalyserNode`（或无头测试模式下的确定性合成谱）到 Canvas 2D 视觉渲染引擎的完整信号处理管线。

---

## 1. FFT 采样与频率分箱参数

- **默认 FFT 大小**：`fftSize = 1024`（产生 `frequencyBinCount = 512` 个线性频率分量）
- **标准采样率假设**：由 `AudioContext.sampleRate` 动态读取（常见为 `44100 Hz` 或 `48000 Hz`；测试模式默认 `48000 Hz`）
- **单 Bin 频率分辨率**：
  $$\Delta f = \frac{\text{sampleRate}}{\text{fftSize}}$$
  在 `48000 Hz / 1024` 下，$\Delta f = 46.875\text{ Hz}$。
- **幅值归一化**：`getByteFrequencyData` 输出范围 `[0, 255]`，按 `raw[i] / 255` 映射到 `[0, 1]`。

---

## 2. 六频段（6-Band）声画映射定义

为避免高频能量过弱或低频占据视觉主导，将线性 FFT 分箱划分为 6 个具有音乐听感意义的频段：

| 频段键名 | 中文名称 | 频率范围 (Hz) | 主要乐器成分 | 视觉驱动用途 |
| :--- | :--- | :--- | :--- | :--- |
| `subBass` | 超低频 | `20 – 60` | 808 Sub、超低底鼓 | 核心缩放、节拍冲击波半径、星云引力脉冲 |
| `bass` | 低频 | `60 – 250` | 底鼓主体、合成贝斯 | 节拍能量检测主信号、内环发光强度、柱状低音区 |
| `lowMid` | 中低频 | `250 – 500` | 军鼓腔体、温暖 Pad | 背景渐变呼吸、星云雾层扩散 |
| `mid` | 中频 | `500 – 2000` | 主旋律合成器、人声主体 | 频谱中段高度、粒子连线密度 |
| `highMid` | 中高频 | `2000 – 6000` | 合成器泛音、军鼓响弦 | 霓虹射线锐度、峰值帽跃升 |
| `treble` | 高频 | `6000 – 16000` | 踩镲、空气感、高频闪烁 | 微粒星闪、外圈高光抖动与色相微移 |

每个频段的瞬时能量计算方式为该频率区间对应 bin 索引 `[startBin, endBin]` 的均方根（RMS）或均值，再乘以用户灵敏度系数 `sensitivity` 与预设 `fft.gain`，最后软限幅（soft clamp）至 `[0, 1]`。

---

## 3. 时域频谱平滑算法（Spectral Smoothing）

为消除单帧毛刺并让用户自由在“凌厉瞬态”与“丝滑流体”之间切换，采用两级平滑：

1. **Web Audio 节点级平滑**：`analyser.smoothingTimeConstant = clamp(userSmoothing * 0.55 + presetSmoothing * 0.35, 0.1, 0.92)`。
2. **应用层指数滑动平均（EMA）**：
   $$S_t[i] = \alpha \cdot S_{t-1}[i] + (1 - \alpha) \cdot \min(1,\ X_t[i] \cdot \text{sensitivity} \cdot \text{gain})$$
   其中有效平滑因子：
   $$\alpha = \text{clamp}(0.65 \cdot \text{userSmoothing} + 0.35 \cdot \text{presetSmoothing},\ 0.10,\ 0.94)$$

同时采用**快攻慢释（Fast Attack, Smooth Release）**策略：当新值高于上一帧（瞬态冲击）时，将有效平滑因子减半（`0.5 * alpha`），保证鼓点瞬间起跳不延迟；回落时保持完整 `alpha`，令动画收尾顺滑。

---

## 4. 低频节拍能量检测算法（Beat Detection）

### 4.1 瞬时低频能量
取超低频与低频加权组合：
$$E_{\text{low}}(t) = 0.45 \cdot \text{subBass}(t) + 0.55 \cdot \text{bass}(t)$$

### 4.2 滑动历史均值与动态阈值
维护长度为 `N = 43` 帧（约 0.72 秒 @ 60fps）的环形能量历史队列 $H$：
$$\bar{E} = \frac{1}{|H|} \sum_{k \in H} H_k$$
计算能量方差 $\sigma^2$ 以增强动态适应性：
$$C = \text{clamp}(1.38 - 0.12 \cdot \text{sensitivity},\ 1.12,\ 1.48)$$
动态节拍触发阈值：
$$T(t) = \max(0.24,\ \bar{E} \cdot C)$$

### 4.3 触发条件与冷却防抖
当同时满足以下条件时判定为一次有效节拍（`isBeat = true`）：
1. $E_{\text{low}}(t) > T(t)$
2. $E_{\text{low}}(t) - E_{\text{low}}(t - 1) > 0.035$（上升沿检测，防止长低音持续误触发）
3. 距上次节拍触发间隔 $\Delta t \ge 210\text{ ms}$（对应最高 ~285 BPM，杜绝双触发）

### 4.4 节拍脉冲衰减（Beat Pulse Envelope）
维护连续的视觉脉冲包络 `beatPulse ∈ [0, 1]`：
- 触发节拍瞬间：`beatPulse = clamp(0.75 + E_low * 0.45, 0.75, 1.0)`
- 非触发帧按帧时间步长 `dt` 指数衰减：`beatPulse *= Math.pow(0.86, dt * 60)`
- 对外暴露：`beatEnergy = clamp(Math.max(E_low, beatPulse * 0.9), 0, 1)`，供三套视觉主题驱动缩放、光晕、冲击波与粒子爆发力。

---

## 5. 无头测试模式（`?testMode=1`）确定性频谱合成

当浏览器处于 `?testMode=1` 或无物理音频输出设备（`AudioContext` 被禁用/挂起）时，分析器无缝切换到确定性程序化频谱发生器：
- 根据当前激活曲目的 `bpm`、步进时间 `stepPhase` 与 `kick / snare / hihat / bassHz / leadHz` 节拍序列，实时生成物理意义一致的 512-bin FFT 频谱数组与时域波形数组：
  - 底鼓拍点（`kick[step] === 1`）在 `bin 1..14` 注入指数衰减脉冲包络；
  - 军鼓拍点（`snare[step] === 1`）在中频 `bin 18..90` 注入宽带瞬态能量；
  - 踩镲（`hihat[step] === 1`）在高频 `bin 120..240` 注入闪烁能量；
  - 旋律与贝斯音高按 $\text{bin} = \text{round}(f / \Delta f)$ 注入基频与二次/三次谐波峰。
- 将生成的频谱直接送入与真实音频完全相同的 **6 频段映射 + EMA 平滑 + 动态阈值节拍检测** 管线，确保无头自动化验证与真实播放的视觉运动规律、节拍触发和 WebM 录制输出完全一致。
