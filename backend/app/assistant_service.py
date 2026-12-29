from dataclasses import dataclass
import re
from typing import Any

import duckdb

from app.sql_security import (
    classify_sql_statements,
    sanitize_sql_error,
    validate_read_only_sql,
    validate_sql_statements,
)


@dataclass
class ModuleGuide:
    key: str
    title: str
    route: str
    keywords: tuple[str, ...]
    summary: str
    steps: tuple[str, ...]
    tips: tuple[str, ...] = ()


MODULE_GUIDES: tuple[ModuleGuide, ...] = (
    ModuleGuide(
        key="overview",
        title="Overview Dashboard",
        route="/app/overview",
        keywords=("overview", "home dashboard", "summary dashboard", "kpi cards", "data health", "recent activity"),
        summary=(
            "The Overview page gives a live executive summary across your datasets, documents, "
            "saved charts, verified insights, Data Health completeness bars, and recent activity."
        ),
        steps=(
            "Sign in or create an account, then open Overview from the left sidebar.",
            "Review the 4 summary cards (Datasets, Documents, Saved Charts, Verified Insights) at the top.",
            "Use the chart dropdown in the main chart card to switch between any of your saved visualizations.",
            "Click Auto-Build to generate a custom Dashboard Workspace from your active dataset.",
        ),
    ),
    ModuleGuide(
        key="workspace",
        title="Dashboard Workspace",
        route="/app/workspace",
        keywords=("dashboard workspace", "widget", "drag", "resize", "auto-build", "watchlist", "grid"),
        summary=(
            "Dashboard Workspace is an interactive drag-and-resize grid where you arrange KPI cards, "
            "saved charts, and analyst notes across your workspace."
        ),
        steps=(
            "Open Dashboard Workspace from the sidebar.",
            "Click + Add Widget to pin a KPI card, saved chart, or analyst note.",
            "Click Auto-Build to automatically generate 4 KPIs and 2 charts from your active dataset.",
            "Ensure the toolbar toggle shows Unlocked to drag cards by their grip handle or resize corners, then click Locked to freeze the layout.",
        ),
    ),
    ModuleGuide(
        key="datasets",
        title="My Datasets & Data Analyst",
        route="/app/datasets",
        keywords=("my datasets", "dataset", "upload", "csv", "xlsx", "xls", "excel", "sheet", "profile", "clean", "duplicate", "missing", "data analyst", "ask"),
        summary=(
            "My Datasets lets you upload CSV, XLS, and XLSX workbooks (up to 50 MB), inspect column statistics, "
            "and ask natural-language questions via the read-only AI Data Analyst."
        ),
        steps=(
            "Go to My Datasets and drag-and-drop a .csv, .xls, or .xlsx file (or click to browse).",
            "For multi-sheet Excel workbooks, select the sheet you want to load from the sheet selector.",
            "Switch between Table Preview and Column Statistics to inspect types, missing cells, duplicates, min/max/mean/median.",
            "Ask natural-language questions in the AI Data Analyst panel. For data cleaning and transformations, open SQL Workspace and use its Clean Data or Transform Data builder.",
        ),
        tips=(
            "The AI Data Analyst executes read-only analysis. Review generated cleaning or transformation SQL in SQL Workspace before running it in Sandbox.",
        ),
    ),
    ModuleGuide(
        key="sql_workspace",
        title="SQL Workspace & NL-to-SQL Converter",
        route="/app/sql",
        keywords=("sql workspace", "sql converter", "sandbox", "working", "original", "codemirror", "apply", "discard", "query builder"),
        summary=(
            "SQL Workspace runs full DuckDB SQL queries and dataset mutations safely inside a 3-layer sandbox "
            "(Original, Working, Sandbox) with a CodeMirror SQL editor, Visual SQL Builder, Natural-Language-to-SQL Converter, and Undo."
        ),
        steps=(
            "Open SQL Workspace from the sidebar and select your target table from the table selector (the active table is always aliased as `dataset`).",
            "Type SQL directly in the editor or describe what you want in the Natural-Language-to-SQL Converter and click Convert to SQL.",
            "Click Run SQL to test changes safely in the Sandbox layer (destructive statements like DELETE/DROP/TRUNCATE prompt for confirmation).",
            "Review the updated Sandbox preview, then click Apply to Working to persist changes to your workspace—or Discard Sandbox to revert.",
        ),
    ),
    ModuleGuide(
        key="projects",
        title="Projects & Project Workspace",
        route="/app/projects",
        keywords=("project", "project workspace", "workflow", "archive", "resources", "pipeline"),
        summary=(
            "Project Workspace organizes related datasets, saved SQL queries, visualizations, dashboards, "
            "multi-stage workflows, and reports inside private projects tied to your account."
        ),
        steps=(
            "Open Project Workspace and click New Project, entering a project name and optional description.",
            "Inside the project, link datasets, save SQL queries, attach charts/dashboards/reports, or configure a multi-stage workflow.",
            "Run workflows to execute dataset cleaning, SQL transformations, and reporting stages together and inspect run history.",
        ),
    ),
    ModuleGuide(
        key="documents",
        title="Document Library",
        route="/app/documents",
        keywords=("document", "pdf", "docx", "txt", "md", "rag", "document intelligence", "citation", "chunk"),
        summary=(
            "Document Library indexes uploaded PDF, DOCX, TXT, MD, CSV, and JSON files into searchable sections "
            "so you can run cited question-answering against your policy briefs and reports."
        ),
        steps=(
            "Open Document Library from the sidebar.",
            "Upload a supported file (.pdf, .docx, .txt, .md, .csv, .json) or choose an existing document.",
            "Type a question in the Document Q&A box to retrieve matching passages with file name and page citations.",
        ),
    ),
    ModuleGuide(
        key="visualizations",
        title="Visualizations Studio",
        route="/app/visualizations",
        keywords=("visualization", "chart", "bar", "line", "area", "pie", "donut", "scatter", "pin to workspace", "chart builder"),
        summary=(
            "Visualizations Studio lets you build Bar, Line, Area, Pie, Donut, and Scatter charts from any dataset, "
            "configure aggregation/sort/Top N, export chart data as CSV, and pin charts to your Dashboard Workspace."
        ),
        steps=(
            "Open Visualizations and select a Dataset and Chart Type in the Chart Builder.",
            "Choose your Category (X) and numeric Value (Y) columns, plus Aggregation (Sum, Avg, Count, Min, Max) and Top N.",
            "Click Save Chart to add it to Saved Charts, or Pin to Workspace to place it on your Dashboard Workspace.",
        ),
    ),
    ModuleGuide(
        key="insights",
        title="AI Insights",
        route="/app/insights",
        keywords=("insight", "anomaly", "outlier", "z-score", "correlation", "pearson", "trend"),
        summary=(
            "AI Insights automatically scans your datasets for statistical Z-score outliers, duplicate rows, "
            "missing cells, period-over-period trends, and Pearson correlations with supporting row evidence."
        ),
        steps=(
            "Open AI Insights from the sidebar.",
            "Filter findings by Category (Anomaly, Trend, Data Quality, Correlation), Dataset, or Severity.",
            "Click Pin to Report on any finding to include it when drafting executive reports.",
        ),
    ),
    ModuleGuide(
        key="reports",
        title="Reports & Quality Watchlist",
        route="/app/reports",
        keywords=("report", "pdf", "markdown", "export pdf", "auto-draft", "quality watchlist"),
        summary=(
            "Reports lets you compose structured executive briefings combining an Executive Summary, embedded charts, "
            "pinned insights, and the Quality Watchlist—ready to export as Markdown or print-ready PDF."
        ),
        steps=(
            "Open Reports and select an existing draft or click New Report.",
            "Use Append Content on the left to add narrative sections, saved charts, or pinned insights, or click Auto-Draft.",
            "Reorder sections with the arrow controls, click Save, then click Export PDF or Markdown.",
        ),
    ),
    ModuleGuide(
        key="account",
        title="Account, Authentication & Settings",
        route="/app/settings",
        keywords=("account", "setting", "profile", "sign in", "login", "sign up", "register", "password", "forgot password", "logout", "sign out", "session"),
        summary=(
            "Queryvance AI uses account-based authentication so every user's datasets, projects, SQL sessions, "
            "charts, and reports are stored privately. You can manage your profile, theme, backend connection check, and session from Settings."
        ),
        steps=(
            "Click Get Started (/signup) to create an account with your full name, email, and a password (8+ characters with at least one letter and one number).",
            "Sign in at /signin to access the protected /app dashboard; use Forgot Password on /signin if you need to reset your password.",
            "Inside /app/settings, update your Display Name, Role, Workspace Name, Color Theme, or click Test FastAPI Connection to verify backend health.",
        ),
    ),
)

