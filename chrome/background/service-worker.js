/* SnapFox Pro v1.0.0 - Chrome MV3 Service Worker */
importScripts(
  '../shared/i18n.js',
  '../shared/utils.js',
  'idb-store.js',
  'zip-builder.js',
  'hls-engine.js',
  'dash-parser.js'
);

(function (global) {
  'use strict';

  const tabStore = new Map();
  const requestMeta = new Map();
  const tasks = new Map();
  const taskControllers = new Map();
  const directPollers = new Map();
  const pendingQueue = [];
  const activeTaskIds = new Set();
  const logs = [];
  let settings = { ...SnapUtils.DEFAULT_SETTINGS };
  let persistTimer = null;

  // ---------------------------------------------------------
  // Offscreen Document Bridge (Blob URLs + DOMParser + SW Keep-Alive)
  // ---------------------------------------------------------
  let offscreenCreating = null;

  async function ensureOffscreen() {
    const offscreenUrl = chrome.runtime.getURL('offscreen/offscreen.html');
    if (chrome.runtime.getContexts) {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [offscreenUrl]
      });
      if (contexts && contexts.length > 0) return;
    }
    if (offscreenCreating) {
      await offscreenCreating;
      return;
    }
    offscreenCreating = chrome.offscreen
      .createDocument({
        url: 'offscreen/offscreen.html',
        reasons: ['BLOBS', 'DOM_PARSER'],
        justification: 'Assemble downloaded media segments into Blob URLs and parse MPEG-DASH MPD XML manifests.'
      })
      .catch((err) => {
        if (!String(err && err.message).includes('single offscreen')) throw err;
      })
      .finally(() => {
        offscreenCreating = null;
      });
    await offscreenCreating;
  }

  async function sendToOffscreen(payload) {
    await ensureOffscreen();
    return chrome.runtime.sendMessage({ ...payload, target: 'offscreen' });
  }

  function uint8ToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode.apply(null, slice);
    }
    return btoa(binary);
  }

  global.SnapOffscreen = {
    async parseDashXml(xmlText, finalUrl) {
      const res = await sendToOffscreen({ type: 'OFFSCREEN_PARSE_DASH_XML', xmlText, finalUrl });
      if (!res || !res.ok) throw new Error((res && res.error) || 'DASH XML 解析失败');
      return res.data;
    },
    async assembleIdbBlobUrl(taskId, mimeType) {
      if (SnapIdbStore.isUsingMemoryFallback()) {
        const blob = await SnapIdbStore.assembleBlob(taskId, mimeType);
        const buf = new Uint8Array(await blob.arrayBuffer());
        return this.createBlobUrlFromBytes(buf, mimeType);
      }
      const res = await sendToOffscreen({ type: 'OFFSCREEN_ASSEMBLE_IDB_BLOB', taskId, mimeType });
      if (!res || !res.ok) throw new Error((res && res.error) || 'Blob 组装失败');
      return res.blobUrl;
    },
    async createBlobUrlFromText(text, mimeType) {
      const res = await sendToOffscreen({ type: 'OFFSCREEN_CREATE_BLOB_URL', text, mimeType });
      if (!res || !res.ok) throw new Error((res && res.error) || 'Blob 创建失败');
      return res.blobUrl;
    },
    async createBlobUrlFromBytes(uint8Array, mimeType) {
      const res = await sendToOffscreen({
        type: 'OFFSCREEN_CREATE_BLOB_URL',
        base64: uint8ToBase64(uint8Array),
        mimeType
      });
      if (!res || !res.ok) throw new Error((res && res.error) || 'Blob 创建失败');
      return res.blobUrl;
    },
    async revokeBlobUrl(blobUrl) {
      if (!blobUrl) return;
      await sendToOffscreen({ type: 'OFFSCREEN_REVOKE_BLOB_URL', blobUrl }).catch(() => {});
    }
  };

  // ---------------------------------------------------------
  // Anti-Hotlinking Referer Guard (Chrome MV3 declarativeNetRequest Session Rules, tabIds: [-1])
  // ---------------------------------------------------------
  let nextRuleId = 10000;
  const activeRefererRules = new Map(); // url -> { ruleId, count }

  const SnapRefererGuard = {
    async register(url, referer) {
      if (!url || !referer || !SnapUtils.isSafeHttpUrl(referer) || !chrome.declarativeNetRequest) {
        return async () => {};
      }
      const existing = activeRefererRules.get(url);
      if (existing) {
        existing.count++;
        return async () => this._release(url);
      }
      const ruleId = nextRuleId++;
      if (nextRuleId > 900000) nextRuleId = 10000;
      activeRefererRules.set(url, { ruleId, count: 1 });
      try {
        await chrome.declarativeNetRequest.updateSessionRules({
          removeRuleIds: [ruleId],
          addRules: [
            {
              id: ruleId,
              priority: 1,
              action: {
                type: 'modifyHeaders',
                requestHeaders: [{ header: 'Referer', operation: 'set', value: referer }]
              },
              condition: {
                urlFilter: '|' + url,
                tabIds: [-1]
              }
            }
          ]
        });
      } catch (_) {}
      return async () => this._release(url);
    },

    async _release(url) {
      const entry = activeRefererRules.get(url);
      if (!entry) return;
      entry.count--;
      if (entry.count <= 0) {
        activeRefererRules.delete(url);
        try {
          await chrome.declarativeNetRequest.updateSessionRules({
            removeRuleIds: [entry.ruleId]
          });
        } catch (_) {}
      }
    }
  };
  global.SnapRefererGuard = SnapRefererGuard;

  // ---------------------------------------------------------
  // Logging & storage.session Persistence
  // ---------------------------------------------------------
  function addLog(level, msg) {
    const entry = {
      id: Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      level,
      msg
    };
    logs.push(entry);
    const limit = settings.keepLogLimit || 120;
    while (logs.length > limit) logs.shift();
    broadcast({ type: 'LOG_ADDED', entry });
  }

  function getSessionStorage() {
    return (chrome.storage && chrome.storage.session) ? chrome.storage.session : null;
  }

  function schedulePersistSession() {
    const storeApi = getSessionStorage();
    if (!storeApi || persistTimer) return;
    persistTimer = setTimeout(async () => {
      persistTimer = null;
      try {
        const serializedTabs = {};
        for (const [tid, st] of tabStore.entries()) {
          serializedTabs[tid] = {
            pageTitle: st.pageTitle,
            pageUrl: st.pageUrl,
            items: Array.from(st.items.entries()).slice(-150),
            liveVideosByFrame: Array.from(st.liveVideosByFrame.entries())
          };
        }
        const serializedTasks = Array.from(tasks.values()).slice(-60);
        await storeApi.set({
          snapchrome_session_tabs: serializedTabs,
          snapchrome_session_tasks: serializedTasks
        });
      } catch (_) {}
    }, 500);
  }

  async function hydrateSession() {
    const storeApi = getSessionStorage();
    if (!storeApi) return;
    try {
      const data = await storeApi.get(['snapchrome_session_tabs', 'snapchrome_session_tasks']);
      if (data && data.snapchrome_session_tabs) {
        for (const [tidStr, st] of Object.entries(data.snapchrome_session_tabs)) {
          const tid = parseInt(tidStr, 10);
          if (isNaN(tid)) continue;
          tabStore.set(tid, {
            pageTitle: st.pageTitle || '',
            pageUrl: st.pageUrl || '',
            items: new Map(st.items || []),
            liveVideosByFrame: new Map(st.liveVideosByFrame || [])
          });
        }
      }
      if (data && Array.isArray(data.snapchrome_session_tasks)) {
        for (const t of data.snapchrome_session_tasks) {
          if (t.status === 'running' || t.status === 'paused' || t.status === 'recording' || t.status === 'queued') {
            t.status = 'error';
            t.speed = 0;
            t.eta = '';
            t.detail = 'Service Worker 已重启，任务中断，请重新下载';
            if (global.SnapIdbStore) SnapIdbStore.deleteTask(t.id);
          }
          tasks.set(t.id, t);
        }
      }
    } catch (_) {}
  }

  async function loadSettings() {
    try {
      const saved = await chrome.storage.local.get('snapchrome_settings');
      if (saved && saved.snapchrome_settings) {
        settings = { ...SnapUtils.DEFAULT_SETTINGS, ...saved.snapchrome_settings };
      }
      if (typeof SnapI18n !== 'undefined') SnapI18n.setLocale(settings.language);
    } catch (_) {}
  }

  const readyPromise = Promise.all([loadSettings(), hydrateSession()]).then(() => {
    addLog('info', 'SnapFox Pro 1.0.0 后台引擎已就绪 (Chrome MV3 · DNR防盗链 · Offscreen组装)');
  });

  function getOrCreateTab(tabId) {
    if (!tabStore.has(tabId)) {
      tabStore.set(tabId, {
        pageTitle: '',
        pageUrl: '',
        items: new Map(),
        liveVideosByFrame: new Map()
      });
    }
    return tabStore.get(tabId);
  }

  function getAggregatedLiveVideos(store) {
    if (!store || !store.liveVideosByFrame) return [];
    const list = [];
    for (const [frameId, arr] of store.liveVideosByFrame.entries()) {
      for (const lv of arr) list.push({ ...lv, frameId });
    }
    return list;
  }

  function normalizeUrlKey(url) {
    try {
      const u = new URL(url);
      ['range', 'rn', 'rbuf', '_t', 't', 'cb'].forEach((p) => u.searchParams.delete(p));
      return u.origin + u.pathname + (u.search ? u.search : '');
    } catch (_) {
      return url;
    }
  }

  function classifyResource(url, contentType, contentLength) {
    const ct = (contentType || '').split(';')[0].trim().toLowerCase();
    const ext = SnapUtils.getUrlExtension(url);
    const lowerUrl = url.toLowerCase();

    if (lowerUrl.startsWith('data:image/svg') && lowerUrl.length < 300) return null;
    if (lowerUrl.includes('favicon.ico') || lowerUrl.includes('/pixel.') || lowerUrl.includes('google-analytics')) return null;

    const subExts = ['vtt', 'srt', 'ass', 'ssa', 'ttml', 'dfxp', 'sbv', 'bcc'];
    const isSubCt =
      ct.includes('text/vtt') ||
      ct.includes('application/x-subrip') ||
      ct.includes('application/ttml') ||
      ct.includes('text/srt');
    const isSubUrl =
      subExts.includes(ext) ||
      lowerUrl.includes('/timedtext') ||
      (lowerUrl.includes('subtitle') && (ext === 'json' || ext === 'xml' || ext === 'vtt' || ext === 'srt'));

    if (isSubCt || isSubUrl) {
      return {
        category: 'subtitle',
        format: ext || (ct.includes('vtt') ? 'vtt' : ct.includes('json') ? 'json3' : 'srt'),
        streamType: 'subtitle'
      };
    }

    if (ext === 'm3u8' || ct.includes('mpegurl') || ct.includes('vnd.apple.mpegurl')) {
      const maybeLive = /live|stream|room|channel/i.test(lowerUrl);
      return {
        category: maybeLive ? 'live' : 'video',
        format: 'm3u8',
        streamType: 'hls'
      };
    }

    if (ext === 'mpd' || ct.includes('dash+xml')) {
      return { category: 'video', format: 'mpd', streamType: 'dash' };
    }

    if (ext === 'flv' || ct === 'video/x-flv') {
      const maybeLive = /live|flv|room|pull/i.test(lowerUrl);
      return {
        category: maybeLive ? 'live' : 'video',
        format: 'flv',
        streamType: maybeLive ? 'live-flv' : 'direct'
      };
    }

    if ((ext === 'ts' || ext === 'm4s') && (!contentLength || contentLength < 8 * 1024 * 1024)) return null;

    const videoExts = ['mp4', 'webm', 'mkv', 'mov', 'm4v', 'avi', 'ogv', '3gp'];
    if (ct.startsWith('video/') || videoExts.includes(ext)) {
      const minBytes = (settings.minMediaSizeKB || 10) * 1024;
      if (contentLength && contentLength < minBytes) return null;
      return {
        category: 'video',
        format: ext || ct.split('/')[1]?.replace('x-', '') || 'mp4',
        streamType: 'direct'
      };
    }

    const audioExts = ['mp3', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'wav', 'weba', 'oga'];
    if (ct.startsWith('audio/') || audioExts.includes(ext)) {
      const minBytes = (settings.minMediaSizeKB || 10) * 1024;
      if (contentLength && contentLength < minBytes) return null;
      return {
        category: 'audio',
        format: ext || ct.split('/')[1]?.replace('mpeg', 'mp3').replace('mp4', 'm4a') || 'mp3',
        streamType: 'direct'
      };
    }

    const imageExts = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'svg', 'bmp'];
    if (ct.startsWith('image/') || imageExts.includes(ext)) {
      if (contentLength && contentLength < 3072) return null;
      const fmt = ext || (ct.split('/')[1] || 'jpg').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
      return { category: 'image', format: fmt, streamType: 'image' };
    }

    return null;
  }

  function upsertMediaItem(tabId, item) {
    if (tabId < 0 || !item || !item.url) return;
    const store = getOrCreateTab(tabId);
    const key = normalizeUrlKey(item.url);
    const existing = store.items.get(key);

    const merged = existing
      ? {
          ...existing,
          ...item,
          title: item.title || existing.title,
          size: item.size || existing.size,
          resolution: item.resolution || existing.resolution,
          width: item.width || existing.width,
          height: item.height || existing.height,
          duration: item.duration || existing.duration,
          referer: item.referer || existing.referer,
          alt: item.alt || existing.alt,
          updatedAt: Date.now()
        }
      : {
          id: 'm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
          detectedAt: Date.now(),
          updatedAt: Date.now(),
          ...item
        };

    store.items.set(key, merged);
    updateBadge(tabId);
    schedulePersistSession();
    broadcast({ type: 'MEDIA_UPDATED', tabId });
  }

  async function updateBadge(tabId) {
    if (!settings.showBadge) {
      chrome.action.setBadgeText({ text: '', tabId }).catch(() => {});
      return;
    }
    const store = tabStore.get(tabId);
    if (!store) return;
    let count = 0;
    for (const item of store.items.values()) {
      if (item.category !== 'image') count++;
    }
    if (count === 0) count = store.items.size;
    const text = count > 0 ? (count > 99 ? '99+' : String(count)) : '';
    try {
      await chrome.action.setBadgeText({ text, tabId });
      await chrome.action.setBadgeBackgroundColor({ color: '#1A73E8', tabId });
    } catch (_) {}
  }

  function broadcast(message) {
    chrome.runtime.sendMessage(message).catch(() => {});
  }

  // ---------------------------------------------------------
  // Passive Non-Blocking WebRequest Sniffing
  // ---------------------------------------------------------
  chrome.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      if (details.tabId < 0) return;
      let referer = '';
      let origin = '';
      if (details.requestHeaders) {
        for (const h of details.requestHeaders) {
          const n = h.name.toLowerCase();
          if (n === 'referer') referer = h.value || '';
          if (n === 'origin') origin = h.value || '';
        }
      }
      requestMeta.set(details.requestId, { referer, origin, tabId: details.tabId, url: details.url });
      if (requestMeta.size > 1500) {
        const firstKey = requestMeta.keys().next().value;
        requestMeta.delete(firstKey);
      }
    },
    { urls: ['<all_urls>'] },
    ['requestHeaders', 'extraHeaders']
  );

  chrome.webRequest.onHeadersReceived.addListener(
    (details) => {
      if (details.tabId < 0) return;
      if (details.statusCode < 200 || details.statusCode >= 400) return;

      let contentType = '';
      let contentLength = 0;
      let contentRangeTotal = 0;

      if (details.responseHeaders) {
        for (const h of details.responseHeaders) {
          const n = h.name.toLowerCase();
          if (n === 'content-type') contentType = h.value || '';
          else if (n === 'content-length') contentLength = parseInt(h.value, 10) || 0;
          else if (n === 'content-range') {
            const m = (h.value || '').match(/\/(\d+)/);
            if (m) contentRangeTotal = parseInt(m[1], 10) || 0;
          }
        }
      }

      const effectiveSize = contentRangeTotal || contentLength;
      const meta = requestMeta.get(details.requestId) || {};
      requestMeta.delete(details.requestId);

      const classified = classifyResource(details.url, contentType, effectiveSize);
      if (!classified) return;

      const store = getOrCreateTab(details.tabId);
      const basename = SnapUtils.getUrlBasename(details.url);
      const resolution = SnapUtils.detectResolutionFromText(details.url);

      let trackHint = '';
      const lowerUrl = details.url.toLowerCase();
      if (lowerUrl.includes('mime=video') || lowerUrl.includes('videoonly') || /_video\./i.test(lowerUrl)) {
        trackHint = 'video-only';
      } else if (lowerUrl.includes('mime=audio') || lowerUrl.includes('audioonly') || /_audio\./i.test(lowerUrl)) {
        trackHint = 'audio-only';
      }

      upsertMediaItem(details.tabId, {
        url: details.url,
        category: classified.category,
        format: classified.format,
        streamType: classified.streamType,
        contentType,
        size: effectiveSize,
        resolution,
        trackHint,
        title: basename || store.pageTitle || '未命名媒体',
        referer: meta.referer || store.pageUrl || '',
        origin: meta.origin || '',
        source: 'network'
      });
    },
    { urls: ['<all_urls>'] },
    ['responseHeaders']
  );

  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'loading' && changeInfo.url) {
      tabStore.delete(tabId);
      updateBadge(tabId);
      schedulePersistSession();
    }
    if (tab && (changeInfo.title || changeInfo.url)) {
      const store = getOrCreateTab(tabId);
      if (tab.title) store.pageTitle = tab.title;
      if (tab.url) store.pageUrl = tab.url;
    }
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    tabStore.delete(tabId);
    schedulePersistSession();
  });

  // ---------------------------------------------------------
  // Concurrent Task Queue Scheduler
  // ---------------------------------------------------------
  function createTaskController() {
    return {
      paused: false,
      aborted: false,
      stopRequested: false,
      abortController: new AbortController(),
      _resumeResolvers: [],
      pause() { this.paused = true; },
      resume() {
        this.paused = false;
        while (this._resumeResolvers.length) this._resumeResolvers.shift()();
      },
      stopAndSave() {
        this.stopRequested = true;
        this.resume();
      },
      cancel() {
        this.aborted = true;
        this.resume();
        try { this.abortController.abort(); } catch (_) {}
      },
      waitIfPaused() {
        if (!this.paused) return Promise.resolve();
        return new Promise((resolve) => this._resumeResolvers.push(resolve));
      }
    };
  }

  function updateTask(taskId, patch) {
    const t = tasks.get(taskId);
    if (!t) return;
    Object.assign(t, patch, { updatedAt: Date.now() });
    schedulePersistSession();
    broadcast({ type: 'TASK_UPDATED', task: { ...t } });
  }

  function stopDirectPoller(taskId) {
    const timer = directPollers.get(taskId);
    if (timer) {
      clearInterval(timer);
      directPollers.delete(taskId);
    }
  }

  function releaseTaskSlot(taskId) {
    activeTaskIds.delete(taskId);
    pumpQueue();
  }

  function pumpQueue() {
    const limit = Math.min(8, Math.max(1, parseInt(settings.maxConcurrentTasks, 10) || 3));
    while (activeTaskIds.size < limit && pendingQueue.length > 0) {
      const next = pendingQueue.shift();
      const task = tasks.get(next.taskId);
      if (!task || task.status === 'cancelled') continue;
      activeTaskIds.add(next.taskId);
      updateTask(next.taskId, { status: 'running', detail: '正在启动下载...' });
      Promise.resolve()
        .then(() => next.startFn())
        .catch(() => {})
        .finally(() => {
          if (!directPollers.has(next.taskId)) {
            releaseTaskSlot(next.taskId);
          }
        });
    }
  }

  function enqueueTask(task, startFn) {
    tasks.set(task.id, task);
    schedulePersistSession();
    broadcast({ type: 'TASK_UPDATED', task: { ...task } });
    pendingQueue.push({ taskId: task.id, startFn });
    pumpQueue();
    return task.id;
  }

  function pickOriginalTitle(item, pageTitle, fallback) {
    const cleanPage = (pageTitle || '').trim();
    if (cleanPage && cleanPage !== '当前页面' && cleanPage !== '当前标签页' && cleanPage !== 'Current Tab') {
      return cleanPage;
    }
    const itemTitle = (item && (item.alt || item.title) || '').trim();
    if (itemTitle && !/^(index|master|playlist|chunklist|manifest|video|media|stream)$/i.test(itemTitle)) {
      return itemTitle;
    }
    return fallback || 'snapchrome_video';
  }

  function formatDisplaySavePath(relativeFilename) {
    if (!relativeFilename) return 'Chrome 默认下载目录';
    return `Chrome 默认下载目录 / ${relativeFilename}`;
  }

  async function resolveFullSavePath(downloadId, fallbackRelative) {
    try {
      const list = await chrome.downloads.search({ id: downloadId });
      if (list && list[0] && list[0].filename) return list[0].filename;
    } catch (_) {}
    return formatDisplaySavePath(fallbackRelative);
  }

  /* Download an Offscreen-created blob: URL and wait for complete/interrupted before revoking */
  async function saveBlobUrlToDisk(blobUrl, filename, idbTaskIdToCleanup, taskIdForPath) {
    const cleanup = () => {
      global.SnapOffscreen.revokeBlobUrl(blobUrl);
      if (idbTaskIdToCleanup) SnapIdbStore.deleteTask(idbTaskIdToCleanup);
    };

    try {
      const downloadId = await chrome.downloads.download({
        url: blobUrl,
        filename,
        saveAs: false,
        conflictAction: 'uniquify'
      });

      if (taskIdForPath) {
        const fullPath = await resolveFullSavePath(downloadId, filename);
        updateTask(taskIdForPath, { downloadId, savePath: fullPath });
      }

      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (ok, errMsg) => {
          if (settled) return;
          settled = true;
          chrome.downloads.onChanged.removeListener(onChanged);
          cleanup();
          if (ok) resolve();
          else reject(new Error(errMsg || '本地文件写入中断'));
        };

        const onChanged = (delta) => {
          if (delta.id !== downloadId || !delta.state) return;
          if (delta.state.current === 'complete') {
            if (taskIdForPath) {
              resolveFullSavePath(downloadId, filename).then((fp) => updateTask(taskIdForPath, { savePath: fp }));
            }
            finish(true);
          } else if (delta.state.current === 'interrupted') {
            const reason = (delta.error && delta.error.current) ? `文件写入中断 (${delta.error.current})` : '文件写入中断';
            finish(false, reason);
          }
        };

        chrome.downloads.onChanged.addListener(onChanged);

        chrome.downloads.search({ id: downloadId }).then((list) => {
          const d = list && list[0];
          if (!d) return;
          if (d.state === 'complete') {
            if (taskIdForPath && d.filename) updateTask(taskIdForPath, { savePath: d.filename });
            finish(true);
          } else if (d.state === 'interrupted') {
            finish(false, d.error ? `文件写入中断 (${d.error})` : '文件写入中断');
          }
        }).catch(() => {});
      });

      return downloadId;
    } catch (err) {
      cleanup();
      throw err;
    }
  }

  // ---------------------------------------------------------
  // Direct Download (with DNR Referer + 500ms Speed/Progress/ETA Polling)
  // ---------------------------------------------------------
  function startDirectDownload(item, pageTitle, customExt) {
    const taskId = 'task_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const ext = customExt || item.format || SnapUtils.getUrlExtension(item.url) || 'mp4';
    const preferredTitle = item.category === 'image'
      ? (item.alt || pickOriginalTitle(item, pageTitle, 'image'))
      : pickOriginalTitle(item, pageTitle, 'video');
    const filename = SnapUtils.buildFilename({
      template: settings.filenameTemplate,
      subfolder: settings.saveSubfolder,
      title: preferredTitle,
      resolution: item.resolution,
      ext
    });

    const task = {
      id: taskId,
      title: filename.split('/').pop(),
      savePath: formatDisplaySavePath(filename),
      kind: 'direct',
      status: 'queued',
      percent: 0,
      bytes: 0,
      totalBytes: item.size || 0,
      speed: 0,
      eta: '',
      detail: '排队等待下载...',
      createdAt: Date.now()
    };

    const run = async () => {
      addLog('info', `开始下载: ${filename}`);
      const releaseRef = await SnapRefererGuard.register(item.url, item.referer);
      try {
        // Chrome downloads.download forbids setting Referer directly in headers; DNR session rule injects it safely
        const downloadId = await chrome.downloads.download({
          url: item.url,
          filename,
          saveAs: false,
          conflictAction: 'uniquify'
        });
        const initPath = await resolveFullSavePath(downloadId, filename);
        updateTask(taskId, { downloadId, savePath: initPath, status: 'running', detail: '连接中...', percent: 0 });

        let lastBytes = 0;
        let lastTime = Date.now();
        const speedWindow = [];

        const finishDirect = (status, detailPatch) => {
          stopDirectPoller(taskId);
          chrome.downloads.onChanged.removeListener(onChanged);
          releaseRef();
          updateTask(taskId, { status, speed: 0, eta: '', ...detailPatch });
          releaseTaskSlot(taskId);
        };

        const poller = setInterval(async () => {
          const curTask = tasks.get(taskId);
          if (!curTask || curTask.status === 'cancelled' || curTask.status === 'completed' || curTask.status === 'error') {
            stopDirectPoller(taskId);
            return;
          }
          try {
            const list = await chrome.downloads.search({ id: downloadId });
            if (!list || !list[0]) return;
            const d = list[0];
            if (d.state === 'complete') {
              const finalSize = d.totalBytes > 0 ? d.totalBytes : d.bytesReceived || curTask.totalBytes;
              finishDirect('completed', {
                percent: 100,
                savePath: d.filename || curTask.savePath,
                bytes: finalSize,
                totalBytes: finalSize,
                detail: `已完成 (${SnapUtils.formatBytes(finalSize)})`
              });
              addLog('success', `下载完成: ${filename}`);
              return;
            }
            if (d.state === 'interrupted') {
              finishDirect(curTask.status === 'cancelled' ? 'cancelled' : 'error', {
                detail: d.error ? `下载中断: ${d.error}` : '下载中断'
              });
              addLog('error', `下载中断: ${filename}`);
              return;
            }
            if (d.paused) {
              updateTask(taskId, { status: 'paused', speed: 0, eta: '', detail: '已暂停' });
              lastTime = Date.now();
              lastBytes = d.bytesReceived || lastBytes;
              return;
            }

            const now = Date.now();
            const received = d.bytesReceived || 0;
            const total = d.totalBytes > 0 ? d.totalBytes : (curTask.totalBytes || 0);
            const deltaBytes = Math.max(0, received - lastBytes);
            const deltaSec = Math.max(0.2, (now - lastTime) / 1000);
            lastBytes = received;
            lastTime = now;

            speedWindow.push({ t: now, b: deltaBytes, dt: deltaSec });
            while (speedWindow.length && now - speedWindow[0].t > 2500) speedWindow.shift();
            let sumB = 0;
            let sumT = 0;
            for (const s of speedWindow) {
              sumB += s.b;
              sumT += s.dt;
            }
            const speed = sumT > 0 ? sumB / sumT : 0;
            const percent = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0;
            const eta = total > 0 && speed > 0 ? SnapUtils.formatEta((total - received) / speed) : '';

            updateTask(taskId, {
              status: 'running',
              savePath: d.filename || curTask.savePath,
              bytes: received,
              totalBytes: total,
              percent,
              speed,
              eta,
              detail: total > 0
                ? `${SnapUtils.formatBytes(received)} / ${SnapUtils.formatBytes(total)}`
                : `已下载 ${SnapUtils.formatBytes(received)}`
            });
          } catch (_) {}
        }, 500);

        directPollers.set(taskId, poller);

        const onChanged = (delta) => {
          if (delta.id !== downloadId || !delta.state) return;
          if (delta.state.current === 'complete') {
            chrome.downloads.search({ id: downloadId }).then((list) => {
              const d = list && list[0];
              const finalSize = (d && (d.totalBytes > 0 ? d.totalBytes : d.bytesReceived)) || task.totalBytes;
              finishDirect('completed', {
                percent: 100,
                savePath: (d && d.filename) || task.savePath,
                bytes: finalSize,
                totalBytes: finalSize,
                detail: `已完成 (${SnapUtils.formatBytes(finalSize)})`
              });
              addLog('success', `下载完成: ${filename}`);
            }).catch(() => {
              finishDirect('completed', { percent: 100, detail: '已完成' });
            });
          } else if (delta.state.current === 'interrupted') {
            const cur = tasks.get(taskId);
            finishDirect(cur && cur.status === 'cancelled' ? 'cancelled' : 'error', {
              detail: delta.error && delta.error.current ? `下载中断: ${delta.error.current}` : '下载中断'
            });
            addLog('error', `下载中断: ${filename}`);
          }
        };
        chrome.downloads.onChanged.addListener(onChanged);
      } catch (err) {
        addLog('warn', `原生下载受限 (${err.message})，切换流式后台下载...`);
        const ctrl = createTaskController();
        taskControllers.set(taskId, ctrl);
        try {
          await ensureOffscreen();
          const resp = await fetch(item.url, { credentials: 'include', signal: ctrl.abortController.signal });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const total = parseInt(resp.headers.get('content-length'), 10) || item.size || 0;
          let received = 0;
          let chunkIdx = 0;
          const speedSamples = [];
          const startTime = Date.now();

          if (resp.body && resp.body.getReader) {
            const reader = resp.body.getReader();
            let lastReport = 0;
            while (true) {
              if (ctrl.aborted) throw new DOMException('已取消', 'AbortError');
              await ctrl.waitIfPaused();
              const { done, value } = await reader.read();
              if (done) break;
              await SnapIdbStore.putChunk(taskId, chunkIdx++, value);
              received += value.length;
              const now = Date.now();
              speedSamples.push({ t: now, b: value.length });
              if (now - lastReport >= 350) {
                lastReport = now;
                const cutoff = now - 2500;
                while (speedSamples.length && speedSamples[0].t < cutoff) speedSamples.shift();
                let recentB = 0;
                for (const s of speedSamples) recentB += s.b;
                const span = Math.max(0.25, (now - (speedSamples[0] ? speedSamples[0].t : startTime)) / 1000);
                const speed = recentB / span;
                const percent = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0;
                const eta = total > 0 && speed > 0 ? SnapUtils.formatEta((total - received) / speed) : '';
                updateTask(taskId, {
                  bytes: received,
                  totalBytes: total,
                  percent,
                  speed,
                  eta,
                  detail: total > 0
                    ? `${SnapUtils.formatBytes(received)} / ${SnapUtils.formatBytes(total)}`
                    : `已下载 ${SnapUtils.formatBytes(received)}`
                });
              }
            }
          } else {
            const buf = new Uint8Array(await resp.arrayBuffer());
            await SnapIdbStore.putChunk(taskId, 0, buf);
            received = buf.length;
          }

          const mime = resp.headers.get('content-type') || 'application/octet-stream';
          const blobUrl = await global.SnapOffscreen.assembleIdbBlobUrl(taskId, mime);
          await saveBlobUrlToDisk(blobUrl, filename, taskId, taskId);
          updateTask(taskId, {
            status: 'completed',
            percent: 100,
            bytes: received,
            totalBytes: received,
            speed: 0,
            eta: '',
            detail: `已完成 (${SnapUtils.formatBytes(received)})`
          });
          addLog('success', `后台流式下载完成: ${filename}`);
        } catch (err2) {
          await SnapIdbStore.deleteTask(taskId);
          if (err2.name === 'AbortError' || ctrl.aborted) {
            updateTask(taskId, { status: 'cancelled', speed: 0, eta: '', detail: '已取消' });
          } else {
            updateTask(taskId, { status: 'error', speed: 0, eta: '', detail: err2.message });
            addLog('error', `下载失败: ${err2.message}`);
          }
        } finally {
          await releaseRef();
          taskControllers.delete(taskId);
        }
      }
    };

    return enqueueTask(task, run);
  }

  // ---------------------------------------------------------
  // HLS Download
  // ---------------------------------------------------------
  function startHlsDownload(item, pageTitle, overrideUrl, overrideResolution, overrideAudioTrack) {
    const taskId = 'hls_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const targetUrl = overrideUrl || item.url;
    const resLabel = overrideResolution || item.resolution || 'HLS';
    const baseTitle = pickOriginalTitle(item, pageTitle, 'HLS_Video');
    const referer = item.referer || '';

    const task = {
      id: taskId,
      title: SnapUtils.sanitizeFilename(baseTitle, 64),
      savePath: formatDisplaySavePath(
        SnapUtils.buildFilename({
          template: settings.filenameTemplate,
          subfolder: settings.saveSubfolder,
          title: baseTitle,
          resolution: resLabel,
          ext: 'mp4'
        })
      ),
      kind: 'hls',
      status: 'queued',
      percent: 0,
      bytes: 0,
      totalBytes: 0,
      speed: 0,
      eta: '',
      detail: '排队等待解析 m3u8...',
      createdAt: Date.now()
    };

    const run = async () => {
      const ctrl = createTaskController();
      taskControllers.set(taskId, ctrl);
      const startTime = Date.now();
      await ensureOffscreen();

      try {
        const videoRes = await SnapHlsEngine.downloadMediaPlaylist({
          taskId,
          url: targetUrl,
          referer,
          concurrency: settings.hlsConcurrency || 6,
          maxRetries: (typeof settings.maxRetries === 'number' ? settings.maxRetries : 3),
          controller: ctrl,
          onLog: (m) => addLog('info', `[HLS] ${m}`),
          onProgress: (p) => {
            const elapsedSec = Math.max(0.5, (Date.now() - startTime) / 1000);
            const segRate = p.completed / elapsedSec;
            const eta = segRate > 0 ? SnapUtils.formatEta(Math.max(0, p.total - p.completed) / segRate) : '';
            const estTotal = p.completed > 0 ? Math.round((p.bytes / p.completed) * p.total) : 0;
            updateTask(taskId, {
              percent: overrideAudioTrack ? Math.round(p.percent * 0.75) : p.percent,
              bytes: p.bytes,
              totalBytes: estTotal,
              speed: p.speed,
              eta,
              detail: `视频分片 ${p.completed}/${p.total} · ${SnapUtils.formatBytes(p.bytes)}`
            });
          }
        });

        const audioTrack = overrideAudioTrack || videoRes.selectedAudioTrack || null;
        const videoFilename = SnapUtils.buildFilename({
          template: settings.filenameTemplate,
          subfolder: settings.saveSubfolder,
          title: audioTrack ? `${baseTitle}_video` : baseTitle,
          resolution: resLabel,
          ext: videoRes.ext
        });

        updateTask(taskId, { detail: '正在组装并保存视频文件...', speed: 0, eta: '', percent: audioTrack ? 76 : 99 });
        const videoBlobUrl = await global.SnapOffscreen.assembleIdbBlobUrl(taskId, videoRes.mime);
        await saveBlobUrlToDisk(videoBlobUrl, videoFilename, taskId, taskId);

        if (audioTrack && audioTrack.uri) {
          const audioTaskId = `${taskId}_audio`;
          addLog('info', `[HLS] 检测到独立音轨 (${audioTrack.name})，正在下载音频流...`);
          const audioRes = await SnapHlsEngine.downloadMediaPlaylist({
            taskId: audioTaskId,
            url: audioTrack.uri,
            referer,
            concurrency: settings.hlsConcurrency || 6,
            maxRetries: (typeof settings.maxRetries === 'number' ? settings.maxRetries : 3),
            controller: ctrl,
            onLog: (m) => addLog('info', `[HLS 音轨] ${m}`),
            onProgress: (p) => {
              updateTask(taskId, {
                percent: 76 + Math.round(p.percent * 0.23),
                speed: p.speed,
                detail: `独立音轨 ${p.completed}/${p.total} · ${SnapUtils.formatBytes(p.bytes)}`
              });
            }
          });

          const audioExt = audioRes.ext === 'mp4' ? 'm4a' : audioRes.ext;
          const audioFilename = SnapUtils.buildFilename({
            template: settings.filenameTemplate,
            subfolder: settings.saveSubfolder,
            title: `${baseTitle}_audio`,
            resolution: resLabel,
            ext: audioExt
          });
          const audioBlobUrl = await global.SnapOffscreen.assembleIdbBlobUrl(audioTaskId, audioRes.mime);
          await saveBlobUrlToDisk(audioBlobUrl, audioFilename, audioTaskId);

          const vLeaf = videoFilename.split('/').pop();
          const aLeaf = audioFilename.split('/').pop();
          const mergedLeaf = `${SnapUtils.sanitizeFilename(baseTitle, 52)}_${resLabel}_merged.mp4`;
          const mergeCommand = SnapUtils.buildLocalMergeCommand(vLeaf, aLeaf, mergedLeaf, settings.shellType);

          updateTask(taskId, {
            status: 'completed',
            percent: 100,
            bytes: videoRes.totalBytes + audioRes.totalBytes,
            totalBytes: videoRes.totalBytes + audioRes.totalBytes,
            speed: 0,
            eta: '',
            mergeCommand,
            detail: `已保存视频 + 独立音轨 (${SnapUtils.formatBytes(videoRes.totalBytes + audioRes.totalBytes)})`
          });
          addLog('success', `HLS 视频与独立音轨均已保存: ${vLeaf} + ${aLeaf}`);
        } else {
          updateTask(taskId, {
            status: 'completed',
            percent: 100,
            bytes: videoRes.totalBytes,
            totalBytes: videoRes.totalBytes,
            speed: 0,
            eta: '',
            detail: `已合并 ${videoRes.segmentsCount} 个分片 (${SnapUtils.formatBytes(videoRes.totalBytes)})`
          });
          addLog('success', `HLS 下载完成: ${videoFilename}`);
        }
      } catch (err) {
        if (err.name === 'AbortError' || ctrl.aborted) {
          updateTask(taskId, { status: 'cancelled', speed: 0, eta: '', detail: '已取消' });
          addLog('warn', `HLS 任务已取消: ${task.title}`);
        } else {
          updateTask(taskId, { status: 'error', speed: 0, eta: '', detail: err.message });
          addLog('error', `HLS 下载失败: ${err.message}`);
        }
      } finally {
        taskControllers.delete(taskId);
      }
    };

    return enqueueTask(task, run);
  }

  // ---------------------------------------------------------
  // Live HLS Recorder
  // ---------------------------------------------------------
  async function startLiveHlsRecord(item, pageTitle) {
    const taskId = 'livehls_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const ctrl = createTaskController();
    taskControllers.set(taskId, ctrl);
    await ensureOffscreen();

    const baseTitle = pickOriginalTitle(item, pageTitle, 'Live_HLS');
    const task = {
      id: taskId,
      title: `[直播录制] ${SnapUtils.sanitizeFilename(baseTitle, 44)}`,
      kind: 'live-hls',
      status: 'recording',
      percent: 100,
      bytes: 0,
      totalBytes: 0,
      speed: 0,
      eta: '',
      detail: '正在持续拉取直播 HLS 分片...',
      createdAt: Date.now()
    };
    tasks.set(taskId, task);
    schedulePersistSession();
    broadcast({ type: 'TASK_UPDATED', task: { ...task } });

    let prevBytes = 0;
    let prevTime = Date.now();

    try {
      const res = await SnapHlsEngine.recordLive({
        taskId,
        url: item.url,
        referer: item.referer || '',
        maxRetries: (typeof settings.maxRetries === 'number' ? settings.maxRetries : 3),
        controller: ctrl,
        onLog: (m) => addLog('info', `[直播HLS] ${m}`),
        onProgress: (p) => {
          const now = Date.now();
          const dt = Math.max(0.5, (now - prevTime) / 1000);
          const speed = Math.max(0, (p.bytes - prevBytes) / dt);
          prevBytes = p.bytes;
          prevTime = now;
          updateTask(taskId, {
            bytes: p.bytes,
            speed,
            detail: `录制中 · ${p.segments} 分片 · 时长 ${SnapUtils.formatDuration(p.duration)} · ${SnapUtils.formatBytes(p.bytes)}`
          });
        }
      });

      const filename = SnapUtils.buildFilename({
        template: '{title}_{date}',
        subfolder: settings.saveSubfolder,
        title: baseTitle + '_live',
        resolution: '',
        ext: res.ext
      });
      const blobUrl = await global.SnapOffscreen.assembleIdbBlobUrl(taskId, res.mime);
      await saveBlobUrlToDisk(blobUrl, filename, taskId, taskId);
      updateTask(taskId, {
        status: 'completed',
        percent: 100,
        bytes: res.totalBytes,
        totalBytes: res.totalBytes,
        speed: 0,
        eta: '',
        detail: `直播录制已保存 (${res.segmentsCount} 分片, ${SnapUtils.formatBytes(res.totalBytes)})`
      });
      addLog('success', `直播 HLS 录制保存完成: ${filename}`);
    } catch (err) {
      if (err.name === 'AbortError' || ctrl.aborted) {
        updateTask(taskId, { status: 'cancelled', speed: 0, detail: '已取消录制' });
      } else {
        updateTask(taskId, { status: 'error', speed: 0, detail: err.message });
        addLog('error', `直播 HLS 录制失败: ${err.message}`);
      }
    } finally {
      taskControllers.delete(taskId);
    }
    return taskId;
  }

  // ---------------------------------------------------------
  // DASH Track Download
  // ---------------------------------------------------------
  function startDashTrackDownload(track, item, pageTitle) {
    const taskId = 'dash_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const baseTitle = pickOriginalTitle(item, pageTitle, 'DASH_Media');
    const task = {
      id: taskId,
      title: `${SnapUtils.sanitizeFilename(baseTitle, 44)} · ${track.label}`,
      kind: 'dash',
      status: 'queued',
      percent: 0,
      bytes: 0,
      totalBytes: 0,
      speed: 0,
      eta: '',
      detail: '排队等待下载 DASH 分片...',
      createdAt: Date.now()
    };

    const run = async () => {
      const ctrl = createTaskController();
      taskControllers.set(taskId, ctrl);
      const startTime = Date.now();
      await ensureOffscreen();
      try {
        const res = await SnapDashParser.downloadTrack({
          taskId,
          track,
          referer: item.referer || '',
          concurrency: settings.hlsConcurrency || 6,
          maxRetries: (typeof settings.maxRetries === 'number' ? settings.maxRetries : 3),
          controller: ctrl,
          onLog: (m) => addLog('info', `[DASH] ${m}`),
          onProgress: (p) => {
            const elapsedSec = Math.max(0.5, (Date.now() - startTime) / 1000);
            const segRate = p.completed / elapsedSec;
            const eta = segRate > 0 ? SnapUtils.formatEta(Math.max(0, p.total - p.completed) / segRate) : '';
            const estTotal = p.completed > 0 ? Math.round((p.bytes / p.completed) * p.total) : 0;
            updateTask(taskId, {
              percent: p.percent,
              bytes: p.bytes,
              totalBytes: estTotal,
              speed: p.speed,
              eta,
              detail: `分片 ${p.completed}/${p.total} · ${SnapUtils.formatBytes(p.bytes)}`
            });
          }
        });

        const filename = SnapUtils.buildFilename({
          template: settings.filenameTemplate,
          subfolder: settings.saveSubfolder,
          title: baseTitle,
          resolution: track.resolution || (res.ext === 'm4a' ? 'audio' : 'DASH'),
          ext: res.ext
        });
        const blobUrl = await global.SnapOffscreen.assembleIdbBlobUrl(taskId, res.mime);
        await saveBlobUrlToDisk(blobUrl, filename, taskId, taskId);
        updateTask(taskId, {
          status: 'completed',
          percent: 100,
          bytes: res.totalBytes,
          totalBytes: res.totalBytes,
          speed: 0,
          eta: '',
          detail: `已合并 ${res.segmentsCount} 个 DASH 分片 (${SnapUtils.formatBytes(res.totalBytes)})`
        });
        addLog('success', `DASH 轨道下载完成: ${filename}`);
      } catch (err) {
        if (err.name === 'AbortError' || ctrl.aborted) {
          updateTask(taskId, { status: 'cancelled', speed: 0, eta: '', detail: '已取消' });
        } else {
          updateTask(taskId, { status: 'error', speed: 0, eta: '', detail: err.message });
          addLog('error', `DASH 下载失败: ${err.message}`);
        }
      } finally {
        taskControllers.delete(taskId);
      }
    };

    return enqueueTask(task, run);
  }

  // ---------------------------------------------------------
  // Subtitle Download
  // ---------------------------------------------------------
  async function startSubtitleDownload(item, pageTitle, convertToSrt) {
    const title = item.title || pageTitle || 'subtitle';
    const release = await SnapRefererGuard.register(item.url, item.referer);
    try {
      const resp = await fetch(item.url, { credentials: 'include' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      let text = await resp.text();
      let ext = item.format || 'vtt';

      if (convertToSrt) {
        const trimmed = text.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          const converted = SnapUtils.jsonSubtitleToSrt(trimmed);
          if (converted) {
            text = converted;
            ext = 'srt';
          }
        } else if (trimmed.includes('WEBVTT') || ext === 'vtt') {
          text = SnapUtils.vttToSrt(trimmed);
          ext = 'srt';
        }
      }

      const filename = SnapUtils.buildFilename({
        template: settings.filenameTemplate,
        subfolder: settings.saveSubfolder,
        title,
        resolution: item.lang || '',
        ext
      });
      const blobUrl = await global.SnapOffscreen.createBlobUrlFromText(text, 'text/plain;charset=utf-8');
      await saveBlobUrlToDisk(blobUrl, filename);
      addLog('success', `字幕已保存: ${filename}`);
      return { ok: true, filename };
    } catch (err) {
      addLog('error', `字幕下载失败: ${err.message}`);
      return { ok: false, error: err.message };
    } finally {
      await release();
    }
  }

  // ---------------------------------------------------------
  // Batch Images ZIP Download
  // ---------------------------------------------------------
  function startBatchImagesZip(items, pageTitle) {
    const taskId = 'zip_' + Date.now().toString(36);
    const task = {
      id: taskId,
      title: `图片打包 (${items.length} 张) - ${SnapUtils.sanitizeFilename(pageTitle || 'images', 32)}`,
      kind: 'zip',
      status: 'queued',
      percent: 0,
      bytes: 0,
      totalBytes: 0,
      speed: 0,
      eta: '',
      detail: `排队打包 ${items.length} 张图片...`,
      createdAt: Date.now()
    };

    const run = async () => {
      const ctrl = createTaskController();
      taskControllers.set(taskId, ctrl);
      const speedSamples = [];
      const startTime = Date.now();
      await ensureOffscreen();

      try {
        const zip = new SnapZipBuilder();
        let done = 0;
        let totalBytes = 0;

        for (let i = 0; i < items.length; i++) {
          if (ctrl.aborted) throw new DOMException('已取消', 'AbortError');
          await ctrl.waitIfPaused();
          const img = items[i];
          const release = await SnapRefererGuard.register(img.url, img.referer);
          try {
            const resp = await fetch(img.url, { credentials: 'include', signal: ctrl.abortController.signal });
            if (!resp.ok) continue;
            const buf = new Uint8Array(await resp.arrayBuffer());
            const ext = img.format || SnapUtils.getUrlExtension(img.url) || 'jpg';
            const smartName = SnapUtils.sanitizeFilename(
              img.alt || img.title || `image_${String(i + 1).padStart(3, '0')}`,
              60
            );
            zip.addFile(`${String(i + 1).padStart(3, '0')}_${smartName}.${ext}`, buf);
            totalBytes += buf.length;
            speedSamples.push({ t: Date.now(), b: buf.length });
          } catch (e) {
            if (e.name === 'AbortError') throw e;
            addLog('warn', `跳过无法获取的图片: ${img.url}`);
          } finally {
            await release();
          }
          done++;
          const now = Date.now();
          const cutoff = now - 2500;
          while (speedSamples.length && speedSamples[0].t < cutoff) speedSamples.shift();
          let recentB = 0;
          for (const s of speedSamples) recentB += s.b;
          const span = Math.max(0.25, (now - (speedSamples[0] ? speedSamples[0].t : startTime)) / 1000);
          const speed = recentB / span;
          const elapsedSec = Math.max(0.5, (now - startTime) / 1000);
          const itemRate = done / elapsedSec;
          const eta = itemRate > 0 ? SnapUtils.formatEta(Math.max(0, items.length - done) / itemRate) : '';

          updateTask(taskId, {
            percent: Math.round((done / items.length) * 95),
            bytes: totalBytes,
            speed,
            eta,
            detail: `已打包 ${done}/${items.length} 张 (${SnapUtils.formatBytes(totalBytes)})`
          });
        }

        if (!zip.files.length) throw new Error('没有成功下载的图片可供打包');

        const blob = zip.buildBlob();
        await SnapIdbStore.putChunk(taskId, 0, blob);
        const filename = SnapUtils.buildFilename({
          template: '{title}_{date}',
          subfolder: settings.saveSubfolder,
          title: (pageTitle || 'images') + '_images',
          resolution: '',
          ext: 'zip'
        });
        const blobUrl = await global.SnapOffscreen.assembleIdbBlobUrl(taskId, 'application/zip');
        await saveBlobUrlToDisk(blobUrl, filename, taskId, taskId);
        updateTask(taskId, {
          status: 'completed',
          percent: 100,
          bytes: blob.size,
          totalBytes: blob.size,
          speed: 0,
          eta: '',
          detail: `已打包 ${zip.files.length} 张图片 (${SnapUtils.formatBytes(blob.size)})`
        });
        addLog('success', `图片 ZIP 打包完成: ${filename}`);
      } catch (err) {
        await SnapIdbStore.deleteTask(taskId);
        if (err.name === 'AbortError' || ctrl.aborted) {
          updateTask(taskId, { status: 'cancelled', speed: 0, eta: '', detail: '已取消' });
        } else {
          updateTask(taskId, { status: 'error', speed: 0, eta: '', detail: err.message });
          addLog('error', `ZIP 打包失败: ${err.message}`);
        }
      } finally {
        taskControllers.delete(taskId);
      }
    };

    return enqueueTask(task, run);
  }

  function startBatchDownloads(items, pageTitle, convertToSrt) {
    const taskIds = [];
    for (const item of items) {
      if (item.category === 'subtitle') {
        const subTaskId = 'sub_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
        const subTask = {
          id: subTaskId,
          title: `[字幕] ${SnapUtils.sanitizeFilename(item.title || pageTitle || 'subtitle', 48)}`,
          kind: 'subtitle',
          status: 'queued',
          percent: 0,
          bytes: 0,
          totalBytes: 0,
          speed: 0,
          eta: '',
          detail: '排队等待下载字幕...',
          createdAt: Date.now()
        };
        enqueueTask(subTask, async () => {
          const res = await startSubtitleDownload(item, pageTitle, convertToSrt);
          if (res && res.ok) {
            updateTask(subTaskId, { status: 'completed', percent: 100, detail: `已保存: ${res.filename.split('/').pop()}` });
          } else {
            updateTask(subTaskId, { status: 'error', detail: res?.error || '字幕下载失败' });
          }
        });
        taskIds.push(subTaskId);
      } else if (item.streamType === 'hls') {
        taskIds.push(startHlsDownload(item, pageTitle));
      } else if (item.streamType === 'dash') {
        const dashTaskId = 'dash_auto_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
        const dashTask = {
          id: dashTaskId,
          title: `[DASH] ${SnapUtils.sanitizeFilename(item.title || pageTitle || 'DASH', 44)}`,
          kind: 'dash',
          status: 'queued',
          percent: 0,
          bytes: 0,
          totalBytes: 0,
          speed: 0,
          eta: '',
          detail: '排队解析 DASH 轨道...',
          createdAt: Date.now()
        };
        enqueueTask(dashTask, async () => {
          try {
            const parsed = await SnapDashParser.inspect(item.url, item.referer);
            const best = parsed.videos.find((v) => !v.isDrm && (v.mode === 'direct' || v.mode === 'segmented'));
            if (!best) throw new Error('未找到非 DRM 可直接下载的 DASH 轨道');
            updateTask(dashTaskId, { status: 'completed', percent: 100, detail: `已解析并派发轨道: ${best.label}` });
            if (best.mode === 'direct' && best.url) {
              startDirectDownload({ ...item, url: best.url, resolution: best.resolution, format: 'mp4' }, pageTitle);
            } else {
              startDashTrackDownload(best, item, pageTitle);
            }
          } catch (err) {
            updateTask(dashTaskId, { status: 'error', detail: err.message });
          }
        });
        taskIds.push(dashTaskId);
      } else {
        taskIds.push(startDirectDownload(item, pageTitle));
      }
    }
    return taskIds;
  }

  function handleTaskAction(taskId, action) {
    const ctrl = taskControllers.get(taskId);
    const task = tasks.get(taskId);
    if (!task) return;

    if (action === 'pause') {
      if (ctrl) {
        ctrl.pause();
        updateTask(taskId, { status: 'paused', speed: 0, eta: '', detail: '已暂停' });
      } else if (task.kind === 'direct' && task.downloadId) {
        chrome.downloads.pause(task.downloadId).then(() => {
          updateTask(taskId, { status: 'paused', speed: 0, eta: '', detail: '已暂停' });
        }).catch(() => {});
      }
    } else if (action === 'resume') {
      if (ctrl) {
        ctrl.resume();
        updateTask(taskId, { status: 'running', detail: '恢复下载中...' });
      } else if (task.kind === 'direct' && task.downloadId) {
        chrome.downloads.resume(task.downloadId).then(() => {
          updateTask(taskId, { status: 'running', detail: '恢复下载中...' });
        }).catch(() => {});
      }
    } else if (action === 'stop_and_save' && ctrl) {
      ctrl.stopAndSave();
      updateTask(taskId, { detail: '正在停止录制并组装保存...' });
    } else if (action === 'cancel') {
      const qIdx = pendingQueue.findIndex((q) => q.taskId === taskId);
      if (qIdx >= 0) pendingQueue.splice(qIdx, 1);
      if (ctrl) ctrl.cancel();
      else if (task.downloadId) {
        stopDirectPoller(taskId);
        chrome.downloads.cancel(task.downloadId).catch(() => {});
        releaseTaskSlot(taskId);
      }
      updateTask(taskId, { status: 'cancelled', speed: 0, eta: '', detail: '已取消' });
    } else if (action === 'remove') {
      const qIdx = pendingQueue.findIndex((q) => q.taskId === taskId);
      if (qIdx >= 0) pendingQueue.splice(qIdx, 1);
      if (ctrl) ctrl.cancel();
      stopDirectPoller(taskId);
      tasks.delete(taskId);
      SnapIdbStore.deleteTask(taskId);
      schedulePersistSession();
      broadcast({ type: 'TASKS_CLEARED' });
    }
  }

  // ---------------------------------------------------------
  // Context Menu
  // ---------------------------------------------------------
  if (chrome.contextMenus) {
    chrome.runtime.onInstalled.addListener(() => {
      chrome.contextMenus.removeAll(() => {
        chrome.contextMenus.create({
          id: 'snapchrome-open-sidebar',
          title: typeof SnapI18n !== 'undefined' ? SnapI18n.t('ctxOpenSidebar') : 'Open SnapFox Pro Side Panel',
          contexts: ['page', 'video', 'audio', 'image']
        });
        chrome.contextMenus.create({
          id: 'snapchrome-download-media',
          title: typeof SnapI18n !== 'undefined' ? SnapI18n.t('ctxDownloadMedia') : 'Download with SnapFox Pro',
          contexts: ['video', 'audio', 'image']
        });
      });
    });

    chrome.contextMenus.onClicked.addListener((info, tab) => {
      if (info.menuItemId === 'snapchrome-open-sidebar') {
        if (chrome.sidePanel && chrome.sidePanel.open && tab && tab.windowId) {
          chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
        }
      } else if (info.menuItemId === 'snapchrome-download-media' && info.srcUrl) {
        startDirectDownload(
          {
            url: info.srcUrl,
            format: SnapUtils.getUrlExtension(info.srcUrl) || (info.mediaType === 'image' ? 'jpg' : 'mp4'),
            title: (tab && tab.title) || 'media',
            referer: (tab && tab.url) || ''
          },
          (tab && tab.title) || ''
        );
      }
    });
  }

  // ---------------------------------------------------------
  // Chrome MV3 Message Router (explicit sendResponse + return true)
  // ---------------------------------------------------------
  async function handleMessageAsync(msg, sender) {
    await readyPromise;

    switch (msg.type) {
      case 'OFFSCREEN_KEEPALIVE':
        return { ok: true };

      case 'DOM_SCAN_RESULT': {
        const tabId = msg.tabId || (sender.tab && sender.tab.id);
        const frameId = typeof sender.frameId === 'number' ? sender.frameId : 0;
        if (!tabId || tabId < 0) return { ok: false };
        const store = getOrCreateTab(tabId);

        if (frameId === 0) {
          if (msg.pageTitle) store.pageTitle = msg.pageTitle;
          if (msg.pageUrl) store.pageUrl = msg.pageUrl;
        }

        if (Array.isArray(msg.liveVideos)) {
          if (msg.liveVideos.length > 0) {
            store.liveVideosByFrame.set(
              frameId,
              msg.liveVideos.map((lv) => ({ ...lv, frameId }))
            );
          } else {
            store.liveVideosByFrame.delete(frameId);
          }
        }

        if (Array.isArray(msg.items)) {
          for (const item of msg.items) {
            upsertMediaItem(tabId, {
              ...item,
              referer: item.referer || msg.pageUrl || store.pageUrl || '',
              source: frameId === 0 ? 'dom' : 'iframe'
            });
          }
        }
        schedulePersistSession();
        broadcast({ type: 'MEDIA_UPDATED', tabId });
        return { ok: true };
      }

      case 'LIVE_RECORD_STATUS': {
        const frameId = typeof sender.frameId === 'number' ? sender.frameId : 0;
        const tabId = sender.tab && sender.tab.id;
        broadcast({
          type: 'LIVE_RECORD_STATUS_FWD',
          tabId,
          frameId,
          videoIndex: msg.videoIndex,
          recording: msg.recording,
          elapsed: msg.elapsed,
          bytes: msg.bytes
        });
        return { ok: true };
      }

      case 'GET_TAB_STATE': {
        const store = tabStore.get(msg.tabId);
        const items = store ? Array.from(store.items.values()) : [];
        return {
          pageTitle: store ? store.pageTitle : '',
          pageUrl: store ? store.pageUrl : '',
          items,
          liveVideos: getAggregatedLiveVideos(store),
          tasks: Array.from(tasks.values()).sort((a, b) => b.createdAt - a.createdAt),
          logs: logs.slice(-60),
          settings
        };
      }

      case 'TRIGGER_DOM_SCAN': {
        await chrome.tabs.sendMessage(msg.tabId, { type: 'SCAN_PAGE_MEDIA' }).catch(() => {});
        return { ok: true };
      }

      case 'CLEAR_TAB_MEDIA': {
        tabStore.delete(msg.tabId);
        updateBadge(msg.tabId);
        schedulePersistSession();
        broadcast({ type: 'MEDIA_UPDATED', tabId: msg.tabId });
        return { ok: true };
      }

      case 'INSPECT_HLS': {
        try {
          const data = await SnapHlsEngine.inspect(msg.url, msg.referer);
          return { ok: true, data };
        } catch (err) {
          return { ok: false, error: err.message };
        }
      }

      case 'INSPECT_DASH': {
        try {
          const data = await SnapDashParser.inspect(msg.url, msg.referer);
          return { ok: true, data };
        } catch (err) {
          return { ok: false, error: err.message };
        }
      }

      case 'DOWNLOAD_DIRECT': {
        const taskId = startDirectDownload(msg.item, msg.pageTitle, msg.customExt);
        return { ok: true, taskId };
      }

      case 'DOWNLOAD_HLS': {
        const taskId = startHlsDownload(
          msg.item,
          msg.pageTitle,
          msg.overrideUrl,
          msg.overrideResolution,
          msg.overrideAudioTrack
        );
        return { ok: true, taskId };
      }

      case 'DOWNLOAD_BATCH': {
        const taskIds = startBatchDownloads(msg.items || [], msg.pageTitle, Boolean(msg.convertToSrt));
        return { ok: true, count: taskIds.length, taskIds };
      }

      case 'RECORD_LIVE_HLS': {
        const taskId = await startLiveHlsRecord(msg.item, msg.pageTitle);
        return { ok: true, taskId };
      }

      case 'DOWNLOAD_DASH_TRACK': {
        const taskId = startDashTrackDownload(msg.track, msg.item, msg.pageTitle);
        return { ok: true, taskId };
      }

      case 'DOWNLOAD_SUBTITLE': {
        return startSubtitleDownload(msg.item, msg.pageTitle, msg.convertToSrt);
      }

      case 'PREVIEW_SUBTITLE': {
        const release = await SnapRefererGuard.register(msg.url, msg.referer);
        try {
          const r = await fetch(msg.url, { credentials: 'include' });
          const text = await r.text();
          return { ok: true, preview: text.slice(0, 1200) };
        } catch (err) {
          return { ok: false, error: err.message };
        } finally {
          await release();
        }
      }

      case 'DOWNLOAD_IMAGES_ZIP': {
        const taskId = startBatchImagesZip(msg.items, msg.pageTitle);
        return { ok: true, taskId };
      }

      case 'TASK_ACTION': {
        handleTaskAction(msg.taskId, msg.action);
        return { ok: true };
      }

      case 'BATCH_TASK_ACTION': {
        for (const [id, t] of tasks.entries()) {
          if (msg.action === 'pause_all' && t.status === 'running') handleTaskAction(id, 'pause');
          else if (msg.action === 'resume_all' && t.status === 'paused') handleTaskAction(id, 'resume');
        }
        return { ok: true };
      }

      case 'CLEAR_FINISHED_TASKS': {
        for (const [id, t] of tasks.entries()) {
          if (t.status === 'completed' || t.status === 'error' || t.status === 'cancelled') {
            tasks.delete(id);
            SnapIdbStore.deleteTask(id);
          }
        }
        schedulePersistSession();
        broadcast({ type: 'TASKS_CLEARED' });
        return { ok: true };
      }

      case 'GET_SETTINGS': {
        return { settings };
      }

      case 'SHOW_DOWNLOAD_FILE': {
        const task = tasks.get(msg.taskId);
        if (task && task.downloadId) {
          try {
            chrome.downloads.show(task.downloadId);
          } catch (_) {
            chrome.downloads.showDefaultFolder();
          }
        } else {
          chrome.downloads.showDefaultFolder();
        }
        return { ok: true };
      }

      case 'OPEN_DEFAULT_FOLDER': {
        chrome.downloads.showDefaultFolder();
        return { ok: true };
      }

      case 'SAVE_SETTINGS': {
        settings = { ...SnapUtils.DEFAULT_SETTINGS, ...(msg.settings || {}) };
        if (typeof SnapI18n !== 'undefined') SnapI18n.setLocale(settings.language);
        pumpQueue();
        await chrome.storage.local.set({ snapchrome_settings: settings });
        broadcast({ type: 'SETTINGS_UPDATED', settings });
        return { ok: true, settings };
      }

      default:
        return undefined;
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type || msg.target === 'offscreen') return;
    handleMessageAsync(msg, sender)
      .then((res) => {
        if (res !== undefined) sendResponse(res);
      })
      .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : String(err) }));
    return true;
  });
})(self);
