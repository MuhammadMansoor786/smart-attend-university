import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pymysql
from fastapi import HTTPException

from app import mysql_sync
from app.routes import attendance


class FakeCursor:
    def __init__(self):
        self.statements = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        return False

    def execute(self, statement, parameters=None):
        self.statements.append((statement, parameters))

    def executemany(self, statement, rows):
        self.statements.append((statement, list(rows)))


class FakeMySQLConnection:
    def __init__(self, fail_commit=False):
        self.cursor_instance = FakeCursor()
        self.fail_commit = fail_commit
        self.did_begin = False
        self.did_commit = False
        self.did_rollback = False
        self.selected_database = None

    def cursor(self):
        return self.cursor_instance

    def select_db(self, database):
        self.selected_database = database

    def begin(self):
        self.did_begin = True

    def commit(self):
        if self.fail_commit:
            raise pymysql.OperationalError(2013, "Commit failed.")
        self.did_commit = True

    def rollback(self):
        self.did_rollback = True

    def close(self):
        pass


class MySQLSyncTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.database_path = Path(self.temp_dir.name) / "offline.db"
        connection = sqlite3.connect(self.database_path)
        connection.executescript(
            """
            CREATE TABLE users (
                id INTEGER PRIMARY KEY,
                name TEXT,
                email TEXT,
                password_hash TEXT,
                role TEXT,
                department TEXT,
                created_at TEXT
            );
            CREATE TABLE courses (
                id INTEGER PRIMARY KEY,
                code TEXT,
                title TEXT,
                department TEXT,
                semester TEXT,
                teacher_id INTEGER,
                min_attendance_pct INTEGER
            );
            CREATE TABLE students (
                id INTEGER PRIMARY KEY,
                user_id INTEGER,
                roll_no TEXT,
                name TEXT,
                department TEXT,
                semester TEXT,
                photo_dir TEXT,
                face_embedding BLOB,
                updated_at TEXT,
                sync_status TEXT
            );
            CREATE TABLE lecture_sessions (
                id INTEGER PRIMARY KEY,
                course_id INTEGER,
                mode TEXT,
                started_at TEXT,
                ended_at TEXT,
                sync_status TEXT
            );
            CREATE TABLE attendance_records (
                id INTEGER PRIMARY KEY,
                session_id INTEGER,
                student_id INTEGER,
                status TEXT,
                confidence_score REAL,
                marked_at TEXT,
                sync_status TEXT
            );
            CREATE TABLE leave_requests (
                id INTEGER PRIMARY KEY,
                student_id INTEGER,
                course_id INTEGER,
                date_range TEXT,
                reason TEXT,
                attachment_path TEXT,
                status TEXT,
                created_at TEXT,
                sync_status TEXT
            );
            INSERT INTO users VALUES
                (1, 'Teacher', 'teacher@example.test', 'hash-1', 'teacher',
                 'Computer Science', '2026-01-01 09:00:00'),
                (2, 'Student', 'student@example.test', 'hash-2', 'student',
                 'Computer Science', '2026-01-01 09:00:00');
            INSERT INTO courses VALUES
                (1, 'CS-401', 'HCI', 'Computer Science', 'BSCS-7', 1, 75);
            INSERT INTO students VALUES
                (1, 2, 'BSCS-001', 'Student', 'Computer Science', 'BSCS-7',
                 'dataset/BSCS-001', X'0102', '2026-01-01 09:00:00', 'pending');
            INSERT INTO lecture_sessions VALUES
                (1, 1, 'manual', '2026-01-01 09:00:00', NULL, 'pending');
            INSERT INTO attendance_records VALUES
                (1, 1, 1, 'present', 91.5, '2026-01-01 09:01:00', 'pending');
            INSERT INTO leave_requests VALUES
                (1, 1, 1, '2026-01-02 to 2026-01-03', 'Reason', NULL,
                 'pending', '2026-01-01 09:02:00', 'pending');
            """
        )
        connection.commit()
        connection.close()

    def tearDown(self):
        self.temp_dir.cleanup()

    def open_local_database(self):
        connection = sqlite3.connect(self.database_path)
        connection.row_factory = sqlite3.Row
        return connection

    def pending_flags(self):
        connection = self.open_local_database()
        try:
            return {
                table: connection.execute(
                    f"SELECT sync_status FROM {table} WHERE id = 1"
                ).fetchone()[0]
                for table in (
                    "students",
                    "lecture_sessions",
                    "attendance_records",
                    "leave_requests",
                )
            }
        finally:
            connection.close()

    def test_upserts_commit_before_local_rows_are_marked_synced(self):
        fake_mysql = FakeMySQLConnection()
        config = {
            "host": "localhost",
            "port": 3306,
            "user": "root",
            "password": "",
            "database": "smart_attend_central",
        }
        with (
            patch.object(mysql_sync, "get_connection", side_effect=self.open_local_database),
            patch.object(mysql_sync, "_mysql_config", return_value=config),
            patch.object(mysql_sync, "_connect", return_value=fake_mysql),
        ):
            result = mysql_sync.sync_pending_to_mysql()

        self.assertTrue(result["synced"])
        self.assertEqual(result["synced_count"], 7)
        self.assertEqual(result["pending_synced"]["attendance_records"], 1)
        self.assertTrue(fake_mysql.did_begin)
        self.assertTrue(fake_mysql.did_commit)
        self.assertEqual(fake_mysql.selected_database, "smart_attend_central")
        self.assertEqual(set(self.pending_flags().values()), {"synced"})
        executed_upserts = [
            statement
            for statement, _ in fake_mysql.cursor_instance.statements
            if statement.lstrip().startswith("INSERT INTO")
        ]
        self.assertEqual(len(executed_upserts), 6)
        student_upsert = next(statement for statement in executed_upserts if "INSERT INTO students" in statement)
        self.assertNotIn("face_embedding", student_upsert)

    def test_mysql_unavailable_keeps_local_rows_pending(self):
        config = {
            "host": "localhost",
            "port": 3306,
            "user": "root",
            "password": "",
            "database": "smart_attend_central",
        }
        with (
            patch.object(mysql_sync, "get_connection", side_effect=self.open_local_database),
            patch.object(mysql_sync, "_mysql_config", return_value=config),
            patch.object(
                mysql_sync,
                "_connect",
                side_effect=pymysql.OperationalError(2003, "XAMPP MySQL is stopped."),
            ),
        ):
            result = mysql_sync.sync_pending_to_mysql()

        self.assertEqual(result["status"], "offline")
        self.assertFalse(result["synced"])
        self.assertEqual(set(self.pending_flags().values()), {"pending"})

    def test_connection_status_reports_stopped_mysql_without_raising(self):
        config = {
            "host": "localhost",
            "port": 3306,
            "user": "root",
            "password": "",
            "database": "smart_attend_central",
        }
        with (
            patch.object(mysql_sync, "_mysql_config", return_value=config),
            patch.object(
                mysql_sync,
                "_connect",
                side_effect=pymysql.OperationalError(2003, "XAMPP MySQL is stopped."),
            ),
        ):
            status = mysql_sync.check_mysql_connection()

        self.assertFalse(status["online"])
        self.assertEqual(status["database"], "smart_attend_central")
        self.assertIn("XAMPP MySQL is stopped.", status["error"])

    def test_sync_routes_expose_central_status_and_return_503_when_offline(self):
        offline = {
            "online": False,
            "database": "smart_attend_central",
            "error": "XAMPP MySQL is stopped.",
        }
        with (
            patch.object(attendance, "get_connection", side_effect=self.open_local_database),
            patch.object(attendance, "check_mysql_connection", return_value=offline),
        ):
            status = attendance.get_sync_status()

        self.assertFalse(status["central_db_online"])
        self.assertEqual(status["central_db_name"], "smart_attend_central")
        self.assertIn("central_db_error", status)

        with patch.object(
            attendance,
            "sync_pending_to_mysql",
            return_value={
                "status": "offline",
                "synced": False,
                "error": "XAMPP MySQL is stopped.",
            },
        ):
            with self.assertRaises(HTTPException) as raised:
                attendance.push_offline_sync()

        self.assertEqual(raised.exception.status_code, 503)

    def test_mysql_commit_failure_does_not_clear_local_pending_flags(self):
        fake_mysql = FakeMySQLConnection(fail_commit=True)
        config = {
            "host": "localhost",
            "port": 3306,
            "user": "root",
            "password": "",
            "database": "smart_attend_central",
        }
        with (
            patch.object(mysql_sync, "get_connection", side_effect=self.open_local_database),
            patch.object(mysql_sync, "_mysql_config", return_value=config),
            patch.object(mysql_sync, "_connect", return_value=fake_mysql),
        ):
            result = mysql_sync.sync_pending_to_mysql()

        self.assertEqual(result["status"], "offline")
        self.assertFalse(result["synced"])
        self.assertTrue(fake_mysql.did_rollback)
        self.assertEqual(set(self.pending_flags().values()), {"pending"})


if __name__ == "__main__":
    unittest.main()
