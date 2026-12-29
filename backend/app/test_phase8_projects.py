from fastapi.testclient import TestClient

from app.main import app
from app.test_helpers import create_auth_headers


def test_phase8_projects():
    client = TestClient(app)
    headers = create_auth_headers(client)
    other_headers = create_auth_headers(client)
    created = client.post(
        "/api/projects",
        headers=headers,
        json={"name": "Revenue Analysis", "description": "Q4 analytics"},
    )
    assert created.status_code == 200
    payload = created.json()
    project = payload["project"]
    project_id = project["id"]

    listed = client.get("/api/projects", headers=headers)
    assert listed.status_code == 200
    assert any(p["id"] == project_id for p in listed.json()["projects"])

    denied = client.get("/api/projects", headers=other_headers)
    assert denied.status_code == 200
    assert not any(p["id"] == project_id for p in denied.json()["projects"])

    renamed = client.patch(
        f"/api/projects/{project_id}",
        headers=headers,
        json={"name": "Revenue Intelligence", "description": "Updated"},
    )
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "Revenue Intelligence"

    dataset = {
        "id": "ds-sales",
        "name": "sales.csv",
        "columns": ["Region", "Revenue"],
        "rows": [
            {"Region": "North", "Revenue": 100},
            {"Region": "South", "Revenue": 250},
        ],
    }
    saved_dataset = client.post(
        f"/api/projects/{project_id}/resources",
        headers=headers,
        json={"resource_type": "datasets", "resource": dataset},
    )
    assert saved_dataset.status_code == 200
    saved_chart = client.post(
        f"/api/projects/{project_id}/resources",
        headers=headers,
        json={"resource_type": "visualizations", "resource": {
            "id": "chart-revenue",
            "title": "Revenue by Region",
            "datasetId": "ds-sales",
            "chartType": "bar",
        }},
    )
    assert saved_chart.status_code == 200
    saved_dashboard = client.post(
        f"/api/projects/{project_id}/resources",
        headers=headers,
        json={"resource_type": "dashboards", "resource": {
            "id": "dashboard-main",
            "title": "Executive Dashboard",
            "widgets": [],
        }},
    )
    assert saved_dashboard.status_code == 200
    saved_report = client.post(
        f"/api/projects/{project_id}/resources",
        headers=headers,
        json={"resource_type": "reports", "resource": {
            "id": "report-exec",
            "title": "Executive Report",
            "sections": [],
        }},
    )
    assert saved_report.status_code == 200
    saved_workflow = client.post(
        f"/api/projects/{project_id}/resources",
        headers=headers,
        json={"resource_type": "workflows", "resource": {
            "id": "wf-main",
            "name": "Sales Pipeline",
            "dataset_id": "ds-sales",
            "stages": [
                {"kind": "dataset"},
                {"kind": "clean"},
                {"kind": "sql", "sql": "SELECT Region, SUM(Revenue) AS revenue FROM dataset GROUP BY Region"},
                {"kind": "visualization", "chart_id": "chart-revenue"},
                {"kind": "dashboard", "dashboard_id": "dashboard-main"},
                {"kind": "report", "report_id": "report-exec"},
            ],
        }},
    )
    assert saved_workflow.status_code == 200

    executed = client.post(
        f"/api/projects/{project_id}/workflows/wf-main/execute",
        headers=headers,
    )
    assert executed.status_code == 200
    assert executed.json()["status"] == "success"
    assert len(executed.json()["stages"]) == 6

    rerun = client.post(
        f"/api/projects/{project_id}/workflows/wf-main/execute",
        headers=headers,
    )
    assert rerun.status_code == 200

    runs = client.get(f"/api/projects/{project_id}/runs", headers=headers)
    assert runs.status_code == 200
    assert len(runs.json()["runs"]) == 2

    archived = client.patch(
        f"/api/projects/{project_id}",
        headers=headers,
        json={"archived": True},
    )
    assert archived.status_code == 200
    assert archived.json()["archived"] is True

    deleted_resource = client.delete(
        f"/api/projects/{project_id}/resources/datasets/ds-sales",
        headers=headers,
    )
    assert deleted_resource.status_code == 200
    assert deleted_resource.json()["resources"]["datasets"] == []

    deleted = client.delete(
        f"/api/projects/{project_id}",
        headers=headers,
    )
    assert deleted.status_code == 200
    assert deleted.json()["status"] == "deleted"
    missing = client.get(f"/api/projects/{project_id}", headers=headers)
    assert missing.status_code == 403

    print("PHASE 8 PROJECT WORKSPACE TESTS PASSED")


if __name__ == "__main__":
    test_phase8_projects()
