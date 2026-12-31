import sqlite3
import io
import uuid
from contextlib import closing
from pathlib import Path

import pandas as pd
from fastapi.testclient import TestClient

from app import dataset_store, project_store, storage_config, workspace_sessions
from app.main import app
from app.test_helpers import create_auth_headers


def test_uploaded_dataset_limit_is_ten_per_owner(tmp_path, monkeypatch):
    monkeypatch.delenv("MONGODB_URI", raising=False)
    monkeypatch.setattr(dataset_store, "DATASET_DB_PATH", tmp_path / "datasets.sqlite3")
    monkeypatch.setattr(dataset_store, "UPLOAD_DIR", tmp_path / "uploads")
    owner = f"usr_{uuid.uuid4().hex}"
    for index in range(10):
        dataset_store.save_dataset(
            {"id": f"upload-{index}", "name": f"upload-{index}.csv", "columns": ["n"], "rows": [{"n": index}]},
            owner,
            file_content=b"n\n1\n",
            source_filename=f"upload-{index}.csv",
        )
    try:
        dataset_store.save_dataset(
            {"id": "upload-10", "name": "upload-10.csv", "columns": ["n"], "rows": [{"n": 10}]},
            owner,
            file_content=b"n\n10\n",
            source_filename="upload-10.csv",
        )
    except ValueError as error:
        assert "10 uploaded datasets" in str(error)
    else:
        raise AssertionError("The eleventh uploaded dataset must be rejected.")


def test_uploaded_file_is_durable_and_owner_scoped(tmp_path, monkeypatch):
    database_path = tmp_path / "persistent.sqlite3"
    upload_directory = tmp_path / "uploads"
    monkeypatch.setattr(storage_config, "AUTH_DB_PATH", tmp_path / "auth.sqlite3")
    monkeypatch.setattr(dataset_store, "DATASET_DB_PATH", database_path)
    monkeypatch.setattr(dataset_store, "UPLOAD_DIR", upload_directory)
    csv_content = b"customer,revenue\nNorth,125\nSouth,200\n"

    with TestClient(app) as client:
        headers = create_auth_headers(client)
        other_headers = create_auth_headers(client)
        uploaded = client.post(
            "/api/datasets/upload",
            headers=headers,
            files={"file": ("regional.csv", csv_content, "text/csv")},
        )
        assert uploaded.status_code == 200
        dataset = uploaded.json()
        dataset_id = dataset["id"]
        assert dataset["originalFileAvailable"] is True
        assert dataset["rows"] == [
            {"customer": "North", "revenue": 125},
            {"customer": "South", "revenue": 200},
        ]

        downloaded = client.get(
            f"/api/datasets/{dataset_id}/file",
            headers=headers,
        )
        assert downloaded.status_code == 200
        assert downloaded.content == csv_content

        synchronized = client.post(
            "/api/datasets/sync",
            headers=headers,
            json={"datasets": [{
                **dataset,
                "rows": [
                    {"customer": "North", "revenue": 130},
                    {"customer": "South", "revenue": 200},
                ],
            }]},
        )
        assert synchronized.status_code == 200
        assert synchronized.json()["datasets"][0]["rows"][0]["revenue"] == 130
        unchanged_original = client.get(
            f"/api/datasets/{dataset_id}/file",
            headers=headers,
        )
        assert unchanged_original.content == csv_content

        denied_list = client.get(
            "/api/datasets",
            headers=other_headers,
        )
        denied_file = client.get(
            f"/api/datasets/{dataset_id}/file",
            headers=other_headers,
        )
        assert denied_list.status_code == 200
        assert denied_list.json()["datasets"] == []
        assert denied_file.status_code == 404

        saved = client.put(
            "/api/workspace/state",
            headers=headers,
            json={"state": {"charts": [{"id": "chart-1"}]}},
        )
        assert saved.status_code == 200
        client.put(
            "/api/workspace/state",
            headers=headers,
            json={"state": {"sql_saved_queries": [{"id": "query-1"}]}},
        )

    with TestClient(app) as restarted_client:
        restored = restarted_client.get(
            "/api/datasets",
            headers=headers,
        )
        state = restarted_client.get(
            "/api/workspace/state",
            headers=headers,
        )
        assert restored.status_code == 200
        assert [item["id"] for item in restored.json()["datasets"]] == [dataset_id]
        assert restored.json()["datasets"][0]["rows"][0]["revenue"] == 130
        assert state.json()["state"] == {
            "charts": [{"id": "chart-1"}],
            "sql_saved_queries": [{"id": "query-1"}],
        }


