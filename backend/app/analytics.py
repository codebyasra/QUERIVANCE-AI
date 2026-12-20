import difflib
import re

import duckdb
import pandas as pd

from app.nl_planner import plan_natural_language
from app.sql_engine import execute_read_only_sql, execute_sql_engine
from app.sql_security import is_destructive_sql, validate_read_only_sql, validate_sql_statements


# ---------------------------------------------------------------------------
# Natural-language lookup support
# ---------------------------------------------------------------------------
# Handles questions such as:
#   "display the first name where Cust_id is 2"
#   "Display the name of customer with ID 5"
#   "Find all details where Cust_id equals 10"
#   "Show Salary for Employee_ID 25"
# The output column and the filter column are detected separately, then a
# DuckDB query is generated and executed. A lookup never falls back to a
# total row count or SELECT * without a WHERE clause.

_VAL_ANY = r"""(?P<val>"[^"]+"|'[^']+'|[^\s,;?!"']+)"""
# For "with ID 5" / "for Employee_ID 25" the value must be quoted or contain a digit
_VAL_DIGIT = r"""(?P<val>"[^"]+"|'[^']+'|(?=[^\s,;?!"']*\d)[^\s,;?!"']+)"""

_VAL_REST = r"""(?P<val>"[^"]+"|'[^']+'|[^",;?!]+)"""  # quoted, or the rest of the sentence

_P_WHERE = re.compile(
    r"\b(?:where|whose|when|having)\s+(?:the\s+)?(?P<col>[A-Za-z_][\w ]*?)\s*"
    r"(?:\bis\s+equal\s+to\b|\bequals?\b|\bequal\s+to\b|==|=|:|\bis\b)\s*" + _VAL_REST,
    re.I,
)
_P_WITH = re.compile(
    r"\bwith\s+(?:the\s+)?"
    r"(?P<col>[A-Za-z_]\w*(?:\s+(?!(?:is|equals?|above|below|over|under|greater|less|more|"
    r"higher|lower|at|between|like|not)\b)[A-Za-z_]\w*)?)\s*"
    r"(?:=|:|\bis\b|\bequals?\b)?\s*" + _VAL_DIGIT,
    re.I,
)
_P_FOR = re.compile(
    r"\bfor\s+(?:the\s+)?(?:(?P<ent>[A-Za-z]+)\s+)?(?P<col>[A-Za-z_]\w*)\s*"
    r"(?:=|:|\bis\b)?\s*" + _VAL_DIGIT,
    re.I,
)

_COUNT_RE = re.compile(
    r"\b(how\s+many|count|number\s+of|total\s+number|total\s+(?:rows|records))\b", re.I
)
# Aggregations / charts / cleaning are NOT simple lookups: leave them to the existing flow.
_AGG_RE = re.compile(
    r"\b(average|avg|mean|sum|total|maximum|minimum|max|min|highest|lowest|largest|smallest|"
    r"biggest|greatest|least|median|trend|chart|plot|graph|distribution|group\s+by|clean|"
    r"duplicate|missing|correlat\w*|top\s+\d+|bottom\s+\d+|per)\b",
    re.I,
)
_LEADING_RE = re.compile(
    r"^\s*(?:please|kindly|can\s+you|could\s+you|would\s+you|i\s+want\s+to|i\s+want|"
    r"i\s+need|i\s+would\s+like\s+to|tell\s+me|show\s+me|show|display|find|get|"
    r"give\s+me|give|list|fetch|return|retrieve|look\s*up|select|what\s+is|what\s+are|"
    r"what's|who\s+is|all\s+the|the|me|of)(?:\s+|$)",
    re.I,
)
_TRAILING_ENTITY_RE = re.compile(
    r"\s+(?:of|for|from|about)\s+(?:the\s+|a\s+|an\s+)?(?P<ent>[A-Za-z]+)$", re.I
)
_TRAILING_DATASET_RE = re.compile(
    r"\s+(?:from|in)\s+(?:the\s+|this\s+)?(?:dataset|table|data|file)$", re.I
)
_ALL_RE = re.compile(
    r"^(?:all|every|full|complete|entire)?\s*(?:the\s+)?"
    r"(?:details?|info(?:rmation)?|data|columns?|fields?|records?|rows?|entries|"
    r"everything|profile|\*)$",
    re.I,
)
_GENERIC_ID_WORDS = {"id", "number", "no", "key", "code", ""}
# "find customer whose city is Pune" -> the noun names the record, not a column
_ENTITY_NOUNS = {
    "person", "people", "customer", "employee", "user", "student", "patient",
    "member", "client", "record", "row", "entry", "item", "product", "order",
    "someone", "individual", "staff", "worker", "candidate", "applicant", "account",
}
_COMPARISON_START_RE = re.compile(
    r"^(?:greater|less|more|higher|lower|above|below|over|under|at\s+(?:least|most)|"
    r"between|not|like|containing|contains|starting|ending|after|before)\b",
    re.I,
)
_TRAILING_NOISE_RE = re.compile(
    r"(?:[\s,]+(?:please|thanks|thank\s+you))+$|"
    r"\s+from\s+(?:the\s+|this\s+)?(?:dataset|table|data|file)$",
    re.I,
)


