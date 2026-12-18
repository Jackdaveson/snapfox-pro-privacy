/* SnapFox Pro - Shared Utilities & Injection-Safe Shell Command Builder */
(function (global) {
  'use strict';

  const SnapUtils = {};

  SnapUtils.DEFAULT_SETTINGS = {
    theme: 'dark',
    language: 'auto', // 'auto' | 'zh_CN' | 'en'
    shellType: 'auto', // 'auto' | 'bash' | 'powershell'
    maxConcurrentTasks: 3,
    hlsConcurrency: 6,
    maxRetries: 3,
    minImageWidth: 120,
    minImageHeight: 120,
    minMediaSizeKB: 10,
    filenameTemplate: '{title}',
    saveSubfolder: 'SnapChrome',
    autoConvertVttToSrt: false,
    showBadge: true,
    keepLogLimit: 120
  };

  SnapUtils.formatBytes = function (bytes) {
    if (bytes === null || bytes === undefined || isNaN(bytes) || bytes < 0) return '未知大小';
    if (bytes === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, i);
    return (val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)) + ' ' + units[i];
  };

  SnapUtils.formatSpeed = function (bytesPerSec) {
    if (!bytesPerSec || bytesPerSec <= 0 || !isFinite(bytesPerSec)) return '0 KB/s';
    return SnapUtils.formatBytes(bytesPerSec) + '/s';
  };

  SnapUtils.formatEta = function (seconds) {
    if (!seconds || !isFinite(seconds) || seconds <= 0) return '';
    const isEn = typeof SnapI18n !== 'undefined' && SnapI18n.getLocale() === 'en';
    const sec = Math.ceil(seconds);
    if (sec < 60) return isEn ? `ETA ${sec}s` : `剩余 ${sec} 秒`;
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m < 60) return isEn ? `ETA ${m}m ${String(s).padStart(2, '0')}s` : `剩余 ${m} 分 ${String(s).padStart(2, '0')} 秒`;
    const h = Math.floor(m / 60);
    const remM = m % 60;
    return isEn ? `ETA ${h}h ${String(remM).padStart(2, '0')}m` : `剩余 ${h} 小时 ${String(remM).padStart(2, '0')} 分`;
  };

  SnapUtils.formatDuration = function (seconds) {
    if (seconds === Infinity) return '直播中';
    if (!seconds || isNaN(seconds) || seconds < 0) return '';
    const sec = Math.floor(seconds);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  };

  SnapUtils.sanitizeFilename = function (name, maxLen = 90) {
    if (!name) return 'media_' + Date.now();
    let clean = String(name)
      .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+|\.+$/g, '');
    if (!clean) clean = 'media_' + Date.now();
    if (clean.length > maxLen) {
      clean = clean.slice(0, maxLen).trim();
    }
    return clean;
  };

  /* Strip control chars (CR/LF/NUL etc.) to prevent header & command injection */
  SnapUtils.sanitizeShellArg = function (val) {
    return String(val == null ? '' : val).replace(/[\x00-\x1f\x7f]/g, '');
  };

  SnapUtils.isSafeHttpUrl = function (url) {
    try {
      const u = new URL(url);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch (_) {
      return false;
    }
  };

  SnapUtils.resolveShellType = function (pref) {
    if (pref === 'bash' || pref === 'powershell') return pref;
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    return /Windows/i.test(ua) ? 'powershell' : 'bash';
  };

  /* POSIX bash/zsh single-quote escaping: $(...), `...`, $VAR, \, ! are 100% literal */
  SnapUtils.quotePosix = function (str) {
    const clean = SnapUtils.sanitizeShellArg(str);
    return "'" + clean.replace(/'/g, "'\\''") + "'";
  };

  /* Windows PowerShell single-quote escaping: $(...), $var, ` are 100% literal; '' escapes ' */
  SnapUtils.quotePowerShell = function (str) {
    const clean = SnapUtils.sanitizeShellArg(str);
    return "'" + clean.replace(/'/g, "''") + "'";
  };

  SnapUtils.quoteShellArg = function (str, shellType) {
    const mode = SnapUtils.resolveShellType(shellType);
    return mode === 'powershell' ? SnapUtils.quotePowerShell(str) : SnapUtils.quotePosix(str);
  };

  /* Safe FFmpeg command: uses -referer (no CRLF -headers injection) + strict single-quote escaping */
  SnapUtils.buildFfmpegCommand = function (videoUrl, audioUrl, outputName, referer, shellType) {
    const q = (s) => SnapUtils.quoteShellArg(s, shellType);
    const out = SnapUtils.sanitizeFilename(outputName || 'output', 64) + '.mp4';
    const refPart = referer && SnapUtils.isSafeHttpUrl(referer) ? `-referer ${q(referer)} ` : '';
    if (audioUrl) {
      return `ffmpeg ${refPart}-i ${q(videoUrl)} ${refPart}-i ${q(audioUrl)} -c copy ${q(out)}`;
    }
    return `ffmpeg ${refPart}-i ${q(videoUrl)} -c copy ${q(out)}`;
  };

  /* Safe local FFmpeg lossless merge command (for separated HLS/DASH video+audio files) */
  SnapUtils.buildLocalMergeCommand = function (videoFile, audioFile, outputFile, shellType) {
    const q = (s) => SnapUtils.quoteShellArg(s, shellType);
    return `ffmpeg -i ${q(videoFile)} -i ${q(audioFile)} -c copy ${q(outputFile)}`;
  };

  /* Safe yt-dlp command with strict single-quote escaping */
  SnapUtils.buildYtDlpCommand = function (pageUrl, referer, shellType) {
    const q = (s) => SnapUtils.quoteShellArg(s, shellType);
    const refPart = referer && SnapUtils.isSafeHttpUrl(referer) ? ` --referer ${q(referer)}` : '';
    return `yt-dlp --cookies-from-browser chrome${refPart} -f ${q('bv*+ba/b')} --merge-output-format mp4 ${q(pageUrl)}`;
  };

  SnapUtils.getUrlExtension = function (url) {
    try {
      const u = new URL(url);
      const pathname = u.pathname;
      const last = pathname.split('/').pop() || '';
      const dot = last.lastIndexOf('.');
      if (dot > 0 && dot < last.length - 1) {
        const ext = last.slice(dot + 1).toLowerCase();
        if (/^[a-z0-9]{2,5}$/.test(ext)) return ext;
      }
      for (const key of ['format', 'ext', 'type', 'f']) {
        const v = u.searchParams.get(key);
        if (v && /^[a-z0-9]{2,5}$/i.test(v)) return v.toLowerCase();
      }
    } catch (_) {}
    return '';
  };

  SnapUtils.getUrlBasename = function (url) {
    try {
      const u = new URL(url);
      const seg = decodeURIComponent(u.pathname.split('/').pop() || '');
      return seg.replace(/\.[^.]+$/, '');
    } catch (_) {
      return '';
    }
  };

  SnapUtils.detectResolutionFromText = function (text) {
    if (!text) return '';
    const str = String(text);
    const wh = str.match(/(\d{3,4})\s*[xX×]\s*(\d{3,4})/);
    if (wh) {
      const h = parseInt(wh[2], 10);
      if (h >= 2100) return '4K';
      if (h >= 1400) return '1440p';
      if (h >= 1000) return '1080p';
      if (h >= 700) return '720p';
      if (h >= 460) return '480p';
      if (h >= 340) return '360p';
      return `${wh[1]}x${wh[2]}`;
    }
    const pMatch = str.match(/(?:^|[^0-9])(2160|1440|1080|720|540|480|360|240)p(?:[^a-z0-9]|$)/i);
    if (pMatch) {
      return pMatch[1] === '2160' ? '4K' : `${pMatch[1]}p`;
    }
    if (/(?:^|[^a-z0-9])(4k|uhd)(?:[^a-z0-9]|$)/i.test(str)) return '4K';
    return '';
  };

  SnapUtils.buildFilename = function ({ template, subfolder, title, resolution, ext, index }) {
    const tpl = template || '{title}';
    const now = new Date();
    const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const safeTitle = SnapUtils.sanitizeFilename(title || 'snapchrome_media', 72);
    const res = resolution ? SnapUtils.sanitizeFilename(resolution, 20) : '';
    let base = tpl
      .replace(/\{title\}/g, safeTitle)
      .replace(/\{resolution\}/g, res)
      .replace(/\{date\}/g, dateStr)
      .replace(/\{index\}/g, index !== undefined ? String(index).padStart(3, '0') : '');

    base = base.replace(/[_-]{2,}/g, '_').replace(/^[_-\s]+|[_-\s]+$/g, '');
    if (!base) base = safeTitle;
    base = SnapUtils.sanitizeFilename(base, 96);

    const cleanExt = (ext || 'bin').replace(/^\.+/, '').toLowerCase();
    const folder = subfolder ? SnapUtils.sanitizeFilename(subfolder, 40) : '';
    return folder ? `${folder}/${base}.${cleanExt}` : `${base}.${cleanExt}`;
  };

  SnapUtils.vttToSrt = function (vttText) {
    if (!vttText) return '';
    const lines = vttText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const blocks = [];
    let current = [];
    for (const line of lines) {
      if (line.trim() === '') {
        if (current.length) {
          blocks.push(current);
          current = [];
        }
      } else {
        current.push(line);
      }
    }
    if (current.length) blocks.push(current);

    const out = [];
    let idx = 1;
    for (const block of blocks) {
      const first = block[0].trim();
      if (
        first.startsWith('WEBVTT') ||
        first.startsWith('NOTE') ||
        first.startsWith('STYLE') ||
        first.startsWith('REGION')
      ) {
        continue;
      }
      const timeIdx = block.findIndex((l) => l.includes('-->'));
      if (timeIdx === -1) continue;
      let timeLine = block[timeIdx]
        .replace(/(\d{2}:\d{2}:\d{2})\.(\d{3})/g, '$1,$2')
        .replace(/(^|\s)(\d{2}:\d{2})\.(\d{3})/g, '$100:$2,$3');
      const parts = timeLine.split('-->');
      if (parts.length === 2) {
        const start = parts[0].trim();
        const end = parts[1].trim().split(/\s+/)[0];
        timeLine = `${start} --> ${end}`;
      }
      const textLines = block
        .slice(timeIdx + 1)
        .map((l) => l.replace(/<\/?[^>]+>/g, '').trim())
        .filter(Boolean);
      if (!textLines.length) continue;
      out.push(`${idx++}\n${timeLine}\n${textLines.join('\n')}`);
    }
    return out.join('\n\n') + '\n';
  };

  SnapUtils.jsonSubtitleToSrt = function (jsonText) {
    const msToSrt = (ms) => {
      const total = Math.max(0, Math.round(ms));
      const h = Math.floor(total / 3600000);
      const m = Math.floor((total % 3600000) / 60000);
      const s = Math.floor((total % 60000) / 1000);
      const rem = total % 1000;
      const p2 = (n) => String(n).padStart(2, '0');
      const p3 = (n) => String(n).padStart(3, '0');
      return `${p2(h)}:${p2(m)}:${p2(s)},${p3(rem)}`;
    };

    try {
      const data = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
      const out = [];
      let idx = 1;

      if (Array.isArray(data.events)) {
        for (const ev of data.events) {
          if (!ev.segs) continue;
          const text = ev.segs.map((s) => s.utf8 || '').join('').trim();
          if (!text) continue;
          const start = ev.tStartMs || 0;
          const end = start + (ev.dDurationMs || 2500);
          out.push(`${idx++}\n${msToSrt(start)} --> ${msToSrt(end)}\n${text}`);
        }
        return out.join('\n\n') + '\n';
      }

      if (Array.isArray(data.body)) {
        for (const item of data.body) {
          if (!item.content) continue;
          out.push(`${idx++}\n${msToSrt((item.from || 0) * 1000)} --> ${msToSrt((item.to || 0) * 1000)}\n${item.content}`);
        }
        return out.join('\n\n') + '\n';
      }
    } catch (_) {}
    return '';
  };

  global.SnapUtils = SnapUtils;
})(typeof self !== 'undefined' ? self : window);
