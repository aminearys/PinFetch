import type { ExtensionStatus } from '@/types';

export type ExtensionDisplayState = 'checking' | 'connected' | 'outdated' | 'stale' | 'missing' | 'error';

export function extensionDisplayState(
  status: ExtensionStatus | null,
  checking: boolean,
  error: string | null,
): ExtensionDisplayState {
  if (error) return 'error';
  if (checking && !status) return 'checking';
  return status?.state ?? 'missing';
}

/**
 * Wake the extension bridge on this page and wait for a live reply.
 * A missing extension simply gives no reply, so this resolves to false after a short wait.
 */
export function pingExtensionFromPage(timeoutMs = 900): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  return new Promise((resolve) => {
    const requestId = `check-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(value);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as { source?: unknown; type?: unknown; requestId?: unknown; ok?: unknown } | null;
      if (!data || data.source !== 'pinfetch-extension' || data.type !== 'pinfetch:extension-check-result') return;
      if (data.requestId !== requestId) return;
      finish(Boolean(data.ok));
    };
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    window.addEventListener('message', onMessage);
    window.postMessage({ source: 'pinfetch-page', type: 'pinfetch:check-extension', requestId }, window.location.origin);
  });
}
