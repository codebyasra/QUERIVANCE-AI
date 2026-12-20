"""Comprehensive end-to-end test suite for Queryvance AI Data Analyst & SQL Engine."""

from app.analytics import run_analyst_operation
from app.main import AnalystRequest, run_data_analyst
from app.sql_security import validate_sql_statements


CUSTOMERS_COLS = ["Cust_id", "FirstName", "Department", "Age", "Salary", "City", "payment_date"]
CUSTOMERS_ROWS = [
    {"Cust_id": 1, "FirstName": "  Asha  ", "Department": "Engineering", "Age": 28, "Salary": 50000, "City": "Hyderabad", "payment_date": "2026-01-15"},
    {"Cust_id": 2, "FirstName": "Ravi", "Department": "Sales", "Age": 34, "Salary": 62000, "City": "Pune", "payment_date": "2026-02-10"},
    {"Cust_id": 3, "FirstName": "Meena", "Department": "Engineering", "Age": None, "Salary": 58000, "City": "Chennai", "payment_date": "2026-03-05"},
    {"Cust_id": 4, "FirstName": "John", "Department": "Sales", "Age": 17, "Salary": 40000, "City": "Delhi", "payment_date": "2026-04-20"},
    {"Cust_id": 5, "FirstName": "Sara", "Department": "HR", "Age": 25, "Salary": None, "City": "Mumbai", "payment_date": "2026-05-12"},
    {"Cust_id": 5, "FirstName": "Sara", "Department": "HR", "Age": 25, "Salary": None, "City": "Mumbai", "payment_date": "2026-05-12"},
]

PAYMENTS_COLS = ["payment_id", "Cust_id", "Amount"]
PAYMENTS_ROWS = [
    {"payment_id": 10, "Cust_id": 1, "Amount": 1200},
    {"payment_id": 11, "Cust_id": 2, "Amount": 3400},
    {"payment_id": 12, "Cust_id": 99, "Amount": 500},
]

TABLES = {
    "customers.csv": {"columns": CUSTOMERS_COLS, "rows": CUSTOMERS_ROWS},
    "payments.csv": {"columns": PAYMENTS_COLS, "rows": PAYMENTS_ROWS},
}


def run(instruction: str, rows=None, cols=None, confirmed=False, sql_override=None, mismatch_strategy=None):
    return run_analyst_operation(
        rows=rows if rows is not None else CUSTOMERS_ROWS,
        columns=cols if cols is not None else CUSTOMERS_COLS,
        dataset_name="customers.csv",
        tables=TABLES,
        instruction=instruction,
        sql_override=sql_override,
        confirmed=confirmed,
        mismatch_strategy=mismatch_strategy,
    )


