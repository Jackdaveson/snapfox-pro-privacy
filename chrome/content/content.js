/* SnapFox Pro v2 - Content Script: Frame-Safe DOM Sniffer & Audio-Preserving Live Stream Recorder */
(function () {
  'use strict';

  if (window.__snapchromeLoaded) return;
  window.__snapchromeLoaded = true;

  const activeRecorders = new Map(); // videoIndex -> { recorder, chunks, startedAt, timerId, bytes, audioCtx }
  const isTopFrame = window === window.top;

  function toAbsUrl(raw) {
    if (!raw || raw.startsWith('javascript:') || raw.startsWith('about:')) return '';
    try {
      return new URL(raw, document.baseURI).href;
    } catch (_) {
      return '';
    }
  }

  function guessExt(url, fallback) {
    try {
      const u = new URL(url);
      const last = u.pathname.split('/').pop() || '';
      const dot = last.lastIndexOf('.');
      if (dot > 0) {
        const ext = last.slice(dot + 1).toLowerCase();
        if (/^[a-z0-9]{2,5}$/.test(ext)) return ext;
      }
    } catch (_) {}
    return fallback || '';
  }

  function getSmartImageAlt(img) {
    const candidates = [
      img.getAttribute('alt'),
      img.getAttribute('title'),
      img.getAttribute('aria-label'),
      img.closest('figure')?.querySelector('figcaption')?.textContent
    ];
    for (const c of candidates) {
      if (c && c.trim().length > 1) return c.trim().slice(0, 80);
    }
    return '';
  }

  function scanPageMedia() {
    const items = [];
    const seen = new Set();
    const liveVideos = [];

    function pushItem(obj) {
      if (!obj.url || seen.has(obj.url)) return;
      if (obj.url.startsWith('blob:') && obj.category !== 'live') return;
      seen.add(obj.url);
      items.push(obj);
    }

    // 1. <video> elements & Live recording targets
    const videos = Array.from(document.querySelectorAll('video'));
    videos.forEach((vid, idx) => {
      const w = vid.videoWidth || 0;
      const h = vid.videoHeight || 0;
      const dur = vid.duration;
      const isLive = dur === Infinity || (vid.readyState >= 2 && isNaN(dur));
      const resStr = w && h ? `${w}x${h}` : '';

      if (vid.readyState >= 1 || vid.currentSrc) {
        liveVideos.push({
          index: idx,
          title: document.title || `视频流 #${idx + 1}`,
          frameHost: isTopFrame ? '' : location.hostname,
          resolution: resStr || '实时画面',
          isLive,
          paused: vid.paused,
          duration: isFinite(dur) ? dur : null,
          recording: activeRecorders.has(idx)
        });
      }

      const srcs = new Set();
      if (vid.currentSrc) srcs.add(vid.currentSrc);
      if (vid.src) srcs.add(vid.src);
      vid.querySelectorAll('source').forEach((s) => {
        if (s.src) srcs.add(s.src);
      });

      srcs.forEach((s) => {
        const abs = toAbsUrl(s);
        if (!abs || abs.startsWith('blob:')) return;
        const ext = guessExt(abs, 'mp4');
        pushItem({
          url: abs,
          category: ext === 'm3u8' && isLive ? 'live' : 'video',
          format: ext,
          streamType: ext === 'm3u8' ? 'hls' : ext === 'mpd' ? 'dash' : 'direct',
          resolution: resStr,
          width: w,
          height: h,
          duration: isFinite(dur) ? dur : 0,
          title: document.title || '网页视频'
        });
      });

      if (vid.poster) {
        const posterUrl = toAbsUrl(vid.poster);
        if (posterUrl) {
          pushItem({
            url: posterUrl,
            category: 'image',
            format: guessExt(posterUrl, 'jpg'),
            streamType: 'image',
            alt: (document.title || 'video') + '_封面',
            title: '视频封面'
          });
        }
      }

      vid.querySelectorAll('track').forEach((tr) => {
        const tUrl = toAbsUrl(tr.src);
        if (!tUrl) return;
        pushItem({
          url: tUrl,
          category: 'subtitle',
          format: guessExt(tUrl, 'vtt'),
          streamType: 'subtitle',
          lang: tr.srclang || '',
          title: tr.label || tr.srclang || '网页字幕'
        });
      });
    });

    // 2. <audio> elements
    document.querySelectorAll('audio').forEach((aud) => {
      const srcs = new Set();
      if (aud.currentSrc) srcs.add(aud.currentSrc);
      if (aud.src) srcs.add(aud.src);
      aud.querySelectorAll('source').forEach((s) => {
        if (s.src) srcs.add(s.src);
      });
      srcs.forEach((s) => {
        const abs = toAbsUrl(s);
        if (!abs || abs.startsWith('blob:')) return;
        pushItem({
          url: abs,
          category: 'audio',
          format: guessExt(abs, 'mp3'),
          streamType: 'direct',
          duration: isFinite(aud.duration) ? aud.duration : 0,
          title: aud.title || document.title || '网页音频'
        });
      });
    });

    // 3. <img> elements
    document.querySelectorAll('img').forEach((img) => {
      const candidates = [
        img.currentSrc,
        img.src,
        img.getAttribute('data-src'),
        img.getAttribute('data-original'),
        img.getAttribute('data-lazy-src')
      ];
      let bestUrl = '';
      for (const c of candidates) {
        const abs = toAbsUrl(c);
        if (abs && !abs.startsWith('data:image/gif;base64,R0lGOD')) {
          bestUrl = abs;
          break;
        }
      }
      if (!bestUrl || bestUrl.startsWith('data:')) return;
      const w = img.naturalWidth || img.width || 0;
      const h = img.naturalHeight || img.height || 0;
      const alt = getSmartImageAlt(img);
      pushItem({
        url: bestUrl,
        category: 'image',
        format: guessExt(bestUrl, 'jpg'),
        streamType: 'image',
        width: w,
        height: h,
        resolution: w && h ? `${w}x${h}` : '',
        alt,
        title: alt || document.title || '图片'
      });
    });

    // 4. OpenGraph / Meta covers (top frame only)
    if (isTopFrame) {
      document.querySelectorAll('meta[property="og:image"], meta[name="twitter:image"]').forEach((m) => {
        const abs = toAbsUrl(m.getAttribute('content'));
        if (abs) {
          pushItem({
            url: abs,
            category: 'image',
            format: guessExt(abs, 'jpg'),
            streamType: 'image',
            alt: (document.title || 'page') + '_OG封面',
            title: '页面精选封面'
          });
        }
      });
    }

    // 5. CSS background images on large hero elements
    try {
      const divs = document.querySelectorAll('div, section, header, a, figure');
      const maxCheck = Math.min(divs.length, 250);
      for (let i = 0; i < maxCheck; i++) {
        const el = divs[i];
        const rect = el.getBoundingClientRect();
        if (rect.width < 160 || rect.height < 120) continue;
        const bg = getComputedStyle(el).backgroundImage;
        if (!bg || bg === 'none' || !bg.includes('url(')) continue;
        const match = bg.match(/url\(["']?([^"')]+)["']?\)/);
        if (match && match[1] && !match[1].startsWith('data:')) {
          const abs = toAbsUrl(match[1]);
          if (abs) {
            pushItem({
              url: abs,
              category: 'image',
              format: guessExt(abs, 'jpg'),
              streamType: 'image',
              width: Math.round(rect.width),
              height: Math.round(rect.height),
              resolution: `${Math.round(rect.width)}x${Math.round(rect.height)}`,
              alt: el.getAttribute('aria-label') || '背景大图',
              title: '背景图片'
            });
          }
        }
      }
    } catch (_) {}

    chrome.runtime
      .sendMessage({
        type: 'DOM_SCAN_RESULT',
        pageTitle: document.title || location.hostname,
        pageUrl: location.href,
        items,
        liveVideos
      })
      .catch(() => {});
  }

  // ---------------------------------------------------------
  // Live Stream Recorder with AudioContext Speaker Passthrough
  // (Fixes Firefox mozCaptureStream muting the original <video> element)
  // ---------------------------------------------------------
  function startLiveRecording(videoIndex) {
    const videos = Array.from(document.querySelectorAll('video'));
    const video = videos[videoIndex];
    if (!video) return { ok: false, error: '当前 frame 中未找到对应的视频元素' };
    if (activeRecorders.has(videoIndex)) return { ok: false, error: '该视频正在录制中' };

    const usingMoz = !video.captureStream && typeof video.mozCaptureStream === 'function';
    const captureFn = video.captureStream || video.mozCaptureStream;
    if (!captureFn) {
      return { ok: false, error: '当前页面视频不支持流录制' };
    }

    let audioCtx = null;
    try {
      const stream = captureFn.call(video);

      // In Firefox, mozCaptureStream redirects audio away from speakers; route it back via AudioContext
      if (usingMoz && stream.getAudioTracks && stream.getAudioTracks().length > 0) {
        try {
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          if (AudioCtx) {
            audioCtx = new AudioCtx();
            const source = audioCtx.createMediaStreamSource(stream);
            source.connect(audioCtx.destination);
            if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
          }
        } catch (_) {}
      }

      const mimeTypes = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
      let chosenMime = '';
      for (const m of mimeTypes) {
        if (MediaRecorder.isTypeSupported(m)) {
          chosenMime = m;
          break;
        }
      }

      const recorder = new MediaRecorder(stream, chosenMime ? { mimeType: chosenMime } : undefined);
      const state = {
        recorder,
        chunks: [],
        startedAt: Date.now(),
        bytes: 0,
        timerId: null,
        audioCtx
      };

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          state.chunks.push(ev.data);
          state.bytes += ev.data.size;
        }
      };

      recorder.onstop = () => {
        clearInterval(state.timerId);
        if (state.audioCtx) {
          state.audioCtx.close().catch(() => {});
        }
        activeRecorders.delete(videoIndex);

        const blob = new Blob(state.chunks, { type: chosenMime || 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const safeName = (document.title || 'live_record').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        a.href = url;
        a.download = `${safeName}_${stamp}.webm`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 15000);

        chrome.runtime
          .sendMessage({
            type: 'LIVE_RECORD_STATUS',
            videoIndex,
            recording: false,
            elapsed: Math.floor((Date.now() - state.startedAt) / 1000),
            bytes: blob.size
          })
          .catch(() => {});
      };

      recorder.start(1000);
      state.timerId = setInterval(() => {
        chrome.runtime
          .sendMessage({
            type: 'LIVE_RECORD_STATUS',
            videoIndex,
            recording: true,
            elapsed: Math.floor((Date.now() - state.startedAt) / 1000),
            bytes: state.bytes
          })
          .catch(() => {});
      }, 1000);

      activeRecorders.set(videoIndex, state);
      return { ok: true };
    } catch (err) {
      if (audioCtx) audioCtx.close().catch(() => {});
      return { ok: false, error: '无法录制受跨域保护的视频流: ' + err.message };
    }
  }

  function stopLiveRecording(videoIndex) {
    const state = activeRecorders.get(videoIndex);
    if (!state) return { ok: false, error: '未在录制' };
    try {
      state.recorder.stop();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'SCAN_PAGE_MEDIA') {
      scanPageMedia();
      return false; // Do not race responses across frames
    }
    if (msg.type === 'START_LIVE_RECORD') {
      sendResponse(startLiveRecording(msg.videoIndex));
      return false;
    }
    if (msg.type === 'STOP_LIVE_RECORD') {
      sendResponse(stopLiveRecording(msg.videoIndex));
      return false;
    }
  });

  // On-demand scanning only (triggered via SCAN_PAGE_MEDIA when user opens the panel)
  // Avoids continuous MutationObserver overhead across all pages and iframes.
})();
