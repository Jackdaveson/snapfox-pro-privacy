/* SnapFox Pro - MV3 Offscreen Document (DOMParser, IndexedDB Blob URL Assembly & Keep-Alive) */
(function () {
  'use strict';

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
      timeline.querySelectorAll('S').forEach((s) => {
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

  function parseDashXml(xmlText, finalUrl) {
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    const mpdEl = doc.querySelector('MPD');
    const isLive = (mpdEl && (mpdEl.getAttribute('type') || '').toLowerCase() === 'dynamic') || false;
    const totalDurationSec = parseIsoDuration(mpdEl && mpdEl.getAttribute('mediaPresentationDuration'));

    const baseUrlNode = doc.querySelector('MPD > BaseURL');
    const rootBase = baseUrlNode ? resolveUrl(baseUrlNode.textContent.trim(), finalUrl) : finalUrl;

    const videos = [];
    const audios = [];

    doc.querySelectorAll('AdaptationSet').forEach((as) => {
      const mimeType = (as.getAttribute('mimeType') || '').toLowerCase();
      const contentType = (as.getAttribute('contentType') || '').toLowerCase();
      const lang = as.getAttribute('lang') || '';
      const asBaseNode = as.querySelector(':scope > BaseURL');
      const asBase = asBaseNode ? resolveUrl(asBaseNode.textContent.trim(), rootBase) : rootBase;
      const asTemplate = as.querySelector(':scope > SegmentTemplate');
      const asDrm = as.querySelectorAll('ContentProtection').length > 0;

      as.querySelectorAll('Representation').forEach((rep) => {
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
        const modeTag = isDrm ? ' [DRM]' : mode === 'segmented' ? ` [${segments.length} segs]` : '';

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
            ? `${height ? (height >= 2100 ? '4K' : height + 'p') : 'Video'} (${Math.round(bandwidth / 1000)} kbps${codecTag})${modeTag}`
            : `Audio${lang ? ' [' + lang + ']' : ''} (${Math.round(bandwidth / 1000)} kbps${codecTag})${modeTag}`
        };

        if (isVideo) videos.push(entry);
        else if (isAudio) audios.push(entry);
      });
    });

    videos.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
    audios.sort((a, b) => b.bandwidth - a.bandwidth);

    return { mpdUrl: finalUrl, isLive, totalDurationSec, videos, audios };
  }

  function base64ToUint8(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  // Keep Service Worker awake while offscreen document is active
  setInterval(() => {
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_KEEPALIVE' }).catch(() => {});
  }, 20000);

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.target !== 'offscreen') return;

    if (msg.type === 'OFFSCREEN_PARSE_DASH_XML') {
      try {
        const data = parseDashXml(msg.xmlText, msg.finalUrl);
        sendResponse({ ok: true, data });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
      return false;
    }

    if (msg.type === 'OFFSCREEN_ASSEMBLE_IDB_BLOB') {
      SnapIdbStore.assembleBlob(msg.taskId, msg.mimeType)
        .then((blob) => {
          const blobUrl = URL.createObjectURL(blob);
          sendResponse({ ok: true, blobUrl, size: blob.size });
        })
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (msg.type === 'OFFSCREEN_CREATE_BLOB_URL') {
      try {
        let blob;
        if (typeof msg.text === 'string') {
          blob = new Blob([msg.text], { type: msg.mimeType || 'text/plain;charset=utf-8' });
        } else if (typeof msg.base64 === 'string') {
          blob = new Blob([base64ToUint8(msg.base64)], { type: msg.mimeType || 'application/octet-stream' });
        } else {
          throw new Error('No payload provided');
        }
        const blobUrl = URL.createObjectURL(blob);
        sendResponse({ ok: true, blobUrl, size: blob.size });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
      return false;
    }

    if (msg.type === 'OFFSCREEN_REVOKE_BLOB_URL') {
      try {
        if (msg.blobUrl) URL.revokeObjectURL(msg.blobUrl);
      } catch (_) {}
      sendResponse({ ok: true });
      return false;
    }
  });
})();
