import os
from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)
customers = {
    "id": "customers",
    "name": "customers.csv",
    "columns": ["customer_id", "customer_name", "city", "spend", "status"],
    "rows": [
        {"customer_id": 1, "customer_name": "Asha", "city": "Hyderabad", "spend": 500, "status": "active"},
        {"customer_id": 2, "customer_name": "Ravi", "city": "Pune", "spend": 620, "status": "active"},
        {"customer_id": 3, "customer_name": "Meena", "city": "Chennai", "spend": 580, "status": "cancelled"},
        {"customer_id": 4, "customer_name": "John", "city": "Delhi", "spend": 710, "status": "active"},
    ],
}
orders = {
    "id": "orders",
    "name": "orders.csv",
    "columns": ["order_id", "customer_id", "amount"],
    "rows": [
        {"order_id": 10, "customer_id": 1, "amount": 900},
        {"order_id": 11, "customer_id": 1, "amount": 250},
        {"order_id": 12, "customer_id": 3, "amount": 400},
    ],
}


def post_workspace_sql(session_id, token, sql, dataset_id="customers", confirmed=False):
    return client.post(
        f"/api/workspaces/{session_id}/sandbox/query",
        headers={"X-Workspace-Owner-Token": token},
        json={"sql": sql, "dataset_id": dataset_id, "confirmed": confirmed},
    )


