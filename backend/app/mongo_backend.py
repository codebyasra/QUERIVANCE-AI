"""MongoDB-backed compatibility layer for the existing transactional stores.

Each store keeps its established SQL and transaction behavior in a short-lived
SQLite connection. MongoDB collections are the durable source of truth; a
process-wide lock serializes materialize/commit cycles within the single Render
instance. Documents are kept one-per-record, so existing ownership keys and
foreign-key relationships are preserved.
"""
from contextlib import contextmanager
import io
import json
import logging
import os
import sqlite3
import threading
from pathlib import Path
from typing import Any, Iterator

from pymongo import MongoClient
import gridfs

_lock = threading.RLock()
logger = logging.getLogger(__name__)
_client: MongoClient | None = None
_schemas: dict[str, dict[str, str]] = {}


def _database():
    global _client
    uri = os.environ.get("MONGODB_URI", "").strip()
    if not uri:
        raise RuntimeError("MONGODB_URI is required for MongoDB storage.")
    name = os.environ.get("MONGODB_DATABASE", "queryvance_ai").strip()
    if not name:
        raise RuntimeError("MONGODB_DATABASE cannot be empty.")
    if _client is None:
        _client = MongoClient(uri, serverSelectionTimeoutMS=10000, appname="QueryvanceAI")
        logger.info(
            "MongoDB selected database=%s auth_collection=auth_users__users",
            name,
        )
    return _client[name]


def ping() -> None:
    _database().command("ping")


def store_file(blob_key: str, content: bytes, owner_hash: str, filename: str) -> None:
    db = _database()
    bucket = gridfs.GridFSBucket(db, bucket_name="dataset_files")
    existing = db["dataset_files.files"].find_one({"filename": blob_key})
    if existing:
        bucket.delete(existing["_id"])
    bucket.upload_from_stream(
        blob_key,
        content,
        metadata={"owner_token_hash": owner_hash, "source_filename": filename},
    )


def read_file(blob_key: str, owner_hash: str) -> tuple[bytes, str] | None:
    db = _database()
    file_doc = db["dataset_files.files"].find_one({"filename": blob_key})
    if not file_doc or (file_doc.get("metadata") or {}).get("owner_token_hash") != owner_hash:
        return None
    bucket = gridfs.GridFSBucket(db, bucket_name="dataset_files")
    output = io.BytesIO()
    bucket.download_to_stream(file_doc["_id"], output)
    return output.getvalue(), (file_doc.get("metadata") or {}).get("source_filename", "dataset")


def remove_file(blob_key: str, owner_hash: str) -> None:
    db = _database()
    file_doc = db["dataset_files.files"].find_one({"filename": blob_key})
    if file_doc and (file_doc.get("metadata") or {}).get("owner_token_hash") == owner_hash:
        gridfs.GridFSBucket(db, bucket_name="dataset_files").delete(file_doc["_id"])


def _store_large_payload(name: str, content: bytes) -> None:
    db = _database()
    bucket = gridfs.GridFSBucket(db, bucket_name="qv_sqlite_payloads")
    prior = db["qv_sqlite_payloads.files"].find_one({"filename": name})
    if prior:
        bucket.delete(prior["_id"])
    bucket.upload_from_stream(name, content)


def _read_large_payload(name: str) -> bytes:
    db = _database()
    found = db["qv_sqlite_payloads.files"].find_one({"filename": name})
    if not found:
        raise RuntimeError("A large MongoDB-backed field is missing from GridFS.")
    stream = io.BytesIO()
    gridfs.GridFSBucket(db, bucket_name="qv_sqlite_payloads").download_to_stream(found["_id"], stream)
    return stream.getvalue()


def prepare_document(key: str, table: str, doc: dict[str, Any]) -> dict[str, Any]:
    for field, value in list(doc.items()):
        if field == "_id":
            continue
        if isinstance(value, str) and len(value.encode("utf-8")) > 8_000_000:
            name = f"{key}/{table}/{doc['_id']}/{field}"
            _store_large_payload(name, value.encode("utf-8"))
            doc[field] = {"__qv_gridfs_payload__": name, "binary": False}
        elif isinstance(value, bytes) and len(value) > 8_000_000:
            name = f"{key}/{table}/{doc['_id']}/{field}"
            _store_large_payload(name, value)
            doc[field] = {"__qv_gridfs_payload__": name, "binary": True}
    return doc


