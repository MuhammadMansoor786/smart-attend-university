import sqlite3
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth import create_access_token, require_admin
from app.database import get_connection
from app.seed import hash_password
from app.validation import normalize_roll_number

router = APIRouter(tags=["Users"])


class RegisterStudentRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=8, max_length=256)
    roll_no: str = Field(min_length=1, max_length=30)
    department: str = Field(default="Computer Science", min_length=1, max_length=160)
    semester: str = Field(default="BSCS-7", min_length=1, max_length=80)


class CreateUserRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=8, max_length=256)
    role: Literal["admin", "teacher", "student"]
    department: str = Field(min_length=1, max_length=160)


def normalize_email(email: str) -> str:
    normalized = email.strip().lower()
    if (
        not normalized
        or normalized.count("@") != 1
        or "." not in normalized.rsplit("@", 1)[1]
        or any(character.isspace() for character in normalized)
    ):
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    return normalized


def clean_user_fields(name: str, department: str) -> tuple[str, str]:
    cleaned_name = name.strip()
    cleaned_department = department.strip()
    if not cleaned_name or not cleaned_department:
        raise HTTPException(status_code=400, detail="Name and department are required.")
    return cleaned_name, cleaned_department


def user_response(user: sqlite3.Row) -> dict:
    return {
        "id": user["id"],
        "name": user["name"],
        "email": user["email"],
        "role": user["role"],
        "department": user["department"],
        "created_at": user["created_at"],
    }


@router.post("/auth/register")
def register_student(payload: RegisterStudentRequest):
    name, department = clean_user_fields(payload.name, payload.department)
    email = normalize_email(payload.email)
    roll_no = normalize_roll_number(payload.roll_no)
    semester = payload.semester.strip()
    if not semester:
        raise HTTPException(status_code=400, detail="Semester is required.")

    conn = get_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        if conn.execute("SELECT id FROM users WHERE LOWER(email) = ?", (email,)).fetchone():
            raise HTTPException(status_code=400, detail="An account with this email already exists.")

        student = conn.execute(
            "SELECT id, user_id FROM students WHERE UPPER(TRIM(roll_no)) = ?",
            (roll_no,),
        ).fetchone()
        if student and student["user_id"] is not None:
            raise HTTPException(
                status_code=400,
                detail="This roll number is already linked to a registered account.",
            )

        cursor = conn.execute(
            """
            INSERT INTO users (name, email, password_hash, role, department)
            VALUES (?, ?, ?, 'student', ?)
            """,
            (name, email, hash_password(payload.password), department),
        )
        user_id = cursor.lastrowid

        if student:
            student_id = student["id"]
            conn.execute(
                """
                UPDATE students
                SET user_id = ?, roll_no = ?, name = ?, department = ?, semester = ?,
                    updated_at = CURRENT_TIMESTAMP, sync_status = 'pending'
                WHERE id = ?
                """,
                (user_id, roll_no, name, department, semester, student_id),
            )
        else:
            student_id = conn.execute(
                """
                INSERT INTO students (user_id, roll_no, name, department, semester, sync_status)
                VALUES (?, ?, ?, ?, ?, 'pending')
                """,
                (user_id, roll_no, name, department, semester),
            ).lastrowid

        access_token = create_access_token(conn, user_id)
        conn.commit()
        user = conn.execute(
            """
            SELECT u.id, u.name, u.email, u.role, u.department,
                   s.id AS student_id, s.roll_no, s.semester
            FROM users u
            JOIN students s ON s.user_id = u.id
            WHERE u.id = ?
            """,
            (user_id,),
        ).fetchone()
        response_user = {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"],
            "role": "student",
            "department": user["department"],
            "student_id": user["student_id"],
            "roll_no": user["roll_no"],
            "semester": user["semester"],
        }
        return {"user": response_user, "access_token": access_token}
    except HTTPException:
        conn.rollback()
        raise
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise HTTPException(
            status_code=400,
            detail="An account or roll number already exists.",
        ) from exc
    finally:
        conn.close()


@router.get("/users")
def list_users(_admin: dict = Depends(require_admin)):
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT id, name, email, role, department, created_at
            FROM users
            ORDER BY role ASC, name COLLATE NOCASE ASC
            """
        ).fetchall()
        return {"users": [user_response(row) for row in rows]}
    finally:
        conn.close()


@router.post("/users")
def create_user(payload: CreateUserRequest, _admin: dict = Depends(require_admin)):
    name, department = clean_user_fields(payload.name, payload.department)
    email = normalize_email(payload.email)
    conn = get_connection()
    try:
        if conn.execute("SELECT id FROM users WHERE LOWER(email) = ?", (email,)).fetchone():
            raise HTTPException(status_code=400, detail="An account with this email already exists.")
        cursor = conn.execute(
            """
            INSERT INTO users (name, email, password_hash, role, department)
            VALUES (?, ?, ?, ?, ?)
            """,
            (name, email, hash_password(payload.password), payload.role, department),
        )
        conn.commit()
        user = conn.execute(
            """
            SELECT id, name, email, role, department, created_at
            FROM users WHERE id = ?
            """,
            (cursor.lastrowid,),
        ).fetchone()
        return {"user": user_response(user)}
    except HTTPException:
        conn.rollback()
        raise
    except sqlite3.IntegrityError as exc:
        conn.rollback()
        raise HTTPException(
            status_code=400,
            detail="An account with this email already exists.",
        ) from exc
    finally:
        conn.close()


@router.delete("/users/{user_id}")
def delete_user(user_id: int, admin: dict = Depends(require_admin)):
    if int(admin["id"]) == user_id:
        raise HTTPException(status_code=400, detail="You cannot delete your own account.")

    conn = get_connection()
    try:
        cursor = conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="User not found.")
        conn.commit()
        return {"message": "User account deleted."}
    except HTTPException:
        conn.rollback()
        raise
    finally:
        conn.close()
