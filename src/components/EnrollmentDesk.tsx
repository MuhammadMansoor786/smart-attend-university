import { Camera, CheckCircle2, Trash2, Upload, UserPlus, VideoOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AngleSlot, CapturedAnglePhoto } from '../types/attendance';
import { validateEnrollmentInput } from '../utils/attendanceLogic';

interface EnrollmentDeskProps {
  existingRollNos: string[];
  isOffline: boolean;
  onEnroll: (payload: {
    rollNo: string;
    name: string;
    department: string;
    semester: string;
    photos: string[];
  }) => Promise<{ queued: boolean }>;
}

const ANGLE_SLOTS: { slot: AngleSlot; label: string; required: boolean }[] = [
  { slot: 'front', label: 'Front', required: true },
  { slot: 'left', label: 'Left 30°', required: true },
  { slot: 'right', label: 'Right 30°', required: true },
  { slot: 'angle_4', label: 'Left-Up', required: false },
  { slot: 'angle_5', label: 'Right-Up', required: false },
];

export function EnrollmentDesk({
  existingRollNos,
  isOffline,
  onEnroll,
}: EnrollmentDeskProps) {
  const [rollNo, setRollNo] = useState('');
  const [name, setName] = useState('');
  const [department, setDepartment] = useState('Computer Science');
  const [semester, setSemester] = useState('BSCS-7');
  const [photos, setPhotos] = useState<CapturedAnglePhoto[]>([]);
  const [activeSlot, setActiveSlot] = useState<AngleSlot>('front');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Webcam state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  async function startCamera() {
    setCameraError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Browser camera access is unavailable. Use file upload instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: 640, height: 480 },
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      });
    } catch {
      setCameraError('Camera permission denied or no webcam detected. Upload photos instead.');
      setCameraActive(false);
    }
  }

  function stopCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }

  function advanceSlot(current: AngleSlot, currentPhotos: CapturedAnglePhoto[]) {
    const filled = new Set(currentPhotos.map((p) => p.slot));
    const nextEmpty = ANGLE_SLOTS.find((s) => s.slot !== current && !filled.has(s.slot));
    if (nextEmpty) setActiveSlot(nextEmpty.slot);
  }

  function captureFromWebcam() {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    const slotInfo = ANGLE_SLOTS.find((s) => s.slot === activeSlot) ?? ANGLE_SLOTS[0];
    const nextPhotos = [
      ...photos.filter((p) => p.slot !== activeSlot),
      {
        id: `cap-${Date.now()}`,
        slot: activeSlot,
        label: slotInfo.label,
        dataUrl,
        source: 'webcam' as const,
      },
    ];
    setPhotos(nextPhotos);
    setErrors((prev) => ({ ...prev, photos: '' }));
    advanceSlot(activeSlot, nextPhotos);
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const remainingSlots = ANGLE_SLOTS.filter(
      (slot) => !photos.some((p) => p.slot === slot.slot)
    );
    const targetSlots = remainingSlots.length > 0 ? remainingSlots : ANGLE_SLOTS;

    files.slice(0, 5).forEach((file, idx) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        if (!result) return;
        const slotMeta = targetSlots[idx % targetSlots.length];
        setPhotos((prev) => [
          ...prev.filter((p) => p.slot !== slotMeta.slot),
          {
            id: `upl-${Date.now()}-${idx}`,
            slot: slotMeta.slot,
            label: slotMeta.label,
            dataUrl: result,
            source: 'upload',
          },
        ]);
        setErrors((prev) => ({ ...prev, photos: '' }));
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  }

  function removePhoto(id: string) {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSuccessMsg(null);
    const validation = validateEnrollmentInput({
      rollNo,
      name,
      department,
      semester,
      photoCount: photos.length,
      existingRollNos,
    });

    if (!validation.valid) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setSubmitting(true);
    try {
      const res = await onEnroll({
        rollNo: rollNo.trim().toUpperCase(),
        name: name.trim(),
        department,
        semester,
        photos: photos.map((p) => p.dataUrl),
      });
      setSuccessMsg(
        res.queued
          ? `Saved ${rollNo.trim().toUpperCase()} (${name.trim()}) locally to offline sync queue.`
          : `Face dataset entry generated and indexed for ${rollNo.trim().toUpperCase()} (${name.trim()}).`
      );
      setRollNo('');
      setName('');
      setPhotos([]);
      setActiveSlot('front');
      stopCamera();
    } catch (error) {
      setErrors((prev) => ({
        ...prev,
        submit: error instanceof Error ? error.message : 'Student enrollment failed.',
      }));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-labelledby="enrollment-desk-heading"
      className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex flex-col gap-1 border-b border-slate-200 pb-4 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2
            id="enrollment-desk-heading"
            className="font-display text-lg font-semibold text-slate-900 dark:text-white"
          >
            Student Enrollment Desk
          </h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Capture 3–5 multi-angle portraits (Front, Left, Right) to generate student face embeddings.
          </p>
        </div>
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          {photos.length} / 5 angles captured
        </span>
      </div>

      <form onSubmit={handleSubmit} noValidate className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Student Metadata Form */}
        <div className="space-y-4 lg:col-span-5">
          <div>
            <label
              htmlFor="enroll-roll"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Roll Number
            </label>
            <input
              id="enroll-roll"
              type="text"
              maxLength={30}
              value={rollNo}
              onChange={(e) => {
                setRollNo(e.target.value);
                setErrors((prev) => ({ ...prev, rollNo: '' }));
              }}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            {errors.rollNo && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.rollNo}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="enroll-name"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Full Name
            </label>
            <input
              id="enroll-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setErrors((prev) => ({ ...prev, name: '' }));
              }}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            {errors.name && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.name}</p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="enroll-dept"
                className="block text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                Department
              </label>
              <select
                id="enroll-dept"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="Computer Science">Computer Science</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="enroll-sem"
                className="block text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                Semester
              </label>
              <select
                id="enroll-sem"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {Array.from({ length: 8 }, (_, index) => `BSCS-${index + 1}`).map((key) => (
                  <option key={key} value={key}>{key}</option>
                ))}
              </select>
            </div>
          </div>

          {successMsg && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}
          {errors.submit && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {errors.submit}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <UserPlus className="h-4 w-4" />
            <span>
              {submitting
                ? 'Generating Dataset...'
                : isOffline
                  ? 'Generate Face Dataset Entry (Save Offline)'
                  : 'Generate Face Dataset Entry'}
            </span>
          </button>
        </div>

        {/* Right: Multi-Angle Webcam Capture + File Upload */}
        <div className="space-y-4 lg:col-span-7">
          {/* Angle Selector Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {ANGLE_SLOTS.map((slot) => {
                const isCaptured = photos.some((p) => p.slot === slot.slot);
                const isActive = activeSlot === slot.slot;
                return (
                  <button
                    key={slot.slot}
                    type="button"
                    onClick={() => setActiveSlot(slot.slot)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-white text-indigo-600 shadow-xs dark:bg-slate-700 dark:text-indigo-300'
                        : isCaptured
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {slot.label}
                    {isCaptured ? ' ✓' : slot.required ? ' *' : ''}
                  </button>
                );
              })}
            </div>

          </div>

          {/* Webcam Viewport or Upload Controls */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="relative flex aspect-4/3 flex-col items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-950 text-center dark:border-slate-800">
              {cameraActive ? (
                <>
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="h-full w-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-4 rounded-full border-2 border-dashed border-indigo-400/70" />
                  <div className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={captureFromWebcam}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      <span>Capture {ANGLE_SLOTS.find((s) => s.slot === activeSlot)?.label}</span>
                    </button>
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="rounded-lg bg-slate-900/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                    >
                      Stop
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center gap-3 px-4">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-800 text-slate-300">
                    {cameraError ? <VideoOff className="h-5 w-5" /> : <Camera className="h-5 w-5" />}
                  </div>
                  <p className="text-xs text-slate-300">
                    {cameraError ?? 'Start webcam to capture live face angles'}
                  </p>
                  <button
                    type="button"
                    onClick={startCamera}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    <span>Enable Webcam</span>
                  </button>
                </div>
              )}
            </div>

            {/* File Upload Box */}
            <label className="flex aspect-4/3 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 text-center transition-colors hover:border-indigo-500 hover:bg-indigo-50/40 dark:border-slate-700 dark:bg-slate-950/60 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/20">
              <Upload className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
              <span className="text-sm font-medium text-slate-800 dark:text-slate-100">
                Upload Angle Photos
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Select 1–5 portrait files (JPG, PNG)
              </span>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleFileUpload}
                className="sr-only"
              />
            </label>
          </div>

          {errors.photos && (
            <p className="text-xs text-red-600 dark:text-red-400">{errors.photos}</p>
          )}

          {/* Captured Angle Thumbnails */}
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
            {ANGLE_SLOTS.map((slot) => {
              const captured = photos.find((p) => p.slot === slot.slot);
              return (
                <div
                  key={slot.slot}
                  className="relative overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950"
                >
                  <div className="aspect-square w-full overflow-hidden">
                    {captured ? (
                      <img
                        src={captured.dataUrl}
                        alt={`${slot.label} capture`}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-xs text-slate-400 dark:text-slate-600">
                        Empty
                      </div>
                    )}
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-200 px-2 py-1 text-xs dark:border-slate-800">
                    <span className="truncate font-medium text-slate-700 dark:text-slate-300">
                      {slot.label}
                    </span>
                    {captured && (
                      <button
                        type="button"
                        onClick={() => removePhoto(captured.id)}
                        aria-label={`Remove ${slot.label} photo`}
                        className="text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </form>
    </section>
  );
}
