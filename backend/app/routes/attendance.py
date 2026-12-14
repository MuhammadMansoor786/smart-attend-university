import csv
import io
from datetime import datetime
from typing import List, Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from fpdf import FPDF
from fpdf.enums import XPos, YPos
from pydantic import BaseModel

from app.ai_engine import analyze_group_photos, verify_kiosk_liveness
from app.auth import get_current_user
from app.database import DATASET_DIR, get_connection
from app.mysql_sync import check_mysql_connection, sync_pending_to_mysql

router = APIRouter(tags=["Attendance, AI Sessions & Sync"])


class AttendanceItem(BaseModel):
    student_id: int
    status: str  # present | absent | late | excused
    confidence_score: float = 0.0


class ConfirmAttendanceRequest(BaseModel):
    session_id: int
    records: List[AttendanceItem]


class LeaveCreateRequest(BaseModel):
    student_id: int
    course_id: int
    date_range: str
    reason: str


class LeaveDecisionRequest(BaseModel):
    status: str  # approved | rejected


def get_visible_student_id(
    conn,
    student_id: Optional[int],
    current_user: dict,
) -> Optional[int]:
    if current_user["role"] != "student":
        return student_id

    linked_student = conn.execute(
        "SELECT id FROM students WHERE user_id = ?",
        (current_user["id"],),
    ).fetchone()
    if not linked_student:
        raise HTTPException(status_code=403, detail="Student profile is not linked to this account.")

    own_student_id = int(linked_student["id"])
    if student_id is not None and student_id != own_student_id:
        raise HTTPException(status_code=403, detail="Students can only view their own records.")
    return own_student_id


@router.post("/sessions/group-photo")
async def process_group_photo_session(
    course_id: int = Form(...),
    photos: List[UploadFile] = File(...),
):
    if not photos or len(photos) > 3:
        raise HTTPException(status_code=400, detail="Upload between 1 and 3 classroom group photos.")

    conn = get_connection()
    course = conn.execute("SELECT * FROM courses WHERE id = ?", (course_id,)).fetchone()
    if not course:
        conn.close()
        raise HTTPException(status_code=404, detail="Course not found.")

    cursor = conn.execute(
        "INSERT INTO lecture_sessions (course_id, mode, sync_status) VALUES (?, 'group_photo', 'pending')",
        (course_id,),
    )
    session_id = cursor.lastrowid

    snapshot_dir = DATASET_DIR / "_snapshots" / f"session_{session_id}"
    snapshot_dir.mkdir(parents=True, exist_ok=True)

    images_bytes: List[bytes] = []
    saved_paths: List[str] = []
    for idx, photo in enumerate(photos, start=1):
        raw = await photo.read()
        images_bytes.append(raw)
        out_path = snapshot_dir / f"group_{idx}.jpg"
        out_path.write_bytes(raw)
        saved_paths.append(str(out_path))

    conn.commit()
    conn.close()

    ai_result = analyze_group_photos(
        images_bytes=images_bytes,
        semester=course["semester"],
        department=course["department"],
    )

    conn = get_connection()
    for idx, path_str in enumerate(saved_paths):
        p_data = ai_result["photos"][idx]
        matched_in_photo = sum(1 for d in p_data["detections"] if d["status"] == "confirmed")
        conn.execute(
            """
            INSERT INTO session_snapshots (session_id, image_path, faces_detected, matched_count, sync_status)
            VALUES (?, ?, ?, ?, 'pending')
            """,
            (session_id, path_str, p_data["faces_detected"], matched_in_photo),
        )

    roster_rows = conn.execute(
        """
        SELECT id AS student_id, roll_no, name
        FROM students
        WHERE LOWER(semester) = LOWER(?) AND LOWER(department) = LOWER(?)
        ORDER BY roll_no ASC
        """,
        (course["semester"], course["department"]),
    ).fetchall()
    conn.commit()
    conn.close()

    confirmed_ids = {s["student_id"]: s for s in ai_result["confirmed_students"]}
    roster_diff = []
    for r in roster_rows:
        sid = r["student_id"]
        if sid in confirmed_ids:
            roster_diff.append(
                {
                    "student_id": sid,
                    "roll_no": r["roll_no"],
                    "name": r["name"],
                    "suggested_status": "present",
                    "confidence_score": confirmed_ids[sid]["confidence_score"],
                }
            )
        else:
            roster_diff.append(
                {
                    "student_id": sid,
                    "roll_no": r["roll_no"],
                    "name": r["name"],
                    "suggested_status": "absent",
                    "confidence_score": 0.0,
                }
            )

    return {
        "session_id": session_id,
        "course": dict(course),
        "analysis": ai_result,
        "roster_diff": roster_diff,
    }


