import { useEffect, useState } from 'react';
import { SidebarNav } from './components/SidebarNav';
import { TopStatusBar } from './components/TopStatusBar';
import { AdminDashboard } from './pages/AdminDashboard';
import { LoginPage } from './pages/LoginPage';
import { StudentPortal } from './pages/StudentPortal';
import { TeacherConsole, type TeacherMode } from './pages/TeacherConsole';
import { smartAttendApi } from './services/api';
import { offlineStore } from './services/offlineStore';
import type {
  AuthUser,
  Course,
  CourseAttendanceStat,
  KioskCheckIn,
  KioskVerificationFeedback,
  LeaveRequest,
  LeaveStatus,
  PendingSyncItem,
  Student,
  ShortAttendanceRow,
} from './types/attendance';
import type {
  CreateCoursePayload,
  CreateUserPayload,
  ManagedUser,
  RegisterStudentPayload,
  SyncStatus,
} from './services/api';

const SESSION_USER_KEY = 'smartattend_session_user_v2';
const THEME_KEY = 'smartattend_theme_v1';

interface SyncToast {
  kind: 'success' | 'warning' | 'error';
  message: string;
}

interface AppUser extends AuthUser {
  accessToken: string;
}

function getInitialUser(): AppUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SESSION_USER_KEY);
    const user = raw ? (JSON.parse(raw) as Partial<AppUser>) : null;
    return user && typeof user.accessToken === 'string'
      ? user as AppUser
      : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [user, setUser] = useState<AppUser | null>(getInitialUser);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(THEME_KEY) === 'dark';
  });

  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [backendReachable, setBackendReachable] = useState(false);
  const isOffline =
    !browserOnline || (smartAttendApi.isConfigured() && !backendReachable);

  const [students, setStudents] = useState<Student[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [stats, setStats] = useState<CourseAttendanceStat[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [kioskFeed, setKioskFeed] = useState<KioskCheckIn[]>([]);
  const [pendingQueue, setPendingQueue] = useState<PendingSyncItem[]>(() =>
    offlineStore.getPendingQueue()
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() =>
    offlineStore.getLastSyncedAt()
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [shortAttendanceRows, setShortAttendanceRows] = useState<ShortAttendanceRow[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    pending_total: 0,
    breakdown: {},
    central_db_online: false,
    central_db_name: 'smart_attend_central',
  });
  const [syncToast, setSyncToast] = useState<SyncToast | null>(null);
  const [managedUsers, setManagedUsers] = useState<ManagedUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [adminSection, setAdminSection] = useState('overview');
  const [teacherMode, setTeacherMode] = useState<TeacherMode>('group-photo');
  const [studentSection, setStudentSection] = useState('subjects');

  // Sync dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      window.localStorage.setItem(THEME_KEY, 'dark');
    } else {
      root.classList.remove('dark');
      window.localStorage.setItem(THEME_KEY, 'light');
    }
  }, [darkMode]);

  // Persist user session
  useEffect(() => {
    if (user) {
      window.localStorage.setItem(SESSION_USER_KEY, JSON.stringify(user));
    } else {
      window.localStorage.removeItem(SESSION_USER_KEY);
    }
  }, [user]);

  useEffect(() => {
    smartAttendApi.setAccessToken(user?.accessToken ?? null);
  }, [user]);

  // Listen to browser network events
  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const check = async () => {
      const reachable = browserOnline && await smartAttendApi.checkHealth();
      if (active) setBackendReachable(reachable);
    };
    void check();
    const timer = window.setInterval(() => void check(), 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [browserOnline]);

  useEffect(() => {
    if (!backendReachable || !user) return;
    const currentUser = user;
    let active = true;
    async function loadBackendData() {
      try {
        const loadedCourses = await smartAttendApi.getCourses();
        const loadedStudents = await smartAttendApi.getStudents();
        if (!active) return;
        setCourses(loadedCourses);
        setStudents(loadedStudents);
        const studentId = currentUser.role === 'student' ? currentUser.studentId : undefined;
        const [leaves, report] = await Promise.all([
          smartAttendApi.getLeaves({
            courses: loadedCourses,
            students: loadedStudents,
            studentId,
          }),
          smartAttendApi.getShortAttendanceReport({
            courses: loadedCourses,
            threshold: 75,
            studentId,
          }),
        ]);
        if (active) {
          setLeaveRequests(leaves);
          setShortAttendanceRows(report);
          setStats(report.map((row) => ({
            studentId: row.studentId,
            courseId: row.courseId,
            attended: row.attended,
            total: row.total,
          })));
          setSyncStatus(await smartAttendApi.getSyncStatus());
        }
      } catch (error) {
        console.error('Unable to load attendance data from the backend.', error);
      }
    }
    void loadBackendData();
    return () => {
      active = false;
    };
  }, [backendReachable, user?.id, user?.role, user?.studentId]);

  useEffect(() => {
    let active = true;
    const refreshSyncStatus = async () => {
      if (!backendReachable) {
        if (active) {
          setSyncStatus((current) => ({
            ...current,
            central_db_online: false,
          }));
        }
        return;
      }
      try {
        const status = await smartAttendApi.getSyncStatus();
        if (active) setSyncStatus(status);
      } catch (error) {
        console.error('Unable to refresh central database status.', error);
      }
    };

    void refreshSyncStatus();
    const timer = window.setInterval(() => void refreshSyncStatus(), 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [backendReachable]);

  useEffect(() => {
    if (!backendReachable || user?.role !== 'admin') {
      setManagedUsers([]);
      setUsersError(null);
      return;
    }

    let active = true;
    setUsersLoading(true);
    setUsersError(null);
    smartAttendApi.getUsers()
      .then((loadedUsers) => {
        if (active) setManagedUsers(loadedUsers);
      })
      .catch((error) => {
        if (active) {
          setUsersError(error instanceof Error ? error.message : 'Unable to load user accounts.');
        }
      })
      .finally(() => {
        if (active) setUsersLoading(false);
      });

    return () => {
      active = false;
    };
  }, [backendReachable, user?.id, user?.role]);

  async function syncPendingQueue() {
    if (isOffline) return;
    setSyncToast(null);
    setIsSyncing(true);
    try {
      const res = await smartAttendApi.pushSyncQueue(pendingQueue);
      setPendingQueue([]);
      setLastSyncedAt(res.syncedAt);
      const [remoteStudents, remoteCourses, remoteSyncStatus] = await Promise.all([
        smartAttendApi.getStudents(),
        smartAttendApi.getCourses(),
        smartAttendApi.getSyncStatus(),
      ]);
      setStudents(remoteStudents);
      setCourses(remoteCourses);
      setSyncStatus(remoteSyncStatus);
      setSyncToast({
        kind: 'success',
        message: `Synced ${res.syncedCount} records to Central MySQL`,
      });
    } catch (error) {
      console.error('Unable to sync pending attendance data.', error);
      setPendingQueue(offlineStore.getPendingQueue());
      try {
        const currentStatus = await smartAttendApi.getSyncStatus();
        setSyncStatus(currentStatus);
        if (!currentStatus.central_db_online) {
          setSyncToast({
            kind: 'warning',
            message: 'Central MySQL unreachable — data stays safely queued in local SQLite',
          });
        } else {
          setSyncToast({
            kind: 'error',
            message: error instanceof Error ? error.message : 'Unable to sync pending records.',
          });
        }
      } catch (statusError) {
        console.error('Unable to refresh sync status after a failed sync.', statusError);
        setSyncToast({
          kind: 'error',
          message: error instanceof Error ? error.message : 'Unable to sync pending records.',
        });
      }
    } finally {
      setIsSyncing(false);
    }
  }

  // Automatically flush queued records when coming back online
  useEffect(() => {
    if (!isOffline && pendingQueue.length > 0 && !isSyncing) {
      void syncPendingQueue();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOffline]);

  async function handleLogin(payload: { email: string; password: string }) {
    const res = await smartAttendApi.login(payload);
    setBackendReachable(true);
    smartAttendApi.setAccessToken(res.accessToken);
    setUser({ ...res.user, accessToken: res.accessToken });
  }

  async function handleRegister(payload: RegisterStudentPayload) {
    const res = await smartAttendApi.registerStudent(payload);
    setBackendReachable(true);
    smartAttendApi.setAccessToken(res.accessToken);
    setUser({ ...res.user, accessToken: res.accessToken });
  }

  function handleLogout() {
    smartAttendApi.setAccessToken(null);
    setUser(null);
  }

  async function handleCreateUser(payload: CreateUserPayload) {
    const createdUser = await smartAttendApi.createUser(payload);
    setManagedUsers((current) => [...current, createdUser]);
    return createdUser;
  }

  async function handleDeleteUser(userId: string) {
    await smartAttendApi.deleteUser(userId);
    setManagedUsers((current) => current.filter((managedUser) => managedUser.id !== userId));
  }

  async function handleEnrollStudent(payload: {
    rollNo: string;
    name: string;
    department: string;
    semester: string;
    photos: string[];
  }) {
    const { student, queued } = await smartAttendApi.enrollStudent(payload, {
      offline: isOffline,
    });
    const nextStudents = [student, ...students.filter((item) => item.id !== student.id)];
    setStudents(nextStudents);

    if (queued) {
      setPendingQueue(offlineStore.getPendingQueue());
    }
    return { queued };
  }

  async function handleAddCourse(payload: CreateCoursePayload) {
    const result = await smartAttendApi.createCourse(payload, { offline: isOffline });
    setCourses((current) => [
      result.course,
      ...current.filter((course) => course.id !== result.course.id),
    ]);
    if (result.queued) setPendingQueue(offlineStore.getPendingQueue());
    return result;
  }

  async function handleDeleteCourse(courseId: string) {
    await smartAttendApi.deleteCourse(courseId);
    setCourses((current) => current.filter((course) => course.id !== courseId));
    setStats((current) => current.filter((stat) => stat.courseId !== courseId));
    setShortAttendanceRows((current) => current.filter((row) => row.courseId !== courseId));
    setLeaveRequests((current) => current.filter((leave) => leave.courseId !== courseId));
  }

  async function handleDeleteStudent(studentId: string) {
    await smartAttendApi.deleteStudent(studentId);
    setStudents((current) => current.filter((student) => student.id !== studentId));
    setStats((current) => current.filter((stat) => stat.studentId !== studentId));
    setShortAttendanceRows((current) => current.filter((row) => row.studentId !== studentId));
    setLeaveRequests((current) => current.filter((leave) => leave.studentId !== studentId));
    setKioskFeed((current) => current.filter((entry) => entry.studentId !== studentId));
  }

  async function handleConfirmAttendance(payload: {
    sessionId?: string;
    courseId: string;
    lectureId: string;
    date: string;
    records: Array<{ studentId: string; status: 'present' | 'absent'; confidenceScore: number }>;
  }) {
    const res = await smartAttendApi.confirmAttendance({
      ...payload,
      offline: isOffline,
    });

    if (res.queued) {
      setPendingQueue(offlineStore.getPendingQueue());
    } else {
      const report = await smartAttendApi.getShortAttendanceReport({
        courses,
        threshold: 75,
      });
      setShortAttendanceRows(report);
      setStats(report.map((row) => ({
        studentId: row.studentId,
        courseId: row.courseId,
        attended: row.attended,
        total: row.total,
      })));
    }
    return res;
  }

  async function handleKioskScan(
    course: Course,
    frames: Blob[]
  ): Promise<KioskVerificationFeedback> {
    const result = await smartAttendApi.verifyKioskScan({
      courseId: course.id,
      courseCode: course.code,
      offline: isOffline,
      frames,
    });
    if (result.queued) setPendingQueue(offlineStore.getPendingQueue());
    const checkIn = result.checkIn;
    if (checkIn) setKioskFeed((current) => [checkIn, ...current]);
    return result;
  }

  async function handleApplyLeave(payload: {
    courseId: string;
    courseCode: string;
    courseTitle: string;
    fromDate: string;
    toDate: string;
    reason: string;
    documentName?: string;
  }) {
    if (!user?.studentId) {
      throw new Error('This student account is not linked to an enrolled student profile.');
    }
    const { leave, queued } = await smartAttendApi.applyLeave(
      {
        ...payload,
        studentId: user.studentId,
        studentName: user.name,
        rollNo: user.rollNo ?? '',
      },
      { offline: isOffline }
    );
    const nextLeaves = [leave, ...leaveRequests];
    setLeaveRequests(nextLeaves);

    if (queued) {
      setPendingQueue(offlineStore.getPendingQueue());
    }
  }

  async function handleResolveLeave(
    leaveId: string,
    status: Exclude<LeaveStatus, 'pending'>
  ) {
    const { queued } = await smartAttendApi.resolveLeave(leaveId, status, {
      offline: isOffline,
    });
    const nextLeaves = leaveRequests.map((l) =>
      l.id === leaveId ? { ...l, status } : l
    );
    setLeaveRequests(nextLeaves);

    if (queued) {
      setPendingQueue(offlineStore.getPendingQueue());
    }
  }

  function handleSelectSidebarSection(sectionId: string) {
    if (!user) return;
    if (user.role === 'teacher') {
      setTeacherMode(sectionId as TeacherMode);
      return;
    }
    if (user.role === 'admin') {
      setAdminSection(sectionId);
      document.getElementById(`section-${sectionId}`)?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    setStudentSection(sectionId);
    document.getElementById(`section-${sectionId}`)?.scrollIntoView({ behavior: 'smooth' });
  }

  if (!user) {
    return (
      <LoginPage
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onLogin={handleLogin}
        onRegister={handleRegister}
      />
    );
  }

  const activeSection =
    user.role === 'admin'
      ? adminSection
      : user.role === 'teacher'
        ? teacherMode
        : studentSection;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <TopStatusBar
        user={user}
        isOffline={isOffline}
        centralDbOnline={syncStatus.central_db_online}
        centralDbName={syncStatus.central_db_name}
        pendingCount={pendingQueue.length + syncStatus.pending_total}
        isSyncing={isSyncing}
        darkMode={darkMode}
        onSyncNow={() => void syncPendingQueue()}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onLogout={handleLogout}
        onOpenMobileMenu={() => setMobileMenuOpen(true)}
      />
      {syncToast && (
        <div
          role={syncToast.kind === 'error' ? 'alert' : 'status'}
          className={`fixed right-4 top-16 z-50 flex max-w-md items-start gap-3 rounded-lg border p-3 text-sm shadow-lg ${
            syncToast.kind === 'success'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100'
              : syncToast.kind === 'warning'
                ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100'
                : 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100'
          }`}
        >
          <span>{syncToast.message}</span>
          <button
            type="button"
            onClick={() => setSyncToast(null)}
            aria-label="Dismiss sync message"
            className="font-semibold opacity-70 hover:opacity-100"
          >
            ×
          </button>
        </div>
      )}

      <div className="mx-auto flex max-w-[1440px]">
        <SidebarNav
          user={user}
          activeSection={activeSection}
          onSelectSection={handleSelectSidebarSection}
          isOffline={isOffline}
          pendingQueue={pendingQueue}
          onSyncNow={() => void syncPendingQueue()}
          isSyncing={isSyncing}
          lastSyncedAt={lastSyncedAt}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {user.role === 'admin' && (
            <AdminDashboard
              students={students}
              courses={courses}
              stats={stats}
              reportRows={shortAttendanceRows}
              isOffline={isOffline}
              onEnrollStudent={handleEnrollStudent}
              onAddCourse={handleAddCourse}
              onDeleteCourse={handleDeleteCourse}
              onDeleteStudent={handleDeleteStudent}
              users={managedUsers}
              usersLoading={usersLoading}
              usersError={usersError}
              currentUserId={user.id}
              onCreateUser={handleCreateUser}
              onDeleteUser={handleDeleteUser}
            />
          )}

          {user.role === 'teacher' && (
            <TeacherConsole
              courses={courses}
              students={students}
              kioskFeed={kioskFeed}
              leaveRequests={leaveRequests}
              isOffline={isOffline}
              activeMode={teacherMode}
              onChangeMode={setTeacherMode}
              onConfirmAttendance={handleConfirmAttendance}
              onKioskScan={handleKioskScan}
              onResolveLeave={handleResolveLeave}
              onQueueChanged={() => setPendingQueue(offlineStore.getPendingQueue())}
            />
          )}

          {user.role === 'student' && (
            <StudentPortal
              user={user}
              courses={courses}
              stats={stats}
              leaveRequests={leaveRequests}
              isOffline={isOffline}
              onApplyLeave={handleApplyLeave}
            />
          )}
        </main>
      </div>
    </div>
  );
}
