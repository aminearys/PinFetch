import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Power } from 'lucide-react';
import { api } from '@/lib/api';

/**
 * Small red shutdown button. The parent controls its position.
 * It asks on screen first. Then it tells the server to stop.
 * After the server stops, the page shows a short stop message.
 */
export function ShutdownButton({ className = '' }: { className?: string }) {
  const [confirming, setConfirming] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!confirming) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConfirming(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirming]);

  useEffect(() => {
    if (!stopped) return undefined;
    const timer = window.setTimeout(() => window.location.reload(), 800);
    return () => window.clearTimeout(timer);
  }, [stopped]);

  if (stopped) {
    return (
      <div
        className="max-w-full rounded-2xl border border-red-300 bg-red-50 px-4 py-3 shadow-soft dark:border-red-900 dark:bg-red-950/90"
        role="status"
      >
        <p className="text-sm font-semibold text-red-800 dark:text-red-200">PinFetch is stopped.</p>
        <p className="mt-1 text-xs leading-relaxed text-red-700 dark:text-red-300">
          PinFetch is stopped. The page will reload now.
          To start again, run launch-windows.bat.
        </p>
      </div>
    );
  }

  const stopNow = async () => {
    setError(null);
    setStopping(true);
    try {
      await api.shutdown();
      setStopped(true);
    } catch {
      // The server may stop before it sends the reply. That is success.
      // Wait a short time, then check health.
      await new Promise((resolve) => window.setTimeout(resolve, 700));
      try {
        await api.getHealth();
        setError('PinFetch did not stop. Try again.');
        setStopping(false);
      } catch {
        setStopped(true);
      }
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setConfirming(true);
        }}
        disabled={stopping}
        className={`btn btn-danger h-8 px-3 text-xs shadow-soft ${className}`.trim()}
        aria-label="Shut down PinFetch"
        title="Shut down PinFetch"
      >
        <Power className="h-3.5 w-3.5" aria-hidden="true" />
        Shut down
      </button>

      {confirming &&
        createPortal(
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-sm"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setConfirming(false);
          }}
        >
          <div
            className="card w-full max-w-sm p-5"
            role="dialog"
            aria-modal="true"
            aria-labelledby="shutdown-title"
          >
            <h2 id="shutdown-title" className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Shut down PinFetch?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
              This stops the local server. Running downloads will stop.
              Saved collections stay in the database.
            </p>
            {error && (
              <p className="mt-3 text-sm text-red-600 dark:text-red-400" role="alert">
                {error}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setConfirming(false)}
                disabled={stopping}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => void stopNow()}
                disabled={stopping}
                autoFocus
              >
                <Power className="h-3.5 w-3.5" aria-hidden="true" />
                {stopping ? 'Stopping…' : 'Shut down'}
              </button>
            </div>
          </div>
        </div>,
          document.body,
        )}
    </>
  );
}
