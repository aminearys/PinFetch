import { useEffect, useRef } from 'react';

/**
 * Run an async callback on an interval. The callback always sees the latest
 * render's closure, overlapping runs are skipped, and polling stops on unmount.
 */
export function usePolling(callback: () => void | Promise<void>, intervalMs: number, enabled = true): void {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: number | undefined;
    let busy = false;

    const run = async () => {
      if (cancelled) return;
      if (busy) {
        // A run is still going. Do not start a second one. Just wait
        // for the normal interval after it ends.
        timer = window.setTimeout(run, 100);
        return;
      }
      busy = true;
      try {
        await callbackRef.current();
      } catch {
        // Individual pages show their own errors. Polling should keep trying.
      } finally {
        busy = false;
        if (!cancelled) timer = window.setTimeout(run, intervalMs);
      }
    };

    timer = window.setTimeout(run, intervalMs);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [enabled, intervalMs]);
}
