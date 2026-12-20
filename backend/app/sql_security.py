import re
import os
import duckdb
from dataclasses import dataclass
from typing import Literal

ALLOWED_FIRST_KEYWORDS = {
    "select",
    "with",
    "create",
    "alter",
    "insert",
    "update",
    "delete",
    "truncate",
    "merge",
    "drop",
    "describe",
    "show",
    "explain",
    "pivot",
    "unpivot",
}

BLOCKED_KEYWORDS = {
    "attach",
    "detach",
    "install",
    "load",
    "copy",
    "export",
    "import",
    "pragma",
    "call",
    "set",
    "reset",
    "force",
    "checkpoint",
    "vacuum",
    "system",
    "shell",
}

BLOCKED_FUNCTIONS = {
    "read_csv",
    "read_csv_auto",
    "read_parquet",
    "read_json",
    "read_json_auto",
    "read_ndjson",
    "read_ndjson_auto",
    "read_text",
    "read_blob",
    "read_xlsx",
    "glob",
    "duckdb_secrets",
    "duckdb_extensions",
    "getenv",
    "current_setting",
    "parquet_scan",
    "csv_scan",
    "json_scan",
    "sqlite_scan",
    "sqlite_attach",
    "postgres_scan",
    "postgres_attach",
    "mysql_scan",
    "iceberg_scan",
    "delta_scan",
    "http_get",
}


StatementKind = Literal[
    "SELECT", "WITH", "INSERT", "UPDATE", "DELETE", "MERGE",
    "CREATE", "ALTER", "DROP", "TRUNCATE", "DESCRIBE", "SHOW",
    "EXPLAIN", "PIVOT", "UNPIVOT", "OTHER",
]


@dataclass(frozen=True)
class SQLStatementInfo:
    text: str
    kind: StatementKind
    read_only: bool
    mutating: bool
    destructive: bool
    requires_confirmation: bool


def classify_sql_statements(sql: str) -> list[SQLStatementInfo]:
    """Classify SQL with DuckDB's parser, with a strict validator cross-check."""
    statements = validate_sql_statements(sql)
    parsed = duckdb.extract_statements(sql)
    if len(parsed) != len(statements):
        raise ValueError("Could not reliably classify every SQL statement.")

    first_keyword_map = {
        "select": "SELECT",
        "with": "WITH",
        "insert": "INSERT",
        "update": "UPDATE",
        "delete": "DELETE",
        "merge": "MERGE",
        "create": "CREATE",
        "alter": "ALTER",
        "drop": "DROP",
        "truncate": "TRUNCATE",
        "describe": "DESCRIBE",
        "show": "SHOW",
        "explain": "EXPLAIN",
        "pivot": "PIVOT",
        "unpivot": "UNPIVOT",
    }
    result: list[SQLStatementInfo] = []
    for text, parsed_stmt in zip(statements, parsed):
        masked = strip_sql_comments_and_literals(text)
        first = _first_keyword(masked)
        kind = first_keyword_map.get(first, "OTHER")
        read_only = kind in {"SELECT", "WITH", "DESCRIBE", "SHOW", "EXPLAIN", "PIVOT", "UNPIVOT"}
        mutating = kind in {
            "INSERT", "UPDATE", "DELETE", "MERGE", "CREATE",
            "ALTER", "DROP", "TRUNCATE",
        }
        destructive = kind in {"DELETE", "DROP", "TRUNCATE", "MERGE"} or (
            kind == "ALTER" and bool(re.search(r"\bdrop\s+column\b", masked, re.I))
        )
        requires_confirmation = kind in {"UPDATE", "DELETE", "DROP", "TRUNCATE", "MERGE"} or (
            kind == "ALTER" and bool(
                re.search(r"\b(?:drop\s+column|rename\s+(?:table|column)|alter\s+column\s+type)\b", masked, re.I)
            )
        )
        result.append(SQLStatementInfo(
            text=text,
            kind=kind,
            read_only=read_only,
            mutating=mutating,
            destructive=destructive,
            requires_confirmation=requires_confirmation,
        ))
    return result


READ_ONLY_STATEMENT_TYPES = {
    duckdb.StatementType.SELECT,
    duckdb.StatementType.RELATION,
    duckdb.StatementType.LOGICAL_PLAN,
}


