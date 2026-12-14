import logging
import shutil
from pathlib import Path
from typing import List, Optional
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

from app.ai_engine import enroll_student_faces, rebuild_cache_from_db
from app.database import DATASET_DIR, get_connection
from app.validation import normalize_roll_number

router = APIRouter(tags=["Students & Courses"])
logger = logging.getLogger(__name__)


class CourseCreate(BaseModel):
    code: str
    title: str
    department: str
    semester: str
    min_attendance_pct: int = 75


@router.get("/students")
def list_students(semester: Optional[str] = None, department: Optional[str] = None):
    conn = get_connection()
    query = """
        SELECT id, roll_no, name, department, semester, photo_dir,
               CASE WHEN face_embedding IS NOT NULL THEN 1 ELSE 0 END AS has_embedding,
               updated_at, sync_status
        FROM students
        WHERE 1=1
    """
    params = []
    if semester:
        query += " AND LOWER(semester) = LOWER(?)"
        params.append(semester)
    if department:
        query += " AND LOWER(department) = LOWER(?)"
        params.append(department)
    query += " ORDER BY roll_no ASC"

    rows = conn.execute(query, params).fetchall()
    conn.close()
    return {"students": [dict(r) for r in rows]}


@router.post("/students/enroll")
async def enroll_student(
    roll_no: str = Form(...),
    name: str = Form(...),
    department: str = Form(...),
    semester: str = Form(...),
    photos: List[UploadFile] = File(...),
):
    if not photos:
        raise HTTPException(status_code=400, detail="Please upload 1 to 5 student photos.")

    normalized_roll_no = normalize_roll_number(roll_no)
    images_bytes = [await photo.read() for photo in photos]
    conn = get_connection()
    existing = conn.execute(
        "SELECT id FROM students WHERE UPPER(TRIM(roll_no)) = ?",
        (normalized_roll_no,),
    ).fetchone()
    is_new = existing is None

    if is_new:
        cursor = conn.execute(
            """
            INSERT INTO students (roll_no, name, department, semester, sync_status)
            VALUES (?, ?, ?, ?, 'pending')
            """,
            (normalized_roll_no, name.strip(), department.strip(), semester.strip()),
        )
        student_id = cursor.lastrowid
    else:
        student_id = existing["id"]
        conn.execute(
            """
            UPDATE students
            SET roll_no = ?, name = ?, department = ?, semester = ?,
                updated_at = CURRENT_TIMESTAMP, sync_status = 'pending'
            WHERE id = ?
            """,
            (normalized_roll_no, name.strip(), department.strip(), semester.strip(), student_id),
        )
    conn.commit()
    conn.close()

    try:
        folder, _, saved_count = enroll_student_faces(
            student_id=student_id,
            roll_no=normalized_roll_no,
            name=name.strip(),
            department=department.strip(),
            semester=semester.strip(),
            images_bytes=images_bytes,
        )
    except ValueError as exc:
        if is_new:
            conn = get_connection()
            conn.execute("DELETE FROM students WHERE id = ?", (student_id,))
            conn.commit()
            conn.close()
        raise HTTPException(status_code=400, detail=str(exc))

    return {
        "message": "Student enrolled and face embedding saved locally.",
        "student": {
            "id": student_id,
            "roll_no": normalized_roll_no,
            "name": name.strip(),
            "department": department.strip(),
            "semester": semester.strip(),
            "photos_processed": saved_count,
            "photo_dir": str(folder),
            "sync_status": "pending",
        },
    }


@router.get("/courses")
def list_courses(semester: Optional[str] = None):
    conn = get_connection()
    if semester:
        rows = conn.execute(
            """
            SELECT c.*, u.name AS teacher_name
            FROM courses c
            LEFT JOIN users u ON u.id = c.teacher_id
            WHERE LOWER(c.semester) = LOWER(?)
            ORDER BY c.code ASC
            """,
            (semester,),
        ).fetchall()
    else:
        rows = conn.execute(
            """
            SELECT c.*, u.name AS teacher_name
            FROM courses c
            LEFT JOIN users u ON u.id = c.teacher_id
            ORDER BY c.code ASC
            """
        ).fetchall()
    conn.close()
    return {"courses": [dict(r) for r in rows]}


@router.post("/courses")
def create_course(payload: CourseCreate):
    conn = get_connection()
    try:
        teacher = conn.execute(
            "SELECT id, name FROM users WHERE role = 'teacher' ORDER BY id LIMIT 1"
        ).fetchone()
        cursor = conn.execute(
            """
            INSERT INTO courses (
                code, title, department, semester, teacher_id, min_attendance_pct
            )
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                payload.code.strip(),
                payload.title.strip(),
                payload.department.strip(),
                payload.semester.strip(),
                teacher["id"] if teacher else None,
                payload.min_attendance_pct,
            ),
        )
        conn.commit()
        course_id = cursor.lastrowid
    except Exception as exc:
        conn.rollback()
        conn.close()
        raise HTTPException(status_code=400, detail=f"Could not create course: {exc}")
    conn.close()
    return {
        "id": course_id,
        "teacher_name": teacher["name"] if teacher else None,
        "message": "Course created.",
    }


@router.delete("/courses/{course_id}")
def delete_course(course_id: int):
    conn = get_connection()
    try:
        result = conn.execute("DELETE FROM courses WHERE id = ?", (course_id,))
        if result.rowcount == 0:
            raise HTTPException(status_code=404, detail="Course not found.")
        conn.commit()
    except HTTPException:
        conn.rollback()
        raise
    except Exception as exc:
        conn.rollback()
        logger.exception("Could not delete course %s.", course_id)
        raise HTTPException(status_code=500, detail="Could not delete course.") from exc
    finally:
        conn.close()
    return {"message": "Course deleted."}


@router.delete("/students/{student_id}")
def delete_student(student_id: int):
    conn = get_connection()
    try:
        student = conn.execute(
            "SELECT user_id, photo_dir FROM students WHERE id = ?",
            (student_id,),
        ).fetchone()
        if not student:
            raise HTTPException(status_code=404, detail="Student not found.")

        photo_folder: Optional[Path] = None
        if student["photo_dir"]:
            dataset_root = DATASET_DIR.resolve()
            candidate = Path(student["photo_dir"]).resolve()
            if candidate != dataset_root and candidate.is_relative_to(dataset_root):
                photo_folder = candidate
            else:
                raise HTTPException(
                    status_code=400,
                    detail="Student photo folder is outside the managed dataset directory.",
                )

        if student["user_id"] is not None:
            conn.execute(
                "DELETE FROM users WHERE id = ? AND role = 'student'",
                (student["user_id"],),
            )
        conn.execute("DELETE FROM students WHERE id = ?", (student_id,))
        conn.commit()
    except HTTPException:
        conn.rollback()
        raise
    except Exception as exc:
        conn.rollback()
        logger.exception("Could not delete student %s.", student_id)
        raise HTTPException(status_code=500, detail="Could not delete student.") from exc
    finally:
        conn.close()

    try:
        if photo_folder and photo_folder.exists():
            shutil.rmtree(photo_folder)
        rebuild_cache_from_db()
    except Exception as exc:
        logger.exception("Student %s was deleted but associated files/cache cleanup failed.", student_id)
        raise HTTPException(
            status_code=500,
            detail="Student was deleted, but photo or face-cache cleanup failed.",
        ) from exc
    return {"message": "Student deleted."}