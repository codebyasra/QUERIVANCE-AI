from datetime import date, datetime
from decimal import Decimal
import math
import re
import time
import threading
from typing import Any

import duckdb
import numpy as np
import pandas as pd

from app.sql_security import (
    is_destructive_sql,
    is_mutating_sql,
    quote_ident,
    strip_sql_comments_and_literals,
    validate_read_only_sql,
    validate_sql_statements,
)

MAX_RESULT_ROWS = 1000
MEMORY_LIMIT_MB = 256
QUERY_TIMEOUT_SECONDS = 10


def _create_secure_connection() -> duckdb.DuckDBPyConnection:
    conn = duckdb.connect(
        database=":memory:",
        config={
            "enable_external_access": "false",
            "threads": "2",
            "memory_limit": f"{MEMORY_LIMIT_MB}MB",
        },
    )
    conn.execute("SET max_expression_depth = 100")
    return conn


def execute_with_timeout(
    conn: duckdb.DuckDBPyConnection,
    sql: str,
) -> duckdb.DuckDBPyRelation:
    timer = threading.Timer(QUERY_TIMEOUT_SECONDS, conn.interrupt)
    timer.start()
    try:
        return conn.execute(sql)
    finally:
        timer.cancel()


def execute_fetchdf_with_timeout(
    conn: duckdb.DuckDBPyConnection,
    sql: str,
) -> pd.DataFrame:
    timer = threading.Timer(QUERY_TIMEOUT_SECONDS, conn.interrupt)
    timer.start()
    try:
        return conn.execute(sql).fetchdf()
    finally:
        timer.cancel()


def execute_read_only_sql(
    rows: list[dict],
    sql: str,
    columns: list[str] | None = None,
) -> dict[str, Any]:
    """Execute exactly one parser-validated read-only statement in an isolated connection."""
    if not rows:
        raise ValueError("Dataset is empty.")

    statements = validate_read_only_sql(sql)
    query = statements[0]
    started = time.perf_counter()
    df = prepare_dataframe(columns, rows)
    conn = _create_secure_connection()
    try:
        conn.register("__src_dataset", df)
        conn.execute("CREATE TABLE dataset AS SELECT * FROM __src_dataset")
        conn.unregister("__src_dataset")

        limited_query = f'SELECT * FROM ({query.rstrip().rstrip(";")}) AS __qv_limited LIMIT {MAX_RESULT_ROWS + 1}'
        result_df = execute_fetchdf_with_timeout(conn, limited_query)
        total_row_count = len(result_df)
        truncated = total_row_count > MAX_RESULT_ROWS
        if truncated:
            result_df = result_df.head(MAX_RESULT_ROWS)
        out_cols, out_rows = serialize_dataframe(result_df)

        return {
            "status": "success",
            "sql": query,
            "columns": out_cols,
            "rows": out_rows,
            "row_count": len(out_rows),
            "total_row_count": total_row_count,
            "truncated": truncated,
            "execution_time_ms": round((time.perf_counter() - started) * 1000, 2),
        }
    except Exception:
        try:
            conn.execute("ROLLBACK")
        except Exception:
            pass
        raise
    finally:
        conn.close()


def sanitize_table_name(name: str) -> str:
    base = re.sub(r"\.(csv|xlsx|xls|json)$", "", (name or "dataset").strip(), flags=re.IGNORECASE)
    cleaned = re.sub(r"[^A-Za-z0-9_]+", "_", base).strip("_")
    if not cleaned:
        cleaned = "table_data"
    if cleaned[0].isdigit():
        cleaned = f"t_{cleaned}"
    return cleaned


def prepare_dataframe(columns: list[str] | None, rows: list[dict]) -> pd.DataFrame:
    """Build a DataFrame preserving column order and clean nullable integer types."""
    if not rows:
        return pd.DataFrame(columns=columns or [])

    df = pd.DataFrame(rows)
    if columns:
        ordered = [c for c in columns if c in df.columns]
        extra = [c for c in df.columns if c not in ordered]
        for c in columns:
            if c not in df.columns:
                df[c] = None
        df = df[columns + extra]

    for col in df.columns:
        if pd.api.types.is_float_dtype(df[col]):
            non_null = df[col].dropna()
            if len(non_null) and np.isfinite(non_null).all() and (non_null == non_null.round()).all():
                try:
                    df[col] = df[col].astype("Int64")
                except (TypeError, ValueError):
                    pass
    return df