_SENSITIVE_PATTERNS = re.compile(
    r"\b(secret|api[_\s-]?key|password[_\s-]?hash|owner[_\s-]?key|auth[_\s-]?secret|"
    r"token[_\s-]?hash|private[_\s-]?data|other\s+users?|all\s+users?|dump\s+(?:db|database|users)|"
    r"credentials|env\s+vars?|environment\s+variables?\s+values?)\b",
    re.I,
)


def _check_safe_diagnostics() -> dict[str, Any]:
    """Collect safe, non-sensitive backend runtime diagnostics."""
    duckdb_ok = False
    duckdb_ver = "unknown"
    try:
        duckdb_ver = str(getattr(duckdb, "__version__", "installed"))
        conn = duckdb.connect(":memory:", config={"enable_external_access": "false"})
        conn.execute("SELECT 1").fetchone()
        conn.close()
        duckdb_ok = True
    except Exception:
        duckdb_ok = False
    return {
        "backend_online": True,
        "duckdb_operational": duckdb_ok,
        "duckdb_version": duckdb_ver,
    }


def _extract_sql_snippet(text: str) -> str | None:
    # 1. Fenced code block ```sql ... ```
    m_fence = re.search(r"```(?:sql)?\s*([\s\S]+?)```", text, re.I)
    if m_fence:
        return m_fence.group(1).strip()

    # 2. Inline SQL starting with SELECT / WITH / CREATE / ALTER / UPDATE / DELETE / INSERT / DROP / TRUNCATE
    for line in text.splitlines():
        s = line.strip()
        if re.match(
            r"^(?:select\s+.+\bfrom\b|with\s+[A-Za-z_\"][A-Za-z0-9_\"]*\s*(?:\([^)]*\))?\s*as\s*\(|create\s+(?:table|view|index)\b|alter\s+table\b|update\s+[A-Za-z_\"][A-Za-z0-9_\"]*\s+set\b|delete\s+from\b|insert\s+into\b|drop\s+(?:table|view|index)\b|truncate\s+)",
            s,
            re.I,
        ):
            return s.rstrip(";")

    m_inline = re.search(
        r"\b((?:SELECT\s+.+?\bFROM\b|WITH\s+[A-Za-z_\"][A-Za-z0-9_\"]*\s*(?:\([^)]*\))?\s*AS\s*\(|UPDATE\s+[A-Za-z_\"][A-Za-z0-9_\"]*\s+SET\b|DELETE\s+FROM\b|INSERT\s+INTO\b|ALTER\s+TABLE\b|CREATE\s+(?:TABLE|VIEW|INDEX)\b)[^?\n]+)",
        text,
        re.I,
    )
    if m_inline:
        return m_inline.group(1).strip().rstrip(";")
    return None


