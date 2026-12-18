(function () {
  'use strict';

  const fields = ['language', 'theme', 'shellType', 'maxConcurrentTasks', 'hlsConcurrency', 'maxRetries', 'saveSubfolder', 'filenameTemplate', 'minImageWidth'];
  const statusEl = document.getElementById('statusMsg');

  function applyLocale(langPref) {
    SnapI18n.setLocale(langPref);
    SnapI18n.applyDom(document);
    document.title = SnapI18n.t('optTitle');
  }

  function fillForm(s) {
    applyLocale(s.language || 'auto');
    fields.forEach((k) => {
      const el = document.getElementById(k);
      if (el && s[k] !== undefined) el.value = s[k];
    });
    document.getElementById('showBadge').checked = Boolean(s.showBadge);
  }

  async function init() {
    const res = await browser.runtime.sendMessage({ type: 'GET_SETTINGS' });
    fillForm((res && res.settings) || SnapUtils.DEFAULT_SETTINGS);
  }

  document.getElementById('language').addEventListener('change', (e) => {
    applyLocale(e.target.value);
  });

  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const retryVal = parseInt(document.getElementById('maxRetries').value, 10);
    const next = {
      ...SnapUtils.DEFAULT_SETTINGS,
      language: document.getElementById('language').value,
      theme: document.getElementById('theme').value,
      shellType: document.getElementById('shellType').value,
      maxConcurrentTasks: Math.min(8, Math.max(1, parseInt(document.getElementById('maxConcurrentTasks').value, 10) || 3)),
      hlsConcurrency: Math.min(16, Math.max(2, parseInt(document.getElementById('hlsConcurrency').value, 10) || 6)),
      maxRetries: Number.isNaN(retryVal) ? 3 : Math.min(5, Math.max(0, retryVal)),
      saveSubfolder: document.getElementById('saveSubfolder').value.trim(),
      filenameTemplate: document.getElementById('filenameTemplate').value.trim() || '{title}',
      minImageWidth: Math.max(0, parseInt(document.getElementById('minImageWidth').value, 10) || 0),
      showBadge: document.getElementById('showBadge').checked
    };
    applyLocale(next.language);
    await browser.runtime.sendMessage({ type: 'SAVE_SETTINGS', settings: next });
    statusEl.textContent = SnapI18n.t('optSavedMsg');
    setTimeout(() => (statusEl.textContent = ''), 2000);
  });

  document.getElementById('btnReset').addEventListener('click', async () => {
    fillForm(SnapUtils.DEFAULT_SETTINGS);
    await browser.runtime.sendMessage({ type: 'SAVE_SETTINGS', settings: SnapUtils.DEFAULT_SETTINGS });
    statusEl.textContent = SnapI18n.t('optResetMsg');
    setTimeout(() => (statusEl.textContent = ''), 2000);
  });

  init();
})();
