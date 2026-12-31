import base64
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import logging
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import smtplib
import threading
from email.message import EmailMessage
from typing import Any, Iterator
from urllib.parse import quote
import uuid

from app import db_backend, storage_config


LOCK = threading.RLock()
logger = logging.getLogger(__name__)
PBKDF2_ITERATIONS = 200_000
DEFAULT_SESSION_HOURS = 168  # 7 days
RESET_TOKEN_MINUTES = 15
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _db_path() -> Path:
    return storage_config.AUTH_DB_PATH


def _get_secret_key() -> bytes:
    env_key = os.environ.get("AUTH_SECRET_KEY", "").strip()
    if env_key:
        return env_key.encode("utf-8")
    if os.environ.get("RENDER"):
        raise RuntimeError(
            "AUTH_SECRET_KEY is required on Render; filesystem secret fallback is disabled."
        )

    # Persist a local generated secret alongside the SQLite databases so sessions
    # survive dev restarts without hardcoding a secret in source control.
    secret_file = storage_config.DATA_DIR / ".auth_secret"
    with LOCK:
        storage_config.DATA_DIR.mkdir(parents=True, exist_ok=True)
        if secret_file.is_file():
            existing = secret_file.read_text(encoding="utf-8").strip()
            if existing:
                return existing.encode("utf-8")
        generated = secrets.token_urlsafe(48)
        secret_file.write_text(generated, encoding="utf-8")
        return generated.encode("utf-8")


@contextmanager
def _connect() -> Iterator[Any]:
    with db_backend.connect(_db_path()) as conn:
        yield conn


