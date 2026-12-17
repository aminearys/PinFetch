const PINFETCH_URL = 'http://127.0.0.1:8787';
const POLL_ALARM = 'pinfetch-poll-searches';
const EXTENSION_VERSION = chrome.runtime.getManifest().version;
const claimedScans = new Set();
const openingScans = new Set();

// One claim and one tab per scan, in the extension and on the server.
// The in-memory set covers a service worker that stays awake. The server
// claim covers a service worker restart: only the claimer may open a tab.
// A stored tab id also blocks a second tab if the worker restarts.
const tabByScan = new Map();

function storedTabId(scanId) {
  return new Promise((resolve) => {
    if (!chrome.storage || !chrome.storage.local) {
      resolve(tabByScan.get(scanId) || null);
      return;
    }
    chrome.storage.local.get([`pinfetchTab:${scanId}`], (result) => {
      if (chrome.runtime.lastError) {
        resolve(tabByScan.get(scanId) || null);
        return;
      }
      const value = result && result[`pinfetchTab:${scanId}`];
      resolve(typeof value === 'number' ? value : tabByScan.get(scanId) || null);
    });
  });
}

function rememberTab(scanId, tabId) {
  if (typeof tabId !== 'number') return;
  tabByScan.set(scanId, tabId);
  try {
    chrome.storage.local.set({ [`pinfetchTab:${scanId}`]: tabId });
  } catch {
    // The in-memory map still blocks a second tab this session.
  }
}

function forgetTab(scanId) {
  tabByScan.delete(scanId);
  try {
    chrome.storage.local.remove([`pinfetchTab:${scanId}`]);
  } catch {
    // Nothing to clean. The claim guard still applies.
  }
}

function tabStillOpen(tabId) {
  return new Promise((resolve) => {
    if (typeof tabId !== 'number') {
      resolve(false);
      return;
    }
    chrome.tabs.get(tabId, (tab) => {
      resolve(!chrome.runtime.lastError && Boolean(tab));
    });
  });
}

function jsonResponse(response) {
  return response
    .json()
    .then((data) => ({ ok: true, data }))
    .catch(() => ({ ok: false, data: null }));
}

async function postJson(path, payload) {
  const response = await fetch(`${PINFETCH_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const result = await jsonResponse(response);
  if (!response.ok) {
    const message = result.data && result.data?.error && result.data.error.message;
    throw new Error(message || `PinFetch returned HTTP ${response.status}.`);
  }
  return result.data;
}

async function getJson(path) {
  const response = await fetch(`${PINFETCH_URL}${path}`);
  const result = await jsonResponse(response);
  if (!response.ok) throw new Error(`PinFetch returned HTTP ${response.status}.`);
  return result.data;
}

async function registerHeartbeat() {
  try {
    const response = await fetch(`${PINFETCH_URL}/api/extension/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: EXTENSION_VERSION }),
    });
    return response.ok;
  } catch {
    // PinFetch may be off. The next alarm or page check tries again.
    return false;
  }
}

function errorText(error) {
  return error instanceof Error && error.message
    ? error.message
    : 'Cannot reach PinFetch. Start the PinFetch app on this computer, then try again.';
}

function searchUrlFor(query, scanId) {
  const params = new URLSearchParams({ q: query, pinfetch: scanId });
  return `https://www.pinterest.com/search/pins/?${params.toString()}`;
}

function pageUrlFor(query, scanId, baseUrl) {
  if (typeof baseUrl === 'string' && baseUrl.trim()) {
    try {
      const parsed = new URL(baseUrl.trim());
      if (/^(?:www\.|[a-z0-9-]+\.)?pinterest\.[a-z]{2,3}(?:\.[a-z]{2})?$/i.test(parsed.hostname)) {
        parsed.searchParams.set('pinfetch', scanId);
        return parsed.href;
      }
    } catch {
      // Fall back to a search URL below.
    }
  }
  return searchUrlFor(query, scanId);
}

