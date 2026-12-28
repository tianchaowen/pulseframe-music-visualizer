# PulseFrame Studio 原创性与来源清单

## 原创性与使用授权声明

本交付中的 PulseFrame Studio 应用代码、Canvas 视觉渲染、界面与交互、预设数据、合成曲目定义、项目图示、rubric、测试和项目文档，均为 PulseFrame Studio 项目专门创作的材料。应用不捆绑第三方图片、字体、录音或音乐文件；内置曲目由 Web Audio 程序化合成。

对于上述由项目贡献者创作且其享有权利或有权授权的原创项目材料，权利人明确授权将其用于 **AI 模型训练、AI 评测与衍生改写加工（AI model training, evaluation, and derivative rewriting/processing）**。该授权包括为这些用途进行复制、格式转换、标注、分析、改写、衍生处理、存储和展示。此授权仅覆盖项目贡献者有权授权的原创材料，不改变下列开源依赖自身的许可条件，也不覆盖之后由用户导入的第三方音频或其他素材。

应用构建和测试依赖均为开源软件。依赖代码没有复制进应用源文件或构建产物；每项依赖继续受其上游许可证约束。精确版本以 `03_reference_app/package-lock.json` 为准。

## 开源依赖完整清单

清单含直接依赖、传递依赖以及锁文件中跨平台可选二进制包；括号中为锁定版本与许可证标识。

| 依赖 | 版本 | 许可证 | 用途 / 备注 |
| --- | --- | --- | --- |
| `@playwright/test` | 1.66.1 | Apache-2.0 | Playwright E2E 测试框架 |
| `playwright` | 1.66.1 | Apache-2.0 | Playwright Node API |
| `playwright-core` | 1.66.1 | Apache-2.0 | Playwright 浏览器驱动核心 |
| `typescript` | 5.9.3 | Apache-2.0 | TypeScript 编译器 / 类型检查 |
| `vite` | 6.4.6 | MIT | 本地开发与构建 |
| `@types/estree` | 1.0.11 | MIT | ESTree 类型定义 |
| `esbuild` | 0.25.12 | MIT | Vite 转换工具 |
| `@esbuild/*` | 0.25.12 | MIT | esbuild 平台包：`aix-ppc64`, `android-arm`, `android-arm64`, `android-x64`, `darwin-arm64`, `darwin-x64`, `freebsd-arm64`, `freebsd-x64`, `linux-arm`, `linux-arm64`, `linux-ia32`, `linux-loong64`, `linux-mips64el`, `linux-ppc64`, `linux-riscv64`, `linux-s390x`, `linux-x64`, `netbsd-arm64`, `netbsd-x64`, `openbsd-arm64`, `openbsd-x64`, `openharmony-arm64`, `sunos-x64`, `win32-arm64`, `win32-ia32`, `win32-x64` |
| `rollup` | 4.71.1 | MIT | Vite 打包器 |
| `@rollup/rollup-*` | 4.71.1 | MIT | Rollup 平台包：`android-arm-eabi`, `android-arm64`, `android-x64`, `darwin-arm64`, `darwin-x64`, `freebsd-arm64`, `freebsd-x64`, `linux-arm-gnueabihf`, `linux-arm-musleabihf`, `linux-arm64-gnu`, `linux-arm64-musl`, `linux-loong64-gnu`, `linux-loong64-musl`, `linux-ppc64-gnu`, `linux-ppc64-musl`, `linux-riscv64-gnu`, `linux-riscv64-musl`, `linux-s390x-gnu`, `linux-x64-gnu`, `linux-x64-musl`, `openbsd-x64`, `openharmony-arm64`, `win32-arm64-msvc`, `win32-ia32-msvc`, `win32-x64-gnu`, `win32-x64-msvc` |
| `fdir` | 6.5.0 | MIT | 文件遍历依赖 |
| `tinyglobby` | 0.2.17 | MIT | Vite 文件匹配依赖 |
| `fsevents` | 2.3.3 | MIT | macOS 可选文件监视依赖 |
| `nanoid` | 3.3.20 | MIT | ID 生成依赖 |
| `picocolors` | 1.1.1 | ISC | 终端颜色输出依赖 |
| `picomatch` | 4.0.7 | MIT | glob 匹配依赖 |
| `postcss` | 8.5.35 | MIT | CSS 转换依赖 |
| `source-map-js` | 1.3.0 | BSD-3-Clause | Source map 依赖 |

`@esbuild/*`, `@rollup/rollup-*` 和 `fsevents` 中与当前 Windows 环境不匹配的包是 npm 锁文件中的可选平台依赖；npm 按运行平台选择安装。它们仍列出以便完整反映锁文件。

## 应用与测试素材来源

- `01_requirements/PRD.md` 与 `02_inputs/` 是本项目规格和输入素材。
- `03_reference_app/src/`、`03_reference_app/index.html` 和 `03_reference_app/src/styles.css` 是本项目应用实现；不加载远程图片、字体、CDN、API 或音乐文件。
- `04_rubric/` 是本项目的评估、结构校验和自动化回归材料。
- `04_rubric/evidence/` 中的截图和 WebM 是在本地 Playwright Chromium 中针对该应用生成的测试证据。
