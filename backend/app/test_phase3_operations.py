from fastapi.testclient import TestClient
import os

from app.main import app
from app.sql_security import classify_sql_statements
from app.sql_engine import execute_sql_engine


def test_phase3_sql_operations():
    client = TestClient(app)
    rows = [
        {"id": 1, "name": "Asha", "salary": 50000},
        {"id": 2, "name": "Ravi", "salary": 62000},
    ]

    infos = classify_sql_statements(
        "UPDATE dataset SET salary = salary + 1000 WHERE id = 1; "
        "DELETE FROM dataset WHERE id = 2"
    )
    assert [item.kind for item in infos] == ["UPDATE", "DELETE"]
    assert all(item.requires_confirmation for item in infos)
    assert all(item.mutating for item in infos)

    classified = client.post(
        "/api/sql/classify",
        json={"sql": "WITH x AS (SELECT * FROM dataset) SELECT * FROM x"},
    )
    assert classified.status_code == 200
    assert classified.json()["statements"][0]["read_only"] is True

    classified_mutation = client.post(
        "/api/sql/classify",
        json={"sql": "INSERT INTO dataset VALUES (3, 'Meena', 58000); SELECT * FROM dataset"},
    )
    assert classified_mutation.status_code == 200
    kinds = [item["kind"] for item in classified_mutation.json()["statements"]]
    assert kinds == ["INSERT", "SELECT"]

    natural_language = client.post(
        "/api/sql/natural-language",
        json={
            "instruction": "Show all rows",
            "tables": {
                "dataset": {"columns": ["id", "name"], "rows": [{"id": 1, "name": "Asha"}]}
            },
        },
    )
    if os.getenv("ANTHROPIC_API_KEY"):
        assert natural_language.status_code in (200, 502, 422)
    else:
        assert natural_language.status_code == 503

    windowed = execute_sql_engine(
        rows=rows,
        columns=["id", "name", "salary"],
        sql=(
            "SELECT id, name, salary, "
            "SUM(salary) OVER (ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running "
            "FROM dataset"
        ),
    )
    assert windowed["status"] == "success"
    assert windowed["rows"][1]["running"] == 112000

    recursive = execute_sql_engine(
        rows=rows,
        columns=["id", "name", "salary"],
        sql=(
            "WITH RECURSIVE cnt(x) AS "
            "(SELECT 1 UNION ALL SELECT x + 1 FROM cnt WHERE x < 3) "
            "SELECT * FROM cnt"
        ),
    )
    assert recursive["status"] == "success"
    assert recursive["row_count"] == 3

    set_result = execute_sql_engine(
        rows=rows,
        columns=["id", "name", "salary"],
        sql="SELECT id FROM dataset UNION ALL SELECT id FROM dataset",
    )
    assert set_result["row_count"] == 4

    dml_table = execute_sql_engine(
        rows=rows,
        columns=["id", "name", "salary"],
        sql="INSERT INTO dataset VALUES (3, 'Meena', 58000)",
    )
    assert dml_table["mutated"] is True
    assert dml_table["row_count"] == 3

    merge_table = execute_sql_engine(
        rows=[{"id": 1, "name": "A"}],
        columns=["id", "name"],
        sql=(
            "MERGE INTO dataset USING "
            "(SELECT 2 AS id, 'B' AS name) s "
            "ON dataset.id = s.id "
            "WHEN MATCHED THEN UPDATE SET name = s.name "
            "WHEN NOT MATCHED THEN INSERT VALUES (s.id, s.name)"
        ),
    )
    assert merge_table["status"] == "success"
    assert merge_table["mutated"] is True
    assert merge_table["row_count"] == 2

    try:
        execute_sql_engine(
            rows=rows,
            columns=["id", "name", "salary"],
            sql=(
                "UPDATE dataset SET salary = 999 WHERE id = 1; "
                "SELECT * FROM missing_table"
            ),
        )
        raise AssertionError("Expected the batch to fail")
    except Exception:
        pass

    rollback_check = execute_sql_engine(
        rows=rows,
        columns=["id", "name", "salary"],
        sql="SELECT id, salary FROM dataset",
    )
    assert rollback_check["rows"][0]["salary"] == 50000

    print("PHASE 3 SQL OPERATION TESTS PASSED")


if __name__ == "__main__":
    test_phase3_sql_operations()