def _is_entity_noun(phrase: str) -> bool:
    words = re.findall(r"[a-z]+", phrase.lower())
    if not words:
        return False
    w = words[-1]
    if w in _ENTITY_NOUNS or w.rstrip("s") in _ENTITY_NOUNS:
        return True
    return w.endswith("ies") and (w[:-3] + "y") in _ENTITY_NOUNS


class LookupError_(Exception):
    """Raised internally for user-facing lookup problems."""

    def __init__(self, error_type: str, message: str):
        super().__init__(message)
        self.error_type = error_type
        self.message = message


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(text).lower())


def _quote_ident(name: str) -> str:
    return '"' + str(name).replace('"', '""') + '"'


def _quote_literal(value: str) -> str:
    return "'" + str(value).replace("'", "''") + "'"


def _is_id_column(name: str) -> bool:
    return bool(
        re.search(r"(?:^|[^A-Za-z])id(?:$|[^A-Za-z])", name, re.I)
        or re.search(r"[a-z](?:ID|Id)$", name)
    )


def _prepare_df(df: pd.DataFrame) -> pd.DataFrame:
    """Integer-valued float columns (caused by NaN) -> nullable Int64 so that
    CAST(col AS VARCHAR) = '2' matches instead of seeing '2.0'."""
    df = df.copy()
    for col in df.columns:
        if pd.api.types.is_float_dtype(df[col]):
            s = df[col].dropna()
            if len(s) and (s == s.round()).all():
                df[col] = df[col].astype("Int64")
    return df


def _records(result: pd.DataFrame) -> list[dict]:
    return result.astype(object).where(result.notna(), "").to_dict(orient="records")


def _resolve_column(phrase: str, columns: list[str]) -> str | None:
    """Map a user phrase ('first name', 'FirstName', 'salary') to a real column."""
    n = _norm(phrase)
    if not n:
        return None
    norms = {c: _norm(c) for c in columns}

    for c, nc in norms.items():
        if nc == n:
            return c
    if n.endswith("s"):
        for c, nc in norms.items():
            if nc == n[:-1]:
                return c

    partial = [c for c, nc in norms.items() if len(n) >= 3 and (n in nc or (len(nc) >= 3 and nc in n))]
    if len(partial) == 1:
        return partial[0]
    if len(partial) > 1:
        raise LookupError_(
            "ambiguous_column",
            f"'{phrase}' matches several columns: {', '.join(partial)}. Please name one.",
        )

    close = difflib.get_close_matches(n, list(norms.values()), n=1, cutoff=0.8)
    if close:
        for c, nc in norms.items():
            if nc == close[0]:
                return c
    return None