async function openBackgroundSearchOnce(query, scanId, baseUrl) {
  if (openingScans.has(scanId)) {
    return { ok: true, duplicate: true };
  }
  openingScans.add(scanId);
  try {
    const existing = await storedTabId(scanId);
    if (existing !== null && (await tabStillOpen(existing))) {
      return { ok: true, duplicate: true, tabId: existing };
    }
    if (existing !== null) forgetTab(scanId);
    return await new Promise((resolve) => {
      // Open the tab in front, not in the background. Opera pauses
      // loading in hidden tabs: the page stops after the first pins
      // and no scroll can wake it. A tab in front loads normally.
      chrome.tabs.create({ url: pageUrlFor(query, scanId, baseUrl), active: true }, (tab) => {
        const lastError = chrome.runtime.lastError;
        if (lastError || !tab) {
          resolve({ ok: false, error: (lastError && lastError.message) || 'Could not open the Pinterest tab.' });
          return;
        }
        rememberTab(scanId, tab.id);
        resolve({ ok: true, tabId: tab.id });
      });
    });
  } finally {
    openingScans.delete(scanId);
  }
}

// Claim a queued scan. Only the claimer opens a tab. Both paths
// (page message and server poll) go through here, so one scan
// can never open two background tabs.
async function claimAndOpen(query, scanId, baseUrl) {
  if (claimedScans.has(scanId) || openingScans.has(scanId)) {
    return { ok: true, duplicate: true };
  }
  const existing = await storedTabId(scanId);
  if (existing !== null && (await tabStillOpen(existing))) {
    claimedScans.add(scanId);
    return { ok: true, duplicate: true, tabId: existing };
  }
  const claim = await postJson(`/api/scans/${encodeURIComponent(scanId)}/claim`, {});
  if (!claim || !claim.claimed) {
    return { ok: true, duplicate: true, scan: claim ? claim.scan : null };
  }
  claimedScans.add(scanId);
  return openBackgroundSearchOnce(query, scanId, baseUrl);
}

async function pollPendingSearches() {
  try {
    const data = await getJson('/api/searches/pending?limit=5');
    const scans = data && Array.isArray(data.scans) ? data.scans : [];
    for (const scan of scans) {
      if (!scan || !scan.id || claimedScans.has(scan.id) || openingScans.has(scan.id)) continue;
      const query = (scan.query || scan.sourceName || '').trim();
      const baseUrl = (scan.canonicalUrl || scan.sourceUrl || '').trim();
      if (!query && !baseUrl) continue;
      await claimAndOpen(query, scan.id, baseUrl);
    }
  } catch {
    // PinFetch may be off. The next alarm tries again.
  }
}

// PinFetch page bridge: send a live heartbeat and reply when it finishes.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'pinfetch:heartbeat-now') return undefined;
  (async () => {
    sendResponse({ ok: await registerHeartbeat() });
  })();
  return true;
});

// Content script: send one batch to the scan session.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'pinfetch:import') return undefined;
  (async () => {
    try {
      const result = await postJson('/api/imports', message.payload);
      sendResponse({ ok: true, result });
    } catch (error) {
      sendResponse({ ok: false, error: errorText(error) });
    }
  })();
  return true;
});

// Content script: report the true end of a collection.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'pinfetch:finish') return undefined;
  (async () => {
    try {
      const result = await postJson(`/api/scans/${encodeURIComponent(message.scanId)}/finish`, {
        status: message.status,
        error: message.error || null,
        stopReason: message.stopReason || undefined,
        debug: Array.isArray(message.debug) ? message.debug.slice(0, 20) : undefined,
      });
      claimedScans.delete(message.scanId);
      forgetTab(message.scanId);
      sendResponse({ ok: true, result });
    } catch (error) {
      sendResponse({ ok: false, error: errorText(error) });
    }
  })();
  return true;
});