def test_legacy_sqlite_databases_copy_only_when_missing(tmp_path, monkeypatch):
    legacy_directory = tmp_path / "legacy"
    persistent_directory = tmp_path / "mounted"
    legacy_directory.mkdir()
    legacy_database = legacy_directory / ".project_workspace.sqlite3"
    with closing(sqlite3.connect(legacy_database)) as connection:
        connection.execute("CREATE TABLE preserved (value TEXT)")
        connection.execute("INSERT INTO preserved VALUES ('existing-projects')")
        connection.commit()

    monkeypatch.setattr(storage_config, "BACKEND_DIR", legacy_directory)
    monkeypatch.setattr(storage_config, "DATA_DIR", persistent_directory)
    monkeypatch.setattr(storage_config, "UPLOAD_DIR", persistent_directory / "uploads")
    storage_config.prepare_storage()

    copied_database = persistent_directory / ".project_workspace.sqlite3"
    with closing(sqlite3.connect(copied_database)) as connection:
        assert connection.execute("SELECT value FROM preserved").fetchone()[0] == "existing-projects"

    with closing(sqlite3.connect(copied_database)) as connection:
        connection.execute("UPDATE preserved SET value = 'destination-data'")
        connection.commit()
    storage_config.prepare_storage()
    with closing(sqlite3.connect(copied_database)) as connection:
        assert connection.execute("SELECT value FROM preserved").fetchone()[0] == "destination-data"


