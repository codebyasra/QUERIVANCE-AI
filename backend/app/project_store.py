import copy
import hashlib
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from app.sql_engine import execute_sql_engine
from app.sql_security import sanitize_sql_error
from app.storage_config import PROJECT_DB_PATH
from app.dataset_store import get_dataset


DB_PATH = PROJECT_DB_PATH
LOCK = threading.RLock()


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


@contextmanager
def _connect() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_project_db() -> None:
    with _connect() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY,
                owner_token_hash TEXT NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL,
                status TEXT NOT NULL,
                archived INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                resources_json TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS project_workflow_runs (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                workflow_id TEXT NOT NULL,
                status TEXT NOT NULL,
                started_at TEXT NOT NULL,
                completed_at TEXT,
                stages_json TEXT NOT NULL,
                result_json TEXT,
                error TEXT,
                FOREIGN KEY(project_id) REFERENCES projects(id)
            )
            """
        )


def default_resources() -> dict[str, Any]:
    return {
        "dataset_ids": [],
        "datasets": [],
        "saved_queries": [],
        "visualizations": [],
        "dashboards": [],
        "workflows": [],
        "reports": [],
    }


def _encode(value: Any) -> str:
    import json
    return json.dumps(value, ensure_ascii=False)


def _decode(value: str) -> Any:
    import json
    return json.loads(value)


def _row_to_project(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "status": row["status"],
        "archived": bool(row["archived"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "resources": _decode(row["resources_json"]),
    }


def _owned_project(project_id: str, owner_token: str) -> sqlite3.Row | None:
    with _connect() as conn:
        row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
    if not row or row["owner_token_hash"] != hash_token(owner_token):
        return None
    return row


def create_project(name: str, description: str = "", owner_token: str | None = None) -> dict[str, Any]:
    cleaned = (name or "").strip()
    if not cleaned:
        raise ValueError("Project name is required.")
    if len(cleaned) > 120:
        raise ValueError("Project name is too long.")
    token = owner_token or str(uuid.uuid4())
    project_id = str(uuid.uuid4())
    now = utc_now()
    with LOCK:
        init_project_db()
        with _connect() as conn:
            conn.execute(
                """
                INSERT INTO projects (
                    id, owner_token_hash, name, description, status, archived,
                    created_at, updated_at, resources_json
                ) VALUES (?, ?, ?, ?, 'active', 0, ?, ?, ?)
                """,
                (project_id, hash_token(token), cleaned, description.strip(), now, now, _encode(default_resources())),
            )
    return {
        "project": get_project(project_id, token),
        "owner_token": token,
    }


def list_projects(owner_token: str) -> list[dict[str, Any]]:
    with LOCK:
        init_project_db()
        with _connect() as conn:
            rows = conn.execute(
                "SELECT * FROM projects WHERE owner_token_hash = ? ORDER BY updated_at DESC",
                (hash_token(owner_token),),
            ).fetchall()
    return [_row_to_project(row) for row in rows]


def get_project(project_id: str, owner_token: str) -> dict[str, Any]:
    row = _owned_project(project_id, owner_token)
    if not row:
        raise PermissionError("Project not found or access denied.")
    return _row_to_project(row)


def update_project(
    project_id: str,
    owner_token: str,
    name: str | None = None,
    description: str | None = None,
    archived: bool | None = None,
) -> dict[str, Any]:
    row = _owned_project(project_id, owner_token)
    if not row:
        raise PermissionError("Project not found or access denied.")
    next_name = row["name"] if name is None else name.strip()
    if not next_name:
        raise ValueError("Project name is required.")
    if len(next_name) > 120:
        raise ValueError("Project name is too long.")
    next_description = row["description"] if description is None else description.strip()
    next_archived = bool(row["archived"]) if archived is None else archived
    now = utc_now()
    with LOCK:
        with _connect() as conn:
            conn.execute(
                """
                UPDATE projects
                SET name = ?, description = ?, archived = ?, status = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    next_name,
                    next_description,
                    1 if next_archived else 0,
                    "archived" if next_archived else "active",
                    now,
                    project_id,
                ),
            )
    return get_project(project_id, owner_token)


def delete_project(project_id: str, owner_token: str) -> None:
    row = _owned_project(project_id, owner_token)
    if not row:
        raise PermissionError("Project not found or access denied.")
    with LOCK:
        with _connect() as conn:
            conn.execute("DELETE FROM project_workflow_runs WHERE project_id = ?", (project_id,))
            conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))


def update_project_resources(
    project_id: str,
    owner_token: str,
    resources: dict[str, Any],
) -> dict[str, Any]:
    row = _owned_project(project_id, owner_token)
    if not row:
        raise PermissionError("Project not found or access denied.")
    existing = _decode(row["resources_json"])
    merged = copy.deepcopy(existing)
    for key, value in resources.items():
        merged[key] = copy.deepcopy(value)
    now = utc_now()
    with LOCK:
        with _connect() as conn:
            conn.execute(
                "UPDATE projects SET resources_json = ?, updated_at = ? WHERE id = ?",
                (_encode(merged), now, project_id),
            )
    return get_project(project_id, owner_token)


