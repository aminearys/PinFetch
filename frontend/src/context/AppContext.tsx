import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { pingExtensionFromPage } from '@/lib/extension';
import type { ExtensionStatus, PublicSettings } from '@/types';

interface AppContextValue {
  settings: PublicSettings | null;
  settingsLoading: boolean;
  settingsError: string | null;
  refreshSettings: () => Promise<PublicSettings | null>;
  applySettings: (settings: PublicSettings) => void;
  extensionStatus: ExtensionStatus | null;
  extensionChecking: boolean;
  extensionError: string | null;
  checkExtension: () => Promise<ExtensionStatus | null>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatus | null>(null);
  const [extensionChecking, setExtensionChecking] = useState(true);
  const [extensionError, setExtensionError] = useState<string | null>(null);
  const checkSequence = useRef(0);
  const activeChecks = useRef(0);

  const refreshSettings = useCallback(async (): Promise<PublicSettings | null> => {
    setSettingsLoading(true);
    try {
      const next = await api.getSettings();
      setSettings(next);
      setSettingsError(null);
      return next;
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : 'Could not load settings.');
      return null;
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  const applySettings = useCallback((next: PublicSettings) => {
    setSettings(next);
    setSettingsError(null);
  }, []);

  const runExtensionCheck = useCallback(
    async (options: { ping: boolean; showSpinner: boolean }): Promise<ExtensionStatus | null> => {
      const sequence = ++checkSequence.current;
      activeChecks.current += 1;
      if (options.showSpinner) {
        setExtensionChecking(true);
        setExtensionError(null);
      }
      try {
        if (options.ping) await pingExtensionFromPage();
        const next = await api.getExtensionStatus();
        if (sequence === checkSequence.current) {
          setExtensionStatus(next);
          setExtensionError(null);
        }
        return sequence === checkSequence.current ? next : null;
      } catch (error) {
        if (sequence === checkSequence.current) {
          setExtensionStatus(null);
          setExtensionError(error instanceof Error ? error.message : 'Could not check the browser extension.');
        }
        return null;
      } finally {
        activeChecks.current -= 1;
        if (options.showSpinner && sequence === checkSequence.current) setExtensionChecking(false);
      }
    },
    [],
  );

  const checkExtension = useCallback(
    () => runExtensionCheck({ ping: true, showSpinner: true }),
    [runExtensionCheck],
  );

  useEffect(() => {
    void refreshSettings();
  }, [refreshSettings]);

  useEffect(() => {
    void runExtensionCheck({ ping: true, showSpinner: true });
    const timer = window.setInterval(() => {
      if (activeChecks.current === 0) {
        void runExtensionCheck({ ping: false, showSpinner: false });
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [runExtensionCheck]);

  useEffect(() => {
    const theme = settings?.theme ?? 'system';
    try {
      window.localStorage.setItem('pinfetch-theme', theme);
    } catch {
      // Theme caching is optional.
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches);
      document.documentElement.classList.toggle('dark', dark);
      document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    };
    apply();
    if (theme === 'system') {
      media.addEventListener('change', apply);
      return () => media.removeEventListener('change', apply);
    }
    return undefined;
  }, [settings?.theme]);

  const value = useMemo<AppContextValue>(
    () => ({
      settings,
      settingsLoading,
      settingsError,
      refreshSettings,
      applySettings,
      extensionStatus,
      extensionChecking,
      extensionError,
      checkExtension,
    }),
    [
      settings,
      settingsLoading,
      settingsError,
      refreshSettings,
      applySettings,
      extensionStatus,
      extensionChecking,
      extensionError,
      checkExtension,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used inside AppProvider.');
  return context;
}
