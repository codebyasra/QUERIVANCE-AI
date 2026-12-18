from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
import pandas as pd
import io
import uuid
from datetime import datetime, timezone
from app.analytics import analyze_dataset, execute_sql, run_analyst_operation, run_query
from app.sql_engine import serialize_dataframe
from app.sql_security import classify_sql_statements, sanitize_sql_error
from app.workspace_sessions import (
    apply_sandbox,
    create_session,
    discard_sandbox,
    get_session,
    run_sandbox_sql,
    undo_apply,
)
from fastapi import Header
from pydantic import BaseModel

app = FastAPI(
    title="Queryvance AI API",
    description="Backend API for Queryvance AI",
    version="1.0.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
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


class SQLClassifyRequest(BaseModel):
    sql: str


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


@app.post("/api/datasets/upload")
async def upload_dataset(file: UploadFile = File(...)):
    filename = file.filename or "dataset"
    extension = filename.lower().rsplit(".", 1)[-1]

    if extension not in ["csv", "xlsx", "xls"]:
        raise HTTPException(
            status_code=400,
            detail="Only CSV, XLS and XLSX files are supported."
        )

    try:
        content = await file.read()
        sheets = {}

        if extension == "csv":
            df = pd.read_csv(io.BytesIO(content))
            sheets["Sheet1"] = df
        else:
            excel = pd.ExcelFile(io.BytesIO(content))
            for sheet_name in excel.sheet_names:
                sheets[sheet_name] = pd.read_excel(
                    io.BytesIO(content),
                    sheet_name=sheet_name
                )

        if not sheets:
            raise HTTPException(
                status_code=400,
                detail="The uploaded file contains no worksheets."
            )

        sheet_names = list(sheets.keys())
        active_sheet = sheet_names[0]
        cols, records = serialize_dataframe(sheets[active_sheet])

        return {
            "id": str(uuid.uuid4()),
            "name": filename,
            "columns": cols,
            "rows": records,
            "sheetNames": sheet_names,
            "activeSheet": active_sheet,
            "uploadedAt": datetime.now(timezone.utc).isoformat()
        }

    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(
            status_code=400,
            detail=f"Could not process file: {str(error)}"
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
        )
    except Exception as error:
        raise HTTPException(
            status_code=400,
            detail=sanitize_sql_error(error)
        )
