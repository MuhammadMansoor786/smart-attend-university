import re

from fastapi import HTTPException


def normalize_roll_number(roll_no: str) -> str:
    normalized = roll_no.strip().upper()
    if not re.fullmatch(r"[A-Z0-9 /-]{1,30}", normalized):
        raise HTTPException(status_code=400, detail="Enter a valid roll number.")
    return normalized
