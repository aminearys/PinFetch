import { useCallback, useEffect, useState, type ComponentType } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CircleCheck,
  Copy,
  ExternalLink,
  Filter,
  Image as ImageIcon,
  Clapperboard,
  Images,
  Info,
  Layers,
  LayoutGrid,
  LoaderCircle,
  Pause,
  Play,
  Search,
  Settings,
  ShieldAlert,
  Square,
  Trash2,
  UserRound,
} from 'lucide-react';
import { DeleteScanDialog } from '@/components/DeleteScanDialog';
import { GalleryPanel } from '@/components/GalleryPanel';
import { StatCard } from '@/components/StatCard';
import { ScanStatusBadge } from '@/components/StatusBadge';
import { usePolling } from '@/hooks/usePolling';
import { api } from '@/lib/api';
import { scanKindLabel } from '@/lib/format';
import type { ScanKind, ScanRecord } from '@/types';

const KIND_ICONS: Record<ScanKind, ComponentType<{ className?: string }>> = {
  search: Search,
  board: LayoutGrid,
  profile: UserRound,
  pin: ImageIcon,
};

function isActiveScan(scan: ScanRecord | null): boolean {
  return scan?.status === 'queued' || scan?.status === 'running' || scan?.status === 'paused';
}

function ScanBanner({ scan, active }: { scan: ScanRecord; active: boolean }) {
  if (active) {
    return (
      <div className="card border-brand-200/80 bg-brand-50/70 p-4 dark:border-brand-900/60 dark:bg-brand-950/20">
        <div className="flex items-start gap-3">
          <LoaderCircle className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-brand-600 dark:text-brand-300" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-brand-900 dark:text-brand-200">
              {scan.status === 'queued' ? 'Collection queued' : 'Collecting pins from your browser'}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-brand-800/80 dark:text-brand-300/80">
              {scan.pagesProcessed === 0 && scan.imagesFound === 0
                ? 'The Pinterest tab is opening and loading. Images and videos will appear in the gallery below as they are collected. Keep the Pinterest tab visible while it works. Opera pauses loading in hidden tabs.'
                : `${scan.pagesProcessed} batch${scan.pagesProcessed === 1 ? '' : 'es'} saved · ${scan.imagesFound.toLocaleString()} image${scan.imagesFound === 1 ? '' : 's'} and ${(scan.videosFound ?? 0).toLocaleString()} video${(scan.videosFound ?? 0) === 1 ? '' : 's'} in the gallery so far. Collection continues in the Pinterest tab until no more results appear. If that tab is hidden, Opera pauses loading.`}
            </p>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-brand-100 dark:bg-brand-950">
              <div className="h-full w-1/2 animate-pulse rounded-full bg-brand-500" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (scan.status === 'paused') {
    const videosFound = scan.videosFound ?? 0;
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/60 dark:bg-amber-950/25" role="status">
        <div className="flex items-start gap-3">
          <Pause className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">Collection paused</p>
            <p className="mt-1 text-xs leading-relaxed text-amber-800 dark:text-amber-300/90">
              The Pinterest tab stays open and waits. {scan.imagesFound.toLocaleString()} image
              {scan.imagesFound === 1 ? '' : 's'} and {videosFound.toLocaleString()} video{videosFound === 1 ? '' : 's'}
              {' '}are saved. Use Resume to continue in the same tab, or Stop scan to finish this session.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (scan.status === 'restricted') {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 dark:border-amber-900/60 dark:bg-amber-950/30" role="alert">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
              Scan stopped: access restricted
            </p>
            <p className="mt-1 break-words text-xs leading-relaxed text-amber-800 dark:text-amber-300/90">
              {scan.error || 'Pinterest did not allow this content to be collected.'}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-amber-800/90 dark:text-amber-300/80">
              PinFetch does not bypass logins, CAPTCHAs, or rate limits. Try again from the Pinterest tab later.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (scan.status === 'failed') {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50/80 p-4 dark:border-red-900/60 dark:bg-red-950/30" role="alert">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-red-900 dark:text-red-200">Scan failed</p>
            <p className="mt-1 break-words text-xs leading-relaxed text-red-800 dark:text-red-300/90">
              {scan.error || 'The scan could not be completed.'}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-red-800/90 dark:text-red-300/80">
              Check that PinFetch is running and try the search again. Any images already collected are kept below.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (scan.status === 'interrupted') {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 dark:border-amber-900/60 dark:bg-amber-950/30" role="alert">
        <div className="flex items-start gap-3">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">Scan interrupted</p>
            <p className="mt-1 text-xs leading-relaxed text-amber-800 dark:text-amber-300/90">
              {scan.error || 'PinFetch closed before this scan finished.'} Discovered images are kept; start a new scan
              to continue from the Pinterest URL.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (scan.status === 'stopped') {
    return (
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/70" role="status">
        <div className="flex items-start gap-3">
          <Square className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Scan stopped by you</p>
            <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              The session is not marked as restricted or complete. {scan.imagesFound.toLocaleString()} image
              {scan.imagesFound === 1 ? ' was' : 's were'} kept and {(scan.videosFound ?? 0).toLocaleString()} video
              {(scan.videosFound ?? 0) === 1 ? ' was' : 's were'} kept. You can browse or download them below.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const videosFound = scan.videosFound ?? 0;
  const mediaText =
    `${scan.imagesFound.toLocaleString()} image${scan.imagesFound === 1 ? '' : 's'}` +
    (videosFound > 0 ? ` and ${videosFound.toLocaleString()} video${videosFound === 1 ? '' : 's'}` : '');
  const completedText =
    scan.stopReason === 'no_new_results'
      ? `Pinterest has no more results. ${mediaText} saved in the gallery.`
      : scan.stopReason === 'stopped'
        ? `Collection stopped. ${mediaText} saved in the gallery.`
        : scan.stopReason === 'browser_import'
        ? `${mediaText} collected from your browser. Open the Pinterest page and click Collect pins again to add more pins to this session.`
        : scan.stopReason === 'limit_reached'
          ? `The session stopped at your limit in Settings (${scan.imagesFound.toLocaleString()} images found). Raise the limit in Settings if you want more.`
          : scan.stopReason === 'cursor_repeated'
            ? 'Pinterest stopped returning new pins, so collection ended cleanly.'
            : `All available batches were processed. ${mediaText} found.`;

  return (
    <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/70 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/25" role="status">
      <div className="flex items-start gap-3">
        <CircleCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        <div>
          <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">Scan complete</p>
          <p className="mt-1 text-xs leading-relaxed text-emerald-800 dark:text-emerald-300/90">{completedText}</p>
        </div>
      </div>
    </div>
  );
}

export function ScanPage() {
  const navigate = useNavigate();
  const { scanId } = useParams<{ scanId: string }>();
  const [searchParams] = useSearchParams();
  const id = scanId ?? '';
  const collecting = searchParams.get('collecting') === '1';
  const [scan, setScan] = useState<ScanRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadScan = useCallback(async () => {
    if (!id) return;
    try {
      const next = await api.getScan(id);
      setScan(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load this scan.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    setScan(null);
          setError(null);
    setActionError(null);
    setDeleteOpen(false);
    setDeleteError(null);
    void loadScan();
  }, [loadScan]);

  const active = isActiveScan(scan);
  const collectingNow = scan?.status === 'queued' || scan?.status === 'running';
  usePolling(loadScan, 900, active);

  const onPause = async () => {
    if (!id || pausing) return;
    setPausing(true);
    setActionError(null);
    try {
      const next = await api.pauseScan(id);
      setScan(next);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'Could not pause the scan.');
    } finally {
      setPausing(false);
    }
  };

  const onResume = async () => {
    if (!id || resuming) return;
    setResuming(true);
    setActionError(null);
    try {
      const next = await api.resumeScan(id);
      setScan(next);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'Could not resume the scan.');
    } finally {
      setResuming(false);
    }
  };

  const onStop = async () => {
    if (!id || stopping) return;
    setStopping(true);
    setActionError(null);
    try {
      const next = await api.stopScan(id);
      setScan(next);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'Could not stop the scan.');
    } finally {
      setStopping(false);
    }
  };

  const onDeleteConfirmed = async () => {
    if (!id || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteScan(id);
      setDeleteOpen(false);
      void navigate('/', { replace: true });
    } catch (caught) {
      setDeleteError(caught instanceof Error ? caught.message : 'Could not delete this session.');
    } finally {
      setDeleting(false);
    }
  };

  if (loading && !scan) {
    return (
      <div className="space-y-6" aria-busy="true">
        <div className="h-8 w-32 animate-pulse rounded-lg bg-zinc-200/70 dark:bg-zinc-800" />
        <div className="h-24 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
          {[0, 1, 2, 3].map((item) => (
            <div key={item} className="h-28 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
          ))}
        </div>
        <div className="h-20 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
      </div>
    );
  }

  if (!scan) {
    return (
      <div className="card flex flex-col items-center px-6 py-12 text-center">
        <AlertCircle className="h-7 w-7 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
        <h1 className="mt-3 text-base font-semibold">{error ? 'Scan unavailable' : 'Scan not found'}</h1>
        <p className="mt-1.5 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
          {error || 'This scan does not exist in the local PinFetch database.'}
        </p>
        <Link to="/" className="btn btn-primary mt-5">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Home
        </Link>
      </div>
    );
  }

  const KindIcon = KIND_ICONS[scan.kind];
  const showGallery =
    scan.imagesFound > 0 || active || scan.status === 'completed' || scan.status === 'stopped' || collecting;

  return (
    <div>
      <div className="mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link to="/" className="btn btn-ghost btn-sm -ml-2">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Home
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            {scan.status === 'running' ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void onPause()}
                disabled={pausing || stopping}
              >
                {pausing ? (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {pausing ? 'Pausing…' : 'Pause'}
              </button>
            ) : null}
            {scan.status === 'paused' ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void onResume()}
                disabled={resuming || stopping}
              >
                {resuming ? (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {resuming ? 'Resuming…' : 'Resume'}
              </button>
            ) : null}
            {active ? (
              <button type="button" className="btn btn-danger btn-sm" onClick={() => void onStop()} disabled={stopping || pausing || resuming}>
                {stopping ? (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {stopping ? 'Stopping…' : 'Stop scan'}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => {
                  setDeleteError(null);
                  setDeleteOpen(true);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Delete
              </button>
            )}
            <ScanStatusBadge status={scan.status} />
          </div>
        </div>

        <div className="mt-3 flex items-start gap-3.5">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
            <KindIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500 dark:text-zinc-400">
              {scanKindLabel(scan.kind)} scan
            </p>
            <h1 className="mt-0.5 break-words text-2xl font-semibold tracking-tight text-zinc-900 sm:text-[1.75rem] dark:text-zinc-50">
              {scan.sourceName}
            </h1>
            <a
              href={scan.canonicalUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-1.5 inline-flex max-w-full items-center gap-1.5 text-xs text-zinc-500 transition-colors hover:text-brand-700 dark:text-zinc-400 dark:hover:text-brand-300"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{scan.canonicalUrl}</span>
            </a>
          </div>
        </div>
      </div>

      {collecting && active ? (
        <div className="mb-5 flex items-start gap-3 rounded-2xl border border-brand-200/70 bg-brand-50/60 p-4 dark:border-brand-900/50 dark:bg-brand-950/20" role="status">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              {scan.status === 'paused' ? 'The Pinterest tab is paused.' : 'A Pinterest tab is collecting.'}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
              Keep the Pinterest tab visible. Opera pauses loading in hidden tabs, so a hidden tab stops early. Images
              and videos appear in the gallery below. Use Pause to hold the run, Resume to continue in the same tab,
              or Stop scan to end it. You can also use the buttons in the Pinterest tab panel.
            </p>
          </div>
        </div>
      ) : null}

      {actionError ? (
        <p
          role="alert"
          className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {actionError}
        </p>
      ) : null}

              <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <StatCard
          label="Images discovered"
          value={scan.imagesFound.toLocaleString()}
          hint={collectingNow ? 'New images appear below as batches arrive' : 'Images saved to this session'}
          icon={Images}
          tone="brand"
        />
        <StatCard
          label="Videos discovered"
          value={(scan.videosFound ?? 0).toLocaleString()}
          hint={collectingNow ? 'New videos appear below as batches arrive' : 'Videos saved to this session'}
          icon={Clapperboard}
        />
        <StatCard
          label="Pages processed"
          value={scan.pagesProcessed.toLocaleString()}
          hint="Collector batches"
          icon={Layers}
        />
        <StatCard
          label="Duplicates skipped"
          value={scan.duplicatesSkipped.toLocaleString()}
          hint="Repeated pin IDs or image URLs"
          icon={Copy}
        />
        <StatCard
          label="Filtered out"
          value={scan.filteredOut.toLocaleString()}
          hint="Tiny, unsupported, or UI images"
          icon={Filter}
        />
      </div>

      <div className="mt-5">
        <ScanBanner scan={scan} active={collectingNow} />
      </div>

      {showGallery ? (
        <div className="mt-6">
          <GalleryPanel scanId={scan.id} scanStatus={scan.status} live={active} />
        </div>
      ) : null}

      <DeleteScanDialog
        scan={deleteOpen ? scan : null}
        deleting={deleting}
        error={deleteError}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void onDeleteConfirmed()}
      />
    </div>
  );
}