def validate_read_only_sql(sql: str) -> list[str]:
    """Validate SQL by DuckDB's parser and allow only read-only statement types."""
    raw = (sql or "").strip()
    if not raw:
        raise ValueError("SQL query cannot be empty.")

    statements = split_sql_statements(raw)
    if not statements:
        raise ValueError("SQL query cannot be empty.")
    if len(statements) != 1:
        raise ValueError("Only one SQL statement is allowed.")

    try:
        parsed = duckdb.extract_statements(raw)
    except Exception as error:
        raise ValueError(f"Invalid SQL syntax: {error}") from error

    if len(parsed) != 1:
        raise ValueError("Only one SQL statement is allowed.")
    if parsed[0].type not in READ_ONLY_STATEMENT_TYPES:
        raise ValueError(
            f"SQL operation not allowed: {str(parsed[0].type).replace('StatementType.', '')}"
        )

    return validate_sql_statements(raw)


def quote_ident(name: str) -> str:
    return '"' + str(name).replace('"', '""') + '"'


def quote_lit(value: str) -> str:
    return "'" + str(value).replace("'", "''") + "'"


def validate_identifier(name: str) -> str:
    cleaned = (name or "").strip()
    if not cleaned:
        raise ValueError("Identifier cannot be empty.")
    if len(cleaned) > 120:
        raise ValueError(f"Identifier '{cleaned}' is too long.")
    if re.search(r"[\x00-\x1f;]", cleaned):
        raise ValueError(f"Invalid characters in identifier '{cleaned}'.")
    return cleaned


def sanitize_sql_error(error: Exception) -> str:
    """Remove local filesystem paths and normalize SQL errors before API exposure."""
    message = str(error or "SQL execution failed").replace("\r", " ").replace("\n", " ")
    message = re.sub(
        r"(?:[A-Za-z]:[\\/]|/)[^\s'\";,)\]}]+",
        "[server-path]",
        message,
    )
    message = re.sub(r"\b(?:users?|home|tmp|var|app|workspace)[\\/][^\s'\";,)\]}]+",
                     "[server-path]", message, flags=re.IGNORECASE)
    message = re.sub(r"\s+", " ", message).strip()
    return message[:1000] or "SQL execution failed"


def strip_sql_comments_and_literals(sql: str) -> str:
    """Replace string/quoted-identifier contents and comments with spaces so keyword checks
    never falsely trigger on user string values like 'update' or 'delete'."""
    out: list[str] = []
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        # Line comment --
        if ch == "-" and i + 1 < n and sql[i + 1] == "-":
            while i < n and sql[i] != "\n":
                out.append(" ")
                i += 1
            continue
        # Block comment /* ... */
        if ch == "/" and i + 1 < n and sql[i + 1] == "*":
            out.extend("  ")
            i += 2
            while i < n and not (sql[i] == "*" and i + 1 < n and sql[i + 1] == "/"):
                out.append(" ")
                i += 1
            if i + 1 < n:
                out.extend("  ")
                i += 2
            continue
        # Single-quoted string literal
        if ch == "'":
            out.append("'")
            i += 1
            while i < n:
                if sql[i] == "'" and i + 1 < n and sql[i + 1] == "'":
                    out.extend("  ")
                    i += 2
                elif sql[i] == "'":
                    out.append("'")
                    i += 1
                    break
                else:
                    out.append(" ")
                    i += 1
            continue
        # Double-quoted identifier
        if ch == '"':
            out.append('"')
            i += 1
            while i < n:
                if sql[i] == '"' and i + 1 < n and sql[i + 1] == '"':
                    out.extend("  ")
                    i += 2
                elif sql[i] == '"':
                    out.append('"')
                    i += 1
                    break
                else:
                    out.append(" ")
                    i += 1
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def split_sql_statements(sql: str) -> list[str]:
    """Split SQL text into individual statements on top-level semicolons."""
    statements: list[str] = []
    buf: list[str] = []
    i = 0
    n = len(sql)

    while i < n:
        ch = sql[i]
        if ch == "-" and i + 1 < n and sql[i + 1] == "-":
            while i < n and sql[i] != "\n":
                buf.append(sql[i])
                i += 1
            continue
        if ch == "/" and i + 1 < n and sql[i + 1] == "*":
            buf.append("/*")
            i += 2
            while i < n and not (sql[i] == "*" and i + 1 < n and sql[i + 1] == "/"):
                buf.append(sql[i])
                i += 1
            if i + 1 < n:
                buf.append("*/")
                i += 2
            continue
        if ch == "'":
            buf.append(ch)
            i += 1
            while i < n:
                buf.append(sql[i])
                if sql[i] == "'" and i + 1 < n and sql[i + 1] == "'":
                    i += 1
                    buf.append(sql[i])
                    i += 1
                elif sql[i] == "'":
                    i += 1
                    break
                else:
                    i += 1
            continue
        if ch == '"':
            buf.append(ch)
            i += 1
            while i < n:
                buf.append(sql[i])
                if sql[i] == '"' and i + 1 < n and sql[i + 1] == '"':
                    i += 1
                    buf.append(sql[i])
                    i += 1
                elif sql[i] == '"':
                    i += 1
                    break
                else:
                    i += 1
            continue
        if ch == ";":
            stmt = "".join(buf).strip()
            if stmt:
                statements.append(stmt)
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1

    tail = "".join(buf).strip()
    if tail:
        statements.append(tail)
    return statements