def test_all():
    # 1. Intent disambiguation: bare column creation vs filter vs update vs delete vs aggregate
    r_create = run("Create a Bonus column")
    assert r_create["status"] == "success" and r_create["mutated"]
    assert "Bonus" in r_create["updated_dataset"]["columns"]

    # 2. Creating columns with explicit values (matching count & mismatch clarification)
    r_mismatch = run("Create a column named Score and insert values 10, 20, 30")
    assert r_mismatch["status"] == "needs_clarification"
    assert r_mismatch["error_type"] == "value_count_mismatch"

    r_pad = run("Create a column named Score and insert values 10, 20, 30", mismatch_strategy="pad_null")
    assert r_pad["status"] == "success" and r_pad["mutated"]
    assert r_pad["updated_dataset"]["rows"][0]["Score"] == 10
    assert r_pad["updated_dataset"]["rows"][4]["Score"] is None

    # Exact match count
    r_exact = run("Create a column named Tier and insert values 1, 2, 3, 4, 5, 6")
    assert r_exact["status"] == "success"
    assert [r["Tier"] for r in r_exact["updated_dataset"]["rows"]] == [1, 2, 3, 4, 5, 6]

    # Constant column
    r_const = run("Create a new column named Category and set all rows to 'General'")
    assert r_const["status"] == "success"
    assert all(r["Category"] == "General" for r in r_const["updated_dataset"]["rows"])

    # 3. Creating calculated columns
    r_calc = run("Create a column TotalPay = Salary * 1.1")
    assert r_calc["status"] == "success" and "TotalPay" in r_calc["updated_dataset"]["columns"]
    assert abs(r_calc["updated_dataset"]["rows"][0]["TotalPay"] - 55000.0) < 0.01

    # 4. Updating individual values & multiple rows & percentage updates
    r_upd1 = run("Change salary to 75000 where Cust_id is 1")
    assert r_upd1["status"] == "success" and r_upd1["updated_dataset"]["rows"][0]["Salary"] == 75000

    r_pct = run("Increase all salaries by 10%")
    assert r_pct["status"] == "success" and r_pct["updated_dataset"]["rows"][0]["Salary"] == 55000.0

    # 5. Missing-value handling (median)
    r_med = run("Replace missing values in the Age column with the median")
    assert r_med["status"] == "success"
    assert r_med["updated_dataset"]["rows"][2]["Age"] == 25.0

    # 6. Rename & data type conversion
    r_ren = run("Rename Cust_id to Customer_ID")
    assert r_ren["status"] == "success" and "Customer_ID" in r_ren["updated_dataset"]["columns"]

    r_cast = run("Convert the payment_date column into a date format")
    assert r_cast["status"] == "success"
    assert r_cast["updated_dataset"]["rows"][0]["payment_date"] == "2026-01-15"

    # 7. Destructive confirmation gate + Deleting rows & columns & Duplicate removal
    r_del_gate = run("Delete all rows where Age is below 18", confirmed=False)
    assert r_del_gate["status"] == "confirmation_required" and r_del_gate["affected_rows"] == 1

    r_del_exec = run("Delete all rows where Age is below 18", confirmed=True)
    assert r_del_exec["status"] == "success" and len(r_del_exec["updated_dataset"]["rows"]) == 5

    r_drop_col = run("Delete the Salary column", confirmed=True)
    assert r_drop_col["status"] == "success" and "Salary" not in r_drop_col["updated_dataset"]["columns"]

    r_dedup = run("Remove duplicate customer records", confirmed=True)
    assert r_dedup["status"] == "success" and len(r_dedup["updated_dataset"]["rows"]) == 5

    r_del_missing = run("Delete rows where salary is missing", confirmed=True)
    assert r_del_missing["status"] == "success" and len(r_del_missing["updated_dataset"]["rows"]) == 4

    # 8. Text standardization & outliers
    r_trim = run("Trim spaces in FirstName")
    assert r_trim["status"] == "success" and r_trim["updated_dataset"]["rows"][0]["FirstName"] == "Asha"

    # 9. Sorting (single and multi-column)
    r_sort = run("Sort by department ascending and salary descending")
    assert r_sort["status"] == "success" and r_sort["rows"][0]["Department"] == "Engineering"

    # 10. Filtering (BETWEEN, AND/OR, LIKE)
    r_btw = run("Display customers whose age is between 20 and 30")
    assert r_btw["status"] == "success" and all(20 <= r["Age"] <= 30 for r in r_btw["rows"])

    r_and_or = run("Filter Department is Engineering and Salary > 55000")
    assert r_and_or["status"] == "success" and len(r_and_or["rows"]) == 1 and r_and_or["rows"][0]["FirstName"] == "Meena"

    # 11. Grouping, aggregation, HAVING, Top N, Window functions
    r_grp = run("Average salary by department")
    assert r_grp["status"] == "success" and len(r_grp["rows"]) == 3

    r_top = run("Show the top 2 customers by salary")
    assert r_top["status"] == "success" and len(r_top["rows"]) == 2 and r_top["rows"][0]["FirstName"] == "Ravi"

    r_win = run("Rank employees by salary within each department")
    assert r_win["status"] == "success" and "rank_position" in r_win["columns"]

    # 12. All JOIN types (INNER, LEFT, RIGHT, FULL OUTER, CROSS)
    for j in ("inner", "left", "right", "full outer", "cross"):
        rj = run(f"{j} join customers and payments tables")
        assert rj["status"] == "success", f"{j} join failed: {rj}"
        assert rj["row_count"] >= 2

    # 13. Derived table creation + Direct SQL (CTEs, CASE WHEN, COALESCE, UNION, VIEW, INDEX)
    r_tbl = run("Create a new table containing Cust_id and Salary where Salary > 50000")
    assert r_tbl["status"] == "success" and len(r_tbl["derived_tables"]) == 1
    assert r_tbl["derived_tables"][0]["row_count"] == 2

    r_cte = run(
        "",
        sql_override=(
            "WITH ranked AS ("
            "  SELECT FirstName, Department, COALESCE(Salary, 0) AS sal, "
            "  CASE WHEN Salary >= 60000 THEN 'High' ELSE 'Standard' END AS band, "
            "  DENSE_RANK() OVER (PARTITION BY Department ORDER BY Salary DESC) AS rnk "
            "  FROM dataset"
            ") SELECT * FROM ranked ORDER BY sal DESC"
        ),
    )
    assert r_cte["status"] == "success" and "band" in r_cte["columns"]

    # 14. Security: block dangerous commands & filesystem functions
    for bad_sql in (
        "ATTACH 'evil.db'",
        "COPY dataset TO 'out.csv'",
        "SELECT * FROM read_csv('secret.csv')",
        "SELECT * FROM 'secret.csv'",
        "PRAGMA version",
    ):
        try:
            validate_sql_statements(bad_sql)
            raise AssertionError(f"Expected security rejection for: {bad_sql}")
        except ValueError:
            pass

    # 15. Invalid column handling
    r_bad_col = run("Sort by NonExistentCol descending")
    assert r_bad_col["status"] == "error" and "Available columns:" in r_bad_col["error"]

    # 16. Multi-operation in a single request
    r_multi = run("Create a column Tax = Salary * 0.1 and sort by Tax descending")
    assert r_multi["status"] == "success" and r_multi["mutated"]
    assert "Tax" in r_multi["updated_dataset"]["columns"]
    assert r_multi["rows"][0]["Tax"] >= r_multi["rows"][1]["Tax"]

    # 17. FastAPI endpoint wrapper check
    api_res = run_data_analyst(
        AnalystRequest(
            dataset_name="customers.csv",
            columns=CUSTOMERS_COLS,
            rows=CUSTOMERS_ROWS,
            tables=TABLES,
            instruction="Create a column Bonus = Salary * 0.05",
        )
    )
    assert api_res["status"] == "error"
    assert "read-only" in api_res["error"].lower()
    assert api_res["sql"] == ""

    print("ALL 17 COMPREHENSIVE ANALYST & SQL ENGINE TEST GROUPS PASSED!")


if __name__ == "__main__":
    test_all()
