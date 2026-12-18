/* SnapFox Pro v2 - MPEG-DASH (.mpd) Parser & SegmentTemplate Concurrent Downloader */
(function (global) {
  'use strict';

  const DashParser = {};

  function resolveUrl(rel, base) {
    try {
      return new URL(rel, base).href;
    } catch (_) {
      return rel;
    }
  }

  function parseIsoDuration(iso) {
    if (!iso) return 0;
    const m = iso.match(/^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
    if (!m) return 0;
    return (parseFloat(m[1] || 0) * 3600) + (parseFloat(m[2] || 0) * 60) + parseFloat(m[3] || 0);
  }

  function expandTemplate(tpl, vars) {
    if (!tpl) return '';
    return tpl
      .replace(/\$RepresentationID\$/g, String(vars.repId || ''))
      .replace(/\$Bandwidth\$/g, String(vars.bandwidth || 0))
      .replace(/\$Number(?:%0(\d+)d)?\$/g, (_, pad) => {
        const s = String(vars.number);
        return pad ? s.padStart(parseInt(pad, 10), '0') : s;
      })
      .replace(/\$Time(?:%0(\d+)d)?\$/g, (_, pad) => {
        const s = String(vars.time);
        return pad ? s.padStart(parseInt(pad, 10), '0') : s;
      })
      .replace(/\$\$/g, '$');
  }

  function buildSegmentsFromTemplate(tplNode, repId, bandwidth, baseUrl, totalDurationSec) {
    const initTpl = tplNode.getAttribute('initialization') || '';
    const mediaTpl = tplNode.getAttribute('media') || '';
    const timescale = parseInt(tplNode.getAttribute('timescale'), 10) || 1;
    const startNumber = parseInt(tplNode.getAttribute('startNumber'), 10) || 1;
    const durationAttr = parseInt(tplNode.getAttribute('duration'), 10) || 0;

    const initUrl = initTpl
      ? resolveUrl(expandTemplate(initTpl, { repId, bandwidth, number: startNumber, time: 0 }), baseUrl)
      : '';

    const segments = [];
    const timeline = tplNode.querySelector('SegmentTimeline');

    if (timeline) {
      let currentTime = 0;
      let num = startNumber;
      const sNodes = timeline.querySelectorAll('S');
      sNodes.forEach((s) => {
        const tAttr = s.getAttribute('t');
        const dAttr = parseInt(s.getAttribute('d'), 10) || 0;
        const rAttr = parseInt(s.getAttribute('r'), 10) || 0;
        if (tAttr !== null) currentTime = parseInt(tAttr, 10) || 0;
        const repeat = rAttr < 0 ? 1 : rAttr + 1;
        for (let k = 0; k < repeat; k++) {
          const url = resolveUrl(
            expandTemplate(mediaTpl, { repId, bandwidth, number: num, time: currentTime }),
            baseUrl
          );
          segments.push({ url, index: segments.length });
          currentTime += dAttr;
          num++;
        }
      });
    } else if (durationAttr > 0 && totalDurationSec > 0 && mediaTpl) {
      const segDurSec = durationAttr / timescale;
      const count = Math.min(20000, Math.ceil(totalDurationSec / segDurSec));
      for (let i = 0; i < count; i++) {
        const num = startNumber + i;
        const url = resolveUrl(
          expandTemplate(mediaTpl, { repId, bandwidth, number: num, time: i * durationAttr }),
          baseUrl
        );
        segments.push({ url, index: i });
      }
    }

    return { initUrl, segments };
  }

  DashParser.inspect = async function (mpdUrl, referer) {
    const release = referer && global.SnapRefererGuard ? global.SnapRefererGuard.register(mpdUrl, referer) : null;
    let xmlText = '';
    let finalUrl = mpdUrl;
    try {
      const resp = await fetch(mpdUrl, { credentials: 'include' });
      if (!resp.ok) throw new Error(`DASH 清单获取失败 (HTTP ${resp.status})`);
      xmlText = await resp.text();
      finalUrl = resp.url || mpdUrl;
    } finally {
      if (release) release();
    }

    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    const mpdEl = doc.querySelector('MPD');
    const isLive = (mpdEl && (mpdEl.getAttribute('type') || '').toLowerCase() === 'dynamic') || false;
    const totalDurationSec = parseIsoDuration(mpdEl && mpdEl.getAttribute('mediaPresentationDuration'));

    const baseUrlNode = doc.querySelector('MPD > BaseURL');
    const rootBase = baseUrlNode ? resolveUrl(baseUrlNode.textContent.trim(), finalUrl) : finalUrl;

    const videos = [];
    const audios = [];

    const adaptationSets = doc.querySelectorAll('AdaptationSet');
    adaptationSets.forEach((as) => {
      const mimeType = (as.getAttribute('mimeType') || '').toLowerCase();
      const contentType = (as.getAttribute('contentType') || '').toLowerCase();
      const lang = as.getAttribute('lang') || '';
      const asBaseNode = as.querySelector(':scope > BaseURL');
      const asBase = asBaseNode ? resolveUrl(asBaseNode.textContent.trim(), rootBase) : rootBase;
      const asTemplate = as.querySelector(':scope > SegmentTemplate');
      const asDrm = as.querySelectorAll('ContentProtection').length > 0;

      const reps = as.querySelectorAll('Representation');
      reps.forEach((rep) => {
        const repId = rep.getAttribute('id') || '';
        const repMime = (rep.getAttribute('mimeType') || mimeType).toLowerCase();
        const codecs = rep.getAttribute('codecs') || as.getAttribute('codecs') || '';
        const bandwidth = parseInt(rep.getAttribute('bandwidth'), 10) || 0;
        const width = parseInt(rep.getAttribute('width'), 10) || 0;
        const height = parseInt(rep.getAttribute('height'), 10) || 0;
        const repBaseNode = rep.querySelector(':scope > BaseURL');
        const repBase = repBaseNode ? resolveUrl(repBaseNode.textContent.trim(), asBase) : asBase;
        const repTemplate = rep.querySelector(':scope > SegmentTemplate') || asTemplate;
        const repList = rep.querySelector(':scope > SegmentList');
        const isDrm = asDrm || rep.querySelectorAll('ContentProtection').length > 0;

        let directUrl = repBaseNode && !repTemplate && !repList ? repBase : '';
        let initUrl = '';
        let segments = [];
        let mode = 'unsupported';

        if (directUrl) {
          mode = 'direct';
        } else if (repTemplate) {
          const built = buildSegmentsFromTemplate(repTemplate, repId, bandwidth, repBase, totalDurationSec);
          initUrl = built.initUrl;
          segments = built.segments;
          if (segments.length > 0) mode = 'segmented';
        } else if (repList) {
          const initEl = repList.querySelector('Initialization');
          if (initEl && initEl.getAttribute('sourceURL')) {
            initUrl = resolveUrl(initEl.getAttribute('sourceURL'), repBase);
          }
          repList.querySelectorAll('SegmentURL').forEach((su, i) => {
            const m = su.getAttribute('media');
            if (m) segments.push({ url: resolveUrl(m, repBase), index: i });
          });
          if (segments.length > 0) mode = 'segmented';
        }

        const isVideo = contentType === 'video' || repMime.startsWith('video/') || height > 0;
        const isAudio = contentType === 'audio' || repMime.startsWith('audio/');
        const codecTag = codecs ? `, ${codecs.split('.')[0]}` : '';
        const modeTag = isDrm ? ' [DRM受保护]' : mode === 'segmented' ? ` [${segments.length}分片]` : '';

        const entry = {
          id: repId,
          mimeType: repMime,
          codecs,
          bandwidth,
          width,
          height,
          lang,
          isDrm,
          mode,
          url: directUrl,
          initUrl,
          segments,
          resolution: width && height ? `${width}x${height}` : '',
          label: isVideo
            ? `${height ? (height >= 2100 ? '4K' : height + 'p') : '视频'} (${Math.round(bandwidth / 1000)} kbps${codecTag})${modeTag}`
            : `音频${lang ? ' [' + lang + ']' : ''} (${Math.round(bandwidth / 1000)} kbps${codecTag})${modeTag}`
        };

        if (isVideo) videos.push(entry);
        else if (isAudio) audios.push(entry);
      });
    });

    videos.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
    audios.sort((a, b) => b.bandwidth - a.bandwidth);

    return { mpdUrl: finalUrl, isLive, totalDurationSec, videos, audios };
  };

  /* Concurrent SegmentTemplate / SegmentList DASH Track Downloader using IndexedDB */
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
        const release = referer && global.SnapRefererGuard ? global.SnapRefererGuard.register(url, referer) : null;
        try {
          const resp = await fetch(url, { credentials: 'include', signal: controller.abortController.signal });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          return new Uint8Array(await resp.arrayBuffer());
        } catch (err) {
          if (err.name === 'AbortError') throw err;
          lastErr = err;
          if (attempt < maxRetries) await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
        } finally {
          if (release) release();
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
      const blob = await SnapIdbStore.assembleBlob(taskId, mime);
      return { blob, ext, totalBytes, segmentsCount: total };
    } catch (err) {
      await SnapIdbStore.deleteTask(taskId);
      throw err;
    }
  };

  global.SnapDashParser = DashParser;
})(typeof self !== 'undefined' ? self : window);