def save_project_resource(
    project_id: str,
    owner_token: str,
    resource_type: str,
    resource: dict[str, Any],
) -> dict[str, Any]:
    allowed = {
        "dataset_ids": "dataset_ids",
        "datasets": "datasets",
        "saved_queries": "saved_queries",
        "visualizations": "visualizations",
        "dashboards": "dashboards",
        "workflows": "workflows",
        "reports": "reports",
    }
    key = allowed.get(resource_type)
    if not key:
        raise ValueError("Unsupported project resource type.")
    project = get_project(project_id, owner_token)
    resources = copy.deepcopy(project["resources"])
    items = resources[key]
    if not isinstance(items, list):
        raise ValueError("Project resource collection is invalid.")

    resource_id = str(resource.get("id") or uuid.uuid4())
    saved = copy.deepcopy(resource)
    saved["id"] = resource_id
    saved["updated_at"] = utc_now()
    saved.setdefault("created_at", saved["updated_at"])

    index = next((i for i, item in enumerate(items) if item.get("id") == resource_id), None)
    if index is None:
        items.append(saved)
    else:
        items[index] = saved
    if resource_type == "datasets" and resource_id not in resources["dataset_ids"]:
        resources["dataset_ids"].append(resource_id)
    return update_project_resources(project_id, owner_token, resources)


def delete_project_resource(
    project_id: str,
    owner_token: str,
    resource_type: str,
    resource_id: str,
) -> dict[str, Any]:
    allowed = {"datasets", "saved_queries", "visualizations", "dashboards", "workflows", "reports"}
    if resource_type not in allowed:
        raise ValueError("Unsupported project resource type.")
    project = get_project(project_id, owner_token)
    resources = copy.deepcopy(project["resources"])
    resources[resource_type] = [
        item for item in resources[resource_type]
        if item.get("id") != resource_id
    ]
    if resource_type == "datasets":
        resources["dataset_ids"] = [
            item_id for item_id in resources["dataset_ids"]
            if item_id != resource_id
        ]
    return update_project_resources(project_id, owner_token, resources)