def _key(path: Path) -> str:
    return path.stem.lstrip(".").replace("-", "_")


def _collection(db, key: str, table: str):
    return db[f"{key}__{table}"]


def _load(db, key: str, conn: sqlite3.Connection) -> None:
    schema_doc = db["_qv_sqlite_schemas"].find_one({"_id": key})
    meta = schema_doc or {"tables": {}}
    auth_collection_documents = None
    auth_rows_loaded = 0
    if key == "auth_users":
        auth_collection_documents = _collection(db, key, "users").count_documents({})
        if auth_collection_documents and "users" not in meta.get("tables", {}):
            logger.error(
                "Mongo auth materialization refused schema_present=%s users_table_present=false "
                "collection_documents=%s; persisted auth records were not changed",
                schema_doc is not None,
                auth_collection_documents,
            )
            raise RuntimeError(
                "MongoDB auth users exist but the auth schema metadata is missing; "
                "refusing to overwrite persisted auth records."
            )

    for table, ddl in meta.get("tables", {}).items():
        conn.execute(ddl)
        safe = table.replace('"', '""')
        info = conn.execute(f'PRAGMA table_info("{safe}")').fetchall()
        names = [row[1] for row in info]
        for document in _collection(db, key, table).find({}, {"_id": 0}):
            document = dict(document)
            for field, value in list(document.items()):
                if isinstance(value, dict) and "__qv_gridfs_payload__" in value:
                    payload = _read_large_payload(value["__qv_gridfs_payload__"])
                    document[field] = payload if value.get("binary") else payload.decode("utf-8")
            values = [document.get(name) for name in names]
            placeholders = ",".join("?" for _ in names)
            quoted = ",".join('"' + name.replace('"', '""') + '"' for name in names)
            result = conn.execute(
                f'INSERT OR IGNORE INTO "{safe}" ({quoted}) VALUES ({placeholders})',
                values,
            )
            if key == "auth_users" and table == "users" and result.rowcount > 0:
                auth_rows_loaded += 1

    if key == "auth_users":
        logger.info(
            "Mongo auth materialization schema_present=%s users_table_present=%s "
            "collection_documents=%s sqlite_rows_loaded=%s",
            schema_doc is not None,
            "users" in meta.get("tables", {}),
            auth_collection_documents,
            auth_rows_loaded,
        )


def _save(db, key: str, conn: sqlite3.Connection) -> None:
    tables = [row[0] for row in conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    )]
    ddl_map: dict[str, str] = {}
    for table in tables:
        safe = table.replace('"', '""')
        ddl = conn.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()[0]
        if not ddl:
            continue
        ddl_map[table] = ddl
        info = conn.execute(f'PRAGMA table_info("{safe}")').fetchall()
        names = [row[1] for row in info]
        pk = [row[1] for row in sorted((r for r in info if r[5]), key=lambda r: r[5])]
        collection = _collection(db, key, table)
        collection.delete_many({})
        docs = []
        for row in conn.execute(f'SELECT * FROM "{safe}"'):
            doc = dict(zip(names, row))
            if len(pk) == 1:
                doc["_id"] = doc[pk[0]]
            elif pk:
                doc["_id"] = json.dumps([doc[name] for name in pk], ensure_ascii=False, separators=(",", ":"))
            doc = prepare_document(key, table, doc)
            docs.append(doc)
            if len(docs) >= 500:
                collection.insert_many(docs, ordered=False)
                docs = []
        if docs:
            collection.insert_many(docs, ordered=False)
    db["_qv_sqlite_schemas"].replace_one({"_id": key}, {"_id": key, "tables": ddl_map}, upsert=True)


@contextmanager
def connect(path: Path) -> Iterator[sqlite3.Connection]:
    db = _database()
    key = _key(path)
    with _lock:
        conn = sqlite3.connect(":memory:")
        conn.row_factory = sqlite3.Row
        try:
            _load(db, key, conn)
            yield conn
            conn.commit()
            _save(db, key, conn)
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
