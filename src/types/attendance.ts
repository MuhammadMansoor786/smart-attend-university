export type UserRole = 'admin' | 'teacher' | 'student';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  department: string;
  studentId?: string;
  rollNo?: string;
  semesterKey?: string;
}

export type AngleSlot = 'front' | 'left' | 'right' | 'angle_4' | 'angle_5';

export interface CapturedAnglePhoto {
  id: string;
  slot: AngleSlot;
  label: string;
  dataUrl: string;
  source: 'webcam' | 'upload';
}

export interface Student {
  id: string;
  rollNo: string;
  name: string;
  department: string;
  semester: number;
  semesterKey?: string;
  enrolledFaceCount: number;
  embeddingStatus: 'indexed' | 'pending-sync';
  courseIds: string[];
  avatarUrl?: string;
}

export interface Course {
  id: string;
  code: string;
  title: string;
  department: string;
  semester: number;
  semesterKey?: string;
  instructor: string;
  totalLectures: number;
  schedule: string;
}

export interface LectureSession {
  id: string;
  courseId: string;
  lectureNumber: number;
  topic: string;
  date: string;
  room: string;
}

export type FaceBoxStatus = 'confirmed' | 'uncertain' | 'unknown';

export interface FaceBoundingBox {
  id: string;
  photoId: string;
  /** Percentages (0-100) relative to image dimensions */
  x: number;
  y: number;
  width: number;
  height: number;
  status: FaceBoxStatus;
  confidence: number;
  studentId?: string;
  rollNo?: string;
  studentName?: string;
  suggestedStudentIds?: string[];
}

export interface GroupPhotoItem {
  id: string;
  label: string;
  imageUrl: string;
  boxes: FaceBoundingBox[];
}

export interface RosterEntry {
  studentId: string;
  rollNo: string;
  name: string;
  status: 'present' | 'absent';
  source: 'ai-confirmed' | 'ai-reassigned' | 'manual' | 'none';
  confidence?: number;
}

export interface CourseAttendanceStat {
  studentId: string;
  courseId: string;
  attended: number;
  total: number;
}

export interface ShortAttendanceRow {
  studentId: string;
  rollNo: string;
  name: string;
  department: string;
  semester: number;
  semesterKey: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  attended: number;
  total: number;
  percentage: number;
  classesNeeded: number;
}

export interface KioskCheckIn {
  id: string;
  studentId: string;
  rollNo: string;
  name: string;
  courseCode: string;
  timestamp: string;
  confidence: number;
  syncStatus: 'synced' | 'pending';
}

export type KioskVerificationStatus =
  | 'confirmed'
  | 'spoof_suspected'
  | 'unknown'
  | 'no_face'
  | 'queued';

export interface KioskVerificationFeedback {
  matched: boolean;
  livenessPassed: boolean;
  status: KioskVerificationStatus;
  message: string;
  queued?: boolean;
  checkIn?: KioskCheckIn;
}

export type LeaveStatus = 'pending' | 'approved' | 'rejected';

export interface LeaveRequest {
  id: string;
  studentId: string;
  studentName: string;
  rollNo: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  fromDate: string;
  toDate: string;
  reason: string;
  documentName?: string;
  status: LeaveStatus;
  submittedAt: string;
}

export interface StudentSubjectCard {
  courseId: string;
  courseCode: string;
  courseTitle: string;
  instructor: string;
  attended: number;
  total: number;
  percentage: number;
  classesNeededFor75: number;
}

export interface StudentLectureHistoryItem {
  id: string;
  date: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  topic: string;
  mode: 'Group Photo' | 'Kiosk Live' | 'Manual';
  status: 'present' | 'absent' | 'excused';
}

export type SyncOperationType =
  | 'course-create'
  | 'enroll'
  | 'group-photo'
  | 'attendance'
  | 'kiosk'
  | 'leave-apply'
  | 'leave-resolve';

export interface PendingSyncItem {
  id: string;
  type: SyncOperationType;
  endpoint: string;
  summary: string;
  payload: unknown;
  createdAt: string;
}

export interface FinalizedSessionRecord {
  id: string;
  courseId: string;
  lectureId: string;
  date: string;
  presentCount: number;
  absentCount: number;
  presentStudentIds: string[];
  syncStatus: 'synced' | 'pending';
  savedAt: string;
}
