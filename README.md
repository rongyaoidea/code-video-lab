# code-video-lab

[![Smoke test](https://github.com/rongyaoidea/code-video-lab/actions/workflows/smoke.yml/badge.svg)](https://github.com/rongyaoidea/code-video-lab/actions/workflows/smoke.yml)
[![Demo release](https://img.shields.io/badge/release-demo--v0.1-FF5B2E)](https://github.com/rongyaoidea/code-video-lab/releases/tag/demo-v0.1)

用代码写视频的公开实验室：HTML / Canvas / SVG / WebGL 写画面，Chromium 逐帧截图，FFmpeg 编码成 MP4；最终导出交给 **GitHub Actions 公开仓库的免费 4 vCPU Linux runner** 并行跑。

- 每个视频 = `videos/<slug>/index.html` 一个目录，纯静态、零构建
- `renderAt(t)` 是时间的纯函数：无 `Date.now()`、无 `Math.random()`，任意一帧可单独重绘
- 本地保留秒级预览和调参；成片走 `workflow_dispatch` 云端渲染，产物进 Artifact 或 GitHub Release

示例成片源码：[`videos/hello-frames/index.html`](videos/hello-frames/index.html)（8 秒，纯代码，无图片/无视频素材）。

## 目录结构

```
.
├─ harness/
│  ├─ render.mjs        # 核心：Playwright Chromium 逐帧 PNG → FFmpeg H.264 (BT.709)
│  ├─ new.mjs           # 脚手架：新建 videos/<slug>/
│  └─ plan.mjs          # CI 用：把 videos 输入解析成 matrix
├─ videos/
│  └─ hello-frames/
│     ├─ index.html     # 示例成片（所有画面都在这个文件里）
│     └─ assets/fonts/  # Jost.ttf + OFL.txt
└─ .github/workflows/
   ├─ render.yml        # 手动触发：云端渲染成片 → Artifact / Release
   └─ smoke.yml         # push 时自动渲染 1 秒半分辨率预览，验证管线没坏
```

## 本地使用

需要 Node ≥ 20、FFmpeg 在 `PATH` 中。

```bash
npm install
npx playwright install chromium     # 首次安装浏览器（需要系统依赖时加 --with-deps）

# 完整渲染 → videos/hello-frames/out/hello-frames.mp4
npm run render -- hello-frames

# 快速预览：半分辨率
npm run render -- hello-frames --scale 0.5 --workers 2

# 只渲染 2s..4s，另存路径
npm run render -- hello-frames --from 2 --to 4 --out out/clip.mp4

# 抽静帧（PNG）做画面检查 → videos/hello-frames/out/stills/
npm run stills -- hello-frames --stills 0.5,2,4.2,6.5

# 新建一个视频
npm run new -- my-film --title "My Film"
```

Windows 下 `npm run stills -- hello-frames --stills ...` 里的 `--` 不能省，否则参数会被 npm 吞掉。

### `render.mjs` 参数

| 参数 | 说明 |
|---|---|
| `--stills 0,1.5,3` | 只抽静帧 PNG，不渲染视频 |
| `--from <秒>` / `--to <秒>` | 渲染时间区间，输出从 0 开始 |
| `--workers <n>` | 并行浏览器 worker 数，默认 `min(4, CPU 线程数)`；一个 worker 独占一个 Chromium |
| `--scale <n>` | 输出缩放，`0.5` 为半分辨率预览，默认 `1` |
| `--crf <n>` / `--preset <name>` / `--threads <n>` | x264 质量与编码参数，默认 `16` / `medium` / `2` |
| `--out <path>` | 输出路径；`--stills` 模式下是输出目录 |
| `--audio <path>` / `--noaudio` | 指定音频或忽略音频 |
| `--w` `--h` `--fps` `--duration` | 覆盖页面里的 `window.VIDEO` |
| `--keep-temp` | 保留临时分段目录 |

编码固定走 BT.709：`scale=out_color_matrix=bt709:out_range=tv → yuv420p → libx264`，并写入 `colorspace/color_primaries/color_trc=bt709`。

## 视频契约

`videos/<slug>/index.html` 在 `window.__ready = true` 之前：

```js
window.VIDEO = { width: 1920, height: 1080, fps: 30, duration: 8 }; // 可省略，默认即此
window.renderAt = async (t) => {
  // t 是秒。根据 t 重绘整帧（canvas / DOM / SVG 均可）
};
// 资源、字体加载完后：
window.__ready = true;
```

规则：

1. **帧 = f(t)**。不要用 `Date.now()`、`performance.now()`、`Math.random()` 或自增计数器驱动画面；随机用固定种子的伪随机函数。
2. **不要靠播放推进动画**。`renderAt(t)` 会被乱序/分段调用（`--from/--to`、多 worker），每次都必须能独立画出 `t` 对应的完整画面。
3. CSS 动画 / WAAPI 会被自动 `pause()` 并 `currentTime = t*1000`，但主逻辑请放在 `renderAt` 里。
4. 字体、图片等外部资源用相对路径放在 `videos/<slug>/assets/`，并在 `window.__ready` 之前 `await document.fonts.ready`。
5. 每次 `renderAt` 后渲染器会等两次 `requestAnimationFrame` 再截图；`renderAt` 内部不要留未完成的异步绘制。

### 加音频

在视频目录放 `audio.wav`（或 `.mp3/.m4a/.aac/.ogg/.flac`），渲染时会自动按 320k AAC 合入；`--from` 时会同步裁掉音频开头。也可以用 `--audio path.wav` 指定。视频长度由 `duration` 决定，音频短了自动补静音，长了按 `--shortest` 截断。

### 字体

- 仓库内的 `Jost.ttf`（SIL OFL 1.1，见 `videos/hello-frames/assets/fonts/OFL.txt`）用于示例片。
- 中文成片：CI 已安装 `fonts-noto-cjk`；更稳的做法是把字体文件随视频放进 `assets/fonts/` 并用 `@font-face` 引用，避免 Windows 本地与 Ubuntu runner 字体不一致。
- 本地若使用系统字体，先确认 Ubuntu runner 上存在同名字体；否则排版会变。

## 云端渲染（GitHub Actions）

公开仓库的标准 runner 是 **4 vCPU / 16 GB RAM / 14 GB SSD**，公开仓库免费且不限时长。

1. 网页：`Actions → Render video → Run workflow`
2. 或命令行：

```bash
gh workflow run render.yml \
  -f videos=hello-frames \
  -f workers=4

# 多个视频同时渲染（每个视频一个 job、各自一台 4 vCPU runner）
gh workflow run render.yml -f videos=hello-frames,my-film

# 只渲染片段做预览
gh workflow run render.yml -f videos=hello-frames -f from=0 -f to=2 -f scale=0.5 -f crf=20

# 顺手发一个 GitHub Release 并附上 MP4
gh workflow run render.yml -f videos=hello-frames -f release_tag=v0.1
```

参数说明：

| 输入 | 默认 | 说明 |
|---|---|---|
| `videos` | `hello-frames` | 逗号分隔的 slug，或 `all` 渲染 `videos/` 下全部 |
| `from` / `to` | `0` / 空 | 时间区间（秒），`to` 留空 = 到片尾 |
| `workers` | `4` | 每个视频内部并行的浏览器 worker 数（公开 runner 4 vCPU，建议 `2–4`） |
| `crf` | `16` | x264 CRF |
| `scale` | `1` | 输出缩放 |
| `release_tag` | 空 | 非空时创建/复用该 Release 并把 MP4 传上去（`--clobber` 覆盖同名文件） |

产物位置：

- **Artifact**：每次运行保留 14 天，名字 `video-<slug>-run<run_number>-<attempt>`，里面是 `videos/<slug>/out/<slug>.mp4`
- **Release**（填了 `release_tag` 时）：长期保存，可直接对外分享

`render.yml` 用 `plan` job 把 `videos` 解析成 matrix，每个视频独立 job 并行；单个视频内部由 `--workers` 再切帧段并行，各段 libx264 编码后用 concat demuxer `-c copy` 拼接，最后合入音频。

### 免费额度备忘（2026-12）

- 公开仓库标准 runner：免费、不限分钟；单 job 上限 6 小时
- 私有仓库 Free 档：每月 $12 计算额度（约 2,000 Linux 2 核分钟）；公开仓库无此限制
- 免费 Artifact 存储约 500 MB，所以默认只留 14 天、压缩级别 0；大文件优先走 Release 或外部对象存储
- runner 无 GPU：纯 Canvas / DOM / SVG / Remotion 类最合适；重 WebGL 只能走 SwiftShader 软件渲染，速度有限

### smoke 测试

`smoke.yml` 在 push（改动 `harness/`、依赖、workflow、示例片时）自动跑：半分辨率渲染 `hello-frames` 的前 1 秒并上传 `out/smoke.mp4`。它只验证管线，不检查审美。

## 性能与踩坑

- **瓶颈是截图，不是编码**：每帧 `page.evaluate(renderAt) → 两次 rAF → PNG 截图 → 管道给 ffmpeg`。画面越简单、`renderAt` 越轻，越快。
- **多 worker 要各自开浏览器**：同一个 Chromium 的多个 page 共享合成器，开多 page 不会并行加速；`render.mjs` 已按 worker 独立起浏览器。
- **runner 磁盘只有 14 GB**：不要落盘整段 PNG 序列；本管线是 PNG 管道直进 ffmpeg，临时文件只有几个 H.264 分段。
- **长片拆段**：单视频超过几分钟时，可拆成多个 `<slug>-partN` 目录分别渲染，或后续给 workflow 加矩阵分片。
- **本地窗口缩放无关**：canvas 按 `window.VIDEO` 的像素尺寸绘制，CSS 只负责铺满视口；`--scale` 通过 `deviceScaleFactor` 生效。

## 实测：本地 vs 云端（2026-12-27）

`hello-frames`，1920×1080 @ 30fps，240 帧，x264 `medium/crf16`：

| | 本地 i7-6500U（2 核 4 线程 / 8 GB） | GitHub Actions 公开仓库 runner（4 vCPU / 16 GB） |
|---|---|---|
| worker 数 | 2（`--workers 2`） | 4（`workers=4`） |
| 纯渲染耗时 | 129.7s（1.9 fps） | **33.1s（7.2 fps）** |
| 成片 | 2.3 MB，H.264 yuv420p，BT.709 | 2.2 MB，H.264 yuv420p，BT.709 |
| 整个任务实际耗时 | 约 2 分 10 秒 | 1 分 13 秒（含清理、装 FFmpeg/字体/Chromium、上传、发 Release） |

- 看起来的加速比按纯渲染耗时算是 **约 3.9×**；算上 CI 一次性初始化，任务整体大约 1.8×，而且不占本机。
- 云端 runner 是 4 vCPU；worker 从 2 提到 4 也是加速的一部分。
- 两边帧内容一致（同样的帧数、尺寸、色彩标签），但 FFmpeg/x264 版本不同，MP4 文件不是逐字节相同。
- 云端产物：<https://github.com/rongyaoidea/code-video-lab/releases/tag/demo-v0.1>（`hello-frames.mp4`）

## 许可

- 仓库代码：[MIT](LICENSE)
- 示例片字体：[`Jost.ttf`](videos/hello-frames/assets/fonts/Jost.ttf)，SIL Open Font License 1.1，见 [`OFL.txt`](videos/hello-frames/assets/fonts/OFL.txt)

由 [@rongyaoidea](https://github.com/rongyaoidea) 维护。