def list_workflow_runs(project_id: str, owner_token: str) -> list[dict[str, Any]]:
    get_project(project_id, owner_token)
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT * FROM project_workflow_runs
            WHERE project_id = ?
            ORDER BY started_at DESC
            """,
            (project_id,),
        ).fetchall()
    return [
        {
            "id": row["id"],
            "project_id": row["project_id"],
            "workflow_id": row["workflow_id"],
            "status": row["status"],
            "started_at": row["started_at"],
            "completed_at": row["completed_at"],
            "stages": _decode(row["stages_json"]),
            "result": _decode(row["result_json"]) if row["result_json"] else None,
            "error": row["error"],
        }
        for row in rows
    ]


def execute_project_workflow(
    project_id: str,
    owner_token: str,
    workflow_id: str,
) -> dict[str, Any]:
    project = get_project(project_id, owner_token)
    workflow = next(
        (item for item in project["resources"]["workflows"] if item.get("id") == workflow_id),
        None,
    )
    if not workflow:
        raise ValueError("Workflow not found in project.")

    run_id = str(uuid.uuid4())
    started_at = utc_now()
    stages = copy.deepcopy(workflow.get("stages") or [])
    stage_results: list[dict[str, Any]] = []

    datasets = copy.deepcopy(project["resources"].get("datasets") or [])
    active_dataset = next(
        (ds for ds in datasets if ds.get("id") == workflow.get("dataset_id")),
        datasets[0] if datasets else None,
    )
    if active_dataset and not isinstance(active_dataset.get("rows"), list):
        stored_dataset = get_dataset(str(active_dataset.get("id")), owner_token)
        if stored_dataset:
            active_dataset = stored_dataset
    if active_dataset and not isinstance(active_dataset.get("rows"), list):
        raise ValueError("The project's source dataset is unavailable.")
    final_result: dict[str, Any] = {}
    error_message: str | None = None

    try:
        for stage in stages:
            kind = str(stage.get("kind") or stage.get("type") or "").lower()
            stage_started = utc_now()
            stage_status = "success"
            stage_output: dict[str, Any] = {}
            try:
                if kind in {"dataset", "source"}:
                    stage_output = {
                        "dataset_id": active_dataset.get("id") if active_dataset else None,
                        "row_count": len(active_dataset.get("rows") or []) if active_dataset else 0,
                    }
                elif kind in {"clean", "cleaning"}:
                    if not active_dataset:
                        raise ValueError("No source dataset is configured for cleaning.")
                    rows = copy.deepcopy(active_dataset.get("rows") or [])
                    cleaned_rows = []
                    seen_rows: set[str] = set()
                    removed_duplicates = 0
                    trimmed_values = 0
                    filled_missing = 0
                    for row in rows:
                        cleaned = {}
                        for key, value in row.items():
                            cleaned_key = str(key).strip()
                            if isinstance(value, str):
                                cleaned_value = value.strip()
                                if cleaned_value != value:
                                    trimmed_values += 1
                            else:
                                cleaned_value = value
                            if cleaned_value is None or cleaned_value == "":
                                cleaned_value = "Unknown"
                                filled_missing += 1
                            cleaned[cleaned_key] = cleaned_value
                        import json
                        fingerprint = json.dumps(cleaned, sort_keys=True, ensure_ascii=False)
                        if fingerprint in seen_rows:
                            removed_duplicates += 1
                            continue
                        seen_rows.add(fingerprint)
                        cleaned_rows.append(cleaned)
                    active_dataset = copy.deepcopy(active_dataset)
                    active_dataset["rows"] = cleaned_rows
                    stage_output = {
                        "row_count": len(cleaned_rows),
                        "removed_duplicates": removed_duplicates,
                        "trimmed_values": trimmed_values,
                        "filled_missing": filled_missing,
                    }
                elif kind in {"sql", "analysis"}:
                    if not active_dataset:
                        raise ValueError("No source dataset is configured for SQL analysis.")
                    sql = str(stage.get("sql") or "SELECT * FROM dataset")
                    stage_output = execute_sql_engine(
                        rows=active_dataset.get("rows") or [],
                        columns=active_dataset.get("columns") or [],
                        dataset_name=active_dataset.get("name") or "dataset",
                        sql=sql,
                    )
                    if stage_output.get("updated_dataset"):
                        active_dataset = {
                            **active_dataset,
                            "columns": stage_output["updated_dataset"]["columns"],
                            "rows": stage_output["updated_dataset"]["rows"],
                        }
                elif kind in {"visualization", "chart"}:
                    chart_id = stage.get("chart_id")
                    chart = next(
                        (
                            item
                            for item in project["resources"]["visualizations"]
                            if item.get("id") == chart_id
                        ),
                        None,
                    )
                    if not chart:
                        raise ValueError("Visualization resource not found.")
                    stage_output = {"chart_id": chart_id, "title": chart.get("title")}
                elif kind in {"dashboard"}:
                    dashboard_id = stage.get("dashboard_id")
                    dashboard = next(
                        (
                            item
                            for item in project["resources"]["dashboards"]
                            if item.get("id") == dashboard_id
                        ),
                        None,
                    )
                    if not dashboard:
                        raise ValueError("Dashboard resource not found.")
                    stage_output = {"dashboard_id": dashboard_id, "title": dashboard.get("title")}
                elif kind in {"report"}:
                    report_id = stage.get("report_id")
                    report = next(
                        (
                            item
                            for item in project["resources"]["reports"]
                            if item.get("id") == report_id
                        ),
                        None,
                    )
                    if not report:
                        raise ValueError("Report resource not found.")
                    stage_output = {"report_id": report_id, "title": report.get("title")}
                else:
                    raise ValueError(f"Unsupported workflow stage: {kind or 'missing'}")
            except Exception as error:
                stage_status = "error"
                stage_output = {"error": sanitize_sql_error(error)}
                error_message = sanitize_sql_error(error)

            stage_results.append({
                "kind": kind,
                "status": stage_status,
                "started_at": stage_started,
                "completed_at": utc_now(),
                "output": stage_output,
            })
            if stage_status == "error":
                break

        if error_message:
            status = "error"
            final_result = {"stages": stage_results}
        else:
            status = "success"
            final_result = {
                "dataset_id": active_dataset.get("id") if active_dataset else None,
                "row_count": len(active_dataset.get("rows") or []) if active_dataset else 0,
                "stages": stage_results,
            }
    except Exception as error:
        status = "error"
        error_message = sanitize_sql_error(error)
        final_result = {"stages": stage_results}

    completed_at = utc_now()
    with LOCK:
        with _connect() as conn:
            conn.execute(
                """
                INSERT INTO project_workflow_runs (
                    id, project_id, workflow_id, status, started_at,
                    completed_at, stages_json, result_json, error
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run_id,
                    project_id,
                    workflow_id,
                    status,
                    started_at,
                    completed_at,
                    _encode(stage_results),
                    _encode(final_result),
                    error_message,
                ),
            )

    return {
        "id": run_id,
        "project_id": project_id,
        "workflow_id": workflow_id,
        "status": status,
        "started_at": started_at,
        "completed_at": completed_at,
        "stages": stage_results,
        "result": final_result,
        "error": error_message,
    }
