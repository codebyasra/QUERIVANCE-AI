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


def prepare_storage() -> None:
    if os.environ.get("RENDER"):
        if not os.environ.get("QUERYVANCE_DATA_DIR"):
            raise RuntimeError(
                "QUERYVANCE_DATA_DIR must point to a Render persistent disk mount."
            )
        if DATA_DIR != Path("/var/data").resolve() or not DATA_DIR.is_mount():
            raise RuntimeError(
                "QUERYVANCE_DATA_DIR must be the mounted Render disk at /var/data."
            )
        if UPLOAD_DIR != DATA_DIR and DATA_DIR not in UPLOAD_DIR.parents:
            raise RuntimeError(
                "QUERYVANCE_UPLOAD_DIR must be inside the Render persistent disk."
            )

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

    if DATA_DIR == BACKEND_DIR:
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
