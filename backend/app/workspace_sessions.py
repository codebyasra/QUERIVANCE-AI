import copy
import hashlib
import json
import sqlite3
import threading
import uuid
import re
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from app.sql_engine import execute_sql_engine
from app.sql_security import (
    classify_sql_statements,
    is_destructive_sql,
    sanitize_sql_error,
    validate_sql_statements,
)
from app.storage_config import WORKSPACE_DB_PATH


DB_PATH = WORKSPACE_DB_PATH
LOCK = threading.RLock()


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


@contextmanager
def _connect() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_workspace_db() -> None:
    with _connect() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS workspace_sessions (
                id TEXT PRIMARY KEY,
                owner_token_hash TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                original_json TEXT NOT NULL,
                working_json TEXT NOT NULL,
                sandbox_json TEXT NOT NULL,
                working_snapshot_json TEXT NOT NULL,
                undo_json TEXT
            )
            """
        )


def _encode(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def _decode(value: str) -> Any:
    return json.loads(value)


def _sanitize_table_name(name: str) -> str:
    import re
    cleaned = re.sub(r"[^A-Za-z0-9_]+", "_", name.strip()).strip("_")
    if not cleaned:
        cleaned = "table"
    if cleaned[0].isdigit():
        cleaned = f"t_{cleaned}"
    return cleaned


def create_session(datasets: list[dict], owner_token: str | None = None) -> dict[str, Any]:
    session_id = str(uuid.uuid4())
    token = owner_token or str(uuid.uuid4())
    now = utc_now()
    normalized = []
    for index, data in enumerate(datasets):
        ds = copy.deepcopy(data)
        ds.setdefault("id", f"dataset-{index + 1}")
        ds.setdefault("name", f"dataset_{index + 1}.csv")
        ds.setdefault("columns", [])
        ds.setdefault("rows", [])
        ds.setdefault("uploadedAt", now)
        normalized.append(ds)

    original = copy.deepcopy(normalized)
    working = copy.deepcopy(normalized)
    sandbox = copy.deepcopy(normalized)

    with LOCK:
        init_workspace_db()
        with _connect() as conn:
            conn.execute(
                """
                INSERT INTO workspace_sessions (
                    id, owner_token_hash, created_at, updated_at,
                    original_json, working_json, sandbox_json,
                    working_snapshot_json, undo_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
                """,
                (
                    session_id,
                    hash_token(token),
                    now,
                    now,
                    _encode(original),
                    _encode(working),
                    _encode(sandbox),
                    _encode(working),
                ),
            )

    return {
        "session_id": session_id,
        "owner_token": token,
        "created_at": now,
        "original": original,
        "working": working,
        "sandbox": sandbox,
    }


def _get_owned_row(session_id: str, owner_token: str) -> sqlite3.Row | None:
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM workspace_sessions WHERE id = ?",
            (session_id,),
        ).fetchone()
    if not row:
        return None
    if row["owner_token_hash"] != hash_token(owner_token):
        return None
    return row


def get_session(session_id: str, owner_token: str) -> dict[str, Any]:
    with LOCK:
        row = _get_owned_row(session_id, owner_token)
    if not row:
        raise PermissionError("Workspace session not found or access denied.")
    return {
        "session_id": row["id"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "original": _decode(row["original_json"]),
        "working": _decode(row["working_json"]),
        "sandbox": _decode(row["sandbox_json"]),
    }


def discard_sandbox(session_id: str, owner_token: str) -> dict[str, Any]:
    with LOCK:
        row = _get_owned_row(session_id, owner_token)
        if not row:
            raise PermissionError("Workspace session not found or access denied.")
        working = _decode(row["working_json"])
        now = utc_now()
        with _connect() as conn:
            conn.execute(
                "UPDATE workspace_sessions SET sandbox_json = ?, updated_at = ? WHERE id = ?",
                (_encode(copy.deepcopy(working)), now, session_id),
            )
    return get_session(session_id, owner_token)


def undo_apply(session_id: str, owner_token: str) -> dict[str, Any]:
    with LOCK:
        row = _get_owned_row(session_id, owner_token)
        if not row:
            raise PermissionError("Workspace session not found or access denied.")
        undo = _decode(row["undo_json"]) if row["undo_json"] else None
        if undo is None:
            raise ValueError("There is no applied snapshot to undo.")
        now = utc_now()
        with _connect() as conn:
            conn.execute(
                """
                UPDATE workspace_sessions
                SET working_json = ?, sandbox_json = ?, undo_json = NULL, updated_at = ?
                WHERE id = ?
                """,
                (_encode(copy.deepcopy(undo)), _encode(copy.deepcopy(undo)), now, session_id),
            )
    return get_session(session_id, owner_token)


def sync_workspace_datasets(
    session_id: str,
    owner_token: str,
    datasets: list[dict],
) -> dict[str, Any]:
    """Set Working and reset Sandbox to a frontend-provided server Working snapshot."""
    with LOCK:
        row = _get_owned_row(session_id, owner_token)
        if not row:
            raise PermissionError("Workspace session not found or access denied.")

        normalized = copy.deepcopy(datasets)
        for index, ds in enumerate(normalized):
            ds.setdefault("id", f"dataset-{index + 1}")
            ds.setdefault("name", f"dataset_{index + 1}.csv")
            ds.setdefault("columns", [])
            ds.setdefault("rows", [])
            ds.setdefault("uploadedAt", utc_now())

        now = utc_now()
        with _connect() as conn:
            conn.execute(
                """
                UPDATE workspace_sessions
                SET working_json = ?, sandbox_json = ?, working_snapshot_json = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    _encode(normalized),
                    _encode(copy.deepcopy(normalized)),
                    _encode(copy.deepcopy(normalized)),
                    now,
                    session_id,
                ),
            )
    return get_session(session_id, owner_token)