def _to_json_scalar(val: Any) -> Any:
    if val is None or val is pd.NA:
        return None
    if isinstance(val, float):
        if math.isnan(val) or math.isinf(val):
            return None
        return val
    if isinstance(val, (np.floating,)):
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else f
    if isinstance(val, (np.integer,)):
        return int(val)
    if isinstance(val, (np.bool_,)):
        return bool(val)
    if isinstance(val, Decimal):
        return float(val)
    if isinstance(val, pd.Timestamp):
        if pd.isna(val):
            return None
        # Date-only timestamps serialize cleanly as YYYY-MM-DD
        if val.hour == 0 and val.minute == 0 and val.second == 0 and val.microsecond == 0:
            return val.strftime("%Y-%m-%d")
        return val.isoformat()
    if isinstance(val, datetime):
        return val.isoformat()
    if isinstance(val, date):
        return val.isoformat()
    try:
        if pd.isna(val):
            return None
    except (TypeError, ValueError):
        pass
    return val


def serialize_dataframe(df: pd.DataFrame) -> tuple[list[str], list[dict]]:
    cols = [str(c) for c in df.columns]
    if df.empty:
        return cols, []

    records: list[dict] = []
    for row in df.to_dict(orient="records"):
        records.append({str(k): _to_json_scalar(v) for k, v in row.items()})
    return cols, records


def _column_type_map(conn: duckdb.DuckDBPyConnection, table_name: str) -> dict[str, str]:
    rows = conn.execute(f"DESCRIBE {quote_ident(table_name)}").fetchall()
    return {str(row[0]): str(row[1]) for row in rows}


def _validated_column_type(type_name: str) -> str:
    type_name = str(type_name).strip()
    supported = re.fullmatch(
        r"(?:BOOLEAN|BOOL|TINYINT|SMALLINT|INTEGER|INT|BIGINT|HUGEINT|"
        r"UTINYINT|USMALLINT|UINTEGER|UBIGINT|FLOAT|REAL|DOUBLE|"
        r"DECIMAL(?:\(\s*\d+\s*(?:,\s*\d+\s*)?\))?|"
        r"NUMERIC(?:\(\s*\d+\s*(?:,\s*\d+\s*)?\))?|"
        r"VARCHAR|STRING|TEXT|DATE|TIME(?:\(\s*\d+\s*\))?|"
        r"TIMESTAMP(?:\(\s*\d+\s*\))?(?:\s+(?:WITH|WITHOUT)\s+TIME\s+ZONE)?|"
        r"TIMESTAMPTZ|UUID|JSON|BLOB|INTERVAL)",
        type_name,
        flags=re.IGNORECASE,
    )
    if not supported:
        raise ValueError(f"Unsupported persisted SQL column type: {type_name}")
    return type_name


def _create_table_from_dataframe(
    conn: duckdb.DuckDBPyConnection,
    table_name: str,
    dataframe: pd.DataFrame,
    column_types: dict[str, str] | None,
    source_name: str,
) -> None:
    conn.register(source_name, dataframe)
    try:
        if column_types:
            if set(column_types) != set(dataframe.columns):
                raise ValueError("Persisted SQL column types do not match table columns.")
            definitions = ", ".join(
                f"{quote_ident(column)} {_validated_column_type(column_types[column])}"
                for column in dataframe.columns
            )
            conn.execute(f"CREATE TABLE {quote_ident(table_name)} ({definitions})")
            conn.execute(
                f"INSERT INTO {quote_ident(table_name)} "
                f"SELECT * FROM {quote_ident(source_name)}"
            )
        else:
            conn.execute(
                f"CREATE TABLE {quote_ident(table_name)} AS "
                f"SELECT * FROM {quote_ident(source_name)}"
            )
    finally:
        conn.unregister(source_name)


def _list_tables(conn: duckdb.DuckDBPyConnection) -> set[str]:
    rows = conn.execute(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'main'"
    ).fetchall()
    return {str(r[0]) for r in rows}


def _statement_target_table(statement: str) -> str | None:
    statement = re.sub(
        r"^\s*(?:(?:--[^\n]*(?:\n|$))|(?:/\*.*?\*/)\s*)*",
        "",
        statement,
        flags=re.DOTALL,
    )
    identifier = r'(?:"(?:""|[^"])*"|[A-Za-z_][A-Za-z0-9_$]*)'
    match = re.match(
        rf"^\s*(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO|ALTER\s+TABLE|"
        rf"TRUNCATE(?:\s+TABLE)?|CREATE\s+(?:OR\s+REPLACE\s+)?TABLE)\s+"
        rf"(?:IF\s+(?:NOT\s+)?EXISTS\s+)?(?P<target>{identifier}(?:\.{identifier})*)",
        statement,
        flags=re.IGNORECASE,
    )
    if not match:
        return None

    parts = re.findall(r'"((?:""|[^"])*)"|([A-Za-z_][A-Za-z0-9_$]*)', match.group("target"))
    if not parts:
        return None
    quoted, unquoted = parts[-1]
    return quoted.replace('""', '"') if quoted else unquoted