def _diagnose_sql_issue(text: str, sql_snippet: str | None) -> str:
    lower = text.lower()
    confirmed: list[str] = []
    possible: list[str] = []
    steps: list[str] = []
    suggested_sql: str | None = None

    if sql_snippet:
        # Check security & read-only rules first
        try:
            stmts = validate_sql_statements(sql_snippet)
            classes = classify_sql_statements("; ".join(stmts))
            if any(not c.read_only for c in classes):
                if "analyst" in lower or "/api/datasets/analyst" in lower or "read-only" in lower:
                    confirmed.append(
                        "Confirmed cause: The AI Data Analyst (/app/datasets) only allows read-only SELECT/WITH queries, "
                        "so mutating statements (INSERT/UPDATE/DELETE/ALTER/CREATE/DROP) are rejected there."
                    )
                    steps.append("Open **SQL Workspace** (`/app/sql`) instead—it supports full mutating SQL inside a safe Sandbox.")
                else:
                    confirmed.append(
                        "Your SQL syntax passes statement validation and is classified as a mutating operation "
                        "(use **SQL Workspace** `/app/sql` to run it safely in the Sandbox layer)."
                    )
        except Exception as exc:
            confirmed.append(f"Confirmed SQL validation/parser issue: {sanitize_sql_error(exc)}")

        # Check read-only validation error if user mentioned Data Analyst
        if "read-only" in lower or "data analyst" in lower:
            try:
                validate_read_only_sql(sql_snippet)
            except ValueError as exc:
                if not confirmed:
                    confirmed.append(f"Confirmed cause: {sanitize_sql_error(exc)}")

        # Check common DuckDB syntax/semantic issues and propose a corrected query
        fixed = sql_snippet
        fix_notes: list[str] = []

        # Wrong table name instead of `dataset` or uploaded table
        m_from = re.search(r"\bFROM\s+([A-Za-z_][A-Za-z0-9_]*)\b", fixed, re.I)
        if m_from and m_from.group(1).lower() not in ("dataset",) and (
            "does not exist" in lower or "catalog error" in lower or "table with name" in lower
        ):
            bad_tbl = m_from.group(1)
            confirmed.append(
                f"Confirmed cause (from error): DuckDB could not find table `{bad_tbl}`. "
                "The currently active dataset is always registered as `dataset` (or its filename without extension)."
            )
            fixed = re.sub(rf"\bFROM\s+{re.escape(bad_tbl)}\b", "FROM dataset", fixed, count=1, flags=re.I)
            fix_notes.append(f"Replaced `{bad_tbl}` with `dataset`.")

        # Unquoted string in WHERE col = word (e.g. WHERE status = active)
        m_unquoted = re.search(
            r"\bWHERE\s+([A-Za-z_\"][A-Za-z0-9_\"]*)\s*=\s*([A-Za-z][A-Za-z0-9_-]*)\b",
            fixed,
            re.I,
        )
        if m_unquoted and m_unquoted.group(2).upper() not in ("NULL", "TRUE", "FALSE"):
            val = m_unquoted.group(2)
            possible.append(
                f"Possible cause: `{val}` appears unquoted after `=`, so DuckDB treats it as a column name instead of text."
            )
            fixed = fixed[: m_unquoted.start(2)] + f"'{val}'" + fixed[m_unquoted.end(2) :]
            fix_notes.append(f"Quoted text literal `'{val}'`.")

        # Double quotes used for string literal e.g. WHERE city = "Pune"
        m_dquote_val = re.search(r'(=\s*)"([^"]+)"', fixed)
        if m_dquote_val:
            possible.append(
                "Possible cause: Double quotes (`\"...\"`) denote column/table identifiers in DuckDB, while text values must use single quotes (`'...'`)."
            )
            fixed = fixed[: m_dquote_val.start(2) - 1] + f"'{m_dquote_val.group(2)}'" + fixed[m_dquote_val.end(2) + 1 :]
            fix_notes.append("Converted double-quoted literal to single quotes.")

        # Missing spaces / trailing comma before FROM
        if re.search(r",\s*FROM\b", fixed, re.I):
            confirmed.append("Confirmed syntax issue: Extra trailing comma right before `FROM`.")
            fixed = re.sub(r",\s*FROM\b", " FROM", fixed, flags=re.I)
            fix_notes.append("Removed trailing comma before `FROM`.")

        # Aggregate inside WHERE instead of HAVING
        if re.search(r"\bWHERE\b[^;]*\b(?:SUM|AVG|COUNT|MIN|MAX)\s*\(", fixed, re.I):
            confirmed.append(
                "Confirmed SQL rule violation: Aggregate functions (`SUM`, `AVG`, `COUNT`, `MIN`, `MAX`) cannot be used in `WHERE`; they belong in `HAVING` after `GROUP BY`."
            )
            fix_notes.append("Move aggregate filter conditions from `WHERE` into `HAVING`.")

        # Run parser check in DuckDB (against dummy empty statement parse via EXPLAIN/PREPARE)
        try:
            conn = duckdb.connect(":memory:", config={"enable_external_access": "false"})
            try:
                conn.execute(f"EXPLAIN {fixed}")
            except Exception as parse_exc:
                err_s = sanitize_sql_error(parse_exc)
                if "Parser Error" in err_s:
                    confirmed.append(f"Confirmed DuckDB parser error in query: {err_s}")
            finally:
                conn.close()
        except Exception:
            pass

        if fix_notes and fixed != sql_snippet:
            suggested_sql = fixed

    # Handle DuckDB error messages even without a pasted SQL snippet
    if "column" in lower and ("not found" in lower or "binder error" in lower or "does not have a column" in lower):
        confirmed.append(
            "Confirmed cause: Referenced column name does not match any column in the active dataset (Binder Error)."
        )
        steps.extend([
            "Check exact column spelling and case in **My Datasets → Table Preview** or the **SQL Workspace** table schema list.",
            "Wrap column names containing spaces or special characters in double quotes, e.g. `\"Total Revenue\"`.",
            "If you joined multiple tables, qualify ambiguous columns with their table alias (e.g. `a.customer_id`).",
        ])
    elif "parser error" in lower or "syntax error" in lower:
        confirmed.append("Confirmed cause: DuckDB SQL syntax error (missing quote, comma, parenthesis, or misspelled SQL keyword).")
        steps.extend([
            "Ensure text values use single quotes (`'Active'`), while column/table names with spaces use double quotes (`\"First Name\"`).",
            "Verify every opening `(` has a matching `)` and there is no trailing comma before `FROM`.",
            "Run a minimal `SELECT * FROM dataset LIMIT 10` first to confirm the table loads, then add clauses step-by-step.",
        ])
    elif "catalog error" in lower or ("table" in lower and "does not exist" in lower):
        confirmed.append("Confirmed cause: The SQL query references a table name that is not registered in the current session.")
        steps.extend([
            "In **SQL Workspace** or **Data Analyst**, use `dataset` for the currently selected table.",
            "For multi-table JOINs, check the exact sanitized table names listed in **SQL Workspace → Available Tables** (filenames without `.csv`/`.xlsx` extensions).",
            "If you created a derived table inside SQL Workspace Sandbox, ensure it was created in the current session or clicked **Apply to Working**.",
        ])
    elif "not allowed" in lower or "read-only" in lower or "only select" in lower:
        confirmed.append(
            "Confirmed cause: Security/mode restriction triggered—either a mutating/DDL command was sent to the read-only Data Analyst, "
            "or a blocked filesystem/system function (`read_csv`, `ATTACH`, `COPY`, `PRAGMA`) was used."
        )
        steps.extend([
            "For **UPDATE / DELETE / INSERT / CREATE / ALTER**, switch from My Datasets' AI Data Analyst to **SQL Workspace** (`/app/sql`).",
            "Never use `FROM 'file.csv'` or `read_csv(...)` in SQL—upload files through **My Datasets** so they register safely as tables.",
            "Remove extra semicolons when running single-statement read-only queries in Data Analyst.",
        ])
    elif not sql_snippet and not any(k in lower for k in ("binder", "parser", "catalog", "read-only", "not allowed", "syntax")):
        return (
            "I can help diagnose and fix your SQL error right away. To pinpoint the confirmed cause:\n\n"
            "1. Please paste the **exact SQL query** you ran.\n"
            "2. Please share the **exact error message** shown in Data Analyst or SQL Workspace.\n\n"
            "Common quick checks:\n"
            "- Use `dataset` as the table name for the active dataset.\n"
            "- Wrap text literals in single quotes (`'North'`) and column names with spaces in double quotes (`\"Units Sold\"`).\n"
            "- Use **SQL Workspace** (`/app/sql`) for `UPDATE`, `DELETE`, `ALTER`, or `CREATE TABLE` operations."
        )

    if not steps:
        steps = [
            "Review the highlighted cause above and verify column/table names in the schema panel.",
            "Test the corrected SQL query in **SQL Workspace** (`/app/sql`) using the Sandbox layer first.",
        ]

    sections: list[str] = []
    if confirmed:
        sections.append("\n".join(confirmed))
    if possible:
        sections.append("\n".join(possible))
    if suggested_sql:
        sections.append(f"**Suggested SQL fix:**\n```sql\n{suggested_sql}\n```")
    sections.append("**Steps to resolve:**\n" + "\n".join(f"{i + 1}. {s}" for i, s in enumerate(steps)))
    return "\n\n".join(sections)