def _first_keyword(masked_stmt: str) -> str:
    m = re.match(r"^\s*([A-Za-z_]+)", masked_stmt)
    return m.group(1).lower() if m else ""


def validate_sql_statements(sql: str) -> list[str]:
    """Validate and split SQL into safe executable statements."""
    raw = (sql or "").strip()
    if not raw:
        raise ValueError("SQL query cannot be empty.")

    statements = split_sql_statements(raw)
    if not statements:
        raise ValueError("SQL query cannot be empty.")

    if len(statements) > 20:
        raise ValueError("Too many SQL statements in a single request (maximum 20).")

    for stmt in statements:
        masked = strip_sql_comments_and_literals(stmt)
        first = _first_keyword(masked)
        if first not in ALLOWED_FIRST_KEYWORDS:
            raise ValueError(
                f"SQL statement starting with '{first.upper() or '?'}' is not allowed."
            )

        # Allow UPDATE ... SET ... but block standalone `SET variable = ...`
        if first == "set":
            raise ValueError("SQL operation not allowed: SET")

        for kw in BLOCKED_KEYWORDS:
            if kw == "set":
                # SET is valid inside `UPDATE tbl SET col = ...`; only block standalone SET
                continue
            if re.match(rf"^\s*{kw}\b", masked, re.IGNORECASE):
                raise ValueError(f"SQL operation not allowed: {kw.upper()}")

        for fn in BLOCKED_FUNCTIONS:
            if re.search(rf"\b{fn}\s*\(", masked, re.IGNORECASE):
                raise ValueError(f"External/system function not allowed: {fn}()")

        # Block DuckDB file-path shortcuts such as FROM 'path/to/file.csv'
        if re.search(r"\b(?:from|join)\s+'[^']*'", masked, re.IGNORECASE):
            raise ValueError("Direct filesystem queries (FROM '...') are not allowed.")

        if first == "create":
            if not re.match(
                r"^\s*create\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+)?"
                r"(?:table|view|unique\s+index|index)\b",
                masked,
                re.IGNORECASE,
            ):
                raise ValueError(
                    "Only CREATE TABLE, CREATE VIEW, and CREATE INDEX statements are allowed."
                )

        if first == "drop":
            if not re.match(
                r"^\s*drop\s+(?:table|view|index)\b",
                masked,
                re.IGNORECASE,
            ):
                raise ValueError("Only DROP TABLE, DROP VIEW, and DROP INDEX are allowed.")

    return statements


def is_destructive_sql(statements: list[str]) -> bool:
    """Return True if any statement deletes rows, drops columns/tables/views, or truncates."""
    for stmt in statements:
        masked = strip_sql_comments_and_literals(stmt)
        first = _first_keyword(masked)
        if first in {"delete", "drop", "truncate", "merge"}:
            return True
        if first == "alter" and re.search(r"\bdrop\s+column\b", masked, re.IGNORECASE):
            return True
    return False


def is_mutating_sql(statements: list[str]) -> bool:
    """Return True if any statement modifies tables, schemas, or views."""
    for stmt in statements:
        masked = strip_sql_comments_and_literals(stmt)
        first = _first_keyword(masked)
        if first in {"create", "alter", "insert", "update", "delete", "truncate", "drop", "merge"}:
            return True
    return False
