(() => {
  const PAGE_SOURCE = 'pinfetch-page';
  const EXTENSION_SOURCE = 'pinfetch-extension';
  const CHECK_TYPE = 'pinfetch:check-extension';
  const RESULT_TYPE = 'pinfetch:extension-check-result';

  function heartbeatNow() {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'pinfetch:heartbeat-now' }, (response) => {
          void chrome.runtime.lastError;
          resolve(response || null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  // Answer the PinFetch page's connection check without a long wait.
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.source !== PAGE_SOURCE || data.type !== CHECK_TYPE) return;
    const requestId = typeof data.requestId === 'string' ? data.requestId.slice(0, 80) : '';
    if (!requestId) return;
    void heartbeatNow().then((response) => {
      window.postMessage(
        {
          source: EXTENSION_SOURCE,
          type: RESULT_TYPE,
          requestId,
          ok: Boolean(response && response.ok),
        },
        window.location.origin,
      );
    });
  });
})();
