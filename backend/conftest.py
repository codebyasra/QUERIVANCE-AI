"""Keep the backend test suite away from real local user databases."""
import pytest


@pytest.fixture(autouse=True)
def isolate_persistent_stores(tmp_path, monkeypatch):
    # Tests that do not provide their own temporary DB paths must never write
    # into backend/*.sqlite3 or backend/uploads.
    monkeypatch.delenv("MONGODB_URI", raising=False)
    from app import dataset_store, project_store, storage_config, workspace_sessions

    monkeypatch.setattr(storage_config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(storage_config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(storage_config, "AUTH_DB_PATH", tmp_path / "auth.sqlite3")
    monkeypatch.setattr(dataset_store, "DATASET_DB_PATH", tmp_path / "datasets.sqlite3")
    monkeypatch.setattr(dataset_store, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(project_store, "DB_PATH", tmp_path / "projects.sqlite3")
    monkeypatch.setattr(workspace_sessions, "DB_PATH", tmp_path / "sessions.sqlite3")
