import { useEffect } from 'react';
import { Trash2 } from 'lucide-react';
import type { ScanRecord } from '@/types';

interface DeleteScanDialogProps {
  scan: ScanRecord | null;
  deleting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DeleteScanDialog({ scan, deleting, error, onCancel, onConfirm }: DeleteScanDialogProps) {
  useEffect(() => {
    if (!scan) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleting) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scan, deleting, onCancel]);

  if (!scan) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !deleting) onCancel();
      }}
    >
      <div className="card w-full max-w-sm p-5" role="dialog" aria-modal="true" aria-labelledby="delete-scan-title">
        <h2 id="delete-scan-title" className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
          Delete this session?
        </h2>
        <p className="mt-2 break-words text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
          <span className="font-medium text-zinc-900 dark:text-zinc-100">{scan.sourceName}</span> and its{' '}
          {scan.imagesFound.toLocaleString()} image{scan.imagesFound === 1 ? '' : 's'} will be removed from PinFetch.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
          Files you already downloaded stay on disk. Download history stays too. You cannot undo this.
        </p>
        {error && (
          <p className="mt-3 text-sm text-red-600 dark:text-red-400" role="alert">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel} disabled={deleting}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={onConfirm}
            disabled={deleting}
            autoFocus
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            {deleting ? 'Deleting…' : 'Delete session'}
          </button>
        </div>
      </div>
    </div>
  );
}