@router.post("/sessions/kiosk-verify")
async def kiosk_verify_face(
    course_id: int = Form(...),
    session_id: Optional[int] = Form(None),
    frames: Optional[List[UploadFile]] = File(None),
    photo: Optional[UploadFile] = File(None),
    liveness_required: bool = Form(True),
):
    conn = get_connection()
    try:
        course = conn.execute("SELECT * FROM courses WHERE id = ?", (course_id,)).fetchone()
    finally:
        conn.close()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found.")

    upload_frames = frames or ([photo] if photo else [])
    if not upload_frames:
        raise HTTPException(status_code=400, detail="Capture 3 to 5 frames for liveness verification.")

    frames_bytes = [await frame.read() for frame in upload_frames]
    if liveness_required and len(frames_bytes) == 1:
        verification = {
            "matched": False,
            "liveness_passed": False,
            "status": "spoof_suspected",
            "student_id": None,
            "roll_no": None,
            "name": None,
            "confidence_score": 0.0,
            "liveness_details": {"pose_delta": 0.0, "ear_delta": 0.0},
            "message": "A single frame cannot satisfy the required liveness check.",
        }
    else:
        try:
            verification = verify_kiosk_liveness(
                frames_bytes,
                semester=course["semester"],
                department=course["department"],
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not verification["matched"] or not verification["liveness_passed"]:
        return {"session_id": session_id, **verification}

    conn = get_connection()
    try:
        if session_id is not None:
            session = conn.execute(
                "SELECT id FROM lecture_sessions WHERE id = ? AND course_id = ?",
                (session_id, course_id),
            ).fetchone()
            if not session:
                raise HTTPException(status_code=404, detail="Lecture session not found for this course.")
        else:
            cursor = conn.execute(
                "INSERT INTO lecture_sessions (course_id, mode, sync_status) VALUES (?, 'kiosk', 'pending')",
                (course_id,),
            )
            session_id = cursor.lastrowid

        conn.execute(
            """
            INSERT INTO attendance_records (session_id, student_id, status, confidence_score, sync_status)
            VALUES (?, ?, 'present', ?, 'pending')
            ON CONFLICT(session_id, student_id)
            DO UPDATE SET status = 'present', confidence_score = excluded.confidence_score,
                          marked_at = CURRENT_TIMESTAMP, sync_status = 'pending'
            """,
            (session_id, verification["student_id"], verification["confidence_score"]),
        )
        conn.commit()
    finally:
        conn.close()

    return {"session_id": session_id, **verification}


@router.post("/attendance/confirm")
def confirm_attendance(payload: ConfirmAttendanceRequest):
    conn = get_connection()
    session = conn.execute("SELECT id FROM lecture_sessions WHERE id = ?", (payload.session_id,)).fetchone()
    if not session:
        conn.close()
        raise HTTPException(status_code=404, detail="Lecture session not found.")

    for item in payload.records:
        conn.execute(
            """
            INSERT INTO attendance_records (session_id, student_id, status, confidence_score, sync_status)
            VALUES (?, ?, ?, ?, 'pending')
            ON CONFLICT(session_id, student_id)
            DO UPDATE SET status = excluded.status,
                          confidence_score = excluded.confidence_score,
                          marked_at = CURRENT_TIMESTAMP,
                          sync_status = 'pending'
            """,
            (payload.session_id, item.student_id, item.status, item.confidence_score),
        )

    conn.execute(
        "UPDATE lecture_sessions SET ended_at = CURRENT_TIMESTAMP WHERE id = ?",
        (payload.session_id,),
    )
    conn.commit()
    conn.close()

    return {
        "message": "Attendance saved locally in SQLite.",
        "session_id": payload.session_id,
        "saved_count": len(payload.records),
        "sync_status": "pending",
    }


@router.get("/reports/short-attendance")
def short_attendance_report(
    semester: Optional[str] = None,
    threshold: int = 75,
    student_id: Optional[int] = None,
    current_user: dict = Depends(get_current_user),
):
    conn = get_connection()
    try:
        visible_student_id = get_visible_student_id(conn, student_id, current_user)
        query = """
            SELECT s.id AS student_id, s.roll_no, s.name, s.department, s.semester,
                   c.id AS course_id, c.code AS course_code, c.title AS course_title,
                   COUNT(ar.id) AS total_sessions,
                   SUM(CASE WHEN ar.status IN ('present', 'late', 'excused') THEN 1 ELSE 0 END) AS attended_sessions
            FROM students s
            JOIN attendance_records ar ON ar.student_id = s.id
            JOIN lecture_sessions ls ON ls.id = ar.session_id
            JOIN courses c ON c.id = ls.course_id
            WHERE 1=1
        """
        params = []
        if semester:
            query += " AND LOWER(s.semester) = LOWER(?)"
            params.append(semester)
        if visible_student_id is not None:
            query += " AND s.id = ?"
            params.append(visible_student_id)
        query += " GROUP BY s.id, c.id ORDER BY s.roll_no ASC"
        rows = conn.execute(query, params).fetchall()
    finally:
        conn.close()

    report = []
    for r in rows:
        total = r["total_sessions"] or 0
        attended = r["attended_sessions"] or 0
        pct = round((attended / total) * 100, 1) if total > 0 else 100.0
        report.append(
            {
                **dict(r),
                "attendance_pct": pct,
                "is_short": pct < threshold,
            }
        )

    return {"threshold": threshold, "records": report}


def _require_report_export_role(current_user: dict) -> None:
    if current_user["role"] not in ("admin", "teacher"):
        raise HTTPException(status_code=403, detail="Administrator or teacher access is required.")


def _get_attendance_export_rows(
    course_id: Optional[int],
    semester: Optional[str],
    department: Optional[str],
) -> tuple[list[dict], Optional[dict]]:
    conn = get_connection()
    try:
        selected_course = None
        if course_id is not None:
            selected_course = conn.execute(
                "SELECT id, code, title FROM courses WHERE id = ?",
                (course_id,),
            ).fetchone()
            if not selected_course:
                raise HTTPException(status_code=404, detail="Course not found.")

        query = """
            SELECT s.roll_no, s.name, s.department, s.semester,
                   c.code AS course_code, c.title AS course_title,
                   COUNT(ar.id) AS total_sessions,
                   SUM(CASE WHEN ar.status IN ('present', 'late', 'excused') THEN 1 ELSE 0 END)
                       AS attended_sessions
            FROM courses c
            JOIN students s
              ON LOWER(s.department) = LOWER(c.department)
             AND LOWER(s.semester) = LOWER(c.semester)
            LEFT JOIN lecture_sessions ls ON ls.course_id = c.id
            LEFT JOIN attendance_records ar
              ON ar.session_id = ls.id AND ar.student_id = s.id
            WHERE 1=1
        """
        params = []
        if course_id is not None:
            query += " AND c.id = ?"
            params.append(course_id)
        if semester and semester.strip().lower() != "all":
            query += " AND LOWER(c.semester) = LOWER(?)"
            params.append(semester.strip())
        if department and department.strip().lower() != "all":
            query += " AND LOWER(c.department) = LOWER(?)"
            params.append(department.strip())
        query += " GROUP BY s.id, c.id ORDER BY c.code ASC, s.roll_no ASC"
        rows = [dict(row) for row in conn.execute(query, params).fetchall()]
        return rows, dict(selected_course) if selected_course else None
    finally:
        conn.close()


def _attendance_export_record(row: dict, threshold: int) -> tuple[list[str], bool]:
    total = int(row["total_sessions"] or 0)
    attended = int(row["attended_sessions"] or 0)
    percentage = round(attended * 100 / total, 1) if total else 0.0
    is_short = percentage < threshold
    return (
        [
            str(row["roll_no"]),
            str(row["name"]),
            str(row["department"]),
            str(row["semester"]),
            str(row["course_code"]),
            str(row["course_title"]),
            str(total),
            str(attended),
            f"{percentage:.1f}%",
            "Short Attendance" if is_short else "OK",
        ],
        is_short,
    )


@router.get("/reports/export/csv")
def export_attendance_csv(
    course_id: Optional[int] = None,
    semester: Optional[str] = "BSCS-7",
    department: Optional[str] = None,
    threshold: int = Query(default=75, ge=1, le=100),
    current_user: dict = Depends(get_current_user),
):
    _require_report_export_role(current_user)
    rows, _ = _get_attendance_export_rows(course_id, semester, department)
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow([
        "Roll No",
        "Student Name",
        "Department",
        "Semester",
        "Course Code",
        "Course Title",
        "Total Sessions",
        "Attended Sessions",
        "Attendance %",
        "Status (OK / Short Attendance)",
    ])
    for row in rows:
        values, _ = _attendance_export_record(row, threshold)
        writer.writerow(values)

    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="attendance_report.csv"'},
    )


