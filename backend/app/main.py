from contextlib import asynccontextmanager
import io
import os
from datetime import datetime, timezone
import uuid

from fastapi import Depends, FastAPI, File, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
import pandas as pd
from pydantic import BaseModel

from app.analytics import analyze_dataset, execute_sql, run_analyst_operation, run_query
from app.assistant_service import generate_assistant_reply
from app.auth_store import (
    authenticate_user,
    init_auth_db,
    register_user,
    request_password_reset,
    reset_user_password,
    revoke_session_token,
    update_user_profile,
    verify_session_token,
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
from app.nl_planner import plan_natural_language
from app.project_store import (
    create_project,
    delete_project,
    delete_project_resource,
    execute_project_workflow,
    get_project,
    init_project_db,
    list_projects,
    list_workflow_runs,
    save_project_resource,
    update_project,
)
from app.sql_engine import serialize_dataframe
from app.sql_security import classify_sql_statements, sanitize_sql_error, validate_sql_statements
from app.storage_config import prepare_storage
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


@asynccontextmanager
async def lifespan(_: FastAPI):
    if os.environ.get("RENDER"):
        origins = [
            origin.strip().rstrip("/")
            for origin in os.environ.get("FRONTEND_ORIGINS", "").split(",")
            if origin.strip()
        ]
        if not origins or any(not origin.startswith("https://") for origin in origins):
            raise RuntimeError(
                "FRONTEND_ORIGINS must contain the HTTPS origin of the deployed frontend."
            )
    prepare_storage()
    if os.environ.get("MONGODB_URI", "").strip():
        from app.mongo_backend import ping
        ping()
    init_auth_db()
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
    allow_origin_regex=(
        None if configured_origins.strip() else r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$"
    ),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _extract_bearer_token(request: Request, authorization: str | None) -> str | None:
    if authorization:
        parts = authorization.strip().split(" ", 1)
        if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
            return parts[1].strip()
    cookie_token = request.cookies.get("qv_auth_token")
    return cookie_token.strip() if cookie_token else None


def require_authenticated_user(
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict:
    token = _extract_bearer_token(request, authorization)
    if not token:
        raise HTTPException(status_code=401, detail="Authentication required. Please sign in.")
    user = verify_session_token(token)
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Your session has expired or is invalid. Please sign in again.",
        )
    return user


def optional_authenticated_user(
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict | None:
    token = _extract_bearer_token(request, authorization)
    if not token:
        return None
    user = verify_session_token(token)
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Your session has expired or is invalid. Please sign in again.",
        )
    return user


# ---------------------------------------------------------------------------
# Request Schemas
# ---------------------------------------------------------------------------

class RegisterRequest(BaseModel):
    full_name: str
    email: str
    password: str


class LoginRequest(BaseModel):
    email: str
    password: str


class ProfileUpdateRequest(BaseModel):
    full_name: str | None = None
    role: str | None = None
    workspace_name: str | None = None


class ForgotPasswordRequest(BaseModel):
    email: str


class ResetPasswordRequest(BaseModel):
    email: str
    token: str
    new_password: str


class AssistantChatMessage(BaseModel):
    role: str
    content: str


class AssistantChatRequest(BaseModel):
    messages: list[AssistantChatMessage]
    current_route: str | None = None


class AnalyticsRequest(BaseModel):
    rows: list[dict]
    question: str


class SQLQueryRequest(BaseModel):
    rows: list[dict]
    sql: str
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


# ---------------------------------------------------------------------------
# Public Endpoints
# ---------------------------------------------------------------------------

@app.get("/")
def home():
    return {
        "message": "Welcome to Queryvance AI API",
        "status": "running",
    }


@app.get("/api/health")
def health():
    result = {
        "status": "healthy",
        "backend": "FastAPI",
        "application": "Queryvance AI",
    }
    if os.environ.get("MONGODB_URI", "").strip():
        from app.mongo_backend import ping
        ping()
        result["database"] = "mongodb"
    else:
        result["database"] = "sqlite-local"
    return result


@app.post("/api/auth/register")
def api_register(request: RegisterRequest):
    try:
        return register_user(request.full_name, request.email, request.password)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@app.post("/api/auth/login")
def api_login(request: LoginRequest):
    try:
        return authenticate_user(request.email, request.password)
    except PermissionError as error:
        raise HTTPException(status_code=401, detail=str(error))
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@app.post("/api/auth/logout")
def api_logout(
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    _user: dict = Depends(require_authenticated_user),
):
    token = _extract_bearer_token(request, authorization)
    if token:
        revoke_session_token(token)
    return {"status": "logged_out"}


@app.get("/api/auth/me")
def api_me(current_user: dict = Depends(require_authenticated_user)):
    return {
        "user": {
            "id": current_user["id"],
            "full_name": current_user["full_name"],
            "email": current_user["email"],
            "role": current_user["role"],
            "workspace_name": current_user["workspace_name"],
            "created_at": current_user["created_at"],
            "updated_at": current_user["updated_at"],
        }
    }


@app.patch("/api/auth/me")
def api_update_me(
    request: ProfileUpdateRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        updated = update_user_profile(
            user_id=current_user["id"],
            full_name=request.full_name,
            role=request.role,
            workspace_name=request.workspace_name,
        )
        return {"user": updated}
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    except PermissionError as error:
        raise HTTPException(status_code=404, detail=str(error))


@app.post("/api/auth/forgot-password")
def api_forgot_password(request: ForgotPasswordRequest):
    try:
        return request_password_reset(request.email)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error))


