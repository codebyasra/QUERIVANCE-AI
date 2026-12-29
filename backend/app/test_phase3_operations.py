from fastapi.testclient import TestClient

from app.main import app
from app.sql_security import classify_sql_statements
from app.sql_engine import execute_sql_engine
from app.test_helpers import create_auth_headers


def test_phase3_sql_operations():
    client = TestClient(app)
    headers = create_auth_headers(client)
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
        headers=headers,
        json={"sql": "WITH x AS (SELECT * FROM dataset) SELECT * FROM x"},
    )
    assert classified.status_code == 200
    assert classified.json()["statements"][0]["read_only"] is True

    classified_mutation = client.post(
        "/api/sql/classify",
        headers=headers,
        json={"sql": "INSERT INTO dataset VALUES (3, 'Meena', 58000); SELECT * FROM dataset"},
    )
    assert classified_mutation.status_code == 200
    kinds = [item["kind"] for item in classified_mutation.json()["statements"]]
    assert kinds == ["INSERT", "SELECT"]

    converted_read = client.post(
        "/api/sql/convert",
        headers=headers,
        json={
            "instruction": "List all rows where salary is greater than 50000",
            "columns": ["id", "name", "salary"],
            "rows": rows,
            "tables": {"employees": {"columns": ["id", "name", "salary"], "rows": rows}},
        },
    )
    assert converted_read.status_code == 200
    assert converted_read.json()["status"] == "success"
    assert converted_read.json()["sql"].upper().startswith("SELECT")

    converted_mutation = client.post(
        "/api/sql/convert",
        headers=headers,
        json={
            "instruction": "Create a column Bonus = Salary * 0.05",
            "columns": ["id", "name", "salary"],
            "rows": rows,
            "tables": {"employees": {"columns": ["id", "name", "salary"], "rows": rows}},
        },
    )
    assert converted_mutation.status_code == 200
    assert converted_mutation.json()["status"] == "success"
    assert converted_mutation.json()["mutating"] is True
    assert "BONUS" in converted_mutation.json()["sql"].upper()
    converted_execution = execute_sql_engine(
        rows=rows,
        columns=["id", "name", "salary"],
        sql=converted_mutation.json()["sql"],
    )
    assert converted_execution["status"] == "success"
    assert converted_execution["updated_dataset"]["columns"][-1] == "Bonus"
    assert [row["Bonus"] for row in converted_execution["rows"]] == [2500.0, 3100.0]

    analyst_mutation = client.post(
        "/api/datasets/analyst",
        headers=headers,
        json={
            "columns": ["id", "name", "salary"],
            "rows": rows,
            "instruction": "Delete all rows",
            "sql_override": "DELETE FROM dataset",
        },
    )
    assert analyst_mutation.status_code == 200
    assert analyst_mutation.json()["status"] == "error"
    assert analyst_mutation.json()["sql"] == ""
    assert "read-only" in analyst_mutation.json()["error"].lower()

    removed_claude_route = client.post(
        "/api/sql/natural-language",
        json={"instruction": "Show all rows"},
    )
    assert removed_claude_route.status_code == 404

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

    try:
        execute_sql_engine(
            rows=[{"id": 1}],
            columns=["id"],
            column_types={"id": "INTEGER); DROP TABLE dataset; --"},
            sql="SELECT * FROM dataset",
        )
        raise AssertionError("Expected invalid persisted column type to be rejected")
    except ValueError as error:
        assert "Unsupported persisted SQL column type" in str(error)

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
    renamed_table = next(table for table in rename_table["derived_tables"] if table["name"] == "customers2")
    assert renamed_table["columns"] == ["id", "name"]
    assert renamed_table["rows"] == [{"id": 1, "name": "A"}]
    assert renamed_table["row_count"] == 1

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
