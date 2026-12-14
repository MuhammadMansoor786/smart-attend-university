import type {
  AuthUser,
  Course,
  FaceBoundingBox,
  FinalizedSessionRecord,
  GroupPhotoItem,
  KioskCheckIn,
  KioskVerificationFeedback,
  LeaveRequest,
  LeaveStatus,
  PendingSyncItem,
  ShortAttendanceRow,
  Student,
} from '../types/attendance';
import { calculateClassesNeededForThreshold } from '../utils/attendanceLogic';
import { offlineStore } from './offlineStore';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/$/, '');
let accessToken: string | null = null;

export const API_ENDPOINTS = {
  HEALTH: '/health',
  LOGIN: '/auth/login',
  REGISTER: '/auth/register',
  USERS: '/users',
  STUDENTS: '/students',
  ENROLL_STUDENT: '/students/enroll',
  COURSES: '/courses',
  GROUP_PHOTO: '/sessions/group-photo',
  KIOSK_VERIFY: '/sessions/kiosk-verify',
  CONFIRM_ATTENDANCE: '/attendance/confirm',
  SYNC_STATUS: '/sync/status',
  SYNC_PUSH: '/sync/push',
  SHORT_ATTENDANCE_REPORT: '/reports/short-attendance',
  ATTENDANCE_EXPORT_CSV: '/reports/export/csv',
  ATTENDANCE_EXPORT_PDF: '/reports/export/pdf',
  LEAVES: '/leaves',
} as const;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function requestFastApi<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  if (!API_BASE_URL) {
    throw new ApiError('VITE_API_BASE_URL is not configured.');
  }

  const headers = new Headers(options.headers);
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${endpoint}`, {
      ...options,
      headers,
    });
  } catch (error) {
    throw new ApiError(
      error instanceof Error ? error.message : `Unable to reach ${API_BASE_URL}`
    );
  }

  if (!response.ok) {
    let detail = `API error ${response.status} on ${endpoint}`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // Keep the status-based error when the response is not JSON.
    }
    throw new ApiError(detail, response.status);
  }
  return (await response.json()) as T;
}

export interface AttendanceExportFilters {
  courseId?: string | 'all';
  semester?: string | 'all';
  department?: string | 'all';
  threshold?: number;
}

async function downloadAttendanceReport(
  endpoint: string,
  filename: string,
  mediaType: string,
  filters: AttendanceExportFilters
): Promise<void> {
  if (!API_BASE_URL) {
    throw new ApiError('VITE_API_BASE_URL is not configured.');
  }

  const query = new URLSearchParams({
    semester: filters.semester ?? 'BSCS-7',
    threshold: String(filters.threshold ?? 75),
  });
  if (filters.courseId && filters.courseId !== 'all') {
    query.set('course_id', filters.courseId);
  }
  if (filters.department) query.set('department', filters.department);

  const headers = new Headers({ Accept: mediaType });
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${endpoint}?${query}`, { headers });
  } catch (error) {
    throw new ApiError(
      error instanceof Error ? error.message : `Unable to reach ${API_BASE_URL}`
    );
  }

  if (!response.ok) {
    let detail = `API error ${response.status} on ${endpoint}`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // Keep the status-based error when the response is not JSON.
    }
    throw new ApiError(detail, response.status);
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

function isRecoverable(error: unknown): boolean {
  return error instanceof ApiError && error.status === undefined;
}

function toId(value: unknown): string {
  return String(value ?? '');
}

function semesterNumber(value: string | number): number {
  const match = String(value).match(/\d+/);
  return match ? Number(match[0]) : 0;
}

function toBackendId(value: string): string {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ApiError(`Invalid backend identifier: ${value}`, 400);
  }
  return String(parsed);
}

interface ApiStudent {
  id: number | string;
  roll_no: string;
  name: string;
  department: string;
  semester: string | number;
  has_embedding?: number | boolean;
  photos_processed?: number;
}

interface ApiCourse {
  id: number | string;
  code: string;
  title: string;
  department: string;
  semester: string | number;
  teacher_name?: string | null;
  min_attendance_pct?: number;
}

interface ApiDetection {
  face_id: string;
  status: FaceBoundingBox['status'];
  bbox_pct: { x: number; y: number; width: number; height: number };
  student_id: number | string | null;
  roll_no: string | null;
  name: string | null;
  confidence_score: number;
}

