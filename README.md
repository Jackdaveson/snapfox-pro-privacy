# SnapFox Pro — Media Sniffer & Downloader

A local, privacy-first, non-DRM media sniffer and concurrent download manager for **Chrome (Chromium)** and **Firefox** (Manifest V3).

一款 100% 本地运行、零数据收集的非 DRM 媒体嗅探与并发下载管理器，支持 **Chrome（及 Edge / Brave 等 Chromium 内核浏览器）** 与 **Firefox**（Manifest V3）。

---

## ✨ Features / 核心功能

* **Video & Adaptive Streams (Non-DRM) / 视频与流媒体嗅探**
  * Detects direct MP4 / WebM / MOV videos, HLS (`.m3u8` master playlists, separate audio tracks, `#EXT-X-BYTERANGE`, standard AES-128 clear-key), and non-DRM MPEG-DASH (`.mpd`).
  * 支持直链 MP4 / WebM / MOV、HLS（`.m3u8` 主播放列表、音视频分离轨道、ByteRange 及标准明文 AES-128）与非 DRM MPEG-DASH（`.mpd`）。
* **OPFS Streaming & Concurrent Queue / 流式直写与并发队列**
  * Streams large multi-GB HLS/DASH segments directly to disk with memory backpressure; supports 1–8 concurrent tasks, real-time speed, progress %, ETA, pause/resume/cancel, original title naming, and one-click *Show in Folder*.
  * 支持超大视频流式直写落盘，避免内存峰值；支持 1–8 并发下载、实时网速、进度与剩余时间显示、暂停/恢复/取消、原标题命名及一键定位文件夹。
* **Live Stream Recording / 直播录制**
  * Record HTML5 `<video>` streams locally as WebM, or continuously capture sliding-window live HLS streams.
  * 支持本地录制 HTML5 网页直播流为 WebM，或持续捕获滑动窗口 HLS 直播流。
* **Audio, Subtitles & Images / 音频、字幕与图片**
  * Preview audio tracks in-panel; preview and convert WebVTT / JSON3 / BCC subtitles to `.srt`; filter page images by format/size and batch-export as a local `.zip`.
  * 支持面板内试听音频；支持 WebVTT / JSON3 / BCC 字幕预览并转换为 `.srt`；支持按格式与尺寸筛选网页图片并本地打包为 `.zip`。
* **Developer & Power-User Tools / 进阶工具**
  * Native Chrome Side Panel, Dark/Light themes, English & Simplified Chinese UI, and injection-safe FFmpeg / `yt-dlp` command generation (Bash & PowerShell).
  * 支持 Chrome 原生侧边栏、深浅主题、中英双语切换，以及防注入转义的 FFmpeg / `yt-dlp` 命令行一键复制。

---

## 📦 Installation / 安装方式

### Option 1: Official Extension Stores (Recommended) / 官方商店安装（推荐）
* **Chrome Web Store**: *Pending Review / 审核中*
* **Firefox Add-ons (AMO)**: *Pending Review / 审核中*

### Option 2: Manual Install from Releases / 从 Releases 手动安装
Go to the [Releases](https://github.com/Jackdaveson/snapfox-pro/releases) page and download the package for your browser:

* **Chrome / Edge / Brave** (`SnapFox-Pro-Chrome-Extension-v1.0.0-v2.zip`):
  1. Unzip the downloaded `.zip` file.
  2. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
  3. Click **Load unpacked** and select the unzipped folder.
  4. 解压压缩包 → 打开扩展管理页并开启**开发者模式** → 点击**加载已解压的扩展程序**并选择解压目录。
* **Firefox** (`SnapFox-Pro-Firefox-Extension-v1.0.1.zip`):
  1. Open `about:debugging#/runtime/this-firefox`.
  2. Click **Load Temporary Add-on…** and select the `.zip` file (or `manifest.json` after unzipping).
  3. 打开 `about:debugging#/runtime/this-firefox` → 点击**临时载入附加组件**并选择安装包。

---

## 📁 Repository Structure / 仓库结构

```text
snapfox-pro/
├── chrome/      # Chrome / Chromium Manifest V3 source code
├── firefox/     # Firefox Manifest V3 source code (with OPFS streaming writer)
├── LICENSE      # MIT License
└── README.md
Privacy & Security / 隐私与安全
Zero Data Collection: All sniffing, segment assembly, subtitle conversion, and ZIP packaging run 100% locally in your browser. No analytics, no tracking, no remote servers.

Incognito Disabled: Private/Incognito windows are disabled ("incognito": "not_allowed") so private browsing data is never cached.

Privacy Policy: View Privacy Policy

⚠️ Limitations & Legal Notice / 限制与免责声明
No DRM Bypass: SnapFox Pro does not support or bypass DRM-protected content (Widevine, PlayReady, FairPlay, CENC, SAMPLE-AES, or encrypted paid streaming platforms).

Acceptable Use: Intended strictly for publicly accessible, non-DRM media that you own or have explicit permission/license to download. Please respect copyright laws and website terms of service.

严禁绕过 DRM：本扩展不支持也不绕过任何 DRM 加密保护，仅限下载您拥有合法权限的公开非 DRM 媒体资源。

📄 License / 开源协议
Released under the MIT License.
