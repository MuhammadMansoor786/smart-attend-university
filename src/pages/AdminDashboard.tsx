import { AlertTriangle, CheckCircle2, ScanFace, Trash2, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ComplianceTable } from '../components/ComplianceTable';
import { EnrollmentDesk } from '../components/EnrollmentDesk';
import type { Course, CourseAttendanceStat, ShortAttendanceRow, Student } from '../types/attendance';
import { buildShortAttendanceRows, calculatePercentage } from '../utils/attendanceLogic';
import type {
  CreateCoursePayload,
  CreateUserPayload,
  ManagedUser,
} from '../services/api';

interface AdminDashboardProps {
  students: Student[];
  courses: Course[];
  stats: CourseAttendanceStat[];
  reportRows?: ShortAttendanceRow[];
  isOffline: boolean;
  onEnrollStudent: (payload: {
    rollNo: string;
    name: string;
    department: string;
    semester: string;
    photos: string[];
  }) => Promise<{ queued: boolean }>;
  onAddCourse: (payload: CreateCoursePayload) => Promise<{ course: Course; queued: boolean }>;
  onDeleteCourse: (courseId: string) => Promise<void>;
  onDeleteStudent: (studentId: string) => Promise<void>;
  users: ManagedUser[];
  usersLoading: boolean;
  usersError: string | null;
  currentUserId: string;
  onCreateUser: (payload: CreateUserPayload) => Promise<ManagedUser>;
  onDeleteUser: (userId: string) => Promise<void>;
}

