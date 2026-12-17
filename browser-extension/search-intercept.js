// Runs in the page world. The page's own search requests already
// carry the video data. We listen to them and copy the video
// address out. We never make our own requests.
(function () {
  'use strict';
  if (window.__pinfetchSearchInterceptInstalled) return;
  window.__pinfetchSearchInterceptInstalled = true;

  const TARGET = /\/resource\/[A-Za-z]+Resource\/get\//;
  const seenPins = new Set();

  function isResourceUrl(value) {
    if (!value) return false;
    try {
      const url = typeof value === 'string' ? value : value instanceof URL ? value.href : (value.url || '');
      return TARGET.test(url);
    } catch {
      return false;
    }
  }

  function videoListForPin(pin) {
    if (!pin || typeof pin !== 'object') return null;
    if (pin.videos && pin.videos.video_list) return pin.videos.video_list;
    const pages = pin.story_pin_data && Array.isArray(pin.story_pin_data.pages) ? pin.story_pin_data.pages : [];
    for (const page of pages) {
      const blocks = page && Array.isArray(page.blocks) ? page.blocks : [];
      for (const block of blocks) {
        if (block && block.video && block.video.video_list) return block.video.video_list;
      }
    }
    return null;
  }

  function bestVideoUrl(videoList) {
    if (!videoList || typeof videoList !== 'object') return null;
    const entries = Object.values(videoList).filter((entry) => entry && typeof entry.url === 'string');
    if (entries.length === 0) return null;
    const mp4 = entries
      .filter((entry) => /\.mp4(?:\?|$)/i.test(entry.url))
      .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0));
    if (mp4.length > 0) return mp4[0].url;
    const hls = entries.find((entry) => /\.m3u8(?:\?|$)/i.test(entry.url));
    return hls ? hls.url : null;
  }

  function durationOf(videoList) {
    if (!videoList || typeof videoList !== 'object') return null;
    for (const entry of Object.values(videoList)) {
      if (entry && Number.isFinite(entry.duration) && entry.duration > 0) {
        return entry.duration > 1000 ? entry.duration / 1000 : entry.duration;
      }
    }
    return null;
  }

  function dimensionsOf(videoList) {
    let best = null;
    let bestArea = 0;
    for (const entry of Object.values(videoList || {})) {
      if (!entry || typeof entry.url !== 'string') continue;
      if (!/\.mp4(?:\?|$)/i.test(entry.url)) continue;
      const area = (Number(entry.width) || 0) * (Number(entry.height) || 0);
      if (area > bestArea) {
        bestArea = area;
        best = { width: Number(entry.width) > 0 ? Number(entry.width) : null, height: Number(entry.height) > 0 ? Number(entry.height) : null };
      }
    }
    if (best) return best;
    for (const entry of Object.values(videoList || {})) {
      if (entry && Number(entry.width) > 0 && Number(entry.height) > 0) {
        return { width: Number(entry.width), height: Number(entry.height) };
      }
    }
    return { width: null, height: null };
  }

  function posterForPin(pin) {
    const images = pin && pin.images;
    if (!images || typeof images !== 'object') return null;
    const keys = ['orig', '736x', '474x', '236x'];
    for (const key of keys) {
      const entry = images[key];
      if (entry && typeof entry.url === 'string') return entry.url;
    }
    for (const entry of Object.values(images)) {
      if (entry && typeof entry.url === 'string') return entry.url;
    }
    return null;
  }

  function collectFromPin(pin) {
    const id = pin && (pin.id || pin.node_id);
    if (!id) return;
    const list = videoListForPin(pin);
    const key = String(id);
    if (seenPins.has(key)) return;
    seenPins.add(key);
    if (!list) return;
    const url = bestVideoUrl(list);
    if (!url) return;
    const dims = dimensionsOf(list);
    const item = {
      pinId: key,
      pinUrl: `https://www.pinterest.com/pin/${key}/`,
      imageUrl: url,
      thumbnailUrl: posterForPin(pin),
      width: dims.width,
      height: dims.height,
      format: 'mp4',
      mediaKind: 'video',
      durationSeconds: durationOf(list),
      title: typeof pin.title === 'string' ? pin.title.slice(0, 300) : typeof pin.grid_title === 'string' ? pin.grid_title.slice(0, 300) : '',
      description: typeof pin.description === 'string' ? pin.description.slice(0, 300) : typeof pin.seo_description === 'string' ? pin.seo_description.slice(0, 300) : '',
      sourceBoard: document.title || 'Pinterest page',
      isOriginal: true,
      looksLikeVideo: false,
      _fromSearchData: true,
    };
    window.postMessage({ source: 'pinfetch-search-data', items: [item] }, window.location.origin);
  }

  function collectFromObject(obj) {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      for (const entry of obj) collectFromObject(entry);
      return;
    }
    if (obj.type === 'pin' || (obj.id && (obj.videos || obj.story_pin_data))) {
      collectFromPin(obj);
    }
    for (const value of Object.values(obj)) {
      if (value && typeof value === 'object') collectFromObject(value);
    }
  }

  function handleResponseText(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return;
    }
    const rr = data && data.resource_response;
    const payload = rr ? rr.data : data;
    if (payload) collectFromObject(payload);
    if (rr && rr.data && rr.data.results) collectFromObject(rr.data.results);
  }

  function handleFetchResponse(response) {
    try {
      const clone = response.clone();
      clone.text().then(handleResponseText).catch(function () {});
    } catch {
      // Body already read. Nothing to do.
    }
  }

  const originalFetch = window.fetch;
  window.fetch = function (input, init) {
    const result = originalFetch.call(this, input, init);
    try {
      if (isResourceUrl(input)) {
        result.then(handleFetchResponse).catch(function () {});
      }
    } catch {
      // Keep the page working even if the hook fails.
    }
    return result;
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      this.__pinfetchUrl = url;
    } catch {
      // Ignore.
    }
    return originalOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    try {
      if (isResourceUrl(this.__pinfetchUrl)) {
        this.addEventListener('load', function () {
          try {
            handleResponseText(this.responseText);
          } catch {
            // Ignore.
          }
        });
      }
    } catch {
      // Ignore.
    }
    return originalSend.apply(this, arguments);
  };

  function readEmbedded() {
    const node = document.getElementById('__PWS_DATA__');
    if (node && node.textContent) {
      try {
        collectFromObject(JSON.parse(node.textContent));
      } catch {
        // Not JSON. Skip.
      }
    }
    const node2 = document.getElementById('__PWS_INITIAL_PROPS__');
    if (node2 && node2.textContent) {
      try {
        collectFromObject(JSON.parse(node2.textContent));
      } catch {
        // Skip.
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', readEmbedded, { once: true });
  } else {
    readEmbedded();
  }
})();