def _pdf_safe_text(value: object) -> str:
    return str(value).encode("cp1252", "replace").decode("cp1252")


def _write_pdf_table_header(pdf: FPDF, widths: list[float], labels: list[str]) -> None:
    pdf.set_font("helvetica", style="B", size=7)
    pdf.set_fill_color(49, 46, 129)
    pdf.set_text_color(255, 255, 255)
    for width, label in zip(widths, labels):
        pdf.cell(width, 8, _pdf_safe_text(label), border=1, align="C", fill=True)
    pdf.ln(8)
    pdf.set_text_color(31, 41, 55)


@router.get("/reports/export/pdf")
def export_attendance_pdf(
    course_id: Optional[int] = None,
    semester: Optional[str] = "BSCS-7",
    department: Optional[str] = None,
    threshold: int = Query(default=75, ge=1, le=100),
    current_user: dict = Depends(get_current_user),
):
    _require_report_export_role(current_user)
    rows, selected_course = _get_attendance_export_rows(course_id, semester, department)
    pdf = FPDF(orientation="L", unit="mm", format="A4")
    pdf.set_margins(10, 10, 10)
    pdf.set_auto_page_break(auto=True, margin=12)
    pdf.add_page()
    pdf.set_font("helvetica", style="B", size=16)
    pdf.cell(0, 9, "SmartAttend University", align="C", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_font("helvetica", style="B", size=12)
    pdf.cell(0, 7, "Attendance Report", align="C", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_font("helvetica", size=9)
    pdf.cell(
        0,
        6,
        f"Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}",
        align="C",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    course_filter = (
        f"{selected_course['code']} - {selected_course['title']}"
        if selected_course
        else "All courses"
    )
    semester_filter = semester if semester and semester.strip().lower() != "all" else "All semesters"
    department_filter = department if department and department.strip().lower() != "all" else "All departments"
    pdf.cell(
        0,
        6,
        _pdf_safe_text(
            f"Course: {course_filter} | Semester: {semester_filter} | "
            f"Department: {department_filter} | Threshold: {threshold}%"
        ),
        align="C",
        new_x=XPos.LMARGIN,
        new_y=YPos.NEXT,
    )
    pdf.ln(3)

    labels = [
        "Roll No",
        "Student Name",
        "Department",
        "Semester",
        "Course Code",
        "Course Title",
        "Total",
        "Attended",
        "Attendance %",
        "Status",
    ]
    widths = [20, 32, 30, 18, 22, 55, 18, 20, 20, 42]
    _write_pdf_table_header(pdf, widths, labels)
    pdf.set_font("helvetica", size=7)
    for row in rows:
        values, is_short = _attendance_export_record(row, threshold)
        if pdf.get_y() > pdf.page_break_trigger - 9:
            pdf.add_page()
            _write_pdf_table_header(pdf, widths, labels)
            pdf.set_font("helvetica", size=7)
        if is_short:
            pdf.set_fill_color(254, 226, 226)
            pdf.set_text_color(153, 27, 27)
            values[-1] = "SHORT"
        else:
            pdf.set_fill_color(255, 255, 255)
            pdf.set_text_color(31, 41, 55)
            values[-1] = "OK"
        for index, (width, value) in enumerate(zip(widths, values)):
            align = "C" if index in (3, 6, 7, 8, 9) else "L"
            pdf.cell(width, 8, _pdf_safe_text(value), border=1, align=align, fill=True)
        pdf.ln(8)

    pdf_bytes = bytes(pdf.output())
    return StreamingResponse(
        iter([pdf_bytes]),
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="attendance_report.pdf"'},
    )


@router.get("/leaves")
def list_leaves(
    student_id: Optional[int] = None,
    current_user: dict = Depends(get_current_user),
):
    conn = get_connection()
    try:
        visible_student_id = get_visible_student_id(conn, student_id, current_user)
        query = """
            SELECT lr.*, s.roll_no, s.name AS student_name, c.code AS course_code, c.title AS course_title
            FROM leave_requests lr
            JOIN students s ON s.id = lr.student_id
            JOIN courses c ON c.id = lr.course_id
            WHERE 1=1
        """
        params = []
        if visible_student_id is not None:
            query += " AND s.id = ?"
            params.append(visible_student_id)
        query += " ORDER BY lr.created_at DESC"
        rows = conn.execute(query, params).fetchall()
    finally:
        conn.close()
    return {"leaves": [dict(r) for r in rows]}


@router.post("/leaves")
def submit_leave(payload: LeaveCreateRequest):
    conn = get_connection()
    cur = conn.execute(
        """
        INSERT INTO leave_requests (student_id, course_id, date_range, reason, sync_status)
        VALUES (?, ?, ?, ?, 'pending')
        """,
        (payload.student_id, payload.course_id, payload.date_range, payload.reason),
    )
    conn.commit()
    leave_id = cur.lastrowid
    conn.close()
    return {"id": leave_id, "message": "Leave request submitted."}


@router.patch("/leaves/{leave_id}")
def decide_leave(leave_id: int, payload: LeaveDecisionRequest):
    if payload.status not in ("approved", "rejected"):
        raise HTTPException(status_code=400, detail="Status must be 'approved' or 'rejected'.")
    conn = get_connection()
    conn.execute(
        "UPDATE leave_requests SET status = ?, sync_status = 'pending' WHERE id = ?",
        (payload.status, leave_id),
    )
    conn.commit()
    conn.close()
    return {"id": leave_id, "status": payload.status}


@router.get("/sync/status")
def get_sync_status():
    conn = get_connection()
    try:
        pending_students = conn.execute("SELECT COUNT(*) FROM students WHERE sync_status = 'pending'").fetchone()[0]
        pending_sessions = conn.execute("SELECT COUNT(*) FROM lecture_sessions WHERE sync_status = 'pending'").fetchone()[0]
        pending_records = conn.execute("SELECT COUNT(*) FROM attendance_records WHERE sync_status = 'pending'").fetchone()[0]
        pending_leaves = conn.execute("SELECT COUNT(*) FROM leave_requests WHERE sync_status = 'pending'").fetchone()[0]
    finally:
        conn.close()

    total_pending = pending_students + pending_sessions + pending_records + pending_leaves
    central_status = check_mysql_connection()
    response = {
        "pending_total": total_pending,
        "breakdown": {
            "students": pending_students,
            "sessions": pending_sessions,
            "attendance_records": pending_records,
            "leave_requests": pending_leaves,
        },
        "central_db_online": central_status["online"],
        "central_db_name": central_status["database"],
    }
    if "error" in central_status:
        response["central_db_error"] = central_status["error"]
    return response


@router.post("/sync/push")
def push_offline_sync():
    result = sync_pending_to_mysql()
    if not result["synced"]:
        status_code = 503 if result["status"] == "offline" else 500
        raise HTTPException(status_code=status_code, detail=result["error"])
    return result