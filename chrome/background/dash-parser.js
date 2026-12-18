/* SnapChrome Pro - MPEG-DASH (.mpd) Parser (via Offscreen DOMParser) & Concurrent Downloader */
(function (global) {
  'use strict';

  const DashParser = {};

  DashParser.inspect = async function (mpdUrl, referer) {
    const release = referer && global.SnapRefererGuard ? await global.SnapRefererGuard.register(mpdUrl, referer) : null;
    let xmlText = '';
    let finalUrl = mpdUrl;
    try {
      const resp = await fetch(mpdUrl, { credentials: 'include' });
      if (!resp.ok) throw new Error(`DASH 清单获取失败 (HTTP ${resp.status})`);
      xmlText = await resp.text();
      finalUrl = resp.url || mpdUrl;
    } finally {
      if (release) await release();
    }

    if (!global.SnapOffscreen || !global.SnapOffscreen.parseDashXml) {
      throw new Error('Offscreen XML 解析器未就绪');
    }
    return global.SnapOffscreen.parseDashXml(xmlText, finalUrl);
  };

  DashParser.downloadTrack = async function (options) {
    const { taskId, track, referer = '', concurrency = 6, maxRetries = 3, controller, onProgress, onLog } = options;

    if (track.isDrm) {
      throw new Error('该 DASH 轨道受 DRM (Widevine/PlayReady/CENC) 保护，浏览器扩展无法直接解密');
    }
    if (!track.segments || !track.segments.length) {
      throw new Error('该 DASH 轨道未包含可下载的分片列表');
    }

    async function fetchChunk(url) {
      let lastErr = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (controller.aborted) throw new DOMException('Aborted', 'AbortError');
        const release = referer && global.SnapRefererGuard ? await global.SnapRefererGuard.register(url, referer) : null;
        try {
          const resp = await fetch(url, { credentials: 'include', signal: controller.abortController.signal });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          return new Uint8Array(await resp.arrayBuffer());
        } catch (err) {
          if (err.name === 'AbortError') throw err;
          lastErr = err;
          if (attempt < maxRetries) await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
        } finally {
          if (release) await release();
        }
      }
      throw lastErr || new Error('DASH 分片下载失败');
    }

    let totalBytes = 0;
    const total = track.segments.length;

    try {
      if (track.initUrl) {
        onLog && onLog('正在下载 DASH 初始化分片...');
        const initBuf = await fetchChunk(track.initUrl);
        await SnapIdbStore.putChunk(taskId, 0, initBuf);
        totalBytes += initBuf.length;
      }

      let completed = 0;
      let nextIdx = 0;
      const speedSamples = [];
      const startTime = Date.now();

      function report() {
        const now = Date.now();
        const cutoff = now - 2500;
        while (speedSamples.length && speedSamples[0].t < cutoff) speedSamples.shift();
        let recent = 0;
        for (const s of speedSamples) recent += s.b;
        const span = Math.max(0.25, (now - (speedSamples[0] ? speedSamples[0].t : startTime)) / 1000);
        onProgress &&
          onProgress({
            completed,
            total,
            percent: Math.round((completed / total) * 100),
            bytes: totalBytes,
            speed: recent / span
          });
      }

      async function worker() {
        while (true) {
          if (controller.aborted) return;
          await controller.waitIfPaused();
          if (controller.aborted) return;
          const idx = nextIdx++;
          if (idx >= total) return;
          const buf = await fetchChunk(track.segments[idx].url);
          await SnapIdbStore.putChunk(taskId, idx + 1, buf);
          completed++;
          totalBytes += buf.length;
          speedSamples.push({ t: Date.now(), b: buf.length });
          report();
        }
      }

      const workers = Math.min(Math.max(1, concurrency), total);
      onLog && onLog(`开始并发下载 DASH 轨道 (${total} 分片, 线程: ${workers})`);
      await Promise.all(Array.from({ length: workers }, () => worker()));

      if (controller.aborted) throw new DOMException('用户取消下载', 'AbortError');

      const isAudio = (track.mimeType || '').includes('audio');
      const ext = isAudio ? 'm4a' : 'mp4';
      const mime = track.mimeType || (isAudio ? 'audio/mp4' : 'video/mp4');
      return { taskId, ext, mime, totalBytes, segmentsCount: total };
    } catch (err) {
      await SnapIdbStore.deleteTask(taskId);
      throw err;
    }
  };

  global.SnapDashParser = DashParser;
})(typeof self !== 'undefined' ? self : window);