// Content script: read the scan status, and pause or resume the scan.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || (message.type !== 'pinfetch:scan-state' && message.type !== 'pinfetch:scan-action')) return undefined;
  const scanId = typeof message.scanId === 'string' ? message.scanId.trim().slice(0, 128) : '';
  if (!scanId) {
    sendResponse({ ok: false, error: 'Missing scan id.' });
    return undefined;
  }
  (async () => {
    try {
      if (message.type === 'pinfetch:scan-state') {
        const scan = await getJson(`/api/scans/${encodeURIComponent(scanId)}`);
        sendResponse({ ok: true, status: scan && scan.status, scan });
        return;
      }
      const action = message.action === 'pause' || message.action === 'resume' ? message.action : '';
      if (!action) {
        sendResponse({ ok: false, error: 'Unknown scan action.' });
        return;
      }
      const scan = await postJson(`/api/scans/${encodeURIComponent(scanId)}/${action}`, {});
      sendResponse({ ok: true, scan });
    } catch (error) {
      sendResponse({ ok: false, error: errorText(error) });
    }
  })();
  return true;
});

// Content script: a hidden tab stalled, or the run is starting in a
// hidden tab. Bring that tab to the front so the page can load.
// The reply says if the switch worked, so the content script can retry.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== 'pinfetch:activate-tab') return undefined;
  (async () => {
    const tabId = sender && sender.tab ? sender.tab.id : null;
    const scanId = typeof message.scanId === 'string' ? message.scanId : '';
    const activate = (id) =>
      new Promise((resolve) => {
        chrome.tabs.update(id, { active: true }, () => resolve(!chrome.runtime.lastError));
      });
    let ok = false;
    if (typeof tabId === 'number' && chrome.tabs && chrome.tabs.update) {
      ok = await activate(tabId);
    }
    if (!ok && scanId && chrome.tabs && chrome.tabs.query) {
      // Fallback: find the search tab that carries this scan id.
      const tabs = await new Promise((resolve) => {
        chrome.tabs.query({ url: '*://*.pinterest.com/*' }, (found) =>
          resolve(chrome.runtime.lastError ? [] : found || []),
        );
      });
      const match = tabs.find((tab) => typeof tab.url === 'string' && tab.url.includes(`pinfetch=${scanId}`));
      if (match && typeof match.id === 'number') ok = await activate(match.id);
    }
    if (ok && sender && sender.tab && typeof sender.tab.windowId === 'number' && chrome.windows && chrome.windows.update) {
      chrome.windows.update(sender.tab.windowId, { focused: true }, () => { void chrome.runtime.lastError; });
    }
    sendResponse({ ok });
  })();
  return true;
});

// PinFetch page: ask the extension to open a background search tab now.
chrome.runtime.onMessageExternal.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'pinfetch:open-search') return undefined;

  const query = typeof message.query === 'string' ? message.query.trim().slice(0, 200) : '';
  const baseUrl = typeof message.url === 'string' ? message.url.trim().slice(0, 2048) : '';
  const scanId = typeof message.scanId === 'string' ? message.scanId.trim().slice(0, 128) : '';
  if ((!query && !baseUrl) || !scanId) {
    sendResponse({ ok: false, error: 'Missing search, board URL, or scan id.' });
    return undefined;
  }

  (async () => {
    try {
      const result = await claimAndOpen(query, scanId, baseUrl);
      sendResponse(result);
    } catch (error) {
      sendResponse({ ok: false, error: errorText(error) });
    }
  })();

  return true;
});

// Clear the stored tab id when the user closes the Pinterest tab.
if (chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener((closedTabId) => {
    for (const [scanId, tabId] of tabByScan.entries()) {
      if (tabId === closedTabId) forgetTab(scanId);
    }
  });
}

// Backup path: poll for queued searches and open them in the background.
function ensurePolling() {
  if (chrome.alarms && chrome.alarms.create) {
    chrome.alarms.create(POLL_ALARM, { delayInMinutes: 0.1, periodInMinutes: 0.5 });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  ensurePolling();
});
chrome.runtime.onStartup.addListener(() => {
  ensurePolling();
});
ensurePolling();
void registerHeartbeat();

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm && alarm.name === POLL_ALARM) {
      void pollPendingSearches();
      void registerHeartbeat();
    }
  });
}

// Service workers sleep. A wake-up message also checks for queued searches.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'pinfetch:poll') return undefined;
  void pollPendingSearches();
  void registerHeartbeat();
  sendResponse({ ok: true });
  return undefined;
});
