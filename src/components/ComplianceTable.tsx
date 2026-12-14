import { Download, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Course, CourseAttendanceStat, ShortAttendanceRow, Student } from '../types/attendance';
import { smartAttendApi } from '../services/api';
import { buildShortAttendanceRows } from '../utils/attendanceLogic';

interface ComplianceTableProps {
  students: Student[];
  courses: Course[];
  stats: CourseAttendanceStat[];
  reportRows?: ShortAttendanceRow[];
  isOffline: boolean;
}

export function ComplianceTable({ students, courses, stats, reportRows, isOffline }: ComplianceTableProps) {
  const [semesterFilter, setSemesterFilter] = useState<string>('BSCS-7');
  const [departmentFilter, setDepartmentFilter] = useState<string>('Computer Science');
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [exportingReport, setExportingReport] = useState<'csv' | 'pdf' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const semesters = Array.from(new Set([
    'BSCS-7',
    ...courses.map((course) => course.semesterKey ?? String(course.semester)),
  ]));
  const departments = Array.from(new Set([
    'Computer Science',
    ...courses.map((course) => course.department),
  ]));

  const rows = useMemo(() => {
    const base = reportRows ?? buildShortAttendanceRows(students, courses, stats, 75);
    return base.filter((row) => {
      if (semesterFilter !== 'all' && row.semesterKey.toLowerCase() !== semesterFilter.toLowerCase()) {
        return false;
      }
      if (departmentFilter !== 'all' && row.department !== departmentFilter) {
        return false;
      }
      if (courseFilter !== 'all' && row.courseId !== courseFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        return (
          row.rollNo.toLowerCase().includes(q) ||
          row.name.toLowerCase().includes(q) ||
          row.courseCode.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [students, courses, stats, reportRows, semesterFilter, departmentFilter, courseFilter, searchQuery]);

  async function handleExport(format: 'csv' | 'pdf') {
    setExportingReport(format);
    setExportError(null);
    try {
      const filters = {
        courseId: courseFilter,
        semester: semesterFilter,
        department: departmentFilter,
        threshold: 75,
      };
      if (format === 'csv') {
        await smartAttendApi.downloadAttendanceCsv(filters);
      } else {
        await smartAttendApi.downloadAttendancePdf(filters);
      }
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Unable to export attendance report.');
    } finally {
      setExportingReport(null);
    }
  }

  return (
    <section
      aria-labelledby="compliance-table-heading"
      className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 dark:border-slate-800 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2
            id="compliance-table-heading"
            className="font-display text-lg font-semibold text-slate-900 dark:text-white"
          >
            75% Short-Attendance Compliance Table
          </h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Students currently below the mandatory 75% university attendance threshold.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
          {/* Search */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search roll no or name"
              aria-label="Search compliance table"
              className="w-48 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          {/* Semester Filter */}
          <select
            aria-label="Filter by semester"
            value={semesterFilter}
            onChange={(e) => setSemesterFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          >
            <option value="all">All Semesters</option>
            {semesters.map((semester) => (
              <option key={semester} value={semester}>{semester}</option>
            ))}
          </select>

          <select
            aria-label="Filter by department"
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          >
            <option value="all">All Departments</option>
            {departments.map((department) => (
              <option key={department} value={department}>{department}</option>
            ))}
          </select>

          {/* Course Filter */}
          <select
            aria-label="Filter by course"
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          >
            <option value="all">All Courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.title}
              </option>
            ))}
          </select>

          {/* CSV Export */}
          <button
            type="button"
            onClick={() => void handleExport('csv')}
            disabled={isOffline || exportingReport !== null || (courseFilter !== 'all' && courseFilter.startsWith('local-'))}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-indigo-600 dark:hover:bg-indigo-700 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exportingReport === 'csv' ? 'Exporting...' : 'Export CSV'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExport('pdf')}
            disabled={isOffline || exportingReport !== null || (courseFilter !== 'all' && courseFilter.startsWith('local-'))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exportingReport === 'pdf' ? 'Exporting...' : 'Export PDF'}</span>
          </button>
          </div>
          {exportError && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{exportError}</p>}
        </div>
      </div>

      {/* Table */}
      <div className="mt-4 overflow-x-auto">
        {rows.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              {reportRows?.length === 0 && students.length === 0
                ? 'No attendance records yet.'
                : 'No short-attendance alerts match the active filters.'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Adjust semester or course filters to review other cohorts.
            </p>
          </div>
        ) : (
          <table className="w-full min-w-[720px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="py-2.5 pr-4">Roll No</th>
                <th className="py-2.5 px-4">Student</th>
                <th className="py-2.5 px-4">Course</th>
                <th className="py-2.5 px-4 text-right">Sem</th>
                <th className="py-2.5 px-4 text-right">Attended</th>
                <th className="py-2.5 px-4 text-right">Attendance %</th>
                <th className="py-2.5 pl-4 text-right">Recovery Needed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {rows.map((row) => {
                const isCritical = row.percentage < 65;
                return (
                  <tr
                    key={`${row.studentId}-${row.courseId}`}
                    className="transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="py-3 pr-4 font-mono text-xs font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                      {row.rollNo}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-white">{row.name}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {row.department}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-mono text-xs font-medium text-indigo-600 dark:text-indigo-400">
                        {row.courseCode}
                      </span>
                      <span className="ml-2 text-xs text-slate-600 dark:text-slate-300">
                        {row.courseTitle}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      {row.semester}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 dark:text-slate-200 tabular-nums">
                      {row.attended} / {row.total}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums">
                      <span
                        className={`font-mono text-xs font-semibold ${
                          isCritical
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {row.percentage.toFixed(1)}%
                      </span>
                    </td>
                    <td className="py-3 pl-4 text-right font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      +{row.classesNeeded} lectures
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