interface ApiGroupPhotoResponse {
  session_id: number | string;
  analysis: {
    photos: Array<{
      photo_index: number;
      detections: ApiDetection[];
    }>;
  };
  roster_diff: Array<{
    student_id: number | string;
    roll_no: string;
    name: string;
    suggested_status: 'present' | 'absent';
    confidence_score: number;
  }>;
}

export interface GroupPhotoAnalysisResponse {
  sessionId: string;
  photos: GroupPhotoItem[];
  rosterDiff: Array<{
    studentId: string;
    rollNo: string;
    name: string;
    status: 'present' | 'absent';
    confidence: number;
  }>;
  queued: boolean;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterStudentPayload {
  name: string;
  email: string;
  password: string;
  department: string;
  rollNo: string;
  semester: string;
}

type ApiAuthUser = Omit<AuthUser, 'id' | 'studentId' | 'rollNo' | 'semesterKey'> & {
  id: string | number;
  student_id?: string | number | null;
  roll_no?: string | null;
  semester?: string | null;
};

function mapAuthUser(user: ApiAuthUser): AuthUser {
  const { student_id, roll_no, semester, ...userFields } = user;
  return {
    ...userFields,
    id: toId(user.id),
    studentId: student_id == null ? undefined : toId(student_id),
    rollNo: roll_no ?? undefined,
    semesterKey: semester ?? undefined,
  };
}

export interface CreateUserPayload {
  name: string;
  email: string;
  password: string;
  role: AuthUser['role'];
  department: string;
}

export interface ManagedUser extends AuthUser {
  createdAt: string;
}

export interface CreateCoursePayload {
  code: string;
  title: string;
  department: string;
  semester: string;
  minAttendancePct: number;
}

export interface EnrollStudentPayload {
  rollNo: string;
  name: string;
  department: string;
  semester: string;
  photos: string[];
  courseIds?: string[];
}

export interface KioskVerifyPayload {
  courseId: string;
  courseCode: string;
  offline: boolean;
  frames: Blob[];
  sessionId?: string;
}

export interface ConfirmAttendancePayload {
  sessionId?: string;
  courseId: string;
  lectureId: string;
  date: string;
  records: Array<{
    studentId: string;
    status: 'present' | 'absent';
    confidenceScore: number;
  }>;
  offline: boolean;
}

export interface SyncStatus {
  pending_total: number;
  breakdown: Record<string, number>;
  central_db_online: boolean;
  central_db_name: string;
  central_db_error?: string;
}

function mapStudent(student: ApiStudent, courses: Course[] = []): Student {
  const department = student.department;
  const semester = semesterNumber(student.semester);
  const hasEmbedding = Boolean(student.has_embedding || student.photos_processed);
  return {
    id: toId(student.id),
    rollNo: student.roll_no,
    name: student.name,
    department,
    semester,
    semesterKey: String(student.semester),
    enrolledFaceCount: student.photos_processed ?? (hasEmbedding ? 1 : 0),
    embeddingStatus: hasEmbedding ? 'indexed' : 'pending-sync',
    courseIds: courses
      .filter((course) =>
        course.department === department &&
        (course.semesterKey?.toLowerCase() === String(student.semester).toLowerCase() ||
          course.semester === semester)
      )
      .map((course) => course.id),
  };
}

function mapCourse(course: ApiCourse): Course {
  return {
    id: toId(course.id),
    code: course.code,
    title: course.title,
    department: course.department,
    semester: semesterNumber(course.semester),
    semesterKey: String(course.semester),
    instructor: course.teacher_name ?? '',
    totalLectures: 0,
    schedule: '',
  };
}

function dataUrlToFile(dataUrl: string, filename: string): File {
  const [metadata, encoded] = dataUrl.split(',');
  if (!metadata || !encoded) {
    throw new Error('Captured photo data is invalid.');
  }
  const mimeType = metadata.match(/data:([^;]+)/)?.[1] ?? 'image/jpeg';
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], filename, { type: mimeType });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read the captured photo.'));
    };
    reader.onerror = () => reject(new Error('Could not read the captured photo.'));
    reader.readAsDataURL(blob);
  });
}

function createLocalStudent(payload: EnrollStudentPayload, offline: boolean): Student {
  return {
    id: `local-${Date.now()}`,
    rollNo: payload.rollNo.trim().toUpperCase(),
    name: payload.name.trim(),
    department: payload.department,
    semester: semesterNumber(payload.semester),
    enrolledFaceCount: payload.photos.length,
    embeddingStatus: offline ? 'pending-sync' : 'indexed',
    courseIds: payload.courseIds ?? [],
    avatarUrl: payload.photos[0],
  };
}

