/* SnapFox Pro v1.0.0 - Popup / Sidebar Controller (Multi-Language i18n, Multi-Select Concurrent Download & Real-time Speed UI) */
(function () {
  'use strict';

  const t = (key, vars) => SnapI18n.t(key, vars);

  const state = {
    tabId: null,
    activeTab: 'video',
    toolbarTab: null,
    pageTitle: '',
    pageUrl: '',
    items: [],
    liveVideos: [],
    tasks: [],
    logs: [],
    settings: { ...SnapUtils.DEFAULT_SETTINGS },
    searchQuery: '',
    imageFormatFilter: 'all',
    imageMinSize: null,
    selectedIds: {
      video: new Set(),
      audio: new Set(),
      subtitle: new Set(),
      image: new Set()
    },
    expandedCards: new Map(),
    liveRecordStatus: new Map(),
    logOpen: false
  };

  const params = new URLSearchParams(location.search);
  const mode = params.get('mode') || 'popup';
  document.body.classList.add(`mode-${mode}`);

  const els = {
    pageTitle: document.getElementById('pageTitle'),
    subToolbar: document.getElementById('subToolbar'),
    contentArea: document.getElementById('contentArea'),
    logBody: document.getElementById('logBody'),
    logList: document.getElementById('logList'),
    logLatest: document.getElementById('logLatest'),
    logChevron: document.getElementById('logChevron'),
    toastContainer: document.getElementById('toastContainer')
  };

  function toast(msg) {
    const div = document.createElement('div');
    div.className = 'toast';
    div.textContent = msg;
    els.toastContainer.appendChild(div);
    setTimeout(() => div.remove(), 2600);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
  }

  function applyLanguage(langPref) {
    SnapI18n.setLocale(langPref || 'auto');
    SnapI18n.applyDom(document);
  }

  async function copyText(text, okMsg) {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg || t('toastCopied'));
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(okMsg || t('toastCopied'));
    }
  }

  async function getActiveTabId() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs[0]) {
      state.tabId = tabs[0].id;
      if (tabs[0].title && !state.pageTitle) state.pageTitle = tabs[0].title;
      if (tabs[0].url && !state.pageUrl) state.pageUrl = tabs[0].url;
    }
    return state.tabId;
  }

  async function refreshState(isInitial) {
    await getActiveTabId();
    if (!state.tabId) return;
    const res = await chrome.runtime.sendMessage({ type: 'GET_TAB_STATE', tabId: state.tabId });
    if (!res) return;
    state.pageTitle = res.pageTitle || state.pageTitle || t('currentTab');
    state.pageUrl = res.pageUrl || state.pageUrl || '';
    state.items = res.items || [];
    state.liveVideos = res.liveVideos || [];
    state.tasks = res.tasks || [];
    state.logs = res.logs || [];
    if (res.settings) {
      state.settings = res.settings;
      applyTheme(state.settings.theme);
      applyLanguage(state.settings.language);
      if (state.imageMinSize === null) {
        state.imageMinSize = typeof state.settings.minImageWidth === 'number' ? state.settings.minImageWidth : 120;
      }
    }
    renderAll(isInitial);
  }

  function getFilteredItems(category) {
    const q = state.searchQuery.trim().toLowerCase();
    const minPx = state.imageMinSize === null ? 0 : state.imageMinSize;
    return state.items
      .filter((it) => it.category === category)
      .filter((it) => {
        if (!q) return true;
        return (
          (it.title || '').toLowerCase().includes(q) ||
          (it.url || '').toLowerCase().includes(q) ||
          (it.format || '').toLowerCase().includes(q) ||
          (it.alt || '').toLowerCase().includes(q)
        );
      })
      .filter((it) => {
        if (category !== 'image') return true;
        if (state.imageFormatFilter !== 'all' && (it.format || '').toLowerCase() !== state.imageFormatFilter) {
          return false;
        }
        if (minPx > 0 && it.width && it.height) {
          if (Math.max(it.width, it.height) < minPx) return false;
        }
        return true;
      })
      .sort((a, b) => (b.size || 0) - (a.size || 0) || b.updatedAt - a.updatedAt);
  }

  function updateTabCounts() {
    const counts = { video: 0, live: state.liveVideos.length, audio: 0, subtitle: 0, image: 0 };
    for (const it of state.items) {
      if (counts[it.category] !== undefined) counts[it.category]++;
    }
    const activeTasks = state.tasks.filter(
      (tk) => tk.status === 'running' || tk.status === 'paused' || tk.status === 'recording' || tk.status === 'queued'
    ).length;

    document.getElementById('cnt-video').textContent = counts.video;
    document.getElementById('cnt-live').textContent = counts.live;
    document.getElementById('cnt-audio').textContent = counts.audio;
    document.getElementById('cnt-subtitle').textContent = counts.subtitle;
    document.getElementById('cnt-image').textContent = counts.image;
    document.getElementById('cnt-queue').textContent = activeTasks > 0 ? activeTasks : state.tasks.length;
  }

  function renderLogs() {
    if (state.logs.length) {
      const last = state.logs[state.logs.length - 1];
      els.logLatest.textContent = `[${last.time}] ${last.msg}`;
    } else {
      els.logLatest.textContent = t('logReady');
    }
    els.logList.textContent = '';
    for (const entry of state.logs.slice().reverse()) {
      const row = document.createElement('div');
      row.className = `log-row ${entry.level || ''}`;
      row.textContent = `[${entry.time}] ${entry.msg}`;
      els.logList.appendChild(row);
    }
  }

  function updateBatchToolbarCountsInPlace() {
    const tab = state.activeTab;
    if (!['video', 'audio', 'subtitle', 'image'].includes(tab)) return;
    const items = getFilteredItems(tab);
    const selSet = state.selectedIds[tab];
    const selectedCount = items.filter((i) => selSet.has(i.id)).length;
    const allSelected = items.length > 0 && selectedCount === items.length;

    const btnSelAll = document.getElementById('btnBatchSelAll');
    if (btnSelAll) {
      btnSelAll.textContent = allSelected ? t('deselectAll') : t('selectAll', { n: items.length });
      btnSelAll.disabled = items.length === 0;
    }

    const btnBatchDl = document.getElementById('btnBatchDownload');
    if (btnBatchDl) {
      if (tab === 'subtitle') {
        btnBatchDl.textContent = selectedCount > 0 ? t('batchSrtN', { n: selectedCount }) : t('batchSrt');
      } else if (tab === 'image') {
        btnBatchDl.textContent = selectedCount > 0 ? t('batchSeparateN', { n: selectedCount }) : t('batchSeparate');
      } else {
        btnBatchDl.textContent = selectedCount > 0 ? t('batchDownloadN', { n: selectedCount }) : t('batchDownload');
      }
      btnBatchDl.disabled = selectedCount === 0;
    }

    const btnZip = document.getElementById('btnImgZip');
    if (btnZip && tab === 'image') {
      btnZip.textContent = t('packZip', { n: selectedCount || items.length });
      btnZip.disabled = items.length === 0;
    }
  }

  function ensureSubToolbar(force) {
    const tab = state.activeTab;
    if (!force && state.toolbarTab === tab) {
      updateBatchToolbarCountsInPlace();
      return;
    }
    state.toolbarTab = tab;
    els.subToolbar.textContent = '';

    if (tab === 'video' || tab === 'audio' || tab === 'subtitle') {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'input-sm search-input';
      input.placeholder = t('searchPlaceholder');
      input.value = state.searchQuery;
      input.addEventListener('input', (e) => {
        state.searchQuery = e.target.value;
        updateBatchToolbarCountsInPlace();
        renderContent(true);
      });

      const btnSelAll = document.createElement('button');
      btnSelAll.id = 'btnBatchSelAll';
      btnSelAll.className = 'btn btn-sm';
      btnSelAll.addEventListener('click', () => {
        const items = getFilteredItems(tab);
        const selSet = state.selectedIds[tab];
        const allSelected = items.length > 0 && items.every((i) => selSet.has(i.id));
        if (allSelected) items.forEach((i) => selSet.delete(i.id));
        else items.forEach((i) => selSet.add(i.id));
        updateBatchToolbarCountsInPlace();
        renderContent(false);
      });

      const btnBatchDl = document.createElement('button');
      btnBatchDl.id = 'btnBatchDownload';
      btnBatchDl.className = 'btn btn-primary btn-sm';
      btnBatchDl.addEventListener('click', async () => {
        const items = getFilteredItems(tab);
        const selSet = state.selectedIds[tab];
        const selected = items.filter((i) => selSet.has(i.id));
        if (!selected.length) return toast(t('toastSelectFirst'));
        await chrome.runtime.sendMessage({
          type: 'DOWNLOAD_BATCH',
          items: selected,
          pageTitle: state.pageTitle,
          convertToSrt: tab === 'subtitle'
        });
        selSet.clear();
        toast(t('toastBatchQueued', { n: selected.length }));
        switchTab('queue');
      });

      els.subToolbar.append(input, btnSelAll, btnBatchDl);

      if (tab === 'video') {
        const ytdlpBtn = document.createElement('button');
        ytdlpBtn.className = 'btn btn-sm';
        ytdlpBtn.textContent = 'yt-dlp';
        ytdlpBtn.title = t('tipYtDlp');
        ytdlpBtn.addEventListener('click', () => {
          if (!state.pageUrl) return toast(t('toastEmptyUrl'));
          const cmd = SnapUtils.buildYtDlpCommand(state.pageUrl, state.pageUrl, state.settings.shellType);
          copyText(cmd, t('toastCopied'));
        });
        els.subToolbar.appendChild(ytdlpBtn);
      }

      updateBatchToolbarCountsInPlace();
    } else if (tab === 'image') {
      const fmtSel = document.createElement('select');
      fmtSel.className = 'select-sm';
      ['all', 'jpg', 'png', 'webp', 'gif', 'svg', 'avif'].forEach((f) => {
        const opt = document.createElement('option');
        opt.value = f;
        opt.textContent = f === 'all' ? t('allFormats') : f.toUpperCase();
        if (state.imageFormatFilter === f) opt.selected = true;
        fmtSel.appendChild(opt);
      });
      fmtSel.addEventListener('change', (e) => {
        state.imageFormatFilter = e.target.value;
        updateBatchToolbarCountsInPlace();
        renderContent(true);
      });

      const minSel = document.createElement('select');
      minSel.className = 'select-sm';
      const curMin = state.imageMinSize === null ? 0 : state.imageMinSize;
      [
        [0, t('anySize')],
        [120, '≥ 120px'],
        [300, '≥ 300px'],
        [600, '≥ 600px'],
        [1000, '≥ 1000px']
      ].forEach(([val, label]) => {
        const opt = document.createElement('option');
        opt.value = String(val);
        opt.textContent = label;
        if (curMin === val) opt.selected = true;
        minSel.appendChild(opt);
      });
      minSel.addEventListener('change', (e) => {
        state.imageMinSize = parseInt(e.target.value, 10) || 0;
        updateBatchToolbarCountsInPlace();
        renderContent(true);
      });

      const btnSelAll = document.createElement('button');
      btnSelAll.id = 'btnBatchSelAll';
      btnSelAll.className = 'btn btn-sm';
      btnSelAll.addEventListener('click', () => {
        const imgs = getFilteredItems('image');
        const selSet = state.selectedIds.image;
        const allSelected = imgs.length > 0 && imgs.every((i) => selSet.has(i.id));
        if (allSelected) imgs.forEach((i) => selSet.delete(i.id));
        else imgs.forEach((i) => selSet.add(i.id));
        updateBatchToolbarCountsInPlace();
        renderContent(true);
      });

      const btnBatchDl = document.createElement('button');
      btnBatchDl.id = 'btnBatchDownload';
      btnBatchDl.className = 'btn btn-sm';
      btnBatchDl.addEventListener('click', async () => {
        const imgs = getFilteredItems('image');
        const selSet = state.selectedIds.image;
        const selected = imgs.filter((i) => selSet.has(i.id));
        if (!selected.length) return toast(t('toastSelectFirst'));
        await chrome.runtime.sendMessage({
          type: 'DOWNLOAD_BATCH',
          items: selected,
          pageTitle: state.pageTitle
        });
        selSet.clear();
        toast(t('toastBatchQueued', { n: selected.length }));
        switchTab('queue');
      });

      const btnZip = document.createElement('button');
      btnZip.id = 'btnImgZip';
      btnZip.className = 'btn btn-primary btn-sm';
      btnZip.addEventListener('click', async () => {
        const imgs = getFilteredItems('image');
        const selSet = state.selectedIds.image;
        const selected = imgs.filter((i) => selSet.has(i.id));
        const targets = selected.length ? selected : imgs;
        if (!targets.length) return toast(t('toastNoImages'));
        await chrome.runtime.sendMessage({
          type: 'DOWNLOAD_IMAGES_ZIP',
          items: targets,
          pageTitle: state.pageTitle
        });
        toast(t('toastZipQueued', { n: targets.length }));
        switchTab('queue');
      });

      els.subToolbar.append(fmtSel, minSel, btnSelAll, btnBatchDl, btnZip);
      updateBatchToolbarCountsInPlace();
    } else if (tab === 'queue') {
      const btnPauseAll = document.createElement('button');
      btnPauseAll.className = 'btn btn-sm';
      btnPauseAll.textContent = t('pauseAll');
      btnPauseAll.addEventListener('click', () =>
        chrome.runtime.sendMessage({ type: 'BATCH_TASK_ACTION', action: 'pause_all' })
      );

      const btnResumeAll = document.createElement('button');
      btnResumeAll.className = 'btn btn-sm';
      btnResumeAll.textContent = t('resumeAll');
      btnResumeAll.addEventListener('click', () =>
        chrome.runtime.sendMessage({ type: 'BATCH_TASK_ACTION', action: 'resume_all' })
      );

      const btnClearDone = document.createElement('button');
      btnClearDone.className = 'btn btn-sm';
      btnClearDone.textContent = t('clearFinished');
      btnClearDone.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({ type: 'CLEAR_FINISHED_TASKS' });
        refreshState(false);
      });
      els.subToolbar.append(btnPauseAll, btnResumeAll, btnClearDone);
    }
  }

  function renderEmptyState(titleText, descText) {
    els.contentArea.textContent = '';
    const wrap = document.createElement('div');
    wrap.className = 'empty-state';
    const titleEl = document.createElement('div');
    titleEl.className = 'empty-title';
    titleEl.textContent = titleText;
    wrap.appendChild(titleEl);
    wrap.appendChild(document.createTextNode(descText));
    els.contentArea.appendChild(wrap);
  }

  function createPill(text, cls) {
    const s = document.createElement('span');
    s.className = 'pill ' + (cls || '');
    s.textContent = text;
    return s;
  }

  function createSelectCheckbox(category, item, cardEl) {
    const selSet = state.selectedIds[category];
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.className = 'card-check';
    chk.checked = selSet.has(item.id);
    chk.title = t('tipSelectBatch');
    chk.addEventListener('change', () => {
      if (chk.checked) selSet.add(item.id);
      else selSet.delete(item.id);
      cardEl.classList.toggle('selected', chk.checked);
      updateBatchToolbarCountsInPlace();
    });
    return chk;
  }

  function renderVideoTab() {
    els.contentArea.textContent = '';
    const videos = getFilteredItems('video');
    const audios = state.items.filter((i) => i.category === 'audio');

    const hasVideoOnly = videos.some((v) => v.trackHint === 'video-only' || v.streamType === 'dash');
    if (videos.length > 0 && audios.length > 0 && hasVideoOnly) {
      const banner = document.createElement('div');
      banner.className = 'pair-banner';
      const title = document.createElement('div');
      title.className = 'pair-banner-title';
      title.textContent = t('pairBannerTitle');
      const acts = document.createElement('div');
      acts.className = 'card-actions';

      const bestV = videos[0];
      const bestA = audios[0];
      const btnBoth = document.createElement('button');
      btnBoth.className = 'btn btn-primary btn-sm';
      btnBoth.textContent = t('btnBothVA');
      btnBoth.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({ type: 'DOWNLOAD_DIRECT', item: bestV, pageTitle: state.pageTitle + '_video' });
        await chrome.runtime.sendMessage({ type: 'DOWNLOAD_DIRECT', item: bestA, pageTitle: state.pageTitle + '_audio' });
        toast(t('toastBatchQueued', { n: 2 }));
        switchTab('queue');
      });

      const btnFfmpeg = document.createElement('button');
      btnFfmpeg.className = 'btn btn-sm';
      btnFfmpeg.textContent = t('btnCopyFfmpegMerge');
      btnFfmpeg.addEventListener('click', () => {
        const cmd = SnapUtils.buildFfmpegCommand(
          bestV.url,
          bestA.url,
          state.pageTitle,
          bestV.referer,
          state.settings.shellType
        );
        copyText(cmd, t('toastCopied'));
      });

      acts.append(btnBoth, btnFfmpeg);
      banner.append(title, acts);
      els.contentArea.appendChild(banner);
    }

    if (!videos.length) {
      renderEmptyState(t('emptyVideoTitle'), t('emptyVideoDesc'));
      return;
    }

    videos.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'card' + (state.selectedIds.video.has(item.id) ? ' selected' : '');

      const head = document.createElement('div');
      head.className = 'card-head';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'card-title-wrap';
      const chk = createSelectCheckbox('video', item, card);
      const title = document.createElement('div');
      title.className = 'card-title';
      title.textContent = item.title || state.pageTitle;
      title.title = item.url;
      titleWrap.append(chk, title);

      const badges = document.createElement('div');
      badges.className = 'badges';
      if (item.streamType === 'hls') badges.appendChild(createPill('HLS m3u8', 'pill-hls'));
      else if (item.streamType === 'dash') badges.appendChild(createPill('DASH mpd', 'pill-dash'));
      else badges.appendChild(createPill(item.format || 'VIDEO', 'pill-accent'));
      if (item.resolution) badges.appendChild(createPill(item.resolution, 'pill-hd'));
      if (item.trackHint === 'video-only') badges.appendChild(createPill(t('pillVideoOnly'), ''));
      if (item.source === 'iframe') badges.appendChild(createPill('iframe', ''));
      head.append(titleWrap, badges);

      const meta = document.createElement('div');
      meta.className = 'card-meta';
      const metaParts = [];
      if (item.size) metaParts.push(`${t('lblSize')}: ${SnapUtils.formatBytes(item.size)}`);
      if (item.duration) metaParts.push(`${t('lblDuration')}: ${SnapUtils.formatDuration(item.duration)}`);
      metaParts.push(item.source === 'network' ? t('srcNetwork') : item.source === 'iframe' ? t('srcIframe') : t('srcDom'));
      meta.textContent = metaParts.join(' · ');

      const actions = document.createElement('div');
      actions.className = 'card-actions';

      if (item.streamType === 'hls') {
        const btnDl = document.createElement('button');
        btnDl.className = 'btn btn-primary btn-sm';
        btnDl.textContent = t('btnHlsDl');
        btnDl.addEventListener('click', async () => {
          await chrome.runtime.sendMessage({ type: 'DOWNLOAD_HLS', item, pageTitle: state.pageTitle });
          toast(t('toastHlsQueued'));
          switchTab('queue');
        });

        const btnPick = document.createElement('button');
        btnPick.className = 'btn btn-sm';
        btnPick.textContent = t('btnHlsInspect');
        btnPick.addEventListener('click', async () => {
          btnPick.textContent = t('btnInspecting');
          const res = await chrome.runtime.sendMessage({ type: 'INSPECT_HLS', url: item.url, referer: item.referer });
          btnPick.textContent = t('btnHlsInspect');
          if (!res || !res.ok) return toast(res?.error || 'HLS Error');
          state.expandedCards.set(item.id, { type: 'hls', data: res.data });
          renderVideoTab();
        });
        actions.append(btnDl, btnPick);
      } else if (item.streamType === 'dash') {
        const btnInspect = document.createElement('button');
        btnInspect.className = 'btn btn-primary btn-sm';
        btnInspect.textContent = t('btnDashInspect');
        btnInspect.addEventListener('click', async () => {
          btnInspect.textContent = t('btnInspecting');
          const res = await chrome.runtime.sendMessage({ type: 'INSPECT_DASH', url: item.url, referer: item.referer });
          btnInspect.textContent = t('btnDashInspect');
          if (!res || !res.ok) return toast(res?.error || 'DASH Error');
          state.expandedCards.set(item.id, { type: 'dash', data: res.data });
          renderVideoTab();
        });
        actions.appendChild(btnInspect);
      } else {
        const btnDl = document.createElement('button');
        btnDl.className = 'btn btn-primary btn-sm';
        btnDl.textContent = t('btnDownloadNow');
        btnDl.addEventListener('click', async () => {
          await chrome.runtime.sendMessage({ type: 'DOWNLOAD_DIRECT', item, pageTitle: state.pageTitle });
          toast(t('toastDirectQueued'));
          switchTab('queue');
        });
        actions.appendChild(btnDl);
      }

      const btnCopy = document.createElement('button');
      btnCopy.className = 'btn btn-sm';
      btnCopy.textContent = t('btnCopyUrl');
      btnCopy.addEventListener('click', () => copyText(item.url, t('toastCopied')));

      const btnFfmpeg = document.createElement('button');
      btnFfmpeg.className = 'btn btn-sm';
      btnFfmpeg.textContent = 'FFmpeg';
      btnFfmpeg.title = t('tipCopyFfmpeg');
      btnFfmpeg.addEventListener('click', () => {
        const cmd = SnapUtils.buildFfmpegCommand(
          item.url,
          '',
          item.title || state.pageTitle,
          item.referer,
          state.settings.shellType
        );
        copyText(cmd, t('toastCopied'));
      });

      actions.append(btnCopy, btnFfmpeg);
      card.append(head, meta, actions);

      const expanded = state.expandedCards.get(item.id);
      if (expanded) {
        const box = document.createElement('div');
        box.className = 'expand-box';
        if (expanded.type === 'hls') {
          const d = expanded.data;
          if (d.unsupportedEncryption) {
            const w = document.createElement('div');
            w.className = 'warn-box';
            w.textContent = t('warnUnsupportedEnc', { enc: d.unsupportedEncryption });
            box.appendChild(w);
          }
          if (d.isMaster && d.variants.length) {
            d.variants.forEach((v) => {
              const row = document.createElement('div');
              row.className = 'variant-row';
              const lbl = document.createElement('span');
              lbl.textContent = v.label;
              const dl = document.createElement('button');
              dl.className = 'btn btn-primary btn-sm';
              dl.textContent = v.audioTrack ? t('btnDlVariantAudio') : t('btnDlVariant');
              dl.addEventListener('click', async () => {
                await chrome.runtime.sendMessage({
                  type: 'DOWNLOAD_HLS',
                  item,
                  pageTitle: state.pageTitle,
                  overrideUrl: v.url,
                  overrideResolution: SnapUtils.detectResolutionFromText(v.resolution) || v.resolution || 'HLS',
                  overrideAudioTrack: v.audioTrack || null
                });
                toast(t('toastHlsQueued'));
                switchTab('queue');
              });
              row.append(lbl, dl);
              box.appendChild(row);
            });
          } else {
            const info = document.createElement('div');
            info.textContent =
              `${d.segments.length} segs · ${SnapUtils.formatDuration(d.totalDuration)}` +
              (d.isEncrypted ? ' · AES-128' : '') +
              (d.hasByteRange ? ' · BYTERANGE' : '') +
              (d.isLive ? ' · LIVE' : '');
            box.appendChild(info);
            if (d.isLive) {
              const btnRec = document.createElement('button');
              btnRec.className = 'btn btn-primary btn-sm';
              btnRec.textContent = t('btnRecLiveHls');
              btnRec.addEventListener('click', async () => {
                await chrome.runtime.sendMessage({ type: 'RECORD_LIVE_HLS', item, pageTitle: state.pageTitle });
                toast(t('toastHlsQueued'));
                switchTab('queue');
              });
              box.appendChild(btnRec);
            }
          }
        } else if (expanded.type === 'dash') {
          const d = expanded.data;
          const allTracks = [...d.videos.slice(0, 6), ...d.audios.slice(0, 3)];
          if (!allTracks.length) {
            box.textContent = t('dashNoTracks');
          } else {
            allTracks.forEach((tr) => {
              const row = document.createElement('div');
              row.className = 'variant-row';
              const lbl = document.createElement('span');
              lbl.textContent = tr.label;
              row.appendChild(lbl);

              const dl = document.createElement('button');
              dl.className = 'btn btn-primary btn-sm';
              if (tr.isDrm) {
                dl.textContent = t('btnDrmProtected');
                dl.disabled = true;
              } else if (tr.mode === 'direct' && tr.url) {
                dl.textContent = t('btnDirectTrack');
                dl.addEventListener('click', async () => {
                  await chrome.runtime.sendMessage({
                    type: 'DOWNLOAD_DIRECT',
                    item: {
                      ...item,
                      url: tr.url,
                      resolution: tr.resolution,
                      format: tr.mimeType.includes('audio') ? 'm4a' : 'mp4'
                    },
                    pageTitle: state.pageTitle
                  });
                  toast(t('toastDirectQueued'));
                  switchTab('queue');
                });
              } else if (tr.mode === 'segmented') {
                dl.textContent = t('btnSegmentTrack');
                dl.addEventListener('click', async () => {
                  await chrome.runtime.sendMessage({
                    type: 'DOWNLOAD_DASH_TRACK',
                    track: tr,
                    item,
                    pageTitle: state.pageTitle
                  });
                  toast(t('toastDirectQueued'));
                  switchTab('queue');
                });
              } else {
                dl.textContent = t('btnNeedYtDlp');
                dl.disabled = true;
              }
              row.appendChild(dl);
              box.appendChild(row);
            });
          }
        }
        card.appendChild(box);
      }

      els.contentArea.appendChild(card);
    });
  }

  function renderLiveTab() {
    els.contentArea.textContent = '';
    const liveItems = getFilteredItems('live');

    if (!state.liveVideos.length && !liveItems.length) {
      renderEmptyState(t('emptyLiveTitle'), t('emptyLiveDesc'));
      return;
    }

    state.liveVideos.forEach((lv) => {
      const fId = typeof lv.frameId === 'number' ? lv.frameId : 0;
      const key = `${fId}:${lv.index}`;
      const rec = state.liveRecordStatus.get(key) || { recording: lv.recording, elapsed: 0, bytes: 0 };
      const card = document.createElement('div');
      card.className = 'card';

      const head = document.createElement('div');
      head.className = 'card-head';
      const title = document.createElement('div');
      title.className = 'card-title';
      title.textContent = `${t('livePlayerPrefix', { n: lv.index + 1 })} · ${lv.title}`;

      const badges = document.createElement('div');
      badges.className = 'badges';
      badges.appendChild(createPill(lv.isLive ? t('pillLive') : t('pillRealtime'), 'pill-live'));
      if (lv.resolution) badges.appendChild(createPill(lv.resolution, 'pill-hd'));
      if (fId !== 0) badges.appendChild(createPill(`iframe: ${lv.frameHost || fId}`, 'pill-accent'));
      head.append(title, badges);

      const meta = document.createElement('div');
      meta.className = 'card-meta';
      meta.textContent = rec.recording
        ? t('liveRecMetaActive', { dur: SnapUtils.formatDuration(rec.elapsed), bytes: SnapUtils.formatBytes(rec.bytes) })
        : t('liveRecMetaIdle');

      const actions = document.createElement('div');
      actions.className = 'card-actions';

      const btnRec = document.createElement('button');
      btnRec.className = rec.recording ? 'btn btn-danger btn-sm' : 'btn btn-primary btn-sm';
      btnRec.textContent = rec.recording ? t('btnStopRec') : t('btnStartRec');
      btnRec.addEventListener('click', async () => {
        const msgType = rec.recording ? 'STOP_LIVE_RECORD' : 'START_LIVE_RECORD';
        const res = await chrome.tabs
          .sendMessage(state.tabId, { type: msgType, videoIndex: lv.index }, { frameId: fId })
          .catch((e) => ({ ok: false, error: e.message }));
        if (!res || !res.ok) return toast(res?.error || 'Error');
        state.liveRecordStatus.set(key, { recording: !rec.recording, elapsed: 0, bytes: 0 });
        renderLiveTab();
      });

      actions.appendChild(btnRec);
      card.append(head, meta, actions);
      els.contentArea.appendChild(card);
    });

    liveItems.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'card';
      const head = document.createElement('div');
      head.className = 'card-head';
      const title = document.createElement('div');
      title.className = 'card-title';
      title.textContent = item.title || 'Live Stream';
      head.append(title, createPill(item.format.toUpperCase(), 'pill-live'));

      const actions = document.createElement('div');
      actions.className = 'card-actions';

      if (item.streamType === 'hls') {
        const btnLiveHls = document.createElement('button');
        btnLiveHls.className = 'btn btn-primary btn-sm';
        btnLiveHls.textContent = t('btnRecLiveHls');
        btnLiveHls.addEventListener('click', async () => {
          await chrome.runtime.sendMessage({ type: 'RECORD_LIVE_HLS', item, pageTitle: state.pageTitle });
          toast(t('toastHlsQueued'));
          switchTab('queue');
        });
        actions.appendChild(btnLiveHls);
      }

      const btnCopy = document.createElement('button');
      btnCopy.className = 'btn btn-sm';
      btnCopy.textContent = t('btnCopyLiveUrl');
      btnCopy.addEventListener('click', () => copyText(item.url, t('toastCopied')));

      const btnFfmpeg = document.createElement('button');
      btnFfmpeg.className = 'btn btn-sm';
      btnFfmpeg.textContent = t('btnCopyFfmpegRec');
      btnFfmpeg.addEventListener('click', () => {
        const cmd = SnapUtils.buildFfmpegCommand(
          item.url,
          '',
          state.pageTitle + '_live',
          item.referer,
          state.settings.shellType
        );
        copyText(cmd, t('toastCopied'));
      });

      actions.append(btnCopy, btnFfmpeg);
      card.append(head, actions);
      els.contentArea.appendChild(card);
    });
  }

  function renderAudioTab(forceRebuild) {
    const audios = getFilteredItems('audio');
    if (!audios.length) {
      renderEmptyState(t('emptyAudioTitle'), t('emptyAudioDesc'));
      return;
    }

    if (forceRebuild || !els.contentArea.querySelector('.audio-card-item')) {
      els.contentArea.textContent = '';
    }

    const wantedIds = new Set(audios.map((a) => a.id));
    Array.from(els.contentArea.querySelectorAll('.audio-card-item')).forEach((el) => {
      if (!wantedIds.has(el.dataset.itemId)) {
        const audioEl = el.querySelector('audio');
        if (!audioEl || audioEl.paused) el.remove();
      }
    });

    audios.forEach((item) => {
      const existing = els.contentArea.querySelector(`.audio-card-item[data-item-id="${CSS.escape(item.id)}"]`);
      const isSelected = state.selectedIds.audio.has(item.id);
      if (existing) {
        existing.classList.toggle('selected', isSelected);
        const chk = existing.querySelector('.card-check');
        if (chk) chk.checked = isSelected;
        return;
      }

      const card = document.createElement('div');
      card.className = 'card audio-card-item' + (isSelected ? ' selected' : '');
      card.dataset.itemId = item.id;

      const head = document.createElement('div');
      head.className = 'card-head';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'card-title-wrap';
      const chk = createSelectCheckbox('audio', item, card);
      const title = document.createElement('div');
      title.className = 'card-title';
      title.textContent = item.title || state.pageTitle;
      titleWrap.append(chk, title);

      const badges = document.createElement('div');
      badges.className = 'badges';
      badges.appendChild(createPill(item.format || 'AUDIO', 'pill-accent'));
      if (item.size) badges.appendChild(createPill(SnapUtils.formatBytes(item.size), ''));
      head.append(titleWrap, badges);

      const player = document.createElement('audio');
      player.className = 'audio-player';
      player.controls = true;
      player.preload = 'none';
      player.src = item.url;

      const actions = document.createElement('div');
      actions.className = 'card-actions';
      const btnDl = document.createElement('button');
      btnDl.className = 'btn btn-primary btn-sm';
      btnDl.textContent = t('btnDownloadAudio');
      btnDl.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({ type: 'DOWNLOAD_DIRECT', item, pageTitle: state.pageTitle });
        toast(t('toastDirectQueued'));
        switchTab('queue');
      });

      const btnCopy = document.createElement('button');
      btnCopy.className = 'btn btn-sm';
      btnCopy.textContent = t('btnCopyUrl');
      btnCopy.addEventListener('click', () => copyText(item.url, t('toastCopied')));

      actions.append(btnDl, btnCopy);
      card.append(head, player, actions);
      els.contentArea.appendChild(card);
    });
  }

  function renderSubtitleTab() {
    els.contentArea.textContent = '';
    const subs = getFilteredItems('subtitle');
    if (!subs.length) {
      renderEmptyState(t('emptySubTitle'), t('emptySubDesc'));
      return;
    }

    subs.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'card' + (state.selectedIds.subtitle.has(item.id) ? ' selected' : '');

      const head = document.createElement('div');
      head.className = 'card-head';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'card-title-wrap';
      const chk = createSelectCheckbox('subtitle', item, card);
      const title = document.createElement('div');
      title.className = 'card-title';
      title.textContent = item.title || 'Subtitle';
      titleWrap.append(chk, title);

      const badges = document.createElement('div');
      badges.className = 'badges';
      badges.appendChild(createPill(item.format || 'SUB', 'pill-accent'));
      if (item.lang) badges.appendChild(createPill(item.lang, 'pill-hd'));
      head.append(titleWrap, badges);

      const actions = document.createElement('div');
      actions.className = 'card-actions';

      const btnSrt = document.createElement('button');
      btnSrt.className = 'btn btn-primary btn-sm';
      btnSrt.textContent = t('btnSrtDl');
      btnSrt.addEventListener('click', async () => {
        const res = await chrome.runtime.sendMessage({
          type: 'DOWNLOAD_SUBTITLE',
          item,
          pageTitle: state.pageTitle,
          convertToSrt: true
        });
        toast(res && res.ok ? t('toastSrtSaved') : t('toastSubFailed'));
      });

      const btnRaw = document.createElement('button');
      btnRaw.className = 'btn btn-sm';
      btnRaw.textContent = t('btnRawDl');
      btnRaw.addEventListener('click', async () => {
        const res = await chrome.runtime.sendMessage({
          type: 'DOWNLOAD_SUBTITLE',
          item,
          pageTitle: state.pageTitle,
          convertToSrt: false
        });
        toast(res && res.ok ? t('toastRawSaved') : t('toastSubFailed'));
      });

      const btnPrev = document.createElement('button');
      btnPrev.className = 'btn btn-sm';
      btnPrev.textContent = t('btnPreview');
      btnPrev.addEventListener('click', async () => {
        const res = await chrome.runtime.sendMessage({
          type: 'PREVIEW_SUBTITLE',
          url: item.url,
          referer: item.referer
        });
        if (res && res.ok) {
          state.expandedCards.set(item.id, { type: 'sub', data: res.preview });
          renderSubtitleTab();
        } else {
          toast(t('toastPreviewFailed'));
        }
      });

      actions.append(btnSrt, btnRaw, btnPrev);
      card.append(head, actions);

      const expanded = state.expandedCards.get(item.id);
      if (expanded && expanded.type === 'sub') {
        const box = document.createElement('div');
        box.className = 'expand-box';
        const pre = document.createElement('pre');
        pre.className = 'sub-preview';
        pre.textContent = expanded.data;
        box.appendChild(pre);
        card.appendChild(box);
      }

      els.contentArea.appendChild(card);
    });
  }

  function renderImageTab() {
    els.contentArea.textContent = '';
    const imgs = getFilteredItems('image');
    if (!imgs.length) {
      renderEmptyState(t('emptyImgTitle'), t('emptyImgDesc'));
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'image-grid';
    const selSet = state.selectedIds.image;

    imgs.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'img-card' + (selSet.has(item.id) ? ' selected' : '');

      const wrap = document.createElement('div');
      wrap.className = 'img-thumb-wrap';

      const imgEl = document.createElement('img');
      imgEl.className = 'img-thumb';
      imgEl.loading = 'lazy';
      imgEl.src = item.url;
      imgEl.alt = item.alt || item.title || '';

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.className = 'img-check';
      chk.checked = selSet.has(item.id);
      chk.addEventListener('click', (e) => e.stopPropagation());
      chk.addEventListener('change', () => {
        if (chk.checked) selSet.add(item.id);
        else selSet.delete(item.id);
        card.classList.toggle('selected', chk.checked);
        updateBatchToolbarCountsInPlace();
      });

      wrap.append(imgEl, chk);
      if (item.resolution) {
        const tag = document.createElement('span');
        tag.className = 'img-res-tag';
        tag.textContent = item.resolution;
        wrap.appendChild(tag);
      }

      wrap.addEventListener('click', () => {
        chk.checked = !chk.checked;
        chk.dispatchEvent(new Event('change'));
      });

      const foot = document.createElement('div');
      foot.className = 'img-foot';
      const name = document.createElement('span');
      name.className = 'img-name';
      name.textContent = item.alt || item.title || item.format;
      name.title = item.alt || item.url;

      const dlBtn = document.createElement('button');
      dlBtn.className = 'btn btn-sm';
      dlBtn.textContent = '↓';
      dlBtn.title = t('tipDownloadImg');
      dlBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await chrome.runtime.sendMessage({ type: 'DOWNLOAD_DIRECT', item, pageTitle: state.pageTitle });
        toast(t('toastDirectQueued'));
      });

      foot.append(name, dlBtn);
      card.append(wrap, foot);
      grid.appendChild(card);
    });

    els.contentArea.appendChild(grid);
  }

  function renderQueueTab() {
    els.contentArea.textContent = '';

    const folderBar = document.createElement('div');
    folderBar.className = 'save-path-bar';
    const sub = (state.settings && state.settings.saveSubfolder) ? ` / ${state.settings.saveSubfolder}` : '';
    const pathText = document.createElement('span');
    pathText.className = 'save-path-text';
    pathText.textContent = `${t('saveLocationPrefix')}${sub}`;
    pathText.title = pathText.textContent;

    const btnOpenDir = document.createElement('button');
    btnOpenDir.className = 'btn btn-sm';
    btnOpenDir.textContent = t('btnOpenFolder');
    btnOpenDir.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'OPEN_DEFAULT_FOLDER' });
    });

    folderBar.append(pathText, btnOpenDir);
    els.contentArea.appendChild(folderBar);

    if (!state.tasks.length) {
      const wrap = document.createElement('div');
      wrap.className = 'empty-state';
      const titleEl = document.createElement('div');
      titleEl.className = 'empty-title';
      titleEl.textContent = t('emptyQueueTitle');
      wrap.appendChild(titleEl);
      wrap.appendChild(document.createTextNode(t('emptyQueueDesc')));
      els.contentArea.appendChild(wrap);
      return;
    }

    const active = state.tasks.filter((tk) => tk.status === 'running' || tk.status === 'recording');
    const queued = state.tasks.filter((tk) => tk.status === 'queued');
    if (active.length > 0 || queued.length > 0) {
      let totalSpeed = 0;
      let pctSum = 0;
      active.forEach((tk) => {
        totalSpeed += tk.speed || 0;
        pctSum += tk.percent || 0;
      });
      const avgPct = active.length + queued.length > 0 ? Math.round(pctSum / (active.length + queued.length)) : 0;

      const summary = document.createElement('div');
      summary.className = 'queue-summary';

      const topRow = document.createElement('div');
      topRow.className = 'queue-summary-top';
      const leftText = document.createElement('span');
      leftText.textContent =
        t('concurrentSummary', { active: active.length }) +
        (queued.length ? t('queuedSummary', { queued: queued.length }) : '');
      const rightText = document.createElement('span');
      rightText.className = 'speed-highlight';
      rightText.textContent = t('totalSpeedLabel', { speed: SnapUtils.formatSpeed(totalSpeed) });
      topRow.append(leftText, rightText);

      const progRow = document.createElement('div');
      progRow.className = 'progress-row';
      const track = document.createElement('div');
      track.className = 'progress-track';
      const fill = document.createElement('div');
      fill.className = 'progress-fill';
      fill.style.width = `${Math.min(100, Math.max(0, avgPct))}%`;
      track.appendChild(fill);
      const pctLabel = document.createElement('span');
      pctLabel.className = 'progress-pct';
      pctLabel.textContent = `${avgPct}%`;
      progRow.append(track, pctLabel);

      summary.append(topRow, progRow);
      els.contentArea.appendChild(summary);
    }

    state.tasks.forEach((task) => {
      const card = document.createElement('div');
      card.className = 'card';

      const head = document.createElement('div');
      head.className = 'card-head';
      const title = document.createElement('div');
      title.className = 'card-title';
      title.textContent = task.title;

      const statusMap = {
        queued: [t('stQueued'), ''],
        running: [t('stRunning'), 'pill-accent'],
        recording: [t('stRecording'), 'pill-live'],
        paused: [t('stPaused'), 'pill-dash'],
        completed: [t('stCompleted'), 'pill-hd'],
        error: [t('stError'), 'pill-live'],
        cancelled: [t('stCancelled'), '']
      };
      const [stText, stCls] = statusMap[task.status] || [task.status, ''];
      const pctNum = Math.min(100, Math.max(0, task.percent || 0));
      head.append(title, createPill(stText, stCls));

      const progRow = document.createElement('div');
      progRow.className = 'progress-row';
      const track = document.createElement('div');
      track.className = 'progress-track';
      const fill = document.createElement('div');
      fill.className =
        'progress-fill' +
        (task.status === 'completed' ? ' done' : task.status === 'error' ? ' error' : '');
      fill.style.width = `${pctNum}%`;
      track.appendChild(fill);

      const pctLabel = document.createElement('span');
      pctLabel.className = 'progress-pct';
      pctLabel.textContent = task.status === 'recording' ? 'LIVE' : `${pctNum}%`;
      progRow.append(track, pctLabel);

      const metrics = document.createElement('div');
      metrics.className = 'task-metrics';
      if ((task.status === 'running' || task.status === 'recording') && task.speed > 0) {
        const sp = document.createElement('span');
        sp.className = 'metric-speed';
        sp.textContent = SnapUtils.formatSpeed(task.speed);
        metrics.appendChild(sp);
      }
      if (task.detail) {
        const det = document.createElement('span');
        det.textContent = task.detail;
        metrics.appendChild(det);
      }
      if (task.status === 'running' && task.eta) {
        const etaEl = document.createElement('span');
        etaEl.className = 'metric-eta';
        etaEl.textContent = task.eta;
        metrics.appendChild(etaEl);
      }

      const actions = document.createElement('div');
      actions.className = 'card-actions';

      if (task.status === 'recording') {
        const btnStopSave = document.createElement('button');
        btnStopSave.className = 'btn btn-primary btn-sm';
        btnStopSave.textContent = t('btnStopSave');
        btnStopSave.addEventListener('click', () =>
          chrome.runtime.sendMessage({ type: 'TASK_ACTION', taskId: task.id, action: 'stop_and_save' })
        );
        actions.appendChild(btnStopSave);
      } else if (task.kind === 'hls' || task.kind === 'dash' || task.kind === 'zip' || task.kind === 'direct') {
        if (task.status === 'running') {
          const btnPause = document.createElement('button');
          btnPause.className = 'btn btn-sm';
          btnPause.textContent = t('btnPause');
          btnPause.addEventListener('click', () =>
            chrome.runtime.sendMessage({ type: 'TASK_ACTION', taskId: task.id, action: 'pause' })
          );
          actions.appendChild(btnPause);
        } else if (task.status === 'paused') {
          const btnResume = document.createElement('button');
          btnResume.className = 'btn btn-primary btn-sm';
          btnResume.textContent = t('btnResume');
          btnResume.addEventListener('click', () =>
            chrome.runtime.sendMessage({ type: 'TASK_ACTION', taskId: task.id, action: 'resume' })
          );
          actions.appendChild(btnResume);
        }
      }

      if (task.mergeCommand) {
        const btnMerge = document.createElement('button');
        btnMerge.className = 'btn btn-primary btn-sm';
        btnMerge.textContent = t('btnCopyFfmpegMerge');
        btnMerge.addEventListener('click', () => copyText(task.mergeCommand, t('toastCopied')));
        actions.appendChild(btnMerge);
      }

      if (task.status === 'running' || task.status === 'paused' || task.status === 'recording' || task.status === 'queued') {
        const btnCancel = document.createElement('button');
        btnCancel.className = 'btn btn-danger btn-sm';
        btnCancel.textContent = t('btnCancel');
        btnCancel.addEventListener('click', () =>
          chrome.runtime.sendMessage({ type: 'TASK_ACTION', taskId: task.id, action: 'cancel' })
        );
        actions.appendChild(btnCancel);
      } else {
        const btnRemove = document.createElement('button');
        btnRemove.className = 'btn btn-sm';
        btnRemove.textContent = t('btnRemove');
        btnRemove.addEventListener('click', () =>
          chrome.runtime.sendMessage({ type: 'TASK_ACTION', taskId: task.id, action: 'remove' }).then(() => refreshState(false))
        );
        actions.appendChild(btnRemove);
      }

      if (task.status === 'completed' && task.downloadId) {
        const btnShow = document.createElement('button');
        btnShow.className = 'btn btn-primary btn-sm';
        btnShow.textContent = t('btnShowFile');
        btnShow.addEventListener('click', () =>
          chrome.runtime.sendMessage({ type: 'SHOW_DOWNLOAD_FILE', taskId: task.id })
        );
        actions.prepend(btnShow);
      }

      if (task.savePath) {
        const spEl = document.createElement('div');
        spEl.className = 'task-save-path';
        spEl.textContent = `${t('savePathPrefix')}${task.savePath}`;
        spEl.title = task.savePath;
        card.append(head, progRow, metrics, spEl, actions);
      } else {
        card.append(head, progRow, metrics, actions);
      }
      els.contentArea.appendChild(card);
    });
  }

  function renderContent(forceRebuild) {
    switch (state.activeTab) {
      case 'video':
        renderVideoTab();
        break;
      case 'live':
        renderLiveTab();
        break;
      case 'audio':
        renderAudioTab(forceRebuild);
        break;
      case 'subtitle':
        renderSubtitleTab();
        break;
      case 'image':
        renderImageTab();
        break;
      case 'queue':
        renderQueueTab();
        break;
    }
  }

  function renderAll(forceToolbar) {
    els.pageTitle.textContent = state.pageTitle || t('currentTab');
    els.pageTitle.title = state.pageUrl || state.pageTitle;
    updateTabCounts();
    ensureSubToolbar(forceToolbar);
    renderContent(false);
    renderLogs();
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tabName);
    });
    ensureSubToolbar(true);
    renderContent(true);
  }

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('btnScan').addEventListener('click', async () => {
    if (!state.tabId) return;
    await chrome.runtime.sendMessage({ type: 'TRIGGER_DOM_SCAN', tabId: state.tabId });
    toast(t('toastScanTriggered'));
    setTimeout(() => refreshState(false), 400);
  });

  document.getElementById('btnSidebar').addEventListener('click', async () => {
    try {
      const win = await chrome.windows.getCurrent();
      if (chrome.sidePanel && chrome.sidePanel.open && win && win.id) {
        await chrome.sidePanel.open({ windowId: win.id });
        if (mode === 'popup') window.close();
        return;
      }
    } catch (_) {}
    chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html?mode=tab') });
  });

  document.getElementById('btnLang').addEventListener('click', async () => {
    const nextLang = SnapI18n.getLocale() === 'en' ? 'zh_CN' : 'en';
    state.settings.language = nextLang;
    applyLanguage(nextLang);
    await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', settings: state.settings });
    ensureSubToolbar(true);
    renderContent(true);
    renderLogs();
    toast(t('toastLangSwitched'));
  });

  document.getElementById('btnTheme').addEventListener('click', async () => {
    const next = state.settings.theme === 'light' ? 'dark' : 'light';
    state.settings.theme = next;
    applyTheme(next);
    await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', settings: state.settings });
  });

  document.getElementById('btnClear').addEventListener('click', async () => {
    if (!state.tabId) return;
    await chrome.runtime.sendMessage({ type: 'CLEAR_TAB_MEDIA', tabId: state.tabId });
    Object.values(state.selectedIds).forEach((s) => s.clear());
    toast(t('toastCleared'));
    refreshState(false);
  });

  document.getElementById('btnOptions').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  document.getElementById('btnToggleLog').addEventListener('click', () => {
    state.logOpen = !state.logOpen;
    els.logBody.classList.toggle('hidden', !state.logOpen);
    els.logChevron.textContent = state.logOpen ? '▾' : '▴';
  });

  let refreshDebounce = null;
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'MEDIA_UPDATED' && msg.tabId === state.tabId) {
      clearTimeout(refreshDebounce);
      refreshDebounce = setTimeout(() => refreshState(false), 300);
    } else if (msg.type === 'TASK_UPDATED') {
      const idx = state.tasks.findIndex((tk) => tk.id === msg.task.id);
      if (idx >= 0) state.tasks[idx] = msg.task;
      else state.tasks.unshift(msg.task);
      updateTabCounts();
      if (state.activeTab === 'queue') renderQueueTab();
    } else if (msg.type === 'TASKS_CLEARED') {
      refreshState(false);
    } else if (msg.type === 'SETTINGS_UPDATED' && msg.settings) {
      state.settings = msg.settings;
      applyTheme(state.settings.theme);
      applyLanguage(state.settings.language);
      renderAll(true);
    } else if (msg.type === 'LOG_ADDED') {
      state.logs.push(msg.entry);
      if (state.logs.length > 80) state.logs.shift();
      renderLogs();
    } else if (msg.type === 'LIVE_RECORD_STATUS_FWD' && msg.tabId === state.tabId) {
      const key = `${msg.frameId}:${msg.videoIndex}`;
      state.liveRecordStatus.set(key, {
        recording: msg.recording,
        elapsed: msg.elapsed,
        bytes: msg.bytes
      });
      if (state.activeTab === 'live') renderLiveTab();
    }
  });

  if (mode === 'sidebar') {
    chrome.tabs.onActivated.addListener(() => {
      state.pageTitle = '';
      state.pageUrl = '';
      Object.values(state.selectedIds).forEach((s) => s.clear());
      refreshState(true);
    });
    chrome.tabs.onUpdated.addListener((tid, info) => {
      if (tid === state.tabId && info.status === 'complete') refreshState(false);
    });
  }

  applyLanguage('auto');
  refreshState(true).then(() => {
    if (state.tabId) {
      chrome.runtime.sendMessage({ type: 'TRIGGER_DOM_SCAN', tabId: state.tabId }).catch(() => {});
    }
  });
})();
