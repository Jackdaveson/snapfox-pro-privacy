/* SnapFox Pro v2 - HLS Engine (EXT-X-MEDIA Audio, BYTERANGE, AES-128, SAMPLE-AES Guard, IDB Streaming, Live Recorder) */
(function (global) {
  'use strict';

  const HlsEngine = {};

  function resolveUrl(rel, base) {
    try {
      return new URL(rel, base).href;
    } catch (_) {
      return rel;
    }
  }

  function parseAttributes(attrStr) {
    const attrs = {};
    const regex = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g;
    let m;
    while ((m = regex.exec(attrStr)) !== null) {
      attrs[m[1]] = m[3] !== undefined ? m[3] : m[2];
    }
    return attrs;
  }

  function parseByteRange(raw, lastEndByUrl, url) {
    if (!raw) return null;
    const parts = String(raw).split('@');
    const length = parseInt(parts[0], 10);
    if (isNaN(length) || length <= 0) return null;
    let offset;
    if (parts.length > 1 && parts[1] !== '') {
      offset = parseInt(parts[1], 10);
    } else {
      offset = lastEndByUrl.get(url) || 0;
    }
    if (isNaN(offset) || offset < 0) return null;
    const end = offset + length - 1;
    lastEndByUrl.set(url, end + 1);
    return { start: offset, end, length };
  }

  HlsEngine.parsePlaylist = function (text, baseUrl) {
    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const variants = [];
    const segments = [];
    const audioGroups = new Map(); // groupId -> Array<audioTrack>
    const lastEndByUrl = new Map();

    let isMaster = false;
    let isLive = true;
    let mediaSequence = 0;
    let targetDuration = 6;
    let totalDuration = 0;
    let currentKey = null;
    let initMap = null; // { url, byteRange }
    let pendingStreamInf = null;
    let pendingDuration = 0;
    let pendingByteRangeRaw = null;
    let unsupportedEncryption = null;
    let segIndex = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      if (line.startsWith('#EXT-X-MEDIA:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-MEDIA:'.length));
        if ((attrs.TYPE || '').toUpperCase() === 'AUDIO') {
          const groupId = attrs['GROUP-ID'] || 'default';
          if (!audioGroups.has(groupId)) audioGroups.set(groupId, []);
          audioGroups.get(groupId).push({
            groupId,
            name: attrs.NAME || attrs.LANGUAGE || '音轨',
            language: attrs.LANGUAGE || '',
            isDefault: attrs.DEFAULT === 'YES',
            autoselect: attrs.AUTOSELECT === 'YES',
            uri: attrs.URI ? resolveUrl(attrs.URI, baseUrl) : ''
          });
        }
      } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
        isMaster = true;
        pendingStreamInf = parseAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
      } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
        mediaSequence = parseInt(line.split(':')[1], 10) || 0;
      } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
        targetDuration = Math.max(1, parseFloat(line.split(':')[1]) || 6);
      } else if (line.startsWith('#EXT-X-ENDLIST')) {
        isLive = false;
      } else if (line.startsWith('#EXT-X-MAP:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-MAP:'.length));
        if (attrs.URI) {
          const mapUrl = resolveUrl(attrs.URI, baseUrl);
          initMap = {
            url: mapUrl,
            byteRange: attrs.BYTERANGE ? parseByteRange(attrs.BYTERANGE, new Map(), mapUrl) : null
          };
        }
      } else if (line.startsWith('#EXT-X-KEY:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-KEY:'.length));
        const method = (attrs.METHOD || 'NONE').toUpperCase();
        const keyformat = (attrs.KEYFORMAT || '').toLowerCase();
        if (method === 'NONE') {
          currentKey = null;
        } else if (method === 'AES-128' && !keyformat.includes('fairplay') && !keyformat.includes('widevine')) {
          currentKey = {
            method: 'AES-128',
            uri: attrs.URI ? resolveUrl(attrs.URI, baseUrl) : null,
            iv: attrs.IV || null
          };
        } else {
          unsupportedEncryption = method + (keyformat ? ` (${keyformat})` : '');
          currentKey = { method, unsupported: true };
        }
      } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
        pendingByteRangeRaw = line.slice('#EXT-X-BYTERANGE:'.length).trim();
      } else if (line.startsWith('#EXTINF:')) {
        const val = parseFloat(line.slice('#EXTINF:'.length).split(',')[0]);
        pendingDuration = isNaN(val) ? 0 : val;
      } else if (!line.startsWith('#')) {
        const fullUrl = resolveUrl(line, baseUrl);
        if (pendingStreamInf) {
          const bandwidth = parseInt(pendingStreamInf.BANDWIDTH, 10) || 0;
          const resolution = pendingStreamInf.RESOLUTION || '';
          const audioGroupId = pendingStreamInf.AUDIO || '';
          const matchedAudios = audioGroupId ? (audioGroups.get(audioGroupId) || []).filter((a) => a.uri) : [];
          const defaultAudio =
            matchedAudios.find((a) => a.isDefault) ||
            matchedAudios.find((a) => a.autoselect) ||
            matchedAudios[0] ||
            null;

          const baseLabel = resolution
            ? `${SnapUtils.detectResolutionFromText(resolution) || resolution} (${Math.round(bandwidth / 1000)} kbps)`
            : `${Math.round(bandwidth / 1000)} kbps`;
          const label = defaultAudio ? `${baseLabel} + 独立音轨` : baseLabel;

          variants.push({
            url: fullUrl,
            resolution,
            bandwidth,
            codecs: pendingStreamInf.CODECS || '',
            frameRate: pendingStreamInf['FRAME-RATE'] || '',
            audioGroupId,
            audioTrack: defaultAudio,
            audioTracks: matchedAudios,
            label
          });
          pendingStreamInf = null;
        } else {
          const byteRange = pendingByteRangeRaw ? parseByteRange(pendingByteRangeRaw, lastEndByUrl, fullUrl) : null;
          pendingByteRangeRaw = null;
          segments.push({
            index: segIndex,
            seq: mediaSequence + segIndex,
            url: fullUrl,
            duration: pendingDuration,
            byteRange,
            key: currentKey ? { ...currentKey } : null
          });
          totalDuration += pendingDuration;
          pendingDuration = 0;
          segIndex++;
        }
      }
    }

    variants.sort((a, b) => b.bandwidth - a.bandwidth);

    return {
      isMaster,
      isLive: isMaster ? false : isLive,
      targetDuration,
      variants,
      segments,
      initMap,
      totalDuration,
      isFmp4: Boolean(initMap) || segments.some((s) => /\.m4s(\?|$)/i.test(s.url)),
      isEncrypted: segments.some((s) => s.key && s.key.method && s.key.method !== 'NONE'),
      hasByteRange: segments.some((s) => Boolean(s.byteRange)),
      unsupportedEncryption
    };
  };

  async function fetchBytesWithRetry(url, retries, signal, byteRange, referer) {
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const release = referer && global.SnapRefererGuard ? global.SnapRefererGuard.register(url, referer) : null;
      try {
        const headers = {};
        if (byteRange) {
          headers['Range'] = `bytes=${byteRange.start}-${byteRange.end}`;
        }
        const resp = await fetch(url, { credentials: 'include', signal, headers });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        let buf = new Uint8Array(await resp.arrayBuffer());
        if (byteRange && resp.status === 200) {
          // Server ignored Range header and sent full file -> slice exact range safely
          if (byteRange.end + 1 > buf.length) {
            throw new Error(`BYTERANGE 越界 (${byteRange.start}-${byteRange.end} / ${buf.length})`);
          }
          buf = buf.slice(byteRange.start, byteRange.end + 1);
        }
        return buf;
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        lastErr = err;
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
        }
      } finally {
        if (release) release();
      }
    }
    throw lastErr || new Error('分片下载失败');
  }

  async function fetchText(url, signal, referer) {
    const release = referer && global.SnapRefererGuard ? global.SnapRefererGuard.register(url, referer) : null;
    try {
      const resp = await fetch(url, { credentials: 'include', signal });
      if (!resp.ok) throw new Error(`HLS 清单获取失败 (HTTP ${resp.status})`);
      return { text: await resp.text(), finalUrl: resp.url || url };
    } finally {
      if (release) release();
    }
  }

  HlsEngine.inspect = async function (m3u8Url, referer) {
    const { text, finalUrl } = await fetchText(m3u8Url, undefined, referer);
    return HlsEngine.parsePlaylist(text, finalUrl);
  };

  function hexToIv(hexStr) {
    const clean = hexStr.replace(/^0x/i, '').padStart(32, '0');
    const out = new Uint8Array(16);
    for (let i = 0; i < 16; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function seqToIv(seq) {
    const out = new Uint8Array(16);
    const dv = new DataView(out.buffer);
    dv.setUint32(12, seq >>> 0, false);
    return out;
  }

  async function decryptSegmentIfNeeded(seg, data, keyCache, maxRetries, signal, referer, onLog) {
    if (!seg.key || seg.key.method === 'NONE') return data;
    if (seg.key.unsupported || seg.key.method !== 'AES-128') {
      throw new Error(`检测到不受支持的加密方式 (${seg.key.method})，已中止以避免生成损坏文件`);
    }
    if (!seg.key.uri) {
      throw new Error('AES-128 加密流缺少密钥 URI，无法解密');
    }
    let cryptoKey = keyCache.get(seg.key.uri);
    if (!cryptoKey) {
      onLog && onLog('正在获取 AES-128 解密密钥...');
      const rawKey = await fetchBytesWithRetry(seg.key.uri, maxRetries, signal, null, referer);
      if (rawKey.length !== 16) {
        throw new Error(`AES-128 密钥长度异常 (${rawKey.length} 字节)，可能被防盗链或登录拦截`);
      }
      cryptoKey = await crypto.subtle.importKey('raw', rawKey.buffer, { name: 'AES-CBC' }, false, ['decrypt']);
      keyCache.set(seg.key.uri, cryptoKey);
    }
    const iv = seg.key.iv ? hexToIv(seg.key.iv) : seqToIv(seg.seq);
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, cryptoKey, data.buffer);
    return new Uint8Array(decrypted);
  }

  /* Download VOD HLS media playlist concurrently into IndexedDB */
  HlsEngine.downloadMediaPlaylist = async function (options) {
    const {
      taskId,
      url,
      referer = '',
      concurrency = 6,
      maxRetries = 3,
      controller,
      onProgress,
      onLog
    } = options;

    onLog && onLog(`正在解析 HLS 清单: ${url}`);
    let parsed = await HlsEngine.inspect(url, referer);
    let selectedAudioTrack = null;

    if (parsed.isMaster && parsed.variants.length > 0) {
      const best = parsed.variants[0];
      selectedAudioTrack = best.audioTrack || null;
      onLog && onLog(`检测到主播放列表，选择最高画质: ${best.label}`);
      parsed = await HlsEngine.inspect(best.url, referer);
    }

    if (parsed.unsupportedEncryption) {
      throw new Error(
        `检测到不受支持的加密方式 (${parsed.unsupportedEncryption})，无法在浏览器内直接解密，已中止下载以避免生成损坏文件。`
      );
    }

    if (!parsed.segments.length) {
      throw new Error('HLS 清单中未找到可下载的媒体分片');
    }

    const total = parsed.segments.length;
    const keyCache = new Map();
    let totalBytes = 0;

    try {
      if (parsed.initMap) {
        onLog && onLog('正在下载 fMP4 初始化分片...');
        const initBuf = await fetchBytesWithRetry(
          parsed.initMap.url,
          maxRetries,
          controller.abortController.signal,
          parsed.initMap.byteRange,
          referer
        );
        await SnapIdbStore.putChunk(taskId, 0, initBuf);
        totalBytes += initBuf.length;
      }

      let completed = 0;
      let nextIdx = 0;
      const speedSamples = [];
      const startTime = Date.now();

      function reportProgress() {
        const now = Date.now();
        const cutoff = now - 2500;
        while (speedSamples.length && speedSamples[0].t < cutoff) speedSamples.shift();
        let recentBytes = 0;
        for (const s of speedSamples) recentBytes += s.b;
        const spanSec = Math.max(0.25, (now - (speedSamples[0] ? speedSamples[0].t : startTime)) / 1000);
        const speed = recentBytes / spanSec;
        const pct = Math.round((completed / total) * 100);
        onProgress && onProgress({ completed, total, percent: pct, bytes: totalBytes, speed });
      }

      async function worker() {
        while (true) {
          if (controller.aborted) return;
          await controller.waitIfPaused();
          if (controller.aborted) return;

          const idx = nextIdx++;
          if (idx >= total) return;

          const seg = parsed.segments[idx];
          let data = await fetchBytesWithRetry(
            seg.url,
            maxRetries,
            controller.abortController.signal,
            seg.byteRange,
            referer
          );
          data = await decryptSegmentIfNeeded(
            seg,
            data,
            keyCache,
            maxRetries,
            controller.abortController.signal,
            referer,
            onLog
          );

          // Write chunk directly to disk-backed IndexedDB (index + 1 leaves slot 0 for initMap)
          await SnapIdbStore.putChunk(taskId, idx + 1, data);
          completed++;
          totalBytes += data.length;
          speedSamples.push({ t: Date.now(), b: data.length });
          reportProgress();
        }
      }

      const workerCount = Math.min(Math.max(1, concurrency), total);
      onLog &&
        onLog(
          `开始并发下载 ${total} 个分片 (线程: ${workerCount}${parsed.isEncrypted ? ', AES-128解密' : ''}${parsed.hasByteRange ? ', BYTERANGE' : ''}, 写入 IndexedDB 省内存)`
        );
      await Promise.all(Array.from({ length: workerCount }, () => worker()));

      if (controller.aborted) {
        throw new DOMException('用户取消下载', 'AbortError');
      }

      const ext = parsed.isFmp4 ? 'mp4' : 'ts';
      const mime = parsed.isFmp4 ? 'video/mp4' : 'video/mp2t';
      onLog && onLog(`所有分片已写入本地缓存，正在组装文件 (${SnapUtils.formatBytes(totalBytes)})...`);
      const blob = await SnapIdbStore.assembleBlob(taskId, mime);
      return { blob, ext, totalBytes, segmentsCount: total, selectedAudioTrack };
    } catch (err) {
      await SnapIdbStore.deleteTask(taskId);
      throw err;
    }
  };

  /* Continuous Live HLS Rolling Recorder: polls m3u8 sliding window & appends new segments into IDB */
  HlsEngine.recordLive = async function (options) {
    const { taskId, url, referer = '', maxRetries = 3, controller, onProgress, onLog } = options;

    onLog && onLog(`开始直播 HLS 持续录制: ${url}`);
    let mediaUrl = url;
    let firstParsed = await HlsEngine.inspect(mediaUrl, referer);
    if (firstParsed.isMaster && firstParsed.variants.length > 0) {
      mediaUrl = firstParsed.variants[0].url;
      onLog && onLog(`直播主清单自动选择最高画质: ${firstParsed.variants[0].label}`);
      firstParsed = await HlsEngine.inspect(mediaUrl, referer);
    }

    if (firstParsed.unsupportedEncryption) {
      throw new Error(`直播流使用不受支持的加密 (${firstParsed.unsupportedEncryption})，无法录制`);
    }

    const seenKeys = new Set();
    const keyCache = new Map();
    let chunkIndex = 1;
    let totalBytes = 0;
    let totalDuration = 0;
    let initSaved = false;

    try {
      while (!controller.aborted && !controller.stopRequested) {
        await controller.waitIfPaused();
        if (controller.aborted || controller.stopRequested) break;

        let parsed;
        try {
          parsed = await HlsEngine.inspect(mediaUrl, referer);
        } catch (err) {
          if (err.name === 'AbortError' || controller.aborted) break;
          onLog && onLog(`拉取直播清单重试: ${err.message}`);
          await new Promise((r) => setTimeout(r, 2000));
          continue;
        }

        if (parsed.unsupportedEncryption) {
          throw new Error(`直播流加密不受支持: ${parsed.unsupportedEncryption}`);
        }

        if (parsed.initMap && !initSaved) {
          const initBuf = await fetchBytesWithRetry(
            parsed.initMap.url,
            maxRetries,
            controller.abortController.signal,
            parsed.initMap.byteRange,
            referer
          );
          await SnapIdbStore.putChunk(taskId, 0, initBuf);
          totalBytes += initBuf.length;
          initSaved = true;
        }

        let addedInRound = 0;
        for (const seg of parsed.segments) {
          if (controller.aborted || controller.stopRequested) break;
          const segKey = `${seg.seq}|${seg.url}`;
          if (seenKeys.has(segKey)) continue;
          seenKeys.add(segKey);

          let data = await fetchBytesWithRetry(
            seg.url,
            maxRetries,
            controller.abortController.signal,
            seg.byteRange,
            referer
          );
          data = await decryptSegmentIfNeeded(
            seg,
            data,
            keyCache,
            maxRetries,
            controller.abortController.signal,
            referer,
            onLog
          );
          await SnapIdbStore.putChunk(taskId, chunkIndex++, data);
          totalBytes += data.length;
          totalDuration += seg.duration || parsed.targetDuration;
          addedInRound++;

          onProgress &&
            onProgress({
              segments: chunkIndex - 1,
              bytes: totalBytes,
              duration: totalDuration
            });
        }

        if (!parsed.isLive) {
          onLog && onLog('检测到直播流已结束 (#EXT-X-ENDLIST)，自动停止并保存');
          break;
        }

        const waitMs = Math.max(1500, Math.min(5000, Math.round((parsed.targetDuration || 4) * 500)));
        await new Promise((r) => setTimeout(r, addedInRound ? waitMs : Math.max(1500, waitMs)));
      }

      if (controller.aborted) {
        throw new DOMException('用户取消录制', 'AbortError');
      }
      if (chunkIndex === 1) {
        throw new Error('尚未捕获到任何直播分片');
      }

      const ext = firstParsed.isFmp4 ? 'mp4' : 'ts';
      const mime = firstParsed.isFmp4 ? 'video/mp4' : 'video/mp2t';
      const blob = await SnapIdbStore.assembleBlob(taskId, mime);
      return { blob, ext, totalBytes, segmentsCount: chunkIndex - 1, totalDuration };
    } catch (err) {
      await SnapIdbStore.deleteTask(taskId);
      throw err;
    }
  };

  global.SnapHlsEngine = HlsEngine;
})(typeof self !== 'undefined' ? self : window);