function queueItem(
  type: PendingSyncItem['type'],
  endpoint: string,
  summary: string,
  payload: unknown
): void {
  offlineStore.enqueuePendingItem({
    id: `sync-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type,
    endpoint,
    summary,
    payload,
    createdAt: new Date().toISOString(),
  });
}

function mapApiLeaves(
  apiLeaves: Array<Record<string, unknown>>,
  courses: Course[],
  students: Student[]
): LeaveRequest[] {
  return apiLeaves.map((row) => {
    const course = courses.find((item) => item.id === toId(row.course_id));
    const student = students.find((item) => item.id === toId(row.student_id));
    const dateRange = String(row.date_range ?? '');
    const dates = dateRange.split(/\s+to\s+|\s*–\s*/i);
    return {
      id: toId(row.id),
      studentId: toId(row.student_id),
      studentName: String(row.student_name ?? student?.name ?? ''),
      rollNo: String(row.roll_no ?? student?.rollNo ?? ''),
      courseId: toId(row.course_id),
      courseCode: String(row.course_code ?? course?.code ?? ''),
      courseTitle: String(row.course_title ?? course?.title ?? ''),
      fromDate: dates[0] ?? '',
      toDate: dates[1] ?? dates[0] ?? '',
      reason: String(row.reason ?? ''),
      documentName: undefined,
      status: (row.status as LeaveStatus) ?? 'pending',
      submittedAt: String(row.created_at ?? ''),
    };
  });
}

function objectPayload(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('Queued sync item has an invalid payload.');
  }
  return value as Record<string, unknown>;
}

function mappedId(value: unknown): string {
  const id = toId(value);
  return offlineStore.getRemoteId(id) ?? id;
}

async function replayPendingItem(item: PendingSyncItem): Promise<void> {
  const payload = objectPayload(item.payload);

  if (item.type === 'course-create') {
    const response = await requestFastApi<{ id: number | string }>(API_ENDPOINTS.COURSES, {
      method: 'POST',
      body: JSON.stringify({
        code: payload.code,
        title: payload.title,
        department: payload.department,
        semester: payload.semester,
        min_attendance_pct: payload.minAttendancePct,
      }),
    });
    if (typeof payload.localCourseId === 'string') {
      offlineStore.setRemoteId(payload.localCourseId, toId(response.id));
    }
    return;
  }

  if (item.type === 'enroll') {
    const courses = await smartAttendApi.getCourses();
    const backendSemester = courses.find(
      (course) =>
        course.department === payload.department &&
        (course.semesterKey?.toLowerCase() === String(payload.semester).toLowerCase() ||
          course.semester === Number(payload.semester))
    )?.semesterKey ?? String(payload.semester);
    const formData = new FormData();
    formData.append('roll_no', String(payload.rollNo));
    formData.append('name', String(payload.name));
    formData.append('department', String(payload.department));
    formData.append('semester', backendSemester);
    const photos = Array.isArray(payload.photos) ? payload.photos : [];
    photos.forEach((photo, index) => {
      if (typeof photo === 'string') {
        formData.append('photos', dataUrlToFile(photo, `queued-enrollment-${index + 1}.jpg`));
      }
    });
    const response = await requestFastApi<{ student: ApiStudent }>(API_ENDPOINTS.ENROLL_STUDENT, {
      method: 'POST',
      body: formData,
    });
    if (typeof payload.localStudentId === 'string') {
      offlineStore.setRemoteId(payload.localStudentId, toId(response.student.id));
    }
    return;
  }

  if (item.type === 'group-photo') {
    const formData = new FormData();
    formData.append('course_id', toBackendId(mappedId(payload.courseId)));
    const photos = Array.isArray(payload.photos) ? payload.photos : [];
    photos.forEach((photo, index) => {
      if (typeof photo === 'string') {
        formData.append(
          'photos',
          dataUrlToFile(photo, `queued-group-photo-${index + 1}.jpg`)
        );
      }
    });
    const response = await requestFastApi<{ session_id: number | string }>(
      API_ENDPOINTS.GROUP_PHOTO,
      { method: 'POST', body: formData }
    );
    if (typeof payload.localSessionId === 'string') {
      offlineStore.setRemoteId(payload.localSessionId, toId(response.session_id));
    }
    return;
  }

  if (item.type === 'attendance') {
    const records = Array.isArray(payload.records) ? payload.records : [];
    await requestFastApi(API_ENDPOINTS.CONFIRM_ATTENDANCE, {
      method: 'POST',
      body: JSON.stringify({
        session_id: toBackendId(mappedId(payload.sessionId)),
        records: records.map((value) => {
          const record = objectPayload(value);
          return {
            student_id: toBackendId(mappedId(record.studentId)),
            status: record.status,
            confidence_score: record.confidenceScore,
          };
        }),
      }),
    });
    return;
  }

  if (item.type === 'kiosk') {
    const formData = new FormData();
    formData.append('course_id', toBackendId(mappedId(payload.courseId)));
    if (payload.sessionId) {
      formData.append('session_id', toBackendId(mappedId(payload.sessionId)));
    }
    formData.append('liveness_required', 'true');
    if (Array.isArray(payload.frames)) {
      payload.frames.forEach((frame, index) => {
        if (typeof frame === 'string') {
          formData.append(
            'frames',
            dataUrlToFile(frame, `queued-kiosk-frame-${index + 1}.jpg`)
          );
        }
      });
    } else if (typeof payload.photo === 'string') {
      formData.append('photo', dataUrlToFile(payload.photo, 'queued-kiosk-capture.jpg'));
    } else {
      throw new ApiError('A queued kiosk scan has no captured frames and cannot be synced.');
    }
    await requestFastApi(API_ENDPOINTS.KIOSK_VERIFY, {
      method: 'POST',
      body: formData,
    });
    return;
  }

  if (item.type === 'leave-apply') {
    const response = await requestFastApi<{ id: number | string }>(API_ENDPOINTS.LEAVES, {
      method: 'POST',
      body: JSON.stringify({
        student_id: toBackendId(mappedId(payload.studentId)),
        course_id: toBackendId(mappedId(payload.courseId)),
        date_range: `${String(payload.fromDate)} to ${String(payload.toDate)}`,
        reason: String(payload.reason),
      }),
    });
    if (typeof payload.localLeaveId === 'string') {
      offlineStore.setRemoteId(payload.localLeaveId, toId(response.id));
    }
    return;
  }

  if (item.type === 'leave-resolve') {
    const leaveId = mappedId(payload.leaveId);
    await requestFastApi(`${API_ENDPOINTS.LEAVES}/${toBackendId(leaveId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: payload.status }),
    });
  }
}

