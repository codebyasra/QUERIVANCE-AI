import os
import sqlite3
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("QUERYVANCE_DATA_DIR", BACKEND_DIR)).expanduser().resolve()
UPLOAD_DIR = Path(
    os.environ.get("QUERYVANCE_UPLOAD_DIR", str(DATA_DIR / "uploads"))
).expanduser().resolve()
PROJECT_DB_PATH = DATA_DIR / ".project_workspace.sqlite3"
WORKSPACE_DB_PATH = DATA_DIR / ".workspace_sessions.sqlite3"
DATASET_DB_PATH = DATA_DIR / ".queryvance_data.sqlite3"
AUTH_DB_PATH = DATA_DIR / ".auth_users.sqlite3"


def get_database_url() -> str:
    url = os.environ.get("DATABASE_URL", "").strip()
    if url.startswith("postgres://"):
        return "postgresql://" + url[len("postgres://") :]
    return url


def get_mongodb_uri() -> str:
    return os.environ.get("MONGODB_URI", "").strip()


def is_external_db_configured() -> bool:
    return bool(get_database_url())


def prepare_storage() -> None:
    if os.environ.get("RENDER"):
        if get_mongodb_uri():
            return
        raise RuntimeError("MONGODB_URI is required on Render; local SQLite is disabled in production.")

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

    if DATA_DIR == BACKEND_DIR or is_external_db_configured() or get_mongodb_uri():
        return

    for filename in (
        ".project_workspace.sqlite3",
        ".workspace_sessions.sqlite3",
        ".queryvance_data.sqlite3",
        ".auth_users.sqlite3",
    ):
        source = BACKEND_DIR / filename
        destination = DATA_DIR / filename
        if source.exists() and not destination.exists():
            _copy_sqlite_database(source, destination)


def _copy_sqlite_database(source: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    source_connection = sqlite3.connect(source)
    destination_connection = sqlite3.connect(destination)
    try:
        source_connection.backup(destination_connection)
        destination_connection.commit()
    finally:
        destination_connection.close()
        source_connection.close()


def remove_stored_file(blob_key: str | None) -> None:
    if not blob_key:
        return
    candidate = (UPLOAD_DIR / blob_key).resolve()
    if candidate.parent != UPLOAD_DIR.resolve():
        raise ValueError("Invalid stored file reference.")
    if candidate.is_file():
        candidate.unlink()
