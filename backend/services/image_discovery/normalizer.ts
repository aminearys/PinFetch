import { createHash } from 'node:crypto';
import type { ImageFormat, ImageQuality, MediaFormat, MediaKind, NormalizedImage } from '../../models/types.js';

export const SUPPORTED_FORMATS: readonly ImageFormat[] = ['jpg', 'jpeg', 'png', 'webp'];
export const SUPPORTED_VIDEO_FORMATS: readonly MediaFormat[] = ['mp4'];
export const ALL_MEDIA_FORMATS: readonly MediaFormat[] = [...SUPPORTED_FORMATS, ...SUPPORTED_VIDEO_FORMATS];
export const HARD_MIN_DIMENSION = 32;

export interface NormalizeContext {
  provider: string;
  fallbackSourceBoard: string;
  now?: string;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveInt(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(number) || number <= 0) return null;
  return Math.trunc(number);
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

export function extractFormatFromUrl(url: string): MediaFormat | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const match = parsed.pathname.toLowerCase().match(/\.([a-z0-9]+)$/);
  if (!match) return null;
      const ext = match[1];
  return (ALL_MEDIA_FORMATS as readonly string[]).includes(ext) ? (ext as MediaFormat) : null;
}

/** Remove the fragment and validate that the image URL can be fetched over HTTP(S). */
export function normalizeFetchUrl(url: string): string | null {
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    parsed.hash = '';
    return parsed.href;
  } catch {
    return null;
  }
}

/** Stable key for duplicate image detection. Query strings and fragments are ignored. */
export function imageUrlKey(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}${parsed.pathname}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

