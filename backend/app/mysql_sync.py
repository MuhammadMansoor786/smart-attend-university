import os
import re
import sqlite3
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Sequence

import pymysql

from app.database import get_connection


MYSQL_CONNECT_TIMEOUT_SECONDS = 2
_DATABASE_NAME_PATTERN = re.compile(r"^[A-Za-z0-9_$-]+$")


def _mysql_config() -> Dict[str, Any]:
    return {
        "host": os.getenv("MYSQL_HOST", "localhost").strip() or "localhost",
        "port": int(os.getenv("MYSQL_PORT", "3306")),
        "user": os.getenv("MYSQL_USER", "root"),
        "password": os.getenv("MYSQL_PASSWORD", ""),
        "database": os.getenv("MYSQL_DATABASE", "smart_attend_central").strip()
        or "smart_attend_central",
    }


def _connect(config: Dict[str, Any]) -> pymysql.connections.Connection:
    return pymysql.connect(
        host=config["host"],
        port=config["port"],
        user=config["user"],
        password=config["password"],
        connect_timeout=MYSQL_CONNECT_TIMEOUT_SECONDS,
        read_timeout=MYSQL_CONNECT_TIMEOUT_SECONDS,
        write_timeout=MYSQL_CONNECT_TIMEOUT_SECONDS,
        charset="utf8mb4",
        autocommit=False,
    )


def _database_identifier(database: str) -> str:
    if not _DATABASE_NAME_PATTERN.fullmatch(database):
        raise ValueError(
            "MYSQL_DATABASE must contain only letters, numbers, underscores, dollar signs, or hyphens."
        )
    return f"`{database}`"


def _as_mysql_datetime(value: Any) -> Optional[datetime]:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.replace(tzinfo=None)
    parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return parsed.replace(tzinfo=None)


def check_mysql_connection() -> Dict[str, Any]:
    try:
        config = _mysql_config()
        _database_identifier(config["database"])
        connection = _connect(config)
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
        finally:
            connection.close()
        return {"online": True, "database": config["database"]}
    except (pymysql.MySQLError, OSError, ValueError) as exc:
        database = os.getenv("MYSQL_DATABASE", "smart_attend_central").strip()
        return {
            "online": False,
            "database": database or "smart_attend_central",
            "error": str(exc),
        }


