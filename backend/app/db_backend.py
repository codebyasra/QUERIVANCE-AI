from contextlib import contextmanager
from pathlib import Path
import sqlite3
from typing import Any, Iterator

from app import storage_config

try:
    import psycopg2
    from psycopg2.extras import RealDictCursor
except ImportError:  # pragma: no cover - optional when using psycopg v3 or SQLite only
    psycopg2 = None  # type: ignore[assignment]
    RealDictCursor = None  # type: ignore[assignment]

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:  # pragma: no cover - optional when using psycopg2 or SQLite only
    psycopg = None  # type: ignore[assignment]
    dict_row = None  # type: ignore[assignment]


def is_postgres() -> bool:
    return storage_config.is_external_db_configured()


def is_mongodb() -> bool:
    return bool(storage_config.get_mongodb_uri())


def _translate_placeholders(sql: str) -> str:
    """Convert SQLite `?` parameters to `%s` while ignoring string literals."""
    out: list[str] = []
    in_single = False
    in_double = False
    i = 0
    length = len(sql)
    while i < length:
        ch = sql[i]
        if ch == "'" and not in_double:
            out.append(ch)
            if in_single and i + 1 < length and sql[i + 1] == "'":
                out.append("'")
                i += 2
                continue
            in_single = not in_single
        elif ch == '"' and not in_single:
            out.append(ch)
            in_double = not in_double
        elif ch == "?" and not in_single and not in_double:
            out.append("%s")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


class _PostgresConnectionWrapper:
    def __init__(self, conn: Any, driver: str) -> None:
        self._conn = conn
        self._driver = driver

    def execute(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> Any:
        pg_sql = _translate_placeholders(sql)
        if self._driver == "psycopg2":
            cur = self._conn.cursor(cursor_factory=RealDictCursor)
            cur.execute(pg_sql, params or None)
            return cur
        return self._conn.execute(pg_sql, params or None)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        self._conn.close()


@contextmanager
def connect(sqlite_path: Path) -> Iterator[Any]:
    if is_mongodb():
        from app.mongo_backend import connect as mongo_connect

        with mongo_connect(sqlite_path) as connection:
            yield connection
        return
    database_url = storage_config.get_database_url()
    if database_url:
        if psycopg2 is not None:
            raw_conn = psycopg2.connect(database_url, connect_timeout=10)
            wrapper = _PostgresConnectionWrapper(raw_conn, "psycopg2")
        elif psycopg is not None:
            raw_conn = psycopg.connect(database_url, row_factory=dict_row, connect_timeout=10)
            wrapper = _PostgresConnectionWrapper(raw_conn, "psycopg")
        else:
            raise RuntimeError(
                "DATABASE_URL is set, but neither psycopg2 nor psycopg is installed."
            )
        try:
            yield wrapper
            wrapper.commit()
        except Exception:
            wrapper.rollback()
            raise
        finally:
            wrapper.close()
        return

    sqlite_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(sqlite_path, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
