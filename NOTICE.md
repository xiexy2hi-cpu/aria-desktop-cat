# NOTICE

本项目的许可分为三部分：

| 范围 | 许可 | 文件 |
|---|---|---|
| 源代码（`main.js`、`preload.js`、`renderer/`、`scripts/`、`promo/*.py`） | PolyForm Noncommercial 1.0.0 | [LICENSE](LICENSE) |
| 美术素材（`assets/` 下的 PNG） | CC BY-NC 4.0 | [assets/LICENSE.md](assets/LICENSE.md) |
| 第三方依赖 | 各自的许可，见下 | — |

## 第三方依赖

### 运行时

| 组件 | 版本 | 许可 | 用途 |
|---|---|---|---|
| [Electron](https://www.electronjs.org/) | ^33.4.11 | MIT | 桌面窗口、托盘、系统集成 |
| [Three.js](https://threejs.org/) | ^0.170.0 | MIT | 渲染（精灵/正交相机/着色器） |
| [Chromium](https://www.chromium.org/) | 随 Electron | BSD-3-Clause 等 | Electron 内嵌浏览器 |

### 仅用于生成宣传物料（不进入发行包）

| 组件 | 许可 | 用途 |
|---|---|---|
| [Pillow](https://python-pillow.org/) | MIT-CMU | `promo/make.py` 绘制海报与视频帧 |
| [NumPy](https://numpy.org/) | BSD-3-Clause | 同上 |
| [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg) | BSD-2-Clause（含 FFmpeg，LGPL/GPL 视构建而定） | 视频编码 |

### 字体

界面与宣传物料中的中文使用 **微软雅黑（Microsoft YaHei）**，为 Windows 系统自带字体，
本项目不随包分发字体文件。若要在非 Windows 平台构建物料，请替换为可再分发的开源字体
（如 [思源黑体](https://github.com/adobe-fonts/source-han-sans)，SIL OFL 1.1）。

## 素材来源

`assets/` 下的全部图片由 **ChatGPT（OpenAI）** 的图像生成功能产出，经作者筛选整理，
授权条款见 [assets/LICENSE.md](assets/LICENSE.md)。

## 商标

「Aria 小猫咪」「Aria」及本项目的猫角色形象不授予商标权。
fork 后请更换名称与形象，避免与原项目混淆。

## Windows 前台窗口检测

- [Koffi](https://koffi.dev/)，Koromix，MIT License。仅在 Windows 本机读取前台窗口的几何信息以识别全屏，不记录或发送窗口信息。依赖自身附带的许可位于其软件包内。