def test_acceptance():
    created = client.post("/api/workspaces", json={"datasets": [customers, orders]})
    assert created.status_code == 200
    sid = created.json()["session_id"]
    token = created.json()["owner_token"]
    headers = {"X-Workspace-Owner-Token": token}

    fetched = client.get(f"/api/workspaces/{sid}", headers=headers)
    assert fetched.status_code == 200
    assert fetched.json()["original"][0]["columns"][0] == "customer_id"

    denied = client.get(f"/api/workspaces/{sid}", headers={"X-Workspace-Owner-Token": "wrong"})
    assert denied.status_code == 403

    queries = [
        "SELECT * FROM dataset WHERE spend >= 580",
        "SELECT c.customer_name, o.amount FROM dataset c JOIN orders o ON c.customer_id = o.customer_id",
        "SELECT city, SUM(spend) AS total_spend FROM dataset GROUP BY city HAVING SUM(spend) >= 500",
        "WITH active_customers AS (SELECT * FROM dataset WHERE status = 'active') SELECT * FROM active_customers",
        "SELECT * FROM dataset d WHERE spend > (SELECT AVG(spend) FROM dataset)",
        "SELECT customer_name, spend, ROW_NUMBER() OVER (ORDER BY spend DESC) AS rn FROM dataset",
    ]
    for sql in queries:
        response = post_workspace_sql(sid, token, sql)
        assert response.status_code == 200, (sql, response.text)

    insert_response = post_workspace_sql(
        sid, token,
        "INSERT INTO dataset VALUES (5, 'Sam', 'Mumbai', 800, 'active')",
    )
    assert insert_response.status_code == 200

    update_preview = post_workspace_sql(
        sid, token,
        "UPDATE dataset SET spend = spend + 100 WHERE status = 'active'",
    )
    assert update_preview.status_code == 200
    assert update_preview.json()["confirmation_required"] is True
    update_confirmed = post_workspace_sql(
        sid, token,
        "UPDATE dataset SET spend = spend + 100 WHERE status = 'active'",
        confirmed=True,
    )
    assert update_confirmed.status_code == 200

    delete_preview = post_workspace_sql(
        sid, token,
        "DELETE FROM dataset WHERE status = 'cancelled'",
    )
    assert delete_preview.status_code == 200
    assert delete_preview.json()["confirmation_required"] is True
    delete_confirmed = post_workspace_sql(
        sid, token,
        "DELETE FROM dataset WHERE status = 'cancelled'",
        confirmed=True,
    )
    assert delete_confirmed.status_code == 200

    for sql in (
        "CREATE TABLE acceptance_copy AS SELECT * FROM dataset",
        "ALTER TABLE dataset ADD COLUMN loyalty INTEGER",
    ):
        response = post_workspace_sql(sid, token, sql)
        assert response.status_code == 200, (sql, response.text)

    rename_preview = post_workspace_sql(
        sid,
        token,
        "ALTER TABLE dataset RENAME COLUMN loyalty TO loyalty_points",
    )
    assert rename_preview.status_code == 200
    assert rename_preview.json()["confirmation_required"] is True
    rename_confirmed = post_workspace_sql(
        sid,
        token,
        "ALTER TABLE dataset RENAME COLUMN loyalty TO loyalty_points",
        confirmed=True,
    )
    assert rename_confirmed.status_code == 200

    drop_preview = post_workspace_sql(
        sid,
        token,
        "ALTER TABLE dataset DROP COLUMN loyalty_points",
    )
    assert drop_preview.status_code == 200
    assert drop_preview.json()["confirmation_required"] is True
    drop_confirmed = post_workspace_sql(
        sid,
        token,
        "ALTER TABLE dataset DROP COLUMN loyalty_points",
        confirmed=True,
    )
    assert drop_confirmed.status_code == 200

    merge_response = post_workspace_sql(
        sid,
        token,
        "MERGE INTO dataset USING (SELECT 99 AS customer_id, 'Merge User' AS customer_name, "
        "'Delhi' AS city, 500 AS spend, 'active' AS status) s "
        "ON dataset.customer_id = s.customer_id "
        "WHEN MATCHED THEN UPDATE SET customer_name = s.customer_name "
        "WHEN NOT MATCHED THEN INSERT VALUES (s.customer_id, s.customer_name, s.city, s.spend, s.status)",
    )
    assert merge_response.status_code == 200

    pivot_response = post_workspace_sql(
        sid,
        token,
        "PIVOT dataset ON city USING sum(spend)",
    )
    assert pivot_response.status_code == 200

    unpivot_response = post_workspace_sql(
        sid,
        token,
        "UNPIVOT dataset ON spend INTO NAME metric VALUE amount",
    )
    assert unpivot_response.status_code == 200

    set_queries = (
        "SELECT customer_id FROM dataset UNION SELECT customer_id FROM dataset",
        "SELECT customer_id FROM dataset INTERSECT SELECT customer_id FROM dataset",
        "SELECT customer_id FROM dataset EXCEPT SELECT customer_id FROM acceptance_copy",
    )
    for sql in set_queries:
        response = post_workspace_sql(sid, token, sql)
        assert response.status_code == 200, (sql, response.text)

    drop_response = post_workspace_sql(
        sid,
        token,
        "DROP TABLE acceptance_copy",
        confirmed=True,
    )
    assert drop_response.status_code in (200,)

    discarded = client.post(
        f"/api/workspaces/{sid}/sandbox/discard",
        headers=headers,
    )
    assert discarded.status_code == 200
    original_count = len(discarded.json()["original"][0]["rows"])
    sandbox_count = len(discarded.json()["sandbox"][0]["rows"])
    assert sandbox_count == original_count

    insert_before_apply = post_workspace_sql(
        sid,
        token,
        "INSERT INTO dataset VALUES (6, 'Applied User', 'Kolkata', 900, 'active')",
    )
    assert insert_before_apply.status_code == 200
    sandbox_count = len(insert_before_apply.json()["sandbox"][0]["rows"])
    assert sandbox_count == original_count + 1

    applied = client.post(f"/api/workspaces/{sid}/apply", headers=headers)
    assert applied.status_code == 200
    assert len(applied.json()["working"][0]["rows"]) == sandbox_count

    undone = client.post(f"/api/workspaces/{sid}/undo", headers=headers)
    assert undone.status_code == 200
    assert len(undone.json()["working"][0]["rows"]) == original_count

    claude = client.post(
        "/api/sql/natural-language",
        json={"instruction": "Show all active customers", "session_id": sid},
        headers=headers,
    )
    if os.getenv("ANTHROPIC_API_KEY"):
        assert claude.status_code in (200, 502, 422)
    else:
        assert claude.status_code == 503

    cross = client.post("/api/workspaces", json={"datasets": [customers]})
    cross_sid = cross.json()["session_id"]
    cross_token = cross.json()["owner_token"]
    cross_denied = client.post(
        f"/api/workspaces/{cross_sid}/sandbox/query",
        headers={"X-Workspace-Owner-Token": token},
        json={"sql": "SELECT * FROM dataset", "dataset_id": "customers"},
    )
    assert cross_denied.status_code == 403
    cross_ok = client.post(
        f"/api/workspaces/{cross_sid}/sandbox/query",
        headers={"X-Workspace-Owner-Token": cross_token},
        json={"sql": "SELECT * FROM dataset", "dataset_id": "customers"},
    )
    assert cross_ok.status_code == 200

    print("FINAL ACCEPTANCE BACKEND TESTS PASSED")


if __name__ == "__main__":
    test_acceptance()
