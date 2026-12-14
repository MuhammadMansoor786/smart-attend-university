import { AlertTriangle, Camera, CheckCircle2, ScanFace, ShieldCheck, VideoOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  Course,
  KioskCheckIn,
  KioskVerificationFeedback,
} from '../types/attendance';

interface KioskCameraModeProps {
  course: Course;
  kioskFeed: KioskCheckIn[];
  isOffline: boolean;
  onVerifyFrames: (frames: Blob[]) => Promise<KioskVerificationFeedback>;
}

export function KioskCameraMode({
  course,
  kioskFeed,
  isOffline,
  onVerifyFrames,
}: KioskCameraModeProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [captureProgress, setCaptureProgress] = useState(0);
  const [scanError, setScanError] = useState<string | null>(null);
  const [verificationResult, setVerificationResult] =
    useState<KioskVerificationFeedback | null>(null);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  async function startKioskCamera() {
    setCameraError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Webcam unavailable. Allow camera access or try again on a device with a camera.');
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
      setCameraError('Webcam access denied or unavailable.');
      setCameraActive(false);
    }
  }

  function stopKioskCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }

  function captureFrame(): Promise<Blob> {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      return Promise.reject(new Error('Keep your face in view while the camera is ready.'));
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      return Promise.reject(new Error('The browser could not capture a webcam frame.'));
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('The webcam frame could not be encoded.'))),
        'image/jpeg',
        0.82
      );
    });
  }

  async function startLivenessCheck() {
    setScanning(true);
    setCaptureProgress(0);
    setScanError(null);
    setVerificationResult(null);
    try {
      if (!cameraActive) {
        throw new Error('Start the kiosk camera before beginning liveness verification.');
      }
      const frames: Blob[] = [];
      for (let index = 0; index < 4; index += 1) {
        if (index > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, 400));
        }
        frames.push(await captureFrame());
        setCaptureProgress(index + 1);
      }
      setVerificationResult(await onVerifyFrames(frames));
    } catch (error) {
      setScanError(error instanceof Error ? error.message : 'Kiosk liveness verification failed.');
    } finally {
      setScanning(false);
    }
  }

  const courseFeed = kioskFeed.filter((item) => item.courseCode === course.code);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Kiosk Camera Viewport & Liveness Indicator */}
      <div className="space-y-4 lg:col-span-7">
        <div className="relative aspect-video overflow-hidden rounded-xl border border-slate-200 bg-slate-950 dark:border-slate-800">
          {cameraActive ? (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-800 text-indigo-400">
                {cameraError ? <VideoOff className="h-6 w-6" /> : <ScanFace className="h-6 w-6" />}
              </div>
              <div className="max-w-sm space-y-1">
                <p className="text-sm font-medium text-white">
                  Kiosk Camera · {course.code}
                </p>
                <p className="text-xs text-slate-400">
                  {cameraError ??
                      'Enable the browser webcam for live facial check-in.'}
                </p>
              </div>
              <button
                type="button"
                onClick={startKioskCamera}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>Start Kiosk Camera</span>
              </button>
            </div>
          )}

          {/* Face Guide Overlay Frame */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-44 w-36 rounded-2xl border-2 border-dashed border-indigo-400/60" />
          </div>

          {/* Camera status */}
          <div className="absolute inset-x-4 top-4 flex flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900/85 px-3 py-1.5 text-xs font-medium text-slate-100 backdrop-blur-md"
            >
              <ScanFace className="h-3.5 w-3.5" />
              <span>
                {scanning
                  ? captureProgress < 4
                    ? `Capturing frame ${captureProgress + 1} of 4...`
                    : 'Checking liveness...'
                  : 'Ready for liveness check'}
              </span>
            </div>

            {cameraActive && (
              <button
                type="button"
                onClick={stopKioskCamera}
                className="rounded-lg bg-slate-900/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                Stop Camera
              </button>
            )}
          </div>
        </div>

        {/* Kiosk verification */}
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            Step 1: Look at camera -&gt; Step 2: Slightly turn head or blink
          </p>
          <button
            type="button"
            onClick={startLivenessCheck}
            disabled={scanning || !cameraActive}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>
              {scanning
                ? 'Liveness check in progress...'
                : isOffline
                  ? 'Start Liveness Check (2s) · Queue Offline'
                  : 'Start Liveness Check (2s)'}
            </span>
          </button>
        </div>
        {scanError && (
          <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            {scanError}
          </p>
        )}
        {verificationResult?.status === 'spoof_suspected' && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">Anti-Proxy Alert: Static photo or no movement detected</p>
              <p className="mt-1">{verificationResult.message}</p>
            </div>
          </div>
        )}
        {verificationResult && verificationResult.status !== 'spoof_suspected' && (
          <div
            role={verificationResult.status === 'confirmed' ? 'status' : 'alert'}
            className={`rounded-lg border p-3 text-sm ${
              verificationResult.status === 'confirmed'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                : verificationResult.status === 'queued'
                  ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            {verificationResult.status === 'confirmed' && verificationResult.checkIn && (
              <div className="mb-1 flex flex-wrap items-center gap-2 font-semibold">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800 dark:bg-emerald-900/70 dark:text-emerald-200">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Liveness verified
                </span>
                <span>
                  Attendance marked for {verificationResult.checkIn.name} ({verificationResult.checkIn.rollNo}).
                </span>
              </div>
            )}
            <p>{verificationResult.message}</p>
          </div>
        )}
      </div>

      {/* Right: Recent Check-In Feed */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Recent Kiosk Check-Ins
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {course.code} · {courseFeed.length} verified today
            </p>
          </div>
        </div>

        {courseFeed.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            No attendance records found for {course.code}.
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {courseFeed.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-medium text-indigo-600 dark:text-indigo-400 tabular-nums">
                      {entry.rollNo}
                    </span>
                    <span className="truncate text-sm font-medium text-slate-900 dark:text-white">
                      {entry.name}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span className="font-mono">{entry.timestamp}</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.confidence.toFixed(1)}% match</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" />
                      Verified by backend
                    </span>
                  </div>
                </div>
                <span
                  className={`font-mono text-[11px] font-medium whitespace-nowrap shrink-0 ${
                    entry.syncStatus === 'pending'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {entry.syncStatus === 'pending' ? 'Local Queue' : 'Synced'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
