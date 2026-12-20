import io, json
import uuid
from fastapi.testclient import TestClient
from app.main import app

c = TestClient(app)
csv = """Cust_id,FirstName,LastName,Salary,Employee_ID,City
1,Asha,Rao,50000,21,Hyderabad
2,Ravi,Kumar,62000,22,Pune
3,Meena,Iyer,58000,23,Chennai
4,John,OBrien,71000,24,Delhi
5,Sara,Khan,66000,25,Mumbai
10,Vikram,Singh,80000,30,Hyderabad
,Ghost,NoId,1,31,Pune
"""
up = c.post(
    "/api/datasets/upload",
    headers={"X-Data-Owner-Token": str(uuid.uuid4())},
    files={"file": ("customers.csv", csv, "text/csv")},
)
print("upload:", up.status_code)
rows = up.json()["rows"]
print("Cust_id as uploaded (note floats):", [r["Cust_id"] for r in rows][:4])

def q(label, sql, question=None):
    body = {"rows": rows, "sql": sql}
    if question is not None: body["question"] = question
    r = c.post("/api/datasets/query", json=body)
    j = r.json()
    out = j if r.status_code != 200 else {k: j[k] for k in ("columns","rows","row_count","status") if k in j} | ({"sql": j["sql"]} if "sql" in j else {})
    print(f"\n[{label}] HTTP {r.status_code}\n   {json.dumps(out)[:400]}")
    return r

BAD = "SELECT COUNT(*) AS total_rows FROM dataset"   # what the UI was effectively sending
print("\n=== REQUIRED TEST ===")
r = q("display the first name where Cust_id is 2 (frontend sends wrong COUNT sql + question)",
      BAD, "display the first name where Cust_id is 2")
assert r.status_code == 200 and r.json()["rows"] == [{"FirstName": "Ravi"}] and r.json()["columns"] == ["FirstName"]

print("\n=== other lookup phrasings ===")
assert q("show FirstName", BAD, "Show FirstName where Cust_id is 2.").json()["rows"] == [{"FirstName":"Ravi"}]
assert q("name of customer 5", BAD, "Display the name of customer with ID 5").json()["rows"] == [{"FirstName":"Sara","LastName":"Khan"}]
assert q("all details 10", BAD, "Find all details where Cust_id equals 10").json()["rows"][0]["FirstName"] == "Vikram"
assert q("salary emp 25", BAD, "Show Salary for Employee_ID 25").json()["rows"] == [{"Salary": 66000}]
assert q("NL sent in sql field only", "display the first name where Cust_id is 2").json()["rows"] == [{"FirstName":"Ravi"}]

print("\n=== errors (HTTP 400 with detail, which executeDatasetQuery already surfaces) ===")
assert q("no match", BAD, "display the first name where Cust_id is 999").status_code == 400
assert q("bad column", BAD, "display the nickname where Cust_id is 2").status_code == 400

print("\n=== must NOT break existing behaviour ===")
r = q("plain SQL, no question", "SELECT COUNT(*) AS total_rows FROM dataset"); assert r.json()["rows"] == [{"total_rows": 7}]
r = q("plain SQL + question (typed SQL with WHERE)", "SELECT FirstName FROM dataset WHERE Cust_id = 3",
      "SELECT FirstName FROM dataset WHERE Cust_id = 3"); assert r.json()["rows"] == [{"FirstName": "Meena"}]
r = q("aggregation question falls through to client sql", "SELECT AVG(Salary) AS avg_salary FROM dataset WHERE City = 'Pune'",
      "show average salary where City is Pune"); assert r.status_code == 200 and "avg_salary" in r.json()["rows"][0]
r = q("how many rows (no filter) falls through", "SELECT COUNT(*) AS total_rows FROM dataset", "how many rows are there?"); assert r.json()["rows"] == [{"total_rows": 7}]
r = q("non-SELECT still blocked", "DROP TABLE dataset"); assert r.status_code == 400
r = q("filtered count", BAD, "how many customers where Cust_id is 2"); assert r.json()["rows"] == [{"count": 1}]

print("\n=== /analyze endpoint ===")
r = c.post("/api/datasets/analyze", json={"rows": rows, "question": "display the first name where Cust_id is 2"})
print(r.status_code, {k: r.json()[k] for k in ("status","columns","rows")})
r = c.post("/api/datasets/analyze", json={"rows": rows, "question": "profile this dataset"})
print("profiling unchanged:", r.json()["status"], r.json()["row_count"], r.json()["column_count"])
print("\nALL ASSERTIONS PASSED")
