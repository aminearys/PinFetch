import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  imageUrlKey,
  normalizeCustomItem,
  normalizeRawPin,
  HARD_MIN_DIMENSION,
} from '../services/image_discovery/normalizer.js';
import { buildImageFilename, sanitizeFilenamePart, sanitizeFolderName, uniqueFilePath } from '../utils/sanitize.js';
import { hasValidImageSignature, readImageDimensions } from '../utils/image-validation.js';
import { makeTempDir } from './helpers.js';

const ctx = { provider: 'scrapecreators', fallbackSourceBoard: 'fallback-board', now: '2026-01-01T00:00:00.000Z' };

describe('raw Pinterest pin normalization', () => {
  it('prefers images.orig, keeps real dimensions, and picks a thumbnail', () => {
    const result = normalizeRawPin(
      {
        id: '3729612256605144',
        url: 'https://www.pinterest.com/pin/3729612256605144/',
        title: 'Savory Italian Pot Roast',
        description: 'A hearty recipe',
        created_at: 'Tue, 07 Jan 2025 18:23:09 +0000',
        images: {
          orig: { width: 1024, height: 1536, url: 'https://i.pinimg.com/originals/c0/ad/f4/abc.webp' },
          '736x': { width: 736, height: 1104, url: 'https://i.pinimg.com/736x/c0/ad/f4/abc.webp' },
          '236x': { width: 236, height: 354, url: 'https://i.pinimg.com/236x/c0/ad/f4/abc.webp' },
        },
        board: { name: 'Food', url: '/csadak/food/' },
      },
      ctx,
    );

    expect(result).not.toBeNull();
    expect(result).toMatchObject({
      pinId: '3729612256605144',
      pinUrl: 'https://www.pinterest.com/pin/3729612256605144/',
      imageUrl: 'https://i.pinimg.com/originals/c0/ad/f4/abc.webp',
      thumbnailUrl: 'https://i.pinimg.com/236x/c0/ad/f4/abc.webp',
      width: 1024,
      height: 1536,
      format: 'webp',
      sourceBoard: 'Food',
      title: 'Savory Italian Pot Roast',
      description: 'A hearty recipe',
      isOriginal: true,
      quality: 'original',
      provider: 'scrapecreators',
      discoveredAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('uses the largest verified fallback when no original URL exists', () => {
    const result = normalizeRawPin(
      {
        id: '100',
        images: {
          '236x': { width: 236, height: 354, url: 'https://i.pinimg.com/236x/aa/bb/cc.jpg' },
          '736x': { width: 736, height: 1104, url: 'https://i.pinimg.com/736x/aa/bb/cc.jpg' },
          '474x': { width: 474, height: 711, url: 'https://i.pinimg.com/474x/aa/bb/cc.jpg' },
        },
      },
      { ...ctx, fallbackSourceBoard: 'tester-board' },
    );

    expect(result).not.toBeNull();
    expect(result?.imageUrl).toBe('https://i.pinimg.com/736x/aa/bb/cc.jpg');
    expect(result?.width).toBe(736);
    expect(result?.height).toBe(1104);
    expect(result?.isOriginal).toBe(false);
    expect(result?.quality).toBe('largest-available');
    expect(result?.sourceBoard).toBe('tester-board');
  });

  it('does not invent dimensions or an original label', () => {
    const unknownOriginal = normalizeRawPin(
      { id: '101', images: { orig: { url: 'https://i.pinimg.com/originals/aa/bb/cc.jpg' } } },
      ctx,
    );
    expect(unknownOriginal).not.toBeNull();
    expect(unknownOriginal?.width).toBeNull();
    expect(unknownOriginal?.height).toBeNull();
    expect(unknownOriginal?.isOriginal).toBe(true);

    const unsizedFallback = normalizeRawPin(
      { id: '102', images: { '736x': { url: 'https://i.pinimg.com/736x/aa/bb/dd.jpg' } } },
      ctx,
    );
    expect(unsizedFallback).toBeNull();
  });

  it('filters avatars, tiny images, tracking pixels, and unsupported formats', () => {
    const base = { id: '103' };
    expect(
      normalizeRawPin(
        { ...base, images: { orig: { width: 280, height: 280, url: 'https://i.pinimg.com/280x280_RS/aa/bb/cc.jpg' } } },
        ctx,
      ),
    ).toBeNull();

    expect(
      normalizeRawPin(
        { ...base, images: { orig: { width: 16, height: 16, url: 'https://i.pinimg.com/originals/tiny.png' } } },
        ctx,
      ),
    ).toBeNull();

    expect(
      normalizeRawPin(
        { ...base, images: { orig: { width: 1, height: 1, url: 'https://i.pinimg.com/originals/pixel.png' } } },
        ctx,
      ),
    ).toBeNull();

    expect(
      normalizeRawPin(
        { ...base, images: { orig: { width: 1080, height: 1080, url: 'https://i.pinimg.com/originals/anim.gif' } } },
        ctx,
      ),
    ).toBeNull();

    expect(
      normalizeRawPin(
        {
          ...base,
          images: { orig: { width: HARD_MIN_DIMENSION - 1, height: 500, url: 'https://i.pinimg.com/originals/small.jpg' } },
        },
        ctx,
      ),
    ).toBeNull();
  });

  it('normalizes the single-pin endpoint shape (imageSpec_orig + seoUrl)', () => {
    const result = normalizeRawPin(
      {
        entityId: '68747564459',
        id: 'UGluOjY4NzQ3NTY0NDU5',
        seoUrl: '/pin/68747564459/',
        title: 'Italian Pot Roast',
        description: 'Slow braised',
        imageSpec_236x: { width: 236, height: 354, url: 'https://i.pinimg.com/236x/d9/cb/ac/abc.jpg' },
        imageSpec_orig: { width: 800, height: 1200, url: 'https://i.pinimg.com/originals/d9/cb/ac/abc.jpg' },
        board: { name: 'Food & Fun' },
      },
      ctx,
    );

    expect(result).not.toBeNull();
    expect(result?.pinId).toBe('68747564459');
    expect(result?.pinUrl).toBe('https://www.pinterest.com/pin/68747564459/');
    expect(result?.imageUrl).toBe('https://i.pinimg.com/originals/d9/cb/ac/abc.jpg');
    expect(result?.thumbnailUrl).toBe('https://i.pinimg.com/236x/d9/cb/ac/abc.jpg');
    expect(result?.width).toBe(800);
    expect(result?.height).toBe(1200);
    expect(result?.format).toBe('jpg');
    expect(result?.sourceBoard).toBe('Food & Fun');
  });

  it('keeps jpeg and png extensions and removes URL fragments', () => {
    const jpeg = normalizeRawPin(
      { id: '200', images: { orig: { width: 500, height: 500, url: 'https://i.pinimg.com/originals/a.jpeg#frag' } } },
      ctx,
    );
    expect(jpeg?.format).toBe('jpeg');
    expect(jpeg?.imageUrl).toBe('https://i.pinimg.com/originals/a.jpeg');

    const png = normalizeRawPin(
      { id: '201', images: { orig: { width: 500, height: 500, url: 'https://i.pinimg.com/originals/b.PNG?x=1' } } },
      ctx,
    );
    expect(png?.format).toBe('png');
    expect(png?.imageUrl).toBe('https://i.pinimg.com/originals/b.PNG?x=1');
  });
});

describe('custom provider item normalization', () => {
  const customCtx = { provider: 'custom', fallbackSourceBoard: 'Custom board', now: '2026-01-01T00:00:00.000Z' };

  it('accepts normalized custom records without claiming originality by default', () => {
    const result = normalizeCustomItem(
      {
        pinId: '9001',
        imageUrl: 'https://cdn.example.com/images/photo.webp?sig=abc',
        thumbnailUrl: 'https://cdn.example.com/thumbs/photo.jpg',
        width: 1200,
        height: 1800,
        format: 'jpg',
        title: 'Photo',
        sourceBoard: 'My board',
      },
      customCtx,
    );
    expect(result).toMatchObject({
      pinId: '9001',
      pinUrl: 'https://www.pinterest.com/pin/9001/',
      imageUrl: 'https://cdn.example.com/images/photo.webp?sig=abc',
      thumbnailUrl: 'https://cdn.example.com/thumbs/photo.jpg',
      width: 1200,
      height: 1800,
      format: 'webp', // URL extension is the source of truth
      isOriginal: false,
      quality: 'largest-available',
      sourceBoard: 'My board',
      provider: 'custom',
    });
  });

  it('marks isOriginal only when explicitly true and keeps a valid Pinterest pin URL', () => {
    const result = normalizeCustomItem(
      {
        pinId: '9002',
        pinUrl: 'https://www.pinterest.com/pin/9002/',
        imageUrl: 'https://cdn.example.com/original.png',
        width: 800,
        height: 600,
        isOriginal: true,
      },
      customCtx,
    );
    expect(result?.isOriginal).toBe(true);
    expect(result?.quality).toBe('original');
    expect(result?.format).toBe('png');
    expect(result?.sourceBoard).toBe('Custom board');
  });

  it('accepts a video pin: mp4 file URL, poster thumbnail, and duration', () => {
    const result = normalizeCustomItem(
      {
        pinId: '7001',
        pinUrl: 'https://www.pinterest.com/pin/7001/',
        imageUrl: 'https://v1.pinimg.com/videos/mc/720p/aa/bb/cc.mp4',
        thumbnailUrl: 'https://i.pinimg.com/videos/thumbnails/originals/aa/bb/cc.jpg',
        width: 720,
        height: 1280,
        format: 'mp4',
        mediaKind: 'video',
        durationSeconds: 12.5,
        title: 'Dance clip',
        isOriginal: true,
      },
      customCtx,
    );
    expect(result).toMatchObject({
      pinId: '7001',
      imageUrl: 'https://v1.pinimg.com/videos/mc/720p/aa/bb/cc.mp4',
      thumbnailUrl: 'https://i.pinimg.com/videos/thumbnails/originals/aa/bb/cc.jpg',
      format: 'mp4',
      mediaKind: 'video',
      durationSeconds: 12.5,
      width: 720,
      height: 1280,
    });
  });

  it('accepts an mp4 URL as a video even without a declared kind; the file extension wins over a declared kind', () => {
    const video = normalizeCustomItem(
      { pinId: '7002', imageUrl: 'https://v1.pinimg.com/videos/iht/expMp4/aa/bb_clip_720w.mp4', width: 720, height: 720 },
      customCtx,
    );
    expect(video?.mediaKind).toBe('video');
    expect(video?.format).toBe('mp4');

    // A JPG file URL stays an image, even if the sender claimed video.
    const stillImage = normalizeCustomItem(
      { pinId: '7003', imageUrl: 'https://i.pinimg.com/736x/aa/bb/cc.jpg', width: 720, height: 720, mediaKind: 'video' },
      customCtx,
    );
    expect(stillImage?.mediaKind).toBe('image');
    expect(stillImage?.format).toBe('jpg');
  });

  it('rejects missing IDs, tiny or invalid images, and non-Pinterest pin links for non-numeric IDs', () => {
    expect(normalizeCustomItem({ imageUrl: 'https://cdn.example.com/a.jpg', width: 500, height: 500 }, customCtx)).toBeNull();
    expect(
      normalizeCustomItem(
        { pinId: '1', imageUrl: 'https://cdn.example.com/a.jpg', width: 10, height: 500 },
        customCtx,
      ),
    ).toBeNull();
    expect(
      normalizeCustomItem({ pinId: '1', imageUrl: 'https://cdn.example.com/file.gif', width: 500, height: 500 }, customCtx),
    ).toBeNull();
    expect(
      normalizeCustomItem(
        {
          pinId: 'custom-pin',
          pinUrl: 'https://evil.example.com/pin/custom-pin/',
          imageUrl: 'https://cdn.example.com/a.jpg',
          width: 500,
          height: 500,
        },
        customCtx,
      ),
    ).toBeNull();
  });
});

describe('mp4 header checks', () => {
  function u32(n: number): Buffer {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n >>> 0, 0);
    return b;
  }
  function fixed(v: number): Buffer {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(Math.round(v * 65536) >>> 0, 0);
    return b;
  }
  function box(type: string, ...parts: Buffer[]): Buffer {
    const body = Buffer.concat(parts);
    return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'ascii'), body]);
  }
  function makeMp4(width: number, height: number): Buffer {
    const tkhdBody = Buffer.concat([
      Buffer.from([0, 0, 0, 7]),
      u32(0), u32(0),
      u32(1),
      u32(0),
      u32(300),
      Buffer.alloc(8),
      Buffer.from([0, 0, 0, 0, 0x01, 0x00, 0, 0]),
      Buffer.alloc(36),
      fixed(width), fixed(height),
    ]);
    const ftyp = box('ftyp', Buffer.from('isom'), u32(512), Buffer.from('isomiso2'));
    const moov = box('moov', box('trak', box('tkhd', tkhdBody)));
    return Buffer.concat([ftyp, moov]);
  }

  it('reads true mp4 width and height from the tkhd box', () => {
    const mp4 = makeMp4(720, 1280);
    expect(hasValidImageSignature('mp4', mp4)).toBe(true);
    expect(readImageDimensions('mp4', mp4)).toEqual({ width: 720, height: 1280 });
    expect(readImageDimensions('mp4', makeMp4(1080, 1920))).toEqual({ width: 1080, height: 1920 });
  });

  it('rejects a non-mp4 payload', () => {
    expect(hasValidImageSignature('mp4', Buffer.from('hello world!'))).toBe(false);
    expect(readImageDimensions('mp4', Buffer.from('hello'))).toBeNull();
  });
});

