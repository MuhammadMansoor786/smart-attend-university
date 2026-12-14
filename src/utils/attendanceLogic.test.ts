import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShortAttendanceRows,
  calculateClassesNeededForThreshold,
  calculatePercentage,
  computeRosterDiff,
  confirmOrReassignFaceBox,
  generateComplianceCsv,
  validateEnrollmentInput,
} from './attendanceLogic';
import type { Course, GroupPhotoItem, Student } from '../types/attendance';

const testStudents: Student[] = [
  {
    id: 'test-student-1',
    rollNo: 'TEST-001',
    name: 'Test Student One',
    department: 'Computer Science',
    semester: 7,
    enrolledFaceCount: 4,
    embeddingStatus: 'indexed',
    courseIds: ['test-course-1'],
  },
  {
    id: 'test-student-2',
    rollNo: 'TEST-002',
    name: 'Test Student Two',
    department: 'Computer Science',
    semester: 7,
    enrolledFaceCount: 3,
    embeddingStatus: 'indexed',
    courseIds: ['test-course-1'],
  },
  {
    id: 'test-student-3',
    rollNo: 'TEST-003',
    name: 'Test Student Three',
    department: 'Computer Science',
    semester: 7,
    enrolledFaceCount: 3,
    embeddingStatus: 'indexed',
    courseIds: ['test-course-1'],
  },
];

const testCourses: Course[] = [
  {
    id: 'test-course-1',
    code: 'CS-401',
    title: 'HCI (Human and Computer Interaction)',
    department: 'Computer Science',
    semester: 7,
    semesterKey: 'BSCS-7',
    instructor: '',
    totalLectures: 0,
    schedule: '',
  },
];

test('calculatePercentage computes accurate rounded percentage', () => {
  assert.equal(calculatePercentage(24, 32), 75);
  assert.equal(calculatePercentage(21, 32), 65.6);
  assert.equal(calculatePercentage(0, 0), 0);
});

test('calculateClassesNeededForThreshold computes consecutive lectures required for 75%', () => {
  assert.equal(calculateClassesNeededForThreshold(24, 32, 75), 0);
  // 20/32 = 62.5%. Adding 16 consecutive classes -> 36/48 = 75%
  assert.equal(calculateClassesNeededForThreshold(20, 32, 75), 16);
});

test('confirmOrReassignFaceBox and computeRosterDiff reflect AI detection and manual overrides', () => {
  const photos: GroupPhotoItem[] = [
    {
      id: 'photo-1',
      label: 'Front View',
      imageUrl: '/test.jpg',
      boxes: [
        {
          id: 'box-1',
          photoId: 'photo-1',
          x: 10,
          y: 20,
          width: 10,
          height: 15,
          status: 'confirmed',
          confidence: 96,
          studentId: 'test-student-1',
          rollNo: 'TEST-001',
          studentName: 'Test Student One',
        },
        {
          id: 'box-2',
          photoId: 'photo-1',
          x: 40,
          y: 20,
          width: 10,
          height: 15,
          status: 'uncertain',
          confidence: 68,
          suggestedStudentIds: ['test-student-2', 'test-student-3'],
        },
      ],
    },
  ];

  const updatedPhotos = confirmOrReassignFaceBox(photos, 'box-2', testStudents[1]);
  assert.equal(updatedPhotos[0].boxes[1].confidence, 68);
  const reassignedIds = new Set<string>(['box-2']);

  const roster = computeRosterDiff(
    testStudents,
    updatedPhotos,
    { 'test-student-3': 'present' },
    reassignedIds
  );

  assert.equal(roster.find((r) => r.studentId === 'test-student-1')?.status, 'present');
  assert.equal(roster.find((r) => r.studentId === 'test-student-1')?.source, 'ai-confirmed');
  assert.equal(roster.find((r) => r.studentId === 'test-student-2')?.status, 'present');
  assert.equal(roster.find((r) => r.studentId === 'test-student-2')?.source, 'ai-reassigned');
  assert.equal(roster.find((r) => r.studentId === 'test-student-3')?.status, 'present');
  assert.equal(roster.find((r) => r.studentId === 'test-student-3')?.source, 'manual');
});

test('buildShortAttendanceRows filters below 75% and generates valid CSV', () => {
  const rows = buildShortAttendanceRows(testStudents, testCourses, [
    { studentId: 'test-student-1', courseId: 'test-course-1', attended: 28, total: 32 }, // 87.5%
    { studentId: 'test-student-2', courseId: 'test-course-1', attended: 20, total: 32 }, // 62.5%
  ]);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].rollNo, 'TEST-002');
  assert.equal(rows[0].classesNeeded, 16);

  const csv = generateComplianceCsv(rows);
  assert.match(csv, /^Roll No,Student Name,/);
  assert.match(csv, /TEST-002,Test Student Two,Computer Science,7,CS-401/);
});

test('validateEnrollmentInput enforces minimum 3 angle photos and unique roll number', () => {
  const invalid = validateEnrollmentInput({
    rollNo: 'TEST-001',
    name: 'Test',
    department: 'Computer Science',
    semester: 'BSCS-7',
    photoCount: 2,
    existingRollNos: ['TEST-001'],
  });

  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.rollNo);
  assert.ok(invalid.errors.photos);

  const valid = validateEnrollmentInput({
    rollNo: 'TEST-999',
    name: 'Test Student Four',
    department: 'Computer Science',
    semester: 'BSCS-7',
    photoCount: 3,
    existingRollNos: ['TEST-001'],
  });
  assert.equal(valid.valid, true);
});

test('validateEnrollmentInput accepts supported roll number formats and enforces length and characters', () => {
  const validateRollNumber = (rollNo: string) => validateEnrollmentInput({
    rollNo,
    name: 'Test Student',
    department: 'Computer Science',
    semester: 'BSCS-7',
    photoCount: 3,
  });

  for (const rollNo of ['1', '28', 'BSCS-028', '23-CS-28']) {
    assert.equal(validateRollNumber(rollNo).errors.rollNo, undefined, `${rollNo} should be accepted`);
  }

  for (const rollNo of ['', '   ', 'A'.repeat(31), 'CS_28', 'CS.28']) {
    assert.ok(validateRollNumber(rollNo).errors.rollNo, `${rollNo} should be rejected`);
  }
});