def init_auth_db() -> None:
    with LOCK:
        with _connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    full_name TEXT NOT NULL,
                    email TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    owner_key TEXT NOT NULL UNIQUE,
                    role TEXT NOT NULL DEFAULT 'Data Analyst',
                    workspace_name TEXT NOT NULL DEFAULT 'Personal Analytics Workspace',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS auth_sessions (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    token_hash TEXT NOT NULL UNIQUE,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    revoked INTEGER NOT NULL DEFAULT 0,
                    FOREIGN KEY(user_id) REFERENCES users(id)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS password_resets (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    token_hash TEXT NOT NULL UNIQUE,
                    expires_at TEXT NOT NULL,
                    used INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(user_id) REFERENCES users(id)
                )
                """
            )


def validate_password_strength(password: str) -> None:
    if not isinstance(password, str) or len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    if len(password) > 128:
        raise ValueError("Password must be 128 characters or fewer.")
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        raise ValueError("Password must contain at least one letter and one number.")


def _hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS
    )
    salt_b64 = base64.urlsafe_b64encode(salt).decode("ascii")
    digest_b64 = base64.urlsafe_b64encode(digest).decode("ascii")
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt_b64}${digest_b64}"


def _verify_password(password: str, stored: str) -> bool:
    try:
        scheme, iter_s, salt_b64, digest_b64 = stored.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_s)
        salt = base64.urlsafe_b64decode(salt_b64.encode("ascii"))
        expected = base64.urlsafe_b64decode(digest_b64.encode("ascii"))
        actual = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), salt, iterations
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _unb64url(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode((text + padding).encode("ascii"))


def _sign_session_token(user_id: str, session_id: str, exp_ts: int) -> str:
    payload = _b64url(
        json.dumps(
            {"sub": user_id, "sid": session_id, "exp": exp_ts},
            separators=(",", ":"),
        ).encode("utf-8")
    )
    sig = _b64url(
        hmac.new(_get_secret_key(), payload.encode("ascii"), hashlib.sha256).digest()
    )
    return f"{payload}.{sig}"


def _verify_signed_token(token: str) -> dict[str, Any] | None:
    try:
        parts = token.strip().split(".")
        if len(parts) != 2:
            return None
        payload_b64, sig_b64 = parts
        expected_sig = _b64url(
            hmac.new(
                _get_secret_key(), payload_b64.encode("ascii"), hashlib.sha256
            ).digest()
        )
        if not hmac.compare_digest(sig_b64, expected_sig):
            return None
        payload = json.loads(_unb64url(payload_b64).decode("utf-8"))
        if not isinstance(payload, dict):
            return None
        if int(payload.get("exp", 0)) <= int(_utc_now().timestamp()):
            return None
        return payload
    except Exception:
        return None


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _public_user(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "full_name": row["full_name"],
        "email": row["email"],
        "role": row["role"],
        "workspace_name": row["workspace_name"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _issue_session(user_id: str) -> tuple[str, str]:
    hours = DEFAULT_SESSION_HOURS
    try:
        hours = max(1, int(os.environ.get("AUTH_SESSION_HOURS", str(DEFAULT_SESSION_HOURS))))
    except ValueError:
        hours = DEFAULT_SESSION_HOURS

    now = _utc_now()
    expires = now + timedelta(hours=hours)
    session_id = str(uuid.uuid4())
    token = _sign_session_token(user_id, session_id, int(expires.timestamp()))

    with LOCK:
        init_auth_db()
        with _connect() as conn:
            conn.execute(
                """
                INSERT INTO auth_sessions (id, user_id, token_hash, created_at, expires_at, revoked)
                VALUES (?, ?, ?, ?, ?, 0)
                """,
                (
                    session_id,
                    user_id,
                    _hash_token(token),
                    now.isoformat(),
                    expires.isoformat(),
                ),
            )
    return token, expires.isoformat()


def register_user(full_name: str, email: str, password: str) -> dict[str, Any]:
    cleaned_name = (full_name or "").strip()
    if len(cleaned_name) < 2:
        raise ValueError("Full name must be at least 2 characters.")
    if len(cleaned_name) > 100:
        raise ValueError("Full name must be 100 characters or fewer.")

    cleaned_email = (email or "").strip().lower()
    if not EMAIL_RE.match(cleaned_email) or len(cleaned_email) > 254:
        raise ValueError("Enter a valid email address.")

    validate_password_strength(password)

    user_id = str(uuid.uuid4())
    owner_key = f"usr_{uuid.uuid4().hex}"
    now = _utc_now().isoformat()
    pw_hash = _hash_password(password)
    default_workspace = f"{cleaned_name.split()[0]}'s Workspace"

    with LOCK:
        init_auth_db()
        with _connect() as conn:
            existing = conn.execute(
                "SELECT id FROM users WHERE lower(trim(email)) = ?", (cleaned_email,)
            ).fetchone()
            if existing:
                raise ValueError("An account with this email address already exists.")
            conn.execute(
                """
                INSERT INTO users (
                    id, full_name, email, password_hash, owner_key,
                    role, workspace_name, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, 'Lead Data Analyst', ?, ?, ?)
                """,
                (
                    user_id,
                    cleaned_name,
                    cleaned_email,
                    pw_hash,
                    owner_key,
                    default_workspace,
                    now,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()

    token, expires_at = _issue_session(user_id)
    return {
        "user": _public_user(row),
        "access_token": token,
        "token_type": "bearer",
        "expires_at": expires_at,
    }


def authenticate_user(email: str, password: str) -> dict[str, Any]:
    cleaned_email = (email or "").strip().lower()
    if not cleaned_email or not password:
        raise ValueError("Email and password are required.")

    with LOCK:
        init_auth_db()
        with _connect() as conn:
            row = conn.execute(
                "SELECT * FROM users WHERE lower(trim(email)) = ?", (cleaned_email,)
            ).fetchone()

    if row is None:
        logger.info("Login result account_found=false password_verified=not_run")
        raise PermissionError("Invalid email or password.")

    password_verified = _verify_password(password, row["password_hash"])
    logger.info(
        "Login result account_found=true password_verified=%s",
        password_verified,
    )
    if not password_verified:
        raise PermissionError("Invalid email or password.")

    token, expires_at = _issue_session(row["id"])
    return {
        "user": _public_user(row),
        "access_token": token,
        "token_type": "bearer",
        "expires_at": expires_at,
    }


def verify_session_token(token: str) -> dict[str, Any] | None:
    if not token:
        return None
    payload = _verify_signed_token(token)
    if not payload:
        return None

    session_id = str(payload.get("sid") or "")
    user_id = str(payload.get("sub") or "")
    token_digest = _hash_token(token)

    with LOCK:
        init_auth_db()
        with _connect() as conn:
            sess = conn.execute(
                """
                SELECT * FROM auth_sessions
                WHERE id = ? AND user_id = ? AND token_hash = ?
                """,
                (session_id, user_id, token_digest),
            ).fetchone()
            if not sess or sess["revoked"]:
                return None
            exp = datetime.fromisoformat(sess["expires_at"])
            if exp <= _utc_now():
                return None
            user = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            if not user:
                return None

    return {
        **_public_user(user),
        "owner_key": user["owner_key"],
        "session_id": session_id,
    }


def revoke_session_token(token: str) -> None:
    if not token:
        return
    token_digest = _hash_token(token)
    with LOCK:
        init_auth_db()
        with _connect() as conn:
            conn.execute(
                "UPDATE auth_sessions SET revoked = 1 WHERE token_hash = ?",
                (token_digest,),
            )


def update_user_profile(
    user_id: str,
    full_name: str | None = None,
    role: str | None = None,
    workspace_name: str | None = None,
) -> dict[str, Any]:
    now = _utc_now().isoformat()
    with LOCK:
        init_auth_db()
        with _connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            if not row:
                raise PermissionError("User account not found.")
            next_name = (full_name if full_name is not None else row["full_name"]).strip()
            if len(next_name) < 2:
                raise ValueError("Full name must be at least 2 characters.")
            next_role = (role if role is not None else row["role"]).strip() or "Data Analyst"
            next_ws = (
                workspace_name if workspace_name is not None else row["workspace_name"]
            ).strip() or "Queryvance Workspace"
            conn.execute(
                """
                UPDATE users SET full_name = ?, role = ?, workspace_name = ?, updated_at = ?
                WHERE id = ?
                """,
                (next_name[:100], next_role[:80], next_ws[:100], now, user_id),
            )
            updated = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return _public_user(updated)


def request_password_reset(email: str) -> dict[str, Any]:
    cleaned_email = (email or "").strip().lower()
    if not EMAIL_RE.match(cleaned_email):
        raise ValueError("Enter a valid email address.")

    smtp_host = os.environ.get("SMTP_HOST", "").strip()
    smtp_user = os.environ.get("SMTP_USER", "").strip()
    smtp_password = os.environ.get("SMTP_PASSWORD", "")
    smtp_from = os.environ.get("SMTP_FROM", "").strip() or smtp_user
    frontend_url = os.environ.get("FRONTEND_URL", "").strip().rstrip("/")
    is_production = bool(os.environ.get("RENDER"))
    if is_production and not all((smtp_host, smtp_user, smtp_password, smtp_from, frontend_url)):
        raise RuntimeError("Password reset email is not configured on this server.")

    now = _utc_now()
    expires = now + timedelta(minutes=RESET_TOKEN_MINUTES)
    inline_enabled = not is_production and (
        os.environ.get("ALLOW_INLINE_RESET_TOKEN", "true").strip().lower() != "false"
    )
    reset_token: str | None = None
    reset_id: str | None = None

    with LOCK:
        init_auth_db()
        with _connect() as conn:
            user = conn.execute(
                "SELECT id FROM users WHERE lower(trim(email)) = ?", (cleaned_email,)
            ).fetchone()
            if not user:
                # Never reveal whether an email is registered
                return {
                    "status": "ok",
                    "message": "If an account exists for that email, a password reset code has been generated.",
                    "expires_in_minutes": RESET_TOKEN_MINUTES,
                }

            conn.execute(
                "UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0",
                (user["id"],),
            )
            reset_token = secrets.token_urlsafe(32)
            reset_id = str(uuid.uuid4())
            conn.execute(
                """
                INSERT INTO password_resets (id, user_id, token_hash, expires_at, used, created_at)
                VALUES (?, ?, ?, ?, 0, ?)
                """,
                (
                    reset_id,
                    user["id"],
                    _hash_token(reset_token),
                    expires.isoformat(),
                    now.isoformat(),
                ),
            )

    if reset_token and not inline_enabled:
        reset_url = (
            f"{frontend_url}/reset-password?email={quote(cleaned_email)}"
            f"&token={quote(reset_token)}"
        )
        message = EmailMessage()
        message["Subject"] = "Reset your Queryvance AI password"
        message["From"] = smtp_from
        message["To"] = cleaned_email
        message.set_content(
            "A password reset was requested for your Queryvance AI account.\n\n"
            f"Use this link within {RESET_TOKEN_MINUTES} minutes:\n{reset_url}\n\n"
            "If you did not request this, you can ignore this email."
        )
        try:
            port = int(os.environ.get("SMTP_PORT", "587"))
            use_ssl = os.environ.get("SMTP_USE_SSL", "").strip().lower() == "true" or port == 465
            smtp_type = smtplib.SMTP_SSL if use_ssl else smtplib.SMTP
            with smtp_type(smtp_host, port, timeout=15) as server:
                if not use_ssl:
                    server.starttls()
                server.login(smtp_user, smtp_password)
                server.send_message(message)
        except (OSError, smtplib.SMTPException, ValueError) as error:
            with LOCK:
                with _connect() as conn:
                    conn.execute(
                        "UPDATE password_resets SET used = 1 WHERE id = ?",
                        (reset_id,),
                    )
            raise RuntimeError("Password reset email could not be sent. Please try again later.") from error

    response: dict[str, Any] = {
        "status": "ok",
        "message": "If an account exists for that email, a password reset code has been generated.",
        "expires_in_minutes": RESET_TOKEN_MINUTES,
    }
    if inline_enabled:
        if reset_token:
            response["reset_token"] = reset_token
    return response


def reset_user_password(email: str, token: str, new_password: str) -> dict[str, str]:
    cleaned_email = (email or "").strip().lower()
    cleaned_token = (token or "").strip()
    if not EMAIL_RE.match(cleaned_email) or not cleaned_token:
        raise ValueError("Valid email and reset token are required.")
    validate_password_strength(new_password)

    now = _utc_now()
    token_digest = _hash_token(cleaned_token)
    new_hash = _hash_password(new_password)

    with LOCK:
        init_auth_db()
        with _connect() as conn:
            user = conn.execute(
                "SELECT id FROM users WHERE lower(trim(email)) = ?", (cleaned_email,)
            ).fetchone()
            if not user:
                raise ValueError("Invalid or expired password reset code.")

            reset_row = conn.execute(
                """
                SELECT * FROM password_resets
                WHERE user_id = ? AND token_hash = ? AND used = 0
                """,
                (user["id"], token_digest),
            ).fetchone()
            if not reset_row:
                raise ValueError("Invalid or expired password reset code.")
            if datetime.fromisoformat(reset_row["expires_at"]) <= now:
                raise ValueError("Password reset code has expired. Please request a new one.")

            conn.execute(
                "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
                (new_hash, now.isoformat(), user["id"]),
            )
            conn.execute(
                "UPDATE password_resets SET used = 1 WHERE id = ?", (reset_row["id"],)
            )
            conn.execute(
                "UPDATE auth_sessions SET revoked = 1 WHERE user_id = ?", (user["id"],)
            )

    return {
        "status": "ok",
        "message": "Password updated successfully. Please sign in with your new password.",
    }
