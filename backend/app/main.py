from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.auth import create_access_token
from app.database import get_connection, init_db
from app.routes import attendance, students, users
from app.seed import hash_password, seed_demo_data

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

app = FastAPI(
    title="SmartAttend University — Offline-First AI Attendance API",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class LoginRequest(BaseModel):
    email: str
    password: str


@app.on_event("startup")
def on_startup():
    init_db()
    seed_demo_data()


@app.get("/health")
def health_check():
    return {"status": "ok", "mode": "offline_first_ready"}


@app.post("/auth/login")
def login(payload: LoginRequest):
    conn = get_connection()
    try:
        user = conn.execute(
        """
        SELECT u.id, u.name, u.email, u.password_hash, u.role, u.department,
               s.id AS student_id, s.roll_no, s.semester AS student_semester
        FROM users u
        LEFT JOIN students s ON s.user_id = u.id
        WHERE u.email = ?
        """,
            (payload.email.strip().lower(),),
        ).fetchone()

        if not user or user["password_hash"] != hash_password(payload.password):
            raise HTTPException(status_code=401, detail="Invalid email or password.")

        access_token = create_access_token(conn, user["id"])
        conn.commit()
        response_user = {
            "id": user["id"],
            "name": user["name"],
            "email": user["email"],
            "role": user["role"],
            "department": user["department"],
        }
        if user["role"] == "student":
            response_user.update({
                "student_id": user["student_id"],
                "roll_no": user["roll_no"],
                "semester": user["student_semester"],
            })
        return {"user": response_user, "access_token": access_token}
    except HTTPException:
        conn.rollback()
        raise
    finally:
        conn.close()


app.include_router(students.router)
app.include_router(attendance.router)
app.include_router(users.router)