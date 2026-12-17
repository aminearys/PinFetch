(() => {
  if (window.top !== window.self) return;
  if (document.getElementById('pinfetch-collector-host')) return;

  const ALLOWED_EXT = /\.(?:jpe?g|png|webp)$/i;
  const VIDEO_EXT = /\.mp4$/i;
  const PINFETCH_URL = 'http://127.0.0.1:8787';
  const LIMIT_STORAGE_KEY = 'pinfetchMaxPins';
  const pageParams = new URLSearchParams(location.search);
  const pinfetchParam = pageParams.get('pinfetch') || '';
  // New flow: pinfetch=<scanId>. Old flow: pinfetch=1 (manual scans).
  const SESSION_SCAN_ID = pinfetchParam && pinfetchParam !== '1' ? pinfetchParam.slice(0, 128) : null;
  const AUTO_START = pinfetchParam === '1' || Boolean(SESSION_SCAN_ID);
  const STALE_ROUNDS_BEFORE_STOP = 8;
  const MIN_WAIT_AFTER_SCROLL_MS = 900;
  const SETTLE_QUIET_MS = 1200;
  const MAX_WAIT_AFTER_SCROLL_MS = 45000;
  const SCROLL_SETTLE_POLLS = 4;
  const SCROLL_TICK_MS = 300;
  // A quiet round in the middle of the page does not prove the end.
  // Stop only after this many quiet rounds at the real bottom.
  const QUIET_ROUNDS_BEFORE_STOP = 4;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---------- Floating panel ----------

  const host = document.createElement('div');
  host.id = 'pinfetch-collector-host';
  host.style.all = 'initial';
  host.style.position = 'fixed';
  host.style.right = '20px';
  host.style.bottom = '20px';
  host.style.zIndex = '2147483647';
  const root = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; }
    .wrap {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 10px;
      font-family: "Inter Variable", Inter, "Segoe UI", system-ui, -apple-system, Roboto, sans-serif;
      color: #fff;
    }
    .panel {
      position: relative;
      display: none;
      width: min(310px, calc(100vw - 32px));
      padding: 14px;
      border-radius: 20px;
      background: linear-gradient(160deg, rgba(24, 24, 27, 0.98), rgba(39, 39, 42, 0.96));
      border: 1px solid rgba(255, 255, 255, 0.12);
      box-shadow: 0 22px 50px -18px rgba(0, 0, 0, 0.7), 0 1px 0 rgba(255, 255, 255, 0.08) inset;
      font-size: 12px;
      line-height: 1.5;
      color: #e4e4e7;
      overflow: hidden;
    }
    .panel::before {
      content: "";
      position: absolute;
      inset: 0 0 auto 0;
      height: 3px;
      background: linear-gradient(90deg, #e60023, #fb7185, #fbbf24);
    }
    .panel.show { display: block; animation: pf-rise 0.18s ease-out both; }
    @keyframes pf-rise {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .panel a {
      color: #fecdd3;
      font-weight: 600;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .panel a:hover { color: #fff; }
    .brand-row {
      display: flex;
      align-items: center;
      gap: 9px;
      margin: 2px 0 12px;
    }
    .brand-mark {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 30px;
      height: 30px;
      border-radius: 10px;
      background: linear-gradient(145deg, #e60023, #a30d1f);
      color: #fff;
      font-size: 16px;
      font-weight: 800;
      line-height: 1;
      box-shadow: 0 8px 18px -8px rgba(230, 0, 35, 0.85);
    }
    .brand-copy { display: flex; flex-direction: column; min-width: 0; }
    .brand-copy strong { font-size: 14px; font-weight: 700; letter-spacing: -0.01em; color: #fff; }
    .brand-copy span { font-size: 10.5px; color: #a1a1aa; line-height: 1.3; }
    .state-badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      margin-left: auto;
      padding: 4px 8px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.02em;
      border: 1px solid transparent;
      white-space: nowrap;
    }
    .state-badge::before {
      content: "";
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: currentColor;
    }
    .state-badge[data-state="ready"] {
      color: #6ee7b7;
      background: rgba(16, 185, 129, 0.12);
      border-color: rgba(52, 211, 153, 0.25);
    }
    .state-badge[data-state="running"] {
      color: #fecdd3;
      background: rgba(230, 0, 35, 0.16);
      border-color: rgba(251, 113, 133, 0.3);
    }
    .state-badge[data-state="running"]::before { animation: pf-pulse 1.2s ease-in-out infinite; }
    .state-badge[data-state="paused"] {
      color: #fcd34d;
      background: rgba(245, 158, 11, 0.14);
      border-color: rgba(251, 191, 36, 0.28);
    }
    @keyframes pf-pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.4; transform: scale(0.75); }
    }
    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
    }
    .row label { font-size: 12px; font-weight: 600; color: #f4f4f5; }
    .row input {
      width: 96px;
      padding: 7px 10px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.06);
      color: #fff;
      font-size: 12px;
      font-family: inherit;
      outline: none;
      transition: border-color 120ms ease, box-shadow 120ms ease;
    }
    .row input::placeholder { color: #71717a; }
    .row input:focus {
      border-color: rgba(251, 113, 133, 0.85);
      box-shadow: 0 0 0 3px rgba(230, 0, 35, 0.2);
    }
    .status {
      padding: 10px 11px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.045);
      border: 1px solid rgba(255, 255, 255, 0.08);
      color: #e4e4e7;
      font-size: 12px;
      line-height: 1.55;
      overflow-wrap: anywhere;
    }
    .debug-box {
      margin-top: 10px;
      padding-top: 9px;
      border-top: 1px solid rgba(255, 255, 255, 0.1);
    }
    .debug-box summary {
      cursor: pointer;
      font-size: 10.5px;
      font-weight: 600;
      color: #a1a1aa;
      list-style: none;
      user-select: none;
    }
    .debug-box summary::-webkit-details-marker { display: none; }
    .debug-box summary::before { content: "▸ "; }
    .debug-box[open] summary::before { content: "▾ "; }
    .debug-box summary:hover { color: #e4e4e7; }
    .debug {
      margin-top: 6px;
      font-family: ui-monospace, Consolas, monospace;
      font-size: 10px; line-height: 1.45; color: #a1a1aa;
      white-space: pre-wrap; overflow-wrap: anywhere;
      max-height: 132px; overflow-y: auto;
    }
    button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      min-height: 42px;
      border: 0;
      border-radius: 999px;
      padding: 12px 18px;
      background: linear-gradient(180deg, #e60023, #c50f24);
      color: #fff;
      font-family: inherit;
      font-size: 13.5px;
      font-weight: 700;
      line-height: 1;
      cursor: pointer;
      box-shadow: 0 12px 28px -10px rgba(230, 0, 35, 0.75), 0 1px 0 rgba(255, 255, 255, 0.18) inset;
      transition: filter 120ms ease, transform 120ms ease, background 120ms ease, box-shadow 120ms ease;
    }
    button:hover { filter: brightness(1.06); }
    button:active { transform: scale(0.98); }
    button.secondary {
      background: rgba(39, 39, 42, 0.96);
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 8px 20px -12px rgba(0, 0, 0, 0.7);
    }
    button.secondary:hover { background: rgba(63, 63, 70, 0.98); filter: none; }
    button.secondary.resume {
      background: #fafafa;
      border-color: #fff;
      color: #18181b;
      box-shadow: 0 10px 24px -12px rgba(255, 255, 255, 0.55);
    }
    button.secondary.resume:hover { background: #fff; }
    button:disabled { opacity: 0.55; cursor: default; filter: none; transform: none; }
    .actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
    @media (prefers-reduced-motion: reduce) {
      .panel.show, .state-badge::before { animation: none !important; }
    }
  `;

  const wrap = document.createElement('div');
  wrap.className = 'wrap';

  const panel = document.createElement('div');
  panel.className = 'panel';

  const brandRow = document.createElement('div');
  brandRow.className = 'brand-row';
  const brandMark = document.createElement('span');
  brandMark.className = 'brand-mark';
  brandMark.setAttribute('aria-hidden', 'true');
  brandMark.textContent = 'P';
  const brandCopy = document.createElement('span');
  brandCopy.className = 'brand-copy';
  const brandName = document.createElement('strong');
  brandName.textContent = 'PinFetch';
  const brandSub = document.createElement('span');
  brandSub.textContent = 'Browser collector';
  brandCopy.append(brandName, brandSub);
  const stateBadge = document.createElement('span');
  stateBadge.className = 'state-badge';
  stateBadge.dataset.state = 'ready';
  stateBadge.textContent = 'Ready';
  brandRow.append(brandMark, brandCopy, stateBadge);

  const limitRow = document.createElement('div');
  limitRow.className = 'row';
  const limitLabel = document.createElement('label');
  limitLabel.textContent = 'Max pins';
  const limitInput = document.createElement('input');
  limitInput.type = 'number';
  limitInput.min = '1';
  limitInput.step = '1';
  limitInput.placeholder = 'All';
  limitInput.title = 'Stop after this many pins. Leave blank to collect all pins until there are no more results.';
  limitRow.append(limitLabel, limitInput);

  const status = document.createElement('div');
  status.className = 'status';

  const debugBox = document.createElement('details');
  debugBox.className = 'debug-box';
  debugBox.style.display = 'none';
  const debugSummary = document.createElement('summary');
  debugSummary.textContent = 'Activity log';
  const debugLog = document.createElement('div');
  debugLog.className = 'debug';
  debugLog.title = 'Debug log: why each scroll round counted as growing or empty.';
  debugBox.append(debugSummary, debugLog);

  panel.append(brandRow, limitRow, status, debugBox);

  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Collect pins';

  const pauseButton = document.createElement('button');
  pauseButton.type = 'button';
  pauseButton.className = 'secondary';
  pauseButton.textContent = 'Pause';
  pauseButton.style.display = 'none';

  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(pauseButton, button);

  wrap.append(panel, actions);
  root.append(style, wrap);
  document.documentElement.appendChild(host);

  if (chrome.storage && chrome.storage.local) {
    try {
      chrome.storage.local.get([LIMIT_STORAGE_KEY], (result) => {
        const saved = result && result[LIMIT_STORAGE_KEY];
        if (saved !== undefined && saved !== null && saved !== '') limitInput.value = String(saved);
      });
      limitInput.addEventListener('change', () => {
        chrome.storage.local.set({ [LIMIT_STORAGE_KEY]: limitInput.value.trim() });
      });
    } catch {
      // Saved limits are optional.
    }
  }

  // ---------- State ----------

  let running = false;
  let paused = false;
  let stopRequested = false;
  let stateInFlight = false;
  let actionInFlight = false;
  let scanActionVersion = 0;
  let scanStateTimer = null;
  let collected = new Map();
  let videoPins = new Map();
  let sent = new Set();
  let sessionScanId = SESSION_SCAN_ID;
  let scanId = SESSION_SCAN_ID;
  let sessionFinished = false;
  let addedTotal = 0;
  let duplicatesTotal = 0;
  let serverLimitReached = false;
  let debugLines = [];
  let roundNo = 0;
  let videoSeen = 0;
  let videoCandidates = new Map();
  let checkedPins = new Set();
  let videoProbeRunning = false;
  let videoProbeStats = { checked: 0, found: 0, blocked: 0 };
  let currentLimit = 0;
  let limitHitDuringScroll = false;

  function updateButton() {
    button.textContent = running ? 'Stop collecting' : 'Collect pins';
    pauseButton.style.display = running ? '' : 'none';
    pauseButton.textContent = paused ? 'Resume' : 'Pause';
    pauseButton.classList.toggle('resume', paused);
    pauseButton.disabled = actionInFlight;
    const state = paused ? 'paused' : running ? 'running' : 'ready';
    stateBadge.dataset.state = state;
    stateBadge.textContent = state === 'paused' ? 'Paused' : state === 'running' ? 'Collecting' : 'Ready';
  }

  function linkToScan(id, text) {
    const link = document.createElement('a');
    link.href = `${PINFETCH_URL}/scan/${encodeURIComponent(id)}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = text;
    return link;
  }

  function setStatus(content) {
    panel.classList.add('show');
    status.replaceChildren();
    if (!content) return;
    if (typeof content === 'string') {
      status.textContent = content;
    } else {
      status.appendChild(content);
    }
  }

  function progressText() {
    const count = collected.size.toLocaleString();
    const noun = collected.size === 1 ? 'pin' : 'pins';
    const videos = videoSeen > 0 ? ` (${videoSeen.toLocaleString()} video${videoSeen === 1 ? '' : 's'})` : '';
    return `Collected ${count} ${noun}${videos}… scrolling for more.`;
  }

  function showProgress() {
    const content = document.createElement('div');
    content.append(progressText());
    if (scanId) {
      content.append(' ');
      content.appendChild(linkToScan(scanId, 'Open in PinFetch'));
    }
    setStatus(content);
    renderDebug();
  }

  function showPaused() {
    const content = document.createElement('div');
    content.append('Paused. Click Resume to continue collecting.');
    if (scanId) {
      content.append(' ');
      content.appendChild(linkToScan(scanId, 'Open in PinFetch'));
    }
    setStatus(content);
    renderDebug();
  }

  // Debug log: one line per scroll round in the panel. It shows the wait
  // time, the loading trace, the page error banner, the height and pin
  // growth, and why the round counted as growing or empty. Slow loading
  // that hits the max wait is marked separately from a settled page.
  function renderDebug() {
    debugBox.style.display = debugLines.length > 0 ? '' : 'none';
    debugLog.textContent = debugLines.slice(-8).join('\n');
    debugLog.scrollTop = debugLog.scrollHeight;
  }

  function noteDebug(line) {
    debugLines.push(line);
    if (debugLines.length > 40) debugLines = debugLines.slice(-40);
    renderDebug();
  }

  function secondsText(ms) {
    return `${(ms / 1000).toFixed(1)}s`;
  }

  // ---------- Page helpers ----------

  function pageSourceName() {
    return (document.title || 'Pinterest page').replace(/\s*[|\-–]\s*Pinterest\s*$/i, '').trim().slice(0, 160);
  }

  function pageQuery() {
    const selectors = [
      'input[name="searchBoxInput"]',
      'input[type="search"]',
      'input[placeholder*="Search"]',
      'input[placeholder*="search"]',
      'input[aria-label*="Search"]',
      'input[aria-label*="search"]',
      '[data-test-id="search-input"] input',
    ];
    for (const selector of selectors) {
      const input = document.querySelector(selector);
      if (input && typeof input.value === 'string' && input.value.trim()) return input.value.trim();
    }
    const title = pageSourceName();
    return title && !/^pinterest$/i.test(title) && !/^search\b/i.test(title) ? title : '';
  }

  function cleanAnalyticsParams(url) {
    // Keep q=. Drop pinfetch= and tracking params from the saved source URL.
    url.searchParams.delete('pinfetch');
    for (const key of Array.from(url.searchParams.keys())) {
      if (key.startsWith('utm_')) url.searchParams.delete(key);
    }
    return url;
  }

  function sourceUrlForServer() {
    const url = cleanAnalyticsParams(new URL(location.href));
    if (/\/search\//i.test(url.pathname) && !url.searchParams.get('q')) {
      const query = pageQuery();
      if (query) url.searchParams.set('q', query);
    }
    return url.href;
  }

  function sizeOfUrl(url) {
    const match = url.match(/\/(originals|(\d+)x\d*)\//i);
    if (!match) return 0;
    if (match[1].toLowerCase() === 'originals') return 100000;
    return Number.parseInt(match[2], 10) || 0;
  }

  function isCandidateUrl(url) {
    try {
      const parsed = new URL(url, location.href);
      if (!/(^|\.)pinimg\.com$/i.test(parsed.hostname)) return false;
      if (/_RS\//i.test(parsed.pathname) || /_RS\./i.test(parsed.pathname)) return false;
      if (/_board_thumbnail_/i.test(parsed.pathname)) return false;
      return ALLOWED_EXT.test(parsed.pathname);
    } catch {
      return false;
    }
  }

  function isVideoCandidateUrl(url) {
    try {
      const parsed = new URL(url, location.href);
      if (!/(^|\.)pinimg\.com$/i.test(parsed.hostname)) return false;
      return /\.mp4(?:\?|$)/i.test(parsed.pathname + parsed.search);
    } catch {
      return false;
    }
  }

  function cleanUrl(url) {
    const parsed = new URL(url, location.href);
    parsed.hash = '';
    return parsed.href;
  }

  function originalUrlFor(url) {
    try {
      const parsed = new URL(url);
      if (!/(^|\.)pinimg\.com$/i.test(parsed.hostname)) return null;
      const match = parsed.pathname.match(/^\/(?:originals|\d+x\d*)\/(.+)$/i);
      if (!match) return null;
      parsed.pathname = `/originals/${match[1]}`;
      parsed.search = '';
      parsed.hash = '';
      return parsed.href;
    } catch {
      return null;
    }
  }

  function pickBestImageUrl(img) {
    const candidates = [];
    const add = (value) => {
      if (!value || typeof value !== 'string') return;
      const trimmed = value.trim();
      if (trimmed && isCandidateUrl(trimmed)) candidates.push(cleanUrl(trimmed));
    };

    const srcsetOf = (element) => {
      if (!element || !element.srcset) return;
      for (const part of element.srcset.split(',')) {
        const piece = part.trim().split(/\s+/);
        if (piece[0]) add(piece[0]);
      }
    };

    srcsetOf(img);
    const picture = img.closest('picture');
    if (picture) {
      for (const source of picture.querySelectorAll('source')) srcsetOf(source);
    }
    add(img.currentSrc);
    add(img.src);
    add(img.getAttribute('data-src'));

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => sizeOfUrl(b) - sizeOfUrl(a));
    return candidates[0];
  }

  // Read the pixel dimensions of the image the page loaded.
  // Priority: natural size, then width/height attributes, then the pinimg.com size segment.
  function readDimensions(img, url) {
    let width = 0;
    let height = 0;

    if (img) {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        width = img.naturalWidth;
        height = img.naturalHeight;
      } else {
        const attrW = Number.parseInt(img.getAttribute('width') || '', 10);
        const attrH = Number.parseInt(img.getAttribute('height') || '', 10);
        if (attrW > 0) width = attrW;
        if (attrH > 0) height = attrH;
        if (img.clientWidth > 0 && img.clientHeight > 0) {
          if (width > 0 && !height) height = Math.round((width * img.clientHeight) / img.clientWidth);
          if (height > 0 && !width) width = Math.round((height * img.clientWidth) / img.clientHeight);
        }
      }
    } else if (url) {
      // No image element (rare). Load the file once to read its true size.
      // Async path is handled by measureVisible in absorbNewPins.
      return { width: undefined, height: undefined };
    }

    try {
      const segment = url ? new URL(url).pathname.match(/\/(\d+)x(\d*)\//i) : null;
      if (segment) {
        const segWidth = Number.parseInt(segment[1], 10) || 0;
        const segHeight = segment[2] ? Number.parseInt(segment[2], 10) || 0 : 0;
        if (segWidth > 0 && segHeight > 0) {
          // A 736x900 style segment is the exact size of that variant file.
          // Use it when the loaded image belongs to that variant.
          if (!img || (img.currentSrc && img.currentSrc.includes(`/${segWidth}x${segHeight}/`)) || (!width && !height)) {
            width = segWidth;
            height = segHeight;
          }
        } else if (segWidth > 0 && width && height && img && img.clientWidth > 0) {
          // Width-only segment (e.g. /736x/): the variant width is exact.
          // Scale the height with the rendered aspect ratio.
          const aspect = img.clientHeight > 0 && img.clientWidth > 0 ? img.clientHeight / img.clientWidth : height / width;
          width = segWidth;
          height = Math.round(segWidth * aspect);
        } else if (segWidth > 0 && !width) {
          width = segWidth;
        }
      }
    } catch {
      // Keep the dimensions read from the image element.
    }

    if (width > 0 && height > 0) return { width: Math.round(width), height: Math.round(height) };
    if (width > 0) return { width: Math.round(width), height: undefined };
    if (height > 0) return { width: undefined, height: Math.round(height) };
    return { width: undefined, height: undefined };
  }

  // Fill a missing height from the rendered box when only the width is known.
  function fillFromAspect(item) {
    if (item.width && !item.height && item._aspect) {
      item.height = Math.round(item.width * item._aspect);
    }
    if (item.height && !item.width && item._aspect) {
      item.width = Math.round(item.height / item._aspect);
    }
    delete item._aspect;
  }

  // Load an original-size image once to read its real dimensions.
  function measureImage(url) {
    return new Promise((resolve) => {
      const img = new Image();
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), 6000);
      img.onload = () => {
        clearTimeout(timer);
        finish(img.naturalWidth > 0 && img.naturalHeight > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null);
      };
      img.onerror = () => {
        clearTimeout(timer);
        finish(null);
      };
      img.src = url;
    });
  }

  // For pins sent at original size, measure the original file. If it cannot
  // be loaded, try the visible file. If that file loads, read its true size
  // and keep the original address. The server probes the file too, so a
  // hidden tab never needs to wait for a slow original file.
  async function measureOriginals(items) {
    const jobs = items.filter((item) => item.mediaKind !== 'video' && item.isOriginal && item.thumbnailUrl);
    for (let i = 0; i < jobs.length; i += 6) {
      await Promise.all(
        jobs.slice(i, i + 6).map(async (item) => {
          if (item.width && item.height) return;
          const dimensions = await measureImage(item.imageUrl);
          if (dimensions) {
            item.width = dimensions.width;
            item.height = dimensions.height;
            return;
          }
          const visible = await measureImage(item.thumbnailUrl);
          if (visible) {
            item.width = visible.width;
            item.height = visible.height;
          }
        }),
      );
      if (stopRequested) return;
    }
  }

  // Measure visible files that still have no size. Videos skip this:
  // the server reads video size from the file header instead.
  async function measureMissing(items) {
    const jobs = items.filter((item) => item.mediaKind !== 'video' && (!item.width || !item.height));
    for (let i = 0; i < jobs.length; i += 6) {
      await Promise.all(
        jobs.slice(i, i + 6).map(async (item) => {
          const candidates = [item.thumbnailUrl, item.imageUrl].filter(Boolean);
          const seen = new Set();
          for (const url of candidates) {
            if (seen.has(url)) continue;
            seen.add(url);
            const dimensions = await measureImage(url);
            if (dimensions) {
              item.width = dimensions.width;
              item.height = dimensions.height;
              break;
            }
          }
        }),
      );
      if (stopRequested) return;
    }
  }

  function isVideoPosterUrl(url) {
    try {
      return /\/videos\/thumbnails\//i.test(new URL(url, location.href).pathname);
    } catch {
      return false;
    }
  }

  function pinIdFromHref(href) {
    const match = (href || '').match(/\/pin\/(?:[^/?#]*--)?(\d+)/);
    return match ? match[1] : null;
  }

  function findImageForAnchor(anchor) {
    let img = anchor.querySelector('img');
    if (img) return img;
    let node = anchor.parentElement;
    for (let depth = 0; node && depth < 6; depth += 1, node = node.parentElement) {
      const links = node.querySelectorAll('a[href*="/pin/"]');
      if (links.length > 1) break;
      const found = node.querySelector('img');
      if (found) return found;
    }
    return null;
  }

  function addVideoPin(byPinId, pinId, videoUrl, title, width, height, durationSeconds) {
    const url = cleanUrl(videoUrl);
    if (!isVideoCandidateUrl(url)) return;
    const previous = byPinId.get(pinId);
    if (previous && previous.mediaKind === 'video') {
      const prevArea = (previous.width || 0) * (previous.height || 0);
      const newArea = (width || 0) * (height || 0);
      if (prevArea >= newArea) return;
    }
    byPinId.set(pinId, {
      pinId,
      pinUrl: `https://www.pinterest.com/pin/${pinId}/`,
      imageUrl: url,
      thumbnailUrl: undefined,
      width: width || undefined,
      height: height || undefined,
      format: 'mp4',
      mediaKind: 'video',
      durationSeconds: durationSeconds && Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : undefined,
      title: (title || '').replace(/\s+/g, ' ').trim().slice(0, 300),
      description: '',
      sourceBoard: pageSourceName(),
      isOriginal: true,
      looksLikeVideo: false,
    });
  }

  function addPin(byPinId, pinId, img, label) {
    const visibleUrl = pickBestImageUrl(img);
    if (!visibleUrl) return;
    const existing = byPinId.get(pinId);
    if (existing && existing.mediaKind === 'video') {
      // Keep the poster as the video thumbnail, but keep the video file.
      if (!existing.thumbnailUrl) existing.thumbnailUrl = visibleUrl;
      return;
    }
    // A video pin shows only a still picture on the search page.
    // Mark it, so it is not sent as a picture before its video file is found.
    const looksLikeVideo = isVideoPosterUrl(visibleUrl);

    const originalUrl = originalUrlFor(visibleUrl);
    const imageUrl = originalUrl || visibleUrl;
    const formatMatch = imageUrl.match(ALLOWED_EXT);
    const format = formatMatch ? formatMatch[0].slice(1).toLowerCase() : undefined;

    const title = (img.alt || label || img.getAttribute('aria-label') || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 300);

    // When we switch a sized thumbnail to its original file, the visible image
    // size is not the original size. Leave it empty so the server reads the
    // true size from the original file header before it applies size filters.
    const loadedOriginal =
      originalUrl && img && img.currentSrc && cleanUrl(img.currentSrc) === imageUrl;
    const dimensions =
      originalUrl && !loadedOriginal ? { width: undefined, height: undefined } : readDimensions(img, imageUrl);
    const aspect =
      img && img.clientWidth > 0 && img.clientHeight > 0 ? img.clientHeight / img.clientWidth : undefined;

    const item = {
      pinId,
      pinUrl: `https://www.pinterest.com/pin/${pinId}/`,
      imageUrl,
      thumbnailUrl: visibleUrl === imageUrl ? undefined : visibleUrl,
      width: dimensions.width,
      height: dimensions.height,
      format,
      title,
      description: '',
      sourceBoard: pageSourceName(),
      isOriginal: Boolean(originalUrl),
      mediaKind: 'image',
      looksLikeVideo,
      _aspect: aspect,
    };

    const previous = byPinId.get(pinId);
    if (!previous || sizeOfUrl(imageUrl) > sizeOfUrl(previous.imageUrl)) {
      byPinId.set(pinId, item);
    }
  }

  function videoUrlScore(u) {
    return /720p/i.test(u) ? 5 : /540p/i.test(u) ? 4 : /480p/i.test(u) ? 3 : /360p/i.test(u) ? 2 : 1;
  }

  function urlsFromVideoElement(video) {
    const found = [];
    const add = (value) => {
      if (!value || typeof value !== 'string') return;
      const url = cleanUrl(value);
      if (isVideoCandidateUrl(url) && !found.includes(url)) found.push(url);
    };
    add(video.currentSrc);
    add(video.src);
    for (const source of video.querySelectorAll('source')) add(source.src);
    return found;
  }

  function cardForNode(node) {
    let card = node.closest ? node.closest('a[href*="/pin/"]') : null;
    if (card) return card;
    let parent = node.parentElement;
    for (let depth = 0; parent && depth < 8; depth += 1, parent = parent.parentElement) {
      const links = parent.querySelectorAll('a[href*="/pin/"]');
      if (links.length === 1) return links[0];
      if (links.length > 1) break;
    }
    return null;
  }

  function firesHoverEvents(element) {
    const rect = element.getBoundingClientRect();
    const options = { bubbles: true, cancelable: true, view: window, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
    for (const type of ['mouseover', 'mouseenter', 'mousemove']) {
      try { element.dispatchEvent(new MouseEvent(type, options)); } catch { return; }
    }
  }

  function hoverVideoCards() {
    if (document.hidden || stopRequested) return;
    const viewport = window.innerHeight || 800;
    for (const img of document.querySelectorAll('img[src*="pinimg.com"], img[srcset*="pinimg.com"]')) {
      const src = img.currentSrc || img.src || '';
      if (!src || !isVideoPosterUrl(src)) continue;
      const rect = img.getBoundingClientRect();
      if (rect.bottom < -100 || rect.top > viewport + 400) continue;
      const card = cardForNode(img);
      if (!card) continue;
      if (card.querySelector('video')) continue;
      img.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window }));
      if (typeof card.dispatchEvent === 'function') firesHoverEvents(card);
    }
  }

  // Ask Pinterest for one pin's data, inside this logged-in page.
  // A video pin carries videos.video_list with the MP4 file address.
  // This check runs in small groups in the background. It does not
  // stop the scroll, and it never sends a pin twice as a picture
  // after the video is found: the server upgrades the saved pin.
  function pinDataUrl(pinId) {
    const data = JSON.stringify({
      options: { id: pinId, field_set_key: 'detailed' },
    });
    const params = new URLSearchParams({ data });
    return `https://www.pinterest.com/resource/PinResource/get/?${params.toString()}`;
  }

  function videoFromPinData(pin) {
    if (!pin || typeof pin !== 'object') return null;
    const lists = [];
    if (pin.videos && pin.videos.video_list) lists.push(pin.videos.video_list);
    const pages = pin.story_pin_data && Array.isArray(pin.story_pin_data.pages) ? pin.story_pin_data.pages : [];
    for (const page of pages) {
      const blocks = page && Array.isArray(page.blocks) ? page.blocks : [];
      for (const block of blocks) {
        if (block && block.video && block.video.video_list) lists.push(block.video.video_list);
      }
    }
    let best = null;
    let bestScore = -1;
    for (const list of lists) {
      for (const entry of Object.values(list)) {
        if (!entry || typeof entry.url !== 'string') continue;
        const url = cleanUrl(entry.url);
        if (!isVideoCandidateUrl(url)) continue;
        const score = videoUrlScore(url) * 1000000 + (Number(entry.width) || 0) * (Number(entry.height) || 0);
        if (score > bestScore) {
          bestScore = score;
          best = {
            url,
            width: Number(entry.width) > 0 ? Number(entry.width) : undefined,
            height: Number(entry.height) > 0 ? Number(entry.height) : undefined,
            duration: Number(entry.duration) > 0 ? Number(entry.duration) : undefined,
          };
        }
      }
    }
    return best;
  }

  function posterFromPin(pin) {
    const images = pin && pin.images;
    if (!images || typeof images !== 'object') return undefined;
    const keys = ['orig', '736x', '474x', '236x'];
    for (const key of keys) {
      const entry = images[key];
      if (entry && typeof entry.url === 'string') return cleanUrl(entry.url);
    }
    for (const entry of Object.values(images)) {
      if (entry && typeof entry.url === 'string') return cleanUrl(entry.url);
    }
    return undefined;
  }

  async function fetchPinVideo(pinId, title) {
    const fieldSets = ['detailed', 'unauth_react_main_pin', 'default'];
    for (const fieldSet of fieldSets) {
      let response;
      try {
        response = await fetch(pinDataUrl(pinId, fieldSet), {
          credentials: 'include',
          headers: {
            Accept: 'application/json',
            'X-Pinterest-PWS-Handler': 'www/index.js',
          },
        });
      } catch (error) {
        continue;
      }
      if (!response.ok) continue;
      let data;
      try { data = await response.json(); } catch { continue; }
      const pin = data && data.resource_response && data.resource_response.data;
      const found = videoFromPinData(pin);
      if (!found) continue;
      const isMp4 = /\.mp4(?:\?|$)/i.test(found.url || '');
      if (!isMp4) continue;
      return {
        pinId,
        pinUrl: 'https://www.pinterest.com/pin/' + pinId + '/',
        imageUrl: found.url,
        thumbnailUrl: posterFromPin(pin),
        width: found.width,
        height: found.height,
        format: 'mp4',
        mediaKind: 'video',
        durationSeconds: found.duration && found.duration > 1000 ? found.duration / 1000 : found.duration,
        title: title || (pin && typeof pin.title === 'string' ? pin.title : ''),
        description:
          pin && typeof pin.description === 'string'
            ? pin.description.slice(0, 300)
            : pin && typeof pin.seo_description === 'string'
              ? pin.seo_description.slice(0, 300)
              : '',
        sourceBoard: pageSourceName(),
        isOriginal: true,
        looksLikeVideo: false,
        _fromPinData: true,
      };
    }
    return null;
  }

  async function probeVideosForPins(pins) {
    if (videoProbeRunning || stopRequested || pins.length === 0) return;
    videoProbeRunning = true;
    const queue = pins.filter((pin) => {
      if (checkedPins.has(pin.pinId)) return false;
      const held = collected.get(pin.pinId);
      if (held && /\.mp4(?:\?|$)/i.test(held.imageUrl || '')) {
        checkedPins.add(pin.pinId);
        return false;
      }
      return true;
    });
    for (const pin of queue) checkedPins.add(pin.pinId);
    noteDebug(`Video check: start on ${queue.length} pins`);
    const upgrades = [];
    const report = async () => {
      videoSeen = Math.max(videoSeen, videoProbeStats.found);
      noteDebug(
        `Video check: ${videoProbeStats.checked} checked, ${videoProbeStats.found} videos found, ${videoProbeStats.blocked} blocked`,
      );
      if (upgrades.length > 0) {
        const pending = upgrades.splice(0, upgrades.length);
        try {
          await sendBatch(pending);
          showProgress();
        } catch {
          // The upgrade goes again on the next scroll round.
          for (const item of pending) sent.delete(item.pinId);
        }
      }
    };
    try {
      for (let i = 0; i < queue.length; i += 3) {
        if (stopRequested) break;
        await waitWhilePaused();
        if (stopRequested) break;
        const group = queue.slice(i, i + 3);
        const results = await Promise.allSettled(group.map((pin) => fetchPinVideo(pin.pinId, pin.title)));
        results.forEach((result) => {
          videoProbeStats.checked += 1;
          if (result.status === 'rejected') {
            videoProbeStats.blocked += 1;
            return;
          }
          if (result.value) {
            videoProbeStats.found += 1;
            upgrades.push(result.value);
          }
        });
        await report();
      }
    } finally {
      videoProbeRunning = false;
    }
  }

  function queueVideoProbe() {
    const pins = Array.from(collected.values()).filter(
      (item) => sent.has(item.pinId) && !checkedPins.has(item.pinId),
    );
    if (pins.length > 0) void probeVideosForPins(pins);
  }

  function collectPins() {
    const byPinId = new Map();
    const stats = { pinLinks: 0, images: 0 };

    for (const anchor of document.querySelectorAll('a[href*="/pin/"]')) {
      const pinId = pinIdFromHref(anchor.href);
      if (!pinId) continue;
      stats.pinLinks += 1;
      const img = findImageForAnchor(anchor);
      if (!img) continue;
      addPin(byPinId, pinId, img, anchor.getAttribute('aria-label'));
    }

    // Some Pinterest layouts put the pin link next to the image, not around it.
    for (const img of document.querySelectorAll('img[src*="pinimg.com"], img[srcset*="pinimg.com"]')) {
      stats.images += 1;
      let card = img.closest('a[href*="/pin/"]');
      if (!card) {
        let node = img.parentElement;
        for (let depth = 0; node && depth < 8; depth += 1, node = node.parentElement) {
          const links = node.querySelectorAll('a[href*="/pin/"]');
          if (links.length === 1) {
            card = links[0];
            break;
          }
          if (links.length > 1) break;
        }
      }
      if (!card) continue;
      const pinId = pinIdFromHref(card.href);
      if (!pinId) continue;
      addPin(byPinId, pinId, img, card.getAttribute('aria-label'));
    }

    // A video pin still shows only a picture until the card is hovered.
    // The profile data of the card can also hold the video file address.
    for (const item of Array.from(byPinId.values())) {
      if (!item.looksLikeVideo) continue;
      const card = document.querySelector(`a[href*="/pin/${item.pinId}/"], a[href*="/pin/${item.pinId}?"]`);
      if (!card) continue;
      const blob = card.outerHTML + ' ' + (card.innerHTML || '');
      const urls = [];
      const pattern = new RegExp('https://[^"\'\\s<>)]+?\\.mp4', 'gi');
      for (const match of blob.matchAll(pattern)) {
        const url = cleanUrl(match[0]);
        if (isVideoCandidateUrl(url) && !urls.includes(url)) urls.push(url);
      }
      try {
        const data = JSON.parse(card.getAttribute('data-react-data') || 'null');
        const stack = [data];
        while (stack.length > 0) {
          const node = stack.pop();
          if (!node || typeof node !== 'object') continue;
          for (const value of Object.values(node)) {
            if (typeof value === 'string' && /\.mp4(?:\?|$)/i.test(value)) {
              const url = cleanUrl(value);
              if (isVideoCandidateUrl(url) && !urls.includes(url)) urls.push(url);
            } else if (value && typeof value === 'object') {
              stack.push(value);
            }
          }
        }
      } catch {
        // No profile data on this card. The hover path still works.
      }
      if (urls.length === 0) continue;
      urls.sort((a, b) => videoUrlScore(b) - videoUrlScore(a));
      addVideoPin(byPinId, item.pinId, urls[0], item.title, undefined, undefined, undefined);
      const videoItem = byPinId.get(item.pinId);
      if (videoItem && !videoItem.thumbnailUrl && item.thumbnailUrl) videoItem.thumbnailUrl = item.thumbnailUrl;
      if (videoItem && !videoItem.thumbnailUrl && item.imageUrl) videoItem.thumbnailUrl = item.imageUrl;
    }

    // Video pins: the card shows a poster image and a real <video>.
    for (const video of document.querySelectorAll('video')) {
      let card = video.closest('a[href*="/pin/"]');
      if (!card) {
        let node = video.parentElement;
        for (let depth = 0; node && depth < 8; depth += 1, node = node.parentElement) {
          const links = node.querySelectorAll('a[href*="/pin/"]');
          if (links.length === 1) { card = links[0]; break; }
          if (links.length > 1) break;
        }
      }
      if (!card) continue;
      const pinId = pinIdFromHref(card.href);
      if (!pinId) continue;
      stats.pinLinks += 1;
      const urls = urlsFromVideoElement(video);
      if (urls.length === 0) continue;
      urls.sort((a, b) => videoUrlScore(b) - videoUrlScore(a));
      const best = urls[0];
      const img = findImageForAnchor(card);
      const poster = video.poster || (img ? pickBestImageUrl(img) : null);
      const title = (video.getAttribute('aria-label') || (img && img.alt) || card.getAttribute('aria-label') || '');
      addVideoPin(byPinId, pinId, best, title, video.videoWidth || undefined, video.videoHeight || undefined, video.duration);
      const item = byPinId.get(pinId);
      if (item && item.mediaKind === 'video' && !item.thumbnailUrl && poster && isCandidateUrl(poster)) item.thumbnailUrl = cleanUrl(poster);
    }

    // Some layouts keep the video link in data attributes near the card.

    const all = Array.from(byPinId.values());
    for (let i = 0; i < all.length; i += 1) {
      const v = videoPins.get(all[i].pinId);
      if (v) all[i] = Object.assign({}, v, { thumbnailUrl: v.thumbnailUrl || all[i].thumbnailUrl });
    }
    for (const [pid, v] of videoPins) {
      if (!byPinId.has(pid)) all.push(Object.assign({}, v));
    }
    let videos = 0;
    for (const item of all) if (item.mediaKind === 'video') videos += 1;
    if (videos > 0) videoSeen = videos;
    return { items: all, stats };
  }

  function scrollToBottom() {
    const scroller = document.scrollingElement;
    const height = Math.max(
      document.body ? document.body.scrollHeight : 0,
      document.documentElement ? document.documentElement.scrollHeight : 0,
      scroller ? scroller.scrollHeight : 0,
    );
    // A hidden tab may not load new pins on one jump far beyond the
    // visible area. Move down in steps, then to the real bottom.
    for (const f of [0.7, 0.85, 1]) window.scrollTo(0, Math.floor(height * f));
    if (scroller && typeof scroller.scrollTo === 'function') scroller.scrollTo(0, height);
    if (scroller) scroller.scrollTop = height;
    if (document.documentElement) document.documentElement.scrollTop = height;
    if (document.body) document.body.scrollTop = height;
    window.dispatchEvent(new Event('scroll'));
    return height;
  }

  // Move down by most of one screen. Gradual steps give the lazy
  // loader time at each row. One jump to the bottom often does not.
  function stepScrollDown() {
    const viewport = window.innerHeight || 800;
    const target = pageScrollTop() + Math.floor(viewport * 0.95);
    window.scrollTo(0, target);
    const scroller = document.scrollingElement;
    if (scroller) scroller.scrollTop = target;
    window.dispatchEvent(new Event('scroll'));
  }

  function pageScrollTop() {
    const scroller = document.scrollingElement;
    const fromWindow = typeof window.scrollY === 'number' ? window.scrollY : 0;
    const fromScroller = scroller && typeof scroller.scrollTop === 'number' ? scroller.scrollTop : 0;
    return Math.max(fromWindow, fromScroller);
  }

  function atPageBottom() {
    const height = pageScrollHeight();
    const viewport = window.innerHeight || 0;
    return height > 0 && pageScrollTop() + viewport >= height - 120;
  }

  function notifyBackground(message) {
    try {
      chrome.runtime.sendMessage(message, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // The panel still works. PinFetch may be off.
    }
  }

  function wakeBackground() {
    notifyBackground({ type: 'pinfetch:poll' });
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          void chrome.runtime.lastError;
          resolve(response || null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  async function pollScanState() {
    if (!running || !SESSION_SCAN_ID || stateInFlight || actionInFlight || stopRequested) return;
    stateInFlight = true;
    const version = scanActionVersion;
    try {
      const response = await sendRuntimeMessage({ type: 'pinfetch:scan-state', scanId: SESSION_SCAN_ID });
      // Drop a late reply if the user pressed Pause, Resume, or Stop meanwhile.
      if (!running || stopRequested || actionInFlight || version !== scanActionVersion) return;
      if (!response || !response.ok) return;
      const status = response.status;
      if (status === 'paused') {
        if (!paused) {
          paused = true;
          updateButton();
          showPaused();
        }
      } else if (status === 'running') {
        if (paused) {
          paused = false;
          updateButton();
          showProgress();
        }
      } else if (status === 'stopped') {
        paused = false;
        stopRequested = true;
        updateButton();
      } else if (status === 'completed' || status === 'restricted' || status === 'failed' || status === 'interrupted') {
        paused = false;
        stopRequested = true;
        sessionFinished = true;
        updateButton();
      }
    } finally {
      stateInFlight = false;
    }
  }

  async function waitWhilePaused() {
    if (!paused || stopRequested) return;
    updateButton();
    showPaused();
    while (paused && !stopRequested) await sleep(400);
    if (!stopRequested && running) {
      updateButton();
      showProgress();
    }
  }

  // Ask the background worker to bring this tab to the front.
  // Opera pauses loading in hidden tabs, so a background tab stops
  // after the first pins. This only works if the browser allows it;
  // the reply tells us if the switch worked.
  function activateSelf() {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { type: 'pinfetch:activate-tab', scanId: SESSION_SCAN_ID || undefined },
          (response) => {
            void chrome.runtime.lastError;
            resolve(Boolean(response && response.ok));
          },
        );
      } catch {
        resolve(false);
      }
    });
  }

  // Report the true end. The server marks the session finished here.
  async function finishSession(status, stopReason, error) {
    if (!SESSION_SCAN_ID || sessionFinished) return;
    sessionFinished = true;
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'pinfetch:finish',
        scanId: SESSION_SCAN_ID,
        status,
        stopReason,
        error: error || null,
        debug: debugLines.slice(-12),
      });
      if (response && response.ok && response.result && response.result.id) {
        scanId = response.result.id;
      }
    } catch {
      // PinFetch may be off. The session stays open for a retry.
      sessionFinished = false;
    }
  }

  function readLimit() {
    const raw = limitInput.value.trim();
    if (!raw) return 0;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 1000000) return null;
    return value;
  }

  async function sendBatch(items, extra = {}) {
    const response = await chrome.runtime.sendMessage({
      type: 'pinfetch:import',
      payload: {
        sourceUrl: sourceUrlForServer(),
        sourceName: pageSourceName(),
        items,
        scanId: sessionScanId || undefined,
        complete: extra.complete === true,
      },
    });
    if (!response || !response.ok) {
      throw new Error((response && response.error) || 'Could not send pins to PinFetch.');
    }
    scanId = response.result.scan.id;
    if (sessionScanId && response.result.scan && response.result.scan.id !== sessionScanId) {
      // The server returned a different scan. Trust the session id from the URL.
      scanId = sessionScanId;
    }
    addedTotal += response.result.added;
    duplicatesTotal += response.result.duplicatesSkipped;
    if (response.result.limitReached) serverLimitReached = true;
    if (response.result.terminal) sessionFinished = true;
    for (const item of items) sent.add(item.pinId);
  }

  function isTerminalScanError(error) {
    return Boolean(error && typeof error.message === 'string' && /has finished|does not exist/i.test(error.message));
  }

  async function absorbNewPins(limit, options = {}) {
    const { items } = collectPins();
    let limitHit = false;
    for (const item of items) {
      const held = collected.get(item.pinId);
      if (!held) {
        if (limit && collected.size >= limit) {
          limitHit = true;
          break;
        }
        collected.set(item.pinId, item);
      } else if (!sent.has(item.pinId) && held.mediaKind !== 'video' && held.looksLikeVideo && item.mediaKind === 'video') {
        // A held video-poster pin is now a video. Send the video file.
        collected.set(item.pinId, item);
      }
    }
    const fresh = Array.from(collected.values()).filter((item) => !sent.has(item.pinId));
    if (fresh.length > 0) {
      for (const item of fresh) fillFromAspect(item);
      if (fresh.length > 0) {
        await sendBatch(fresh, { complete: options.complete === true });
      }
    }
    return limitHit;
  }

  async function waitForRemainingVideoChecks() {
    let waited = 0;
    while (videoProbeRunning && !stopRequested && waited < 20000) {
      if (paused) {
        await waitWhilePaused();
        if (stopRequested) return;
      }
      await sleep(300);
      waited += 300;
    }
    if (!videoProbeRunning && !stopRequested) {
      queueVideoProbe();
      waited = 0;
      while (videoProbeRunning && !stopRequested && waited < 20000) {
        if (paused) {
          await waitWhilePaused();
          if (stopRequested) return;
        }
        await sleep(300);
        waited += 300;
      }
    }
  }

  async function waitForFirstPins(timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (stopRequested) return false;
      if (paused) {
        await waitWhilePaused();
        if (stopRequested) return false;
        continue;
      }
      if (collectPins().items.length > 0) return true;
      await sleep(500);
    }
    return false;
  }

  function pageScrollHeight() {
    const scroller = document.scrollingElement;
    return Math.max(
      document.body ? document.body.scrollHeight : 0,
      document.documentElement ? document.documentElement.scrollHeight : 0,
      scroller ? scroller.scrollHeight : 0,
    );
  }

  function pageIsStillLoading() {
    // Loading leaves traces: a spinner, a skeleton list, or a busy progress bar.
    // A hidden tab can delay these, but they still signal real load work.
    const loading = document.querySelector(
      [
        '[aria-busy="true"]',
        '[data-test-id*="loading" i]',
        '[data-test-id*="spinner" i]',
        '[class*="spinner" i]',
        '[class*="skeleton" i]',
        'progress[aria-busy="true"]',
      ].join(', '),
    );
    return Boolean(loading && loading.getClientRects().length > 0);
  }

  function noteErrorActivity() {
    // Error banners pause the end. A retry often brings more pins.
    return document.body && /try again|something went wrong|couldn.t load|could not load/i.test(document.body.innerText || '');
  }

  // Scroll once, then wait for the page to settle. Loading can take a long
  // time in a hidden tab. A round counts as empty only after the page
  // height and the pin count stay still, no loading trace shows, and at
  // least MIN_WAIT_AFTER_SCROLL_MS passed. A slow load can never look like
  // "no more results" within a few quick rounds.
  async function scrollAndWaitForLoad() {
    const heightBefore = pageScrollHeight();
    const pinsBefore = collectPins().items.length;
    let startedAt = Date.now();
    let lastChangeAt = startedAt;
    let lastHeight = heightBefore;
    let lastPins = pinsBefore;
    let settledPolls = 0;
    let lastWiggleAt = 0;

    function result(timedOut) {
      return {
        grew: collectPins().items.length > pinsBefore,
        pageGrew: pageScrollHeight() > heightBefore,
        atBottom: atPageBottom(),
        waitedMs: Date.now() - startedAt,
        loading: pageIsStillLoading(),
        errorBanner: noteErrorActivity(),
        timedOut,
      };
    }

    for (;;) {
      await sleep(SCROLL_TICK_MS);
      if (stopRequested) return result(false);
      if (paused) {
        const pauseStarted = Date.now();
        await waitWhilePaused();
        const pausedFor = Date.now() - pauseStarted;
        if (stopRequested) return result(false);
        startedAt += pausedFor;
        lastChangeAt += pausedFor;
        lastWiggleAt += pausedFor;
        continue;
      }
      const now = Date.now();
      // Move down one screen at a time, with a pause at each step.
      // A hidden tab may ignore one long jump to the bottom.
      if (!atPageBottom()) {
        stepScrollDown();
      } else if (now - lastWiggleAt > 2500) {
        // At the bottom and nothing grew: nudge up a little, then
        // come back down on the next polls. Movement wakes the loader.
        lastWiggleAt = now;
        const top = Math.max(0, pageScrollTop() - 350);
        window.scrollTo(0, top);
        const scroller = document.scrollingElement;
        if (scroller) scroller.scrollTop = top;
        window.dispatchEvent(new Event('scroll'));
      }
      const height = pageScrollHeight();
      const pins = collectPins().items;
      // Send new pins to PinFetch at once, the moment they show on
      // the page. Do not wait for the round to settle first.
      if (pins.some((item) => !collected.has(item.pinId))) {
        try {
          if (await absorbNewPins(currentLimit)) limitHitDuringScroll = true;
          showProgress();
          if (limitHitDuringScroll) return result(false);
        } catch {
          // The batch goes out again on the next tick or at round end.
        }
      }
      if (height !== lastHeight || pins.length !== lastPins) {
        lastChangeAt = now;
        if (height > lastHeight) lastHeight = height;
        lastPins = pins.length;
        settledPolls = 0;
      } else {
        settledPolls += 1;
      }
      const waited = now - startedAt;
      const quietFor = now - lastChangeAt;
      const loading = pageIsStillLoading() || noteErrorActivity();
      if (
        waited >= MIN_WAIT_AFTER_SCROLL_MS &&
        quietFor >= SETTLE_QUIET_MS &&
        settledPolls >= SCROLL_SETTLE_POLLS &&
        !loading
      ) {
        return result(false);
      }
      if (waited >= MAX_WAIT_AFTER_SCROLL_MS) return result(true);
    }
  }
  function finishMessage(reason, limit) {
    const content = document.createElement('div');
    const parts = [];
    if (reason === 'no_results') {
      setStatus('No results found. There are no pins to collect on this page yet.');
      return;
    }
    if (reason === 'limit' || serverLimitReached) {
      parts.push(
        serverLimitReached
          ? `Reached the image limit in PinFetch Settings. ${addedTotal} new pin${addedTotal === 1 ? '' : 's'} added.`
          : `Stopped at your limit of ${limit} pins. ${addedTotal} new pin${addedTotal === 1 ? '' : 's'} added.`,
      );
    } else if (reason === 'stopped') {
      parts.push(`Stopped. ${addedTotal} new pin${addedTotal === 1 ? '' : 's'} added.`);
    } else if (reason === 'login') {
      parts.push('Pinterest asked to log in or verify this session. Log in, then run the search again.');
    } else {
      parts.push(
        `Finished. No more pins to load. ${addedTotal} new pin${addedTotal === 1 ? '' : 's'} added${
          duplicatesTotal > 0 ? `, ${duplicatesTotal} already collected` : ''
        }.`,
      );
    }
    if (collected.size > 0) parts.push(` ${collected.size} pin${collected.size === 1 ? '' : 's'} seen in total.`);
    content.append(parts.join(''));
    if (scanId) {
      content.append(' ');
      content.appendChild(linkToScan(scanId, 'Open in PinFetch'));
    }
    setStatus(content);
    renderDebug();
  }

  async function finishForReason(reason, limit) {
    if ((reason === 'no_more' || reason === 'limit') && !stopRequested) {
    }
    finishMessage(reason, limit);
    if (!SESSION_SCAN_ID) return;
    if (reason === 'no_results') {
      await finishSession('completed', 'no_new_results', null);
    } else if (reason === 'login') {
      await finishSession('restricted', 'login_required', 'Pinterest asked to log in or verify this session.');
    } else if (reason === 'stopped') {
      await finishSession('stopped', 'stopped', null);
    } else if (reason === 'limit') {
      await finishSession('completed', 'limit_reached', null);
    } else if (reason === 'error') {
      await finishSession('failed', 'extension_error', 'The browser collector stopped with an error.');
    } else {
      await finishSession('completed', 'no_new_results', null);
    }
  }

  async function runCollector() {
    if (running) return;
    const limit = readLimit();
    if (limit === null) {
      setStatus('Max pins must be a whole number from 1 to 1,000,000, or blank to collect all.');
      if (SESSION_SCAN_ID) await finishSession('failed', 'extension_error', 'Max pins is invalid.');
      return;
    }

    running = true;
    paused = false;
    stopRequested = false;
    stateInFlight = false;
    actionInFlight = false;
    scanActionVersion += 1;
    currentLimit = limit || 0;
    limitHitDuringScroll = false;
    collected = new Map();
    sent = new Set();
    scanId = sessionScanId;
    addedTotal = 0;
    duplicatesTotal = 0;
    serverLimitReached = false;
    debugLines = [];
    roundNo = 0;
    videoSeen = 0;
    renderDebug();
    updateButton();
    if (scanStateTimer) clearInterval(scanStateTimer);
    scanStateTimer = setInterval(() => {
      void pollScanState();
    }, 1200);
    wakeBackground();
    setStatus(AUTO_START ? 'Searching Pinterest. Scrolling and collecting pins…' : 'Reading this page…');

    try {
      if (/\/(login|signup)\b/i.test(location.pathname)) {
        await finishForReason('login', limit);
        return;
      }

      const hasPins = await waitForFirstPins(20000);
      if (stopRequested) {
        await finishForReason('stopped', limit);
        return;
      }
      if (!hasPins) {
        await finishForReason('no_results', limit);
        return;
      }

      let limitHit = await absorbNewPins(limit);
      showProgress();
      queueVideoProbe();
      await sleep(900);
      limitHit = (await absorbNewPins(limit)) || limitHit;
      showProgress();
      // The tab opened in the background. Bring it to the front now:
      // Opera pauses loading in hidden tabs, so scrolling here would
      // stop after the first pins.
      if (document.hidden) {
        const switched = await activateSelf();
        noteDebug(
          switched
            ? 'Opened the Pinterest tab in front so loading can continue'
            : 'Pinterest tab is hidden. Open it yourself so loading can continue',
        );
        if (switched) await sleep(1500);
      }
      if (!limitHit && limit && collected.size >= limit) limitHit = true;

      let staleRounds = 0;
      let activations = 0;
      let finalReason = 'no_more';

      while (!stopRequested && !limitHit && !serverLimitReached && !sessionFinished) {
        limitHitDuringScroll = false;
        await waitWhilePaused();
        if (stopRequested) break;
        const wait = await scrollAndWaitForLoad();
        if (stopRequested) break;
        await waitWhilePaused();
        if (stopRequested) break;
        if (/\/(login|signup)\b/i.test(location.pathname)) {
          finalReason = 'login';
          break;
        }
        const freshSeen = collectPins().items;
        // Count only pins that are not collected yet. The total pin count
        // on the page is always > 0 after the first round, so using it
        // would reset the stale counter forever and never stop.
        const freshCount = freshSeen.filter((item) => !collected.has(item.pinId)).length;
        limitHit = (await absorbNewPins(limit)) || limitHitDuringScroll;
        showProgress();
        queueVideoProbe();
        await sleep(700);
        limitHit = (await absorbNewPins(limit)) || limitHit;
        showProgress();
        if (limitHit || (limit && collected.size >= limit)) {
          finalReason = 'limit';
          break;
        }
        if (serverLimitReached) {
          finalReason = 'limit';
          break;
        }
        // A round is empty only when nothing grew and no fresh pin
        // appeared. scrollAndWaitForLoad already waited for the page
        // to settle, so slow loading cannot fake an empty round.
        const grew = wait.grew || wait.pageGrew || freshCount > 0;
        // Opera pauses loading in a hidden tab. If a round found
        // nothing new while this tab is hidden, bring this tab to
        // the front so Pinterest can load more pins. If the switch
        // fails, say so in the log and let the quiet rules end the run.
        if (!grew && document.hidden) {
          activations += 1;
          roundNo += 1;
          const switched = activations <= 12 ? await activateSelf() : false;
          if (switched) {
            noteDebug(
              'Round ' + roundNo + ': STALLED in background tab \u2014 opened the Pinterest tab so loading can continue',
            );
            staleRounds = 0;
            await sleep(1500);
            continue;
          }
          noteDebug(
            'Round ' +
              roundNo +
              ': STALLED in background tab \u2014 tab switch failed. Open the Pinterest tab yourself',
          );
          if (activations > 12) {
            finalReason = 'no_more';
            break;
          }
        }
        // A quiet round counts toward the end only at the real
        // bottom, with no loading trace and no slow-load timeout.
        // In the middle of the page the next scroll wakes the
        // loader, so the round never counts.
        const quietEnd = !grew && wait.atBottom && !wait.loading && !wait.errorBanner && !wait.timedOut;
        if (grew || !wait.atBottom || wait.loading || wait.errorBanner || wait.timedOut) staleRounds = 0;
        else staleRounds += 1;
        roundNo += 1;
        const why = [];
        if (freshCount > 0) why.push(`+${freshCount} new pins`);
        if (wait.pageGrew) why.push('page grew');
        if (wait.grew && freshCount === 0) why.push('page pins grew');
        if (wait.errorBanner) why.push('error banner');
        if (wait.loading) why.push('loading trace stayed');
        if (wait.timedOut) why.push('slow load hit max wait');
        if (quietEnd) why.push('quiet at bottom=no growth');
        else if (!grew && !wait.atBottom) why.push('not at bottom, keep scrolling');
        else if (!grew && !wait.timedOut && !wait.errorBanner && !wait.loading) why.push('quiescent\u003dno growth');
        if (!grew && (wait.errorBanner || wait.loading)) why.push('blocked');
        if (document.hidden) why.push('tab hidden');
        const verdict = grew ? 'GROWING' : wait.timedOut ? 'EMPTY (slow load)' : 'EMPTY';
        noteDebug(
          `Round ${roundNo}: ${verdict} \u2014 wait ${secondsText(wait.waitedMs || 0)}, page pins ${freshSeen.length}, ` +
            `new ${freshCount}, quiet ${staleRounds}/${QUIET_ROUNDS_BEFORE_STOP}` +
            (why.length ? `; ${why.join(', ')}` : ''),
        );
        if (staleRounds >= QUIET_ROUNDS_BEFORE_STOP) {
          finalReason = 'no_more';
          break;
        }
      }

      await waitForRemainingVideoChecks();
      if (sessionFinished) {
        // Server already ended the session (limit or a prior finish).
        finishMessage('no_more', limit);
      } else if (stopRequested) {
        await finishForReason('stopped', limit);
      } else if (serverLimitReached) {
        await finishForReason('limit', limit);
      } else if (finalReason === 'limit' || limitHit) {
        await finishForReason('limit', limit);
      } else if (finalReason === 'login') {
        await finishForReason('login', limit);
      } else {
        await finishForReason('no_more', limit);
      }
    } catch (error) {
      if (error && error.message === 'stopped') {
        await finishForReason('stopped', limit);
      } else if (isTerminalScanError(error)) {
        sessionFinished = true;
        finishMessage('no_more', limit);
      } else {
        setStatus(error instanceof Error ? error.message : 'Could not collect pins. Make sure PinFetch is running.');
        if (SESSION_SCAN_ID && !sessionFinished) {
          await finishSession('failed', 'extension_error', error instanceof Error ? error.message.slice(0, 500) : 'Extension error.');
        }
      }
    } finally {
      scanActionVersion += 1;
      if (scanStateTimer) {
        clearInterval(scanStateTimer);
        scanStateTimer = null;
      }
      running = false;
      stopRequested = false;
      paused = false;
      updateButton();
    }
  }

  button.addEventListener('click', () => {
    if (running) {
      scanActionVersion += 1;
      stopRequested = true;
      paused = false;
      updateButton();
      setStatus('Stopping…');
      return;
    }
    void runCollector();
  });

  pauseButton.addEventListener('click', () => {
    if (!running || actionInFlight) return;
    const wantPause = !paused;
    if (!SESSION_SCAN_ID) {
      paused = wantPause;
      updateButton();
      if (paused) showPaused();
      else showProgress();
      return;
    }
    scanActionVersion += 1;
    actionInFlight = true;
    updateButton();
    void (async () => {
      try {
        const response = await sendRuntimeMessage({
          type: 'pinfetch:scan-action',
          scanId: SESSION_SCAN_ID,
          action: wantPause ? 'pause' : 'resume',
        });
        if (!running || stopRequested) return;
        if (!response || !response.ok || !response.scan) {
          setStatus((response && response.error) || 'Could not change the pause state. Is PinFetch running?');
          return;
        }
        const status = response.scan.status;
        if (status === 'stopped') {
          paused = false;
          stopRequested = true;
          return;
        }
        if (status === 'completed' || status === 'restricted' || status === 'failed' || status === 'interrupted') {
          paused = false;
          stopRequested = true;
          sessionFinished = true;
          return;
        }
        paused = status === 'paused';
        if (paused) showPaused();
        else showProgress();
      } finally {
        actionInFlight = false;
        if (running) updateButton();
      }
    })();
  });

  // Background tabs get throttled timers and animation frames.
  // setTimeout keeps running, so polling and scrolling still work.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) wakeBackground();
  });

  // CustomEvent path (more reliable across worlds than postMessage).
  document.addEventListener('pinfetch:search-data', (event) => {
    const data = event && event.detail;
    if (!data) return;
    const items = Array.isArray(data.items) ? data.items : [];
    let changed = false;
    for (const item of items) {
      if (!item || !item.pinId) continue;
      videoPins.set(item.pinId, item);
      const held = collected.get(item.pinId);
      if (!held || held.mediaKind !== 'video') { collected.set(item.pinId, item); changed = true; }
      else if (item.thumbnailUrl && !held.thumbnailUrl) { held.thumbnailUrl = item.thumbnailUrl; changed = true; }
    }
    videoSeen = videoPins.size;
    if (items.length > 0 || changed) { noteDebug('Search data: ' + videoPins.size + ' video pins found'); showProgress(); }
  });
  // Listen to the page-world interceptor. It reads Pinterest's own
  // search responses and sends us video pins with the MP4 address.
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.source === 'pinfetch-shape-log') {
      return;
    }
    if (data.source !== 'pinfetch-search-data') return;
    const items = Array.isArray(data.items) ? data.items : [];
    let changed = false;
    for (const item of items) {
      if (!item || !item.pinId) continue;
      videoPins.set(item.pinId, item);
      const held = collected.get(item.pinId);
      if (!held || held.mediaKind !== 'video') {
        collected.set(item.pinId, item);
        changed = true;
      } else if (item.thumbnailUrl && !held.thumbnailUrl) {
        held.thumbnailUrl = item.thumbnailUrl;
        changed = true;
      }
    }
    videoSeen = videoPins.size;
    if (items.length > 0 || changed) {
      noteDebug('Search data: ' + videoPins.size + ' video pins found');
      showProgress();
    }
  });

  if (AUTO_START) {
    // Give Pinterest a moment to render the first pins before scrolling starts.
    setTimeout(() => {
      if (!running) void runCollector();
    }, 800);
  }
})();
