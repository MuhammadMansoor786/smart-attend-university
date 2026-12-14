import pickle
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
from insightface.app import FaceAnalysis
from insightface.utils.face_align import norm_crop

from app.database import DATASET_DIR, EMBEDDINGS_CACHE_PATH, get_connection

# Cosine similarity thresholds for InsightFace (buffalo_l / ArcFace)
THRESHOLD_CONFIRMED = 0.45
THRESHOLD_UNCERTAIN = 0.32

_face_app: Optional[FaceAnalysis] = None


def get_face_app() -> FaceAnalysis:
    """Lazy-loads InsightFace once and keeps it in memory for fast offline inference."""
    global _face_app
    if _face_app is None:
        _face_app = FaceAnalysis(
            name="buffalo_l",
            providers=["CPUExecutionProvider"],
        )
        # det_size=(1024, 1024) detects smaller faces in back rows of classroom group photos
        _face_app.prepare(ctx_id=-1, det_size=(1024, 1024))
    return _face_app


def _decode_image(image_bytes: bytes) -> np.ndarray:
    arr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Invalid or corrupted image file.")
    return img


def _similarity_to_confidence(similarity: float) -> float:
    """Maps raw ArcFace cosine similarity into an intuitive 0-99.5% display score."""
    if similarity <= 0:
        return 0.0
    return round(min(99.5, max(0.0, 40.0 + similarity * 90.0)), 1)


def _sanitize_name(text: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]+", "_", text.strip())


def load_embeddings_cache() -> Dict[int, Dict[str, Any]]:
    if EMBEDDINGS_CACHE_PATH.exists():
        with open(EMBEDDINGS_CACHE_PATH, "rb") as f:
            data = pickle.load(f)
            if isinstance(data, dict):
                return data
    return rebuild_cache_from_db()


def save_embeddings_cache(cache: Dict[int, Dict[str, Any]]) -> None:
    DATASET_DIR.mkdir(parents=True, exist_ok=True)
    with open(EMBEDDINGS_CACHE_PATH, "wb") as f:
        pickle.dump(cache, f)


def rebuild_cache_from_db() -> Dict[int, Dict[str, Any]]:
    """Rebuilds local embeddings_cache.pkl from SQLite students table if cache is missing."""
    conn = get_connection()
    rows = conn.execute(
        "SELECT id, roll_no, name, department, semester, face_embedding FROM students WHERE face_embedding IS NOT NULL"
    ).fetchall()
    conn.close()

    cache: Dict[int, Dict[str, Any]] = {}
    for row in rows:
        emb = np.frombuffer(row["face_embedding"], dtype=np.float32)
        norm = np.linalg.norm(emb)
        if norm > 0:
            emb = emb / norm
        cache[row["id"]] = {
            "student_id": row["id"],
            "roll_no": row["roll_no"],
            "name": row["name"],
            "department": row["department"],
            "semester": row["semester"],
            "embedding": emb.astype(np.float32),
        }

    save_embeddings_cache(cache)
    return cache


def enroll_student_faces(
    student_id: int,
    roll_no: str,
    name: str,
    department: str,
    semester: str,
    images_bytes: List[bytes],
) -> Tuple[Path, np.ndarray, int]:
    """
    Saves 3-5 angle photos to dataset/<Semester>/<RollNo_Name>/,
    extracts & averages normalized embeddings, and updates SQLite + cache.
    """
    if not images_bytes:
        raise ValueError("At least 1 student photo is required for enrollment.")

    app = get_face_app()
    student_folder = DATASET_DIR / _sanitize_name(semester) / f"{_sanitize_name(roll_no)}_{_sanitize_name(name)}"
    student_folder.mkdir(parents=True, exist_ok=True)

    embeddings: List[np.ndarray] = []
    saved_count = 0

    for idx, img_bytes in enumerate(images_bytes, start=1):
        img = _decode_image(img_bytes)
        faces = app.get(img)
        if not faces:
            continue

        # Pick the largest face in the enrollment frame
        primary_face = max(
            faces,
            key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]),
        )
        emb = primary_face.normed_embedding.astype(np.float32)
        embeddings.append(emb)

        photo_path = student_folder / f"angle_{idx}.jpg"
        cv2.imwrite(str(photo_path), img)
        saved_count += 1

    if not embeddings:
        raise ValueError("No clear face detected in the uploaded photos. Please try better lighting.")

    mean_emb = np.mean(np.stack(embeddings), axis=0)
    mean_emb = (mean_emb / np.linalg.norm(mean_emb)).astype(np.float32)

    # Update SQLite
    conn = get_connection()
    conn.execute(
        """
        UPDATE students
        SET photo_dir = ?, face_embedding = ?, updated_at = CURRENT_TIMESTAMP, sync_status = 'pending'
        WHERE id = ?
        """,
        (str(student_folder), mean_emb.tobytes(), student_id),
    )
    conn.commit()
    conn.close()

    # Update fast pickle cache
    cache = load_embeddings_cache()
    cache[student_id] = {
        "student_id": student_id,
        "roll_no": roll_no,
        "name": name,
        "department": department,
        "semester": semester,
        "embedding": mean_emb,
    }
    save_embeddings_cache(cache)

    return student_folder, mean_emb, saved_count