export function AdminDashboard({
  students,
  courses,
  stats,
  reportRows,
  isOffline,
  onEnrollStudent,
  onAddCourse,
  onDeleteCourse,
  onDeleteStudent,
  users,
  usersLoading,
  usersError,
  currentUserId,
  onCreateUser,
  onDeleteUser,
}: AdminDashboardProps) {
  const [courseForm, setCourseForm] = useState<CreateCoursePayload>({
    code: '',
    title: '',
    department: 'Computer Science',
    semester: 'BSCS-7',
    minAttendancePct: 75,
  });
  const [courseError, setCourseError] = useState<string | null>(null);
  const [courseNotice, setCourseNotice] = useState<string | null>(null);
  const [savingCourse, setSavingCourse] = useState(false);
  const [userForm, setUserForm] = useState<CreateUserPayload>({
    name: '',
    email: '',
    password: '',
    role: 'teacher',
    department: 'Computer Science',
  });
  const [userFormError, setUserFormError] = useState<string | null>(null);
  const [userFormNotice, setUserFormNotice] = useState<string | null>(null);
  const [savingUser, setSavingUser] = useState(false);
  const departmentOptions = Array.from(new Set([
    'Computer Science',
    ...courses.map((course) => course.department),
  ]));
  const semesterOptions = Array.from(new Set([
    ...Array.from({ length: 8 }, (_, index) => `BSCS-${index + 1}`),
    ...courses.map((course) => course.semesterKey ?? String(course.semester)),
  ]));

  const kpis = useMemo(() => {
    const totalEmbeddings = students.reduce((sum, s) => sum + s.enrolledFaceCount, 0);
    const totalAttended = stats.reduce((sum, s) => sum + s.attended, 0);
    const totalLectures = stats.reduce((sum, s) => sum + s.total, 0);
    const avgAttendance = calculatePercentage(totalAttended, totalLectures);
    const shortAlerts = reportRows?.length ?? buildShortAttendanceRows(students, courses, stats, 75).length;

    return {
      totalStudents: students.length,
      totalEmbeddings,
      avgAttendance,
      shortAlerts,
    };
  }, [students, courses, stats, reportRows]);

  async function handleAddCourse(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCourseError(null);
    setCourseNotice(null);
    setSavingCourse(true);
    try {
      const result = await onAddCourse(courseForm);
      setCourseNotice(
        result.queued
          ? 'Course saved locally and queued for backend sync.'
          : 'Course created successfully.'
      );
      setCourseForm({
        code: '',
        title: '',
        department: 'Computer Science',
        semester: 'BSCS-7',
        minAttendancePct: 75,
      });
    } catch (error) {
      setCourseError(error instanceof Error ? error.message : 'Unable to create course.');
    } finally {
      setSavingCourse(false);
    }
  }

  async function handleCreateUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUserFormError(null);
    setUserFormNotice(null);
    setSavingUser(true);
    try {
      const createdUser = await onCreateUser(userForm);
      setUserFormNotice(`Created ${createdUser.role} account for ${createdUser.email}.`);
      setUserForm({
        name: '',
        email: '',
        password: '',
        role: 'teacher',
        department: 'Computer Science',
      });
    } catch (error) {
      setUserFormError(error instanceof Error ? error.message : 'Unable to create user account.');
    } finally {
      setSavingUser(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Coordinator Overview & Compliance
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Manage biometric student enrollment and monitor 75% attendance thresholds across departments.
        </p>
      </div>

      {/* Overview KPI Cards */}
      <section
        id="section-overview"
        aria-label="University attendance metrics"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Total Students</span>
            <Users className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <p className="mt-2 font-display text-3xl font-bold text-slate-900 dark:text-white tabular-nums">
            {kpis.totalStudents}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Across {courses.length} active courses
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Enrolled Face Embeddings</span>
            <ScanFace className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <p className="mt-2 font-display text-3xl font-bold text-slate-900 dark:text-white tabular-nums">
            {kpis.totalEmbeddings}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Multi-angle ArcFace vectors
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Today&apos;s Attendance %</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="mt-2 font-display text-3xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {kpis.avgAttendance.toFixed(1)}%
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Campus-wide verified average
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Short-Attendance Alerts (&lt; 75%)</span>
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <p className="mt-2 font-display text-3xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">
            {kpis.shortAlerts}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Course enrollments below threshold
          </p>
        </div>
      </section>

      <section
        id="section-courses"
        className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
          Courses
        </h2>
        {courses.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            No courses created yet.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {courses.map((course) => (
              <li key={course.id} className="flex items-center justify-between gap-3 py-2 text-sm text-slate-700 dark:text-slate-200">
                <span>
                  <span className="font-mono font-medium">{course.code}</span>
                  <span className="mx-2 text-slate-400">·</span>
                  {course.title}
                  <span className="ml-2 text-xs text-slate-500">
                    {course.department} · {course.semesterKey ?? course.semester}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={isOffline || course.id.startsWith('local-')}
                  onClick={async () => {
                    if (!window.confirm(`Delete ${course.code} and its attendance history?`)) return;
                    setCourseError(null);
                    try {
                      await onDeleteCourse(course.id);
                    } catch (error) {
                      setCourseError(error instanceof Error ? error.message : 'Unable to delete course.');
                    }
                  }}
                  aria-label={`Delete ${course.code}`}
                  className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={handleAddCourse} className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <input
            required
            aria-label="Course code"
            placeholder="Course code"
            value={courseForm.code}
            onChange={(event) => setCourseForm({ ...courseForm, code: event.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            required
            aria-label="Course title"
            placeholder="Course title"
            value={courseForm.title}
            onChange={(event) => setCourseForm({ ...courseForm, title: event.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <select
            required
            aria-label="Department"
            value={courseForm.department}
            onChange={(event) => setCourseForm({ ...courseForm, department: event.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            {departmentOptions.map((department) => (
              <option key={department} value={department}>{department}</option>
            ))}
          </select>
          <select
            required
            aria-label="Semester"
            value={courseForm.semester}
            onChange={(event) => setCourseForm({ ...courseForm, semester: event.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            {semesterOptions.map((semester) => (
              <option key={semester} value={semester}>{semester}</option>
            ))}
          </select>
          <label className="text-sm text-slate-600 dark:text-slate-300">
            Minimum attendance %
            <input
              required
              type="number"
              min="1"
              max="100"
              value={courseForm.minAttendancePct}
              onChange={(event) =>
                setCourseForm({ ...courseForm, minAttendancePct: Number(event.target.value) })
              }
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={savingCourse}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {savingCourse ? 'Adding course...' : isOffline ? 'Queue course' : 'Add Course'}
            </button>
          </div>
          {courseError && <p role="alert" className="text-sm text-red-600">{courseError}</p>}
          {courseNotice && <p role="status" className="text-sm text-emerald-700">{courseNotice}</p>}
        </form>
      </section>

      <section
        id="section-users"
        className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            User Accounts
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Manage administrator, teacher, and student sign-in accounts.
          </p>
        </div>

        {usersLoading ? (
          <p className="py-5 text-sm text-slate-500 dark:text-slate-400">Loading user accounts...</p>
        ) : usersError ? (
          <p role="alert" className="py-5 text-sm text-red-600 dark:text-red-400">{usersError}</p>
        ) : users.length === 0 ? (
          <p className="py-5 text-sm text-slate-500 dark:text-slate-400">No user accounts found.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {users.map((managedUser) => (
              <li key={managedUser.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900 dark:text-white">
                    {managedUser.name}
                    <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs capitalize text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {managedUser.role}
                    </span>
                  </p>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                    {managedUser.email} · {managedUser.department}
                    {managedUser.createdAt && ` · Created ${new Date(managedUser.createdAt).toLocaleDateString()}`}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isOffline || managedUser.id === currentUserId}
                  onClick={async () => {
                    if (!window.confirm(`Delete the ${managedUser.role} account for ${managedUser.email}?`)) return;
                    setUserFormError(null);
                    try {
                      await onDeleteUser(managedUser.id);
                    } catch (error) {
                      setUserFormError(error instanceof Error ? error.message : 'Unable to delete user account.');
                    }
                  }}
                  aria-label={`Delete user ${managedUser.email}`}
                  title={managedUser.id === currentUserId ? 'You cannot delete your own account.' : 'Delete user account'}
                  className="self-start rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-red-950/40 sm:self-auto"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={handleCreateUser} className="mt-5 grid grid-cols-1 gap-3 border-t border-slate-200 pt-5 sm:grid-cols-2 dark:border-slate-800">
          <input
            required
            aria-label="User full name"
            autoComplete="name"
            placeholder="Full name"
            value={userForm.name}
            onChange={(event) => setUserForm({ ...userForm, name: event.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            required
            type="email"
            aria-label="User email"
            autoComplete="email"
            placeholder="University email"
            value={userForm.email}
            onChange={(event) => setUserForm({ ...userForm, email: event.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            required
            type="password"
            minLength={8}
            aria-label="Temporary password"
            autoComplete="new-password"
            placeholder="Password (at least 8 characters)"
            value={userForm.password}
            onChange={(event) => setUserForm({ ...userForm, password: event.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <select
            aria-label="User role"
            value={userForm.role}
            onChange={(event) => setUserForm({ ...userForm, role: event.target.value as CreateUserPayload['role'] })}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm capitalize dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="teacher">Teacher</option>
            <option value="student">Student</option>
            <option value="admin">Admin</option>
          </select>
          <input
            required
            aria-label="User department"
            placeholder="Department"
            value={userForm.department}
            onChange={(event) => setUserForm({ ...userForm, department: event.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <button
            type="submit"
            disabled={savingUser || isOffline}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {savingUser ? 'Creating account...' : 'Create User Account'}
          </button>
          {userFormError && <p role="alert" className="text-sm text-red-600">{userFormError}</p>}
          {userFormNotice && <p role="status" className="text-sm text-emerald-700">{userFormNotice}</p>}
        </form>
      </section>

      {/* Student Enrollment Desk */}
      <div id="section-enrollment">
        <EnrollmentDesk
          existingRollNos={students.map((s) => s.rollNo)}
          isOffline={isOffline}
          onEnroll={onEnrollStudent}
        />
      </div>

      <section
        id="section-students"
        className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
          Enrolled Students
        </h2>
        {students.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">No students enrolled yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {students.map((student) => (
              <li key={student.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="text-slate-700 dark:text-slate-200">
                  <span className="font-mono font-medium">{student.rollNo}</span>
                  <span className="mx-2 text-slate-400">·</span>
                  {student.name}
                  <span className="ml-2 text-xs text-slate-500">
                    {student.department} · {student.semesterKey ?? student.semester}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={isOffline || student.id.startsWith('local-')}
                  onClick={async () => {
                    if (!window.confirm(`Delete student ${student.rollNo}? This also removes their attendance and leave records.`)) return;
                    try {
                      await onDeleteStudent(student.id);
                    } catch (error) {
                      setCourseError(error instanceof Error ? error.message : 'Unable to delete student.');
                    }
                  }}
                  aria-label={`Delete student ${student.rollNo}`}
                  className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {courseError && <p role="alert" className="mt-3 text-sm text-red-600">{courseError}</p>}
      </section>

      {/* 75% Short-Attendance Compliance Table */}
      <div id="section-compliance">
        <ComplianceTable
          students={students}
          courses={courses}
          stats={stats}
          reportRows={reportRows}
          isOffline={isOffline}
        />
      </div>
    </div>
  );
}