export const smartAttendApi = {
  setAccessToken(token: string | null): void {
    accessToken = token;
  },

  isConfigured(): boolean {
    return API_BASE_URL.length > 0;
  },

  async checkHealth(): Promise<boolean> {
    try {
      const response = await requestFastApi<{ status: string }>(API_ENDPOINTS.HEALTH);
      return response.status === 'ok';
    } catch {
      return false;
    }
  },

  async login(payload: LoginRequest): Promise<{ user: AuthUser; accessToken: string }> {
    const response = await requestFastApi<{
      user: ApiAuthUser;
      access_token: string;
    }>(API_ENDPOINTS.LOGIN, {
      method: 'POST',
      body: JSON.stringify({ email: payload.email, password: payload.password }),
    });
    return {
      user: mapAuthUser(response.user),
      accessToken: response.access_token,
    };
  },

  async registerStudent(
    payload: RegisterStudentPayload
  ): Promise<{ user: AuthUser; accessToken: string }> {
    const response = await requestFastApi<{
      user: ApiAuthUser;
      access_token: string;
    }>(API_ENDPOINTS.REGISTER, {
      method: 'POST',
      body: JSON.stringify({
        name: payload.name,
        email: payload.email,
        password: payload.password,
        roll_no: payload.rollNo,
        department: payload.department,
        semester: payload.semester,
      }),
    });
    return {
      user: mapAuthUser(response.user),
      accessToken: response.access_token,
    };
  },

  async getUsers(): Promise<ManagedUser[]> {
    const response = await requestFastApi<{
      users: Array<Omit<ManagedUser, 'id' | 'createdAt'> & {
        id: number | string;
        created_at: string;
      }>;
    }>(API_ENDPOINTS.USERS);
    return response.users.map((user) => ({
      ...user,
      id: toId(user.id),
      createdAt: user.created_at,
    }));
  },

  async createUser(payload: CreateUserPayload): Promise<ManagedUser> {
    const response = await requestFastApi<{
      user: Omit<ManagedUser, 'id' | 'createdAt'> & {
        id: number | string;
        created_at: string;
      };
    }>(API_ENDPOINTS.USERS, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return {
      ...response.user,
      id: toId(response.user.id),
      createdAt: response.user.created_at,
    };
  },

  async deleteUser(userId: string): Promise<void> {
    await requestFastApi(`${API_ENDPOINTS.USERS}/${toBackendId(userId)}`, {
      method: 'DELETE',
    });
  },

  async getStudents(params: { semester?: string | number | 'all'; department?: string } = {}): Promise<Student[]> {
    const query = new URLSearchParams();
    if (params.department) query.set('department', params.department);
    try {
      const courses = await this.getCourses();
      if (params.semester && params.semester !== 'all') {
        const selectedSemester = String(params.semester);
        const backendSemester = courses.find(
          (course) =>
            course.semesterKey?.toLowerCase() === selectedSemester.toLowerCase() ||
            course.semester === Number(selectedSemester)
        )?.semesterKey ?? selectedSemester;
        query.set('semester', backendSemester);
      }
      const response = await requestFastApi<{ students: ApiStudent[] }>(
        `${API_ENDPOINTS.STUDENTS}${query.toString() ? `?${query}` : ''}`
      );
      return response.students.map((student) => mapStudent(student, courses));
    } catch (error) {
      throw error;
    }
  },

  async getCourses(semester?: string | number | 'all'): Promise<Course[]> {
    const query = new URLSearchParams();
    if (semester && semester !== 'all') {
      const selectedSemester = String(semester);
      query.set(
        'semester',
        /^\d+$/.test(selectedSemester) ? `BSCS-${selectedSemester}` : selectedSemester
      );
    }
    try {
      const response = await requestFastApi<{ courses: ApiCourse[] }>(
        `${API_ENDPOINTS.COURSES}${query.toString() ? `?${query}` : ''}`
      );
      const courses = response.courses.map(mapCourse);
      return semester && semester !== 'all'
        ? courses.filter((course) => course.semesterKey?.toLowerCase() === String(
            /^\d+$/.test(String(semester)) ? `BSCS-${semester}` : semester
          ).toLowerCase())
        : courses;
    } catch (error) {
      throw error;
    }
  },

  async createCourse(
    payload: CreateCoursePayload,
    options: { offline: boolean }
  ): Promise<{ course: Course; queued: boolean }> {
    const course: Course = {
      id: `local-${Date.now()}`,
      code: payload.code.trim(),
      title: payload.title.trim(),
      department: payload.department.trim(),
      semester: semesterNumber(payload.semester),
      semesterKey: payload.semester.trim(),
      instructor: '',
      totalLectures: 0,
      schedule: '',
    };
    if (options.offline) {
      queueItem('course-create', API_ENDPOINTS.COURSES, `Create course ${course.code}`, {
        ...payload,
        localCourseId: course.id,
      });
      return { course, queued: true };
    }

    const response = await requestFastApi<{
      id: number | string;
      teacher_name?: string | null;
      message: string;
    }>(API_ENDPOINTS.COURSES, {
      method: 'POST',
      body: JSON.stringify({
        code: payload.code.trim(),
        title: payload.title.trim(),
        department: payload.department.trim(),
        semester: payload.semester.trim(),
        min_attendance_pct: payload.minAttendancePct,
      }),
    });
    return {
      course: {
        ...course,
        id: toId(response.id),
        instructor: response.teacher_name ?? '',
      },
      queued: false,
    };
  },

  async deleteCourse(courseId: string): Promise<void> {
    await requestFastApi(`${API_ENDPOINTS.COURSES}/${toBackendId(courseId)}`, {
      method: 'DELETE',
    });
  },

  async deleteStudent(studentId: string): Promise<void> {
    await requestFastApi(`${API_ENDPOINTS.STUDENTS}/${toBackendId(studentId)}`, {
      method: 'DELETE',
    });
  },

  async enrollStudent(
    payload: EnrollStudentPayload,
    options: { offline: boolean }
  ): Promise<{ student: Student; queued: boolean }> {
    if (options.offline) {
      const student = createLocalStudent(payload, true);
      queueItem('enroll', API_ENDPOINTS.ENROLL_STUDENT, `Enroll ${student.rollNo} (${student.name})`, {
        ...payload,
        localStudentId: student.id,
        photos: payload.photos,
      });
      return { student: { ...student, embeddingStatus: 'pending-sync' }, queued: true };
    }

    const courses = await this.getCourses();
    const backendSemester = courses.find(
      (course) =>
        course.department === payload.department &&
        course.semesterKey === String(payload.semester)
    )?.semesterKey ?? String(payload.semester);
    const formData = new FormData();
    formData.append('roll_no', payload.rollNo.trim().toUpperCase());
    formData.append('name', payload.name.trim());
    formData.append('department', payload.department);
    formData.append('semester', backendSemester);
    payload.photos.forEach((photo, index) => {
      formData.append('photos', dataUrlToFile(photo, `capture-${index + 1}.jpg`));
    });
    const response = await requestFastApi<{
      message: string;
      student: ApiStudent & { photos_processed?: number };
    }>(API_ENDPOINTS.ENROLL_STUDENT, {
      method: 'POST',
      body: formData,
    });
    return { student: mapStudent(response.student, courses), queued: false };
  },

  async analyzeGroupPhoto(params: {
    courseId: string;
    files: File[];
    labels: string[];
    imageUrls: string[];
    offline: boolean;
  }): Promise<GroupPhotoAnalysisResponse> {
    if (params.offline) {
      const sessionId = `local-session-${Date.now()}`;
      if (params.files.length > 0) {
        queueItem('group-photo', API_ENDPOINTS.GROUP_PHOTO, 'Upload group photos for analysis', {
          courseId: params.courseId,
          labels: params.labels,
          photos: params.imageUrls,
          localSessionId: sessionId,
        });
      }
      return {
        sessionId,
        photos: params.files.map((file, index) => ({
          id: `${sessionId}-photo-${index}`,
          label: params.labels[index] ?? file.name,
          imageUrl: params.imageUrls[index],
          boxes: [],
        })),
        rosterDiff: [],
        queued: true,
      };
    }

    const formData = new FormData();
    formData.append('course_id', toBackendId(params.courseId));
    params.files.slice(0, 3).forEach((file) => formData.append('photos', file));
    const response = await requestFastApi<ApiGroupPhotoResponse>(
      API_ENDPOINTS.GROUP_PHOTO,
      { method: 'POST', body: formData }
    );
    const photos = response.analysis.photos.map((photo) => ({
      id: `session-${response.session_id}-photo-${photo.photo_index}`,
      label: params.labels[photo.photo_index] ?? `Photo ${photo.photo_index + 1}`,
      imageUrl: params.imageUrls[photo.photo_index],
      boxes: photo.detections.map((detection) => ({
        id: detection.face_id,
        photoId: `session-${response.session_id}-photo-${photo.photo_index}`,
        ...detection.bbox_pct,
        status: detection.status,
        confidence: detection.confidence_score,
        studentId: detection.student_id == null ? undefined : toId(detection.student_id),
        rollNo: detection.roll_no ?? undefined,
        studentName: detection.name ?? undefined,
      })),
    }));
    return {
      sessionId: toId(response.session_id),
      photos,
      rosterDiff: response.roster_diff.map((entry) => ({
        studentId: toId(entry.student_id),
        rollNo: entry.roll_no,
        name: entry.name,
        status: entry.suggested_status,
        confidence: entry.confidence_score,
      })),
      queued: false,
    };
  },

  async verifyKioskScan(
    payload: KioskVerifyPayload,
  ): Promise<KioskVerificationFeedback> {
    if (payload.frames.length < 3 || payload.frames.length > 5) {
      throw new ApiError('Capture between 3 and 5 frames for kiosk liveness verification.');
    }
    if (payload.offline) {
      const frameData = await Promise.all(payload.frames.map(blobToDataUrl));
      queueItem('kiosk', API_ENDPOINTS.KIOSK_VERIFY, `Verify kiosk frames for ${payload.courseCode}`, {
        ...payload,
        frames: frameData,
      });
      return {
        matched: false,
        livenessPassed: false,
        status: 'queued',
        message: 'Liveness frames captured and queued for backend verification.',
        queued: true,
      };
    }

    const formData = new FormData();
    formData.append('course_id', toBackendId(payload.courseId));
    if (payload.sessionId) formData.append('session_id', payload.sessionId);
    formData.append('liveness_required', String(true));
    payload.frames.forEach((frame, index) => {
      formData.append('frames', frame, `kiosk-frame-${index + 1}.jpg`);
    });
    const response = await requestFastApi<{
      session_id?: number | string | null;
      matched: boolean;
      liveness_passed: boolean;
      status: 'confirmed' | 'spoof_suspected' | 'unknown' | 'no_face';
      student_id?: number | string;
      roll_no?: string;
      name?: string;
      confidence_score?: number;
      message?: string;
      liveness_details?: { pose_delta: number; ear_delta: number };
    }>(API_ENDPOINTS.KIOSK_VERIFY, { method: 'POST', body: formData });

    if (
      response.status === 'confirmed' &&
      (!response.matched || !response.liveness_passed || !response.student_id)
    ) {
      throw new ApiError('Backend returned an incomplete confirmed kiosk verification.');
    }

    const feedback: KioskVerificationFeedback = {
      matched: response.matched,
      livenessPassed: response.liveness_passed,
      status: response.status,
      message: response.message ?? `Kiosk verification result: ${response.status}.`,
    };
    if (
      response.status === 'confirmed' &&
      response.matched &&
      response.liveness_passed &&
      response.student_id
    ) {
      feedback.checkIn = {
        id: `kiosk-${Date.now()}`,
        studentId: toId(response.student_id),
        rollNo: response.roll_no ?? '',
        name: response.name ?? '',
        courseCode: payload.courseCode,
        timestamp: new Date().toLocaleTimeString(),
        confidence: response.confidence_score ?? 0,
        syncStatus: 'synced',
      };
    }
    return feedback;
  },

  async confirmAttendance(
    payload: ConfirmAttendancePayload
  ): Promise<{ record: FinalizedSessionRecord; queued: boolean }> {
    const record: FinalizedSessionRecord = {
      id: `sess-${Date.now()}`,
      courseId: payload.courseId,
      lectureId: payload.lectureId,
      date: payload.date,
      presentCount: payload.records.filter((item) => item.status === 'present').length,
      absentCount: payload.records.filter((item) => item.status === 'absent').length,
      presentStudentIds: payload.records.filter((item) => item.status === 'present').map((item) => item.studentId),
      syncStatus: payload.offline ? 'pending' : 'synced',
      savedAt: new Date().toISOString(),
    };
    if (payload.offline) {
      if (!payload.sessionId) {
        throw new ApiError('Attendance cannot be queued without a captured session.');
      }
      queueItem('attendance', API_ENDPOINTS.CONFIRM_ATTENDANCE, 'Save attendance records', payload);
      return { record, queued: true };
    }
    if (!payload.sessionId) {
      throw new ApiError('Attendance cannot be saved without a captured session.');
    }
    await requestFastApi<{
      message: string;
      session_id: number | string;
      saved_count: number;
      sync_status: string;
    }>(API_ENDPOINTS.CONFIRM_ATTENDANCE, {
      method: 'POST',
      body: JSON.stringify({
        session_id: toBackendId(payload.sessionId),
        records: payload.records.map((item) => ({
          student_id: toBackendId(item.studentId),
          status: item.status,
          confidence_score: item.confidenceScore,
        })),
      }),
    });
    return { record, queued: false };
  },

  async pushSyncQueue(
    items: PendingSyncItem[]
  ): Promise<{ syncedAt: string; message: string; syncedCount: number }> {
    for (const item of items) {
      await replayPendingItem(item);
      offlineStore.savePendingQueue(
        offlineStore.getPendingQueue().filter((queued) => queued.id !== item.id)
      );
    }
    const response = await requestFastApi<{
      status: string;
      synced: boolean;
      synced_count: number;
      synced_at: string;
      message: string;
    }>(API_ENDPOINTS.SYNC_PUSH, { method: 'POST' });
    offlineStore.clearPendingQueue();
    offlineStore.setLastSyncedAt(response.synced_at);
    return {
      syncedAt: response.synced_at,
      message: response.message,
      syncedCount: response.synced_count,
    };
  },

  async getSyncStatus(): Promise<SyncStatus> {
    try {
      return await requestFastApi<SyncStatus>(API_ENDPOINTS.SYNC_STATUS);
    } catch (error) {
      if (!isRecoverable(error)) throw error;
      return {
        pending_total: offlineStore.getPendingQueue().length,
        breakdown: {},
        central_db_online: false,
        central_db_name: 'smart_attend_central',
      };
    }
  },

  async downloadAttendanceCsv(filters: AttendanceExportFilters): Promise<void> {
    await downloadAttendanceReport(
      API_ENDPOINTS.ATTENDANCE_EXPORT_CSV,
      'attendance_report.csv',
      'text/csv',
      filters
    );
  },

  async downloadAttendancePdf(filters: AttendanceExportFilters): Promise<void> {
    await downloadAttendanceReport(
      API_ENDPOINTS.ATTENDANCE_EXPORT_PDF,
      'attendance_report.pdf',
      'application/pdf',
      filters
    );
  },

  async getShortAttendanceReport(params: {
    courses?: Course[];
    semester?: number | 'all';
    threshold?: number;
    courseId?: string | 'all';
    studentId?: string;
  }): Promise<ShortAttendanceRow[]> {
    const query = new URLSearchParams({ threshold: String(params.threshold ?? 75) });
    if (params.studentId) query.set('student_id', params.studentId);
    if (params.semester && params.semester !== 'all') {
      const semesterKey = (params.courses ?? []).find(
        (course) => course.semester === params.semester
      )?.semesterKey;
      query.set('semester', semesterKey ?? String(params.semester));
    }
    try {
      const response = await requestFastApi<{
        threshold: number;
        records: Array<Record<string, unknown>>;
      }>(`${API_ENDPOINTS.SHORT_ATTENDANCE_REPORT}?${query}`);
      return response.records
        .filter((record) => !params.courseId || params.courseId === 'all' || toId(record.course_id) === params.courseId)
        .map((record) => {
          const attended = Number(record.attended_sessions ?? 0);
          const total = Number(record.total_sessions ?? 0);
          return {
            studentId: toId(record.student_id),
            rollNo: String(record.roll_no ?? ''),
            name: String(record.name ?? ''),
            department: String(record.department ?? ''),
            semester: semesterNumber(String(record.semester ?? '')),
            semesterKey: String(record.semester ?? ''),
            courseId: toId(record.course_id),
            courseCode: String(record.course_code ?? ''),
            courseTitle: String(record.course_title ?? ''),
            attended,
            total,
            percentage: Number(record.attendance_pct ?? 0),
            classesNeeded: calculateClassesNeededForThreshold(attended, total, response.threshold),
          };
        });
    } catch (error) {
      if (!isRecoverable(error)) throw error;
      throw error;
    }
  },

  async getLeaves(params: {
    courses: Course[];
    students: Student[];
    studentId?: string;
  }): Promise<LeaveRequest[]> {
    try {
      const query = new URLSearchParams();
      if (params.studentId) query.set('student_id', params.studentId);
      const response = await requestFastApi<{ leaves: Array<Record<string, unknown>> }>(
        `${API_ENDPOINTS.LEAVES}${query.toString() ? `?${query}` : ''}`
      );
      return mapApiLeaves(response.leaves, params.courses, params.students);
    } catch (error) {
      throw error;
    }
  },

  async applyLeave(
    request: Omit<LeaveRequest, 'id' | 'status' | 'submittedAt'>,
    options: { offline: boolean }
  ): Promise<{ leave: LeaveRequest; queued: boolean }> {
    const localLeave: LeaveRequest = {
      ...request,
      id: `local-${Date.now()}`,
      status: 'pending',
      submittedAt: new Date().toISOString(),
    };
    if (options.offline) {
      queueItem('leave-apply', API_ENDPOINTS.LEAVES, `Leave request by ${request.rollNo}`, {
        ...request,
        localLeaveId: localLeave.id,
      });
      return { leave: localLeave, queued: true };
    }

    const response = await requestFastApi<{ id: number; message: string }>(API_ENDPOINTS.LEAVES, {
      method: 'POST',
      body: JSON.stringify({
        student_id: toBackendId(request.studentId),
        course_id: toBackendId(request.courseId),
        date_range: `${request.fromDate} to ${request.toDate}`,
        reason: request.reason,
      }),
    });
    return { leave: { ...localLeave, id: toId(response.id) }, queued: false };
  },

  async resolveLeave(
    leaveId: string,
    status: Exclude<LeaveStatus, 'pending'>,
    options: { offline: boolean }
  ): Promise<{ queued: boolean }> {
    if (options.offline) {
      queueItem('leave-resolve', `${API_ENDPOINTS.LEAVES}/${leaveId}`, `Mark leave ${leaveId} as ${status}`, {
        leaveId,
        status,
      });
      return { queued: true };
    }
    await requestFastApi<{ id: number; status: LeaveStatus }>(
      `${API_ENDPOINTS.LEAVES}/${toBackendId(leaveId)}`,
      { method: 'PATCH', body: JSON.stringify({ status }) }
    );
    return { queued: false };
  },
};