def ensure_central_schema(conn: pymysql.connections.Connection) -> None:
    config = _mysql_config()
    database = _database_identifier(config["database"])
    statements = [
        """
        CREATE TABLE IF NOT EXISTS users (
            local_id BIGINT NOT NULL PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            email VARCHAR(320) NOT NULL,
            password_hash VARCHAR(255) NOT NULL,
            `role` VARCHAR(32) NOT NULL,
            department VARCHAR(255),
            created_at DATETIME,
            UNIQUE KEY uq_central_users_email (email)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """,
        """
        CREATE TABLE IF NOT EXISTS students (
            local_id BIGINT NOT NULL PRIMARY KEY,
            user_local_id BIGINT NULL,
            roll_no VARCHAR(30) NOT NULL,
            name VARCHAR(255) NOT NULL,
            department VARCHAR(255) NOT NULL,
            semester VARCHAR(64) NOT NULL,
            photo_dir VARCHAR(1024),
            updated_at DATETIME,
            UNIQUE KEY uq_central_students_roll_no (roll_no),
            CONSTRAINT fk_central_students_user
                FOREIGN KEY (user_local_id) REFERENCES users(local_id)
                ON UPDATE CASCADE ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """,
        """
        CREATE TABLE IF NOT EXISTS courses (
            local_id BIGINT NOT NULL PRIMARY KEY,
            code VARCHAR(64) NOT NULL,
            title VARCHAR(255) NOT NULL,
            department VARCHAR(255) NOT NULL,
            semester VARCHAR(64) NOT NULL,
            teacher_local_id BIGINT NULL,
            min_attendance_pct INT NOT NULL DEFAULT 75,
            UNIQUE KEY uq_central_courses_code (code),
            CONSTRAINT fk_central_courses_teacher
                FOREIGN KEY (teacher_local_id) REFERENCES users(local_id)
                ON UPDATE CASCADE ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """,
        """
        CREATE TABLE IF NOT EXISTS lecture_sessions (
            local_id BIGINT NOT NULL PRIMARY KEY,
            course_local_id BIGINT NOT NULL,
            `mode` VARCHAR(32) NOT NULL,
            started_at DATETIME,
            ended_at DATETIME,
            CONSTRAINT fk_central_sessions_course
                FOREIGN KEY (course_local_id) REFERENCES courses(local_id)
                ON UPDATE CASCADE ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """,
        """
        CREATE TABLE IF NOT EXISTS attendance_records (
            local_id BIGINT NOT NULL PRIMARY KEY,
            session_local_id BIGINT NOT NULL,
            student_roll_no VARCHAR(30) NOT NULL,
            status VARCHAR(32) NOT NULL,
            confidence_score DOUBLE NOT NULL DEFAULT 0,
            marked_at DATETIME,
            UNIQUE KEY uq_central_attendance_session_student (session_local_id, student_roll_no),
            CONSTRAINT fk_central_attendance_session
                FOREIGN KEY (session_local_id) REFERENCES lecture_sessions(local_id)
                ON UPDATE CASCADE ON DELETE CASCADE,
            CONSTRAINT fk_central_attendance_student
                FOREIGN KEY (student_roll_no) REFERENCES students(roll_no)
                ON UPDATE CASCADE ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """,
        """
        CREATE TABLE IF NOT EXISTS leave_requests (
            local_id BIGINT NOT NULL PRIMARY KEY,
            student_roll_no VARCHAR(30) NOT NULL,
            course_code VARCHAR(64) NOT NULL,
            date_range VARCHAR(255) NOT NULL,
            reason TEXT NOT NULL,
            attachment_path VARCHAR(1024),
            status VARCHAR(32) NOT NULL DEFAULT 'pending',
            created_at DATETIME,
            CONSTRAINT fk_central_leaves_student
                FOREIGN KEY (student_roll_no) REFERENCES students(roll_no)
                ON UPDATE CASCADE ON DELETE CASCADE,
            CONSTRAINT fk_central_leaves_course
                FOREIGN KEY (course_code) REFERENCES courses(code)
                ON UPDATE CASCADE ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """,
    ]

    with conn.cursor() as cursor:
        cursor.execute(f"CREATE DATABASE IF NOT EXISTS {database} CHARACTER SET utf8mb4")
        conn.select_db(config["database"])
        for statement in statements:
            cursor.execute(statement)


def _execute_upserts(
    cursor: Any,
    statement: str,
    rows: Iterable[Sequence[Any]],
) -> None:
    values = list(rows)
    if values:
        cursor.executemany(statement, values)


def _mark_local_rows_synced(rows_by_table: Dict[str, List[int]]) -> None:
    if not any(rows_by_table.values()):
        return
    connection = get_connection()
    try:
        for table, row_ids in rows_by_table.items():
            for offset in range(0, len(row_ids), 500):
                batch = row_ids[offset : offset + 500]
                placeholders = ",".join("?" for _ in batch)
                connection.execute(
                    f"UPDATE {table} SET sync_status = 'synced' "
                    f"WHERE sync_status = 'pending' AND id IN ({placeholders})",
                    batch,
                )
        connection.commit()
    except sqlite3.Error:
        connection.rollback()
        raise
    finally:
        connection.close()


