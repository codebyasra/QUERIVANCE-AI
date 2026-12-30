import uuid

from fastapi.testclient import TestClient

from app import dataset_store, project_store, storage_config, workspace_sessions
from app.main import app
from app.test_helpers import create_auth_headers


def test_authenticated_dataset_upload_analyze_download_and_delete(tmp_path, monkeypatch):
    monkeypatch.delenv("MONGODB_URI", raising=False)
    monkeypatch.setattr(storage_config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(storage_config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(storage_config, "AUTH_DB_PATH", tmp_path / "auth.sqlite3")
    monkeypatch.setattr(dataset_store, "DATASET_DB_PATH", tmp_path / "datasets.sqlite3")
    monkeypatch.setattr(dataset_store, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(project_store, "DB_PATH", tmp_path / "projects.sqlite3")
    monkeypatch.setattr(workspace_sessions, "DB_PATH", tmp_path / "sessions.sqlite3")

    with TestClient(app) as client:
        headers = create_auth_headers(client, email=f"e2e-{uuid.uuid4().hex}@queryvance.test")
        content = b"region,revenue\nNorth,100\nSouth,250\n"
        uploaded = client.post(
            "/api/datasets/upload",
            headers=headers,
            files={"file": ("regions.csv", content, "text/csv")},
        )
        assert uploaded.status_code == 200, uploaded.text
        dataset = uploaded.json()
        assert dataset["rows"] == [
            {"region": "North", "revenue": 100},
            {"region": "South", "revenue": 250},
        ]

        analyzed = client.post(
            "/api/datasets/query",
            headers=headers,
            json={"rows": dataset["rows"], "sql": "SELECT SUM(revenue) AS total FROM dataset"},
        )
        assert analyzed.status_code == 200, analyzed.text
        assert analyzed.json()["rows"] == [{"total": 350}]

        downloaded = client.get(f"/api/datasets/{dataset['id']}/file", headers=headers)
        assert downloaded.status_code == 200
        assert downloaded.content == content

        deleted = client.delete(f"/api/datasets/{dataset['id']}", headers=headers)
        assert deleted.status_code == 200
        assert client.get("/api/datasets", headers=headers).json()["datasets"] == []
