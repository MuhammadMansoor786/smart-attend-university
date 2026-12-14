import {
  Camera,
  ClipboardCheck,
  FileWarning,
  GraduationCap,
  LayoutDashboard,
  RefreshCw,
  ScanFace,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AuthUser, PendingSyncItem, UserRole } from '../types/attendance';

export interface NavItem {
  id: string;
  label: string;
  icon: 'dashboard' | 'enroll' | 'users' | 'compliance' | 'courses' | 'group-photo' | 'kiosk' | 'leaves' | 'student-overview';
}

interface SidebarNavProps {
  user: AuthUser;
  activeSection: string;
  onSelectSection: (sectionId: string) => void;
  isOffline: boolean;
  pendingQueue: PendingSyncItem[];
  onSyncNow: () => void;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function getNavItemsForRole(role: UserRole): NavItem[] {
  if (role === 'admin') {
    return [
      { id: 'overview', label: 'Overview & KPIs', icon: 'dashboard' },
      { id: 'courses', label: 'Course Management', icon: 'courses' },
      { id: 'enrollment', label: 'Enrollment Desk', icon: 'enroll' },
      { id: 'students', label: 'Student Management', icon: 'enroll' },
      { id: 'users', label: 'User Accounts', icon: 'users' },
      { id: 'compliance', label: '75% Compliance', icon: 'compliance' },
    ];
  }
  if (role === 'teacher') {
    return [
      { id: 'group-photo', label: 'Group Photo AI', icon: 'group-photo' },
      { id: 'kiosk', label: 'Live Kiosk Mode', icon: 'kiosk' },
      { id: 'leaves', label: 'Leave Requests', icon: 'leaves' },
    ];
  }
  return [
    { id: 'subjects', label: 'Subject Attendance', icon: 'student-overview' },
    { id: 'history', label: 'Lecture History', icon: 'compliance' },
    { id: 'my-leaves', label: 'Leave Applications', icon: 'leaves' },
  ];
}

function renderNavIcon(icon: NavItem['icon']) {
  const cls = 'h-4 w-4 shrink-0';
  switch (icon) {
    case 'dashboard':
      return <LayoutDashboard className={cls} />;
    case 'enroll':
      return <UserPlus className={cls} />;
    case 'users':
      return <Users className={cls} />;
    case 'compliance':
      return <FileWarning className={cls} />;
    case 'courses':
      return <GraduationCap className={cls} />;
    case 'group-photo':
      return <Camera className={cls} />;
    case 'kiosk':
      return <ScanFace className={cls} />;
    case 'leaves':
      return <ClipboardCheck className={cls} />;
    case 'student-overview':
      return <GraduationCap className={cls} />;
  }
}

export function SidebarNav({
  user,
  activeSection,
  onSelectSection,
  isOffline,
  pendingQueue,
  onSyncNow,
  isSyncing,
  lastSyncedAt,
  mobileOpen,
  onCloseMobile,
}: SidebarNavProps) {
  const navItems = getNavItemsForRole(user.role);

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white px-4 py-5 dark:bg-slate-900">
      <div className="space-y-6">
        {/* Account Identity */}
        <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              {user.name}
            </p>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
            {user.role.charAt(0).toUpperCase() + user.role.slice(1)} · {user.department}
          </p>
          {user.rollNo && (
            <p className="mt-1 font-mono text-xs text-indigo-600 dark:text-indigo-400 tabular-nums">
              Roll No: {user.rollNo}
            </p>
          )}
        </div>

        {/* Navigation Links */}
        <nav aria-label="Workspace navigation" className="space-y-1">
          {navItems.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectSection(item.id);
                  onCloseMobile();
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                {renderNavIcon(item.icon)}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Mobile Sync Control */}
        <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800 xl:hidden">
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isOffline || isSyncing}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Offline Queue Summary */}
      <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
        <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
          <span>Local Sync Queue</span>
          <span className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
            {pendingQueue.length} queued
          </span>
        </div>
        {pendingQueue.length > 0 ? (
          <ul className="mt-2 space-y-1.5 text-xs text-slate-500 dark:text-slate-400">
            {pendingQueue.slice(-2).map((item) => (
              <li key={item.id} className="truncate">
                · {item.summary}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {lastSyncedAt
              ? `Synced at ${new Date(lastSyncedAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}`
                : 'No offline changes queued'}
          </p>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 lg:border-r lg:border-slate-200 dark:lg:border-slate-800">
        <div className="sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto">
          {sidebarContent}
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            onClick={onCloseMobile}
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            aria-hidden="true"
          />
          <aside className="relative z-50 w-72 max-w-[85vw] border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