def _resolve_output_columns(phrase: str, columns: list[str]) -> list[str] | None:
    """Return a list of output columns, or None for 'all details' (SELECT *)."""
    phrase = phrase.strip()
    if not phrase:
        raise LookupError_(
            "no_output_column", "I couldn't tell which column you want to display."
        )
    if _ALL_RE.match(phrase):
        return None

    # "name" with no exact column -> every *name column (FirstName, LastName, ...)
    if _norm(phrase) == "name" and not any(_norm(c) == "name" for c in columns):
        name_cols = [c for c in columns if _norm(c).endswith("name")]
        if name_cols:
            return name_cols

    try:
        col = _resolve_column(phrase, columns)
    except LookupError_:
        col = None
    if col:
        return [col]

    if _is_entity_noun(phrase):
        return None  # "find customer where ..." -> whole record

    parts = [p.strip() for p in re.split(r",|\band\b", phrase, flags=re.I) if p.strip()]
    if len(parts) > 1:
        resolved = []
        for p in parts:
            c = _resolve_column(p, columns)
            if not c:
                raise LookupError_(
                    "column_not_found",
                    f"Column '{p}' was not found. Available columns: {', '.join(columns)}.",
                )
            resolved.append(c)
        return resolved

    # Re-run to surface an ambiguity message if there was one
    _resolve_column(phrase, columns)
    raise LookupError_(
        "column_not_found",
        f"Column '{phrase}' was not found. Available columns: {', '.join(columns)}.",
    )


def _entity_id_match(entity: str, columns: list[str]) -> list[str]:
    ent = _norm(entity)
    out = []
    if len(ent) < 3:
        return out
    for c in columns:
        if not _is_id_column(c):
            continue
        stem = _norm(re.sub(r"(?i)id", "", c))
        if len(stem) >= 3 and (ent.startswith(stem) or stem.startswith(ent[:4])):
            out.append(c)
    return out


def _resolve_filter_column(col_phrase: str, entity: str | None, columns: list[str]) -> str:
    phrase = col_phrase.strip()
    generic = _norm(phrase) in _GENERIC_ID_WORDS

    if not generic:
        try:
            col = _resolve_column(phrase, columns)
        except LookupError_:
            col = None
        if col:
            return col
        # e.g. "for employee 25" -> Employee_ID
        matches = _entity_id_match(phrase, columns)
        if len(matches) == 1:
            return matches[0]
        raise LookupError_(
            "filter_column_not_found",
            f"Filter column '{phrase}' was not found. Available columns: {', '.join(columns)}.",
        )

    if entity:
        matches = _entity_id_match(entity, columns)
        if len(matches) == 1:
            return matches[0]
    id_cols = [c for c in columns if _is_id_column(c)]
    if len(id_cols) == 1:
        return id_cols[0]
    if not id_cols:
        raise LookupError_(
            "filter_column_not_found",
            f"No ID column found. Available columns: {', '.join(columns)}.",
        )
    raise LookupError_(
        "ambiguous_column",
        f"Several ID columns exist ({', '.join(id_cols)}). Please name the one to filter on.",
    )


def _parse_filter(q: str):
    for kind, pat in (("where", _P_WHERE), ("with", _P_WITH), ("for", _P_FOR)):
        m = pat.search(q)
        if m:
            val = m.group("val").strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in "\"'":
                val = val[1:-1]
            return {
                "kind": kind,
                "col": m.group("col"),
                "ent": m.groupdict().get("ent"),
                "val": val,
                "start": m.start(),
            }
    return None


def _clean_head(head: str):
    """Strip verbs/filler from the text before the filter -> (output phrase, entity)."""
    s = head.strip()
    prev = None
    while prev != s:
        prev, s = s, _LEADING_RE.sub("", s).strip()
    s = _TRAILING_DATASET_RE.sub("", s).strip()
    entity = None
    m = _TRAILING_ENTITY_RE.search(s)
    if m:
        entity = m.group("ent")
        s = s[: m.start()].strip()
    return s, entity


