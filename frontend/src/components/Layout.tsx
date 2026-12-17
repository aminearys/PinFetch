import { NavLink, Link, Outlet } from 'react-router-dom';
import { ArrowUpRight, Download, Home, LayoutGrid, Settings, ShieldCheck } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { extensionDisplayState } from '@/lib/extension';
import { ShutdownButton } from './ShutdownButton';

const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/gallery', label: 'Gallery', icon: LayoutGrid, end: false },
  { to: '/downloads', label: 'Downloads', icon: Download, end: false },
  { to: '/settings', label: 'Settings', icon: Settings, end: false },
];

function BrandMark({ className = 'h-10 w-10' }: { className?: string }) {
  return (
    <img
      src="/favicon.svg"
      alt=""
      className={`${className} shrink-0 rounded-xl shadow-glow`}
      draggable={false}
    />
  );
}

const COLLECTOR_STATUS: Record<string, { label: string; tone: string }> = {
  checking: { label: 'Checking…', tone: 'text-zinc-500 dark:text-zinc-400' },
  connected: { label: 'Connected', tone: 'text-emerald-700 dark:text-emerald-300' },
  outdated: { label: 'Update needed', tone: 'text-amber-700 dark:text-amber-300' },
  stale: { label: 'Not responding', tone: 'text-amber-700 dark:text-amber-300' },
  missing: { label: 'Not connected', tone: 'text-red-600 dark:text-red-400' },
  error: { label: 'Check failed', tone: 'text-red-600 dark:text-red-400' },
};

function CollectorCard() {
  const { extensionStatus, extensionChecking, extensionError } = useApp();
  const state = extensionDisplayState(extensionStatus, extensionChecking, extensionError);
  const meta = COLLECTOR_STATUS[state];
  const description =
    state === 'connected'
      ? `Version ${extensionStatus?.version ?? ''} is connected. Start a search on Home.`
      : state === 'checking'
        ? 'Checking the browser extension…'
        : state === 'outdated'
          ? 'Reload the extension to finish updating.'
          : state === 'stale'
            ? 'The extension stopped responding. Reload it.'
            : state === 'error'
              ? 'Could not check the extension. Open setup.'
              : 'Not connected. Open setup to load the extension.';
  return (
    <Link
      to="/settings"
      className="group block rounded-2xl border border-zinc-200/80 bg-gradient-to-br from-white to-zinc-50 p-3.5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-emerald-200 hover:shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:border-white/10 dark:from-white/[0.06] dark:to-white/[0.02] dark:hover:border-emerald-900/60"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Browser collector</p>
        <span className={`inline-flex shrink-0 items-center gap-1.5 text-[10px] font-semibold ${meta.tone}`}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          {meta.label}
        </span>
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">{description}</p>
      <span className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 transition-colors group-hover:text-emerald-700 dark:text-zinc-400 dark:group-hover:text-emerald-300">
        Extension setup
        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
      </span>
    </Link>
  );
}

export function Layout() {
  return (
    <div className="relative min-h-screen text-zinc-900 dark:text-zinc-100">
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
        <div className="absolute -top-32 right-[-10%] h-[420px] w-[420px] rounded-full bg-brand-200/30 blur-[110px] dark:bg-brand-900/20" />
        <div className="absolute bottom-[-18%] left-[18%] h-[380px] w-[380px] rounded-full bg-indigo-200/30 blur-[120px] dark:bg-indigo-900/15" />
      </div>

      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-zinc-200/70 bg-white/80 px-4 py-5 backdrop-blur-xl md:flex dark:border-white/10 dark:bg-zinc-950/60">
        <Link
          to="/"
          className="flex items-center gap-3 rounded-2xl px-2 py-1.5 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <BrandMark />
          <span className="min-w-0">
            <span className="block text-[17px] font-semibold leading-tight tracking-tight text-zinc-900 dark:text-zinc-50">
              PinFetch
            </span>
            <span className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Pinterest bulk collector
            </span>
          </span>
        </Link>

        <p className="eyebrow mt-8 px-3">Workspace</p>
        <nav className="mt-2 flex flex-col gap-1" aria-label="Main navigation">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  isActive
                    ? 'bg-gradient-to-r from-brand-700 to-brand-600 text-white shadow-glow'
                    : 'text-zinc-600 hover:bg-zinc-100/80 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100'
                }`
              }
            >
              <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto space-y-3">
          <div className="flex items-start gap-2 rounded-xl border border-zinc-200/70 bg-zinc-50/70 px-3 py-2.5 text-[11px] leading-relaxed text-zinc-500 dark:border-white/10 dark:bg-white/[0.03] dark:text-zinc-400">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>Local only. Your files stay on this computer.</span>
          </div>
          <CollectorCard />
          <p className="px-1 text-[10px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            PinFetch v1.0.0 · local-first
          </p>
          <ShutdownButton className="w-full" />
        </div>
      </aside>

      <div className="md:pl-64">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-zinc-200/70 bg-white/80 px-4 py-3 backdrop-blur-xl md:hidden dark:border-white/10 dark:bg-zinc-950/70">
          <Link to="/" className="flex items-center gap-2.5">
            <BrandMark className="h-8 w-8" />
            <span className="text-base font-semibold tracking-tight">PinFetch</span>
          </Link>
          <Link
            to="/settings"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-zinc-100"
            aria-label="Settings"
          >
            <Settings className="h-[18px] w-[18px]" aria-hidden="true" />
          </Link>
        </header>

        <main className="mx-auto w-full max-w-[1500px] px-4 pb-28 pt-5 sm:px-6 md:px-8 md:pb-14 md:pt-8 lg:px-10">
          <Outlet />
        </main>
      </div>

      <footer className="hidden border-t border-zinc-200/60 py-5 text-center text-[11px] text-zinc-500 md:block md:ml-64 dark:border-white/10 dark:text-zinc-400">
        PinFetch runs on this computer. Your pictures stay here. Made by Med.amine Ansar.
      </footer>

      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200/80 bg-white/90 backdrop-blur-xl md:hidden dark:border-white/10 dark:bg-zinc-950/85"
        aria-label="Mobile navigation"
      >
        <div className="grid grid-cols-4">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `relative flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors ${
                  isActive ? 'text-brand-600 dark:text-brand-300' : 'text-zinc-500 dark:text-zinc-400'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={`flex h-8 w-12 items-center justify-center rounded-full transition-colors ${
                      isActive ? 'bg-brand-50 dark:bg-brand-950/60' : ''
                    }`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  {label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