/** Avatars and profile thumbnails use _RS size variants or the upload thumbnail path. */
export function isAvatarOrUiAsset(url: string): boolean {
  try {
    const parsed = new URL(url);
    const lowerPath = parsed.pathname.toLowerCase();
    if (/_rs\//i.test(lowerPath)) return true;
    if (/_rs\.[a-z0-9]+$/i.test(lowerPath)) return true;
    if (/_board_thumbnail_/i.test(lowerPath)) return true;
    if (/\/(?:favicon|logo|sprite)[^/]*\.(?:png|jpg|jpeg|webp|svg|ico)$/i.test(lowerPath)) return true;
    return false;
  } catch {
    return true;
  }
}

interface Candidate {
  key: string;
  url: string;
  fetchUrl: string;
  width: number | null;
  height: number | null;
  format: MediaFormat;
  isOriginal: boolean;
}

function candidateFromValue(key: string, raw: unknown, isOriginal: boolean): Candidate | null {
  if (!isRecord(raw)) return null;
  const url = asString(raw.url);
  if (!url) return null;
  const fetchUrl = normalizeFetchUrl(url);
  if (!fetchUrl) return null;
  if (isAvatarOrUiAsset(fetchUrl)) return null;
  const format = extractFormatFromUrl(fetchUrl);
  if (!format) return null;
  const width = positiveInt(raw.width);
  const height = positiveInt(raw.height);
  if ((width !== null && width < HARD_MIN_DIMENSION) || (height !== null && height < HARD_MIN_DIMENSION)) {
    return null;
  }
  return { key: key.toLowerCase(), url, fetchUrl, width, height, format, isOriginal };
}

function collectCandidates(raw: UnknownRecord): Candidate[] {
  const candidates: Candidate[] = [];
  const seen = new Set<string>();

  const add = (candidate: Candidate | null) => {
    if (!candidate) return;
    const dedupeKey = `${candidate.key}|${candidate.fetchUrl}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    candidates.push(candidate);
  };

  if (isRecord(raw.images)) {
    for (const [key, value] of Object.entries(raw.images)) {
      const lower = key.toLowerCase();
      const isOriginal = lower === 'orig' || lower === 'originals' || lower === 'original';
      if (Array.isArray(value)) {
        for (const entry of value) add(candidateFromValue(key, entry, isOriginal));
      } else {
        add(candidateFromValue(key, value, isOriginal));
      }
    }
  }

  // The single-pin endpoint exposes imageSpec_orig / imageSpec_236x fields.
  for (const [key, value] of Object.entries(raw)) {
    if (!key.startsWith('imageSpec_')) continue;
    const sizeKey = key.slice('imageSpec_'.length);
    add(candidateFromValue(sizeKey, value, sizeKey.toLowerCase() === 'orig'));
  }

  if (typeof raw.imageUrl === 'string' && candidates.length === 0) {
    add(candidateFromValue('orig', { url: raw.imageUrl, width: raw.width, height: raw.height }, true));
  }

  return candidates;
}

function chooseBestCandidate(raw: UnknownRecord): Candidate | null {
  const candidates = collectCandidates(raw);
  if (candidates.length === 0) return null;

  const originals = candidates.filter((candidate) => candidate.isOriginal);
  if (originals.length > 0) {
    originals.sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0));
    return originals[0];
  }

  // Only call a fallback image "largest available" when its dimensions are known.
  const sized = candidates
    .filter((candidate) => candidate.width !== null && candidate.height !== null)
    .filter((candidate) => (candidate.width as number) >= HARD_MIN_DIMENSION && (candidate.height as number) >= HARD_MIN_DIMENSION)
    .sort((a, b) => (b.width as number) * (b.height as number) - (a.width as number) * (a.height as number));
  return sized[0] ?? null;
}

function pickThumbnail(raw: UnknownRecord): string | null {
  if (isRecord(raw.images)) {
    for (const key of ['236x', '474x', '564x', '736x']) {
      const value = raw.images[key];
      const entries = Array.isArray(value) ? value : [value];
      for (const entry of entries) {
        if (!isRecord(entry)) continue;
        const thumbnail = asString(entry.url);
        const fetchUrl = normalizeFetchUrl(thumbnail);
        if (fetchUrl && !isAvatarOrUiAsset(fetchUrl)) return fetchUrl;
      }
    }
  }
  const spec = raw.imageSpec_236x;
  if (isRecord(spec)) {
    const fetchUrl = normalizeFetchUrl(asString(spec.url));
    if (fetchUrl && !isAvatarOrUiAsset(fetchUrl)) return fetchUrl;
  }
  return null;
}

function extractPinId(raw: UnknownRecord): string | null {
  const directCandidates = [raw.id, raw.pinId, raw.pin_id, raw.entityId];
  for (const value of directCandidates) {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) return value.trim();
  }

  const urlCandidates = [
    raw.url,
    raw.pinUrl,
    raw.pin_url,
    raw.seoUrl,
    raw.seo_url,
    isRecord(raw.pinJoin) ? raw.pinJoin.seoCanonicalUrl : undefined,
    isRecord(raw.pin_join) ? raw.pin_join.seo_canonical_url : undefined,
  ];
  for (const value of urlCandidates) {
    if (typeof value !== 'string') continue;
    const match = value.match(/\/pin\/(?:[^/?#]*--)?(\d+)/);
    if (match) return match[1];
  }
  return null;
}

function readBoardName(raw: UnknownRecord): string {
  if (isRecord(raw.board)) {
    const name = asString(raw.board.name) || asString(raw.board.title);
    if (name) return truncate(name, 160);
  }
  return '';
}

/** Normalize a raw pin object into the PinFetch image record. */
export function normalizeRawPin(raw: unknown, ctx: NormalizeContext): NormalizedImage | null {
  if (!isRecord(raw)) return null;

  const best = chooseBestCandidate(raw);
  if (!best) return null;

  const pinId = extractPinId(raw);
  if (!pinId) return null;

  const title =
    asString(raw.title) ||
    asString(raw.grid_title) ||
    asString(raw.gridTitle) ||
    asString(raw.seoTitle) ||
    asString(raw.auto_alt_text) ||
    asString(raw.autoAltText) ||
    truncate(asString(raw.description) || asString(raw.closeupDescription), 80);

  const description = truncate(
    asString(raw.description) || asString(raw.closeupDescription) || asString(raw.seoDescription),
    2000,
  );

  return {
    pinId,
    pinUrl: `https://www.pinterest.com/pin/${pinId}/`,
    imageUrl: best.fetchUrl,
    thumbnailUrl: pickThumbnail(raw),
    width: best.width,
    height: best.height,
    format: best.format,
    mediaKind: (best.format === 'mp4' ? 'video' : 'image') as MediaKind,
    durationSeconds: null,
    sourceBoard: readBoardName(raw) || truncate(ctx.fallbackSourceBoard, 160),
    title: truncate(title, 300),
    description,
    isOriginal: best.isOriginal,
    quality: best.isOriginal ? 'original' : 'largest-available',
    provider: ctx.provider,
    discoveredAt: ctx.now ?? new Date().toISOString(),
  };
}

function normalizeProvidedFormat(value: unknown): MediaFormat | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase().replace(/^\./, '');
  const mapped = lower === 'jpeg' ? 'jpeg' : lower === 'jpg' ? 'jpg' : lower === 'png' ? 'png' : lower === 'webp' ? 'webp' : lower === 'mp4' ? 'mp4' : null;
  return mapped;
}

