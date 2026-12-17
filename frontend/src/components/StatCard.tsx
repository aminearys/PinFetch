import type { LucideIcon } from 'lucide-react';

type Tone = 'default' | 'brand' | 'emerald' | 'amber' | 'red';

const toneClasses: Record<Tone, string> = {
  default: 'bg-zinc-100 text-zinc-600 ring-1 ring-inset ring-zinc-200/70 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700',
  brand: 'bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100 dark:bg-brand-950/60 dark:text-brand-300 dark:ring-brand-900/70',
  emerald: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900/60',
  amber: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-100 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-900/60',
  red: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-100 dark:bg-red-950/50 dark:text-red-300 dark:ring-red-900/60',
};

interface StatCardProps {
  label: string;
  value: string;
  hint?: string;
  icon?: LucideIcon;
  tone?: Tone;
}

export function StatCard({ label, value, hint, icon: Icon, tone = 'default' }: StatCardProps) {
  return (
    <div className="card group relative overflow-hidden p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lift sm:p-5">
      <span
        className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-brand-400/70 to-transparent opacity-0 transition-opacity group-hover:opacity-100"
        aria-hidden="true"
      />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500 dark:text-zinc-400">
            {label}
          </p>
          <p className="mt-2 break-words text-[24px] font-semibold leading-none tracking-tight text-zinc-900 sm:text-[26px] dark:text-zinc-50">
            {value}
          </p>
          {hint ? <p className="mt-1.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">{hint}</p> : null}
        </div>
        {Icon ? (
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-transform group-hover:scale-105 ${toneClasses[tone]}`}>
            <Icon className="h-4 w-4" aria-hidden="true" />
          </span>
        ) : null}
      </div>
    </div>
  );
}