def apply_sandbox(session_id: str, owner_token: str) -> dict[str, Any]:
    with LOCK:
        row = _get_owned_row(session_id, owner_token)
        if not row:
            raise PermissionError("Workspace session not found or access denied.")
        working = _decode(row["working_json"])
        sandbox = _decode(row["sandbox_json"])
        now = utc_now()
        with _connect() as conn:
            conn.execute(
                """
                UPDATE workspace_sessions
                SET working_snapshot_json = ?, undo_json = ?, working_json = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    _encode(copy.deepcopy(working)),
                    _encode(copy.deepcopy(working)),
                    _encode(copy.deepcopy(sandbox)),
                    now,
                    session_id,
                ),
            )
    return get_session(session_id, owner_token)


def run_sandbox_sql(
    session_id: str,
    owner_token: str,
    sql: str,
    dataset_id: str | None = None,
    confirmed: bool = False,
) -> dict[str, Any]:
    with LOCK:
        row = _get_owned_row(session_id, owner_token)
        if not row:
            raise PermissionError("Workspace session not found or access denied.")
        sandbox = _decode(row["sandbox_json"])

    if not sandbox:
        raise ValueError("Workspace has no sandbox tables.")

    if dataset_id:
        active = next((ds for ds in sandbox if ds["id"] == dataset_id), None)
        if not active:
            raise ValueError("Dataset not found in this workspace.")
    else:
        active = sandbox[0]

    tables_payload: dict[str, dict] = {}
    for ds in sandbox:
        table_name = ds.get("name", ds["id"])
        if table_name.lower().endswith((".csv", ".xlsx", ".xls", ".json")):
            table_name = table_name.rsplit(".", 1)[0]
        tables_payload[table_name] = {
            "columns": ds["columns"],
            "column_types": ds.get("column_types"),
            "rows": ds["rows"],
        }

    statements = validate_sql_statements(sql)
    classifications = classify_sql_statements(sql)
    requires_confirmation = any(info.requires_confirmation for info in classifications)
    destructive = is_destructive_sql(statements)
    if requires_confirmation and not confirmed:
        affected_rows = len(active["rows"])
        try:
            preview = execute_sql_engine(
                rows=active["rows"],
                columns=active["columns"],
                dataset_name=active["name"],
                tables=tables_payload,
                sql=sql,
                column_types=active.get("column_types"),
            )
            affected_rows = int(preview.get("affected_rows") or 0)
        except Exception as error:
            raise ValueError(f"DuckDB confirmation preview failed: {sanitize_sql_error(error)}")
        return {
            "status": "confirmation_required",
            "confirmation_required": True,
            "affected_rows": affected_rows,
            "sql": "; ".join(statements),
            "sandbox": sandbox,
            "statements": [
                {
                    "text": info.text,
                    "kind": info.kind,
                    "read_only": info.read_only,
                    "mutating": info.mutating,
                    "destructive": info.destructive,
                    "requires_confirmation": info.requires_confirmation,
                }
                for info in classifications
            ],
        }

    try:
        result = execute_sql_engine(
            rows=active["rows"],
            columns=active["columns"],
            dataset_name=active["name"],
            tables=tables_payload,
            sql=sql,
            column_types=active.get("column_types"),
        )
    except Exception as error:
        raise ValueError(f"DuckDB execution error: {sanitize_sql_error(error)}")

    if result.get("updated_dataset"):
        active["columns"] = result["updated_dataset"]["columns"]
        active["column_types"] = result["updated_dataset"]["column_types"]
        active["rows"] = result["updated_dataset"]["rows"]

    for derived in result.get("derived_tables", []):
        derived_name = derived["name"]
        existing = next(
            (ds for ds in sandbox if _sanitize_table_name(ds["name"].rsplit(".", 1)[0]) == derived_name),
            None,
        )
        ds = {
            "id": existing["id"] if existing else f"ds-{uuid.uuid4()}",
            "name": derived_name,
            "columns": derived["columns"],
            "column_types": derived["column_types"],
            "rows": derived["rows"],
            "uploadedAt": utc_now(),
            "isSample": False,
        }
        if existing:
            sandbox[sandbox.index(existing)] = ds
        else:
            sandbox.append(ds)

    for updated in result.get("updated_tables", []):
        updated_name = updated["name"]
        existing = next(
            (
                ds for ds in sandbox
                if _sanitize_table_name(ds["name"].rsplit(".", 1)[0]).lower()
                == updated_name.lower()
            ),
            None,
        )
        if existing:
            existing["columns"] = updated["columns"]
            existing["column_types"] = updated["column_types"]
            existing["rows"] = updated["rows"]

    for dropped in result.get("dropped_tables", []):
        for ds in list(sandbox):
            plain_name = ds["name"].rsplit(".", 1)[0]
            if plain_name == dropped or ds["id"] == dropped:
                sandbox.remove(ds)

    now = utc_now()
    with LOCK:
        row = _get_owned_row(session_id, owner_token)
        if not row:
            raise PermissionError("Workspace session not found or access denied.")
        with _connect() as conn:
            conn.execute(
                "UPDATE workspace_sessions SET sandbox_json = ?, updated_at = ? WHERE id = ?",
                (_encode(sandbox), now, session_id),
            )

    result["sandbox"] = sandbox
    result["statements"] = [
        {
            "text": info.text,
            "kind": info.kind,
            "read_only": info.read_only,
            "mutating": info.mutating,
            "destructive": info.destructive,
            "requires_confirmation": info.requires_confirmation,
        }
        for info in classifications
    ]
    result["transaction"] = "committed"
    result["original_unchanged"] = _decode(row["original_json"]) is not None
    return result