def _troubleshoot_issue(text: str, history_text: str, current_route: str | None) -> str | None:
    combined = f"{history_text}\n{text}".lower()
    lower = text.lower()
    sql_snippet = _extract_sql_snippet(text) or _extract_sql_snippet(history_text)

    # 1. SQL errors / syntax / DuckDB / query failures
    if sql_snippet or any(
        k in lower
        for k in (
            "sql error",
            "query fail",
            "query error",
            "syntax error",
            "binder error",
            "catalog error",
            "parser error",
            "duckdb",
            "incorrect sql",
            "wrong sql",
            "sql not working",
            "only select",
            "not allowed",
        )
    ):
        return _diagnose_sql_issue(text, sql_snippet)

    # 2. Upload failures (CSV / Excel / File size / Corrupted / Format)
    if any(k in lower for k in ("upload", "csv", "xlsx", "xls", "excel", "file size", "50 mb", "413", "corrupt", "workbook", "sheet")):
        confirmed: list[str] = []
        possible: list[str] = []
        if "413" in lower or "too large" in lower or "size" in lower:
            confirmed.append(
                "Confirmed limit: Backend uploads (`/api/datasets/upload`) reject files larger than **50 MB** (HTTP 413)."
            )
        elif any(ext in lower for ext in (".json", ".parquet", ".tsv", ".pdf", ".docx", "unsupported")):
            if "document" in combined:
                confirmed.append(
                    "Confirmed format rules: **Document Library** accepts `.pdf`, `.docx`, `.txt`, `.md`, `.csv`, `.json`; "
                    "**My Datasets** only accepts `.csv`, `.xls`, and `.xlsx`."
                )
            else:
                confirmed.append(
                    "Confirmed cause: **My Datasets** only accepts `.csv`, `.xls`, and `.xlsx` files. Other formats trigger HTTP 400 (`Only CSV, XLS and XLSX files are supported`)."
                )
        elif any(k in lower for k in ("failed", "error", "corrupt", "not working", "can't upload", "cannot upload")):
            possible.extend([
                "Possible cause 1: Unsupported file extension (only `.csv`, `.xls`, `.xlsx` are accepted for datasets).",
                "Possible cause 2: File exceeds the **50 MB** upload cap or contains an empty worksheet (`The uploaded file contains no worksheets`).",
                "Possible cause 3: Corrupted Excel binary, password-protected workbook, or malformed CSV encoding/delimiters.",
                "Possible cause 4: You are not signed in or the backend API is unreachable (HTTP 401 or network error).",
            ])
        else:
            return None  # Let general dataset guide handle "how do I upload"

        steps = [
            "Confirm you are signed in and upload via **My Datasets** (`/app/datasets`) using `.csv`, `.xls`, or `.xlsx` under **50 MB**.",
            "If using Excel, remove password protection, ensure at least one non-empty sheet exists, and pick the sheet from the **Excel Workbook Sheets** bar after upload.",
            "If using CSV, re-save as UTF-8 CSV with standard comma separators and a header row on line 1.",
            "If an error banner appears, paste the exact error message here so I can pinpoint the confirmed cause.",
        ]
        parts = confirmed + possible
        return "\n\n".join(parts) + "\n\n**Steps to resolve:**\n" + "\n".join(
            f"{i + 1}. {s}" for i, s in enumerate(steps)
        )

    # 3. Backend API / Connection / CORS / Server errors
    if any(
        k in lower
        for k in (
            "failed to fetch",
            "networkerror",
            "cors",
            "backend",
            "server error",
            "500",
            "502",
            "503",
            "connection",
            "unreachable",
            "api fail",
            "api error",
            "port 8000",
            "uvicorn",
        )
    ):
        diag = _check_safe_diagnostics()
        return (
            f"**Confirmed diagnostics (current server):** This assistant reached the FastAPI backend (`backend_online: {diag['backend_online']}`, `duckdb_operational: {diag['duckdb_operational']}`).\n\n"
            "**Possible causes for frontend-to-backend failures:**\n"
            "- `VITE_API_BASE_URL` in your frontend environment does not match the running backend URL (default local: `http://localhost:8000`).\n"
            "- Cross-origin requests blocked because the frontend origin is missing from `FRONTEND_ORIGINS` on the backend.\n"
            "- Render free/cold instance waking up, or an expired authentication session returning HTTP `401`.\n\n"
            "**Steps to troubleshoot:**\n"
            "1. Open **Settings** (`/app/settings`) and click **Test FastAPI Connection** to see the exact URL and response status.\n"
            "2. Verify the backend is running (`uvicorn app.main:app --reload` locally) and `/api/health` returns `healthy`.\n"
            "3. Ensure `FRONTEND_ORIGINS` includes your exact frontend origin (no trailing slash) and `VITE_API_BASE_URL` has no trailing slash.\n"
            "4. If you see a specific HTTP code or error text in the browser console/UI, share it here."
        )

    # 4. Auth / Login / Sign Up / Session / Password reset errors
    if any(
        k in lower
        for k in (
            "login",
            "sign in",
            "signup",
            "sign up",
            "register",
            "password",
            "401",
            "403",
            "unauthorized",
            "session expired",
            "logged out",
            "can't access dashboard",
            "redirect",
        )
    ) and any(k in lower for k in ("fail", "error", "wrong", "invalid", "expired", "can't", "cannot", "issue", "problem", "stuck", "locked", "401", "403", "forgot", "reset")):
        confirmed: list[str] = []
        if "401" in lower or "expired" in lower or "unauthorized" in lower:
            confirmed.append(
                "Confirmed cause: Protected dashboard endpoints and `/app/*` routes require a valid active session token (HTTP `401` indicates missing, expired, or logged-out session)."
            )
        elif "403" in lower or "denied" in lower:
            confirmed.append(
                "Confirmed cause: HTTP `403` means the requested resource belongs to a different user account or lacks ownership permission."
            )
        elif "already exists" in lower or "duplicate" in lower:
            confirmed.append("Confirmed cause: An account is already registered with that email address.")
        return (
            ("\n\n".join(confirmed) + "\n\n" if confirmed else "")
            + "**Steps to resolve authentication & session issues:**\n"
            "1. Confirm your email is typed accurately and your password meets the strength rule (**8+ characters with at least one letter and one number**).\n"
            "2. If your account already exists, use **Sign In** (`/signin`) instead of **Create Account** (`/signup`).\n"
            "3. If you forgot your password, click **Forgot password?** on `/signin`, request a reset code, and enter the code + new password (valid for 15 minutes).\n"
            "4. After logging out or session expiry, sign back in to restore your private datasets, projects, and saved workspace."
        )

    # 5. Empty visualizations / Chart / Report generation issues
    if any(
        k in lower
        for k in (
            "empty chart",
            "blank chart",
            "no plottable data",
            "visualization not",
            "chart not",
            "empty visualization",
            "report not",
            "pdf",
            "chart empty",
        )
    ):
        return (
            "**Possible causes for empty charts or missing report visuals:**\n"
            "- **Non-numeric Y-axis column:** Bar/Line/Area/Pie/Donut charts require numeric values on the Y-axis (or `Count` aggregation if plotting text columns).\n"
            "- **No rows / filtered out:** An active filter or SQL `Sandbox` query returned 0 rows, or `Top N` / missing cells left no plottable values.\n"
            "- **Unapplied Sandbox changes:** Changes made in SQL Workspace **Sandbox** do not update Visualizations or Reports until you click **Apply to Working**.\n"
            "- **Referenced chart deleted:** A report chart block shows missing if its underlying saved chart was deleted.\n\n"
            "**Steps to fix:**\n"
            "1. Open **Visualizations** (`/app/visualizations`), verify the selected **Dataset**, and ensure **Value (Y)** is a numeric column (or switch Aggregation to **Count**).\n"
            "2. Check **My Datasets → Table Preview** to verify the dataset has non-empty rows.\n"
            "3. If you edited data in **SQL Workspace**, click **Apply to Working** so Visualizations, Workspace, and Reports refresh.\n"
            "4. For PDF exports in **Reports**, use **Export PDF** and enable **Background graphics** in your browser print dialog if needed."
        )

    # 6. Project creation / saving / loading / persistence issues
    if any(k in lower for k in ("project", "persist", "disappear", "not saving", "won't save", "lost data", "missing data")) and any(
        k in lower for k in ("fail", "error", "not", "lost", "missing", "disappear", "won't", "can't", "cannot", "issue", "problem")
    ):
        return (
            "**Possible causes for project or persistence problems:**\n"
            "- **Session / Auth mismatch:** Projects and datasets are strictly isolated per authenticated user account. Signing into a different account shows that account's separate workspace.\n"
            "- **Backend unavailable:** If the FastAPI backend is offline when you save a project or upload a file, changes cannot persist to the server SQLite database.\n"
            "- **Validation error:** Project names must be non-empty and 120 characters or fewer.\n\n"
            "**Steps to resolve:**\n"
            "1. Confirm you are signed in with the **same email account** that originally created the project or uploaded the dataset.\n"
            "2. Open **Settings** (`/app/settings`) and click **Test FastAPI Connection** to verify the backend database is reachable.\n"
            "3. In **Project Workspace** (`/app/projects`), refresh the list—projects and their linked datasets/queries/reports reload automatically from the backend.\n"
            "4. If an error message appears, share the exact message here for targeted help."
        )

    # 7. Document upload / processing failures
    if any(k in lower for k in ("document", "pdf", "docx")) and any(
        k in lower for k in ("fail", "error", "not", "empty", "can't", "cannot", "issue", "problem")
    ):
        return (
            "**Possible causes for Document Library issues:**\n"
            "- **Unsupported file type:** Document Library supports `.pdf`, `.docx`, `.txt`, `.md`, `.csv`, and `.json`.\n"
            "- **Scanned/image-only PDF:** Image-based PDFs without selectable text yield no extractable text chunks for Document Q&A.\n\n"
            "**Steps to resolve:**\n"
            "1. Verify the file format is `.pdf`, `.docx`, `.txt`, `.md`, `.csv`, or `.json`.\n"
            "2. For PDFs, verify you can select and copy text from the file; if it is a scanned PDF, run OCR first or upload `.txt`/`.md`/`.docx`.\n"
            "3. Try searching single keywords (e.g. `revenue`, `sla`, `churn`) in Document Q&A after upload."
        )

    # 8. Vague error report -> ask for exact error details
    if any(k in lower for k in ("error", "broken", "not working", "bug", "issue", "problem", "failed", "crash")) and len(text.split()) <= 12:
        return (
            "I'd like to help troubleshoot that accurately rather than guessing. Could you share:\n\n"
            "1. **Which page/feature** you were using (e.g. My Datasets upload, SQL Workspace, Project Workspace, Sign In, Visualizations)?\n"
            "2. **The exact error message** or HTTP status code displayed on screen?\n"
            "3. **What file or SQL query** you ran (if applicable)?"
        )

    return None


