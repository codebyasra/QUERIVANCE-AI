import sqlite3
import uuid
from contextlib import closing

from fastapi.testclient import TestClient

from app import auth_store, dataset_store, project_store, storage_config, workspace_sessions
from app.main import app


def _isolate_dbs(monkeypatch, tmp_path):
    monkeypatch.setattr(storage_config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(storage_config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(storage_config, "AUTH_DB_PATH", tmp_path / "auth.sqlite3")
    monkeypatch.setattr(dataset_store, "DATASET_DB_PATH", tmp_path / "datasets.sqlite3")
    monkeypatch.setattr(dataset_store, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(project_store, "DB_PATH", tmp_path / "projects.sqlite3")
    monkeypatch.setattr(workspace_sessions, "DB_PATH", tmp_path / "sessions.sqlite3")


def test_auth_register_login_logout_reset_and_protected_routes(tmp_path, monkeypatch):
    _isolate_dbs(monkeypatch, tmp_path)

    with TestClient(app) as client:
        # 1. Protected routes reject unauthenticated requests
        for method, path in (
            ("GET", "/api/auth/me"),
            ("GET", "/api/datasets"),
            ("GET", "/api/projects"),
            ("GET", "/api/workspace/state"),
        ):
            r = client.request(method, path)
            assert r.status_code == 401, (method, path, r.status_code)

        # 2. Weak password rejected
        weak = client.post(
            "/api/auth/register",
            json={"full_name": "Alice", "email": "alice@example.com", "password": "short"},
        )
        assert weak.status_code == 400

        # 3. Register new account
        reg = client.post(
            "/api/auth/register",
            json={"full_name": "Alice Analyst", "email": "alice@example.com", "password": "Password123"},
        )
        assert reg.status_code == 200, reg.text
        token = reg.json()["access_token"]
        assert reg.json()["user"]["email"] == "alice@example.com"

        # Verify password is hashed (never stored in plain text)
        with closing(sqlite3.connect(tmp_path / "auth.sqlite3")) as conn:
            pw_hash = conn.execute(
                "SELECT password_hash FROM users WHERE email = ?", ("alice@example.com",)
            ).fetchone()[0]
            assert pw_hash.startswith("pbkdf2_sha256$")
            assert "Password123" not in pw_hash

        # 4. Duplicate email prevented
        dup = client.post(
            "/api/auth/register",
            json={"full_name": "Alice Two", "email": "ALICE@example.com", "password": "Password123"},
        )
        assert dup.status_code == 400
        assert "already exists" in dup.json()["detail"].lower()

        # 5. Invalid credentials rejected
        bad_login = client.post(
            "/api/auth/login",
            json={"email": "alice@example.com", "password": "WrongPassword1"},
        )
        assert bad_login.status_code == 401

        # 6. Logout revokes session
        me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert me.status_code == 200
        out = client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token}"})
        assert out.status_code == 200
        after_out = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert after_out.status_code == 401

        # 7. Valid login + profile update
        login_res = client.post(
            "/api/auth/login",
            json={"email": "alice@example.com", "password": "Password123"},
        )
        assert login_res.status_code == 200
        active_token = login_res.json()["access_token"]
        upd = client.patch(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {active_token}"},
            json={"full_name": "Alice Updated", "workspace_name": "Alice BI"},
        )
        assert upd.status_code == 200
        assert upd.json()["user"]["full_name"] == "Alice Updated"

        # 8. Forgot password & reset flow
        forgot = client.post("/api/auth/forgot-password", json={"email": "alice@example.com"})
        assert forgot.status_code == 200
        reset_code = forgot.json()["reset_token"]

        reset = client.post(
            "/api/auth/reset-password",
            json={"email": "alice@example.com", "token": reset_code, "new_password": "NewPassword99"},
        )
        assert reset.status_code == 200

        # Old token & old password are now invalid
        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {active_token}"}).status_code == 401
        assert client.post("/api/auth/login", json={"email": "alice@example.com", "password": "Password123"}).status_code == 401

        # New password works; reused reset code fails
        new_login = client.post("/api/auth/login", json={"email": "alice@example.com", "password": "NewPassword99"})
        assert new_login.status_code == 200
        reuse = client.post(
            "/api/auth/reset-password",
            json={"email": "alice@example.com", "token": reset_code, "new_password": "AnotherPass1"},
        )
        assert reuse.status_code == 400


def test_user_data_isolation_and_persistence_across_restarts(tmp_path, monkeypatch):
    _isolate_dbs(monkeypatch, tmp_path)

    with TestClient(app) as client:
        reg_a = client.post(
            "/api/auth/register",
            json={"full_name": "User A", "email": "usera@example.com", "password": "PasswordA1"},
        ).json()
        reg_b = client.post(
            "/api/auth/register",
            json={"full_name": "User B", "email": "userb@example.com", "password": "PasswordB1"},
        ).json()

        hdr_a = {"Authorization": f"Bearer {reg_a['access_token']}"}
        hdr_b = {"Authorization": f"Bearer {reg_b['access_token']}"}

        # User A uploads dataset A and creates Project A
        up_a = client.post(
            "/api/datasets/upload",
            headers=hdr_a,
            files={"file": ("alpha.csv", b"region,rev\nNorth,100\n", "text/csv")},
        )
        assert up_a.status_code == 200
        ds_a_id = up_a.json()["id"]

        proj_a = client.post(
            "/api/projects",
            headers=hdr_a,
            json={"name": "Project Alpha", "description": "User A only"},
        )
        assert proj_a.status_code == 200
        proj_a_id = proj_a.json()["project"]["id"]

        ws_a = client.put(
            "/api/workspace/state",
            headers=hdr_a,
            json={"state": {"charts": [{"id": "chart-a"}]}},
        )
        assert ws_a.status_code == 200

        # User B uploads dataset B and creates Project B
        up_b = client.post(
            "/api/datasets/upload",
            headers=hdr_b,
            files={"file": ("beta.csv", b"region,rev\nSouth,250\n", "text/csv")},
        )
        assert up_b.status_code == 200
        ds_b_id = up_b.json()["id"]

        proj_b = client.post(
            "/api/projects",
            headers=hdr_b,
            json={"name": "Project Beta", "description": "User B only"},
        )
        assert proj_b.status_code == 200

        # Verify strict isolation
        list_a = client.get("/api/datasets", headers=hdr_a).json()["datasets"]
        list_b = client.get("/api/datasets", headers=hdr_b).json()["datasets"]
        assert [d["id"] for d in list_a] == [ds_a_id]
        assert [d["id"] for d in list_b] == [ds_b_id]

        projs_a = client.get("/api/projects", headers=hdr_a).json()["projects"]
        projs_b = client.get("/api/projects", headers=hdr_b).json()["projects"]
        assert [p["name"] for p in projs_a] == ["Project Alpha"]
        assert [p["name"] for p in projs_b] == ["Project Beta"]

        # Cross-user ID tampering must fail (403 / 404)
        assert client.get(f"/api/projects/{proj_a_id}", headers=hdr_b).status_code == 403
        assert client.delete(f"/api/projects/{proj_a_id}", headers=hdr_b).status_code == 403
        assert client.get(f"/api/datasets/{ds_a_id}/file", headers=hdr_b).status_code == 404
        assert client.delete(f"/api/datasets/{ds_a_id}", headers=hdr_b).status_code == 404

    # Simulate app restart + returning user login
    with TestClient(app) as restarted:
        login_a = restarted.post(
            "/api/auth/login",
            json={"email": "usera@example.com", "password": "PasswordA1"},
        )
        assert login_a.status_code == 200
        hdr_a2 = {"Authorization": f"Bearer {login_a.json()['access_token']}"}
        restored_ds = restarted.get("/api/datasets", headers=hdr_a2).json()["datasets"]
        restored_projs = restarted.get("/api/projects", headers=hdr_a2).json()["projects"]
        restored_state = restarted.get("/api/workspace/state", headers=hdr_a2).json()["state"]
        assert [d["id"] for d in restored_ds] == [ds_a_id]
        assert [p["id"] for p in restored_projs] == [proj_a_id]
        assert restored_state == {"charts": [{"id": "chart-a"}]}


def test_legacy_mixed_case_email_can_login_without_changing_password(tmp_path, monkeypatch):
    _isolate_dbs(monkeypatch, tmp_path)

    with TestClient(app) as client:
        registered = client.post(
            "/api/auth/register",
            json={"full_name": "Legacy User", "email": "legacy@example.com", "password": "Password123"},
        )
        assert registered.status_code == 200
        user_id = registered.json()["user"]["id"]

        # Model a pre-normalization record without touching any production data.
        with closing(sqlite3.connect(tmp_path / "auth.sqlite3")) as conn:
            conn.execute(
                "UPDATE users SET email = ? WHERE id = ?",
                (" Legacy@Example.com ", user_id),
            )
            conn.commit()

        login = client.post(
            "/api/auth/login",
            json={"email": "legacy@example.com", "password": "Password123"},
        )
        assert login.status_code == 200
        assert login.json()["user"]["id"] == user_id

        duplicate = client.post(
            "/api/auth/register",
            json={"full_name": "Duplicate User", "email": "LEGACY@example.com", "password": "Password456"},
        )
        assert duplicate.status_code == 400


def test_login_diagnostics_exclude_credentials_and_identifiers(tmp_path, monkeypatch, caplog):
    _isolate_dbs(monkeypatch, tmp_path)
    email = "diagnostic@example.com"
    password = "SecretPassword123"
    caplog.set_level("INFO", logger="app.auth_store")

    with TestClient(app) as client:
        registered = client.post(
            "/api/auth/register",
            json={"full_name": "Diagnostic User", "email": email, "password": password},
        )
        assert registered.status_code == 200
        caplog.clear()

        successful = client.post(
            "/api/auth/login",
            json={"email": email, "password": password},
        )
        assert successful.status_code == 200
        assert "account_found=true password_verified=True" in caplog.text
        assert email not in caplog.text
        assert password not in caplog.text
        caplog.clear()

        failed = client.post(
            "/api/auth/login",
            json={"email": email, "password": "IncorrectPassword123"},
        )
        assert failed.status_code == 401
        assert "account_found=true password_verified=False" in caplog.text
        assert email not in caplog.text
        assert password not in caplog.text
        assert "IncorrectPassword123" not in caplog.text


def test_render_requires_auth_secret_without_touching_data_directory(monkeypatch, tmp_path):
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.delenv("AUTH_SECRET_KEY", raising=False)
    monkeypatch.setattr(storage_config, "DATA_DIR", tmp_path / "var" / "data")

    try:
        auth_store._get_secret_key()
    except RuntimeError as error:
        assert "AUTH_SECRET_KEY is required on Render" in str(error)
    else:
        raise AssertionError("Render must not generate an auth secret on disk.")

    assert not storage_config.DATA_DIR.exists()


def test_local_auth_secret_file_fallback_still_works(monkeypatch, tmp_path):
    monkeypatch.delenv("RENDER", raising=False)
    monkeypatch.delenv("AUTH_SECRET_KEY", raising=False)
    monkeypatch.setattr(storage_config, "DATA_DIR", tmp_path / "local-data")

    secret = auth_store._get_secret_key()
    assert secret
    assert (storage_config.DATA_DIR / ".auth_secret").is_file()