@app.post("/api/auth/reset-password")
def api_reset_password(request: ResetPasswordRequest):
    try:
        return reset_user_password(request.email, request.token, request.new_password)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@app.post("/api/assistant/chat")
def api_assistant_chat(
    request: AssistantChatRequest,
    current_user: dict | None = Depends(optional_authenticated_user),
):
    if not request.messages or len(request.messages) > 12:
        raise HTTPException(status_code=400, detail="Send between 1 and 12 chat messages.")
    if any(message.role not in {"user", "assistant"} for message in request.messages):
        raise HTTPException(status_code=400, detail="Chat messages must use user or assistant roles.")
    if any(not message.content.strip() or len(message.content) > 4000 for message in request.messages):
        raise HTTPException(status_code=400, detail="Each chat message must contain 1–4000 characters.")
    if sum(len(message.content) for message in request.messages) > 16000:
        raise HTTPException(status_code=400, detail="Chat history is too long. Start a new conversation.")
    try:
        return generate_assistant_reply(
            messages=[{"role": m.role, "content": m.content} for m in request.messages[-12:]],
            current_route=request.current_route,
            is_authenticated=current_user is not None,
        )
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


# ---------------------------------------------------------------------------
# Protected Project Endpoints (Owner-Isolated by Authenticated User)
# ---------------------------------------------------------------------------

