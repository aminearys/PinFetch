import { useCallback, useEffect, useState, type ComponentType } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ChevronRight,
  Clock,
  Image as ImageIcon,
  Images,
  LayoutGrid,
  Pause,
  Search,
  ShieldCheck,
  Trash2,
  UserRound,
} from 'lucide-react';
import { DeleteScanDialog } from '@/components/DeleteScanDialog';
import { ExtensionStatusCard } from '@/components/ExtensionStatusCard';
import { UrlScannerForm } from '@/components/UrlScannerForm';
import { ScanStatusBadge } from '@/components/StatusBadge';
import { useApp } from '@/context/AppContext';
import { usePolling } from '@/hooks/usePolling';
import { api } from '@/lib/api';
import { scanKindLabel, timeAgo } from '@/lib/format';
import type { ScanKind, ScanRecord } from '@/types';

const KIND_ICONS: Record<ScanKind, ComponentType<{ className?: string }>> = {
  search: Search,
  board: LayoutGrid,
  profile: UserRound,
  pin: ImageIcon,
};

const SUPPORTED_TYPES: Array<{ kind: ScanKind; title: string; text: string }> = [
  { kind: 'search', title: 'Search results', text: '…/search/pins/?q=home decor' },
  { kind: 'board', title: 'Boards', text: '…/username/board-name/' },
];

const STEPS = [
  {
    number: '1',
    title: 'Search Pinterest here',
    text: 'Type what you want to find. PinFetch opens a new Pinterest tab with that search.',
  },
  {
    number: '2',
    title: 'Let the extension scroll',
    text: 'The extension scrolls the tab in front, collects the pins, and stops when there are no more results.',
  },
  {
    number: '3',
    title: 'Pick and download',
    text: 'Select images and videos, or take all, then save them in one batch.',
  },
];

function isActiveScan(scan: ScanRecord): boolean {
  return scan.status === 'queued' || scan.status === 'running' || scan.status === 'paused';
}

