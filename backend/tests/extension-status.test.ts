import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { api, startStaticApp } from './helpers.js';

interface ExtensionStatusBody {
  state: 'connected' | 'outdated' | 'stale' | 'missing';
  version: string | null;
  expectedVersion: string | null;
  lastSeenAt: string | null;
}

function expectedManifestVersion(): string {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const manifestPath = path.resolve(testDir, '..', '..', 'browser-extension', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { version: string };
  return manifest.version;
}

describe('extension heartbeat and status', () => {
  it('reports missing, outdated, and connected states', async () => {
    const app = await startStaticApp({ images: [] });
    try {
      const expectedVersion = expectedManifestVersion();

      const missing = await api<ExtensionStatusBody>(app.baseUrl, '/api/extension/status');
      expect(missing.status).toBe(200);
      expect(missing.body).toMatchObject({
        state: 'missing',
        version: null,
        expectedVersion,
        lastSeenAt: null,
      });

      const outdatedBeat = await api<{ ok: boolean }>(app.baseUrl, '/api/extension/heartbeat', {
        method: 'POST',
        body: { version: '0.0.0-outdated' },
      });
      expect(outdatedBeat.status).toBe(200);
      expect(outdatedBeat.body.ok).toBe(true);

      const outdated = await api<ExtensionStatusBody>(app.baseUrl, '/api/extension/status');
      expect(outdated.body.state).toBe('outdated');
      expect(outdated.body.version).toBe('0.0.0-outdated');
      expect(outdated.body.expectedVersion).toBe(expectedVersion);
      expect(typeof outdated.body.lastSeenAt).toBe('string');

      const connectedBeat = await api<{ ok: boolean }>(app.baseUrl, '/api/extension/heartbeat', {
        method: 'POST',
        body: { version: expectedVersion },
      });
      expect(connectedBeat.status).toBe(200);
      expect(connectedBeat.body.ok).toBe(true);

      const connected = await api<ExtensionStatusBody>(app.baseUrl, '/api/extension/status');
      expect(connected.body.state).toBe('connected');
      expect(connected.body.version).toBe(expectedVersion);
      expect(connected.body.expectedVersion).toBe(expectedVersion);
      expect(Number.isNaN(Date.parse(connected.body.lastSeenAt ?? ''))).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('rejects invalid heartbeat input and keeps the missing state', async () => {
    const app = await startStaticApp({ images: [] });
    try {
      const invalidBodies = [{}, { version: '' }, { version: '   ' }, { version: 123 }, { version: null }];
      for (const body of invalidBodies) {
        const response = await api<{ error?: { message?: string } }>(app.baseUrl, '/api/extension/heartbeat', {
          method: 'POST',
          body,
        });
        expect(response.status).toBe(400);
        expect(response.body.error?.message).toMatch(/version is required/i);
      }

      const status = await api<ExtensionStatusBody>(app.baseUrl, '/api/extension/status');
      expect(status.body.state).toBe('missing');
      expect(status.body.version).toBeNull();
    } finally {
      await app.close();
    }
  });
});
