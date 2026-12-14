import { AlertTriangle, CalendarPlus, CheckCircle2, FileText } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { LeaveModal } from '../components/LeaveModal';
import type {
  AuthUser,
  Course,
  CourseAttendanceStat,
  LeaveRequest,
  StudentSubjectCard,
} from '../types/attendance';
import {
  calculateClassesNeededForThreshold,
  calculatePercentage,
} from '../utils/attendanceLogic';

interface StudentPortalProps {
  user: AuthUser;
  courses: Course[];
  stats: CourseAttendanceStat[];
  leaveRequests: LeaveRequest[];
  isOffline: boolean;
  onApplyLeave: (payload: {
    courseId: string;
    courseCode: string;
    courseTitle: string;
    fromDate: string;
    toDate: string;
    reason: string;
    documentName?: string;
  }) => Promise<void>;
}

export function StudentPortal({
  user,
  courses,
  stats,
  leaveRequests,
  isOffline,
  onApplyLeave,
}: StudentPortalProps) {
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [semesterFilter, setSemesterFilter] = useState(user.semesterKey ?? 'BSCS-7');
  const [departmentFilter, setDepartmentFilter] = useState(user.department || 'Computer Science');
  const semesters = Array.from(new Set([
    'BSCS-7',
    ...courses.map((course) => course.semesterKey ?? String(course.semester)),
  ]));
  const departments = Array.from(new Set([
    'Computer Science',
    ...courses.map((course) => course.department),
  ]));
  const visibleCourses = courses.filter(
    (course) =>
      course.semesterKey?.toLowerCase() === semesterFilter.toLowerCase() &&
      course.department === departmentFilter
  );
  const visibleCourseIds = new Set(visibleCourses.map((course) => course.id));

  const subjectCards: StudentSubjectCard[] = useMemo(() => {
    const studentStats = stats.filter(
      (s) => user.studentId !== undefined &&
        s.studentId === user.studentId &&
        visibleCourseIds.has(s.courseId)
    );
    return studentStats
      .map((stat) => {
        const course = visibleCourses.find((c) => c.id === stat.courseId);
        if (!course) return null;
        return {
          courseId: course.id,
          courseCode: course.code,
          courseTitle: course.title,
          instructor: course.instructor,
          attended: stat.attended,
          total: stat.total,
          percentage: calculatePercentage(stat.attended, stat.total),
          classesNeededFor75: calculateClassesNeededForThreshold(stat.attended, stat.total, 75),
        };
      })
      .filter((x): x is StudentSubjectCard => x !== null);
  }, [stats, courses, user.studentId, visibleCourseIds]);

  const studentLeaves = useMemo(
    () => leaveRequests.filter((l) => user.studentId !== undefined && l.studentId === user.studentId),
    [leaveRequests, user.studentId]
  );

  const enrolledCourses = visibleCourses;

  useEffect(() => {
    if (enrolledCourses.length === 0) setLeaveModalOpen(false);
  }, [enrolledCourses.length]);

  return (
    <div className="space-y-8">
      {/* Header + Primary Action */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Student Attendance Portal
          </h1>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            {user.name}{user.rollNo ? ` · ${user.rollNo}` : ''} · Minimum 75% attendance required per subject
          </p>
        </div>

        <button
          type="button"
          onClick={() => setLeaveModalOpen(true)}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 whitespace-nowrap shrink-0"
        >
          <CalendarPlus className="h-4 w-4" />
          <span>Apply for Leave</span>
        </button>
      </div>

      {/* Subject-wise Attendance Cards with 75% Minimum Threshold Bar */}
      <section id="section-subjects" aria-labelledby="subjects-heading" className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2
            id="subjects-heading"
            className="font-display text-lg font-semibold text-slate-900 dark:text-white"
          >
            Subject-Wise Attendance & 75% Threshold
          </h2>
          <div className="flex gap-2">
            <label className="sr-only" htmlFor="student-semester-filter">Semester</label>
            <select
              id="student-semester-filter"
              value={semesterFilter}
              onChange={(event) => setSemesterFilter(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
            >
              {semesters.map((semester) => <option key={semester} value={semester}>{semester}</option>)}
            </select>
            <label className="sr-only" htmlFor="student-department-filter">Department</label>
            <select
              id="student-department-filter"
              value={departmentFilter}
              onChange={(event) => setDepartmentFilter(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
            >
              {departments.map((department) => <option key={department} value={department}>{department}</option>)}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {subjectCards.length === 0 && (
            <div className="text-sm text-slate-500 dark:text-slate-400">
              <p>No attendance records yet.</p>
              {visibleCourses.length > 0 && (
                <p className="mt-1">
                  Courses: {visibleCourses.map((course) => `${course.code} · ${course.title}`).join(', ')}
                </p>
              )}
            </div>
          )}
          {subjectCards.map((card) => {
            const isSafe = card.percentage >= 75;
            const isCritical = card.percentage < 65;

            return (
              <div
                key={card.courseId}
                className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-mono text-xs font-medium text-indigo-600 dark:text-indigo-400">
                      {card.courseCode} · {card.instructor}
                    </p>
                    <h3 className="mt-1 font-display text-base font-semibold text-slate-900 dark:text-white">
                      {card.courseTitle}
                    </h3>
                  </div>

                  <span
                    className={`font-display text-2xl font-bold tabular-nums ${
                      isSafe
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : isCritical
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {card.percentage.toFixed(1)}%
                  </span>
                </div>

                {/* Progress Bar with 75% Threshold Marker */}
                <div className="mt-4">
                  <div className="relative h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      style={{ width: `${Math.min(100, card.percentage)}%` }}
                      className={`h-full rounded-full transition-all ${
                        isSafe
                          ? 'bg-emerald-500'
                          : isCritical
                            ? 'bg-red-500'
                            : 'bg-amber-500'
                      }`}
                    />
                    {/* 75% vertical marker */}
                    <div
                      aria-hidden="true"
                      style={{ left: '75%' }}
                      className="absolute inset-y-0 w-0.5 bg-slate-900 dark:bg-white"
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>
                      {card.attended} / {card.total} lectures attended
                    </span>
                    <span className="font-mono">75% min threshold</span>
                  </div>
                </div>

                {/* Explicit Semantic Status Line */}
                <div className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                  {isSafe ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Above 75% compliance requirement
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400 tabular-nums">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Below 75% · Attend next {card.classesNeededFor75} consecutive lectures to recover
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Lecture-by-Lecture Attendance History */}
      <section
        id="section-history"
        aria-labelledby="history-heading"
        className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2
          id="history-heading"
          className="font-display text-lg font-semibold text-slate-900 dark:text-white"
        >
          Lecture-by-Lecture Attendance History
        </h2>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="py-2.5 pr-4">Date</th>
                <th className="py-2.5 px-4">Course</th>
                <th className="py-2.5 px-4">Lecture Topic</th>
                <th className="py-2.5 px-4">Capture Mode</th>
                <th className="py-2.5 pl-4 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              <tr>
                <td colSpan={5} className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                  No attendance records yet.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Submitted Leave Applications */}
      <section
        id="section-my-leaves"
        aria-labelledby="my-leaves-heading"
        className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
          <h2
            id="my-leaves-heading"
            className="font-display text-lg font-semibold text-slate-900 dark:text-white"
          >
            My Leave Applications
          </h2>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {studentLeaves.length} total
          </span>
        </div>

        {studentLeaves.length === 0 ? (
          <p className="py-6 text-sm text-slate-500 dark:text-slate-400">
            No leave applications submitted yet.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {studentLeaves.map((leave) => (
              <li
                key={leave.id}
                className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center"
              >
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                      {leave.courseCode}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {leave.fromDate} to {leave.toDate}
                    </span>
                    {leave.documentName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <FileText className="h-3 w-3" />
                          {leave.documentName}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-slate-800 dark:text-slate-200">
                    {leave.reason}
                  </p>
                </div>

                <span
                  className={`font-mono text-xs font-semibold capitalize whitespace-nowrap shrink-0 ${
                    leave.status === 'approved'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : leave.status === 'rejected'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {leave.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <LeaveModal
        open={leaveModalOpen}
        courses={enrolledCourses}
        isOffline={isOffline}
        onClose={() => setLeaveModalOpen(false)}
        onSubmitLeave={onApplyLeave}
      />
    </div>
  );
}