def _find_best_match(
    query_embedding: np.ndarray,
    candidates: List[Dict[str, Any]],
) -> Tuple[Optional[Dict[str, Any]], float]:
    best_student = None
    best_sim = -1.0

    for cand in candidates:
        sim = float(np.dot(query_embedding, cand["embedding"]))
        if sim > best_sim:
            best_sim = sim
            best_student = cand

    return best_student, best_sim


def analyze_group_photos(
    images_bytes: List[bytes],
    semester: Optional[str] = None,
    department: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Processes 1-3 classroom group photos, filters dataset by class (semester/department),
    deduplicates matched students across angles, and returns Green/Amber/Red boxes.
    """
    app = get_face_app()
    cache = load_embeddings_cache()

    candidates = [
        entry
        for entry in cache.values()
        if (not semester or entry["semester"].lower() == semester.lower())
        and (not department or entry["department"].lower() == department.lower())
    ]

    photo_results: List[Dict[str, Any]] = []
    # Deduplicated confirmed matches keyed by student_id
    confirmed_map: Dict[int, Dict[str, Any]] = {}
    uncertain_list: List[Dict[str, Any]] = []

    for photo_idx, img_bytes in enumerate(images_bytes):
        img = _decode_image(img_bytes)
        img_h, img_w = img.shape[:2]
        faces = app.get(img)

        detections: List[Dict[str, Any]] = []
        for face_idx, face in enumerate(faces):
            x1, y1, x2, y2 = [float(v) for v in face.bbox]
            x1, y1 = max(0.0, x1), max(0.0, y1)
            x2, y2 = min(float(img_w), x2), min(float(img_h), y2)

            bbox_pct = {
                "x": round((x1 / img_w) * 100, 2),
                "y": round((y1 / img_h) * 100, 2),
                "width": round(((x2 - x1) / img_w) * 100, 2),
                "height": round(((y2 - y1) / img_h) * 100, 2),
            }

            emb = face.normed_embedding.astype(np.float32)
            best_match, best_sim = _find_best_match(emb, candidates)
            confidence = _similarity_to_confidence(best_sim)

            if best_match and best_sim >= THRESHOLD_CONFIRMED:
                status = "confirmed"  # Green box
                sid = best_match["student_id"]
                if sid not in confirmed_map or confidence > confirmed_map[sid]["confidence_score"]:
                    confirmed_map[sid] = {
                        "student_id": sid,
                        "roll_no": best_match["roll_no"],
                        "name": best_match["name"],
                        "confidence_score": confidence,
                        "similarity": round(best_sim, 4),
                    }
            elif best_match and best_sim >= THRESHOLD_UNCERTAIN:
                status = "uncertain"  # Amber box
                uncertain_list.append(
                    {
                        "photo_index": photo_idx,
                        "face_id": f"p{photo_idx}_f{face_idx}",
                        "suggested_student_id": best_match["student_id"],
                        "suggested_roll_no": best_match["roll_no"],
                        "suggested_name": best_match["name"],
                        "confidence_score": confidence,
                    }
                )
            else:
                status = "unknown"  # Red box

            detections.append(
                {
                    "face_id": f"p{photo_idx}_f{face_idx}",
                    "status": status,
                    "bbox_pct": bbox_pct,
                    "student_id": best_match["student_id"] if (best_match and status != "unknown") else None,
                    "roll_no": best_match["roll_no"] if (best_match and status != "unknown") else None,
                    "name": best_match["name"] if (best_match and status != "unknown") else "Unknown Face",
                    "confidence_score": confidence if status != "unknown" else 0.0,
                }
            )

        photo_results.append(
            {
                "photo_index": photo_idx,
                "image_width": img_w,
                "image_height": img_h,
                "faces_detected": len(detections),
                "detections": detections,
            }
        )

    return {
        "photos": photo_results,
        "confirmed_students": list(confirmed_map.values()),
        "uncertain_faces": uncertain_list,
        "total_faces_detected": sum(p["faces_detected"] for p in photo_results),
        "total_confirmed": len(confirmed_map),
    }


def match_kiosk_frame(
    image_bytes: bytes,
    semester: Optional[str] = None,
    department: Optional[str] = None,
) -> Dict[str, Any]:
    """Single-frame verification for Live Kiosk webcam mode."""
    app = get_face_app()
    cache = load_embeddings_cache()

    candidates = [
        entry
        for entry in cache.values()
        if (not semester or entry["semester"].lower() == semester.lower())
        and (not department or entry["department"].lower() == department.lower())
    ]

    img = _decode_image(image_bytes)
    faces = app.get(img)
    if not faces:
        return {"matched": False, "status": "no_face", "message": "No face detected in frame."}

    primary_face = max(
        faces,
        key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]),
    )
    emb = primary_face.normed_embedding.astype(np.float32)
    best_match, best_sim = _find_best_match(emb, candidates)
    confidence = _similarity_to_confidence(best_sim)

    if best_match and best_sim >= THRESHOLD_CONFIRMED:
        return {
            "matched": True,
            "status": "confirmed",
            "student_id": best_match["student_id"],
            "roll_no": best_match["roll_no"],
            "name": best_match["name"],
            "confidence_score": confidence,
        }

    return {
        "matched": False,
        "status": "unknown",
        "confidence_score": confidence,
        "message": "Face not recognized in enrolled class dataset.",
    }


def _eye_aspect_ratio(landmarks: Any, indices: Tuple[int, ...]) -> Optional[float]:
    points = np.asarray(landmarks, dtype=np.float32)
    if points.ndim != 2 or points.shape[0] < 48 or points.shape[1] < 2:
        return None

    eye = points[list(indices), :3]
    horizontal = float(np.linalg.norm(eye[0] - eye[3]))
    if horizontal <= 1e-6:
        return None
    vertical = float(np.linalg.norm(eye[1] - eye[5]) + np.linalg.norm(eye[2] - eye[4]))
    return vertical / (2.0 * horizontal)


def _aligned_face_chip(image: np.ndarray, face: Any) -> np.ndarray:
    keypoints = getattr(face, "kps", None)
    if keypoints is not None:
        points = np.asarray(keypoints, dtype=np.float32)
        if points.shape == (5, 2):
            return norm_crop(image, points, image_size=112)

    x1, y1, x2, y2 = [int(value) for value in face.bbox]
    height, width = image.shape[:2]
    x1, x2 = max(0, x1), min(width, x2)
    y1, y2 = max(0, y1), min(height, y2)
    crop = image[y1:y2, x1:x2]
    if crop.size == 0:
        raise ValueError("A detected face has an invalid bounding box.")
    return cv2.resize(crop, (112, 112), interpolation=cv2.INTER_AREA)


def verify_kiosk_liveness(
    frames_bytes: List[bytes],
    semester: Optional[str] = None,
    department: Optional[str] = None,
) -> Dict[str, Any]:
    """Verify live movement across a short webcam burst and match it to the class roster."""
    details: Dict[str, Any] = {
        "pose_delta": 0.0,
        "ear_delta": 0.0,
        "yaw_delta": 0.0,
        "pitch_delta": 0.0,
        "min_ear": None,
        "mean_pixel_diffs": [],
        "frames_static": True,
    }

    if not 3 <= len(frames_bytes) <= 5:
        return {
            "matched": False,
            "liveness_passed": False,
            "status": "spoof_suspected",
            "student_id": None,
            "roll_no": None,
            "name": None,
            "confidence_score": 0.0,
            "liveness_details": details,
            "message": "Liveness verification requires 3 to 5 sequential frames.",
        }

    app = get_face_app()
    cache = load_embeddings_cache()
    candidates = [
        entry
        for entry in cache.values()
        if (not semester or entry["semester"].lower() == semester.lower())
        and (not department or entry["department"].lower() == department.lower())
    ]

    primary_embeddings: List[np.ndarray] = []
    aligned_frames: List[np.ndarray] = []
    yaw_values: List[float] = []
    pitch_values: List[float] = []
    ear_values: List[float] = []
    detected_face_matches: List[Optional[int]] = []

    for frame_bytes in frames_bytes:
        image = _decode_image(frame_bytes)
        faces = app.get(image)
        if not faces:
            return {
                "matched": False,
                "liveness_passed": False,
                "status": "no_face",
                "student_id": None,
                "roll_no": None,
                "name": None,
                "confidence_score": 0.0,
                "liveness_details": details,
                "message": "A face must remain in view throughout the liveness check.",
            }

        primary_face = max(
            faces,
            key=lambda face: (face.bbox[2] - face.bbox[0]) * (face.bbox[3] - face.bbox[1]),
        )
        aligned_frames.append(_aligned_face_chip(image, primary_face))

        for face in faces:
            embedding = np.asarray(face.normed_embedding, dtype=np.float32).reshape(-1)
            detected_match, similarity = _find_best_match(embedding, candidates)
            detected_face_matches.append(
                int(detected_match["student_id"])
                if detected_match and similarity >= THRESHOLD_CONFIRMED
                else None
            )

        primary_embedding = np.asarray(primary_face.normed_embedding, dtype=np.float32).reshape(-1)
        primary_embeddings.append(primary_embedding)

        pose = np.asarray(getattr(primary_face, "pose", []), dtype=np.float32).reshape(-1)
        if pose.size >= 2 and np.isfinite(pose[:2]).all():
            yaw_values.append(float(pose[0]))
            pitch_values.append(float(pose[1]))

        landmarks = getattr(primary_face, "landmark_3d_68", None)
        if landmarks is not None:
            left_ear = _eye_aspect_ratio(landmarks, (36, 37, 38, 39, 40, 41))
            right_ear = _eye_aspect_ratio(landmarks, (42, 43, 44, 45, 46, 47))
            if left_ear is not None and right_ear is not None:
                ear_values.append((left_ear + right_ear) / 2.0)

    pixel_diffs = [
        float(
            np.mean(
                cv2.absdiff(
                    cv2.cvtColor(previous, cv2.COLOR_BGR2GRAY),
                    cv2.cvtColor(current, cv2.COLOR_BGR2GRAY),
                )
            )
        )
        for previous, current in zip(aligned_frames, aligned_frames[1:])
    ]
    frames_static = not pixel_diffs or max(pixel_diffs) < 1.5
    yaw_delta = max(yaw_values) - min(yaw_values) if yaw_values else 0.0
    pitch_delta = max(pitch_values) - min(pitch_values) if pitch_values else 0.0
    pose_delta = max(yaw_delta, pitch_delta)
    ear_delta = max(ear_values) - min(ear_values) if ear_values else 0.0
    min_ear = min(ear_values) if ear_values else None
    clear_blink = ear_delta >= 0.05 and min_ear is not None and min_ear <= 0.22
    liveness_passed = not frames_static and (pose_delta >= 7.0 or clear_blink)
    details = {
        "pose_delta": round(pose_delta, 2),
        "ear_delta": round(ear_delta, 4),
        "yaw_delta": round(yaw_delta, 2),
        "pitch_delta": round(pitch_delta, 2),
        "min_ear": round(min_ear, 4) if min_ear is not None else None,
        "mean_pixel_diffs": [round(value, 3) for value in pixel_diffs],
        "frames_static": frames_static,
    }

    average_embedding = np.mean(np.stack(primary_embeddings), axis=0)
    embedding_norm = float(np.linalg.norm(average_embedding))
    if embedding_norm > 0:
        average_embedding = (average_embedding / embedding_norm).astype(np.float32)
        best_match, best_similarity = _find_best_match(average_embedding, candidates)
    else:
        best_match, best_similarity = None, -1.0

    identity_ids = {student_id for student_id in detected_face_matches if student_id is not None}
    every_face_matched = bool(detected_face_matches) and all(
        student_id is not None for student_id in detected_face_matches
    )
    one_identity_across_burst = every_face_matched and len(identity_ids) == 1
    matched = bool(
        best_match
        and best_similarity >= THRESHOLD_CONFIRMED
        and one_identity_across_burst
        and int(best_match["student_id"]) in identity_ids
    )
    status = (
        "spoof_suspected"
        if not liveness_passed
        else "confirmed" if matched else "unknown"
    )

    if not liveness_passed:
        message = "Anti-proxy check failed: no clear head movement or eye blink was detected."
    elif not matched:
        message = "Liveness passed, but the face did not consistently match an enrolled student."
    else:
        message = "Liveness and face match verified."

    return {
        "matched": matched,
        "liveness_passed": liveness_passed,
        "status": status,
        "student_id": best_match["student_id"] if matched and best_match else None,
        "roll_no": best_match["roll_no"] if matched and best_match else None,
        "name": best_match["name"] if matched and best_match else None,
        "confidence_score": _similarity_to_confidence(best_similarity) if best_match else 0.0,
        "liveness_details": details,
        "message": message,
    }