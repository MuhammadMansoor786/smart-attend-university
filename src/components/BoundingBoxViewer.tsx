import { AlertCircle, CheckCircle2, HelpCircle, ImagePlus, Trash2, Upload, UserCheck, X } from 'lucide-react';
import { useState } from 'react';
import type { FaceBoundingBox, GroupPhotoItem, Student } from '../types/attendance';

interface BoundingBoxViewerProps {
  photos: GroupPhotoItem[];
  courseStudents: Student[];
  isAnalyzing: boolean;
  onUploadPhotos: (files: File[]) => void;
  onRemovePhoto: (photoId: string) => void;
  onConfirmOrReassignBox: (
    boxId: string,
    student: Student
  ) => void;
}

export function BoundingBoxViewer({
  photos,
  courseStudents,
  isAnalyzing,
  onUploadPhotos,
  onRemovePhoto,
  onConfirmOrReassignBox,
}: BoundingBoxViewerProps) {
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [chosenStudentId, setChosenStudentId] = useState<string>('');

  const safeIndex = Math.min(activePhotoIndex, Math.max(0, photos.length - 1));
  const activePhoto = photos[safeIndex] ?? null;

  const selectedBox: FaceBoundingBox | null =
    activePhoto?.boxes.find((b) => b.id === selectedBoxId) ?? null;

  const boxCounts = activePhoto
    ? {
        confirmed: activePhoto.boxes.filter((b) => b.status === 'confirmed').length,
        uncertain: activePhoto.boxes.filter((b) => b.status === 'uncertain').length,
        unknown: activePhoto.boxes.filter((b) => b.status === 'unknown').length,
      }
    : { confirmed: 0, uncertain: 0, unknown: 0 };

  function handleSelectBox(box: FaceBoundingBox) {
    setSelectedBoxId(box.id);
    if (box.studentId) {
      setChosenStudentId(box.studentId);
    } else if (box.suggestedStudentIds && box.suggestedStudentIds.length > 0) {
      setChosenStudentId(box.suggestedStudentIds[0]);
    } else if (courseStudents.length > 0) {
      setChosenStudentId(courseStudents[0].id);
    }
  }

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length > 0) {
      onUploadPhotos(files.slice(0, 3 - photos.length));
      setSelectedBoxId(null);
    }
    e.target.value = '';
  }

  function handleConfirmSelection() {
    if (!selectedBox || !chosenStudentId) return;
    const student = courseStudents.find((s) => s.id === chosenStudentId);
    if (!student) return;
    onConfirmOrReassignBox(selectedBox.id, student);
    setSelectedBoxId(null);
  }

  return (
    <div className="space-y-4">
      {/* Toolbar: Photo Tabs + Upload */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {photos.map((photo, idx) => (
            <div key={photo.id} className="flex items-center">
              <button
                type="button"
                onClick={() => {
                  setActivePhotoIndex(idx);
                  setSelectedBoxId(null);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  idx === safeIndex
                    ? 'bg-indigo-600 text-white'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                Photo {idx + 1}: {photo.label}
              </button>
              <button
                type="button"
                onClick={() => {
                  onRemovePhoto(photo.id);
                  setSelectedBoxId(null);
                }}
                aria-label={`Remove Photo ${idx + 1}`}
                className="ml-1 rounded p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {photos.length < 3 && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0">
              <Upload className="h-3.5 w-3.5" />
              <span>Upload Photo ({photos.length}/3)</span>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleFileInput}
                className="sr-only"
              />
            </label>
          )}
        </div>
      </div>

      {/* Interactive Bounding-Box Canvas/Overlay */}
      {!activePhoto ? (
        <div className="flex aspect-video flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center dark:border-slate-700 dark:bg-slate-950/60">
          <ImagePlus className="h-8 w-8 text-slate-400" />
          <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-200">
            Upload 1 to 3 classroom group photos to detect student faces
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Supports wide-angle lecture hall photos.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700">
              <Upload className="h-3.5 w-3.5" />
              <span>Select Classroom Photos</span>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleFileInput}
                className="sr-only"
              />
            </label>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div
            data-testid="bounding-box-canvas"
            className="relative w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-950 dark:border-slate-800"
          >
            <img
              src={activePhoto.imageUrl}
              alt={activePhoto.label}
              referrerPolicy="no-referrer"
              className="block h-auto w-full select-none"
            />

            {isAnalyzing && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs">
                <span className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white">
                  Running face embedding match...
                </span>
              </div>
            )}

            {/* Overlay Bounding Boxes */}
            {activePhoto.boxes.map((box, boxIdx) => {
              const isSelected = selectedBoxId === box.id;
              const placeBelow = boxIdx % 2 === 1;
              const styleByStatus =
                box.status === 'confirmed'
                  ? {
                      border: 'border-emerald-400 bg-emerald-500/15 hover:bg-emerald-500/25',
                      tag: 'bg-emerald-600 text-white',
                      label: `${box.rollNo ?? ''} · ${box.confidence}%`,
                      aria: `Confirmed Present: ${box.rollNo} ${box.studentName} (${box.confidence}%)`,
                    }
                  : box.status === 'uncertain'
                    ? {
                        border: 'border-amber-400 bg-amber-500/20 hover:bg-amber-500/30',
                        tag: 'bg-amber-500 text-slate-950',
                        label: `Uncertain ${box.confidence}%`,
                        aria: `Uncertain face match (${box.confidence}%): click to confirm or reassign student`,
                      }
                    : {
                        border: 'border-red-500 bg-red-500/20 hover:bg-red-500/30',
                        tag: 'bg-red-600 text-white',
                        label: 'Unknown',
                        aria: 'Unknown face detected: unregistered notice',
                      };

              return (
                <button
                  key={box.id}
                  type="button"
                  data-testid={`face-box-${box.status}`}
                  aria-label={styleByStatus.aria}
                  onClick={() => handleSelectBox(box)}
                  style={{
                    left: `${box.x}%`,
                    top: `${box.y}%`,
                    width: `${box.width}%`,
                    height: `${box.height}%`,
                  }}
                  className={`absolute rounded-md border-2 transition-transform focus-visible:outline-2 focus-visible:outline-white ${
                    styleByStatus.border
                  } ${isSelected ? 'ring-2 ring-white ring-offset-1 ring-offset-slate-950 scale-[1.03]' : ''}`}
                >
                  <span
                    className={`pointer-events-none absolute ${
                      placeBelow ? '-bottom-6' : '-top-6'
                    } left-1/2 -translate-x-1/2 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none shadow-sm whitespace-nowrap tabular-nums ${styleByStatus.tag}`}
                  >
                    {styleByStatus.label}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Detection Legend & Counts */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {boxCounts.confirmed} Confirmed Present
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400 tabular-nums">
                <HelpCircle className="h-3.5 w-3.5" />
                {boxCounts.uncertain} Uncertain (click box to resolve)
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-red-700 dark:text-red-400 tabular-nums">
                <AlertCircle className="h-3.5 w-3.5" />
                {boxCounts.unknown} Unknown Face
              </span>
            </div>
            <span className="text-slate-500 dark:text-slate-400">
              Click any bounding box to inspect or reassign
            </span>
          </div>

          {/* Contextual Box Action Panel (Confirm / Reassign / Unregistered Notice) */}
          {selectedBox && (
            <div
              role="region"
              aria-label="Selected face action"
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  {selectedBox.status === 'confirmed' && (
                    <>
                      <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                        Confirmed Present · {selectedBox.rollNo} — {selectedBox.studentName}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        Match confidence {selectedBox.confidence}%. You can reassign this face to another student if needed.
                      </p>
                    </>
                  )}
                  {selectedBox.status === 'uncertain' && (
                    <>
                      <p className="text-sm font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                        Uncertain Match ({selectedBox.confidence}% confidence)
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Confirm the suggested student or reassign from the course roster below.
                      </p>
                    </>
                  )}
                  {selectedBox.status === 'unknown' && (
                    <>
                      <p className="text-sm font-semibold text-red-700 dark:text-red-400">
                        Unknown Face · Unregistered Notice
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        No matching facial embedding found in this course dataset (visitor or un-enrolled student). You may optionally link it to a roster student below.
                      </p>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedBoxId(null)}
                  aria-label="Close face details"
                  className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Suggested Quick Picks for Uncertain Box */}
              {selectedBox.suggestedStudentIds && selectedBox.suggestedStudentIds.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Top candidates:
                  </span>
                  {selectedBox.suggestedStudentIds.map((sid) => {
                    const candidate = courseStudents.find((s) => s.id === sid);
                    if (!candidate) return null;
                    return (
                      <button
                        key={candidate.id}
                        type="button"
                        onClick={() => {
                          onConfirmOrReassignBox(selectedBox.id, candidate);
                          setSelectedBoxId(null);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        <span>
                          {candidate.rollNo} · {candidate.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Roster Reassign Selector */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <label htmlFor="reassign-student-select" className="sr-only">
                  Select student from roster
                </label>
                <select
                  id="reassign-student-select"
                  value={chosenStudentId}
                  onChange={(e) => setChosenStudentId(e.target.value)}
                  className="min-w-[220px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  {courseStudents.map((stu) => (
                    <option key={stu.id} value={stu.id}>
                      {stu.rollNo} · {stu.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleConfirmSelection}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 whitespace-nowrap shrink-0"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    {selectedBox.status === 'uncertain'
                      ? 'Confirm & Mark Present'
                      : 'Assign to Selected Student'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
