import { randomUUID } from 'node:crypto';
import type { NormalizedImage, ParsedPinterestUrl, ScanRecord, ScanStatus } from '../../models/types.js';
import { ValidationError } from '../../utils/errors.js';
import { parsePinterestUrl, UrlValidationError } from '../../utils/url.js';
import type { SettingsService } from '../settings/settings.service.js';
import type { NewScanImage, ScanRepository } from '../storage/scan.repository.js';
import { imageUrlKey, normalizeCustomItem } from './normalizer.js';

/** Server-side probe: read the true width and height from the image file header. */
export interface DimensionProbe {
  probe(url: string, format: string): Promise<{ width: number; height: number } | null>;
}

interface ScanServiceDeps {
  repo: ScanRepository;
  settings: SettingsService;
  probeDimensions?: DimensionProbe;
}

const TERMINAL_STATUSES: ScanStatus[] = ['completed', 'stopped', 'restricted', 'failed', 'interrupted'];

const MAX_BROWSER_IMPORT_ITEMS = 20_000;

export interface BrowserImportResult {
  scan: ScanRecord;
  added: number;
  duplicatesSkipped: number;
  filteredOut: number;
  limitReached: boolean;
  terminal?: boolean;
}

export interface BrowserImportOptions {
  scanId?: string | null;
  complete?: boolean;
}

export type BrowserFinishStatus = 'completed' | 'stopped' | 'restricted' | 'failed';

