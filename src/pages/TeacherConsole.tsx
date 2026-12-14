import {
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileText,
  Save,
  ScanFace,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { BoundingBoxViewer } from '../components/BoundingBoxViewer';
import { KioskCameraMode } from '../components/KioskCameraMode';
import { smartAttendApi } from '../services/api';
import type {
  Course,
  FinalizedSessionRecord,
  GroupPhotoItem,
  KioskCheckIn,
  KioskVerificationFeedback,
  LeaveRequest,
  LeaveStatus,
  Student,
} from '../types/attendance';
import { computeRosterDiff, confirmOrReassignFaceBox } from '../utils/attendanceLogic';

export type TeacherMode = 'group-photo' | 'kiosk' | 'leaves';

interface TeacherConsoleProps {
  courses: Course[];
  students: Student[];
  kioskFeed: KioskCheckIn[];
  leaveRequests: LeaveRequest[];
  isOffline: boolean;
  activeMode: TeacherMode;
  onChangeMode: (mode: TeacherMode) => void;
  onConfirmAttendance: (payload: {
    sessionId?: string;
    courseId: string;
    lectureId: string;
    date: string;
    records: Array<{ studentId: string; status: 'present' | 'absent'; confidenceScore: number }>;
  }) => Promise<{ record: FinalizedSessionRecord; queued: boolean }>;
  onKioskScan: (course: Course, frames: Blob[]) => Promise<KioskVerificationFeedback>;
  onResolveLeave: (leaveId: string, status: Exclude<LeaveStatus, 'pending'>) => Promise<void>;
  onQueueChanged: () => void;
}

export function TeacherConsole({
  courses,
  students,
  kioskFeed,
  leaveRequests,
  isOffline,
  activeMode,
  onChangeMode,
  onConfirmAttendance,
  onKioskScan,
  onResolveLeave,
  onQueueChanged,
}: TeacherConsoleProps) {
  const [selectedCourseId, setSelectedCourseId] = useState(() =>
    courses.find(
      (course) => course.department === 'Computer Science' && course.semesterKey === 'BSCS-7'
    )?.id ?? courses[0]?.id ?? ''
  );
  const activeCourse = courses.find((c) => c.id === selectedCourseId) ?? courses[0];
  const [analysisQueued, setAnalysisQueued] = useState(false);
  const [exportingReport, setExportingReport] = useState<'csv' | 'pdf' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    if (courses.some((course) => course.id === selectedCourseId)) return;
    const preferredCourse = courses.find(
      (course) => course.department === 'Computer Science' && course.semesterKey === 'BSCS-7'
    );
    setSelectedCourseId(preferredCourse?.id ?? courses[0]?.id ?? '');
  }, [courses, selectedCourseId]);

  const courseStudents = useMemo(() => {
    return activeCourse
      ? students.filter((student) => student.courseIds.includes(activeCourse.id))
      : [];
  }, [students, activeCourse?.id]);

  // Mode A: Group Photo State
  const [photos, setPhotos] = useState<GroupPhotoItem[]>([]);
  const [groupPhotoFiles, setGroupPhotoFiles] = useState<File[]>([]);
  const [groupSessionId, setGroupSessionId] = useState<string>();
  const [serverRosterDiff, setServerRosterDiff] = useState<
    Record<string, { status: 'present' | 'absent'; confidence: number }>
  >({});
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [manualOverrides, setManualOverrides] = useState<Record<string, 'present' | 'absent'>>({});
  const [reassignedBoxIds, setReassignedBoxIds] = useState<Set<string>>(() => new Set());
  const [savingAttendance, setSavingAttendance] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const rosterDiff = useMemo(
    () => analysisQueued
      ? []
      : computeRosterDiff(courseStudents, photos, manualOverrides, reassignedBoxIds, serverRosterDiff),
    [analysisQueued, courseStudents, photos, manualOverrides, reassignedBoxIds, serverRosterDiff]
  );

  const presentEntries = rosterDiff.filter((r) => r.status === 'present');
  const absentEntries = rosterDiff.filter((r) => r.status === 'absent');
  const pendingLeavesCount = leaveRequests.filter((l) => l.status === 'pending').length;

  async function handleUploadGroupPhotos(files: File[], replaceExisting = false) {
    if (!activeCourse || files.length === 0) return;
    setIsAnalyzing(true);
    setSaveNotice(null);
    try {
      const allFiles = [...(replaceExisting ? [] : groupPhotoFiles), ...files].slice(0, 3);
      const imageUrls = await Promise.all(allFiles.map((file) => new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string') resolve(reader.result);
            else reject(new Error(`Unable to read ${file.name}.`));
          };
          reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`));
          reader.readAsDataURL(file);
        })));
      const result = await smartAttendApi.analyzeGroupPhoto({
        courseId: activeCourse.id,
        files: allFiles,
        labels: allFiles.map((file) => file.name.replace(/\.[^/.]+$/, '').slice(0, 22)),
        imageUrls,
        offline: isOffline,
      });
      setPhotos(result.photos);
      setGroupPhotoFiles(allFiles);
      setGroupSessionId(result.sessionId || undefined);
      setAnalysisQueued(result.queued);
      setServerRosterDiff(Object.fromEntries(
        result.rosterDiff.map((entry) => [
          entry.studentId,
          { status: entry.status, confidence: entry.confidence },
        ])
      ));
      setManualOverrides({});
      setReassignedBoxIds(new Set());
      if (result.queued) onQueueChanged();
    } catch (error) {
      setSaveNotice(error instanceof Error ? error.message : 'Group photo analysis failed.');
    } finally {
      setIsAnalyzing(false);
    }
  }

  function handleRemovePhoto(photoId: string) {
    setPhotos((prev) => prev.filter((p) => p.id !== photoId));
  }

  useEffect(() => {
    setPhotos([]);
    setGroupPhotoFiles([]);
    setGroupSessionId(undefined);
    setAnalysisQueued(false);
    setServerRosterDiff({});
    setManualOverrides({});
    setReassignedBoxIds(new Set());
  }, [activeCourse?.id]);

  function handleConfirmOrReassignBox(
    boxId: string,
    student: Student
  ) {
    setPhotos((prev) => confirmOrReassignFaceBox(prev, boxId, student));
    setReassignedBoxIds((prev) => new Set(prev).add(boxId));
    setManualOverrides((prev) => {
      const next = { ...prev };
      delete next[student.id];
      return next;
    });
    setSaveNotice(null);
  }

  function toggleStudentManual(studentId: string, currentStatus: 'present' | 'absent') {
    const nextStatus = currentStatus === 'present' ? 'absent' : 'present';
    setManualOverrides((prev) => ({
      ...prev,
      [studentId]: nextStatus,
    }));
    setSaveNotice(null);
  }

  async function handleFinalizeAttendance() {
    if (!activeCourse || !groupSessionId || analysisQueued || courseStudents.length === 0) return;
    setSavingAttendance(true);
    setSaveNotice(null);
    try {
      const res = await onConfirmAttendance({
        sessionId: groupSessionId,
        courseId: activeCourse.id,
        lectureId: groupSessionId,
        date: new Date().toISOString().slice(0, 10),
        records: rosterDiff.map((entry) => ({
          studentId: entry.studentId,
          status: entry.status,
          confidenceScore: entry.confidence ?? 0,
        })),
      });
      setSaveNotice(
        res.queued
          ? `Saved ${presentEntries.length} present / ${absentEntries.length} absent locally to offline sync queue.`
          : `Attendance finalized and synced for ${activeCourse.code} (${presentEntries.length} present, ${absentEntries.length} absent).`
      );
    } finally {
      setSavingAttendance(false);
    }
  }

  async function handleAttendanceExport(format: 'csv' | 'pdf') {
    if (!activeCourse) return;
    setExportingReport(format);
    setExportError(null);
    try {
      const filters = {
        courseId: activeCourse.id,
        semester: activeCourse.semesterKey ?? String(activeCourse.semester),
        department: activeCourse.department,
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

  if (!activeCourse) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
          No courses created yet
        </h1>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          An administrator must create a course before attendance can be recorded.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header + Course Selector */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Teacher Lecture & Attendance Console
            </h1>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {activeCourse.code} · {activeCourse.department} · Semester {activeCourse.semesterKey ?? activeCourse.semester}
            </p>
          </div>

          <div className="w-full xl:max-w-2xl">
            <div>
              <label htmlFor="teacher-course-select" className="sr-only">
                Select Course
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <select
                  id="teacher-course-select"
                  value={selectedCourseId}
                  onChange={(e) => setSelectedCourseId(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} · {c.title}
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleAttendanceExport('csv')}
                    disabled={isOffline || selectedCourseId.startsWith('local-') || exportingReport !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {exportingReport === 'csv' ? 'Exporting...' : 'Export CSV'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAttendanceExport('pdf')}
                    disabled={isOffline || selectedCourseId.startsWith('local-') || exportingReport !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {exportingReport === 'pdf' ? 'Exporting...' : 'Export PDF'}
                  </button>
                </div>
              </div>
              {exportError && <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">{exportError}</p>}
            </div>
          </div>
        </div>

        {/* 3 Attendance Mode Tabs */}
        <div
          role="tablist"
          aria-label="Attendance capture mode"
          className="flex flex-wrap items-center gap-1.5 border-t border-slate-200 pt-4 dark:border-slate-800"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'group-photo'}
            onClick={() => onChangeMode('group-photo')}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeMode === 'group-photo'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
            }`}
          >
            <Camera className="h-3.5 w-3.5" />
            <span>Mode A — Group Photo Attendance</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'kiosk'}
            onClick={() => onChangeMode('kiosk')}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeMode === 'kiosk'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
            }`}
          >
            <ScanFace className="h-3.5 w-3.5" />
            <span>Mode B — Live Kiosk Camera</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeMode === 'leaves'}
            onClick={() => onChangeMode('leaves')}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeMode === 'leaves'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
            }`}
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            <span>
              Mode C — Leave Requests ({pendingLeavesCount} pending)
            </span>
          </button>
        </div>
      </div>

      {/* Mode A: Group Photo Attendance + Roster Diff */}
      {activeMode === 'group-photo' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Left: Interactive Bounding-Box Viewer */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 xl:col-span-7">
            <BoundingBoxViewer
              photos={photos}
              courseStudents={courseStudents}
              isAnalyzing={isAnalyzing}
              onUploadPhotos={handleUploadGroupPhotos}
              onRemovePhoto={handleRemovePhoto}
              onConfirmOrReassignBox={handleConfirmOrReassignBox}
            />
          </div>

          {/* Right: Live Auto Present / Absent Roster Diff */}
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 xl:col-span-5">
            <div>
              <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Auto Present / Absent Roster Diff
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {presentEntries.length} Present · {absentEntries.length} Absent ·{' '}
                    {courseStudents.length} Enrolled
                  </p>
                </div>
              </div>

              {analysisQueued ? (
                <p className="mt-4 text-sm text-amber-700 dark:text-amber-300">
                  Photos are queued. Attendance cannot be finalized until the backend analyzes them.
                </p>
              ) : courseStudents.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
                  No students enrolled for this course.
                </p>
              ) : rosterDiff.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
                  Upload group photos to generate an attendance roster.
                </p>
              ) : <ul
                data-testid="roster-diff-list"
                className="mt-3 max-h-[420px] divide-y divide-slate-100 overflow-y-auto pr-1 dark:divide-slate-800"
              >
                {rosterDiff.map((entry) => {
                  const isPresent = entry.status === 'present';
                  return (
                    <li
                      key={entry.studentId}
                      className="flex items-center justify-between gap-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                            {entry.rollNo}
                          </span>
                          <span className="truncate text-sm font-medium text-slate-900 dark:text-white">
                            {entry.name}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {entry.source === 'ai-confirmed' &&
                            `AI Detected · ${entry.confidence}% confidence`}
                          {entry.source === 'ai-reassigned' &&
                            `Confirmed / Reassigned · ${entry.confidence}%`}
                          {entry.source === 'manual' && 'Manually overridden by faculty'}
                          {entry.source === 'none' && 'Not detected in uploaded frames'}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleStudentManual(entry.studentId, entry.status)}
                        aria-label={`Toggle ${entry.name} attendance (currently ${entry.status})`}
                        className={`rounded-lg border px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          isPresent
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700/60 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {isPresent ? 'Present' : 'Absent'}
                      </button>
                    </li>
                  );
                })}
              </ul>}
            </div>

            <div className="mt-5 space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              {saveNotice && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{saveNotice}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleFinalizeAttendance}
                disabled={
                  savingAttendance ||
                  isOffline ||
                  analysisQueued ||
                  !groupSessionId ||
                  courseStudents.length === 0
                }
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                <span>
                  {savingAttendance
                    ? 'Saving Attendance...'
                    : isOffline
                      ? 'Backend required to finalize attendance'
                      : 'Finalize & Save Attendance'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mode B: Live Kiosk Camera Mode */}
      {activeMode === 'kiosk' && (
        <KioskCameraMode
          course={activeCourse}
          kioskFeed={kioskFeed}
          isOffline={isOffline}
          onVerifyFrames={(frames) => onKioskScan(activeCourse, frames)}
        />
      )}

      {/* Mode C: Leave Requests */}
      {activeMode === 'leaves' && (
        <section
          aria-labelledby="leave-requests-heading"
          className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
            <h2
              id="leave-requests-heading"
              className="font-display text-lg font-semibold text-slate-900 dark:text-white"
            >
              Student Leave Requests
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Approve or reject medical and duty leave applications with attached verification documents.
            </p>
          </div>

          {leaveRequests.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No leave requests.
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
              {leaveRequests.map((req) => (
                <li
                  key={req.id}
                  className="flex flex-col justify-between gap-4 py-4 sm:flex-row sm:items-center"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums">
                        {req.rollNo}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {req.studentName}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-xs text-slate-600 dark:text-slate-300">
                        {req.courseCode}
                      </span>
                    </div>
                    <p className="text-sm text-slate-700 dark:text-slate-200">{req.reason}</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>
                        Dates: {req.fromDate} to {req.toDate}
                      </span>
                      {req.documentName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300">
                            <FileText className="h-3.5 w-3.5" />
                            {req.documentName}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {req.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onResolveLeave(req.id, 'approved')}
                          aria-label={`Approve leave for ${req.studentName}`}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onResolveLeave(req.id, 'rejected')}
                          aria-label={`Reject leave for ${req.studentName}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-800/60 dark:bg-red-950/50 dark:text-red-300"
                        >
                          <X className="h-3.5 w-3.5" />
                          <span>Reject</span>
                        </button>
                      </>
                    ) : (
                      <span
                        className={`font-mono text-xs font-semibold capitalize ${
                          req.status === 'approved'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {req.status}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
