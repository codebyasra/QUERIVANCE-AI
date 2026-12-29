from fastapi.testclient import TestClient

from app.main import app
from app.sql_engine import execute_read_only_sql
from app.sql_security import sanitize_sql_error, validate_read_only_sql
from app.test_helpers import create_auth_headers
import time


def test_phase1_read_only_sql_security():
    client = TestClient(app)
    headers = create_auth_headers(client)
    rows = [
        {"id": 1, "name": "Asha", "salary": 50000},
        {"id": 2, "name": "Ravi", "salary": 62000},
        {"id": 3, "name": "Meena", "salary": 58000},
    ]

    response = client.post(
        "/api/datasets/query",
        headers=headers,
        json={"rows": rows, "sql": "WITH totals AS (SELECT SUM(salary) AS total FROM dataset) SELECT * FROM totals"},
    )
    assert response.status_code == 200
    assert response.json()["rows"] == [{"total": 170000}]

    blocked = [
        "INSERT INTO dataset VALUES (4, 'Sam', 70000)",
        "UPDATE dataset SET salary = 0",
        "DELETE FROM dataset",
        "CREATE TABLE copy AS SELECT * FROM dataset",
        "ATTACH 'evil.db'",
        "COPY dataset TO 'out.csv'",
        "SELECT * FROM read_csv('secret.csv')",
        "SELECT * FROM 'secret.csv'",
        "PRAGMA version",
        "SELECT 1; SELECT 2",
    ]
    for sql in blocked:
        try:
            validate_read_only_sql(sql)
            raise AssertionError(f"Expected rejection: {sql}")
        except ValueError:
            pass

        response = client.post(
            "/api/datasets/query",
            headers=headers,
            json={"rows": rows, "sql": sql},
        )
        assert response.status_code == 400, (sql, response.status_code, response.text)

    filesystem_attacks = [
        "SELECT * FROM '/path/to/private_file.csv'",
        "SELECT * FROM read_csv('/path/to/private_file.csv')",
        "SELECT * FROM read_csv_auto('/path/to/private_file.csv')",
        "SELECT * FROM read_parquet('/path/to/private_file.parquet')",
        "SELECT * FROM parquet_scan('/path/to/private_file.parquet')",
        "SELECT * FROM glob('/path/to/*.csv')",
        "SELECT getenv('PRIVATE_TOKEN')",
    ]
    for sql in filesystem_attacks:
        try:
            validate_read_only_sql(sql)
            raise AssertionError(f"Expected filesystem rejection: {sql}")
        except ValueError:
            pass

        response = client.post("/api/datasets/query", json={"rows": rows, "sql": sql}, headers=headers)
        assert response.status_code == 400
        assert "/path/" not in response.json().get("detail", "")

    command_attacks = [
        "ATTACH 'evil.db' AS evil",
        "COPY dataset TO 'out.csv'",
        "INSTALL httpfs",
        "LOAD httpfs",
    ]
    for sql in command_attacks:
        response = client.post("/api/datasets/query", json={"rows": rows, "sql": sql}, headers=headers)
        assert response.status_code == 400

    response = client.post(
        "/api/datasets/query",
        json={"rows": rows, "sql": "SELECT * FROM dataset; SELECT 1"},
        headers=headers,
    )
    assert response.status_code == 400

    user_a = [{"id": 1, "secret": "USER_A_ONLY"}]
    user_b = [{"id": 2, "secret": "USER_B_ONLY"}]
    result_a = client.post("/api/datasets/query", json={"rows": user_a, "sql": "SELECT * FROM dataset"}, headers=headers)
    result_b = client.post("/api/datasets/query", json={"rows": user_b, "sql": "SELECT * FROM dataset"}, headers=headers)
    assert result_a.status_code == 200
    assert result_b.status_code == 200
    assert result_a.json()["rows"] == [{"id": 1, "secret": "USER_A_ONLY"}]
    assert result_b.json()["rows"] == [{"id": 2, "secret": "USER_B_ONLY"}]

    timed_sql = (
        "WITH RECURSIVE cnt(x) AS "
        "(SELECT 1 UNION ALL SELECT x + 1 FROM cnt WHERE x < 100000000) "
        "SELECT sum(x) FROM cnt"
    )
    started = time.perf_counter()
    try:
        execute_read_only_sql(rows=rows, sql=timed_sql)
        raise AssertionError("Expected recursive query to exceed the timeout")
    except Exception as error:
        elapsed = time.perf_counter() - started
        assert elapsed < 12.0, elapsed
        assert "interrupted" in str(error).lower() or "timeout" in str(error).lower()

    try:
        execute_read_only_sql(
            rows=rows,
            sql="SELECT repeat('x', 100000000) AS payload FROM range(100)",
        )
        raise AssertionError("Expected memory-limit pressure to fail")
    except Exception as error:
        message = str(error).lower()
        assert "out of memory" in message or "interrupted" in message

    unsafe_detail = sanitize_sql_error(RuntimeError("Failed at C:\\Users\\Admin\\secret\\private.db"))
    assert "C:\\Users" not in unsafe_detail
    assert "C:/Users" not in unsafe_detail
    assert "[server-path]" in unsafe_detail

    print("PHASE 1 SECURE READ-ONLY SQL TESTS PASSED")


if __name__ == "__main__":
    test_phase1_read_only_sql_security()