def test_render_requires_mongodb_without_persistent_disk(monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.delenv("QUERYVANCE_DATA_DIR", raising=False)
    monkeypatch.delenv("MONGODB_URI", raising=False)
    try:
        storage_config.prepare_storage()
    except RuntimeError as error:
        assert "MONGODB_URI" in str(error)
    else:
        raise AssertionError("Render startup must require MongoDB.")


def test_render_mongodb_does_not_require_or_create_a_disk(monkeypatch, tmp_path):
    data_directory = tmp_path / "unused-data"
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("MONGODB_URI", "mongodb://example.invalid/test")
    monkeypatch.setattr(storage_config, "DATA_DIR", data_directory)
    monkeypatch.setattr(storage_config, "UPLOAD_DIR", data_directory / "uploads")
    storage_config.prepare_storage()
    assert not data_directory.exists()


def test_render_requires_an_https_frontend_origin(monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("FRONTEND_ORIGINS", "http://localhost:5173")

    try:
        with TestClient(app):
            pass
    except RuntimeError as error:
        assert "FRONTEND_ORIGINS" in str(error)
    else:
        raise AssertionError("Render startup must reject a non-HTTPS frontend origin.")


def test_xlsx_upload_preserves_source_file(tmp_path, monkeypatch):
    database_path = tmp_path / "xlsx.sqlite3"
    upload_directory = tmp_path / "uploads"
    monkeypatch.setattr(storage_config, "AUTH_DB_PATH", tmp_path / "auth.sqlite3")
    monkeypatch.setattr(dataset_store, "DATASET_DB_PATH", database_path)
    monkeypatch.setattr(dataset_store, "UPLOAD_DIR", upload_directory)
    content = io.BytesIO()
    pd.DataFrame([{"department": "Sales", "total": 42}]).to_excel(
        content,
        index=False,
        engine="openpyxl",
    )
    xlsx_content = content.getvalue()

    with TestClient(app) as client:
        headers = create_auth_headers(client)
        uploaded = client.post(
            "/api/datasets/upload",
            headers=headers,
            files={"file": ("totals.xlsx", xlsx_content, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert uploaded.status_code == 200
        assert uploaded.json()["rows"] == [{"department": "Sales", "total": 42}]
        downloaded = client.get(
            f"/api/datasets/{uploaded.json()['id']}/file",
            headers=headers,
        )
        assert downloaded.content == xlsx_content


def test_project_workflow_uses_the_shared_stored_dataset(tmp_path, monkeypatch):
    monkeypatch.setattr(storage_config, "AUTH_DB_PATH", tmp_path / "auth.sqlite3")
    monkeypatch.setattr(project_store, "DB_PATH", tmp_path / "projects.sqlite3")
    monkeypatch.setattr(workspace_sessions, "DB_PATH", tmp_path / "sessions.sqlite3")
    monkeypatch.setattr(dataset_store, "DATASET_DB_PATH", tmp_path / "datasets.sqlite3")
    monkeypatch.setattr(dataset_store, "UPLOAD_DIR", tmp_path / "uploads")
    dataset_id = "shared-sales"

    with TestClient(app) as client:
        headers = create_auth_headers(client)
        stored = client.post(
            "/api/datasets/sync",
            headers=headers,
            json={"datasets": [{
                "id": dataset_id,
                "name": "sales.csv",
                "columns": ["region", "revenue"],
                "rows": [{"region": "West", "revenue": 31}],
            }]},
        )
        assert stored.status_code == 200
        project = client.post(
            "/api/projects",
            headers=headers,
            json={"name": "Shared dataset workflow"},
        ).json()["project"]
        linked = client.post(
            f"/api/projects/{project['id']}/resources",
            headers=headers,
            json={"resource_type": "datasets", "resource": {
                "id": dataset_id,
                "name": "sales.csv",
                "columns": ["region", "revenue"],
            }},
        )
        assert linked.status_code == 200
        assert linked.json()["resources"]["dataset_ids"] == [dataset_id]

        workflow = client.post(
            f"/api/projects/{project['id']}/resources",
            headers=headers,
            json={"resource_type": "workflows", "resource": {
                "id": "shared-source",
                "name": "Read shared data",
                "dataset_id": dataset_id,
                "stages": [
                    {"kind": "dataset"},
                    {"kind": "sql", "sql": "SELECT SUM(revenue) AS revenue FROM dataset"},
                ],
            }},
        )
        assert workflow.status_code == 200
        executed = client.post(
            f"/api/projects/{project['id']}/workflows/shared-source/execute",
            headers=headers,
        )
        assert executed.status_code == 200
        assert executed.json()["stages"][1]["output"]["rows"] == [{"revenue": 31}]


def test_project_resources_survive_a_new_app_lifecycle(tmp_path, monkeypatch):
    monkeypatch.setattr(storage_config, "AUTH_DB_PATH", tmp_path / "auth.sqlite3")
    monkeypatch.setattr(project_store, "DB_PATH", tmp_path / "projects.sqlite3")

    with TestClient(app) as first_client:
        headers = create_auth_headers(first_client)
        created = first_client.post(
            "/api/projects",
            headers=headers,
            json={"name": "Persistent project"},
        )
        project = created.json()["project"]
        saved = first_client.post(
            f"/api/projects/{project['id']}/resources",
            headers=headers,
            json={"resource_type": "saved_queries", "resource": {
                "id": "monthly-revenue",
                "name": "Monthly revenue",
                "sql": "SELECT 1",
            }},
        )
        assert saved.status_code == 200

    with TestClient(app) as restarted_client:
        restored = restarted_client.get(
            f"/api/projects/{project['id']}",
            headers=headers,
        )
        assert restored.status_code == 200
        assert restored.json()["resources"]["saved_queries"][0]["id"] == "monthly-revenue"


def test_mongodb_database_defaults_to_queryvance_ai_without_connecting(monkeypatch):
    from app import mongo_backend

    class FakeDatabase:
        def __init__(self, name):
            self.name = name

    class FakeMongoClient:
        def __init__(self, uri, **kwargs):
            self.uri = uri

        def __getitem__(self, name):
            return FakeDatabase(name)

    monkeypatch.setattr(mongo_backend, "_client", None)
    monkeypatch.setattr(mongo_backend, "MongoClient", FakeMongoClient)
    monkeypatch.setenv("MONGODB_URI", "mongodb+srv://redacted.invalid/example")
    monkeypatch.delenv("MONGODB_DATABASE", raising=False)

    selected = mongo_backend._database()
    assert selected.name == "queryvance_ai"


def test_mongo_auth_load_materializes_existing_document_for_login_query(monkeypatch, caplog):
    from app import auth_store, mongo_backend

    password_hash = auth_store._hash_password("ExistingAccount123")
    user_document = {
        "_id": "existing-user-id",
        "id": "existing-user-id",
        "full_name": "Existing Account",
        "email": "Existing@Example.com ",
        "password_hash": password_hash,
        "owner_key": "redacted-owner-key",
        "role": "Data Analyst",
        "workspace_name": "Existing Workspace",
        "created_at": "2026-01-01T00:00:00+00:00",
        "updated_at": "2026-01-01T00:00:00+00:00",
    }
    users_ddl = """CREATE TABLE users (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        owner_key TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL,
        workspace_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )"""

    class FakeCollection:
        def __init__(self, documents=None, one=None):
            self.documents = documents or []
            self.one = one

        def find_one(self, query):
            return self.one

        def find(self, query, projection):
            return [{key: value for key, value in item.items() if key != "_id"} for item in self.documents]

        def count_documents(self, query):
            return len(self.documents)

    class FakeDatabase:
        def __getitem__(self, name):
            if name == "_qv_sqlite_schemas":
                return FakeCollection(one={"_id": "auth_users", "tables": {"users": users_ddl}})
            if name == "auth_users__users":
                return FakeCollection(documents=[user_document])
            raise AssertionError(f"Unexpected collection requested: {name}")

    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    try:
        caplog.set_level("INFO", logger="app.mongo_backend")
        mongo_backend._load(FakeDatabase(), "auth_users", conn)
        row = conn.execute(
            "SELECT * FROM users WHERE lower(trim(email)) = ?", ("existing@example.com",)
        ).fetchone()
        assert row is not None
        assert row["id"] == "existing-user-id"
        assert row["email"] == "Existing@Example.com "
        assert row["password_hash"] == password_hash
        assert auth_store._verify_password("ExistingAccount123", row["password_hash"])
        assert "schema_present=True users_table_present=True collection_documents=1 sqlite_rows_loaded=1" in caplog.text
        assert "Existing@Example.com" not in caplog.text
        assert password_hash not in caplog.text
    finally:
        conn.close()


def test_mongo_auth_load_refuses_missing_schema_without_writing_existing_users(monkeypatch):
    from app import mongo_backend

    class FakeCollection:
        def __init__(self, documents=0):
            self.documents = documents
            self.write_called = False

        def find_one(self, query):
            return None

        def count_documents(self, query):
            return self.documents

        def delete_many(self, query):
            self.write_called = True

    class FakeDatabase:
        def __init__(self):
            self.schemas = FakeCollection()
            self.users = FakeCollection(documents=1)

        def __getitem__(self, name):
            if name == "_qv_sqlite_schemas":
                return self.schemas
            if name == "auth_users__users":
                return self.users
            raise AssertionError(f"Unexpected collection requested: {name}")

    database = FakeDatabase()
    monkeypatch.setattr(mongo_backend, "_database", lambda: database)

    try:
        with mongo_backend.connect(Path(".auth_users.sqlite3")):
            raise AssertionError("Connection should fail closed before yielding.")
    except RuntimeError as error:
        assert "schema metadata is missing" in str(error)
    else:
        raise AssertionError("Missing auth schema must be rejected.")

    assert database.users.write_called is False