@app.post("/api/projects")
def api_create_project(
    request: ProjectCreateRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return create_project(request.name, request.description, current_user["owner_key"])
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/projects")
def api_list_projects(current_user: dict = Depends(require_authenticated_user)):
    try:
        return {"projects": list_projects(current_user["owner_key"])}
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/projects/{project_id}")
def api_get_project(
    project_id: str,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return get_project(project_id, current_user["owner_key"])
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.patch("/api/projects/{project_id}")
def api_update_project(
    project_id: str,
    request: ProjectUpdateRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return update_project(
            project_id,
            current_user["owner_key"],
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
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        delete_project(project_id, current_user["owner_key"])
        return {"status": "deleted"}
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/projects/{project_id}/resources")
def api_save_project_resource(
    project_id: str,
    request: ProjectResourceRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return save_project_resource(
            project_id,
            current_user["owner_key"],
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
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return delete_project_resource(
            project_id,
            current_user["owner_key"],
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
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return execute_project_workflow(project_id, current_user["owner_key"], workflow_id)
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/projects/{project_id}/runs")
def api_list_project_workflow_runs(
    project_id: str,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return {"runs": list_workflow_runs(project_id, current_user["owner_key"])}
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


# ---------------------------------------------------------------------------
# Protected SQL Workspace & Sandbox Endpoints
# ---------------------------------------------------------------------------

@app.post("/api/sql/classify")
def classify_sql(
    request: SQLClassifyRequest,
    _current_user: dict = Depends(require_authenticated_user),
):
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
def convert_natural_language_sql(
    request: SQLConversionRequest,
    _current_user: dict = Depends(require_authenticated_user),
):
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
def create_workspace(
    request: WorkspaceCreateRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    if len(request.datasets) > 100:
        raise HTTPException(status_code=400, detail="A workspace can contain at most 100 tables.")
    try:
        return create_session(request.datasets, owner_token=current_user["owner_key"])
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/workspaces/{session_id}")
def read_workspace(
    session_id: str,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return get_session(session_id, current_user["owner_key"])
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/workspaces/{session_id}/sandbox/query")
def query_workspace_sandbox(
    session_id: str,
    request: SandboxSQLRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return run_sandbox_sql(
            session_id=session_id,
            owner_token=current_user["owner_key"],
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
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return discard_sandbox(session_id, current_user["owner_key"])
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/workspaces/{session_id}/apply")
def apply_workspace_sandbox(
    session_id: str,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return apply_sandbox(session_id, current_user["owner_key"])
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/workspaces/{session_id}/undo")
def undo_workspace_apply(
    session_id: str,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return undo_apply(session_id, current_user["owner_key"])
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
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        return sync_workspace_datasets(
            session_id,
            current_user["owner_key"],
            request.datasets,
        )
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error))
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


# ---------------------------------------------------------------------------
# Protected Dataset & Persistent Workspace State Endpoints
# ---------------------------------------------------------------------------

@app.get("/api/datasets")
def api_list_datasets(current_user: dict = Depends(require_authenticated_user)):
    try:
        return {"datasets": list_datasets(current_user["owner_key"])}
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/datasets/sync")
def api_sync_datasets(
    request: StoredDatasetSyncRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    if len(request.datasets) > 100:
        raise HTTPException(status_code=400, detail="A workspace can contain at most 100 datasets.")
    try:
        return {"datasets": sync_datasets(request.datasets, current_user["owner_key"])}
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.delete("/api/datasets/{dataset_id}")
def api_delete_dataset(
    dataset_id: str,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        if not delete_dataset(dataset_id, current_user["owner_key"]):
            raise HTTPException(status_code=404, detail="Dataset not found.")
        return {"status": "deleted"}
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/datasets/{dataset_id}/file")
def api_download_dataset_file(
    dataset_id: str,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        stored_file = get_dataset_file(dataset_id, current_user["owner_key"])
        if not stored_file:
            raise HTTPException(status_code=404, detail="Original dataset file not found.")
        path, filename = stored_file
        if isinstance(path, bytes):
            return StreamingResponse(
                io.BytesIO(path),
                media_type="application/octet-stream",
                headers={"Content-Disposition": f'attachment; filename="{filename}"'},
            )
        return FileResponse(path, filename=filename)
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.get("/api/workspace/state")
def api_get_workspace_state(current_user: dict = Depends(require_authenticated_user)):
    try:
        return {"state": get_workspace_state(current_user["owner_key"])}
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.put("/api/workspace/state")
def api_save_workspace_state(
    request: WorkspaceStateRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    try:
        save_workspace_state(current_user["owner_key"], request.state)
        return {"status": "saved"}
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/datasets/upload")
async def upload_dataset(
    file: UploadFile = File(...),
    current_user: dict = Depends(require_authenticated_user),
):
    filename = file.filename or "dataset"
    extension = filename.lower().rsplit(".", 1)[-1]

    if extension not in ["csv", "xlsx", "xls"]:
        raise HTTPException(
            status_code=400,
            detail="Only CSV, XLS and XLSX files are supported.",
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
                detail="The uploaded file contains no worksheets.",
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
            current_user["owner_key"],
            file_content=content,
            source_filename=filename,
        )
        return {**stored, "originalFileAvailable": True}

    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(
            status_code=400,
            detail=f"Could not process file: {sanitize_sql_error(error)}",
        )
    finally:
        await file.close()


@app.post("/api/datasets/analyze")
def analyze_data(
    request: AnalyticsRequest,
    _current_user: dict = Depends(require_authenticated_user),
):
    try:
        return analyze_dataset(request.rows, request.question)
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/datasets/query")
def run_sql_query(
    request: SQLQueryRequest,
    _current_user: dict = Depends(require_authenticated_user),
):
    try:
        return run_query(request.rows, request.sql, request.question)
    except Exception as error:
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))


@app.post("/api/datasets/analyst")
def run_data_analyst(
    request: AnalystRequest,
    _current_user: dict = Depends(require_authenticated_user),
):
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
        raise HTTPException(status_code=400, detail=sanitize_sql_error(error))
