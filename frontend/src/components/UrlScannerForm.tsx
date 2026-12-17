import { useState, type FormEvent } from 'react';
import { ArrowRight, LayoutGrid, Link2, LoaderCircle, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api } from '@/lib/api';

const EXTENSION_ID_STORAGE_KEY = 'pinfetchExtensionId';

type ExtensionOpenResult =
  | { ok: true; tabId?: number; duplicate?: boolean }
  | { ok: false; error?: string };

type ChromeWithRuntime = {
  runtime?: {
    sendMessage?: (
      extensionId: string,
      message: unknown,
      callback?: (response: ExtensionOpenResult | undefined) => void,
    ) => void;
    lastError?: { message?: string } | null;
  };
};

function chromeRuntime(): ChromeWithRuntime['runtime'] {
  return (window as unknown as { chrome?: ChromeWithRuntime }).chrome?.runtime;
}

function storedExtensionId(): string {
  try {
    return window.localStorage.getItem(EXTENSION_ID_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

function saveExtensionId(id: string): void {
  try {
    window.localStorage.setItem(EXTENSION_ID_STORAGE_KEY, id);
  } catch {
    // The saved id is only a shortcut. Polling still works without it.
  }
}

/**
 * Ask the extension to open the Pinterest search in a front tab.
 * One message only. This page never opens a Pinterest tab itself:
 * a page-opened tab plus the extension poll tab made two tabs at once.
 * If the message fails, the extension poll opens the same scan itself.
 * The tab opens in front on purpose. Opera pauses loading in a hidden
 * tab, so a background tab stops after the first pins.
 */
function requestFrontTab(scanId: string, query: string, url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const runtime = chromeRuntime();
    const sendMessage = runtime?.sendMessage;
    if (!runtime || typeof sendMessage !== 'function') {
      resolve(false);
      return;
    }
    const extensionId = storedExtensionId();
    const message = url
      ? { type: 'pinfetch:open-search', url, scanId }
      : { type: 'pinfetch:open-search', query, scanId };
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(false), 5000);
    const callback = (response: ExtensionOpenResult | undefined) => {
      window.clearTimeout(timer);
      const lastError = runtime.lastError;
      finish(!lastError && Boolean(response) && response!.ok === true);
    };
    try {
      if (extensionId) {
        sendMessage.call(runtime, extensionId, message, callback);
        saveExtensionId(extensionId);
      } else {
        // sendMessage without an id reaches installed extensions in some browsers.
        (sendMessage as (message: unknown, callback?: (response: ExtensionOpenResult | undefined) => void) => void).call(
          runtime,
          message,
          callback,
        );
      }
    } catch {
      window.clearTimeout(timer);
      finish(false);
    }
  });
}

type ParsedInput =
  | { kind: 'search'; query: string }
  | { kind: 'board'; url: string }
  | { kind: 'error'; message: string };

/**
 * Read a pasted Pinterest link. A search link gives its q= phrase, and a board
 * link gives the board URL. Plain text returns null so it stays a search term.
 */
