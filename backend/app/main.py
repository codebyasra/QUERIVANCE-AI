from contextlib import asynccontextmanager
import os

from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
import pandas as pd
import io
import uuid
from datetime import datetime, timezone
from app.analytics import analyze_dataset, execute_sql, run_analyst_operation, run_query
from app.nl_planner import plan_natural_language
from app.sql_engine import serialize_dataframe
from app.sql_security import classify_sql_statements, sanitize_sql_error, validate_sql_statements
from app.workspace_sessions import (
    apply_sandbox,
    create_session,
    discard_sandbox,
    get_session,
    init_workspace_db,
    run_sandbox_sql,
    sync_workspace_datasets,
    undo_apply,
)
from app.project_store import (
    create_project,
    delete_project,
    delete_project_resource,
    execute_project_workflow,
    list_projects,
    list_workflow_runs,
    get_project,
    init_project_db,
    save_project_resource,
    update_project,
)
from app.dataset_store import (
    delete_dataset,
    get_dataset_file,
    get_workspace_state,
    init_dataset_db,
    list_datasets,
    save_dataset,
    save_workspace_state,
    sync_datasets,
)
from app.storage_config import prepare_storage
from fastapi import Header
from pydantic import BaseModel


@asynccontextmanager
async def lifespan(_: FastAPI):
    if os.environ.get("RENDER"):
        origins = [
            origin.strip().rstrip("/")
            for origin in os.environ.get("FRONTEND_ORIGINS", "").split(",")
            if origin.strip()
        ]
        if not origins or any(
            not origin.startswith("https://") for origin in origins
        ):
            raise RuntimeError(
                "FRONTEND_ORIGINS must contain the HTTPS origin of the deployed frontend."
            )
    prepare_storage()
    init_project_db()
    init_workspace_db()
    init_dataset_db()
    yield


app = FastAPI(
    title="Queryvance AI API",
    description="Backend API for Queryvance AI",
    version="1.0.0",
    lifespan=lifespan,
)