def sync_pending_to_mysql() -> Dict[str, Any]:
    local = get_connection()
    try:
        users = [dict(row) for row in local.execute("SELECT * FROM users").fetchall()]
        courses = [dict(row) for row in local.execute("SELECT * FROM courses").fetchall()]
        students = [
            dict(row)
            for row in local.execute(
                """
                SELECT id, user_id, roll_no, name, department, semester, photo_dir, updated_at
                FROM students
                """
            ).fetchall()
        ]
        sessions = [
            dict(row)
            for row in local.execute("SELECT * FROM lecture_sessions").fetchall()
        ]
        pending_student_ids = [
            row["id"]
            for row in local.execute(
                "SELECT id FROM students WHERE sync_status = 'pending'"
            ).fetchall()
        ]
        pending_session_ids = [
            row["id"]
            for row in local.execute(
                "SELECT id FROM lecture_sessions WHERE sync_status = 'pending'"
            ).fetchall()
        ]
        pending_attendance = [
            dict(row)
            for row in local.execute(
                "SELECT id, session_id, student_id, status, confidence_score, marked_at "
                "FROM attendance_records WHERE sync_status = 'pending'"
            ).fetchall()
        ]
        pending_leave_requests = [
            dict(row)
            for row in local.execute(
                "SELECT id, student_id, course_id, date_range, reason, attachment_path, "
                "status, created_at FROM leave_requests WHERE sync_status = 'pending'"
            ).fetchall()
        ]
        student_roll_by_id = {row["id"]: row["roll_no"] for row in students}
        course_code_by_id = {row["id"]: row["code"] for row in courses}
        pending_counts = {
            "students": len(pending_student_ids),
            "sessions": len(pending_session_ids),
            "attendance_records": len(pending_attendance),
            "leave_requests": len(pending_leave_requests),
        }
        upsert_counts = {
            "users": len(users),
            "courses": len(courses),
            "students": len(students),
            "sessions": len(sessions),
            "attendance_records": len(pending_attendance),
            "leave_requests": len(pending_leave_requests),
        }
    finally:
        local.close()

    config: Dict[str, Any]
    try:
        config = _mysql_config()
        _database_identifier(config["database"])
        central = _connect(config)
    except (pymysql.MySQLError, OSError, ValueError) as exc:
        return {
            "status": "offline",
            "synced": False,
            "synced_count": 0,
            "database": os.getenv("MYSQL_DATABASE", "smart_attend_central").strip()
            or "smart_attend_central",
            "error": str(exc),
        }

    committed = False
    try:
        ensure_central_schema(central)
        central.begin()
        with central.cursor() as cursor:
            _execute_upserts(
                cursor,
                """
                INSERT INTO users
                    (local_id, name, email, password_hash, `role`, department, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE local_id=VALUES(local_id), name=VALUES(name),
                    password_hash=VALUES(password_hash),
                    `role`=VALUES(`role`), department=VALUES(department), created_at=VALUES(created_at)
                """,
                [
                    (
                        row["id"],
                        row["name"],
                        row["email"],
                        row["password_hash"],
                        row["role"],
                        row["department"],
                        _as_mysql_datetime(row["created_at"]),
                    )
                    for row in users
                ],
            )
            _execute_upserts(
                cursor,
                """
                INSERT INTO courses
                    (local_id, code, title, department, semester, teacher_local_id, min_attendance_pct)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE local_id=VALUES(local_id), code=VALUES(code), title=VALUES(title),
                    department=VALUES(department), semester=VALUES(semester),
                    teacher_local_id=VALUES(teacher_local_id),
                    min_attendance_pct=VALUES(min_attendance_pct)
                """,
                [
                    (
                        row["id"],
                        row["code"],
                        row["title"],
                        row["department"],
                        row["semester"],
                        row["teacher_id"],
                        row["min_attendance_pct"],
                    )
                    for row in courses
                ],
            )
            _execute_upserts(
                cursor,
                """
                INSERT INTO students
                    (local_id, user_local_id, roll_no, name, department, semester, photo_dir, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE local_id=VALUES(local_id), user_local_id=VALUES(user_local_id),
                    name=VALUES(name), department=VALUES(department), semester=VALUES(semester),
                    photo_dir=VALUES(photo_dir), updated_at=VALUES(updated_at)
                """,
                [
                    (
                        row["id"],
                        row["user_id"],
                        row["roll_no"],
                        row["name"],
                        row["department"],
                        row["semester"],
                        row["photo_dir"],
                        _as_mysql_datetime(row["updated_at"]),
                    )
                    for row in students
                ],
            )
            _execute_upserts(
                cursor,
                """
                INSERT INTO lecture_sessions
                    (local_id, course_local_id, `mode`, started_at, ended_at)
                VALUES (%s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE course_local_id=VALUES(course_local_id),
                    `mode`=VALUES(`mode`), started_at=VALUES(started_at), ended_at=VALUES(ended_at)
                """,
                [
                    (
                        row["id"],
                        row["course_id"],
                        row["mode"],
                        _as_mysql_datetime(row["started_at"]),
                        _as_mysql_datetime(row["ended_at"]),
                    )
                    for row in sessions
                ],
            )
            _execute_upserts(
                cursor,
                """
                INSERT INTO attendance_records
                    (local_id, session_local_id, student_roll_no, status, confidence_score, marked_at)
                VALUES (%s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE local_id=VALUES(local_id),
                    session_local_id=VALUES(session_local_id),
                    student_roll_no=VALUES(student_roll_no), status=VALUES(status),
                    confidence_score=VALUES(confidence_score), marked_at=VALUES(marked_at)
                """,
                [
                    (
                        row["id"],
                        row["session_id"],
                        student_roll_by_id[row["student_id"]],
                        row["status"],
                        row["confidence_score"],
                        _as_mysql_datetime(row["marked_at"]),
                    )
                    for row in pending_attendance
                ],
            )
            _execute_upserts(
                cursor,
                """
                INSERT INTO leave_requests
                    (local_id, student_roll_no, course_code, date_range, reason,
                     attachment_path, status, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE student_roll_no=VALUES(student_roll_no),
                    course_code=VALUES(course_code), date_range=VALUES(date_range),
                    reason=VALUES(reason), attachment_path=VALUES(attachment_path),
                    status=VALUES(status), created_at=VALUES(created_at)
                """,
                [
                    (
                        row["id"],
                        student_roll_by_id[row["student_id"]],
                        course_code_by_id[row["course_id"]],
                        row["date_range"],
                        row["reason"],
                        row["attachment_path"],
                        row["status"],
                        _as_mysql_datetime(row["created_at"]),
                    )
                    for row in pending_leave_requests
                ],
            )
        central.commit()
        committed = True

        _mark_local_rows_synced(
            {
                "students": pending_student_ids,
                "lecture_sessions": pending_session_ids,
                "attendance_records": [row["id"] for row in pending_attendance],
                "leave_requests": [row["id"] for row in pending_leave_requests],
            }
        )

        synced_count = sum(upsert_counts.values())
        return {
            "status": "synced",
            "synced": True,
            "synced_count": synced_count,
            "breakdown": upsert_counts,
            "pending_synced": pending_counts,
            "database": config["database"],
            "synced_at": datetime.now(timezone.utc).isoformat(),
            "message": f"Synced {synced_count} records to Central MySQL.",
        }
    except Exception as exc:
        rollback_error = None
        if not committed:
            try:
                central.rollback()
            except (pymysql.MySQLError, OSError) as rollback_exc:
                rollback_error = str(rollback_exc)
        offline = isinstance(exc, (pymysql.MySQLError, OSError))
        error = str(exc)
        if rollback_error:
            error = f"{error}; rollback also failed: {rollback_error}"
        if committed:
            error = (
                "Central MySQL committed, but SQLite pending flags could not be updated: "
                f"{error}"
            )
        return {
            "status": "offline" if offline else "error",
            "synced": False,
            "synced_count": 0,
            "database": config["database"],
            "error": error,
        }
    finally:
        central.close()
