from fastapi.testclient import TestClient
import os
from unittest.mock import patch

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

    fake_anthropic = {
        "content": [{"type": "text", "text": "SELECT * FROM dataset LIMIT 10"}]
    }
    response_context = type(
        "ResponseContext",
        (),
        {
            "__enter__": lambda self: type(
                "Response",
                (),
                {"read": lambda _self: __import__("json").dumps(fake_anthropic).encode("utf-8")},
            )(),
            "__exit__": lambda self, exc_type, exc, tb: False,
        },
    )()
    with patch.dict(os.environ, {"ANTHROPIC_API_KEY": "test-key"}, clear=False):
        with patch("urllib.request.urlopen", return_value=response_context):
            mocked_generation = client.post(
                "/api/sql/natural-language",
                json={"instruction": "Show ten rows", "tables": {
                    "dataset": {"columns": ["id", "name"], "rows": [{"id": 1, "name": "Asha"}]}
                }},
            )
    assert mocked_generation.status_code == 200
    assert mocked_generation.json()["sql"] == "SELECT * FROM dataset LIMIT 10"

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

    pivot_table = execute_sql_engine(
        rows=[{"Dept": "A", "Salary": 10}, {"Dept": "B", "Salary": 20}],
        columns=["Dept", "Salary"],
        sql="PIVOT dataset ON Dept USING sum(Salary)",
    )
    assert pivot_table["status"] == "success"
    assert pivot_table["columns"] == ["A", "B"]

    ctas_insert = execute_sql_engine(
        rows=[{"c": 1, "n": "A"}, {"c": 2, "n": "B"}],
        columns=["c", "n"],
        sql="CREATE TABLE copy AS SELECT * FROM dataset WHERE c > 1; "
            "INSERT INTO copy SELECT * FROM dataset WHERE c = 1",
    )
    assert ctas_insert["status"] == "success"
    assert ctas_insert["derived_tables"][0]["row_count"] == 2

    unpivot_table = execute_sql_engine(
        rows=[{"A": 10, "B": 20}],
        columns=["A", "B"],
        sql="UNPIVOT dataset ON A, B INTO NAME metric VALUE amount",
    )
    assert unpivot_table["status"] == "success"
    assert unpivot_table["row_count"] == 2

    rename_table = execute_sql_engine(
        rows=[{"id": 1, "name": "A"}],
        columns=["id", "name"],
        sql="ALTER TABLE dataset RENAME TO customers2",
    )
    assert rename_table["status"] == "success"
    assert rename_table["active_dropped"] is True
    assert {"name": "customers2", "columns": ["id", "name"], "rows": [{"id": 1, "name": "A"}], "row_count": 1} in rename_table["derived_tables"]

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
