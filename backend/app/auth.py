import hashlib
import secrets
import time
from typing import Optional

from fastapi import Depends, Header, HTTPException

from app.database import get_connection

SESSION_TTL_SECONDS = 12 * 60 * 60


def create_access_token(conn, user_id: int) -> str:
    now = int(time.time())
    conn.execute("DELETE FROM auth_sessions WHERE expires_at <= ?", (now,))
    token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    conn.execute(
        "INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
        (token_hash, user_id, now + SESSION_TTL_SECONDS),
    )
    return token


def get_current_user(authorization: Optional[str] = Header(None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="A valid bearer token is required.")

    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(status_code=401, detail="A valid bearer token is required.")
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()

    conn = get_connection()
    try:
        user = conn.execute(
            """
            SELECT u.id, u.name, u.email, u.role, u.department
            FROM auth_sessions auth
            JOIN users u ON u.id = auth.user_id
            WHERE auth.token_hash = ? AND auth.expires_at > ?
            """,
            (token_hash, int(time.time())),
        ).fetchone()
    finally:
        conn.close()

    if not user:
        raise HTTPException(status_code=401, detail="Session is invalid or expired.")
    return dict(user)


def require_admin(user: dict = Depends(get_current_user)) -> dict:
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Administrator access is required.")
    return user