def _match_module_guide(text: str, history_text: str) -> ModuleGuide | None:
    lower = text.lower()
    best: tuple[int, ModuleGuide | None] = (0, None)
    for guide in MODULE_GUIDES:
        score = sum(2 if " " in kw else 1 for kw in guide.keywords if kw in lower)
        if score > best[0]:
            best = (score, guide)
    if best[0] > 0:
        return best[1]

    # Follow-up question relying on previous turn context
    if any(
        p in lower
        for p in (
            "how do i use it",
            "how does it work",
            "tell me more",
            "next step",
            "what else",
            "can it",
            "explain more",
            "step by step",
            "how to",
        )
    ):
        hist_lower = history_text.lower()
        for guide in MODULE_GUIDES:
            if any(kw in hist_lower for kw in guide.keywords):
                return guide
    return None


def generate_assistant_reply(
    messages: list[dict[str, str]],
    current_route: str | None = None,
    is_authenticated: bool = False,
) -> dict[str, Any]:
    """Generate a grounded, helpful response for Queryvance AI help & troubleshooting."""
    if not messages:
        raise ValueError("At least one message is required.")

    latest_user = ""
    prior_user_turns: list[str] = []
    for msg in messages:
        role = (msg.get("role") or "").strip().lower()
        content = (msg.get("content") or "").strip()
        if role == "user" and content:
            if latest_user:
                prior_user_turns.append(latest_user)
            latest_user = content

    if not latest_user:
        raise ValueError("User message cannot be empty.")

    # Security & privacy boundary
    if _SENSITIVE_PATTERNS.search(latest_user):
        return {
            "status": "success",
            "reply": (
                "I cannot access or display private user data, passwords, session tokens, internal secrets, "
                "or another user's workspace records.\n\n"
                "I can help explain how Queryvance AI isolates each user's data, guide you through account "
                "sign-in/password reset, or troubleshoot any feature or error message you share."
            ),
            "suggested_routes": [
                {"label": "Open Sign In", "to": "/signin"},
                {"label": "Open Settings", "to": "/app/settings"},
            ],
        }

    history_text = "\n".join(prior_user_turns[-4:])
    lower = latest_user.lower()

    # Greeting / capability overview
    if re.fullmatch(r"(?:hi|hello|hey|good\s+(?:morning|afternoon|evening)|help|what\s+can\s+you\s+do)[!?.]*", lower):
        return {
            "status": "success",
            "reply": (
                "Hello! I'm the **Queryvance AI Assistant**. I can help you with:\n\n"
                "1. **Platform Guidance** — Step-by-step instructions for My Datasets, AI Data Analyst, SQL Workspace, Projects, Visualizations, Documents, AI Insights, Reports, and Account Settings.\n"
                "2. **Technical Troubleshooting** — Paste any upload error, SQL query/error, login/session issue, empty chart, or backend connection error and I'll diagnose the cause and give exact steps to fix it."
            ),
            "suggested_routes": [
                {"label": "Explore Features", "to": "/features"},
                {"label": "Create Account", "to": "/signup"},
            ] if not is_authenticated else [
                {"label": "My Datasets", "to": "/app/datasets"},
                {"label": "SQL Workspace", "to": "/app/sql"},
            ],
        }

    # Check troubleshooting first when user describes an error/problem
    trouble = _troubleshoot_issue(latest_user, history_text, current_route)
    if trouble:
        routes = []
        if "sql workspace" in trouble.lower():
            routes.append({"label": "Open SQL Workspace", "to": "/app/sql"})
        if "my datasets" in trouble.lower():
            routes.append({"label": "Open My Datasets", "to": "/app/datasets"})
        if "settings" in trouble.lower():
            routes.append({"label": "Open Settings", "to": "/app/settings"})
        if "sign in" in trouble.lower() or "/signin" in trouble.lower():
            routes.append({"label": "Go to Sign In", "to": "/signin"})
        return {
            "status": "success",
            "reply": trouble,
            "suggested_routes": routes[:2],
        }

    # Comparison question (e.g. Data Analyst vs SQL Workspace)
    if ("data analyst" in lower or "datasets" in lower) and ("sql workspace" in lower or "sql converter" in lower):
        return {
            "status": "success",
            "reply": (
                "**AI Data Analyst vs. SQL Workspace:**\n\n"
                "- **AI Data Analyst** (`/app/datasets`) runs **read-only** `SELECT`/`WITH` natural-language queries and quick answers without modifying your dataset.\n"
                "- **SQL Workspace** (`/app/sql`) includes a full CodeMirror SQL editor, **Natural-Language-to-SQL Converter**, and a 3-layer **Sandbox** (`Original` → `Working` → `Sandbox`) so you can run `UPDATE`, `DELETE`, `INSERT`, `ALTER TABLE`, `CREATE TABLE`, `JOIN`, window functions, and CTEs safely before applying.\n\n"
                "**Steps:**\n"
                "1. Use **My Datasets → AI Data Analyst** for fast read-only questions and summary tables.\n"
                "2. Open **SQL Workspace** whenever you want to edit SQL directly, convert NL to mutating SQL, or preview table changes before clicking **Apply to Working**."
            ),
            "suggested_routes": [
                {"label": "Open My Datasets", "to": "/app/datasets"},
                {"label": "Open SQL Workspace", "to": "/app/sql"},
            ],
        }

    # Platform / website general overview
    if any(k in lower for k in ("what is queryvance", "about queryvance", "platform", "all features", "how does this website work", "how to start", "get started")):
        return {
            "status": "success",
            "reply": (
                "**Queryvance AI** is an analytics and SQL intelligence platform that turns CSV/Excel data and documents into dashboards, verified insights, and executive reports.\n\n"
                "**How to get started:**\n"
                "1. Click **Get Started** (`/signup`) to create your private account (or **Sign In** at `/signin`).\n"
                "2. Open **My Datasets** (`/app/datasets`) to upload a `.csv`, `.xls`, or `.xlsx` file or explore sample data.\n"
                "3. Query and transform data in **SQL Workspace** (`/app/sql`), organize work in **Project Workspace** (`/app/projects`), build charts in **Visualizations**, and export briefings from **Reports**."
            ),
            "suggested_routes": [
                {"label": "Create Account", "to": "/signup"},
                {"label": "Explore Features", "to": "/features"},
            ] if not is_authenticated else [
                {"label": "Open Overview", "to": "/app/overview"},
                {"label": "Open My Datasets", "to": "/app/datasets"},
            ],
        }

    # Specific module guide
    guide = _match_module_guide(latest_user, history_text)
    if guide:
        steps_md = "\n".join(f"{i + 1}. {s}" for i, s in enumerate(guide.steps))
        tips_md = ("\n\n**Note:** " + " ".join(guide.tips)) if guide.tips else ""
        return {
            "status": "success",
            "reply": f"**{guide.title}**\n\n{guide.summary}\n\n**How to use it:**\n{steps_md}{tips_md}",
            "suggested_routes": [{"label": f"Open {guide.title}", "to": guide.route}],
        }

    # Fallback: helpful, honest guidance without fabricating facts
    route_hint = f" (currently on `{current_route}`)" if current_route else ""
    return {
        "status": "success",
        "reply": (
            f"I can help with any Queryvance AI feature or technical issue{route_hint}. Here are a few ways I can assist:\n\n"
            "1. **Feature walkthroughs:** Ask about **My Datasets**, **Project Workspace**, **SQL Workspace**, **Visualizations**, **AI Insights**, **Document Library**, **Reports**, or **Account/Settings**.\n"
            "2. **Error troubleshooting:** Paste an exact error message (upload, SQL, API/connection, or login issue) or a SQL query you'd like checked.\n\n"
            "Could you tell me which feature you're working with or paste the error message you're seeing?"
        ),
        "suggested_routes": [
            {"label": "Explore Features", "to": "/features"},
            {"label": "Sign In / Account", "to": "/signin"},
        ] if not is_authenticated else [
            {"label": "Open Overview", "to": "/app/overview"},
            {"label": "My Datasets", "to": "/app/datasets"},
        ],
    }
