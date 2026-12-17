import { useEffect, useState } from 'react';
import { Check, Clapperboard, Download, ExternalLink, ImageOff, LoaderCircle, X } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDuration, formatLabel, formatResolution } from '@/lib/format';
import type { ImageRecord } from '@/types';

interface PreviewModalProps {
  image: ImageRecord;
  selected: boolean;
  downloadBusy: boolean;
  onClose: () => void;
  onToggleSelect: () => void;
  onDownload: () => void;
}

export function PreviewModal({
  image,
  selected,
  downloadBusy,
  onClose,
  onToggleSelect,
  onDownload,
}: PreviewModalProps) {
  const isVideo = image.mediaKind === 'video';
  const isHlsVideo = isVideo && /\.m3u8(?:\?|$)/i.test(image.imageUrl);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [image.id]);


  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  const duration = formatDuration(image.durationSeconds);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/85 p-3 backdrop-blur-md sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={isVideo ? 'Video preview' : 'Image preview'}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="relative flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-white/10 bg-white shadow-2xl md:grid md:grid-cols-[minmax(0,1fr)_330px] dark:bg-zinc-900">
        <div className="relative flex min-h-[220px] flex-1 items-center justify-center overflow-hidden bg-zinc-950 md:max-h-[94vh]">
          {!loaded && !failed ? (
            <span className="absolute inset-0 flex items-center justify-center text-zinc-400">
              <LoaderCircle className="h-6 w-6 animate-spin" aria-hidden="true" />
            </span>
          ) : null}
          {failed ? (
            <div className="flex flex-col items-center gap-2 px-6 py-16 text-center text-zinc-400">
              <ImageOff className="h-8 w-8" aria-hidden="true" />
              <p className="text-sm">The preview could not be loaded.</p>
              <p className="max-w-xs text-xs text-zinc-400">
                The {isVideo ? 'video' : 'image'} URL may have expired. You can still try downloading it, or collect the Pinterest page again
                with the browser extension.
              </p>
            </div>
          ) : isVideo ? (
            <video
              src={isHlsVideo ? api.videoProxyUrl(image.imageUrl) : api.imageProxyUrl(image.imageUrl)}
              controls
              preload="metadata"
              playsInline
              onLoadedMetadata={() => setLoaded(true)}
              onCanPlay={() => setLoaded(true)}
              onError={() => setFailed(true)}
              className={`max-h-[44vh] w-auto max-w-full object-contain transition-opacity duration-300 md:max-h-[94vh] ${
                loaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          ) : (
            <img
              src={api.imageProxyUrl(image.thumbnailUrl || image.imageUrl)}
              alt={image.title || `Pinterest pin ${image.pinId}`}
              onLoad={() => setLoaded(true)}
              onError={() => setFailed(true)}
              className={`max-h-[44vh] w-auto max-w-full object-contain transition-opacity duration-300 md:max-h-[94vh] ${
                loaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}
        </div>

        <div className="scrollbar-thin flex max-h-[46vh] flex-col overflow-y-auto bg-gradient-to-b from-white to-zinc-50/60 p-5 md:max-h-[94vh] dark:from-zinc-900 dark:to-zinc-950/40">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500 dark:text-zinc-400">
                {isVideo ? 'Video preview' : 'Pin preview'}
              </p>
              <h2 className="mt-1 text-base font-semibold leading-snug text-zinc-900 dark:text-zinc-100">
                {image.title || `Pin ${image.pinId}`}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              autoFocus
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              aria-label="Close preview"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <dl className="mt-5 grid grid-cols-2 gap-x-3 gap-y-3 text-xs">
            <div>
              <dt className="text-zinc-500 dark:text-zinc-400">Type</dt>
              <dd className="mt-0.5 inline-flex items-center gap-1.5 font-medium text-zinc-800 dark:text-zinc-200">
                {isVideo ? <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                {isVideo ? 'Video' : 'Image'}{duration ? ` · ${duration}` : ''}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500 dark:text-zinc-400">Resolution</dt>
              <dd className="mt-0.5 font-medium text-zinc-800 dark:text-zinc-200">
                {formatResolution(image.width, image.height)}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500 dark:text-zinc-400">Format</dt>
              <dd className="mt-0.5 font-medium text-zinc-800 dark:text-zinc-200">{formatLabel(image.format)}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-zinc-500 dark:text-zinc-400">Source board</dt>
              <dd className="mt-0.5 truncate font-medium text-zinc-800 dark:text-zinc-200" title={image.sourceBoard}>
                {image.sourceBoard || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500 dark:text-zinc-400">Quality</dt>
              <dd className="mt-0.5 font-medium text-zinc-800 dark:text-zinc-200">
                {isVideo ? 'Full video (MP4)' : image.isOriginal ? 'Original URL' : 'Largest available'}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500 dark:text-zinc-400">Pin ID</dt>
              <dd className="mt-0.5 truncate font-mono text-[11px] font-medium text-zinc-800 dark:text-zinc-200">
                {image.pinId}
              </dd>
            </div>
          </dl>

          {image.description ? (
            <p className="mt-4 line-clamp-4 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              {image.description}
            </p>
          ) : null}

          <div className="mt-6 space-y-2.5 md:mt-auto md:pt-6">
            <button type="button" onClick={onDownload} disabled={downloadBusy} className="btn btn-primary w-full">
              <Download className="h-4 w-4" aria-hidden="true" />
              {downloadBusy ? 'Starting…' : isVideo ? 'Download this video' : 'Download this image'}
            </button>
            <button type="button" onClick={onToggleSelect} className="btn btn-secondary w-full">
              {selected ? <Check className="h-4 w-4" aria-hidden="true" /> : null}
              {selected ? 'Selected' : 'Select for bulk download'}
            </button>
            <a href={image.pinUrl} target="_blank" rel="noreferrer" className="btn btn-ghost w-full text-xs">
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              Open source pin
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
