/* SnapFox Pro - Runtime i18n Dictionary (English & Simplified Chinese) */
(function (global) {
  'use strict';

  const DICT = {
    zh_CN: {
      // Topbar & Tabs
      readingTab: '正在读取当前标签页...',
      currentTab: '当前标签页',
      tipScan: '重新深度扫描页面媒体',
      tipSidebar: '在 Firefox 侧边栏打开',
      tipTheme: '切换深色/浅色主题',
      tipLang: '切换语言 (中 / EN)',
      tipClear: '清空当前页嗅探记录',
      tipOptions: '扩展设置',
      tabVideo: '视频',
      tabLive: '直播',
      tabAudio: '音频',
      tabSubtitle: '字幕',
      tabImage: '图片',
      tabQueue: '队列',
      logDrawerTitle: '技术日志与状态',
      logReady: '就绪',
      sniffingLoading: '正在嗅探当前页面的媒体资源...',

      // Toolbars
      searchPlaceholder: '按名称、格式或链接筛选...',
      selectAll: '全选 ({n})',
      deselectAll: '取消全选',
      batchDownload: '同时下载',
      batchDownloadN: '同时下载 ({n})',
      batchSrt: '批量转SRT',
      batchSrtN: '批量转SRT ({n})',
      batchSeparate: '分别下载',
      batchSeparateN: '分别下载 ({n})',
      packZip: '打包 ZIP ({n})',
      allFormats: '全部格式',
      anySize: '不限尺寸',
      pauseAll: '全部暂停',
      resumeAll: '全部继续',
      clearFinished: '清理已完成',
      tipYtDlp: '一键复制安全转义且携带 Firefox Cookie 的 yt-dlp 高画质下载命令',

      // Empty states
      emptyVideoTitle: '暂未嗅探到视频资源',
      emptyVideoDesc: '播放页面视频后将自动捕获非 DRM 的 MP4 / WebM / HLS(m3u8) / DASH(mpd)，或点击右上角 ↻ 扫描。',
      emptyLiveTitle: '当前页面未检测到直播或可录制视频',
      emptyLiveDesc: '打开直播间或播放视频（含 iframe 内嵌播放器）后，可在此实时录制为 WebM 或持续录制直播 HLS。',
      emptyAudioTitle: '暂未嗅探到音频资源',
      emptyAudioDesc: '支持单独提取 MP3 / M4A / AAC / OGG / FLAC / Opus 音轨并内置试听。',
      emptySubTitle: '暂未嗅探到字幕文件',
      emptySubDesc: '开启视频字幕后将自动捕获 VTT / SRT / ASS / JSON3 字幕，支持一键转为 SRT。',
      emptyImgTitle: '当前筛选条件下无图片',
      emptyImgDesc: '尝试放宽上方尺寸/格式筛选条件，或点击 ↻ 重新扫描页面。',
      emptyQueueTitle: '后台下载队列为空',
      emptyQueueDesc: '勾选任意多个视频、音频、字幕或图片即可并发同时下载，默认以原视频标题命名。',

      // Cards & Actions
      pairBannerTitle: '检测到音视频分离流：可一键同时下载或复制安全转义的 FFmpeg 无损合并命令',
      btnBothVA: '同时下载最佳视频 + 音频',
      btnCopyFfmpegMerge: '复制 FFmpeg 合并命令',
      btnHlsDl: '多线程下载',
      btnHlsInspect: '解析清晰度/音轨',
      btnDashInspect: '解析音视频轨道',
      btnInspecting: '解析中...',
      btnDownloadNow: '立即下载',
      btnDownloadAudio: '下载音频',
      btnCopyUrl: '复制链接',
      btnSrtDl: '转为 SRT 下载',
      btnRawDl: '下载原格式',
      btnPreview: '预览',
      btnStopSave: '■ 停止并保存',
      btnStartRec: '● 开始实时录制',
      btnStopRec: '■ 停止并保存录制',
      btnRecLiveHls: '● 持续录制直播 HLS',
      btnCopyLiveUrl: '复制直播源',
      btnCopyFfmpegRec: '复制 FFmpeg 录制命令',
      btnPause: '暂停',
      btnResume: '继续',
      btnCancel: '取消',
      btnRemove: '移除记录',
      btnOpenFolder: '打开下载目录',
      btnShowFile: '打开所在文件夹',
      btnDlVariantAudio: '下载画面+音轨',
      btnDlVariant: '下载此画质',
      btnDrmProtected: 'DRM 受保护',
      btnDirectTrack: '直链下载',
      btnSegmentTrack: '多线程下载分片',
      btnNeedYtDlp: '需 yt-dlp',
      lblSize: '大小',
      lblDuration: '时长',
      srcNetwork: '网络嗅探',
      srcIframe: 'iframe DOM',
      srcDom: '页面DOM',
      saveLocationPrefix: '保存位置: Firefox 默认下载目录',
      savePathPrefix: '保存路径: ',
      concurrentSummary: '并发下载中: {active} 个',
      queuedSummary: ' · 排队中: {queued} 个',
      totalSpeedLabel: '总速度 {speed}',
      stQueued: '排队中',
      stRunning: '下载中',
      stRecording: '录制中',
      stPaused: '已暂停',
      stCompleted: '已完成',
      stError: '失败',
      stCancelled: '已取消',
      livePlayerPrefix: '播放器 #{n}',
      pillLive: 'LIVE 直播',
      pillRealtime: '实时画面',
      pillVideoOnly: '纯画面',
      liveRecMetaActive: '● 录制中（扬声器已保持原声播放）· 时长 {dur} · {bytes}',
      liveRecMetaIdle: '直接捕获播放器音视频流并保持原声输出，停止后自动保存 WebM',
      warnUnsupportedEnc: '⚠ 检测到不受支持的加密方式 ({enc})，无法在浏览器直接解密。',
      dashNoTracks: '未在 MPD 中解析到轨道，建议使用上方 yt-dlp 命令下载。',
      tipSelectBatch: '勾选以批量同时下载',
      tipDownloadImg: '下载此图',
      tipCopyFfmpeg: '复制安全转义的 FFmpeg 下载命令',

      // Toasts
      toastCopied: '已复制到剪贴板',
      toastScanTriggered: '已触发深度扫描',
      toastCleared: '已清空当前页嗅探列表',
      toastSelectFirst: '请先勾选要同时下载的项目',
      toastBatchQueued: '已添加 {n} 个任务至并发下载队列',
      toastHlsQueued: '已加入后台 HLS 下载队列',
      toastDirectQueued: '已加入下载队列',
      toastZipQueued: '已加入后台打包队列 ({n} 张)',
      toastNoImages: '没有可打包的图片',
      toastEmptyUrl: '当前页面链接为空',
      toastSrtSaved: '已转换并保存为 SRT',
      toastRawSaved: '已保存原始字幕',
      toastSubFailed: '字幕下载失败',
      toastPreviewFailed: '预览失败',
      toastLangSwitched: '已切换为简体中文',

      // Context menu
      ctxOpenSidebar: '在侧边栏打开 SnapFox Pro 媒体面板',
      ctxDownloadMedia: '使用 SnapFox Pro 下载此媒体',

      // Options page
      optTitle: 'SnapFox Pro 扩展设置',
      optDesc: '所有设置均保存在本地 Firefox 存储中，零追踪、无账号登录。仅支持非 DRM 公开或有权保存的媒体内容。',
      optLanguage: '界面语言 / Language',
      optLangAuto: '自动跟随 Firefox 浏览器语言 (Auto)',
      optTheme: '界面主题',
      optThemeDark: '深色模式 (默认)',
      optThemeLight: '浅色模式',
      optShell: '复制命令时的 Shell 转义模式 (防止命令注入)',
      optShellAuto: '自动检测 (Windows → PowerShell / Linux·macOS → Bash)',
      optShellBash: 'Bash / Zsh (POSIX 单引号安全转义)',
      optShellPs: 'Windows PowerShell (单引号安全转义)',
      optMaxTasks: '同时下载的最大任务数 (1 - 8)',
      optHlsThreads: 'HLS / DASH 并发下载线程数 (2 - 16)',
      optRetries: '分片失败自动重试次数 (0 - 5)',
      optSubfolder: '下载保存子文件夹 (位于默认下载目录内，留空则直接保存)',
      optTemplate: '智能文件命名模板 (可用变量: {title} {resolution} {date})',
      optMinImg: '图片默认最小边长过滤 (px，0 表示不限)',
      optShowBadge: '在 Firefox 工具栏图标上显示嗅探数量角标',
      optSave: '保存设置',
      optReset: '恢复默认',
      optSavedMsg: '设置已保存',
      optResetMsg: '已恢复默认设置'
    },

    en: {
      readingTab: 'Reading active tab...',
      currentTab: 'Current Tab',
      tipScan: 'Deep scan page media',
      tipSidebar: 'Open in Firefox Sidebar',
      tipTheme: 'Toggle Dark / Light theme',
      tipLang: 'Switch Language (EN / 中文)',
      tipClear: 'Clear detected media for this tab',
      tipOptions: 'Extension Settings',
      tabVideo: 'Video',
      tabLive: 'Live',
      tabAudio: 'Audio',
      tabSubtitle: 'Subtitles',
      tabImage: 'Images',
      tabQueue: 'Queue',
      logDrawerTitle: 'Technical Logs & Status',
      logReady: 'Ready',
      sniffingLoading: 'Sniffing media resources on this page...',

      searchPlaceholder: 'Filter by title, format, or URL...',
      selectAll: 'Select All ({n})',
      deselectAll: 'Deselect All',
      batchDownload: 'Download Selected',
      batchDownloadN: 'Download ({n})',
      batchSrt: 'Batch SRT',
      batchSrtN: 'Batch SRT ({n})',
      batchSeparate: 'Download Files',
      batchSeparateN: 'Download ({n})',
      packZip: 'Pack ZIP ({n})',
      allFormats: 'All Formats',
      anySize: 'Any Size',
      pauseAll: 'Pause All',
      resumeAll: 'Resume All',
      clearFinished: 'Clear Finished',
      tipYtDlp: 'Copy shell-escaped yt-dlp command (uses Firefox cookies locally when executed)',

      emptyVideoTitle: 'No videos detected yet',
      emptyVideoDesc: 'Play a non-DRM video on the page to capture MP4 / WebM / HLS (m3u8) / DASH (mpd), or click ↻ to scan.',
      emptyLiveTitle: 'No live streams or recordable players found',
      emptyLiveDesc: 'Open a live stream or play a video (including inside iframes) to record WebM or capture live HLS.',
      emptyAudioTitle: 'No audio streams detected yet',
      emptyAudioDesc: 'Detects MP3 / M4A / AAC / OGG / FLAC / Opus tracks with built-in audio preview.',
      emptySubTitle: 'No subtitle files detected yet',
      emptySubDesc: 'Enable captions in the player to capture VTT / SRT / ASS / JSON3 and convert to SRT.',
      emptyImgTitle: 'No images match the current filter',
      emptyImgDesc: 'Try loosening the format or minimum size filter above, or click ↻ to rescan.',
      emptyQueueTitle: 'Download queue is empty',
      emptyQueueDesc: 'Select multiple videos, audio tracks, subtitles, or images to download concurrently using the original video title.',

      pairBannerTitle: 'Separated audio & video streams detected: download together or copy safe FFmpeg merge command',
      btnBothVA: 'Download Best Video + Audio',
      btnCopyFfmpegMerge: 'Copy FFmpeg Merge Cmd',
      btnHlsDl: 'Multi-thread Download',
      btnHlsInspect: 'Inspect Quality / Audio',
      btnDashInspect: 'Inspect Tracks',
      btnInspecting: 'Inspecting...',
      btnDownloadNow: 'Download',
      btnDownloadAudio: 'Download Audio',
      btnCopyUrl: 'Copy URL',
      btnSrtDl: 'Convert & Save SRT',
      btnRawDl: 'Download Original',
      btnPreview: 'Preview',
      btnStopSave: '■ Stop & Save',
      btnStartRec: '● Start Recording',
      btnStopRec: '■ Stop & Save Recording',
      btnRecLiveHls: '● Record Live HLS',
      btnCopyLiveUrl: 'Copy Stream URL',
      btnCopyFfmpegRec: 'Copy FFmpeg Record Cmd',
      btnPause: 'Pause',
      btnResume: 'Resume',
      btnCancel: 'Cancel',
      btnRemove: 'Remove',
      btnOpenFolder: 'Open Downloads Folder',
      btnShowFile: 'Show in Folder',
      btnDlVariantAudio: 'Download Video + Audio',
      btnDlVariant: 'Download Quality',
      btnDrmProtected: 'DRM Protected',
      btnDirectTrack: 'Direct Download',
      btnSegmentTrack: 'Download Segments',
      btnNeedYtDlp: 'Use yt-dlp',
      lblSize: 'Size',
      lblDuration: 'Duration',
      srcNetwork: 'Network',
      srcIframe: 'iframe DOM',
      srcDom: 'Page DOM',
      saveLocationPrefix: 'Save Location: Firefox Downloads Folder',
      savePathPrefix: 'Saved to: ',
      concurrentSummary: 'Active: {active}',
      queuedSummary: ' · Queued: {queued}',
      totalSpeedLabel: 'Total Speed {speed}',
      stQueued: 'Queued',
      stRunning: 'Downloading',
      stRecording: 'Recording',
      stPaused: 'Paused',
      stCompleted: 'Completed',
      stError: 'Failed',
      stCancelled: 'Cancelled',
      livePlayerPrefix: 'Player #{n}',
      pillLive: 'LIVE',
      pillRealtime: 'Live Feed',
      pillVideoOnly: 'Video-Only',
      liveRecMetaActive: '● Recording (speaker audio preserved) · {dur} · {bytes}',
      liveRecMetaIdle: 'Captures player stream while keeping speaker audio on; saves as WebM on stop',
      warnUnsupportedEnc: '⚠ Unsupported encryption detected ({enc}). Cannot be decrypted in-browser.',
      dashNoTracks: 'No downloadable tracks found in MPD. Try the yt-dlp command above.',
      tipSelectBatch: 'Select for concurrent batch download',
      tipDownloadImg: 'Download this image',
      tipCopyFfmpeg: 'Copy shell-escaped FFmpeg command',

      toastCopied: 'Copied to clipboard',
      toastScanTriggered: 'Deep scan triggered',
      toastCleared: 'Cleared detected media for this tab',
      toastSelectFirst: 'Please select items to download first',
      toastBatchQueued: 'Added {n} task(s) to concurrent download queue',
      toastHlsQueued: 'Added to background HLS download queue',
      toastDirectQueued: 'Added to download queue',
      toastZipQueued: 'Added {n} image(s) to ZIP packaging queue',
      toastNoImages: 'No images available to pack',
      toastEmptyUrl: 'Current page URL is empty',
      toastSrtSaved: 'Converted and saved as SRT',
      toastRawSaved: 'Saved original subtitle',
      toastSubFailed: 'Subtitle download failed',
      toastPreviewFailed: 'Preview failed',
      toastLangSwitched: 'Switched to English',

      ctxOpenSidebar: 'Open SnapFox Pro Media Panel in Sidebar',
      ctxDownloadMedia: 'Download this media with SnapFox Pro',

      optTitle: 'SnapFox Pro Settings',
      optDesc: 'All settings are stored locally in Firefox. Zero tracking, no account required. Supports non-DRM media you have permission to save.',
      optLanguage: 'Language / 界面语言',
      optLangAuto: 'Auto (Follow Firefox UI Language)',
      optTheme: 'Theme',
      optThemeDark: 'Dark Mode (Default)',
      optThemeLight: 'Light Mode',
      optShell: 'Shell Escaping Mode for Copied Commands (Injection Protection)',
      optShellAuto: 'Auto Detect (Windows → PowerShell / Linux·macOS → Bash)',
      optShellBash: 'Bash / Zsh (POSIX Single-Quote Escaping)',
      optShellPs: 'Windows PowerShell (Single-Quote Escaping)',
      optMaxTasks: 'Max Concurrent Download Tasks (1 - 8)',
      optHlsThreads: 'HLS / DASH Segment Concurrency (2 - 16)',
      optRetries: 'Segment Auto-Retry Count (0 - 5)',
      optSubfolder: 'Save Subfolder (inside Firefox Downloads folder; leave empty for root)',
      optTemplate: 'Filename Template (variables: {title} {resolution} {date})',
      optMinImg: 'Default Minimum Image Dimension Filter (px, 0 = any)',
      optShowBadge: 'Show detected media count badge on Firefox toolbar icon',
      optSave: 'Save Settings',
      optReset: 'Reset Defaults',
      optSavedMsg: 'Settings saved',
      optResetMsg: 'Defaults restored'
    }
  };

  let currentLocale = 'zh_CN';

  function detectBrowserLocale() {
    try {
      const ui = (typeof browser !== 'undefined' && browser.i18n && browser.i18n.getUILanguage)
        ? browser.i18n.getUILanguage()
        : (typeof navigator !== 'undefined' ? navigator.language : 'en');
      return /^zh/i.test(ui || '') ? 'zh_CN' : 'en';
    } catch (_) {
      return 'en';
    }
  }

  const SnapI18n = {
    setLocale(pref) {
      if (pref === 'en' || pref === 'zh_CN') {
        currentLocale = pref;
      } else {
        currentLocale = detectBrowserLocale();
      }
      if (typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.lang = currentLocale === 'en' ? 'en' : 'zh-CN';
      }
      return currentLocale;
    },

    getLocale() {
      return currentLocale;
    },

    t(key, vars) {
      const table = DICT[currentLocale] || DICT.en;
      let str = table[key] !== undefined ? table[key] : (DICT.en[key] !== undefined ? DICT.en[key] : key);
      if (vars && typeof vars === 'object') {
        for (const [k, v] of Object.entries(vars)) {
          str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
        }
      }
      return str;
    },

    applyDom(root) {
      const scope = root || (typeof document !== 'undefined' ? document : null);
      if (!scope) return;
      scope.querySelectorAll('[data-i18n]').forEach((el) => {
        el.textContent = SnapI18n.t(el.getAttribute('data-i18n'));
      });
      scope.querySelectorAll('[data-i18n-title]').forEach((el) => {
        el.title = SnapI18n.t(el.getAttribute('data-i18n-title'));
      });
      scope.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
        el.placeholder = SnapI18n.t(el.getAttribute('data-i18n-placeholder'));
      });
    }
  };

  SnapI18n.setLocale('auto');
  global.SnapI18n = SnapI18n;
})(typeof self !== 'undefined' ? self : window);
