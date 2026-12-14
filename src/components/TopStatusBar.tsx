import {
  Cloud,
  CloudOff,
  Database,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Sun,
} from 'lucide-react';
import type { AuthUser } from '../types/attendance';

interface TopStatusBarProps {
  user: AuthUser;
  isOffline: boolean;
  centralDbOnline: boolean;
  centralDbName: string;
  pendingCount: number;
  isSyncing: boolean;
  darkMode: boolean;
  onSyncNow: () => void;
  onToggleTheme: () => void;
  onLogout: () => void;
  onOpenMobileMenu: () => void;
}

export function TopStatusBar({
  user,
  isOffline,
  centralDbOnline,
  centralDbName,
  pendingCount,
  isSyncing,
  darkMode,
  onSyncNow,
  onToggleTheme,
  onLogout,
  onOpenMobileMenu,
}: TopStatusBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/95">
      <div className="flex h-14 items-center justify-between gap-4 px-4 lg:px-6">
        {/* Left: Mobile Drawer Trigger + Brand Wordmark */}
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-indigo-600 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>

          <span className="font-display text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-white truncate">
            <span className="sm:hidden">SmartAttend</span>
            <span className="hidden sm:inline">SmartAttend University</span>
          </span>
        </div>

        {/* Center/Right: Network & Sync Pill, Sync Now, Theme, Logout */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Live Network & Sync Status Pill */}
          <div
            data-testid="network-status-pill"
            className={`inline-flex items-center gap-1.5 sm:gap-2 rounded-full border px-2.5 sm:px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              isOffline
                ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/60 dark:text-amber-300'
                : 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-950/60 dark:text-emerald-300'
            }`}
          >
            {isOffline ? (
              <CloudOff className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Cloud className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="tabular-nums sm:hidden">
              {isOffline
                ? `Offline (${pendingCount})`
                : pendingCount > 0
                  ? `${pendingCount} pending`
                  : 'Online'}
            </span>
            <span className="hidden tabular-nums sm:inline">
              {isOffline
                ? `Offline Mode — Saving Locally (${pendingCount} pending)`
                : pendingCount > 0
                  ? `Online — ${pendingCount} pending`
                  : 'Online — Synced'}
            </span>
          </div>

          <div
            data-testid="central-mysql-status-pill"
            title={`Central database: ${centralDbName}`}
            aria-label={
              centralDbOnline ? 'Central MySQL: Online' : 'Offline Mode (SQLite Local)'
            }
            aria-live="polite"
            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 sm:gap-1.5 sm:px-2.5 ${
              centralDbOnline
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/60 dark:text-amber-300'
            }`}
          >
            <Database className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
            <span className="hidden sm:inline">
              {centralDbOnline ? 'Central MySQL: Online' : 'Offline Mode (SQLite Local)'}
            </span>
            <span className="sm:hidden">
              {centralDbOnline ? 'MySQL On' : 'SQLite Off'}
            </span>
          </div>

          {/* Manual Sync Now Button */}
          <button
            type="button"
            onClick={onSyncNow}
            disabled={isSyncing || isOffline}
            title={
              isOffline
                ? 'Switch back online to push queued records'
                : 'Push local records to server'
            }
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
          </button>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-indigo-600 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {/* Sign Out */}
          <button
            type="button"
            onClick={onLogout}
            aria-label="Sign out"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-indigo-600 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </div>
    </header>
  );
}