configured_origins = os.environ.get("FRONTEND_ORIGINS", "")
allowed_origins = [
    origin.strip().rstrip("/")
    for origin in configured_origins.split(",")
    if origin.strip()
] or [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class AnalyticsRequest(BaseModel):
    rows: list[dict]
    question: str


class SQLQueryRequest(BaseModel):
    rows: list[dict]
    sql: str
    # Optional: the user's original natural-language question. When present,
    # specific lookups ("display the first name where Cust_id is 2") are
    # answered by the lookup logic instead of the client-supplied SQL.
    question: str | None = None


class AnalystRequest(BaseModel):
    dataset_name: str = "dataset"
    columns: list[str] = []
    rows: list[dict] = []
    tables: dict[str, dict] | None = None
    instruction: str = ""
    sql_override: str | None = None
    confirmed: bool = False
    mismatch_strategy: str | None = None


class WorkspaceCreateRequest(BaseModel):
    datasets: list[dict] = []


class SandboxSQLRequest(BaseModel):
    sql: str
    dataset_id: str | None = None
    confirmed: bool = False


class WorkspaceSyncRequest(BaseModel):
    datasets: list[dict] = []


class StoredDatasetSyncRequest(BaseModel):
    datasets: list[dict] = []


class WorkspaceStateRequest(BaseModel):
    state: dict


class SQLClassifyRequest(BaseModel):
    sql: str


class SQLConversionRequest(BaseModel):
    instruction: str
    columns: list[str] = []
    rows: list[dict] = []
    tables: dict[str, dict] | None = None


class ProjectCreateRequest(BaseModel):
    name: str
    description: str = ""


class ProjectUpdateRequest(BaseModel):
    name: str | None = None
    description: str | None = None
    archived: bool | None = None


class ProjectResourceRequest(BaseModel):
    resource_type: str
    resource: dict


class ProjectResourceDeleteRequest(BaseModel):
    resource_type: str


@app.get("/")
def home():
    return {
        "message": "Welcome to Queryvance AI API",
        "status": "running"
    }


@app.get("/api/health")
def health():
    return {
        "status": "healthy",
        "backend": "FastAPI",
        "application": "Queryvance AI"
    }


@app.post("/api/projects")
def api_create_project(
    request: ProjectCreateRequest,
    x_project_owner_token: str | None = Header(default=None, alias="X-Project-Owner-Token"),
):
    try:
        return create_project(request.name, request.description, x_project_owner_token)
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/projects")
def api_list_projects(
    x_project_owner_token: str = Header(..., alias="X-Project-Owner-Token"),
):
    try:
        return {"projects": list_projects(x_project_owner_token)}
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/projects/{project_id}")
def api_get_project(
    project_id: str,
    x_project_owner_token: str = Header(..., alias="X-Project-Owner-Token"),
):
    try:
        return get_project(project_id, x_project_owner_token)
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.patch("/api/projects/{project_id}")
def api_update_project(
    project_id: str,
    request: ProjectUpdateRequest,
    x_project_owner_token: str = Header(..., alias="X-Project-Owner-Token"),
):
    try:
        return update_project(
            project_id,
            x_project_owner_token,
            name=request.name,
            description=request.description,
            archived=request.archived,
        )
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.delete("/api/projects/{project_id}")
def api_delete_project(
    project_id: str,
    x_project_owner_token: str = Header(..., alias="X-Project-Owner-Token"),
):
    try:
        delete_project(project_id, x_project_owner_token)
        return {"status": "deleted"}
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/projects/{project_id}/resources")
def api_save_project_resource(
    project_id: str,
    request: ProjectResourceRequest,
    x_project_owner_token: str = Header(..., alias="X-Project-Owner-Token"),
):
    try:
        return save_project_resource(
            project_id,
            x_project_owner_token,
            request.resource_type,
            request.resource,
        )
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.delete("/api/projects/{project_id}/resources/{resource_type}/{resource_id}")
def api_delete_project_resource(
    project_id: str,
    resource_type: str,
    resource_id: str,
    x_project_owner_token: str = Header(..., alias="X-Project-Owner-Token"),
):
    try:
        return delete_project_resource(
            project_id,
            x_project_owner_token,
            resource_type,
            resource_id,
        )
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/projects/{project_id}/workflows/{workflow_id}/execute")
def api_execute_project_workflow(
    project_id: str,
    workflow_id: str,
    x_project_owner_token: str = Header(..., alias="X-Project-Owner-Token"),
):
    try:
        return execute_project_workflow(project_id, x_project_owner_token, workflow_id)
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/projects/{project_id}/runs")
def api_list_project_workflow_runs(
    project_id: str,
    x_project_owner_token: str = Header(..., alias="X-Project-Owner-Token"),
):
    try:
        return {"runs": list_workflow_runs(project_id, x_project_owner_token)}
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/sql/classify")
def classify_sql(request: SQLClassifyRequest):
    try:
        infos = classify_sql_statements(request.sql)
        return {
            "status": "success",
            "statements": [
                {
                    "text": info.text,
                    "kind": info.kind,
                    "read_only": info.read_only,
                    "mutating": info.mutating,
                    "destructive": info.destructive,
                    "requires_confirmation": info.requires_confirmation,
                }
                for info in infos
            ],
        }
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/sql/convert")
def convert_natural_language_sql(request: SQLConversionRequest):
    if not request.instruction.strip():
        raise HTTPException(status_code=400, detail="Enter an instruction to convert.")
    try:
        plan = plan_natural_language(
            instruction=request.instruction,
            columns=request.columns,
            rows=request.rows,
            tables=request.tables,
        )
        if plan.status != "ok":
            return {
                "status": plan.status,
                "operation": plan.operation,
                "sql": "",
                "explanation": plan.explanation,
                "error": plan.error,
                "available_columns": plan.available_columns,
                "clarification_options": plan.clarification_options,
            }

        statements = validate_sql_statements(plan.sql)
        classifications = classify_sql_statements("; ".join(statements))
        return {
            "status": "success",
            "operation": plan.operation,
            "sql": "; ".join(statements),
            "explanation": plan.explanation,
            "mutating": plan.mutating or any(item.mutating for item in classifications),
            "destructive": plan.destructive or any(item.destructive for item in classifications),
        }
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/workspaces")
def create_workspace(request: WorkspaceCreateRequest):
    if len(request.datasets) > 100:
        raise HTTPException(status_code=400, detail="A workspace can contain at most 100 tables.")
    try:
        return create_session(request.datasets)
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/workspaces/{session_id}")
def read_workspace(session_id: str, x_workspace_owner_token: str = Header(..., alias="X-Workspace-Owner-Token")):
    try:
        return get_session(session_id, x_workspace_owner_token)
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/workspaces/{session_id}/sandbox/query")
def query_workspace_sandbox(
    session_id: str,
    request: SandboxSQLRequest,
    x_workspace_owner_token: str = Header(..., alias="X-Workspace-Owner-Token"),
):
    try:
        return run_sandbox_sql(
            session_id=session_id,
            owner_token=x_workspace_owner_token,
            sql=request.sql,
            dataset_id=request.dataset_id,
            confirmed=request.confirmed,
        )
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/workspaces/{session_id}/sandbox/discard")
def discard_workspace_sandbox(
    session_id: str,
    x_workspace_owner_token: str = Header(..., alias="X-Workspace-Owner-Token"),
):
    try:
        return discard_sandbox(session_id, x_workspace_owner_token)
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/workspaces/{session_id}/apply")
def apply_workspace_sandbox(
    session_id: str,
    x_workspace_owner_token: str = Header(..., alias="X-Workspace-Owner-Token"),
):
    try:
        return apply_sandbox(session_id, x_workspace_owner_token)
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/workspaces/{session_id}/undo")
def undo_workspace_apply(
    session_id: str,
    x_workspace_owner_token: str = Header(..., alias="X-Workspace-Owner-Token"),
):
    try:
        return undo_apply(session_id, x_workspace_owner_token)
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/workspaces/{session_id}/datasets/sync")
def sync_workspace_dataset_state(
    session_id: str,
    request: WorkspaceSyncRequest,
    x_workspace_owner_token: str = Header(..., alias="X-Workspace-Owner-Token"),
):
    try:
        return sync_workspace_datasets(
            session_id,
            x_workspace_owner_token,
            request.datasets,
        )
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/datasets")
def api_list_datasets(
    x_data_owner_token: str = Header(..., alias="X-Data-Owner-Token"),
):
    try:
        return {"datasets": list_datasets(x_data_owner_token)}
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/datasets/sync")
def api_sync_datasets(
    request: StoredDatasetSyncRequest,
    x_data_owner_token: str = Header(..., alias="X-Data-Owner-Token"),
):
    if len(request.datasets) > 100:
        raise HTTPException(status_code=400, detail="A workspace can contain at most 100 datasets.")
    try:
        return {"datasets": sync_datasets(request.datasets, x_data_owner_token)}
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.delete("/api/datasets/{dataset_id}")
def api_delete_dataset(
    dataset_id: str,
    x_data_owner_token: str = Header(..., alias="X-Data-Owner-Token"),
):
    try:
        if not delete_dataset(dataset_id, x_data_owner_token):
            raise HTTPException(status_code=404, detail="Dataset not found.")
        return {"status": "deleted"}
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/datasets/{dataset_id}/file")
def api_download_dataset_file(
    dataset_id: str,
    x_data_owner_token: str = Header(..., alias="X-Data-Owner-Token"),
):
    try:
        stored_file = get_dataset_file(dataset_id, x_data_owner_token)
        if not stored_file:
            raise HTTPException(status_code=404, detail="Original dataset file not found.")
        path, filename = stored_file
        return FileResponse(path, filename=filename)
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/workspace/state")
def api_get_workspace_state(
    x_data_owner_token: str = Header(..., alias="X-Data-Owner-Token"),
):
    try:
        return {"state": get_workspace_state(x_data_owner_token)}
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.put("/api/workspace/state")
def api_save_workspace_state(
    request: WorkspaceStateRequest,
    x_data_owner_token: str = Header(..., alias="X-Data-Owner-Token"),
):
    try:
        save_workspace_state(x_data_owner_token, request.state)
        return {"status": "saved"}
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/datasets/upload")
async def upload_dataset(
    file: UploadFile = File(...),
    x_data_owner_token: str = Header(..., alias="X-Data-Owner-Token"),
):
    filename = file.filename or "dataset"
    extension = filename.lower().rsplit(".", 1)[-1]

    if extension not in ["csv", "xlsx", "xls"]:
        raise HTTPException(
            status_code=400,
            detail="Only CSV, XLS and XLSX files are supported."
        )

    try:
        content = await file.read(50 * 1024 * 1024 + 1)
        if len(content) > 50 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Dataset files must be 50 MB or smaller.")
        sheets = {}

        if extension == "csv":
            df = pd.read_csv(io.BytesIO(content))
            sheets["Sheet1"] = df
        else:
            excel = pd.ExcelFile(
                io.BytesIO(content),
                engine="xlrd" if extension == "xls" else "openpyxl",
            )
            for sheet_name in excel.sheet_names:
                sheets[sheet_name] = pd.read_excel(
                    io.BytesIO(content),
                    sheet_name=sheet_name,
                    engine="xlrd" if extension == "xls" else "openpyxl",
                )

        if not sheets:
            raise HTTPException(
                status_code=400,
                detail="The uploaded file contains no worksheets."
            )

        sheet_names = list(sheets.keys())
        active_sheet = sheet_names[0]
        cols, records = serialize_dataframe(sheets[active_sheet])

        dataset = {
            "id": str(uuid.uuid4()),
            "name": filename,
            "columns": cols,
            "rows": records,
            "sheetNames": sheet_names,
            "activeSheet": active_sheet,
            "uploadedAt": datetime.now(timezone.utc).isoformat(),
        }
        stored = save_dataset(
            dataset,
            x_data_owner_token,
            file_content=content,
            source_filename=filename,
        )
        return {**stored, "originalFileAvailable": True}

    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(
            status_code=400,
            detail=f"Could not process file: {sanitize_sql_error(error)}"
        )
    finally:
        await file.close()


@app.post("/api/datasets/analyze")
def analyze_data(request: AnalyticsRequest):
    try:
        return analyze_dataset(
            request.rows,
            request.question
        )
    except Exception as error:
        raise HTTPException(
            status_code=400,
            detail=sanitize_sql_error(error)
        )


@app.post("/api/datasets/query")
def run_sql_query(request: SQLQueryRequest):
    try:
        # Real SQL still goes straight to execute_sql(); lookup questions are
        # intercepted first (see analytics.run_query).
        return run_query(
            request.rows,
            request.sql,
            request.question
        )
    except Exception as error:
        raise HTTPException(
            status_code=400,
            detail=sanitize_sql_error(error)
        )


@app.post("/api/datasets/analyst")
def run_data_analyst(request: AnalystRequest):
    try:
        return run_analyst_operation(
            rows=request.rows,
            columns=request.columns,
            dataset_name=request.dataset_name,
            tables=request.tables,
            instruction=request.instruction,
            sql_override=request.sql_override,
            confirmed=request.confirmed,
            mismatch_strategy=request.mismatch_strategy,
            analysis_only=True,
        )
    except Exception as error:
        raise HTTPException(
            status_code=400,
            detail=sanitize_sql_error(error)
        )
