import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Check,
  Download,
  FileArchive,
  Images,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { usePolling } from '@/hooks/usePolling';
import { api, ApiError } from '@/lib/api';
import type { MediaFormat, ImageRecord, ScanStatus } from '@/types';
import { EmptyState } from './EmptyState';
import { ImageCard } from './ImageCard';
import { PreviewModal } from './PreviewModal';

const INITIAL_VISIBLE = 60;
const PAGE_SIZE = 500;

interface GalleryPanelProps {
  scanId: string;
  scanStatus: ScanStatus;
  live: boolean;
}

type FormatFilter = 'any' | MediaFormat;
type MediaTypeFilter = 'all' | 'images' | 'videos';
type SortOrder = 'discovery' | 'resolution-desc' | 'resolution-asc';

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError || error instanceof Error) return error.message || fallback;
  return fallback;
}

export function GalleryPanel({ scanId, scanStatus, live }: GalleryPanelProps) {
  const { settings } = useApp();
  const navigate = useNavigate();

  const [images, setImages] = useState<ImageRecord[]>([]);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [minWidth, setMinWidth] = useState('');
  const [minHeight, setMinHeight] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('any');
  const [mediaTypeFilter, setMediaTypeFilter] = useState<MediaTypeFilter>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('discovery');
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE);

  const [zipPreferred, setZipPreferred] = useState(false);
  const [starting, setStarting] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);

  const lastIndexRef = useRef(-1);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Use saved preferences as initial gallery filters.
  useEffect(() => {
    if (!settings) return;
    setMinWidth(String(settings.minImageWidth));
    setMinHeight(String(settings.minImageHeight));
    setMediaTypeFilter(settings.mediaFilter);
    setFormatFilter(settings.preferredFormat);
    setZipPreferred(settings.zipMode === 'always');
  }, [settings?.minImageWidth, settings?.minImageHeight, settings?.mediaFilter, settings?.preferredFormat, settings?.zipMode]);

  // Load all image metadata for this scan in pages. Images themselves are lazy-loaded by the browser.
  useEffect(() => {
    let cancelled = false;
    setImages([]);
    setSelected(new Set());
    setPreviewId(null);
    setDownloadError(null);
    setMetaLoading(true);
    setMetaError(null);
    setVisibleCount(INITIAL_VISIBLE);
    lastIndexRef.current = -1;

    (async () => {
      try {
        const all: ImageRecord[] = [];
        let offset = 0;
        while (true) {
          const response = await api.listScanImages(scanId, { offset, limit: PAGE_SIZE });
          if (cancelled) return;
          all.push(...response.images);
          if (response.images.length === 0 || all.length >= response.total) break;
          offset += response.images.length;
        }
        if (cancelled) return;
        setImages(all);
        lastIndexRef.current = all.reduce((max, image) => Math.max(max, image.discoveryIndex), -1);
      } catch (error) {
        if (!cancelled) setMetaError(messageOf(error, 'Could not load the images for this scan.'));
      } finally {
        if (!cancelled) setMetaLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [scanId, reloadKey]);

  const fetchNewImages = useCallback(async () => {
    if (metaLoading) return;
    let after = lastIndexRef.current;
    for (let guard = 0; guard < 200; guard += 1) {
      const response = await api.listScanImages(scanId, { afterIndex: after, limit: PAGE_SIZE });
      if (response.images.length === 0) {
        // No new pins. Sizes may still have filled in on pins we already
        // show. Refresh those from the latest rows, but only when the
        // probe has had a chance to run. This keeps the size text fresh
        // without a full reload on every check.
        const refreshed = await api.listScanImages(scanId, { afterIndex: -1, limit: PAGE_SIZE });
        if (refreshed.images.length > 0) {
          setImages((previous) => {
            const byId = new Map(refreshed.images.map((image) => [image.id, image]));
            let changed = false;
            const next = previous.map((image) => {
              const fresh = byId.get(image.id);
              if (!fresh) return image;
              if (fresh.width !== image.width || fresh.height !== image.height) changed = true;
              return fresh.width !== image.width || fresh.height !== image.height ? fresh : image;
            });
            return changed ? next : previous;
          });
        }
        break;
      }
      const newMax = response.images.reduce((max, image) => Math.max(max, image.discoveryIndex), after);
      lastIndexRef.current = newMax;
      setImages((previous) => {
        const known = new Set(previous.map((image) => image.id));
        const additions = response.images.filter((image) => !known.has(image.id));
        if (additions.length === 0) return previous;
        return [...previous, ...additions];
      });
      after = newMax;
      if (response.images.length < PAGE_SIZE) break;
    }
  }, [scanId, metaLoading]);

  usePolling(fetchNewImages, 800, live && !metaLoading);

  // When a live scan stops or finishes, fetch any last images committed before the status changed.
  useEffect(() => {
    if (!live && !metaLoading) {
      void fetchNewImages().catch(() => undefined);
    }
  }, [live, metaLoading, fetchNewImages]);

  const filtered = useMemo(() => {
    const minW = Math.max(0, Number.parseInt(minWidth, 10) || 0);
    const minH = Math.max(0, Number.parseInt(minHeight, 10) || 0);
    const area = (image: ImageRecord) => (image.width ?? 0) * (image.height ?? 0);

    const term = searchQuery.trim().toLowerCase();
    return images
      .filter((image) => {
        if (term) {
          const haystack = `${image.title} ${image.pinId} ${image.sourceBoard} ${image.imageUrl}`.toLowerCase();
          if (!haystack.includes(term)) return false;
        }
        if (mediaTypeFilter === 'images' && image.mediaKind !== 'image') return false;
        if (mediaTypeFilter === 'videos' && image.mediaKind !== 'video') return false;
        if (formatFilter !== 'any' && image.format !== formatFilter) return false;
        if ((image.width ?? 0) < minW) return false;
        if ((image.height ?? 0) < minH) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortOrder === 'resolution-desc') return area(b) - area(a) || a.discoveryIndex - b.discoveryIndex;
        if (sortOrder === 'resolution-asc') return area(a) - area(b) || a.discoveryIndex - b.discoveryIndex;
        return a.discoveryIndex - b.discoveryIndex;
      });
  }, [images, minWidth, minHeight, formatFilter, mediaTypeFilter, sortOrder, searchQuery]);

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE);
  }, [scanId, minWidth, minHeight, formatFilter, mediaTypeFilter, sortOrder, searchQuery]);

  const visible = filtered.slice(0, visibleCount);

  // Keep loading more cards as the sentinel near the end enters the viewport.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || visibleCount >= filtered.length || metaLoading) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((count) => Math.min(filtered.length, count + INITIAL_VISIBLE));
        }
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visibleCount, filtered.length, metaLoading, scanId]);

  const toggleSelected = (id: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const image of filtered) next.add(image.id);
      return next;
    });
  };

  const deselectAll = () => setSelected(new Set());

  const invertFiltered = () => {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const image of filtered) {
        if (next.has(image.id)) next.delete(image.id);
        else next.add(image.id);
      }
      return next;
    });
  };

  const clearFilters = () => {
    setMinWidth('');
    setMinHeight('');
    setFormatFilter('any');
    setMediaTypeFilter('all');
    setSortOrder('discovery');
    setSearchQuery('');
  };

  const startDownload = async (imageIds: string[] | null) => {
    if (starting) return;
    setDownloadError(null);
    setStarting(true);
    try {
      const job = await api.createDownloadJob({ scanId, imageIds, zip: zipPreferred });
      navigate(`/downloads?job=${encodeURIComponent(job.id)}`);
    } catch (error) {
      setDownloadError(messageOf(error, 'Could not start the download.'));
      setStarting(false);
    }
  };

  if (metaLoading) {
    return (
      <div aria-busy="true" aria-label="Loading images">
        <div className="card mb-5 h-[108px] animate-pulse bg-zinc-100/70 dark:bg-zinc-900/50" />
        <div className="columns-2 gap-4 md:columns-3 xl:columns-4 2xl:columns-5">
          {[220, 320, 260, 360, 280, 200, 340, 240, 300, 230].map((height, index) => (
            <div
              key={index}
              className="mb-4 break-inside-avoid overflow-hidden rounded-2xl border border-zinc-200/70 bg-white dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="animate-pulse bg-zinc-100 dark:bg-zinc-800" style={{ height }} />
              <div className="space-y-2 p-3">
                <div className="h-3 w-2/3 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                <div className="h-2.5 w-1/2 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (metaError) {
    return (
      <div className="card flex flex-col items-center px-6 py-10 text-center" role="alert">
        <p className="text-sm font-medium text-red-700 dark:text-red-300">{metaError}</p>
        <button type="button" className="btn btn-secondary btn-sm mt-4" onClick={() => setReloadKey((key) => key + 1)}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Try again
        </button>
      </div>
    );
  }

  if (images.length === 0) {
    const paused = scanStatus === 'paused';
    const title = paused
      ? 'Collection paused'
      : live
        ? 'Waiting for the first images'
        : scanStatus === 'restricted'
          ? 'No images available'
          : scanStatus === 'failed'
            ? 'No images were discovered'
            : scanStatus === 'interrupted'
              ? 'The scan was interrupted'
              : 'No accessible images found';
    const text = paused
      ? 'Collection is paused. Use Resume on the scan page or in the Pinterest tab panel to continue.'
      : live
        ? 'The collection is running. Images and videos appear here as soon as the extension saves them. If nothing appears, open the Pinterest tab and check its panel.'
        : scanStatus === 'restricted'
        ? 'The scan stopped because access was restricted. PinFetch does not bypass logins, CAPTCHAs, or rate limits.'
        : scanStatus === 'completed'
          ? 'The page returned no images that passed the current format and minimum-size filters. Try lowering the minimum dimensions in Settings.'
          : 'This scan did not produce any images. You can start a new scan from the Home page.';
    return (
      <EmptyState icon={Images} title={title}>
        {text}
      </EmptyState>
    );
  }

  const videoCount = images.filter((image) => image.mediaKind === 'video').length;
  const previewImage = previewId ? images.find((image) => image.id === previewId) ?? null : null;
  const filtersActive =
    minWidth !== '' ||
    minHeight !== '' ||
    formatFilter !== 'any' ||
    mediaTypeFilter !== 'all' ||
    sortOrder !== 'discovery' ||
    searchQuery.trim() !== '';
  const allFilteredSelected = filtered.length > 0 && filtered.every((image) => selected.has(image.id));

  return (
    <div>
      <div className="card mb-5 p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-50 to-rose-50 text-brand-700 ring-1 ring-inset ring-brand-100/80 dark:from-brand-950/50 dark:to-zinc-900 dark:text-brand-300 dark:ring-brand-900/50">
              <Images className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {images.length.toLocaleString()} item{images.length === 1 ? '' : 's'} discovered
                {videoCount > 0 ? ` · ${videoCount.toLocaleString()} video${videoCount === 1 ? '' : 's'}` : ''}
              </p>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                {filtered.length === images.length
                  ? 'No filters applied'
                  : `${filtered.length.toLocaleString()} of ${images.length.toLocaleString()} match your filters`}
                {' · '}
                <span className={selected.size > 0 ? 'font-semibold text-brand-700 dark:text-brand-300' : ''}>
                  {selected.size.toLocaleString()} selected
                </span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={selectAllFiltered}
              disabled={filtered.length === 0 || allFilteredSelected}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Select all
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={invertFiltered}
              disabled={filtered.length === 0}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Invert selection
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={deselectAll}
              disabled={selected.size === 0}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Deselect all
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-4 border-t border-zinc-100 pt-4 xl:flex-row xl:items-end xl:justify-between dark:border-zinc-800">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Search
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Title or pin"
                className="input-sm w-36"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Min width
              <input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={minWidth}
                onChange={(event) => setMinWidth(event.target.value)}
                placeholder="0"
                className="input-sm w-24"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Min height
              <input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={minHeight}
                onChange={(event) => setMinHeight(event.target.value)}
                placeholder="0"
                className="input-sm w-24"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Type
              <select
                value={mediaTypeFilter}
                onChange={(event) => setMediaTypeFilter(event.target.value as MediaTypeFilter)}
                className="select w-28 text-xs py-2"
              >
                <option value="all">All items</option>
                <option value="images">Images only</option>
                <option value="videos">Videos only</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Format
              <select
                value={formatFilter}
                onChange={(event) => setFormatFilter(event.target.value as FormatFilter)}
                className="select w-28 text-xs py-2"
              >
                <option value="any">Any format</option>
                <option value="jpg">JPG</option>
                <option value="jpeg">JPEG</option>
                <option value="png">PNG</option>
                <option value="webp">WebP</option>
                <option value="mp4">MP4 video</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Sort by
              <select
                value={sortOrder}
                onChange={(event) => setSortOrder(event.target.value as SortOrder)}
                className="select w-44 text-xs py-2"
              >
                <option value="discovery">Discovery order</option>
                <option value="resolution-desc">Highest resolution</option>
                <option value="resolution-asc">Lowest resolution</option>
              </select>
            </label>
            {filtersActive ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Clear filters
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-600 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={zipPreferred}
                onChange={(event) => setZipPreferred(event.target.checked)}
                className="h-4 w-4 rounded border-zinc-300 accent-brand-600"
              />
              <FileArchive className="h-3.5 w-3.5" aria-hidden="true" />
              ZIP archive
            </label>
            <button
              type="button"
              className="btn btn-secondary sm:px-4 sm:py-2.5 sm:text-sm"
              onClick={() => void startDownload(Array.from(selected))}
              disabled={selected.size === 0 || starting}
            >
              {starting ? (
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4" aria-hidden="true" />
              )}
              Download selected{selected.size > 0 ? ` (${selected.size.toLocaleString()})` : ''}
            </button>
            <button
              type="button"
              className="btn btn-primary sm:px-4 sm:py-2.5 sm:text-sm"
              onClick={() => void startDownload(null)}
              disabled={starting || images.length === 0}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Download all
            </button>
          </div>
        </div>

        {downloadError ? (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            {downloadError}
          </p>
        ) : null}
      </div>

      {filtered.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
          <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">No items match these filters.</p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Try lowering the minimum width or height, or choose “Any format” and “All items”.
          </p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>
            Clear filters
          </button>
        </div>
      ) : (
        <>
          <div className="columns-2 gap-4 md:columns-3 xl:columns-4 2xl:columns-5">
            {visible.map((image) => (
              <ImageCard
                key={image.id}
                image={image}
                selected={selected.has(image.id)}
                onToggle={() => toggleSelected(image.id)}
                onPreview={() => setPreviewId(image.id)}
              />
            ))}
          </div>
          {filtered.length > visibleCount ? (
            <div ref={sentinelRef} className="flex flex-col items-center gap-2 py-4">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setVisibleCount((count) => Math.min(filtered.length, count + INITIAL_VISIBLE))}
              >
                Show more images
              </button>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Showing {visible.length.toLocaleString()} of {filtered.length.toLocaleString()}
              </p>
            </div>
          ) : (
            <p className="mt-1 text-center text-[11px] text-zinc-500 dark:text-zinc-400">
              Showing all {filtered.length.toLocaleString()} item{filtered.length === 1 ? '' : 's'}
            </p>
          )}
        </>
      )}

      {previewImage ? (
        <PreviewModal
          image={previewImage}
          selected={selected.has(previewImage.id)}
          downloadBusy={starting}
          onClose={() => setPreviewId(null)}
          onToggleSelect={() => toggleSelected(previewImage.id)}
          onDownload={() => void startDownload([previewImage.id])}
        />
      ) : null}
    </div>
  );
}