function positiveNumber(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(number) || number <= 0 || number > 86400) return null;
  return Math.round(number * 1000) / 1000;
}

/**
 * Normalize an item sent by the browser collector.
 * The URL extension is the source of truth for the file format. The collector
 * must mark an image isOriginal: true before PinFetch labels it "Original".
 */
export function normalizeCustomItem(item: unknown, ctx: NormalizeContext): NormalizedImage | null {
  if (!isRecord(item)) return null;

  const fetchUrl = normalizeFetchUrl(asString(item.imageUrl));
  if (!fetchUrl || isAvatarOrUiAsset(fetchUrl)) return null;

  const providedFormat = normalizeProvidedFormat(item.format);
  const declaredKind = asString(item.mediaKind).toLowerCase();
  const declaredVideo = declaredKind === 'video' || item.isVideo === true;
  const formatFromUrl = extractFormatFromUrl(fetchUrl);
  const format = formatFromUrl ?? providedFormat;
  if (!format) return null;
  const isVideoFormat = format === 'mp4';
  const isVideo = isVideoFormat || (declaredVideo && !formatFromUrl);
  if (isVideo && format !== 'mp4') return null;
  if (!isVideo && isVideoFormat) return null;

  const width = positiveInt(item.width);
  const height = positiveInt(item.height);
  if ((width !== null && width < HARD_MIN_DIMENSION) || (height !== null && height < HARD_MIN_DIMENSION)) {
    return null;
  }

  let pinId = asString(item.pinId);
  if (!pinId) {
    const fromUrl = asString(item.pinUrl).match(/\/pin\/(?:[^/?#]*--)?(\d+)/);
    pinId = fromUrl ? fromUrl[1] : '';
  }
  if (!pinId || pinId.length > 128 || !/^[A-Za-z0-9_-]+$/.test(pinId)) {
    pinId = pinId ? `pin-${createHash('sha1').update(pinId).digest('hex').slice(0, 16)}` : '';
  }
  if (!pinId) return null;

  let pinUrl = asString(item.pinUrl);
  let pinHostOk = false;
  try {
    const parsedPin = new URL(pinUrl);
    pinHostOk =
      (parsedPin.protocol === 'http:' || parsedPin.protocol === 'https:') &&
      /(^|\.)pinterest\.[a-z]{2,3}(?:\.[a-z]{2})?$/i.test(parsedPin.hostname) &&
      /\/pin\//.test(parsedPin.pathname);
  } catch {
    pinHostOk = false;
  }
  if (!pinHostOk) {
    if (/^\d+$/.test(pinId)) pinUrl = `https://www.pinterest.com/pin/${pinId}/`;
    else return null;
  }

  const thumbnailCandidate = normalizeFetchUrl(asString(item.thumbnailUrl));
  const isOriginal = item.isOriginal === true;

  return {
    pinId,
    pinUrl,
    imageUrl: fetchUrl,
    thumbnailUrl: thumbnailCandidate && !isAvatarOrUiAsset(thumbnailCandidate) ? thumbnailCandidate : null,
    width,
    height,
    format,
    mediaKind: isVideo ? 'video' : 'image',
    durationSeconds: isVideo ? positiveNumber(item.durationSeconds) : null,
    sourceBoard: truncate(asString(item.sourceBoard) || ctx.fallbackSourceBoard, 160),
    title: truncate(asString(item.title), 300),
    description: truncate(asString(item.description), 2000),
    isOriginal,
    quality: isOriginal ? 'original' : 'largest-available',
    provider: ctx.provider,
    discoveredAt: ctx.now ?? new Date().toISOString(),
  };
}

export function qualityLabel(quality: ImageQuality): string {
  return quality === 'original' ? 'Original' : 'Largest available';
}
