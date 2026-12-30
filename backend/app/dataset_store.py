import hashlib
import json
import re
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from app import db_backend
from app.storage_config import DATASET_DB_PATH, UPLOAD_DIR, remove_stored_file


LOCK = threading.RLock()


def _token_hash(owner_token: str) -> str:
    if not owner_token or len(owner_token) < 16:
        raise ValueError("A valid dataset owner token is required.")
    return hashlib.sha256(owner_token.encode("utf-8")).hexdigest()


@contextmanager
def _connect() -> Iterator[Any]:
    with db_backend.connect(DATASET_DB_PATH) as connection:
        yield connection


def init_dataset_db() -> None:
    if not db_backend.is_postgres() and not db_backend.is_mongodb():
        DATASET_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    with _connect() as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS datasets (
                id TEXT NOT NULL,
                owner_token_hash TEXT NOT NULL,
                name TEXT NOT NULL,
                columns_json TEXT NOT NULL,
                rows_json TEXT NOT NULL,
                sheet_names_json TEXT NOT NULL,
                active_sheet TEXT NOT NULL,
                uploaded_at TEXT NOT NULL,
                blob_key TEXT,
                source_filename TEXT,
                is_sample INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (owner_token_hash, id)
            )
            """
        )
        if db_backend.is_postgres():
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS dataset_files (
                    blob_key TEXT PRIMARY KEY,
                    owner_token_hash TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    content BYTEA NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
        else:
            dataset_columns = {
                row["name"] for row in connection.execute("PRAGMA table_info(datasets)")
            }
            if "is_sample" not in dataset_columns:
                connection.execute(
                    "ALTER TABLE datasets ADD COLUMN is_sample INTEGER NOT NULL DEFAULT 0"
                )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS workspace_state (
                owner_token_hash TEXT PRIMARY KEY,
                state_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )


def _encode(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _decode(value: str) -> Any:
    return json.loads(value)


def _safe_source_filename(filename: str) -> str:
    cleaned = re.sub(r"[\x00-\x1f\x7f]", "", Path(filename.replace("\\", "/")).name)
    return cleaned[:255] or "dataset"


def _to_dataset(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "columns": _decode(row["columns_json"]),
        "rows": _decode(row["rows_json"]),
        "sheetNames": _decode(row["sheet_names_json"]),
        "activeSheet": row["active_sheet"],
        "uploadedAt": row["uploaded_at"],
        "isSample": bool(row["is_sample"]),
        "originalFileAvailable": bool(row["blob_key"]),
    }


def save_dataset(
    dataset: dict[str, Any],
    owner_token: str,
    file_content: bytes | None = None,
    source_filename: str | None = None,
) -> dict[str, Any]:
    token_digest = _token_hash(owner_token)
    dataset_id = str(dataset.get("id") or uuid.uuid4())
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", dataset_id):
        raise ValueError("Invalid dataset identifier.")

    name = str(dataset.get("name") or "dataset")[:255]
    columns = dataset.get("columns")
    rows = dataset.get("rows")
    if not isinstance(columns, list) or not isinstance(rows, list):
        raise ValueError("Dataset columns and rows must be lists.")

    sheet_names = dataset.get("sheetNames")
    if not isinstance(sheet_names, list):
        sheet_names = ["Sheet1"]
    active_sheet = str(dataset.get("activeSheet") or sheet_names[0] or "Sheet1")[:255]
    uploaded_at = str(dataset.get("uploadedAt") or "")
    if not uploaded_at:
        from datetime import datetime, timezone

        uploaded_at = datetime.now(timezone.utc).isoformat()

    safe_filename = _safe_source_filename(source_filename) if source_filename else None
    extension = Path(safe_filename or "").suffix.lower()
    if file_content is not None and extension not in {".csv", ".xls", ".xlsx"}:
        raise ValueError("Only CSV, XLS and XLSX source files can be stored.")
    blob_key = f"{uuid.uuid4().hex}{extension}" if file_content is not None else None
    blob_path = UPLOAD_DIR / blob_key if blob_key and not db_backend.is_mongodb() else None
    previous_blob: str | None = None

    with LOCK:
        init_dataset_db()
        with _connect() as connection:
            if file_content is not None:
                count = connection.execute(
                    "SELECT COUNT(*) AS count FROM datasets "
                    "WHERE owner_token_hash = ? AND blob_key IS NOT NULL "
                    "AND is_sample = 0 AND id <> ?",
                    (token_digest, dataset_id),
                ).fetchone()["count"]
                if count >= 10:
                    raise ValueError("Each account can store at most 10 uploaded datasets.")
            previous = connection.execute(
                "SELECT blob_key FROM datasets WHERE owner_token_hash = ? AND id = ?",
                (token_digest, dataset_id),
            ).fetchone()
            previous_blob = previous["blob_key"] if previous else None

        if blob_key is not None and not db_backend.is_postgres() and not db_backend.is_mongodb():
            blob_path = UPLOAD_DIR / blob_key
            temporary_path = blob_path.with_suffix(blob_path.suffix + ".tmp")
            try:
                temporary_path.write_bytes(file_content or b"")
                temporary_path.replace(blob_path)
            except Exception:
                temporary_path.unlink(missing_ok=True)
                raise

        try:
            with _connect() as connection:
                if blob_key is not None and db_backend.is_mongodb():
                    from app.mongo_backend import store_file

                    store_file(blob_key, file_content or b"", token_digest, safe_filename or "dataset")
                elif blob_key is not None and db_backend.is_postgres():
                    connection.execute(
                        """
                        INSERT INTO dataset_files (blob_key, owner_token_hash, filename, content, created_at)
                        VALUES (?, ?, ?, ?, ?)
                        ON CONFLICT(blob_key) DO UPDATE SET
                            filename = excluded.filename,
                            content = excluded.content,
                            created_at = excluded.created_at
                        """,
                        (blob_key, token_digest, safe_filename or "dataset", file_content or b"", uploaded_at),
                    )
                connection.execute(
                    """
                    INSERT INTO datasets (
                        id, owner_token_hash, name, columns_json, rows_json,
                        sheet_names_json, active_sheet, uploaded_at, blob_key,
                        source_filename, is_sample
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(owner_token_hash, id) DO UPDATE SET
                        name = excluded.name,
                        columns_json = excluded.columns_json,
                        rows_json = excluded.rows_json,
                        sheet_names_json = excluded.sheet_names_json,
                        active_sheet = excluded.active_sheet,
                        uploaded_at = excluded.uploaded_at,
                        blob_key = COALESCE(excluded.blob_key, datasets.blob_key),
                        source_filename = COALESCE(excluded.source_filename, datasets.source_filename),
                        is_sample = excluded.is_sample
                    """,
                    (
                        dataset_id,
                        token_digest,
                        name,
                        _encode(columns),
                        _encode(rows),
                        _encode(sheet_names),
                        active_sheet,
                        uploaded_at,
                        blob_key,
                        safe_filename,
                        1 if dataset.get("isSample") else 0,
                    ),
                )
                if blob_key and previous_blob and previous_blob != blob_key and db_backend.is_postgres():
                    connection.execute(
                        "DELETE FROM dataset_files WHERE blob_key = ? AND owner_token_hash = ?",
                        (previous_blob, token_digest),
                    )
        except Exception:
            if blob_path and blob_path.exists():
                blob_path.unlink()
            raise

        if blob_key and previous_blob and previous_blob != blob_key and db_backend.is_mongodb():
            from app.mongo_backend import remove_file
            remove_file(previous_blob, token_digest)
        elif blob_key and previous_blob and previous_blob != blob_key and not db_backend.is_postgres():
            remove_stored_file(previous_blob)

    return get_dataset(dataset_id, owner_token)


def list_datasets(owner_token: str) -> list[dict[str, Any]]:
    token_digest = _token_hash(owner_token)
    with LOCK:
        init_dataset_db()
        with _connect() as connection:
            rows = connection.execute(
                "SELECT * FROM datasets WHERE owner_token_hash = ? ORDER BY uploaded_at DESC",
                (token_digest,),
            ).fetchall()
    return [_to_dataset(row) for row in rows]


def get_dataset(dataset_id: str, owner_token: str) -> dict[str, Any] | None:
    token_digest = _token_hash(owner_token)
    with LOCK:
        init_dataset_db()
        with _connect() as connection:
            row = connection.execute(
                "SELECT * FROM datasets WHERE owner_token_hash = ? AND id = ?",
                (token_digest, dataset_id),
            ).fetchone()
    return _to_dataset(row) if row else None


def get_dataset_file(dataset_id: str, owner_token: str) -> tuple[Path | bytes, str] | None:
    token_digest = _token_hash(owner_token)
    with LOCK:
        init_dataset_db()
        with _connect() as connection:
            row = connection.execute(
                """
                SELECT blob_key, source_filename FROM datasets
                WHERE owner_token_hash = ? AND id = ?
                """,
                (token_digest, dataset_id),
            ).fetchone()
            if not row or not row["blob_key"]:
                return None
            if db_backend.is_postgres():
                file_row = connection.execute(
                    """
                    SELECT content, filename FROM dataset_files
                    WHERE blob_key = ? AND owner_token_hash = ?
                    """,
                    (row["blob_key"], token_digest),
                ).fetchone()
                if not file_row:
                    return None
                return bytes(file_row["content"]), file_row["filename"] or row["source_filename"] or "dataset"
            if db_backend.is_mongodb():
                from app.mongo_backend import read_file
                stored = read_file(row["blob_key"], token_digest)
                if not stored:
                    return None
                return stored

    blob_path = (UPLOAD_DIR / row["blob_key"]).resolve()
    if blob_path.parent != UPLOAD_DIR.resolve() or not blob_path.is_file():
        return None
    return blob_path, row["source_filename"] or "dataset"


def delete_dataset(dataset_id: str, owner_token: str) -> bool:
    token_digest = _token_hash(owner_token)
    with LOCK:
        init_dataset_db()
        with _connect() as connection:
            row = connection.execute(
                "SELECT blob_key FROM datasets WHERE owner_token_hash = ? AND id = ?",
                (token_digest, dataset_id),
            ).fetchone()
            if not row:
                return False
            connection.execute(
                "DELETE FROM datasets WHERE owner_token_hash = ? AND id = ?",
                (token_digest, dataset_id),
            )
            if row["blob_key"] and db_backend.is_postgres():
                connection.execute(
                    "DELETE FROM dataset_files WHERE blob_key = ? AND owner_token_hash = ?",
                    (row["blob_key"], token_digest),
                )
        if row["blob_key"] and db_backend.is_mongodb():
            from app.mongo_backend import remove_file
            remove_file(row["blob_key"], token_digest)
        elif not db_backend.is_postgres():
            remove_stored_file(row["blob_key"])
    return True


def sync_datasets(datasets: list[dict[str, Any]], owner_token: str) -> list[dict[str, Any]]:
    token_digest = _token_hash(owner_token)
    if any(not dataset.get("id") for dataset in datasets):
        raise ValueError("Every stored dataset must have an identifier.")
    incoming_ids = {str(dataset.get("id")) for dataset in datasets if dataset.get("id")}
    for dataset in datasets:
        save_dataset(dataset, owner_token)

    with LOCK:
        init_dataset_db()
        with _connect() as connection:
            existing = connection.execute(
                "SELECT id, blob_key FROM datasets WHERE owner_token_hash = ?",
                (token_digest,),
            ).fetchall()
            removed = [row for row in existing if row["id"] not in incoming_ids]
            for row in removed:
                connection.execute(
                    "DELETE FROM datasets WHERE owner_token_hash = ? AND id = ?",
                    (token_digest, row["id"]),
                )
        for row in removed:
            if db_backend.is_mongodb() and row["blob_key"]:
                from app.mongo_backend import remove_file
                remove_file(row["blob_key"], token_digest)
            elif not db_backend.is_postgres():
                remove_stored_file(row["blob_key"])
    return list_datasets(owner_token)


def get_workspace_state(owner_token: str) -> dict[str, Any] | None:
    token_digest = _token_hash(owner_token)
    with LOCK:
        init_dataset_db()
        with _connect() as connection:
            row = connection.execute(
                "SELECT state_json FROM workspace_state WHERE owner_token_hash = ?",
                (token_digest,),
            ).fetchone()
    return _decode(row["state_json"]) if row else None


def save_workspace_state(owner_token: str, state: dict[str, Any]) -> None:
    from datetime import datetime, timezone

    token_digest = _token_hash(owner_token)
    with LOCK:
        init_dataset_db()
        with _connect() as connection:
            row = connection.execute(
                "SELECT state_json FROM workspace_state WHERE owner_token_hash = ?",
                (token_digest,),
            ).fetchone()
            merged = _decode(row["state_json"]) if row else {}
            merged.update(state)
            encoded = _encode(merged)
            if len(encoded.encode("utf-8")) > 5_000_000:
                raise ValueError("Workspace metadata exceeds the 5 MB storage limit.")
            connection.execute(
                """
                INSERT INTO workspace_state (owner_token_hash, state_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(owner_token_hash) DO UPDATE SET
                    state_json = excluded.state_json,
                    updated_at = excluded.updated_at
                """,
                (token_digest, encoded, datetime.now(timezone.utc).isoformat()),
            )