describe('image keys, safe filenames, and collisions', () => {
  it('deduplicates by URL path while ignoring query order and host case', () => {
    expect(imageUrlKey('https://i.pinimg.com/736x/aa/bb/cc.jpg?x=1')).toBe(
      imageUrlKey('https://I.PINIMG.COM/736x/aa/bb/cc.jpg?x=2'),
    );
    expect(imageUrlKey('https://i.pinimg.com/736x/aa/bb/cc.jpg')).not.toBe(
      imageUrlKey('https://i.pinimg.com/originals/aa/bb/cc.jpg'),
    );
  });

  it('builds safe, ordered, collision-resistant filenames', () => {
    expect(buildImageFilename(0, '9332290434707909', 'My / Bad: "Kitchen"?', 'jpg')).toBe(
      '0001_9332290434707909_My-Bad-Kitchen.jpg',
    );
    expect(buildImageFilename(41, '123', '', 'png')).toBe('0042_123.png');
    expect(buildImageFilename(0, '123', 'CON', 'webp')).toBe('0001_123_CON-file.webp');
    expect(sanitizeFolderName('../../etc/passwd')).toBe('etc passwd');
    expect(sanitizeFolderName('CON')).toBe('CON-files');
    expect(sanitizeFolderName('   ')).toBe('pinfetch');
    expect(sanitizeFilenamePart('a/b\\c:d*e?f"g<h>i|j', 'fallback')).toBe('a-b-c-d-e-f-g-h-i-j');
  });

  it('finds a free collision-safe path without overwriting existing files', async () => {
    const dir = await makeTempDir('collision');
    const first = path.join(dir, '0001_123_title.png');
    await fs.writeFile(first, 'existing');

    const free = await uniqueFilePath(dir, '0001_123_title.png');
    expect(free).toBe(path.join(dir, '0001_123_title-2.png'));
    await fs.writeFile(free, 'second');
    const third = await uniqueFilePath(dir, '0001_123_title.png');
    expect(third).toBe(path.join(dir, '0001_123_title-3.png'));
  });
});
