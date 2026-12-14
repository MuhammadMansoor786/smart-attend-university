import { FileText, Upload, X } from 'lucide-react';
import { useState } from 'react';
import type { Course } from '../types/attendance';

interface LeaveModalProps {
  open: boolean;
  courses: Course[];
  isOffline: boolean;
  onClose: () => void;
  onSubmitLeave: (payload: {
    courseId: string;
    courseCode: string;
    courseTitle: string;
    fromDate: string;
    toDate: string;
    reason: string;
    documentName?: string;
  }) => Promise<void>;
}

export function LeaveModal({
  open,
  courses,
  isOffline,
  onClose,
  onSubmitLeave,
}: LeaveModalProps) {
  const [courseId, setCourseId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [reason, setReason] = useState('');
  const [documentName, setDocumentName] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  function handleDocChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      setDocumentName(file.name);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim() || reason.trim().length < 5) {
      setError('Please enter a brief explanation for your leave request.');
      return;
    }
    if (toDate < fromDate) {
      setError('End date cannot be earlier than start date.');
      return;
    }
    const course = courses.find((c) => c.id === courseId) ?? courses[0];
    if (!course) {
      setError('No enrolled courses are available for this leave request.');
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      await onSubmitLeave({
        courseId: course.id,
        courseCode: course.code,
        courseTitle: course.title,
        fromDate,
        toDate,
        reason: reason.trim(),
        documentName: documentName || undefined,
      });
      setReason('');
      setDocumentName('');
      onClose();
    } catch (submitError) {
      setError(
        submitError instanceof Error ? submitError.message : 'Unable to submit the leave request.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="leave-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
          <h2
            id="leave-modal-title"
            className="font-display text-lg font-semibold text-slate-900 dark:text-white"
          >
            Apply for Leave
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close leave modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="leave-course"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Course
            </label>
            <select
              id="leave-course"
              value={courseId}
              onChange={(e) => setCourseId(e.target.value)}
              disabled={courses.length === 0}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              {courses.length === 0 && <option value="">No enrolled courses available</option>}
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.title}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="leave-from"
                className="block text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                From Date
              </label>
              <input
                id="leave-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div>
              <label
                htmlFor="leave-to"
                className="block text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                To Date
              </label>
              <input
                id="leave-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="leave-reason"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Reason for Leave
            </label>
            <textarea
              id="leave-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Medical consultation, university symposium, or authorized duty..."
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          <div>
            <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">
              Supporting Document (Optional)
            </span>
            <label className="mt-1.5 flex cursor-pointer items-center justify-between rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 hover:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
              <span className="inline-flex items-center gap-2 truncate">
                {documentName ? (
                  <>
                    <FileText className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span className="truncate font-medium text-slate-900 dark:text-white">
                      {documentName}
                    </span>
                  </>
                ) : (
                  <>
                    <Upload className="h-4 w-4 text-slate-400 shrink-0" />
                    <span>Attach medical certificate or duty letter (PDF, JPG, PNG)</span>
                  </>
                )}
              </span>
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                onChange={handleDocChange}
                className="sr-only"
              />
            </label>
          </div>

          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {submitting
                ? 'Submitting...'
                : isOffline
                  ? 'Submit Leave (Save Offline)'
                  : 'Submit Leave Request'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
