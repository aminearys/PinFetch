import { describe, expect, it } from 'vitest';
import type { ImageRecord } from '../models/types.js';
import { api, startStaticApp } from './helpers.js';

describe('browser extension import', () => {
  it('imports browser-collected pins without a provider and appends only new pins', async () => {
    const app = await startStaticApp({ images: [] });
    try {
      const sourceUrl = 'https://fr.pinterest.com/search/pins/';
      const items = [
        {
          pinId: '92001',
          pinUrl: 'https://www.pinterest.com/pin/92001/',
          imageUrl: 'https://i.pinimg.com/originals/aa/bb/one.jpg',
          thumbnailUrl: 'https://i.pinimg.com/236x/aa/bb/one.jpg',
          title: 'One',
          sourceBoard: 'Home decor',
          isOriginal: true,
        },
        {
          pinId: '92002',
          pinUrl: 'https://www.pinterest.com/pin/92002/',
          imageUrl: 'https://i.pinimg.com/originals/aa/bb/two.webp',
          title: 'Two',
          sourceBoard: 'Home decor',
          isOriginal: true,
        },
        {
          pinId: 'bad',
          pinUrl: 'https://example.com/not-a-pin',
          imageUrl: 'https://example.com/x.jpg',
        },
      ];

      const first = await api<any>(app.baseUrl, '/api/imports', {
        method: 'POST',
        body: { sourceUrl, sourceName: 'Home decor', items, complete: true },
      });
      expect(first.status).toBe(201);
      expect(first.body.added).toBe(2);
      expect(first.body.filteredOut).toBe(1);
      expect(first.body.scan.status).toBe('completed');
      expect(first.body.scan.stopReason).toBe('browser_import');
      expect(first.body.scan.imagesFound).toBe(2);

      const second = await api<any>(app.baseUrl, '/api/imports', {
        method: 'POST',
        body: {
          sourceUrl,
          sourceName: 'Home decor',
          items: [
            items[0],
            items[1],
            {
              ...items[1],
              pinId: '92003',
              pinUrl: 'https://www.pinterest.com/pin/92003/',
              imageUrl: 'https://i.pinimg.com/originals/aa/bb/three.png',
              title: 'Three',
            },
          ],
        },
      });
      expect(second.status).toBe(201);
      expect(second.body.added).toBe(1);
      expect(second.body.duplicatesSkipped).toBe(2);
      expect(second.body.scan.id).toBe(first.body.scan.id);
      expect(second.body.scan.imagesFound).toBe(3);

      const list = await api<{ images: ImageRecord[] }>(
        app.baseUrl,
        `/api/scans/${second.body.scan.id}/images?limit=100`,
      );
      expect(list.body.images.map((image) => image.pinId)).toEqual(['92001', '92002', '92003']);
      expect(list.body.images[0].provider).toBe('browser');

      const badUrl = await api(app.baseUrl, '/api/imports', {
        method: 'POST',
        body: { sourceUrl: 'https://example.com/', items: [] },
      });
      expect(badUrl.status).toBe(400);

      const badItems = await api(app.baseUrl, '/api/imports', {
        method: 'POST',
        body: { sourceUrl, items: 'nope' },
      });
      expect(badItems.status).toBe(400);

      // Background session: queued -> claim -> running batches -> finish only at the end.
      const search = await api<any>(app.baseUrl, '/api/searches', {
        method: 'POST',
        body: { query: 'kitchen decor session' },
      });
      expect(search.status).toBe(201);
      expect(search.body.status).toBe('queued');
      const sessionId = search.body.id as string;

      const pending = await api<any>(app.baseUrl, '/api/searches/pending?limit=5');
      expect(pending.body.scans.map((s: any) => s.id)).toContain(sessionId);

      const claim = await api<any>(app.baseUrl, `/api/scans/${sessionId}/claim`, { method: 'POST', body: {} });
      expect(claim.status).toBe(200);
      expect(claim.body.claimed).toBe(true);
      expect(claim.body.scan.status).toBe('running');

      const claimAgain = await api<any>(app.baseUrl, `/api/scans/${sessionId}/claim`, { method: 'POST', body: {} });
      expect(claimAgain.body.claimed).toBe(false);

      const batch1 = await api<any>(app.baseUrl, '/api/imports', {
        method: 'POST',
        body: {
          sourceUrl: 'https://www.pinterest.com/search/pins/?q=kitchen+decor+session',
          scanId: sessionId,
          items: [
            {
              pinId: '93001',
              pinUrl: 'https://www.pinterest.com/pin/93001/',
              imageUrl: 'https://i.pinimg.com/originals/cc/dd/session-one.jpg',
              title: 'Session one',
              isOriginal: true,
            },
          ],
        },
      });
      expect(batch1.status).toBe(201);
      expect(batch1.body.scan.id).toBe(sessionId);
      expect(batch1.body.scan.status).toBe('running');
      expect(batch1.body.scan.imagesFound).toBe(1);

      const batch2 = await api<any>(app.baseUrl, '/api/imports', {
        method: 'POST',
        body: {
          sourceUrl: 'https://www.pinterest.com/search/pins/?q=kitchen+decor+session',
          scanId: sessionId,
          items: [
            {
              pinId: '93002',
              pinUrl: 'https://www.pinterest.com/pin/93002/',
              imageUrl: 'https://i.pinimg.com/originals/cc/dd/session-two.jpg',
              title: 'Session two',
              isOriginal: true,
            },
          ],
        },
      });
      expect(batch2.body.scan.status).toBe('running');
      expect(batch2.body.scan.imagesFound).toBe(2);

      const live = await api<{ images: ImageRecord[] }>(app.baseUrl, `/api/scans/${sessionId}/images?limit=100`);
      expect(live.body.images.map((i) => i.pinId)).toEqual(['93001', '93002']);

      // Pause holds the running scan. Imports do not reopen it, and resume continues it.
      const paused = await api<any>(app.baseUrl, `/api/scans/${sessionId}/pause`, { method: 'POST', body: {} });
      expect(paused.status).toBe(200);
      expect(paused.body.status).toBe('paused');
      const deletePaused = await api(app.baseUrl, `/api/scans/${sessionId}`, { method: 'DELETE' });
      expect(deletePaused.status).toBe(400);
      const pausedImport = await api<any>(app.baseUrl, '/api/imports', {
        method: 'POST',
        body: {
          sourceUrl: 'https://www.pinterest.com/search/pins/?q=kitchen+decor+session',
          scanId: sessionId,
          items: [
            {
              pinId: '93004',
              pinUrl: 'https://www.pinterest.com/pin/93004/',
              imageUrl: 'https://i.pinimg.com/originals/cc/dd/session-paused.jpg',
              title: 'While paused',
              isOriginal: true,
            },
          ],
        },
      });
      expect(pausedImport.status).toBe(201);
      expect(pausedImport.body.scan.status).toBe('paused');
      const resumed = await api<any>(app.baseUrl, `/api/scans/${sessionId}/resume`, { method: 'POST', body: {} });
      expect(resumed.status).toBe(200);
      expect(resumed.body.status).toBe('running');

      // Stop works from paused, and resume cannot reopen a finished session.
      const hold = await api<any>(app.baseUrl, '/api/searches', {
        method: 'POST',
        body: { query: 'pause then stop' },
      });
      await api(app.baseUrl, `/api/scans/${hold.body.id}/claim`, { method: 'POST', body: {} });
      await api(app.baseUrl, `/api/scans/${hold.body.id}/pause`, { method: 'POST', body: {} });
      const stopFromPaused = await api<any>(app.baseUrl, `/api/scans/${hold.body.id}/stop`, { method: 'POST', body: {} });
      expect(stopFromPaused.body.status).toBe('stopped');
      const resumeStopped = await api<any>(app.baseUrl, `/api/scans/${hold.body.id}/resume`, { method: 'POST', body: {} });
      expect(resumeStopped.body.status).toBe('stopped');

      const finished = await api<any>(app.baseUrl, `/api/scans/${sessionId}/finish`, {
        method: 'POST',
        body: { status: 'completed', stopReason: 'no_new_results' },
      });
      expect(finished.body.status).toBe('completed');
      expect(finished.body.stopReason).toBe('no_new_results');

      const lateBatch = await api(app.baseUrl, '/api/imports', {
        method: 'POST',
        body: {
          sourceUrl: 'https://www.pinterest.com/search/pins/?q=kitchen+decor+session',
          scanId: sessionId,
          items: [
            {
              pinId: '93003',
              pinUrl: 'https://www.pinterest.com/pin/93003/',
              imageUrl: 'https://i.pinimg.com/originals/cc/dd/late.jpg',
              isOriginal: true,
            },
          ],
        },
      });
      expect(lateBatch.status).toBe(400);

      // Video pins import like images: mp4 file, poster thumbnail, duration kept.
      const videoSearch = await api<any>(app.baseUrl, '/api/searches', {
        method: 'POST',
        body: { query: 'dance videos' },
      });
      const videoSessionId = videoSearch.body.id as string;
      const videoImport = await api<any>(app.baseUrl, '/api/imports', {
        method: 'POST',
        body: {
          sourceUrl: 'https://www.pinterest.com/search/pins/?q=dance+videos',
          scanId: videoSessionId,
          complete: true,
          items: [
            {
              pinId: '94001',
              pinUrl: 'https://www.pinterest.com/pin/94001/',
              imageUrl: 'https://v1.pinimg.com/videos/mc/720p/aa/bb/dance.mp4',
              thumbnailUrl: 'https://i.pinimg.com/videos/thumbnails/originals/aa/bb/dance.jpg',
              title: 'Dance clip',
              width: 720,
              height: 1280,
              format: 'mp4',
              mediaKind: 'video',
              durationSeconds: 9.5,
              isOriginal: true,
            },
            {
              pinId: '94002',
              pinUrl: 'https://www.pinterest.com/pin/94002/',
              imageUrl: 'https://i.pinimg.com/originals/aa/bb/photo.jpg',
              title: 'Still photo',
              isOriginal: true,
            },
          ],
        },
      });
      expect(videoImport.status).toBe(201);
      expect(videoImport.body.added).toBe(2);
      expect(videoImport.body.scan.videosFound).toBe(1);
      const videoList = await api<{ images: ImageRecord[] }>(
        app.baseUrl,
        `/api/scans/${videoSessionId}/images?limit=100`,
      );
      const video = videoList.body.images.find((i) => i.pinId === '94001');
      expect(video?.mediaKind).toBe('video');
      expect(video?.format).toBe('mp4');
      expect(video?.durationSeconds).toBe(9.5);
      expect(video?.thumbnailUrl).toContain('/videos/thumbnails/');
      const photo = videoList.body.images.find((i) => i.pinId === '94002');
      expect(photo?.mediaKind).toBe('image');
      expect(photo?.durationSeconds).toBeNull();
      const videoScan = await api<any>(app.baseUrl, `/api/scans/${videoSessionId}`);
      expect(videoScan.body.videosFound).toBe(1);
      expect(videoScan.body.imagesFound).toBe(2);

      // Regression: a small 237x thumbnail must not remove the pin.
      // The Settings minimum size now only hides pins in the gallery.
      // Before this fix, one batch of 237x pins was filtered out and
      // the search looked finished after 12 pins.
      const smallSearch = await api<any>(app.baseUrl, '/api/searches', {
        method: 'POST',
        body: { query: 'small thumbnails stay' },
      });
      const smallId = smallSearch.body.id as string;
      const smallItems = Array.from({ length: 5 }, (_, i) => ({
        pinId: `9500${i + 1}`,
        pinUrl: `https://www.pinterest.com/pin/9500${i + 1}/`,
        imageUrl: `https://i.pinimg.com/237x/aa/bb/small-${i}.jpg`,
        thumbnailUrl: `https://i.pinimg.com/237x/aa/bb/small-${i}.jpg`,
        width: 237,
        height: 300,
        title: `Small ${i}`,
        isOriginal: false,
      }));
      const smallImport = await api<any>(app.baseUrl, '/api/imports', {
        method: 'POST',
        body: {
          sourceUrl: 'https://www.pinterest.com/search/pins/?q=small+thumbnails+stay',
          scanId: smallId,
          items: smallItems,
        },
      });
      expect(smallImport.status).toBe(201);
      expect(smallImport.body.added).toBe(5);
      expect(smallImport.body.scan.status).toBe('running');
      expect(smallImport.body.scan.videosFound).toBe(0);

      // Board mode: create a queued board session and let the poll find it.
      const board = await api<any>(app.baseUrl, '/api/boards', {
        method: 'POST',
        body: { url: 'https://www.pinterest.com/tester/kitchen-ideas/' },
      });
      expect(board.status).toBe(201);
      expect(board.body.kind).toBe('board');
      expect(board.body.status).toBe('queued');
      expect(board.body.canonicalUrl).toBe('https://www.pinterest.com/tester/kitchen-ideas/');
      expect(board.body.sourceName).toBe('kitchen ideas');
      const pendingBoards = await api<any>(app.baseUrl, '/api/searches/pending?limit=20');
      expect(pendingBoards.body.scans.map((s: any) => s.id)).toContain(board.body.id);
      const badBoard = await api(app.baseUrl, '/api/boards', {
        method: 'POST',
        body: { url: 'https://www.pinterest.com/tester/' },
      });
      expect(badBoard.status).toBe(400);

      // Pasting a full Pinterest search link must use only its q= phrase.
      const linkSearch = await api<any>(app.baseUrl, '/api/searches', {
        method: 'POST',
        body: {
          query:
            'https://fr.pinterest.com/search/pins/?q=hair%20cut%20for%20triangle%20face%20men&rs=rs&source_id=abc',
        },
      });
      expect(linkSearch.status).toBe(201);
      expect(linkSearch.body.query).toBe('hair cut for triangle face men');
      expect(linkSearch.body.sourceUrl).toBe(
        'https://www.pinterest.com/search/pins/?q=hair%20cut%20for%20triangle%20face%20men',
      );
      const boardInSearch = await api(app.baseUrl, '/api/searches', {
        method: 'POST',
        body: { query: 'https://www.pinterest.com/tester/kitchen-ideas/' },
      });
      expect(boardInSearch.status).toBe(400);
    } finally {
      await app.close();
    }
  });
});
