"""Idempotently copy the existing Queryvance SQLite stores into MongoDB.

Source files are opened read-only and never removed or modified. Re-running the
script replaces only records that have the same primary key in the target.
Run with: python -m scripts.migrate_sqlite_to_mongodb
"""
import os
import sqlite3
import hashlib
from pathlib import Path

from app.mongo_backend import _database, _key, _collection, prepare_document, store_file

ROOT = Path(__file__).resolve().parents[1]
FILES = (
    ".auth_users.sqlite3",
    ".project_workspace.sqlite3",
    ".workspace_sessions.sqlite3",
    ".queryvance_data.sqlite3",
)


def migrate_database(source: Path, db) -> dict[str, int]:
    uri = f"file:{source.resolve().as_posix()}?mode=ro"
    conn = sqlite3.connect(uri, uri=True)
    conn.row_factory = sqlite3.Row
    key = _key(source)
    schemas: dict[str, str] = {}
    counts: dict[str, int] = {}
    try:
        tables = conn.execute(
            "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
        for entry in tables:
            table, ddl = entry["name"], entry["sql"]
            if not ddl:
                continue
            schemas[table] = ddl
            info = conn.execute(f'PRAGMA table_info("{table.replace(chr(34), chr(34)*2)}")').fetchall()
            names = [row["name"] for row in info]
            pk = [row["name"] for row in sorted((r for r in info if r["pk"]), key=lambda r: r["pk"])]
            collection = _collection(db, key, table)
            for record in conn.execute(f'SELECT * FROM "{table.replace(chr(34), chr(34)*2)}"'):
                doc = dict(record)
                doc["_id"] = doc[pk[0]] if len(pk) == 1 else "|".join(str(doc[k]) for k in pk)
                doc = prepare_document(key, table, doc)
                collection.replace_one({"_id": doc["_id"]}, doc, upsert=True)
            counts[table] = conn.execute(f'SELECT COUNT(*) FROM "{table.replace(chr(34), chr(34)*2)}"').fetchone()[0]
            if collection.count_documents({}) < counts[table]:
                raise RuntimeError(f"Verification failed for {source.name}:{table}.")
        db["_qv_sqlite_schemas"].replace_one(
            {"_id": key}, {"_id": key, "tables": schemas}, upsert=True
        )
    finally:
        conn.close()
    return counts


def migrate_local_uploads(db) -> int:
    database = ROOT / ".queryvance_data.sqlite3"
    if not database.exists():
        return 0
    conn = sqlite3.connect(f"file:{database.resolve().as_posix()}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    copied = 0
    try:
        try:
            for row in conn.execute(
                "SELECT owner_token_hash, blob_key, filename, content FROM dataset_files"
            ):
                from app.mongo_backend import read_file
                if not read_file(row["blob_key"], row["owner_token_hash"]):
                    store_file(row["blob_key"], bytes(row["content"]), row["owner_token_hash"], row["filename"])
                    copied += 1
        except sqlite3.OperationalError:
            pass
        try:
            rows = conn.execute(
                "SELECT owner_token_hash, blob_key, source_filename FROM datasets WHERE blob_key IS NOT NULL"
            ).fetchall()
        except sqlite3.OperationalError:
            return 0
        upload_dir = ROOT / "uploads"
        for row in rows:
            file_path = (upload_dir / row["blob_key"]).resolve()
            if file_path.parent != upload_dir.resolve() or not file_path.is_file():
                continue
            from app.mongo_backend import read_file
            stored = read_file(row["blob_key"], row["owner_token_hash"])
            if stored:
                if hashlib.sha256(stored[0]).digest() != hashlib.sha256(file_path.read_bytes()).digest():
                    raise RuntimeError(f"GridFS verification failed for {row['blob_key']}.")
                continue
            content = file_path.read_bytes()
            store_file(
                row["blob_key"],
                content,
                row["owner_token_hash"],
                row["source_filename"] or file_path.name,
            )
            stored = read_file(row["blob_key"], row["owner_token_hash"])
            if not stored or hashlib.sha256(stored[0]).digest() != hashlib.sha256(content).digest():
                raise RuntimeError(f"GridFS verification failed for {row['blob_key']}.")
            copied += 1
    finally:
        conn.close()
    return copied


def main() -> None:
    if not os.environ.get("MONGODB_URI", "").strip():
        raise SystemExit("Set MONGODB_URI before running this migration.")
    db = _database()
    db.command("ping")
    total: dict[str, int] = {}
    for name in FILES:
        source = ROOT / name
        if not source.is_file():
            continue
        counts = migrate_database(source, db)
        total[name] = sum(counts.values())
        print(f"{name}: " + ", ".join(f"{table}={count}" for table, count in counts.items()))
    files = migrate_local_uploads(db)
    print(f"GridFS files copied: {files}")
    print(f"MongoDB database: {db.name}; records copied: {sum(total.values())}")


if __name__ == "__main__":
    main()