def _blank_columns(text: str, columns: list[str]) -> str:
    """Blank out column names so a column called 'Total Amount' is not mistaken for 'total'."""
    for col in columns:
        tokens = re.findall(r"[A-Z]?[a-z0-9]+|[A-Z]+(?![a-z])", str(col))
        if not tokens:
            continue
        pattern = r"\b" + r"[\s_-]*".join(re.escape(t) for t in tokens) + r"\b"
        text = re.sub(pattern, " ", text, flags=re.I)
    return text


def _run_duckdb(df: pd.DataFrame, sql: str) -> pd.DataFrame:
    connection = duckdb.connect(database=":memory:")
    try:
        connection.register("dataset", df)
        return connection.execute(sql).fetchdf()
    finally:
        connection.close()


def answer_lookup_question(df: pd.DataFrame, question: str):
    """Handle specific lookup / filtered-count questions.

    Returns a result dict (status 'success' or 'error') when the question is a
    lookup, or None when it is not one so the caller can use the normal flow.
    """
    q = (question or "").strip().rstrip("?.!").strip()
    q = _TRAILING_NOISE_RE.sub("", q).strip()
    if not q:
        return None

    flt = _parse_filter(q)
    if not flt:
        return None

    head = q[: flt["start"]]
    head_plain = _blank_columns(head, list(df.columns))
    if _AGG_RE.search(head_plain):
        return None  # aggregation / chart question - not a plain lookup

    if _COMPARISON_START_RE.match(flt["val"]):
        return None  # "salary is greater than 5000" is not an equality lookup

    is_count = bool(_COUNT_RE.search(head_plain))
    columns = list(df.columns)

    out_phrase, trailing_entity = _clean_head(head)
    # "find customer with ID 5" -> the noun "customer" picks Cust_id over Employee_ID
    entity = flt["ent"] or trailing_entity or (out_phrase if _is_entity_noun(out_phrase) else None)

    try:
        if flt["kind"] == "where" and re.search(r"\s+(?:and|or)\s+", flt["val"], re.I):
            raise LookupError_(
                "unsupported_filter",
                "Only one filter condition is supported. Please ask about one column at a time.",
            )
        filter_col = _resolve_filter_column(flt["col"], entity, columns)
        value = flt["val"]
        if re.fullmatch(r"-?\d+(?:\.\d+)?", value):
            where = f"CAST({_quote_ident(filter_col)} AS VARCHAR) = {_quote_literal(value)}"
        else:  # text: same case-insensitive, trimmed matching the UI has always used
            where = (
                f"LOWER(TRIM(CAST({_quote_ident(filter_col)} AS VARCHAR))) = "
                f"{_quote_literal(value.strip().lower())}"
            )

        if is_count:
            intent = "count"
            sql = f'SELECT COUNT(*) AS "count" FROM dataset WHERE {where}'
        else:
            intent = "lookup"
            out_cols = _resolve_output_columns(out_phrase, columns)
            select = "*" if out_cols is None else ", ".join(_quote_ident(c) for c in out_cols)
            limit = 1 if _is_id_column(filter_col) else 100
            sql = f"SELECT {select} FROM dataset WHERE {where} LIMIT {limit}"

        result = _run_duckdb(df, sql)

        if intent == "lookup" and result.empty:
            raise LookupError_(
                "no_match", f"No record found where {filter_col} = {value}."
            )

        return {
            "status": "success",
            "intent": intent,
            "question": question,
            "sql": sql,
            "filter_column": filter_col,
            "filter_value": value,
            "columns": list(result.columns),
            "rows": _records(result),
            "row_count": len(result),
        }

    except LookupError_ as exc:
        return {
            "status": "error",
            "intent": "count" if is_count else "lookup",
            "question": question,
            "error_type": exc.error_type,
            "error": exc.message,
            "available_columns": columns,
        }


_SQL_START = ("select ", "with ")


def _looks_like_sql(text: str) -> bool:
    return (text or "").strip().lower().startswith(_SQL_START)


