# SnapFox Pro v2.0 - Firefox 全能媒体嗅探与下载扩展

专为 Firefox（Manifest V3, 115+）打造的本地媒体嗅探与下载扩展。

## v2.0 安全与稳定性升级说明
- **防命令注入**：所有复制的 `ffmpeg` / `yt-dlp` 命令均改用单引号严格转义（支持自动识别 Windows PowerShell 与 Bash/Zsh，并过滤控制字符；FFmpeg 改用 `-referer` 避免 CRLF 注入）。
- **HLS 独立音轨支持**：完整解析 `#EXT-X-MEDIA:TYPE=AUDIO` 并自动关联 `#EXT-X-STREAM-INF` 的 `AUDIO` 组，下载时自动同时保存视频流与独立音轨，并在队列卡片提供一键复制无损合并命令。
- **HLS 加密与 BYTERANGE 严格处理**：支持 `#EXT-X-BYTERANGE`（含 `Range` 请求头及 200 回退切片）与标准 `AES-128` 解密；检测到 `SAMPLE-AES` / FairPlay / Widevine 等不受支持的加密时直接报错中止，杜绝静默保存损坏文件。
- **IndexedDB 磁盘缓存**：HLS/DASH 分片边下边写入 IndexedDB，组装时复用 Firefox 磁盘背书 Blob，避免几 GB 大视频导致内存溢出。
- **防盗链 Referer 自动注入**：通过 Firefox 原生支持的 `webRequestBlocking`，为后台 HLS/DASH/字幕/图片拉取自动注入原页面 `Referer`。
- **直播 HLS 持续录制**：针对无 `#EXT-X-ENDLIST` 的直播 m3u8，支持轮询滑动窗口持续追加分片至 IndexedDB，用户点击“停止并保存”后合并导出。
- **DASH `SegmentTemplate` & `SegmentList` 支持**：支持 `BaseURL` 直链、`SegmentTemplate`（`$Number$` 与 `SegmentTimeline` `$Time$`）和 `SegmentList` 并发下载；受 DRM (`ContentProtection`) 保护的轨道会明确标注，避免误导。
- **iframe 隔离与精准路由**：按 `sender.frameId` 隔离各 frame 的播放器列表，仅顶层 frame 更新页面标题/URL，录制指令定向发送至目标 `frameId`。
- **录制时保持原声**：针对 Firefox `mozCaptureStream()` 导致原视频静音的问题，通过 `AudioContext` 将音频回接扬声器。
- **MV3 状态持久化与防打断 UI**：嗅探列表与下载任务同步至 `browser.storage.session`，活跃下载期间保持心跳；搜索框与正在试听的 `<audio>` 元素在刷新时不丢失焦点、不中断播放；修复图片“不限尺寸 (0)”被重置为 120px 的问题。

## 安装方法（Firefox）
1. 解压 `SnapFox-Pro-Firefox-Extension-v2.zip`。
2. 在 Firefox 地址栏打开 `about:debugging#/runtime/this-firefox`。
3. 点击 **“临时载入附加组件...”**，选择解压目录中的 `manifest.json`。
