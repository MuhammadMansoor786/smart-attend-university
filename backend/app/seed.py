import hashlib
import sqlite3
from app.database import get_connection


ADMIN_EMAIL = "admin@smartattend.edu"
ADMIN_PASSWORD = "admin123"
TEACHER_EMAIL = "teacher@smartattend.edu"
TEACHER_PASSWORD = "teacher123"

COURSES = (
    ("CS-401", "HCI (Human and Computer Interaction)"),
    ("CS-402", "Compiler Construction"),
    ("CS-403", "Web Engineering"),
    ("CS-404", "IoT (Internet of Things)"),
    ("CS-405", "Information Security"),
)

LEGACY_COURSE_CODES = ("CS-301", "CS-305", "CS-309")
LEGACY_CLEANUP_MIGRATION = "remove_legacy_bscs5_curriculum_v1"


def hash_password(password: str) -> str:
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def _ensure_account(
    cursor: sqlite3.Cursor,
    name: str,
    email: str,
    password: str,
    role: str,
    department: str,
) -> int:
    existing = cursor.execute(
        "SELECT id FROM users WHERE email = ?",
        (email,),
    ).fetchone()
    if existing:
        cursor.execute(
            """
            UPDATE users
            SET name = ?, password_hash = ?, role = ?, department = ?
            WHERE id = ?
            """,
            (name, hash_password(password), role, department, existing["id"]),
        )
        return int(existing["id"])

    if role == "admin":
        legacy_admin = cursor.execute(
            "SELECT id FROM users WHERE email = 'admin@college.edu.pk' AND role = 'admin'"
        ).fetchone()
        if legacy_admin:
            cursor.execute(
                """
                UPDATE users
                SET name = ?, email = ?, password_hash = ?, department = ?
                WHERE id = ?
                """,
                (name, email, hash_password(password), department, legacy_admin["id"]),
            )
            return int(legacy_admin["id"])

    result = cursor.execute(
        """
        INSERT INTO users (name, email, password_hash, role, department)
        VALUES (?, ?, ?, ?, ?)
        """,
        (name, email, hash_password(password), role, department),
    )
    return int(result.lastrowid)


def seed_demo_data() -> None:
    """Seed the two operator accounts and the official seventh-semester curriculum."""
    conn = get_connection()
    try:
        cursor = conn.cursor()
        _ensure_account(
            cursor,
            "SmartAttend Admin",
            ADMIN_EMAIL,
            ADMIN_PASSWORD,
            "admin",
            "Administration",
        )
        teacher_id = _ensure_account(
            cursor,
            "Computer Science Teacher",
            TEACHER_EMAIL,
            TEACHER_PASSWORD,
            "teacher",
            "Computer Science",
        )

        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS app_migrations (
                name TEXT PRIMARY KEY,
                applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        migration = cursor.execute(
            "SELECT name FROM app_migrations WHERE name = ?",
            (LEGACY_CLEANUP_MIGRATION,),
        ).fetchone()
        if not migration:
            legacy_placeholders = ", ".join("?" for _ in LEGACY_COURSE_CODES)
            cursor.execute(
                f"""
                DELETE FROM courses
                WHERE LOWER(semester) = 'bscs-5'
                   OR code IN ({legacy_placeholders})
                """,
                LEGACY_COURSE_CODES,
            )
            cursor.execute(
                "INSERT INTO app_migrations (name) VALUES (?)",
                (LEGACY_CLEANUP_MIGRATION,),
            )

        for code, title in COURSES:
            cursor.execute(
                """
                INSERT INTO courses (
                    code, title, department, semester, teacher_id, min_attendance_pct
                )
                VALUES (?, ?, 'Computer Science', 'BSCS-7', ?, 75)
                ON CONFLICT(code) DO UPDATE SET
                    title = excluded.title,
                    department = excluded.department,
                    semester = excluded.semester,
                    teacher_id = excluded.teacher_id,
                    min_attendance_pct = excluded.min_attendance_pct
                """,
                (code, title, teacher_id),
            )

        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