function parsePinterestInput(raw: string, depth = 0): ParsedInput | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    if (!/^(?:[a-z0-9-]+\.)*pinterest\.[a-z]{2,3}(?:\.[a-z]{2})?(?:\/|$)/i.test(candidate)) return null;
    candidate = `https://${candidate}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (!/(^|\.)pinterest\.[a-z]{2,3}(?:\.[a-z]{2})?$/i.test(parsed.hostname.replace(/\.$/, ''))) {
    return { kind: 'error', message: 'Only Pinterest links are supported.' };
  }
  let segments: string[];
  try {
    segments = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    segments = parsed.pathname.split('/').filter(Boolean);
  }
  const first = (segments[0] || '').toLowerCase();
  if (first === 'search') {
    const q = (parsed.searchParams.get('q') || '').trim();
    if (!q) return { kind: 'error', message: 'That search link has no q= search term.' };
    if (depth < 2 && /^https?:\/\//i.test(q)) {
      const nested = parsePinterestInput(q, depth + 1);
      if (nested && nested.kind === 'search') return nested;
    }
    return { kind: 'search', query: q };
  }
  if (first === 'pin' || first === 'ideas' || first === 'today' || first === 'explore' || first === 'discover') {
    return { kind: 'error', message: 'Use a Pinterest search link or a board link.' };
  }
  if (segments.length >= 2) return { kind: 'board', url: parsed.href };
  if (segments.length === 1) {
    return { kind: 'error', message: 'That is a profile link. Use a Pinterest search link or a board link.' };
  }
  return { kind: 'error', message: 'Use a Pinterest search link or a board link.' };
}

export function UrlScannerForm({ autoFocus = false }: { autoFocus?: boolean }) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<'search' | 'board'>('search');
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const isBoard = mode === 'board';

  const switchMode = (next: 'search' | 'board') => {
    if (next === mode) return;
    setMode(next);
    setQuery('');
    setNotice(null);
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (starting) return;
    const raw = query.trim();
    const parsed = parsePinterestInput(raw);
    if (parsed && parsed.kind === 'error') {
      setNotice(parsed.message);
      return;
    }
    const resolvedMode = parsed ? parsed.kind : mode;
    const value = parsed
      ? parsed.kind === 'search'
        ? parsed.query.replace(/\s+/g, ' ')
        : parsed.url
      : isBoard
        ? raw
        : raw.replace(/\s+/g, ' ');
    if (!value) {
      setNotice(resolvedMode === 'board' ? 'Paste a Pinterest board URL first.' : 'Type what you want to find on Pinterest first.');
      return;
    }
    if (resolvedMode === 'search' && value.length > 200) {
      setNotice('Keep the search under 200 characters.');
      return;
    }
    if (resolvedMode === 'board' && value.length > 2048) {
      setNotice('The board URL is too long.');
      return;
    }
    setNotice(null);
    setStarting(true);
    try {
      const scan = resolvedMode === 'board' ? await api.createBoard(value) : await api.createSearch(value);
      // One tab only, opened in front by the extension. Never open a
      // Pinterest tab from this page. If the message fails, the extension
      // poll opens this same scan within about 30 seconds.
      await requestFrontTab(scan.id, resolvedMode === 'search' ? value : '', resolvedMode === 'board' ? value : '');
      navigate(`/scan/${scan.id}?collecting=1`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not start the search. Is PinFetch running?');
    } finally {
      setStarting(false);
    }
  };

  const suggestions = ['home decor', 'coffee aesthetic', 'travel photography'];

  return (
    <form
      onSubmit={onSubmit}
      className="space-y-3.5 rounded-3xl border border-zinc-200/80 bg-white/85 p-3 shadow-lift backdrop-blur-sm sm:p-4 dark:border-white/10 dark:bg-zinc-950/45"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div
          className="inline-flex rounded-2xl border border-zinc-200/80 bg-zinc-100/80 p-1 dark:border-white/10 dark:bg-white/[0.05]"
          role="tablist"
          aria-label="Collection mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={!isBoard}
            onClick={() => switchMode('search')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all ${
              !isBoard
                ? 'bg-white text-brand-700 shadow-sm dark:bg-zinc-800 dark:text-brand-300'
                : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            Search
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isBoard}
            onClick={() => switchMode('board')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all ${
              isBoard
                ? 'bg-white text-brand-700 shadow-sm dark:bg-zinc-800 dark:text-brand-300'
                : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            Board link
          </button>
        </div>
        <span className="hidden items-center gap-1.5 px-1 text-[11px] font-medium text-zinc-500 sm:inline-flex dark:text-zinc-400">
          <Link2 className="h-3.5 w-3.5 text-brand-500" aria-hidden="true" />
          Pasted Pinterest links are detected automatically
        </span>
      </div>

      <div className="flex flex-col gap-2.5 sm:flex-row">
        <label htmlFor="pinterest-search" className="sr-only">
          Search Pinterest
        </label>
        <div className="relative min-w-0 flex-1">
          {isBoard ? (
            <LayoutGrid
              className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-400"
              aria-hidden="true"
            />
          ) : (
            <Search
              className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-400"
              aria-hidden="true"
            />
          )}
          <input
            id="pinterest-search"
            type={isBoard ? 'url' : 'search'}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setNotice(null);
            }}
            autoFocus={autoFocus}
            placeholder={isBoard ? 'https://www.pinterest.com/username/board-name/' : 'What do you want to find on Pinterest?'}
            autoComplete="off"
            spellCheck={false}
            maxLength={2048}
            className="h-14 w-full rounded-2xl border border-zinc-200 bg-white py-3 pl-12 pr-4 text-base text-zinc-900 shadow-sm transition-all placeholder:text-zinc-500 hover:border-zinc-300 focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-500/15 disabled:opacity-60 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
          />
        </div>
        <button
          type="submit"
          className="btn btn-primary h-14 shrink-0 rounded-2xl px-6 text-base"
          disabled={starting}
        >
          {starting ? (
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : isBoard ? (
            <LayoutGrid className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Search className="h-4 w-4" aria-hidden="true" />
          )}
          {starting ? 'Starting…' : isBoard ? 'Collect board' : 'Search & collect'}
          {!starting ? <ArrowRight className="h-4 w-4" aria-hidden="true" /> : null}
        </button>
      </div>

      {!isBoard && !query.trim() && !notice ? (
        <div className="flex flex-wrap items-center gap-1.5 px-1 text-xs text-zinc-500 dark:text-zinc-400">
          <span className="font-medium text-zinc-500 dark:text-zinc-400">Try:</span>
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => setQuery(suggestion)}
              className="rounded-full border border-zinc-200/80 bg-white/70 px-2.5 py-1 text-[11px] font-medium text-zinc-600 transition-colors hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-zinc-300 dark:hover:border-brand-900 dark:hover:bg-brand-950/40 dark:hover:text-brand-300"
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}

      {notice ? (
        <p
          className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300"
          role="status"
        >
          {notice}
        </p>
      ) : (
        <p className="px-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
          {isBoard
            ? 'Paste a full Pinterest board link. PinFetch opens the board in front and scrolls it. Keep the tab visible while it collects.'
            : 'PinFetch opens a Pinterest tab in front and scrolls it. Images and videos appear live in the gallery. Keep the tab visible — Opera pauses hidden tabs. You can pause or stop from the panel.'}
        </p>
      )}
    </form>
  );
}
