import { useState } from 'react';
import { Check, ExternalLink, ImageOff, Maximize2, Play } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDuration, formatLabel, formatResolution, imageDownloadStatusMeta } from '@/lib/format';
import type { ImageRecord } from '@/types';

interface ImageCardProps {
  image: ImageRecord;
  selected: boolean;
  onToggle: () => void;
  onPreview: () => void;
}

export function ImageCard({ image, selected, onToggle, onPreview }: ImageCardProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const status = imageDownloadStatusMeta(image.downloadStatus);
  const title = image.title.trim();
  const isVideo = image.mediaKind === 'video';
  const duration = formatDuration(image.durationSeconds);

  return (
    <article
      className={`group relative mb-4 break-inside-avoid overflow-hidden rounded-2xl border bg-white shadow-soft transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lift dark:bg-zinc-900 ${
        selected
          ? 'border-brand-500 ring-2 ring-brand-500/30'
          : 'border-zinc-200/80 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700'
      }`}
    >
      <div className="relative bg-zinc-100 dark:bg-zinc-800/80">
        <button
          type="button"
          onClick={onPreview}
          className="relative block w-full cursor-zoom-in overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
          aria-label={`Preview ${title || `pin ${image.pinId}`}`}
        >
          {failed ? (
            <div className="flex aspect-[4/5] w-full flex-col items-center justify-center gap-2 text-zinc-500 dark:text-zinc-400">
              <ImageOff className="h-7 w-7" aria-hidden="true" />
              <span className="text-xs">Preview unavailable</span>
            </div>
          ) : (
            <img
              src={api.imageProxyUrl(image.thumbnailUrl || image.imageUrl)}
              alt={title || `Pinterest pin ${image.pinId}`}
              loading="lazy"
              decoding="async"
              onLoad={() => setLoaded(true)}
              onError={() => setFailed(true)}
              className={`block h-auto w-full bg-zinc-100 object-cover transition-all duration-300 group-hover:scale-[1.02] dark:bg-zinc-800 ${
                loaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}
          {!loaded && !failed ? (
            <span className="pointer-events-none absolute inset-0 block bg-zinc-100 dark:bg-zinc-800" aria-hidden="true" />
          ) : null}
          {!failed ? (
            <span className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-zinc-950/45 via-zinc-950/10 to-transparent pb-3 pt-10 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-[11px] font-semibold text-zinc-800 shadow-sm backdrop-blur dark:bg-zinc-900/95 dark:text-zinc-100">
                <Maximize2 className="h-3 w-3" aria-hidden="true" />
                Preview
              </span>
            </span>
          ) : null}
        </button>

        <button
          type="button"
          role="checkbox"
          aria-checked={selected}
          aria-label={selected ? 'Deselect image' : 'Select image'}
          onClick={(event) => {
            event.stopPropagation();
            onToggle();
          }}
          className={`absolute left-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-lg border shadow-sm backdrop-blur transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
            selected
              ? 'border-brand-600 bg-brand-600 text-white'
              : 'border-white/70 bg-white/85 text-transparent hover:bg-white dark:border-zinc-600 dark:bg-zinc-900/80 dark:hover:bg-zinc-900'
          }`}
        >
          <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
        </button>

        <span
          className={`pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-semibold uppercase tracking-wide shadow-sm backdrop-blur ${
            isVideo
              ? 'bg-zinc-900/75 text-white'
              : image.isOriginal
                ? 'bg-white/90 text-zinc-800 dark:bg-zinc-900/85 dark:text-zinc-100'
                : 'bg-zinc-900/65 text-white'
          }`}
          title={
            isVideo
              ? 'Video pin. Click to preview and play.'
              : image.isOriginal
                ? 'The original-size image URL was found on the Pinterest page.'
                : 'No original URL was available. This is the largest variant with verified dimensions.'
          }
        >
          {isVideo ? (
            <>
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
              Video{duration ? ` · ${duration}` : ''}
            </>
          ) : image.isOriginal ? (
            'Original'
          ) : (
            'Largest'
          )}
        </span>
      </div>

      <div className="px-3.5 py-3">
        {title ? (
          <p className="line-clamp-1 text-xs font-medium text-zinc-800 dark:text-zinc-200" title={title}>
            {title}
          </p>
        ) : null}
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span className="font-medium text-zinc-700 dark:text-zinc-300">
              {formatResolution(image.width, image.height)}
            </span>
            <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
              {formatLabel(image.format)}
            </span>
            {status ? (
              <span className={`inline-flex items-center gap-1 font-medium ${status.textClass}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${status.dotClass}`} aria-hidden="true" />
                {status.label}
              </span>
            ) : null}
          </div>
          <a
            href={image.pinUrl}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => event.stopPropagation()}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            title="Open the source pin on Pinterest"
            aria-label="Open the source pin on Pinterest"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      </div>
    </article>
  );
}