def run_query(rows: list[dict], sql: str, question: str | None = None):
    """Single entry point for the /api/datasets/query endpoint.

    * If `question` (or a non-SQL `sql` string) is a specific lookup such as
      "display the first name where Cust_id is 2", it is answered by the
      lookup logic and the client-supplied SQL is ignored.
    * Lookup failures (no matching record, unknown column ...) raise ValueError
      with a clear message - they never fall back to a row count or SELECT *.
    * Everything else (typed SQL, aggregations, charts ...) goes to the
      unchanged execute_sql().
    Returns the same shape as execute_sql(): columns, rows, row_count, status.
    """
    if not rows:
        raise ValueError("Dataset is empty.")

    candidates = []
    q = (question or "").strip()
    text = (sql or "").strip()
    if q and not _looks_like_sql(q):
        candidates.append(q)
    if text and not _looks_like_sql(text) and text != q:
        candidates.append(text)

    if candidates:
        df = _prepare_df(pd.DataFrame(rows))
        for candidate in candidates:
            result = answer_lookup_question(df, candidate)
            if result is not None:
                if result["status"] == "error":
                    raise ValueError(result["error"])
                return result

    return execute_sql(rows, sql)


# ---------------------------------------------------------------------------
# Existing functionality
# ---------------------------------------------------------------------------

def analyze_dataset(rows: list[dict], question: str):
    """Run accurate SQL-based analysis on uploaded dataset rows."""

    if not rows:
        raise ValueError("Dataset is empty.")

    df = pd.DataFrame(rows)

    # Specific lookup questions ("first name where Cust_id is 2") are answered
    # directly; everything else continues through the original analysis below.
    lookup = answer_lookup_question(_prepare_df(df), question)
    if lookup is not None:
        return lookup

    connection = duckdb.connect(database=":memory:")

    try:
        connection.register("dataset", df)

        # Show available columns and sample data
        schema = connection.execute(
            "DESCRIBE dataset"
        ).fetchdf()

        preview = connection.execute(
            "SELECT * FROM dataset LIMIT 5"
        ).fetchdf()

        return {
            "row_count": len(df),
            "column_count": len(df.columns),
            "columns": list(df.columns),
            "schema": schema.to_dict(orient="records"),
            "preview": preview.fillna("").to_dict(orient="records"),
            "question": question,
            "status": "ready"
        }

    finally:
        connection.close()


def execute_sql(rows: list[dict], sql: str):
    """Execute a read-only SQL query on uploaded dataset rows."""
    return execute_read_only_sql(rows=rows, sql=sql)


def _estimate_destructive_impact(
    rows: list[dict],
    columns: list[str],
    sql: str,
    dataset_name: str,
    tables: dict[str, dict] | None,
) -> int | None:
    """Safely estimate how many rows a DELETE/DEDUPLICATE/TRUNCATE statement will affect."""
    m_del = re.match(r"^\s*delete\s+from\s+dataset(?:\s+where\s+(.+))?$", sql.strip(), re.I)
    if m_del:
        where_part = f" WHERE {m_del.group(1)}" if m_del.group(1) else ""
        try:
            res = execute_sql_engine(
                rows=rows,
                sql=f"SELECT COUNT(*) AS cnt FROM dataset{where_part}",
                columns=columns,
                dataset_name=dataset_name,
                tables=tables,
            )
            return int(res["rows"][0]["cnt"]) if res["rows"] else 0
        except Exception:
            return None
    if re.match(r"^\s*truncate\s+", sql.strip(), re.I):
        return len(rows)
    if "QUALIFY ROW_NUMBER()" in sql or "SELECT DISTINCT *" in sql:
        try:
            res = execute_sql_engine(
                rows=rows,
                sql=f"SELECT COUNT(*) AS cnt FROM ({sql.split('AS', 1)[1].strip()}) t",
                columns=columns,
                dataset_name=dataset_name,
                tables=tables,
            )
            kept = int(res["rows"][0]["cnt"]) if res["rows"] else len(rows)
            return max(0, len(rows) - kept)
        except Exception:
            return None
    return None


