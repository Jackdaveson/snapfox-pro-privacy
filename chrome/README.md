# SnapFox Pro v1.0.0 - Chrome 全能媒体嗅探与下载扩展

专为 Google Chrome（Manifest V3, 116+）及 Chromium 内核浏览器打造的本地媒体嗅探与下载扩展。

## 核心特性
- **原生 Chrome MV3 架构**：采用 `Service Worker` + `Offscreen Document`（安全组装大文件 Blob URL 与解析 DASH XML）+ `declarativeNetRequest`（仅针对扩展自身请求 `tabIds: [-1]` 注入防盗链 `Referer`，零阻塞正常网页浏览）。
- **原生 Chrome 侧边栏 (`sidePanel`)**：支持一键切换至 Chrome 侧边栏常驻嗅探与管理队列。
- **全能媒体支持（非 DRM）**：直链 MP4/WebM、HLS（`.m3u8` 多线程并发下载、独立音轨、`BYTERANGE`、`AES-128` 解密、直播持续录制）、MPEG-DASH（`.mpd` `BaseURL` / `SegmentTemplate` / `SegmentList`）、实时直播 WebM 录制、音频内置试听、字幕预览与转 SRT、图片按尺寸/格式筛选及一键 ZIP 打包。
- **多任务并发与实时测速**：支持勾选多条资源同时下载（1–8 并发可调），实时显示下载速度、进度百分比、预计剩余时间（ETA）、暂停/继续/取消、原视频标题命名、完整本地保存路径与一键“打开所在文件夹”。
- **多语言与隐私合规**：支持中英文一键切换、`incognito: "not_allowed"`、零数据收集、零外部服务器通信。

## 安装方法（Chrome / Edge / Brave）
1. 解压 `SnapChrome-Pro-Chrome-Extension-v1.0.0.zip` 到任意本地文件夹。
2. 在 Chrome 地址栏输入 `chrome://extensions/` 并回车。
3. 打开右上角的 **开发者模式（Developer mode）** 开关。
4. 点击左上角 **加载已解压的扩展程序（Load unpacked）**，选择刚才解压的文件夹即可立即启用。
