import type { ImageFormat } from '../../models/types.js';
import type { DimensionProbe } from './scan.service.js';
import { readImageDimensions } from '../../utils/image-validation.js';

const SUPPORTED: readonly string[] = ['jpg', 'jpeg', 'png', 'webp'];

/**
 * Read the true width and height of the saved original image file from its
 * first bytes. Callers pass the saved original image URL only, never a
 * thumbnail URL: a thumbnail size is not the true size of the original.
 * Uses a Range request so only the first 64 KB are transferred.
 * Returns null on any failure; callers keep the old size.
 */
export function createDimensionProbe(): DimensionProbe {
  return {
    async probe(url: string, format: string): Promise<{ width: number; height: number } | null> {
      const fmt = (SUPPORTED.includes(format) ? format : 'jpg') as ImageFormat;
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return null;
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      if (!/(^|\.)pinimg\.com$/i.test(parsed.hostname)) return null;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      try {
        const response = await fetch(parsed.href, {
          method: 'GET',
          headers: {
            'User-Agent': 'PinFetch/1.0 (local personal downloader)',
            Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8',
            Range: 'bytes=0-65535',
          },
          redirect: 'follow',
          signal: controller.signal,
        });
        if (!response.ok || !response.body) return null;
        const buffer = Buffer.from(await response.arrayBuffer());
        return readImageDimensions(fmt, buffer);
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
