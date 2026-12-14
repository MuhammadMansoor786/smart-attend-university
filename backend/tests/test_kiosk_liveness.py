import asyncio
import sqlite3
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import cv2
import numpy as np
from fastapi import UploadFile

from app import ai_engine
from app.routes import attendance


class KioskLivenessTests(unittest.TestCase):
    def make_frame(self, intensity: int) -> bytes:
        image = np.full((64, 64, 3), intensity, dtype=np.uint8)
        encoded, frame = cv2.imencode(".jpg", image)
        self.assertTrue(encoded)
        return frame.tobytes()

    def test_requires_movement_and_matches_one_identity_across_frames(self) -> None:
        class FakeFaceApp:
            include_unmatched_face = False

            def get(self, image):
                faces = [
                    SimpleNamespace(
                        bbox=np.array([8, 8, 56, 56], dtype=np.float32),
                        kps=None,
                        pose=np.array([float(image.mean()) / 10.0, 0.0, 0.0]),
                        normed_embedding=np.array([1.0, 0.0], dtype=np.float32),
                        landmark_3d_68=None,
                    )
                ]
                if self.include_unmatched_face and image.mean() > 60:
                    faces.append(
                        SimpleNamespace(
                            bbox=np.array([8, 8, 30, 30], dtype=np.float32),
                            kps=None,
                            pose=np.array([float(image.mean()) / 10.0, 0.0, 0.0]),
                            normed_embedding=np.array([0.0, 1.0], dtype=np.float32),
                            landmark_3d_68=None,
                        )
                    )
                return faces

        candidates = {
            1: {
                "student_id": 1,
                "roll_no": "BSCS-001",
                "name": "Student",
                "department": "Computer Science",
                "semester": "BSCS-7",
                "embedding": np.array([1.0, 0.0], dtype=np.float32),
            }
        }
        fake_app = FakeFaceApp()
        with (
            patch.object(ai_engine, "get_face_app", return_value=fake_app),
            patch.object(ai_engine, "load_embeddings_cache", return_value=candidates),
        ):
            single = ai_engine.verify_kiosk_liveness(
                [self.make_frame(35)],
                semester="BSCS-7",
                department="Computer Science",
            )
            static = ai_engine.verify_kiosk_liveness(
                [self.make_frame(35)] * 4,
                semester="BSCS-7",
                department="Computer Science",
            )
            moving = ai_engine.verify_kiosk_liveness(
                [self.make_frame(value) for value in (20, 45, 70, 95)],
                semester="BSCS-7",
                department="Computer Science",
            )
            fake_app.include_unmatched_face = True
            inconsistent = ai_engine.verify_kiosk_liveness(
                [self.make_frame(value) for value in (20, 45, 70, 95)],
                semester="BSCS-7",
                department="Computer Science",
            )

        self.assertEqual(single["status"], "spoof_suspected")
        self.assertFalse(single["liveness_passed"])
        self.assertEqual(static["status"], "spoof_suspected")
        self.assertTrue(static["matched"])
        self.assertFalse(static["liveness_passed"])
        self.assertEqual(moving["status"], "confirmed")
        self.assertTrue(moving["matched"])
        self.assertTrue(moving["liveness_passed"])
        self.assertGreaterEqual(moving["liveness_details"]["pose_delta"], 7.0)
        self.assertFalse(inconsistent["matched"])
        self.assertEqual(inconsistent["status"], "unknown")

    def test_attendance_is_written_only_after_match_and_liveness(self) -> None:
        spoof_result = {
            "matched": True,
            "liveness_passed": False,
            "status": "spoof_suspected",
            "student_id": 8,
            "roll_no": "BSCS-008",
            "name": "Student",
            "confidence_score": 90.0,
            "liveness_details": {"pose_delta": 0.0, "ear_delta": 0.0},
            "message": "Movement was not detected.",
        }
        confirmed_result = {
            **spoof_result,
            "liveness_passed": True,
            "status": "confirmed",
            "message": "Liveness and face match verified.",
        }

        with tempfile.TemporaryDirectory() as directory:
            database_path = Path(directory) / "test.db"
            connection = sqlite3.connect(database_path)
            connection.executescript(
                """
                CREATE TABLE courses (
                    id INTEGER PRIMARY KEY,
                    semester TEXT,
                    department TEXT
                );
                CREATE TABLE lecture_sessions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    course_id INTEGER,
                    mode TEXT,
                    sync_status TEXT
                );
                CREATE TABLE attendance_records (
                    session_id INTEGER,
                    student_id INTEGER,
                    status TEXT,
                    confidence_score REAL,
                    sync_status TEXT,
                    marked_at TEXT DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(session_id, student_id)
                );
                INSERT INTO courses (id, semester, department)
                VALUES (1, 'BSCS-7', 'Computer Science');
                """
            )
            connection.commit()
            connection.close()

            def get_connection():
                conn = sqlite3.connect(database_path)
                conn.row_factory = sqlite3.Row
                return conn

            def uploads(count: int = 4):
                return [
                    UploadFile(filename=f"frame-{index}.jpg", file=BytesIO(b"frame"))
                    for index in range(count)
                ]

            with (
                patch.object(attendance, "get_connection", side_effect=get_connection),
                patch.object(
                    attendance,
                    "verify_kiosk_liveness",
                    side_effect=[spoof_result, confirmed_result],
                ),
            ):
                single_frame = asyncio.run(
                    attendance.kiosk_verify_face(
                        course_id=1,
                        session_id=None,
                        frames=None,
                        photo=uploads(1)[0],
                        liveness_required=True,
                    )
                )
                self.assertEqual(single_frame["status"], "spoof_suspected")
                self.assertFalse(single_frame["liveness_passed"])

                failed = asyncio.run(
                    attendance.kiosk_verify_face(
                        course_id=1,
                        session_id=None,
                        frames=uploads(),
                        photo=None,
                        liveness_required=True,
                    )
                )
                conn = get_connection()
                self.assertEqual(conn.execute("SELECT COUNT(*) FROM lecture_sessions").fetchone()[0], 0)
                self.assertEqual(conn.execute("SELECT COUNT(*) FROM attendance_records").fetchone()[0], 0)
                conn.close()

                succeeded = asyncio.run(
                    attendance.kiosk_verify_face(
                        course_id=1,
                        session_id=None,
                        frames=uploads(),
                        photo=None,
                        liveness_required=True,
                    )
                )

            self.assertEqual(failed["status"], "spoof_suspected")
            self.assertIsNone(failed["session_id"])
            self.assertEqual(succeeded["status"], "confirmed")
            conn = get_connection()
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM lecture_sessions").fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM attendance_records").fetchone()[0], 1)
            conn.close()


if __name__ == "__main__":
    unittest.main()