export function HomePage() {
  const { settings } = useApp();
  const [scans, setScans] = useState<ScanRecord[]>([]);
  const [recentLoading, setRecentLoading] = useState(true);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [scanSearch, setScanSearch] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ScanRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const onDeleteConfirmed = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteScan(deleteTarget.id);
      setDeleteTarget(null);
      setScans((current) => current.filter((scan) => scan.id !== deleteTarget.id));
      void loadRecent();
    } catch (caught) {
      setDeleteError(caught instanceof Error ? caught.message : 'Could not delete this session.');
    } finally {
      setDeleting(false);
    }
  };

  const loadRecent = useCallback(async () => {
    try {
      const response = await api.listScans(8, 0, { q: scanSearch.trim() || undefined });
      setScans(response.scans);
      setRecentError(null);
    } catch (error) {
      setRecentError(error instanceof Error ? error.message : 'Could not load recent scans.');
    } finally {
      setRecentLoading(false);
    }
  }, [scanSearch]);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  usePolling(loadRecent, 5000, true);

  return (
    <div className="space-y-8">
      <section className="relative overflow-hidden rounded-[2rem] border border-zinc-200/70 bg-gradient-to-br from-white via-white to-brand-50/80 p-5 shadow-panel sm:p-8 lg:p-10 dark:border-white/10 dark:from-zinc-900/85 dark:via-zinc-900/75 dark:to-zinc-900/40">
        <div
          className="bg-dot-grid pointer-events-none absolute inset-0 opacity-40 [mask-image:linear-gradient(to_bottom,black,transparent_72%)] dark:opacity-20"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -right-24 -top-28 h-80 w-80 rounded-full bg-brand-200/60 blur-3xl dark:bg-brand-900/25"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-40 left-1/3 h-72 w-72 rounded-full bg-indigo-200/50 blur-3xl dark:bg-indigo-900/15"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brand-600 via-rose-400 to-amber-300"
          aria-hidden="true"
        />

        <div className="relative max-w-4xl animate-fade-up">
          <div className="flex flex-wrap items-center gap-2">
            <span className="chip border-brand-200/80 bg-brand-50/80 text-brand-700 dark:border-brand-900/60 dark:bg-brand-950/40 dark:text-brand-300">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Free · No API key · 100% local
            </span>
            <span className="chip hidden sm:inline-flex">
              <Images className="h-3.5 w-3.5 text-brand-500" aria-hidden="true" />
              Images and MP4 video
            </span>
          </div>
          <h1 className="mt-5 text-balance text-[2rem] font-semibold leading-[1.08] tracking-tight text-zinc-900 sm:text-[2.65rem] lg:text-[3.2rem] dark:text-zinc-50">
            Search Pinterest.{' '}
            <span className="bg-gradient-to-r from-brand-700 via-rose-600 to-orange-600 bg-clip-text text-transparent dark:from-brand-400 dark:via-rose-400 dark:to-amber-300">
              Collect every pin
            </span>{' '}
            in bulk.
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-zinc-600 sm:text-base dark:text-zinc-400">
            Type a search or paste a Pinterest link. PinFetch opens the page in your browser, scrolls it, and saves
            images and videos live. Then download the items you want to a folder you choose.
          </p>
        </div>

        <div className="relative mt-7 animate-fade-up sm:mt-8">
          <UrlScannerForm autoFocus />
        </div>

        <div className="relative mt-5 flex flex-wrap items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/70 bg-white/70 px-3 py-1.5 shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/[0.04]">
            <Images className="h-3.5 w-3.5 text-brand-600 dark:text-brand-300" aria-hidden="true" />
            JPG · PNG · WebP · MP4
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/70 bg-white/70 px-3 py-1.5 shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/[0.04]">
            <Pause className="h-3.5 w-3.5 text-brand-600 dark:text-brand-300" aria-hidden="true" />
            Pause and resume any scan
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200/70 bg-white/70 px-3 py-1.5 shadow-sm backdrop-blur dark:border-white/10 dark:bg-white/[0.04]">
            <Clock className="h-3.5 w-3.5 text-brand-600 dark:text-brand-300" aria-hidden="true" />
            Auto-duplicate skip
          </span>
        </div>

        <div className="relative mt-6">
          <ExtensionStatusCard />
        </div>
      </section>

      <section aria-label="Supported links">
        <div className="mb-3">
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            Works with search links and boards
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Type a search, or paste a Pinterest search link or board link. PinFetch detects the type for you.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {SUPPORTED_TYPES.map(({ kind, title, text }) => {
            const Icon = KIND_ICONS[kind];
            return (
              <div key={kind} className="card card-interactive group flex items-center gap-3 p-4">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 transition-colors group-hover:bg-brand-600 group-hover:text-white dark:bg-brand-950/60 dark:text-brand-300">
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{title}</p>
                  <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400" title={text}>
                    {text}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section aria-label="How PinFetch works">
        <div className="mb-3">
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">How it works</h2>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Three quick steps from search to saved files.
          </p>
        </div>
        <div className="card overflow-hidden p-2">
          <div className="grid gap-2 sm:grid-cols-3">
            {STEPS.map((step) => (
              <div
                key={step.number}
                className="rounded-2xl p-4 transition-colors hover:bg-zinc-50/80 dark:hover:bg-white/[0.04]"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-600 to-brand-800 text-xs font-bold text-white shadow-glow">
                    {step.number}
                  </span>
                  <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{step.title}</p>
                </div>
                <p className="mt-2.5 pl-11 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">{step.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section aria-label="Recent scans">
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Recent scans</h2>
              {scans.length > 0 ? (
                <span className="chip px-2 py-0.5 text-[10px]">{scans.length}</span>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Every session is saved on this computer, with its images, videos, and download status.
            </p>
          </div>
          <Link to="/gallery" className="btn btn-ghost btn-sm">
            Open gallery
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="mb-3">
          <label className="sr-only" htmlFor="scan-search">Search scans</label>
          <input
            id="scan-search"
            type="search"
            value={scanSearch}
            onChange={(event) => setScanSearch(event.target.value)}
            placeholder="Search recent scans"
            className="input w-full max-w-sm"
          />
        </div>

        {recentLoading && scans.length === 0 ? (
          <div className="card divide-y divide-zinc-100 dark:divide-zinc-800" aria-busy="true">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center gap-4 px-5 py-4">
                <div className="h-10 w-10 animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-800" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-1/3 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                  <div className="h-3 w-2/3 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                </div>
              </div>
            ))}
          </div>
        ) : recentError && scans.length === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
            <p className="text-sm font-medium text-red-700 dark:text-red-300">{recentError}</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadRecent()}>
              Try again
            </button>
          </div>
        ) : scans.length === 0 ? (
          <div className="card px-6 py-10 text-center">
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
              <Search className="h-5 w-5" aria-hidden="true" />
            </span>
            <h3 className="mt-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">No scans yet</h3>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Search for something above. Collected pins will appear here so you can return to them later.
            </p>
          </div>
        ) : (
          <div className="card divide-y divide-zinc-100 overflow-hidden dark:divide-zinc-800">
            {scans.map((scan) => {
              const Icon = KIND_ICONS[scan.kind];
              return (
                <Link
                  key={scan.id}
                  to={`/scan/${scan.id}`}
                  className="flex items-center gap-3 px-4 py-4 transition-colors hover:bg-brand-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 sm:gap-4 sm:px-5 dark:hover:bg-white/[0.04]"
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-50 to-rose-50 text-brand-700 ring-1 ring-inset ring-brand-100/80 dark:from-brand-950/50 dark:to-zinc-900 dark:text-brand-300 dark:ring-brand-900/50">
                    <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                        {scan.sourceName}
                      </p>
                      <span className="hidden shrink-0 text-[11px] text-zinc-500 sm:inline dark:text-zinc-400">
                        {scanKindLabel(scan.kind)}
                      </span>
                      {isActiveScan(scan) ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-500" aria-hidden="true" />
                          Live
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">{scan.canonicalUrl}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <span className="inline-flex items-center gap-1">
                        <Images className="h-3 w-3" aria-hidden="true" />
                        {scan.imagesFound.toLocaleString()} image{scan.imagesFound === 1 ? '' : 's'} · {(scan.videosFound ?? 0).toLocaleString()} video{(scan.videosFound ?? 0) === 1 ? '' : 's'}
                      </span>
                      <span>{scan.pagesProcessed} page{scan.pagesProcessed === 1 ? '' : 's'}</span>
                      <span>{timeAgo(scan.createdAt)}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <ScanStatusBadge status={scan.status} />
                    {!isActiveScan(scan) ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setDeleteTarget(scan);
                          setDeleteError(null);
                        }}
                        aria-label={`Delete session ${scan.sourceName}`}
                        title="Delete session"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        <span className="hidden sm:inline">Delete</span>
                      </button>
                    ) : null}
                    <ChevronRight className="hidden h-4 w-4 text-zinc-300 sm:block dark:text-zinc-600" aria-hidden="true" />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <DeleteScanDialog
        scan={deleteTarget}
        deleting={deleting}
        error={deleteError}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void onDeleteConfirmed()}
      />
    </div>
  );
}