def run_analyst_operation(
    rows: list[dict],
    columns: list[str] | None = None,
    dataset_name: str = "dataset",
    tables: dict[str, dict] | None = None,
    instruction: str = "",
    sql_override: str | None = None,
    confirmed: bool = False,
    mismatch_strategy: str | None = None,
    analysis_only: bool = False,
) -> dict:
    """Full NL-to-SQL & DuckDB execution pipeline for the Data Analyst module."""
    effective_cols = list(columns or (list(rows[0].keys()) if rows else []))
    if not effective_cols:
        return {
            "status": "error",
            "operation": "EMPTY",
            "sql": "",
            "explanation": "",
            "error": "Active dataset has no columns.",
            "available_columns": [],
        }

    # 1. Plan from natural language or validate manually edited SQL
    if sql_override and sql_override.strip():
        raw_sql = sql_override.strip()
        try:
            stmts = validate_sql_statements(raw_sql)
        except ValueError as exc:
            return {
                "status": "error",
                "operation": "SQL",
                "sql": raw_sql,
                "explanation": "SQL validation failed.",
                "error": str(exc),
                "available_columns": effective_cols,
            }
        sql_to_run = "; ".join(stmts)
        destructive = is_destructive_sql(stmts)
        operation = "SQL"
        explanation = "Executed user-edited SQL query on DuckDB."
    else:
        plan = plan_natural_language(
            instruction=instruction,
            columns=effective_cols,
            rows=rows,
            tables=tables,
            mismatch_strategy=mismatch_strategy,
        )
        if plan.status == "needs_clarification":
            return {
                "status": "needs_clarification",
                "operation": plan.operation,
                "error_type": plan.error_type,
                "error": plan.error,
                "available_columns": plan.available_columns,
                "clarification_options": plan.clarification_options,
                "sql": "",
                "explanation": plan.error or "",
            }
        if plan.status != "ok":
            return {
                "status": "error",
                "operation": plan.operation,
                "sql": plan.sql,
                "explanation": plan.explanation,
                "error": plan.error or "Could not plan operation.",
                "available_columns": plan.available_columns,
            }

        try:
            stmts = validate_sql_statements(plan.sql)
        except ValueError as exc:
            return {
                "status": "error",
                "operation": plan.operation,
                "sql": plan.sql,
                "explanation": plan.explanation,
                "error": str(exc),
                "available_columns": effective_cols,
            }
        sql_to_run = "; ".join(stmts)
        destructive = plan.destructive or is_destructive_sql(stmts)
        operation = plan.operation
        explanation = plan.explanation

    if analysis_only:
        try:
            stmts = validate_read_only_sql(sql_to_run)
            sql_to_run = "; ".join(stmts)
        except ValueError:
            return {
                "status": "error",
                "operation": operation,
                "sql": "",
                "explanation": "Data Analyst supports read-only analysis. Use SQL Workspace for data changes.",
                "error": "Data Analyst supports read-only analysis. Use SQL Workspace for data changes.",
                "available_columns": effective_cols,
            }

    # 2. Confirmation gate for destructive operations
    if destructive and not confirmed:
        estimated_rows = _estimate_destructive_impact(
            rows=rows,
            columns=effective_cols,
            sql=sql_to_run,
            dataset_name=dataset_name,
            tables=tables,
        )
        return {
            "status": "confirmation_required",
            "operation": operation,
            "sql": sql_to_run,
            "explanation": explanation,
            "destructive": True,
            "affected_rows": estimated_rows,
            "available_columns": effective_cols,
        }

    # 3. Execute in DuckDB
    try:
        exec_res = execute_sql_engine(
            rows=rows,
            sql=sql_to_run,
            columns=effective_cols,
            dataset_name=dataset_name,
            tables=tables,
        )
    except Exception as exc:
        return {
            "status": "error",
            "operation": operation,
            "sql": sql_to_run,
            "explanation": explanation,
            "error": f"DuckDB execution error: {exc}",
            "available_columns": effective_cols,
        }

    exec_res["operation"] = operation
    exec_res["explanation"] = explanation
    exec_res["available_columns"] = (
        exec_res["updated_dataset"]["columns"]
        if exec_res.get("updated_dataset")
        else effective_cols
    )
    return exec_res
