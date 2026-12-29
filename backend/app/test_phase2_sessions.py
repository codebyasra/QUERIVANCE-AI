from fastapi.testclient import TestClient

from app.main import app
from app.test_helpers import create_auth_headers


def test_phase2_workspace_sessions():
    client = TestClient(app)
    headers = create_auth_headers(client)
    other_headers = create_auth_headers(client)
    customers = {
        "id": "customers",
        "name": "customers.csv",
        "columns": ["id", "name"],
        "rows": [
            {"id": 1, "name": "Asha"},
            {"id": 2, "name": "Ravi"},
        ],
    }
    orders = {
        "id": "orders",
        "name": "orders.csv",
        "columns": ["order_id", "customer_id", "amount"],
        "rows": [
            {"order_id": 10, "customer_id": 1, "amount": 500},
            {"order_id": 11, "customer_id": 1, "amount": 250},
        ],
    }

    created = client.post(
        "/api/workspaces",
        headers=headers,
        json={"datasets": [customers, orders]},
    )
    assert created.status_code == 200, created.text
    session = created.json()
    session_id = session["session_id"]

    fetched = client.get(f"/api/workspaces/{session_id}", headers=headers)
    assert fetched.status_code == 200
    assert len(fetched.json()["original"]) == 2
    assert len(fetched.json()["working"]) == 2
    assert len(fetched.json()["sandbox"]) == 2

    denied = client.get(
        f"/api/workspaces/{session_id}",
        headers=other_headers,
    )
    assert denied.status_code == 403

    joined = client.post(
        f"/api/workspaces/{session_id}/sandbox/query",
        headers=headers,
        json={
            "sql": (
                "SELECT c.name, o.amount "
                "FROM dataset c "
                "INNER JOIN orders o ON c.id = o.customer_id "
                "ORDER BY o.amount DESC"
            ),
            "dataset_id": "customers",
        },
    )
    assert joined.status_code == 200
    assert joined.json()["status"] == "success"
    assert joined.json()["row_count"] == 2

    created_table = client.post(
        f"/api/workspaces/{session_id}/sandbox/query",
        headers=headers,
        json={
            "sql": "CREATE TABLE profitable AS SELECT * FROM dataset WHERE id = 1",
            "dataset_id": "customers",
        },
    )
    assert created_table.status_code == 200
    assert any(ds["name"] == "profitable" for ds in created_table.json()["sandbox"])

    altered_table = client.post(
        f"/api/workspaces/{session_id}/sandbox/query",
        headers=headers,
        json={
            "sql": "ALTER TABLE profitable ADD COLUMN notes VARCHAR",
            "dataset_id": "customers",
        },
    )
    assert altered_table.status_code == 200
    assert altered_table.json()["mutated"] is True
    assert altered_table.json()["affected_rows"] == 1
    assert altered_table.json()["columns"] == ["id", "name", "notes"]
    profitable = next(ds for ds in altered_table.json()["sandbox"] if ds["name"] == "profitable")
    assert "notes" in profitable["columns"]

    updated_table = client.post(
        f"/api/workspaces/{session_id}/sandbox/query",
        headers=headers,
        json={
            "sql": "UPDATE profitable SET notes = 'retained'",
            "dataset_id": "customers",
            "confirmed": True,
        },
    )
    assert updated_table.status_code == 200, updated_table.text
    profitable = next(ds for ds in updated_table.json()["sandbox"] if ds["name"] == "profitable")
    assert profitable["rows"][0]["notes"] == "retained"
    restored_state = client.get(f"/api/workspaces/{session_id}", headers=headers)
    restored_profitable = next(
        ds for ds in restored_state.json()["sandbox"] if ds["name"] == "profitable"
    )
    assert restored_profitable["rows"][0]["notes"] == "retained"

    delete_preview = client.post(
        f"/api/workspaces/{session_id}/sandbox/query",
        headers=headers,
        json={
            "sql": "DELETE FROM dataset WHERE id = 2",
            "dataset_id": "customers",
        },
    )
    assert delete_preview.status_code == 200
    assert delete_preview.json()["confirmation_required"] is True
    assert delete_preview.json()["affected_rows"] == 1

    delete_confirmed = client.post(
        f"/api/workspaces/{session_id}/sandbox/query",
        headers=headers,
        json={
            "sql": "DELETE FROM dataset WHERE id = 2",
            "dataset_id": "customers",
            "confirmed": True,
        },
    )
    assert delete_confirmed.status_code == 200
    sandbox_customers = next(
        ds for ds in delete_confirmed.json()["sandbox"] if ds["id"] == "customers"
    )
    assert len(sandbox_customers["rows"]) == 1

    discarded = client.post(
        f"/api/workspaces/{session_id}/sandbox/discard",
        headers=headers,
    )
    assert discarded.status_code == 200
    assert all(ds["rows"] for ds in discarded.json()["sandbox"])
    reset_customers = next(ds for ds in discarded.json()["sandbox"] if ds["id"] == "customers")
    assert len(reset_customers["rows"]) == 2

    inserted = client.post(
        f"/api/workspaces/{session_id}/sandbox/query",
        headers=headers,
        json={
            "sql": "INSERT INTO dataset VALUES (3, 'Meena')",
            "dataset_id": "customers",
        },
    )
    assert inserted.status_code == 200

    applied = client.post(
        f"/api/workspaces/{session_id}/apply",
        headers=headers,
    )
    assert applied.status_code == 200
    applied_customers = next(ds for ds in applied.json()["working"] if ds["id"] == "customers")
    assert len(applied_customers["rows"]) == 3

    state_after_apply = client.get(f"/api/workspaces/{session_id}", headers=headers).json()
    original_customers = next(ds for ds in state_after_apply["original"] if ds["id"] == "customers")
    assert len(original_customers["rows"]) == 2

    undone = client.post(
        f"/api/workspaces/{session_id}/undo",
        headers=headers,
    )
    assert undone.status_code == 200
    undone_customers = next(ds for ds in undone.json()["working"] if ds["id"] == "customers")
    assert len(undone_customers["rows"]) == 2

    synced = client.post(
        f"/api/workspaces/{session_id}/datasets/sync",
        headers=headers,
        json={
            "datasets": [
                {
                    "id": "customers",
                    "name": "customers.csv",
                    "columns": ["id", "name", "status"],
                    "rows": [{"id": 1, "name": "Asha", "status": "active"}],
                }
            ]
        },
    )
    assert synced.status_code == 200
    assert len(synced.json()["working"]) == 1
    assert "status" in synced.json()["working"][0]["columns"]

    print("PHASE 2 WORKSPACE SESSION TESTS PASSED")


if __name__ == "__main__":
    test_phase2_workspace_sessions()
