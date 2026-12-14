import type {
  Course,
  CourseAttendanceStat,
  GroupPhotoItem,
  PendingSyncItem,
  RosterEntry,
  ShortAttendanceRow,
  Student,
} from '../types/attendance';

export function calculatePercentage(attended: number, total: number): number {
  if (total <= 0) return 0;
  const clampedAttended = Math.max(0, Math.min(attended, total));
  return Math.round((clampedAttended / total) * 1000) / 10;
}

export function calculateClassesNeededForThreshold(
  attended: number,
  total: number,
  thresholdPct = 75
): number {
  if (total <= 0) return 0;
  const current = (attended / total) * 100;
  if (current >= thresholdPct) return 0;
  const ratio = thresholdPct / 100;
  if (ratio >= 1) return 0;
  // Solve: (attended + k) / (total + k) >= ratio  => k >= (ratio * total - attended) / (1 - ratio)
  const raw = (ratio * total - attended) / (1 - ratio);
  return Math.max(1, Math.ceil(raw));
}

export function confirmOrReassignFaceBox(
  photos: GroupPhotoItem[],
  boxId: string,
  student: Student
): GroupPhotoItem[] {
  return photos.map((photo) => ({
    ...photo,
    boxes: photo.boxes.map((box) => {
      if (box.id !== boxId) return box;
      return {
        ...box,
        status: 'confirmed',
        studentId: student.id,
        rollNo: student.rollNo,
        studentName: student.name,
      };
    }),
  }));
}

export function computeRosterDiff(
  courseStudents: Student[],
  photos: GroupPhotoItem[],
  manualOverrides: Record<string, 'present' | 'absent'>,
  reassignedIds: Set<string> = new Set(),
  serverSuggestions: Record<string, { status: 'present' | 'absent'; confidence: number }> = {}
): RosterEntry[] {
  const detectedByStudentId = new Map<string, { confidence: number; reassigned: boolean }>();

  for (const photo of photos) {
    for (const box of photo.boxes) {
      if (box.status === 'confirmed' && box.studentId) {
        const prev = detectedByStudentId.get(box.studentId);
        const isReassigned = reassignedIds.has(box.id);
        if (!prev || box.confidence > prev.confidence) {
          detectedByStudentId.set(box.studentId, {
            confidence: box.confidence,
            reassigned: isReassigned || Boolean(prev?.reassigned),
          });
        }
      }
    }
  }

  return courseStudents.map((student) => {
    const override = manualOverrides[student.id];
    const detected = detectedByStudentId.get(student.id);

    if (override) {
      return {
        studentId: student.id,
        rollNo: student.rollNo,
        name: student.name,
        status: override,
        source: 'manual',
        confidence: detected?.confidence,
      };
    }

    if (detected) {
      return {
        studentId: student.id,
        rollNo: student.rollNo,
        name: student.name,
        status: 'present',
        source: detected.reassigned ? 'ai-reassigned' : 'ai-confirmed',
        confidence: detected.confidence,
      };
    }

    const suggested = serverSuggestions[student.id];
    if (suggested) {
      return {
        studentId: student.id,
        rollNo: student.rollNo,
        name: student.name,
        status: suggested.status,
        source: suggested.status === 'present' ? 'ai-confirmed' : 'none',
        confidence: suggested.confidence,
      };
    }

    return {
      studentId: student.id,
      rollNo: student.rollNo,
      name: student.name,
      status: 'absent',
      source: 'none',
    };
  });
}

export function buildShortAttendanceRows(
  students: Student[],
  courses: Course[],
  stats: CourseAttendanceStat[],
  thresholdPct = 75
): ShortAttendanceRow[] {
  const studentMap = new Map(students.map((s) => [s.id, s]));
  const courseMap = new Map(courses.map((c) => [c.id, c]));

  const rows: ShortAttendanceRow[] = [];

  for (const stat of stats) {
    const student = studentMap.get(stat.studentId);
    const course = courseMap.get(stat.courseId);
    if (!student || !course) continue;

    const percentage = calculatePercentage(stat.attended, stat.total);
    if (percentage < thresholdPct) {
      rows.push({
        studentId: student.id,
        rollNo: student.rollNo,
        name: student.name,
        department: student.department,
        semester: student.semester,
        semesterKey: course.semesterKey ?? String(student.semester),
        courseId: course.id,
        courseCode: course.code,
        courseTitle: course.title,
        attended: stat.attended,
        total: stat.total,
        percentage,
        classesNeeded: calculateClassesNeededForThreshold(stat.attended, stat.total, thresholdPct),
      });
    }
  }

  return rows.sort((a, b) => a.percentage - b.percentage);
}

function escapeCsvField(value: string | number): string {
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateComplianceCsv(rows: ShortAttendanceRow[]): string {
  const headers = [
    'Roll No',
    'Student Name',
    'Department',
    'Semester',
    'Course Code',
    'Course Title',
    'Attended',
    'Total Lectures',
    'Attendance %',
    'Classes Needed for 75%',
  ];

  const lines = [
    headers.join(','),
    ...rows.map((r) =>
      [
        escapeCsvField(r.rollNo),
        escapeCsvField(r.name),
        escapeCsvField(r.department),
        escapeCsvField(r.semester),
        escapeCsvField(r.courseCode),
        escapeCsvField(r.courseTitle),
        escapeCsvField(r.attended),
        escapeCsvField(r.total),
        escapeCsvField(`${r.percentage.toFixed(1)}%`),
        escapeCsvField(r.classesNeeded),
      ].join(',')
    ),
  ];

  return lines.join('\n');
}

export interface EnrollmentFormInput {
  rollNo: string;
  name: string;
  department: string;
  semester: string;
  photoCount: number;
  existingRollNos?: string[];
}

export function validateEnrollmentInput(input: EnrollmentFormInput): {
  valid: boolean;
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  const trimmedRoll = input.rollNo.trim().toUpperCase();
  const trimmedName = input.name.trim();

  if (!/^[A-Z0-9 /-]{1,30}$/.test(trimmedRoll)) {
    errors.rollNo = 'Enter a valid roll number.';
  } else if (input.existingRollNos?.some((r) => r.toUpperCase() === trimmedRoll)) {
    errors.rollNo = `Roll number ${trimmedRoll} is already enrolled.`;
  }

  if (!trimmedName || trimmedName.length < 2) {
    errors.name = 'Enter the student full name.';
  }

  if (!input.department.trim()) {
    errors.department = 'Select an academic department.';
  }

  if (!/^BSCS-[1-8]$/.test(input.semester)) {
    errors.semester = 'Select a valid BSCS semester.';
  }

  if (input.photoCount < 3) {
    errors.photos = 'Capture or upload at least 3 angle photos (Front, Left, Right).';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function enqueueOfflineItem(
  queue: PendingSyncItem[],
  item: PendingSyncItem
): PendingSyncItem[] {
  return [...queue, item];
}