export function isTerminalScanStatus(status: ScanStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export class ScanService {
  constructor(private readonly deps: ScanServiceDeps) {}

  /** Create a queued gallery session for a Pinterest board URL. The browser
   *  extension opens the board in a Pinterest tab and fills the session. */
  createBoardScan(rawUrl: unknown): ScanRecord {
    const value = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!value) throw new ValidationError('Paste a Pinterest board URL first.');
    let target: ParsedPinterestUrl;
    try {
      target = parsePinterestUrl(value);
    } catch (error) {
      if (error instanceof UrlValidationError) throw new ValidationError(error.message, 'INVALID_URL');
      throw error;
    }
    if (target.kind !== 'board' || !target.username || !target.boardSlug) {
      throw new ValidationError('That is not a Pinterest board URL. Example: https://www.pinterest.com/username/board-name/');
    }
    const boardName = target.boardSlug.replace(/[-_]+/g, ' ').trim() || target.boardSlug;
    return this.deps.repo.createScan({
      kind: 'board',
      sourceUrl: target.originalUrl,
      canonicalUrl: target.canonicalUrl,
      sourceName: boardName.slice(0, 160),
      query: null,
      status: 'queued',
    });
  }

  /** Create a queued gallery session for a Pinterest search. The browser
   *  extension then fills it with images from a Pinterest tab. */
  createSearchScan(rawQuery: unknown): ScanRecord {
    let query = typeof rawQuery === 'string' ? rawQuery.trim().replace(/\s+/g, ' ') : '';
    if (!query) throw new ValidationError('Type what you want to find on Pinterest first.');
    // If someone pastes a Pinterest search link, use its q= phrase.
    for (let depth = 0; depth < 3 && /^https?:\/\//i.test(query); depth += 1) {
      let parsedLink: ParsedPinterestUrl;
      try {
        parsedLink = parsePinterestUrl(query);
      } catch (error) {
        if (error instanceof UrlValidationError) throw new ValidationError(error.message, 'INVALID_URL');
        throw error;
      }
      if (parsedLink.kind !== 'search' || !parsedLink.query) {
        throw new ValidationError('That is a Pinterest link, not a search phrase. Use the Board link tab for a board.', 'INVALID_URL');
      }
      query = parsedLink.query.trim().replace(/\s+/g, ' ');
    }
    if (/^https?:\/\//i.test(query)) {
      throw new ValidationError('That link contains another link. Paste the Pinterest search link once.', 'INVALID_URL');
    }
    if (!query) throw new ValidationError('Type what you want to find on Pinterest first.');
    if (query.length > 200) throw new ValidationError('Keep the search under 200 characters.');
    let target: ParsedPinterestUrl;
    try {
      target = parsePinterestUrl(
        `https://www.pinterest.com/search/pins/?q=${encodeURIComponent(query)}`,
      );
    } catch (error) {
      if (error instanceof UrlValidationError) throw new ValidationError(error.message, 'INVALID_URL');
      throw error;
    }
    return this.deps.repo.createScan({
      kind: target.kind,
      sourceUrl: target.originalUrl,
      canonicalUrl: target.canonicalUrl,
      sourceName: query,
      query,
      status: 'queued',
    });
  }

  /** Claim a queued search so only one background tab opens for it. */
  claimSearchScan(
    scanId: string,
  ): { scan: ScanRecord; claimed: boolean } | null {
    const scan = this.deps.repo.getScan(scanId);
    if (!scan) return null;
    if (scan.status !== 'queued') return { scan, claimed: false };
    const claimed = this.deps.repo.setRunning(scan.id) ?? scan;
    return { scan: claimed, claimed: true };
  }

  listPendingSearches(limit = 5): ScanRecord[] {
    return this.deps.repo.listQueuedScans(limit);
  }

  finishBrowserScan(
    scanId: string,
    status: BrowserFinishStatus,
    options: { error?: string | null; stopReason?: string | null } = {},
  ): ScanRecord | null {
    const scan = this.deps.repo.getScan(scanId);
    if (!scan) return null;
    if (isTerminalScanStatus(scan.status)) return scan;
    this.deps.repo.finishScan(scan.id, status, {
      error: options.error ?? null,
      stopReason: options.stopReason ?? (status === 'completed' ? 'browser_import' : null),
    });
    return this.deps.repo.getScan(scan.id);
  }

  /**
   * Import pin records that the user's browser extension read from a Pinterest page
   * open in the user's own browser. No Pinterest crawling happens on the server.
   */
  async importFromBrowser(
    rawUrl: string,
    rawItems: unknown[],
    rawSourceName?: unknown,
    options: BrowserImportOptions = { scanId: null, complete: false },
  ): Promise<BrowserImportResult> {
    const cleanedSourceName =
      typeof rawSourceName === 'string'
        ? rawSourceName
            .trim()
            .replace(/\s*[|\-–]\s*Pinterest\s*$/i, '')
            .trim()
        : '';
    let urlToParse = rawUrl;
    // Newer Pinterest search pages can hide the q= term in the address bar.
    if (cleanedSourceName) {
      try {
        const candidate = new URL(rawUrl);
        if (/\/search\//i.test(candidate.pathname) && !candidate.searchParams.get('q')) {
          candidate.searchParams.set('q', cleanedSourceName.slice(0, 200));
          urlToParse = candidate.href;
        }
      } catch {
        // parsePinterestUrl below reports the invalid URL.
      }
    }

    let target: ParsedPinterestUrl;
    try {
      target = parsePinterestUrl(urlToParse);
    } catch (error) {
      if (error instanceof UrlValidationError) {
        throw new ValidationError(error.message, 'INVALID_URL');
      }
      throw error;
    }
    if (!Array.isArray(rawItems)) {
      throw new ValidationError('items must be an array.');
    }
    if (rawItems.length > MAX_BROWSER_IMPORT_ITEMS) {
      throw new ValidationError(`Too many items in one import. The maximum is ${MAX_BROWSER_IMPORT_ITEMS}.`);
    }

    const settings = this.deps.settings.getEffective();
    const repo = this.deps.repo;
    const sourceName = cleanedSourceName ? cleanedSourceName.slice(0, 160) : target.suggestedName;
    const ctx = { provider: 'browser', fallbackSourceBoard: sourceName };

    let filteredOut = 0;
    const normalized: NormalizedImage[] = [];
    for (const raw of rawItems) {
      const image = normalizeCustomItem(raw, ctx);
      if (!image) {
        filteredOut += 1;
        continue;
      }
      // Apply the collection filters before saving the pin.
      if (settings.mediaFilter === 'images' && image.mediaKind === 'video') {
        filteredOut += 1;
        continue;
      }
      if (settings.mediaFilter === 'videos' && image.mediaKind === 'image') {
        filteredOut += 1;
        continue;
      }
      // Filter known sizes here. Pins without a true size are checked after
      // the background image probe reads the original file header, so a
      // small thumbnail size from a hidden tab never drops a large pin.
      if (this.isBelowMinimum(image, settings)) {
        filteredOut += 1;
        continue;
      }
      normalized.push(image);
    }

    const explicitScan = options.scanId ? repo.getScan(options.scanId) : null;
    if (options.scanId && !explicitScan) {
      throw new ValidationError('That scan session does not exist. Start the search again.');
    }
    if (explicitScan && isTerminalScanStatus(explicitScan.status)) {
      throw new ValidationError('That scan session has finished. Start a new search.');
    }
    // Manual button clicks append to the latest scan for this page.
    // Searches started from PinFetch always write into their own scan id.
    let scan = explicitScan ?? repo.findBrowserScan(target.canonicalUrl);
    const existing = scan ? repo.getAllImages(scan.id) : [];
    const existingCount = existing.length;
    const seenPinIds = new Set(existing.map((image) => image.pinId));
    const existingByPinId = new Map(existing.map((image) => [image.pinId, image]));
    const seenImageKeys = new Set(existing.map((image) => imageUrlKey(image.imageUrl)));
    let nextDiscoveryIndex = existing.reduce((max, image) => Math.max(max, image.discoveryIndex), -1) + 1;
    let duplicatesSkipped = 0;
    let limitReached = false;
    const upgrades: {
      id: string;
      videoUrl: string;
      width: number | null;
      height: number | null;
      durationSeconds: number | null;
    }[] = [];
    const discoveredAt = new Date().toISOString();
    const newImages: NewScanImage[] = []; 

    for (const image of normalized) {
      if (seenPinIds.has(image.pinId)) {
        const prior = existingByPinId.get(image.pinId);
        if (settings.mediaFilter === 'images' && image.mediaKind === 'video') {
          filteredOut += 1;
          continue;
        }
        if (prior && prior.mediaKind === 'image' && image.mediaKind === 'video') {
          seenImageKeys.add(imageUrlKey(image.imageUrl));
          upgrades.push({
            id: prior.id,
            videoUrl: image.imageUrl,
            width: image.width,
            height: image.height,
            durationSeconds: image.durationSeconds,
          });
        } else if (prior && prior.mediaKind === 'video' && image.mediaKind === 'video') {
          const priorHls = /\.m3u8(?:\?|$)/i.test(prior.imageUrl);
          const newMp4 = /\.mp4(?:\?|$)/i.test(image.imageUrl);
          if (priorHls && newMp4 && prior.imageUrl !== image.imageUrl) {
            seenImageKeys.add(imageUrlKey(image.imageUrl));
            upgrades.push({
              id: prior.id,
              videoUrl: image.imageUrl,
              width: image.width,
              height: image.height,
              durationSeconds: image.durationSeconds,
            });
          } else {
            duplicatesSkipped += 1;
          }
        } else {
          duplicatesSkipped += 1;
        }
        continue;
      }
      const imageKey = imageUrlKey(image.imageUrl);
      if (settings.autoDedupe && seenImageKeys.has(imageKey)) {
        duplicatesSkipped += 1;
        continue;
      }
      if (settings.autoDedupe && repo.hasDuplicateInOtherScans(image.pinId, imageKey, scan?.id ?? null)) {
        duplicatesSkipped += 1;
        continue;
      }
      if (existingCount + newImages.length >= settings.maxImagesPerScan) {
        limitReached = true;
        break;
      }
      seenPinIds.add(image.pinId);
      seenImageKeys.add(imageKey);
            newImages.push({
        id: randomUUID(),
        discoveryIndex: nextDiscoveryIndex++,
        pinId: image.pinId,
        pinUrl: image.pinUrl,
        imageUrl: image.imageUrl,
        imageKey,
        thumbnailUrl: image.thumbnailUrl,
        width: image.width,
        height: image.height,
        format: image.format,
        mediaKind: image.mediaKind,
        durationSeconds: image.durationSeconds,
        sourceBoard: image.sourceBoard || sourceName,
        title: image.title,
        description: image.description,
        isOriginal: image.isOriginal,
        quality: image.quality,
        provider: image.provider,
        discoveredAt,
      });
    }

    if (!scan) {
      const byUrl = explicitScan ? null : repo.findBrowserScan(target.canonicalUrl);
      if (byUrl) scan = byUrl;
    }
    if (!scan) {
      scan = repo.createScan({
        kind: target.kind,
        sourceUrl: target.originalUrl,
        canonicalUrl: target.canonicalUrl,
        sourceName,
        query: target.query ?? null,
        status: 'queued',
      });
      repo.setRunning(scan.id);
    } else if (scan.status !== 'running' && scan.status !== 'paused') {
      scan = repo.reopenScan(scan.id) ?? scan;
    }
    for (const upgrade of upgrades) {
      repo.updateImageToVideo(upgrade.id, upgrade);
    }
    repo.commitScanPage(scan.id, {
      newImages,
      pagesProcessed: scan.pagesProcessed + 1,
      imagesFound: existingCount + newImages.length,
      videosFound: repo.countVideos(scan.id) + newImages.filter((image) => image.mediaKind === 'video').length,
      duplicatesSkipped: scan.duplicatesSkipped + duplicatesSkipped,
      filteredOut: scan.filteredOut + filteredOut,
      nextCursor: null,
      sourceName,
    });
    // The extension often cannot read the size of the original file from a
    // hidden tab. The server probes the file headers itself, so every saved
    // pin gets its true width and height. Probing runs in the background:
    // the import returns at once and each measured size is saved as it lands.
    if (this.deps.probeDimensions && newImages.length > 0) {
      const probe = this.deps.probeDimensions;
      const pending = newImages.filter(
        (image) => image.mediaKind !== 'video' && (image.width === null || image.height === null),
      );
      void (async () => {
        const queue = pending.slice();
        const workers = Array.from({ length: 6 }, async () => {
          for (;;) {
            const image = queue.shift();
            if (!image) return;
            try {
              // Measure the saved original file only. Never the thumbnail:
              // a thumbnail size is not the true size of the original.
              const measured = await probe.probe(image.imageUrl, image.format);
              if (measured) {
                image.width = measured.width;
                image.height = measured.height;
                if (this.isBelowMinimum(image, settings)) {
                  repo.removeImageAsFiltered(scan!.id, image.id);
                } else {
                  repo.updateImageDimensions(image.id, measured.width, measured.height);
                }
              }
            } catch {
              // Best effort. Downloading the file also fills the size later.
            }
          }
        });
        await Promise.all(workers);
      })();
    }

    const complete = options.complete && !limitReached;
    const terminal = complete || limitReached;
    if (terminal) {
      repo.finishScan(scan.id, 'completed', {
        stopReason: limitReached ? 'limit_reached' : 'browser_import',
      });
    }
    return {
      scan: repo.getScan(scan.id)!,
      added: newImages.length,
      duplicatesSkipped,
      filteredOut,
      limitReached,
      terminal,
    };
  }

  /** Hold a running scan. The Pinterest tab stays open and waits. */
  pauseScan(id: string): ScanRecord | null {
    const scan = this.deps.repo.getScan(id);
    if (!scan) return null;
    if (scan.status !== 'running') return scan;
    return this.deps.repo.pauseScan(id) ?? scan;
  }

  /** Continue a paused scan in the same Pinterest tab. */
  resumeScan(id: string): ScanRecord | null {
    const scan = this.deps.repo.getScan(id);
    if (!scan) return null;
    if (scan.status !== 'paused') return scan;
    return this.deps.repo.resumeScan(id) ?? scan;
  }

  stopScan(id: string): ScanRecord | null {
    const scan = this.deps.repo.getScan(id);
    if (!scan) return null;
    if (isTerminalScanStatus(scan.status)) return scan;
    this.deps.repo.finishScan(id, 'stopped', { error: null, stopReason: 'user' });
    return this.deps.repo.getScan(id);
  }

  deleteScan(id: string): ScanRecord | null {
    const scan = this.deps.repo.getScan(id);
    if (!scan) return null;
    if (!isTerminalScanStatus(scan.status)) {
      throw new ValidationError('Stop this scan before you delete it.');
    }
    this.deps.repo.deleteScan(id);
    return scan;
  }

  async shutdown(): Promise<void> {
    // Browser scans stay running until the extension sends finish.
    // markActiveInterrupted on startup handles a closed server.
  }

  private isBelowMinimum(image: NormalizedImage, settings: { minImageWidth: number; minImageHeight: number }): boolean {
    // Videos have no poster size rule. Images keep unknown sizes (null).
    if (image.mediaKind === 'video') return false;
    if (image.width !== null && image.width < settings.minImageWidth) return true;
    if (image.height !== null && image.height < settings.minImageHeight) return true;
    return false;
  }
}