def _describe_table(conn: duckdb.DuckDBPyConnection, table_name: str) -> list[dict]:
    df = conn.execute(f"DESCRIBE {quote_ident(table_name)}").fetchdf()
    _, recs = serialize_dataframe(df)
    return recs


def execute_sql_engine(
    rows: list[dict],
    sql: str,
    columns: list[str] | None = None,
    dataset_name: str = "dataset",
    tables: dict[str, dict] | None = None,
    column_types: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Execute one or more validated SQL statements inside an isolated in-memory DuckDB instance."""
    started = time.perf_counter()
    statements = validate_sql_statements(sql)
    mutating = is_mutating_sql(statements)
    destructive = is_destructive_sql(statements)

    conn = _create_secure_connection()
    try:
        conn.execute("BEGIN TRANSACTION")
        active_alias = sanitize_table_name(dataset_name)
        active_df = prepare_dataframe(columns, rows)

        # Always register primary mutable table as "dataset"
        _create_table_from_dataframe(conn, "dataset", active_df, column_types, "__src_dataset")

        initial_tables = {"dataset"}
        alias_map: dict[str, str] = {"dataset": dataset_name}

        # Register secondary workspace tables (and an alias copy of active table under its sanitized name)
        registered_names: set[str] = {"dataset"}
        if active_alias.lower() != "dataset":
            _create_table_from_dataframe(
                conn,
                active_alias,
                active_df,
                column_types,
                "__src_active_alias",
            )
            registered_names.add(active_alias.lower())
            initial_tables.add(active_alias)
            alias_map[active_alias] = dataset_name

        if tables:
            for raw_name, tdata in tables.items():
                tname = sanitize_table_name(raw_name)
                if tname.lower() in registered_names:
                    # Handle collisions by adding numeric suffix only if not the active table
                    continue
                t_cols = tdata.get("columns") or []
                t_rows = tdata.get("rows") or []
                tdf = prepare_dataframe(t_cols, t_rows)
                src_name = f"__src_{len(registered_names)}"
                _create_table_from_dataframe(
                    conn,
                    tname,
                    tdf,
                    tdata.get("column_types"),
                    src_name,
                )
                registered_names.add(tname.lower())
                initial_tables.add(tname)
                alias_map[tname] = raw_name

        before_cols, before_rows = serialize_dataframe(
            conn.execute("SELECT * FROM dataset").fetchdf()
        )
        before_types = _column_type_map(conn, "dataset")
        before_count = len(before_rows)

        last_result_df: pd.DataFrame | None = None
        last_was_query = False
        affected_rows = 0
        created_views: list[str] = []
        created_indexes: list[str] = []

        # Track whether statements explicitly targeted active_alias instead of "dataset"
        targeted_alias = False
        targeted_existing_tables: set[str] = set()
        for stmt in statements:
            masked = strip_sql_comments_and_literals(stmt)
            first = re.match(r"^\s*([A-Za-z_]+)", masked).group(1).lower()
            target_table = _statement_target_table(stmt)
            if target_table:
                matching_initial_table = next(
                    (name for name in initial_tables if name.lower() == target_table.lower()),
                    None,
                )
                if matching_initial_table:
                    targeted_existing_tables.add(matching_initial_table)

            if (
                active_alias.lower() != "dataset"
                and target_table
                and target_table.lower() == active_alias.lower()
                and first in {"alter", "insert", "update", "delete", "truncate", "merge", "create"}
            ):
                targeted_alias = True

            res = execute_with_timeout(conn, stmt)
            if first in {"select", "with", "describe", "show", "explain", "pivot", "unpivot"}:
                last_result_df = res.fetchdf()
                last_was_query = True
            else:
                last_was_query = False
                # DuckDB returns a single row [Count] for INSERT/UPDATE/DELETE
                try:
                    fetched = res.fetchall()
                    if fetched and isinstance(fetched[0][0], (int, np.integer)):
                        affected_rows += int(fetched[0][0])
                except Exception:
                    pass

                if first == "create":
                    m_view = re.match(
                        r"^\s*create\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+)?view\s+([A-Za-z_\"][A-Za-z0-9_.\"]*)",
                        stmt,
                        re.IGNORECASE,
                    )
                    if m_view:
                        created_views.append(m_view.group(1).strip('"'))
                    m_idx = re.match(
                        r"^\s*create\s+(?:unique\s+)?index\s+(?:if\s+not\s+exists\s+)?([A-Za-z_\"][A-Za-z0-9_\"]*)",
                        stmt,
                        re.IGNORECASE,
                    )
                    if m_idx:
                        created_indexes.append(m_idx.group(1).strip('"'))

        # If the user mutated `active_alias` directly, sync it back to `dataset`
        current_tables = _list_tables(conn)
        if targeted_alias and active_alias in current_tables:
            conn.execute(f"CREATE OR REPLACE TABLE dataset AS SELECT * FROM {quote_ident(active_alias)}")

        # Inspect active table after execution
        after_cols: list[str] = []
        after_rows: list[dict] = []
        active_dropped = "dataset" not in current_tables or (
            targeted_alias and active_alias not in current_tables
        )
        if not active_dropped:
            after_df = conn.execute("SELECT * FROM dataset").fetchdf()
            after_cols, after_rows = serialize_dataframe(after_df)
            after_types = _column_type_map(conn, "dataset")
            schema_changed = after_cols != before_cols or after_types != before_types
            replace_dataset = any(
                re.search(r"^\s*create\s+or\s+replace\s+table\s+(?:dataset|\"dataset\")\b", stmt, re.I)
                for stmt in statements
            )
            data_changed = schema_changed or after_rows != before_rows or replace_dataset
            if mutating and data_changed and affected_rows == 0:
                if schema_changed:
                    affected_rows = len(after_rows)
                else:
                    affected_rows = max(abs(len(after_rows) - before_count), 1)
        else:
            data_changed = True
            affected_rows = before_count
            after_types = {}

        added_columns = [c for c in after_cols if c not in before_cols]
        removed_columns = [c for c in before_cols if c not in after_cols]

        # Check newly created tables (derived datasets) vs dropped tables
        derived_tables: list[dict] = []
        new_table_names = sorted(
            t for t in current_tables
            if t not in initial_tables and t not in created_views
        )
        for tname in new_table_names:
            t_df = conn.execute(f"SELECT * FROM {quote_ident(tname)}").fetchdf()
            t_cols, t_recs = serialize_dataframe(t_df)
            derived_tables.append({
                "name": tname,
                "columns": t_cols,
                "column_types": _column_type_map(conn, tname),
                "rows": t_recs,
                "row_count": len(t_recs),
            })

        updated_tables: list[dict] = []
        for tname in sorted(targeted_existing_tables):
            if tname not in current_tables or tname in {"dataset", active_alias}:
                continue
            t_df = conn.execute(f"SELECT * FROM {quote_ident(tname)}").fetchdf()
            t_cols, t_recs = serialize_dataframe(t_df)
            updated_tables.append({
                "name": alias_map.get(tname, tname),
                "columns": t_cols,
                "column_types": _column_type_map(conn, tname),
                "rows": t_recs,
                "row_count": len(t_recs),
            })

        dropped_tables = [
            alias_map.get(t, t)
            for t in sorted(initial_tables - current_tables)
            if t != active_alias or active_dropped
        ]
        # Avoid double-reporting dataset + active_alias
        if "dataset" in (initial_tables - current_tables) and active_alias != "dataset":
            dropped_tables = [d for d in dropped_tables if d != dataset_name] + [dataset_name]

        workspace_table_changes = bool(derived_tables or updated_tables or dropped_tables)
        if mutating and affected_rows == 0 and (derived_tables or updated_tables):
            affected_rows = max(
                (table["row_count"] for table in derived_tables + updated_tables),
                default=0,
            )

        if last_was_query and last_result_df is not None:
            out_cols, out_rows = serialize_dataframe(last_result_df)
        elif (derived_tables or updated_tables) and not data_changed:
            result_table = (updated_tables or derived_tables)[-1]
            out_cols = result_table["columns"]
            out_rows = result_table["rows"][:100]
        else:
            out_cols = after_cols
            out_rows = after_rows[:100]

        elapsed_ms = round((time.perf_counter() - started) * 1000, 2)

        conn.execute("COMMIT")
        return {
            "status": "success",
            "sql": "; ".join(statements),
            "columns": out_cols,
            "rows": out_rows,
            "row_count": len(last_result_df) if (last_was_query and last_result_df is not None) else len(out_rows),
            "execution_time_ms": elapsed_ms,
            "mutated": bool(mutating and (data_changed or workspace_table_changes)),
            "destructive": destructive,
            "affected_rows": affected_rows if mutating else len(out_rows),
            "added_columns": added_columns,
            "removed_columns": removed_columns,
            "updated_dataset": (
                {"columns": after_cols, "column_types": after_types, "rows": after_rows}
                if (mutating and data_changed and not active_dropped)
                else None
            ),
            "derived_tables": derived_tables,
            "updated_tables": updated_tables,
            "dropped_tables": dropped_tables,
            "created_views": created_views,
            "created_indexes": created_indexes,
            "active_dropped": active_dropped,
        }
    except Exception:
        try:
            conn.execute("ROLLBACK")
        except Exception:
            pass
        raise
    finally:
        conn.close()
