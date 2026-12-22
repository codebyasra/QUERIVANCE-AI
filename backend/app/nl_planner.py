from dataclasses import dataclass, field
import difflib
import re
from typing import Any

from app.sql_engine import sanitize_table_name
from app.sql_security import quote_ident, quote_lit


@dataclass
class PlannedOperation:
    status: str  # "ok" | "needs_clarification" | "error"
    operation: str
    sql: str = ""
    explanation: str = ""
    destructive: bool = False
    mutating: bool = False
    error: str | None = None
    error_type: str | None = None
    available_columns: list[str] = field(default_factory=list)
    clarification_options: list[dict[str, str]] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Column & table matching helpers
# ---------------------------------------------------------------------------

def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(text).lower())


def _split_tokens(name: str) -> list[str]:
    s = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", str(name))
    s = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1 \2", s)
    return [t.lower() for t in re.split(r"[^A-Za-z0-9]+", s) if t]


def resolve_column(phrase: str, columns: list[str]) -> tuple[str | None, list[str]]:
    """Resolve a user phrase to an exact column name. Returns (matched_col, ambiguous_candidates)."""
    raw = (phrase or "").strip().strip('"\'`')
    n = _norm(raw)
    if not n:
        return None, []

    norms = {c: _norm(c) for c in columns}

    # 1. Exact normalized match
    for c, nc in norms.items():
        if nc == n:
            return c, []

    # 2. Singular/plural normalization (salaries -> Salary, cities -> City)
    singular_variants = [n]
    if n.endswith("ies") and len(n) > 3:
        singular_variants.append(n[:-3] + "y")
    if n.endswith("es") and len(n) > 3:
        singular_variants.append(n[:-2])
    if n.endswith("s") and len(n) > 2:
        singular_variants.append(n[:-1])
    for sv in singular_variants:
        for c, nc in norms.items():
            if nc == sv:
                return c, []

    # 3. Partial containment if unambiguous
    partial = [
        c for c, nc in norms.items()
        if len(n) >= 3 and (n in nc or (len(nc) >= 3 and nc in n))
    ]
    if len(partial) == 1:
        return partial[0], []
    if len(partial) > 1:
        # Prefer exact token suffix/prefix match if unique
        exact_tok = [c for c in partial if _split_tokens(c) and n in _split_tokens(c)]
        if len(exact_tok) == 1:
            return exact_tok[0], []
        return None, partial

    # 4. Fuzzy match
    close = difflib.get_close_matches(n, list(norms.values()), n=2, cutoff=0.82)
    if len(close) == 1:
        for c, nc in norms.items():
            if nc == close[0]:
                return c, []

    return None, []


def _col_regex(name: str) -> re.Pattern[str] | None:
    tokens = _split_tokens(name)
    if not tokens:
        return None
    parts = []
    for t in tokens:
        if len(t) > 2 and t.endswith("y"):
            parts.append(f"{re.escape(t[:-1])}(?:y|ies)")
        elif len(t) > 2 and not t.endswith("s"):
            parts.append(f"{re.escape(t)}(?:e?s)?")
        else:
            parts.append(re.escape(t))
    return re.compile(r"\b" + r"[\s_-]*".join(parts) + r"\b", re.I)


def find_column_mentions(text: str, columns: list[str]) -> list[dict[str, Any]]:
    hits: list[dict[str, Any]] = []
    for col in columns:
        rx = _col_regex(col)
        if not rx:
            continue
        for m in rx.finditer(text):
            if m.end() > m.start():
                hits.append({"col": col, "start": m.start(), "end": m.end(), "text": m.group(0)})
    hits.sort(key=lambda h: (-(h["end"] - h["start"]), h["start"]))
    chosen: list[dict[str, Any]] = []
    for h in hits:
        if not any(h["start"] < c["end"] and c["start"] < h["end"] for c in chosen):
            chosen.append(h)
    return sorted(chosen, key=lambda h: h["start"])


def _analyse_columns(columns: list[str], rows: list[dict]) -> tuple[set[str], set[str], set[str]]:
    numeric: set[str] = set()
    str_numeric: set[str] = set()
    date_cols: set[str] = set()

    for col in columns:
        seen_num = 0
        ok_num = True
        has_str_num = False
        seen_date = 0
        ok_date = True
        for row in rows:
            v = row.get(col)
            if v is None or (isinstance(v, str) and v.strip() == ""):
                continue
            if isinstance(v, bool):
                ok_num = False
                ok_date = False
                break
            if isinstance(v, (int, float)):
                seen_num += 1
                ok_date = False
            elif isinstance(v, str):
                s = v.strip()
                try:
                    float(s)
                    seen_num += 1
                    has_str_num = True
                    ok_date = False
                except ValueError:
                    ok_num = False
                    if re.match(r"^\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?$", s):
                        seen_date += 1
                    else:
                        ok_date = False
            else:
                ok_num = False
                ok_date = False
                break
        if ok_num and seen_num > 0:
            numeric.add(col)
            if has_str_num:
                str_numeric.add(col)
        elif ok_date and seen_date > 0:
            date_cols.add(col)
        elif re.search(r"date|month|time|day|year|period", col, re.I) and col not in numeric:
            date_cols.add(col)

    return numeric, str_numeric, date_cols


def _col_expr(col: str, str_numeric: set[str]) -> str:
    return f"TRY_CAST({quote_ident(col)} AS DOUBLE)" if col in str_numeric else quote_ident(col)


def _format_literal(val_str: str) -> tuple[str, bool]:
    s = val_str.strip()
    if (len(s) >= 2 and s[0] == s[-1] and s[0] in ("'", '"')):
        inner = s[1:-1]
        return quote_lit(inner), False
    if re.fullmatch(r"-?\d+(?:\.\d+)?", s):
        return s, True
    if s.lower() in ("true", "false"):
        return s.upper(), False
    return quote_lit(s), False


def _infer_sql_type_from_values(values: list[str]) -> tuple[str, list[str]]:
    """Convert raw string values into SQL literals and infer a clean DuckDB column type."""
    cleaned = [v.strip() for v in values]
    non_null = [v for v in cleaned if v.lower() not in ("null", "none", "")]
    if non_null and all(re.fullmatch(r"-?\d+", v.strip("'\"")) for v in non_null):
        lits = ["NULL" if v.lower() in ("null", "none", "") else v.strip("'\"") for v in cleaned]
        return "BIGINT", lits
    if non_null and all(re.fullmatch(r"-?\d+(?:\.\d+)?", v.strip("'\"")) for v in non_null):
        lits = ["NULL" if v.lower() in ("null", "none", "") else v.strip("'\"") for v in cleaned]
        return "DOUBLE", lits
    if non_null and all(v.strip("'\"").lower() in ("true", "false") for v in non_null):
        lits = [
            "NULL" if v.lower() in ("null", "none", "") else v.strip("'\"").upper()
            for v in cleaned
        ]
        return "BOOLEAN", lits

    lits = []
    for v in cleaned:
        if v.lower() in ("null", "none", ""):
            lits.append("NULL")
        else:
            inner = v[1:-1] if len(v) >= 2 and v[0] == v[-1] and v[0] in ("'", '"') else v
            lits.append(quote_lit(inner))
    return "VARCHAR", lits


def _sanitize_new_col_name(raw: str) -> str:
    s = raw.strip().strip('"\'`.,;')
    s = re.sub(r"^(?:named|called|column|col)\s+", "", s, flags=re.I).strip()
    s = re.sub(r"\s+", "_", s)
    return s


# ---------------------------------------------------------------------------
# Condition / WHERE clause parser (AND / OR / NOT / BETWEEN / IN / LIKE / NULL)
# ---------------------------------------------------------------------------

def _split_top_level_bool(expr: str) -> list[str]:
    """Split boolean expression into tokens alternating conditions and AND/OR connectors."""
    parts = re.split(r"\s+\b(AND|OR)\b\s+", expr.strip(), flags=re.I)
    return [p.strip() for p in parts if p.strip()]


def _parse_single_condition(
    cond: str,
    columns: list[str],
    numeric: set[str],
    str_numeric: set[str],
) -> tuple[str | None, str | None]:
    """Parse one predicate into DuckDB SQL. Returns (sql_expr, error_message)."""
    c = cond.strip().rstrip(".,;")
    negate = False
    if re.match(r"^not\s+", c, re.I):
        negate = True
        c = re.sub(r"^not\s+", "", c, flags=re.I).strip()

    # 1. Missing / Null / Empty check: "<col> is missing / is null / is not null / is empty"
    m_null = re.match(
        r"^(?:the\s+)?(.+?)\s+(?:is\s+not\s+(?:null|missing|empty|blank)|not\s+null|is\s+(?:null|missing|empty|blank)|missing)$",
        c,
        re.I,
    )
    if m_null:
        col, amb = resolve_column(m_null.group(1), columns)
        if amb:
            return None, f"'{m_null.group(1)}' matches multiple columns ({', '.join(amb)})."
        if not col:
            return None, f"Column '{m_null.group(1).strip()}' was not found. Available columns: {', '.join(columns)}."
        is_not = bool(re.search(r"\bnot\b", c, re.I)) ^ negate
        qid = quote_ident(col)
        if is_not:
            return f"({qid} IS NOT NULL AND TRIM(CAST({qid} AS VARCHAR)) <> '')", None
        return f"({qid} IS NULL OR TRIM(CAST({qid} AS VARCHAR)) = '')", None

    # 2. BETWEEN: "<col> [is] between X and Y"
    m_btw = re.match(
        r"^(?:the\s+)?(.+?)\s+(?:is\s+)?between\s+([^\s]+)\s+and\s+([^\s]+)$",
        c,
        re.I,
    )
    if m_btw:
        col, amb = resolve_column(m_btw.group(1), columns)
        if amb:
            return None, f"'{m_btw.group(1)}' matches multiple columns ({', '.join(amb)})."
        if not col:
            return None, f"Column '{m_btw.group(1).strip()}' was not found. Available columns: {', '.join(columns)}."
        v1, n1 = _format_literal(m_btw.group(2))
        v2, n2 = _format_literal(m_btw.group(3))
        lhs = f"TRY_CAST({quote_ident(col)} AS DOUBLE)" if (n1 and n2) or col in numeric else quote_ident(col)
        sql = f"{lhs} BETWEEN {v1} AND {v2}"
        return (f"NOT ({sql})" if negate else sql), None

    # 3. IN / NOT IN: "<col> [not] in (a, b, c)"
    m_in = re.match(
        r"^(?:the\s+)?(.+?)\s+(not\s+)?in\s*\(([^)]+)\)$",
        c,
        re.I,
    )
    if m_in:
        col, amb = resolve_column(m_in.group(1), columns)
        if amb:
            return None, f"'{m_in.group(1)}' matches multiple columns ({', '.join(amb)})."
        if not col:
            return None, f"Column '{m_in.group(1).strip()}' was not found. Available columns: {', '.join(columns)}."
        items = [x.strip() for x in m_in.group(3).split(",") if x.strip()]
        if not items:
            return None, "Empty IN (...) list."
        lits = [_format_literal(x) for x in items]
        all_num = all(is_num for _, is_num in lits)
        not_in = bool(m_in.group(2)) ^ negate
        op = "NOT IN" if not_in else "IN"
        if all_num and col in numeric:
            sql = f"{_col_expr(col, str_numeric)} {op} ({', '.join(v for v, _ in lits)})"
        else:
            lowers = [quote_lit(x.strip().strip("'\"").lower()) for x in items]
            sql = f"LOWER(TRIM(CAST({quote_ident(col)} AS VARCHAR))) {op} ({', '.join(lowers)})"
        return sql, None

    # 4. LIKE / ILIKE / contains / starts with / ends with
    m_like = re.match(
        r"^(?:the\s+)?(.+?)\s+(not\s+)?(ilike|like|contains|containing|starts\s+with|starting\s+with|ends\s+with|ending\s+with)\s+(.+)$",
        c,
        re.I,
    )
    if m_like:
        col, amb = resolve_column(m_like.group(1), columns)
        if amb:
            return None, f"'{m_like.group(1)}' matches multiple columns ({', '.join(amb)})."
        if not col:
            return None, f"Column '{m_like.group(1).strip()}' was not found. Available columns: {', '.join(columns)}."
        verb = m_like.group(3).lower()
        val = m_like.group(4).strip().strip("'\"")
        is_not = bool(m_like.group(2)) ^ negate
        if "starts" in verb or "starting" in verb:
            pat = f"{val}%"
        elif "ends" in verb or "ending" in verb:
            pat = f"%{val}"
        elif verb in ("like", "ilike") and ("%" in val or "_" in val):
            pat = val
        else:
            pat = f"%{val}%"
        op = "NOT ILIKE" if is_not else "ILIKE"
        return f"CAST({quote_ident(col)} AS VARCHAR) {op} {quote_lit(pat)}", None

    # 5. Comparisons: >=, <=, !=, <>, >, <, =, is, equals, above, below, greater than, less than...
    op_patterns = [
        (r"(?:is\s+greater\s+than\s+or\s+equal\s+to|greater\s+than\s+or\s+equal\s+to|>=|at\s+least)", ">="),
        (r"(?:is\s+less\s+than\s+or\s+equal\s+to|less\s+than\s+or\s+equal\s+to|<=|at\s+most)", "<="),
        (r"(?:is\s+not\s+equal\s+to|not\s+equal\s+to|is\s+not|!=|<>)", "<>"),
        (r"(?:is\s+greater\s+than|greater\s+than|is\s+more\s+than|more\s+than|is\s+above|above|is\s+over|over|higher\s+than|>)", ">"),
        (r"(?:is\s+less\s+than|less\s+than|is\s+below|below|is\s+under|under|lower\s+than|<)", "<"),
        (r"(?:is\s+equal\s+to|equals|equal\s+to|==|=|is|:)", "="),
    ]
    for pat, sql_op in op_patterns:
        m_cmp = re.match(rf"^(?:the\s+)?(.+?)\s+{pat}\s+(.+)$", c, re.I)
        if m_cmp:
            col_phrase, raw_val = m_cmp.group(1), m_cmp.group(2)
            col, amb = resolve_column(col_phrase, columns)
            if amb:
                return None, f"'{col_phrase.strip()}' matches multiple columns ({', '.join(amb)})."
            if not col:
                return None, f"Column '{col_phrase.strip()}' was not found. Available columns: {', '.join(columns)}."
            lit, is_num = _format_literal(raw_val)
            if is_num:
                lhs = f"TRY_CAST({quote_ident(col)} AS DOUBLE)"
                sql = f"{lhs} {sql_op} {lit}"
            elif sql_op in ("=", "<>"):
                inner = raw_val.strip().strip("'\"").lower()
                sql = f"LOWER(TRIM(CAST({quote_ident(col)} AS VARCHAR))) {sql_op} {quote_lit(inner)}"
            else:
                sql = f"CAST({quote_ident(col)} AS VARCHAR) {sql_op} {lit}"
            return (f"NOT ({sql})" if negate else sql), None

    return None, f"Could not parse condition: '{cond}'."


def parse_where_clause(
    where_text: str,
    columns: list[str],
    numeric: set[str],
    str_numeric: set[str],
) -> tuple[str | None, str | None]:
    """Parse natural-language AND/OR conditions (including BETWEEN chained 'between X and Y') into SQL."""
    # Protect 'BETWEEN x AND y' from splitting on AND
    protected = re.sub(
        r"\bbetween\s+([^\s]+)\s+and\s+([^\s]+)",
        lambda m: f"BETWEEN {m.group(1)} __BTW_AND__ {m.group(2)}",
        where_text,
        flags=re.I,
    )
    tokens = _split_top_level_bool(protected)
    if not tokens:
        return None, "Empty filter condition."

    out_parts: list[str] = []
    for tok in tokens:
        if tok.upper() in ("AND", "OR"):
            out_parts.append(tok.upper())
            continue
        restored = tok.replace("__BTW_AND__", "AND")
        sql_part, err = _parse_single_condition(restored, columns, numeric, str_numeric)
        if err or not sql_part:
            return None, err or f"Invalid condition: {restored}"
        out_parts.append(sql_part)

    return " ".join(out_parts), None


# ---------------------------------------------------------------------------
# Formula expression parser (for calculated columns)
# ---------------------------------------------------------------------------

def _translate_formula(expr: str, columns: list[str], str_numeric: set[str]) -> tuple[str | None, str | None]:
    """Translate a formula like 'Quantity * Price' or '(Revenue - Cost) / Revenue' into DuckDB SQL."""
    raw = expr.strip()
    if not raw:
        return None, "Formula expression is empty."

    # Replace column mentions or identifier tokens safely
    token_re = re.compile(r"'[^']*'|\"[^\"]*\"|\b\d+(?:\.\d+)?\b|[A-Za-z_][A-Za-z0-9_ ]*|[+\-*/(),]")
    sql_funcs = {"round", "abs", "ceil", "floor", "sqrt", "coalesce", "upper", "lower", "trim", "length", "cast", "try_cast", "case", "when", "then", "else", "end"}

    # First replace multi-word column mentions greedily
    mentions = find_column_mentions(raw, columns)
    out = ""
    cursor = 0
    for m in mentions:
        chunk = raw[cursor:m["start"]]
        err = _validate_formula_chunk(chunk, columns, sql_funcs)
        if err:
            return None, err
        out += chunk + _col_expr(m["col"], str_numeric)
        cursor = m["end"]
    tail = raw[cursor:]
    err = _validate_formula_chunk(tail, columns, sql_funcs)
    if err:
        return None, err
    out += tail

    if not out.strip():
        return None, "Invalid formula."
    return out.strip(), None


def _validate_formula_chunk(chunk: str, columns: list[str], sql_funcs: set[str]) -> str | None:
    stripped = re.sub(r"'[^']*'", " ", chunk)
    words_found = re.findall(r"[A-Za-z_][A-Za-z0-9_]*", stripped)
    for w in words_found:
        if w.lower() in sql_funcs:
            continue
        col, _ = resolve_column(w, columns)
        if not col:
            return f"Unknown column '{w}' in formula. Available columns: {', '.join(columns)}."
    return None


# ---------------------------------------------------------------------------
# Single-step NL -> SQL planner
# ---------------------------------------------------------------------------

def _is_direct_sql(text: str) -> bool:
    q = (text or "").strip()
    if re.match(r"^\s*with\s+[A-Za-z_\"][A-Za-z0-9_\"]*\s*(?:\([^)]*\))?\s*as\s*\(", q, re.I):
        return True
    if re.match(r"^\s*select\b", q, re.I):
        return bool(re.search(r"\bfrom\s+[A-Za-z_\"(]", q, re.I) or re.match(r"^\s*select\s+[\d'\"(]", q, re.I))
    if re.match(
        r"^\s*create\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+)?(?:table|view|unique\s+index|index)\s+[A-Za-z_\"][A-Za-z0-9_\"]*\s*(?:\(|\bas\b|\bon\b)",
        q,
        re.I,
    ):
        return True
    if re.match(r"^\s*(?:alter\s+table|insert\s+into|delete\s+from|truncate\s+(?:table\s+)?[A-Za-z_\"])\b", q, re.I):
        return True
    if re.match(r"^\s*update\s+[A-Za-z_\"][A-Za-z0-9_\"]*\s+set\b", q, re.I):
        return True
    if re.match(r"^\s*drop\s+(?:table|view|index)\s+(?:if\s+exists\s+)?[A-Za-z_\"]", q, re.I):
        return True
    if re.match(r"^\s*(?:describe|explain)\s+[A-Za-z_\"(]|^\s*show\s+(?:tables|all\s+tables|databases)\b", q, re.I):
        return True
    return False


def _plan_single_instruction(
    instruction: str,
    columns: list[str],
    rows: list[dict],
    tables: dict[str, dict] | None = None,
    mismatch_strategy: str | None = None,
) -> PlannedOperation:
    q = instruction.strip().rstrip(";").strip()
    q_clean = q.rstrip("?.!").strip()
    if not q_clean:
        return PlannedOperation(status="error", operation="EMPTY", error="Please enter an instruction or SQL query.")

    m_named_const = re.search(
        r"\bcreate\s+(?:a\s+)?(?:new\s+)?column\s+(?:named|called)\s+"
        r"(?P<name>[A-Za-z_][A-Za-z0-9_]*)\s+and\s+set\s+all\s+(?:rows|values)\s+to\s+(?P<value>.+)$",
        q_clean,
        re.I,
    )
    if m_named_const:
        col_name = _sanitize_new_col_name(m_named_const.group("name"))
        lit, is_num = _format_literal(m_named_const.group("value").strip())
        dtype = "DOUBLE" if is_num else "VARCHAR"
        sql = (
            f"ALTER TABLE dataset ADD COLUMN {quote_ident(col_name)} {dtype}; "
            f"UPDATE dataset SET {quote_ident(col_name)} = {lit}"
        )
        return PlannedOperation(
            status="ok",
            operation="ADD_COLUMN",
            sql=sql,
            explanation=f"Created column '{col_name}' ({dtype}) and set all rows to {lit}.",
            mutating=True,
            available_columns=[*columns, col_name],
        )

    numeric, str_numeric, date_cols = _analyse_columns(columns, rows)
    available_msg = f"Available columns: {', '.join(columns)}."

    # ------------------------------------------------------------------
    # 0. Direct SQL statements
    # ------------------------------------------------------------------
    if _is_direct_sql(q):
        first_kw = re.match(r"^([A-Za-z]+)", q).group(1).upper()
        mutating = first_kw in {"CREATE", "ALTER", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "DROP"}
        destructive = first_kw in {"DELETE", "DROP", "TRUNCATE"} or (
            first_kw == "ALTER" and bool(re.search(r"\bdrop\s+column\b", q, re.I))
        )
        return PlannedOperation(
            status="ok",
            operation=first_kw,
            sql=q,
            explanation=f"Executing direct {first_kw} SQL statement on DuckDB.",
            mutating=mutating,
            destructive=destructive,
            available_columns=columns,
        )

    # ------------------------------------------------------------------
    # 1. CREATE TABLE / VIEW / DERIVED DATASET
    # ------------------------------------------------------------------
    m_create_tbl = re.match(
        r"^(?:create|make|build)\s+(?:a\s+)?(?:new\s+)?(?:derived\s+)?(?P<kind>table|dataset|view)\s+"
        r"(?:(?:named|called)\s+(?P<tname>[A-Za-z_][A-Za-z0-9_]*)\s+)?(?P<rest>.*)$",
        q_clean,
        re.I,
    )
    if m_create_tbl:
        kind_word = m_create_tbl.group("kind").lower()
        tname = m_create_tbl.group("tname")
        rest = m_create_tbl.group("rest").strip()
        where_sql = ""
        m_wh = re.search(r"\b(?:where|with|having)\s+(.+)$", rest, re.I)
        if m_wh:
            w_sql, w_err = parse_where_clause(m_wh.group(1), columns, numeric, str_numeric)
            if w_err:
                return PlannedOperation(status="error", operation="CREATE_TABLE", error=w_err, available_columns=columns)
            where_sql = f" WHERE {w_sql}"
            rest = rest[: m_wh.start()].strip()

        cols_mentions = find_column_mentions(rest, columns)
        if not cols_mentions and re.search(r"\bcontaining\b|\bwith\b|\bcolumns?\b", rest, re.I):
            # Check for explicit unknown column names after containing
            after_kw = re.sub(r"^(?:containing|with|from|of|for)\s+", "", rest, flags=re.I)
            parts = [p.strip() for p in re.split(r",|\band\b", after_kw, flags=re.I) if p.strip()]
            resolved_cols = []
            for p in parts:
                c, amb = resolve_column(p, columns)
                if not c:
                    return PlannedOperation(
                        status="error",
                        operation="CREATE_TABLE",
                        error=f"Column '{p}' was not found. {available_msg}",
                        available_columns=columns,
                    )
                resolved_cols.append(c)
            select_cols = ", ".join(quote_ident(c) for c in resolved_cols)
        elif cols_mentions:
            select_cols = ", ".join(quote_ident(m["col"]) for m in cols_mentions)
        else:
            select_cols = "*"

        if not tname:
            # Generate clean derived table name
            slug = re.sub(r"[^A-Za-z0-9]+", "_", rest or "derived_table").strip("_").lower()[:28]
            tname = f"derived_{slug}" if slug else "derived_table"
            if tname[0].isdigit():
                tname = f"t_{tname}"
        tname = sanitize_table_name(tname)

        obj = "VIEW" if kind_word == "view" else "TABLE"
        sql = f"CREATE OR REPLACE {obj} {quote_ident(tname)} AS SELECT {select_cols} FROM dataset{where_sql}"
        return PlannedOperation(
            status="ok",
            operation="CREATE_VIEW" if obj == "VIEW" else "CREATE_TABLE",
            sql=sql,
            explanation=f"Created new {obj.lower()} '{tname}' from dataset.",
            mutating=True,
            destructive=False,
            available_columns=columns,
        )

    # ------------------------------------------------------------------
    # 2. CREATE / ADD COLUMN (constant, formula, explicit values, or empty)
    # ------------------------------------------------------------------
    # 2a. "Create [a new] column [named] X [= formula | and insert values ... | set all rows to ...]"
    m_add_col = re.match(
        r"^(?:create|add|make)\s+(?:a\s+)?(?:new\s+)?(?:calculated\s+)?col(?:umn)?\s+(?:(?:named|called)\s+)?(?P<body>.+)$",
        q_clean,
        re.I,
    )
    if m_add_col:
        body = m_add_col.group("body").strip()

        # Check formula: "TotalAmount = Quantity * Price" or "Profit as Revenue - Cost"
        m_eq = re.match(r"^(?P<cname>[A-Za-z_\"][A-Za-z0-9_ \"]*?)\s*(?:=|\bas\b)\s*(?P<expr>.+)$", body, re.I)
        if m_eq:
            col_name = _sanitize_new_col_name(m_eq.group("cname"))
            expr_raw = m_eq.group("expr").strip()
            # Could be a single constant literal like Category = 'General'
            if (len(expr_raw) >= 2 and expr_raw[0] == expr_raw[-1] and expr_raw[0] in ("'", '"')) or re.fullmatch(
                r"-?\d+(?:\.\d+)?", expr_raw
            ):
                lit, is_num = _format_literal(expr_raw)
                dtype = "DOUBLE" if is_num else "VARCHAR"
                if col_name in columns:
                    sql = f"UPDATE dataset SET {quote_ident(col_name)} = {lit}"
                    expl = f"Updated all rows in '{col_name}' to {lit}."
                else:
                    sql = f"ALTER TABLE dataset ADD COLUMN {quote_ident(col_name)} {dtype}; UPDATE dataset SET {quote_ident(col_name)} = {lit}"
                    expl = f"Created column '{col_name}' ({dtype}) and set all rows to {lit}."
                return PlannedOperation(
                    status="ok",
                    operation="ADD_COLUMN",
                    sql=sql,
                    explanation=expl,
                    mutating=True,
                    available_columns=columns,
                )

            sql_expr, err = _translate_formula(expr_raw, columns, str_numeric)
            if err or not sql_expr:
                return PlannedOperation(status="error", operation="ADD_COLUMN", error=err, available_columns=columns)
            if col_name in columns:
                sql = f"UPDATE dataset SET {quote_ident(col_name)} = ({sql_expr})"
                expl = f"Updated column '{col_name}' using formula {expr_raw}."
            else:
                sql = (
                    f"ALTER TABLE dataset ADD COLUMN {quote_ident(col_name)} DOUBLE; "
                    f"UPDATE dataset SET {quote_ident(col_name)} = ({sql_expr})"
                )
                expl = f"Created calculated column '{col_name}' = {expr_raw}."
            return PlannedOperation(
                status="ok",
                operation="ADD_COLUMN",
                sql=sql,
                explanation=expl,
                mutating=True,
                available_columns=columns,
            )

        # Check "named X and set all rows to 'General'" / "X with default 'General'"
        m_set_all = re.match(
            r"^(?P<cname>.+?)\s+(?:and\s+)?(?:set\s+(?:all\s+)?(?:rows|values)?\s+to|with\s+(?:default|value))\s+(?P<val>.+)$",
            body,
            re.I,
        )
        if m_set_all:
            col_name = _sanitize_new_col_name(m_set_all.group("cname"))
            lit, is_num = _format_literal(m_set_all.group("val"))
            dtype = "DOUBLE" if is_num else "VARCHAR"
            sql = f"ALTER TABLE dataset ADD COLUMN {quote_ident(col_name)} {dtype}; UPDATE dataset SET {quote_ident(col_name)} = {lit}"
            return PlannedOperation(
                status="ok",
                operation="ADD_COLUMN",
                sql=sql,
                explanation=f"Created column '{col_name}' ({dtype}) and set all rows to {lit}.",
                mutating=True,
                available_columns=columns,
            )

        # Check "named X and insert values 25000, 30000, ..."
        m_vals = re.match(
            r"^(?P<cname>[A-Za-z_\"][A-Za-z0-9_ \"]*?)\s+(?:and\s+)?(?:insert|with|having|populate)\s+(?:the\s+)?values?\s*[:=]?\s*(?P<vals>.+)$",
            body,
            re.I,
        )
        if m_vals:
            col_name = _sanitize_new_col_name(m_vals.group("cname"))
            raw_vals = [v.strip() for v in re.split(r"\s*,\s*", m_vals.group("vals").strip("[]() ")) if v.strip()]
            return _build_column_values_plan(col_name, raw_vals, columns, rows, mismatch_strategy)

        # Bare "Create a salary column" / "Create column named Salary"
        col_name = _sanitize_new_col_name(body)
        if col_name in columns:
            return PlannedOperation(
                status="error",
                operation="ADD_COLUMN",
                error=f"Column '{col_name}' already exists in this dataset.",
                available_columns=columns,
            )
        sql = f"ALTER TABLE dataset ADD COLUMN {quote_ident(col_name)} VARCHAR"
        return PlannedOperation(
            status="ok",
            operation="ADD_COLUMN",
            sql=sql,
            explanation=f"Created new empty column '{col_name}' (initialized with NULL values).",
            mutating=True,
            available_columns=columns,
        )

    # Alternate phrasing: "Create a <Name> column" -> e.g., "Create a salary column"
    m_alt_col = re.match(
        r"^(?:create|add|make)\s+(?:a\s+)?(?:new\s+)?(?P<cname>[A-Za-z_][A-Za-z0-9_ ]*?)\s+col(?:umn)?(?:\s+(?:and|with)\s+(?P<rest>.+))?$",
        q_clean,
        re.I,
    )
    if m_alt_col:
        col_name = _sanitize_new_col_name(m_alt_col.group("cname"))
        rest = (m_alt_col.group("rest") or "").strip()
        if rest:
            m_vals2 = re.match(r"^(?:insert|populate|set)?\s*(?:the\s+)?values?\s*[:=]?\s*(?P<vals>.+)$", rest, re.I)
            if m_vals2:
                raw_vals = [v.strip() for v in re.split(r"\s*,\s*", m_vals2.group("vals").strip("[]() ")) if v.strip()]
                return _build_column_values_plan(col_name, raw_vals, columns, rows, mismatch_strategy)
        if col_name in columns:
            return PlannedOperation(
                status="error",
                operation="ADD_COLUMN",
                error=f"Column '{col_name}' already exists in this dataset.",
                available_columns=columns,
            )
        return PlannedOperation(
            status="ok",
            operation="ADD_COLUMN",
            sql=f"ALTER TABLE dataset ADD COLUMN {quote_ident(col_name)} VARCHAR",
            explanation=f"Created new empty column '{col_name}' (initialized with NULL values).",
            mutating=True,
            available_columns=columns,
        )

    # 2b. "Insert values 25000, 30000, ... into Salary" or bare "Insert [these] values 25000, ..."
    m_ins_vals = re.match(
        r"^(?:insert|populate|fill|add)\s+(?:these\s+|the\s+)?values?\s*[:=]?\s*(?P<vals>.+?)\s+(?:into|in|to|for)\s+(?:column\s+)?(?P<cname>[A-Za-z_\"][A-Za-z0-9_ \"]*)$",
        q_clean,
        re.I,
    )
    if m_ins_vals:
        raw_vals = [v.strip() for v in re.split(r"\s*,\s*", m_ins_vals.group("vals").strip("[]() ")) if v.strip()]
        raw_cname = m_ins_vals.group("cname").strip()
        existing_col, _ = resolve_column(raw_cname, columns)
        col_name = existing_col or _sanitize_new_col_name(raw_cname)
        return _build_column_values_plan(col_name, raw_vals, columns, rows, mismatch_strategy)

    m_ins_bare = re.match(
        r"^(?:insert|populate|add)\s+(?:these\s+|the\s+)?values?\s*[:=]?\s*(?P<vals>.+)$",
        q_clean,
        re.I,
    )
    if m_ins_bare:
        raw_vals = [v.strip() for v in re.split(r"\s*,\s*", m_ins_bare.group("vals").strip("[]() ")) if v.strip()]
        empty_cols = [
            c for c in columns
            if all(r.get(c) is None or (isinstance(r.get(c), str) and r.get(c, "").strip() == "") for r in rows)
        ]
        if len(empty_cols) == 1:
            return _build_column_values_plan(empty_cols[0], raw_vals, columns, rows, mismatch_strategy)
        return PlannedOperation(
            status="error",
            operation="ADD_COLUMN",
            error=f"Please specify which column to insert these values into (e.g. 'Insert values ... into <column>'). {available_msg}",
            available_columns=columns,
        )

    # ------------------------------------------------------------------
    # 3. DELETE / DROP / TRUNCATE / REMOVE DUPLICATES / REMOVE MISSING
    # ------------------------------------------------------------------
    # 3a. Delete / Drop table
    m_drop_tbl = re.match(
        r"^(?:delete|drop|remove)\s+(?:the\s+)?table\s+(?P<tname>[A-Za-z_\"][A-Za-z0-9_\"]*)$",
        q_clean,
        re.I,
    )
    if m_drop_tbl:
        tname = sanitize_table_name(m_drop_tbl.group("tname").strip('"'))
        return PlannedOperation(
            status="ok",
            operation="DROP_TABLE",
            sql=f"DROP TABLE IF EXISTS {quote_ident(tname)}",
            explanation=f"Drop table '{tname}' from the workspace.",
            mutating=True,
            destructive=True,
            available_columns=columns,
        )

    # 3b. Truncate table
    if re.match(r"^(?:truncate|clear\s+all\s+rows\s+(?:in|from))\s+(?:the\s+)?(?:table|dataset)", q_clean, re.I):
        return PlannedOperation(
            status="ok",
            operation="TRUNCATE",
            sql="TRUNCATE TABLE dataset",
            explanation="Remove all rows from the active dataset while keeping columns intact.",
            mutating=True,
            destructive=True,
            available_columns=columns,
        )

    # 3c. Delete / Drop column(s)
    m_drop_col = re.match(
        r"^(?:delete|drop|remove)\s+(?:the\s+)?col(?:umn)?s?\s+(?P<cnames>.+?)(?:\s+col(?:umn)?s?)?$",
        q_clean,
        re.I,
    ) or re.match(
        r"^(?:delete|drop|remove)\s+(?:the\s+)?(?P<cnames>.+?)\s+col(?:umn)?s?$",
        q_clean,
        re.I,
    )
    if m_drop_col:
        parts = [p.strip() for p in re.split(r",|\band\b", m_drop_col.group("cnames"), flags=re.I) if p.strip()]
        resolved_drops: list[str] = []
        for p in parts:
            col, amb = resolve_column(p, columns)
            if amb:
                return PlannedOperation(
                    status="error",
                    operation="DROP_COLUMN",
                    error=f"'{p}' matches multiple columns ({', '.join(amb)}). Please specify which one.",
                    available_columns=columns,
                )
            if not col:
                return PlannedOperation(
                    status="error",
                    operation="DROP_COLUMN",
                    error=f"Column '{p}' was not found. {available_msg}",
                    available_columns=columns,
                )
            resolved_drops.append(col)
        if len(resolved_drops) >= len(columns):
            return PlannedOperation(
                status="error",
                operation="DROP_COLUMN",
                error="Cannot drop every column from the dataset.",
                available_columns=columns,
            )
        sql = "; ".join(f"ALTER TABLE dataset DROP COLUMN {quote_ident(c)}" for c in resolved_drops)
        return PlannedOperation(
            status="ok",
            operation="DROP_COLUMN",
            sql=sql,
            explanation=f"Delete column(s): {', '.join(resolved_drops)}.",
            mutating=True,
            destructive=True,
            available_columns=columns,
        )

    # 3d. Remove duplicate records (overall or by selected columns)
    m_dedup = re.match(
        r"^(?:remove|delete|drop|clean)\s+(?:all\s+)?duplicate\s+(?:[A-Za-z]+\s+)?(?:records?|rows?|entries)?(?:\s+(?:based\s+on|by|on)\s+(?P<cols>.+))?$",
        q_clean,
        re.I,
    )
    if m_dedup:
        cols_part = (m_dedup.group("cols") or "").strip()
        if cols_part:
            parts = [p.strip() for p in re.split(r",|\band\b", cols_part, flags=re.I) if p.strip()]
            key_cols: list[str] = []
            for p in parts:
                c, amb = resolve_column(p, columns)
                if amb:
                    return PlannedOperation(status="error", operation="DEDUPLICATE", error=f"'{p}' is ambiguous ({', '.join(amb)}).", available_columns=columns)
                if not c:
                    return PlannedOperation(status="error", operation="DEDUPLICATE", error=f"Column '{p}' was not found. {available_msg}", available_columns=columns)
                key_cols.append(c)
            part_sql = ", ".join(quote_ident(c) for c in key_cols)
            sql = f"CREATE OR REPLACE TABLE dataset AS SELECT * FROM dataset QUALIFY ROW_NUMBER() OVER (PARTITION BY {part_sql}) = 1"
            expl = f"Remove duplicate rows based on {', '.join(key_cols)}."
        else:
            sql = "CREATE OR REPLACE TABLE dataset AS SELECT DISTINCT * FROM dataset"
            expl = "Remove exact duplicate rows from the dataset."
        return PlannedOperation(
            status="ok",
            operation="DEDUPLICATE",
            sql=sql,
            explanation=expl,
            mutating=True,
            destructive=True,
            available_columns=columns,
        )

    # 3e. Delete rows matching conditions (or where column is missing)
    m_del_rows = re.match(
        r"^(?:delete|remove|drop)\s+(?:all\s+)?(?:the\s+)?(?:rows?|records?|entries|customers?|employees?|users?|items?|orders?)?\s*"
        r"(?:where|whose|with|having)\s+(?P<cond>.+)$",
        q_clean,
        re.I,
    )
    if m_del_rows:
        w_sql, w_err = parse_where_clause(m_del_rows.group("cond"), columns, numeric, str_numeric)
        if w_err or not w_sql:
            return PlannedOperation(status="error", operation="DELETE", error=w_err, available_columns=columns)
        return PlannedOperation(
            status="ok",
            operation="DELETE",
            sql=f"DELETE FROM dataset WHERE {w_sql}",
            explanation=f"Delete rows matching: {m_del_rows.group('cond').strip()}.",
            mutating=True,
            destructive=True,
            available_columns=columns,
        )

    # ------------------------------------------------------------------
    # 4. MODIFY / RENAME / CAST / UPDATE / PERCENTAGE / MISSING / TEXT CLEANING / OUTLIERS
    # ------------------------------------------------------------------
    # 4a. Rename column: "Rename Cust_id to Customer_ID"
    m_rename = re.match(
        r"^rename\s+(?:the\s+)?(?:col(?:umn)?\s+)?(?P<old>.+?)\s+(?:to|as|into)\s+(?P<new>[A-Za-z_\"][A-Za-z0-9_ \"]*)$",
        q_clean,
        re.I,
    )
    if m_rename:
        old_col, amb = resolve_column(m_rename.group("old"), columns)
        if amb:
            return PlannedOperation(status="error", operation="RENAME_COLUMN", error=f"'{m_rename.group('old')}' matches multiple columns ({', '.join(amb)}).", available_columns=columns)
        if not old_col:
            return PlannedOperation(status="error", operation="RENAME_COLUMN", error=f"Column '{m_rename.group('old').strip()}' was not found. {available_msg}", available_columns=columns)
        new_col = _sanitize_new_col_name(m_rename.group("new"))
        return PlannedOperation(
            status="ok",
            operation="RENAME_COLUMN",
            sql=f"ALTER TABLE dataset RENAME COLUMN {quote_ident(old_col)} TO {quote_ident(new_col)}",
            explanation=f"Renamed column '{old_col}' to '{new_col}'.",
            mutating=True,
            available_columns=columns,
        )

    # 4b. Change data type: "Convert the payment_date column into a date format" / "Cast Age to integer"
    m_cast = re.match(
        r"^(?:convert|cast|change)\s+(?:the\s+)?(?:data\s+type\s+of\s+)?(?:col(?:umn)?\s+)?(?P<col>.+?)(?:\s+col(?:umn)?)?\s+"
        r"(?:type\s+)?(?:in\s*to|to|as)\s+(?:a\s+)?(?P<dtype>date|datetime|timestamp|int(?:eger)?|bigint|float|double|decimal|numeric|number|text|string|varchar|bool(?:ean)?)(?:\s+format|\s+type)?$",
        q_clean,
        re.I,
    )
    if m_cast:
        col, amb = resolve_column(m_cast.group("col"), columns)
        if amb:
            return PlannedOperation(status="error", operation="CAST_COLUMN", error=f"'{m_cast.group('col')}' matches multiple columns ({', '.join(amb)}).", available_columns=columns)
        if not col:
            return PlannedOperation(status="error", operation="CAST_COLUMN", error=f"Column '{m_cast.group('col').strip()}' was not found. {available_msg}", available_columns=columns)
        raw_t = m_cast.group("dtype").lower()
        type_map = {
            "date": "DATE",
            "datetime": "TIMESTAMP",
            "timestamp": "TIMESTAMP",
            "int": "BIGINT",
            "integer": "BIGINT",
            "bigint": "BIGINT",
            "float": "DOUBLE",
            "double": "DOUBLE",
            "decimal": "DOUBLE",
            "numeric": "DOUBLE",
            "number": "DOUBLE",
            "text": "VARCHAR",
            "string": "VARCHAR",
            "varchar": "VARCHAR",
            "bool": "BOOLEAN",
            "boolean": "BOOLEAN",
        }
        target_type = type_map[raw_t]
        select_exprs = [
            f"TRY_CAST({quote_ident(c)} AS {target_type}) AS {quote_ident(c)}" if c == col else quote_ident(c)
            for c in columns
        ]
        sql = f"CREATE OR REPLACE TABLE dataset AS SELECT {', '.join(select_exprs)} FROM dataset"
        return PlannedOperation(
            status="ok",
            operation="CAST_COLUMN",
            sql=sql,
            explanation=f"Converted column '{col}' to {target_type} type.",
            mutating=True,
            available_columns=columns,
        )

    # 4c. Replace missing values: "Replace missing values in the Age column with the median" / "Fill missing..."
    m_missing = re.match(
        r"^(?:replace|fill|impute)\s+(?:all\s+)?(?:missing|null|empty|blank)\s+(?:values?|cells?)?\s*(?:in|for|of)\s+(?:the\s+)?(?P<col>.+?)(?:\s+col(?:umn)?)?\s+(?:with|using|by)\s+(?:the\s+)?(?P<strat>.+)$",
        q_clean,
        re.I,
    )
    if m_missing:
        col, amb = resolve_column(m_missing.group("col"), columns)
        if amb:
            return PlannedOperation(status="error", operation="IMPUTE_MISSING", error=f"'{m_missing.group('col')}' matches multiple columns ({', '.join(amb)}).", available_columns=columns)
        if not col:
            return PlannedOperation(status="error", operation="IMPUTE_MISSING", error=f"Column '{m_missing.group('col').strip()}' was not found. {available_msg}", available_columns=columns)
        strat = m_missing.group("strat").strip().lower()
        qid = quote_ident(col)
        num_ref = _col_expr(col, str_numeric)
        if strat in ("median",):
            fill_expr = f"(SELECT ROUND(MEDIAN({num_ref}), 2) FROM dataset WHERE {qid} IS NOT NULL)"
        elif strat in ("mean", "avg", "average"):
            fill_expr = f"(SELECT ROUND(AVG({num_ref}), 2) FROM dataset WHERE {qid} IS NOT NULL)"
        elif strat in ("mode", "most frequent", "most common"):
            fill_expr = f"(SELECT {qid} FROM dataset WHERE {qid} IS NOT NULL AND TRIM(CAST({qid} AS VARCHAR)) <> '' GROUP BY {qid} ORDER BY COUNT(*) DESC LIMIT 1)"
        else:
            lit, _ = _format_literal(m_missing.group("strat"))
            fill_expr = lit
        sql = f"UPDATE dataset SET {qid} = {fill_expr} WHERE {qid} IS NULL OR TRIM(CAST({qid} AS VARCHAR)) = ''"
        return PlannedOperation(
            status="ok",
            operation="IMPUTE_MISSING",
            sql=sql,
            explanation=f"Replaced missing values in '{col}' using {m_missing.group('strat').strip()}.",
            mutating=True,
            available_columns=columns,
        )

    # 4d. Replace specific value: "Replace 'Old' with 'New' in Category"
    m_repl = re.match(
        r"^replace\s+(?P<old>.+?)\s+(?:with|to)\s+(?P<new>.+?)\s+in\s+(?:the\s+)?(?P<col>.+?)(?:\s+col(?:umn)?)?$",
        q_clean,
        re.I,
    )
    if m_repl:
        col, amb = resolve_column(m_repl.group("col"), columns)
        if amb:
            return PlannedOperation(status="error", operation="UPDATE", error=f"'{m_repl.group('col')}' matches multiple columns ({', '.join(amb)}).", available_columns=columns)
        if not col:
            return PlannedOperation(status="error", operation="UPDATE", error=f"Column '{m_repl.group('col').strip()}' was not found. {available_msg}", available_columns=columns)
        old_raw = m_repl.group("old").strip().strip("'\"")
        new_lit, _ = _format_literal(m_repl.group("new"))
        qid = quote_ident(col)
        sql = f"UPDATE dataset SET {qid} = {new_lit} WHERE LOWER(TRIM(CAST({qid} AS VARCHAR))) = {quote_lit(old_raw.lower())}"
        return PlannedOperation(
            status="ok",
            operation="UPDATE",
            sql=sql,
            explanation=f"Replaced '{old_raw}' with {new_lit} in '{col}'.",
            mutating=True,
            available_columns=columns,
        )

    # 4e. Percentage increase / decrease: "Increase all salaries by 10%", "Update salary by 15%"
    m_pct = re.match(
        r"^(?P<verb>increase|raise|boost|update|decrease|reduce|lower|discount)\s+(?:all\s+)?(?P<col>.+?)\s+by\s+(?P<pct>-?\d+(?:\.\d+)?)\s*%(?:\s+where\s+(?P<cond>.+))?$",
        q_clean,
        re.I,
    )
    if m_pct:
        col, amb = resolve_column(m_pct.group("col"), columns)
        if amb:
            return PlannedOperation(status="error", operation="UPDATE", error=f"'{m_pct.group('col')}' matches multiple columns ({', '.join(amb)}).", available_columns=columns)
        if not col:
            return PlannedOperation(status="error", operation="UPDATE", error=f"Column '{m_pct.group('col').strip()}' was not found. {available_msg}", available_columns=columns)
        if col not in numeric:
            return PlannedOperation(status="error", operation="UPDATE", error=f"Column '{col}' is not numeric, so a percentage adjustment cannot be applied.", available_columns=columns)
        pct_val = float(m_pct.group("pct"))
        verb = m_pct.group("verb").lower()
        factor = 1.0 - (pct_val / 100.0) if verb in ("decrease", "reduce", "lower", "discount") else 1.0 + (pct_val / 100.0)
        where_clause = ""
        if m_pct.group("cond"):
            w_sql, w_err = parse_where_clause(m_pct.group("cond"), columns, numeric, str_numeric)
            if w_err:
                return PlannedOperation(status="error", operation="UPDATE", error=w_err, available_columns=columns)
            where_clause = f" WHERE {w_sql}"
        sql = f"UPDATE dataset SET {quote_ident(col)} = ROUND({_col_expr(col, str_numeric)} * {factor:.6g}, 2){where_clause}"
        return PlannedOperation(
            status="ok",
            operation="UPDATE",
            sql=sql,
            explanation=f"{'Decreased' if factor < 1 else 'Increased'} '{col}' by {pct_val}%{' where ' + m_pct.group('cond') if m_pct.group('cond') else ''}.",
            mutating=True,
            available_columns=columns,
        )

    # 4f. Text standardization / trimming: "Trim whitespace", "Standardize text", "Uppercase City"
    m_text_clean = re.match(
        r"^(?P<op>trim(?:\s+(?:whitespace|spaces))?|remove\s+unwanted\s+spaces|clean\s+spaces|standardize\s+text|uppercase|upper\s+case|lowercase|lower\s+case)"
        r"(?:\s+(?:in|of|for)\s+(?P<col>.+))?$",
        q_clean,
        re.I,
    )
    if m_text_clean:
        op_txt = m_text_clean.group("op").lower()
        target_phrase = (m_text_clean.group("col") or "").strip()
        target_cols: list[str]
        if target_phrase:
            c, amb = resolve_column(target_phrase, columns)
            if not c:
                return PlannedOperation(status="error", operation="CLEAN_TEXT", error=f"Column '{target_phrase}' was not found. {available_msg}", available_columns=columns)
            target_cols = [c]
        else:
            target_cols = [c for c in columns if c not in numeric]
        if not target_cols:
            return PlannedOperation(status="error", operation="CLEAN_TEXT", error="No text columns found to clean.", available_columns=columns)
        if "upper" in op_txt:
            assigns = [f"{quote_ident(c)} = UPPER(TRIM(REGEXP_REPLACE(CAST({quote_ident(c)} AS VARCHAR), '\\s+', ' ', 'g')))" for c in target_cols]
        elif "lower" in op_txt:
            assigns = [f"{quote_ident(c)} = LOWER(TRIM(REGEXP_REPLACE(CAST({quote_ident(c)} AS VARCHAR), '\\s+', ' ', 'g')))" for c in target_cols]
        else:
            assigns = [f"{quote_ident(c)} = TRIM(REGEXP_REPLACE(CAST({quote_ident(c)} AS VARCHAR), '\\s+', ' ', 'g'))" for c in target_cols]
        sql = f"UPDATE dataset SET {', '.join(assigns)}"
        return PlannedOperation(
            status="ok",
            operation="CLEAN_TEXT",
            sql=sql,
            explanation=f"Standardized text spacing/casing in: {', '.join(target_cols)}.",
            mutating=True,
            available_columns=columns,
        )

    # 4g. Outliers detection / handling: "Detect outliers in Returns", "Remove outliers in Salary", "Cap outliers in Age"
    m_outlier = re.match(
        r"^(?P<action>detect|find|show|remove|delete|cap|handle)\s+outliers?(?:\s+(?:in|for|of)\s+(?P<col>.+))?$",
        q_clean,
        re.I,
    )
    if m_outlier:
        action = m_outlier.group("action").lower()
        col_phrase = (m_outlier.group("col") or "").strip()
        col: str | None = None
        if col_phrase:
            col, amb = resolve_column(col_phrase, columns)
            if not col:
                return PlannedOperation(status="error", operation="OUTLIERS", error=f"Column '{col_phrase}' was not found. {available_msg}", available_columns=columns)
        else:
            col = next((c for c in columns if c in numeric), None)
        if not col or col not in numeric:
            return PlannedOperation(status="error", operation="OUTLIERS", error=f"Please specify a numeric column for outlier analysis. Numeric columns: {', '.join(sorted(numeric)) or 'none'}.", available_columns=columns)
        num_ref = _col_expr(col, str_numeric)
        bounds_cte = (
            f"WITH stats AS (SELECT QUANTILE_CONT({num_ref}, 0.25) AS q1, "
            f"QUANTILE_CONT({num_ref}, 0.75) AS q3 FROM dataset), "
            f"bounds AS (SELECT q1 - 1.5 * (q3 - q1) AS lo, q3 + 1.5 * (q3 - q1) AS hi FROM stats)"
        )
        if action in ("remove", "delete"):
            sql = (
                f"CREATE OR REPLACE TABLE dataset AS {bounds_cte} "
                f"SELECT d.* FROM dataset d CROSS JOIN bounds b "
                f"WHERE {num_ref} IS NULL OR ({num_ref} BETWEEN b.lo AND b.hi)"
            )
            return PlannedOperation(
                status="ok",
                operation="REMOVE_OUTLIERS",
                sql=sql,
                explanation=f"Removed IQR outliers from '{col}'.",
                mutating=True,
                destructive=True,
                available_columns=columns,
            )
        if action == "cap":
            sql = (
                f"CREATE OR REPLACE TABLE dataset AS {bounds_cte} "
                f"SELECT {', '.join(f'LEAST(GREATEST({num_ref}, b.lo), b.hi) AS {quote_ident(c)}' if c == col else f'd.{quote_ident(c)}' for c in columns)} "
                f"FROM dataset d CROSS JOIN bounds b"
            )
            return PlannedOperation(
                status="ok",
                operation="CAP_OUTLIERS",
                sql=sql,
                explanation=f"Capped IQR outliers in '{col}' to [Q1 - 1.5*IQR, Q3 + 1.5*IQR].",
                mutating=True,
                available_columns=columns,
            )
        sql = (
            f"{bounds_cte} SELECT d.* FROM dataset d CROSS JOIN bounds b "
            f"WHERE {num_ref} < b.lo OR {num_ref} > b.hi"
        )
        return PlannedOperation(
            status="ok",
            operation="DETECT_OUTLIERS",
            sql=sql,
            explanation=f"Detected IQR outliers in '{col}'.",
            mutating=False,
            available_columns=columns,
        )

    # 4h. General UPDATE: "Change salary to 40000 where employee_id is 101" / "Set A = 1, B = 2 where C = 3"
    m_upd = re.match(
        r"^(?:change|update|set|modify)\s+(?P<assigns>.+?)(?:\s+where\s+(?P<cond>.+))?$",
        q_clean,
        re.I,
    )
    if m_upd:
        assigns_raw = m_upd.group("assigns").strip()
        cond_raw = (m_upd.group("cond") or "").strip()
        parts = [p.strip() for p in re.split(r"\s*,\s*|\s+and\s+", assigns_raw, flags=re.I) if p.strip()]
        set_clauses: list[str] = []
        valid = True
        for p in parts:
            m_kv = re.match(r"^(?:the\s+)?(?P<col>.+?)\s*(?:=|\bto\b|\bas\b)\s*(?P<val>.+)$", p, re.I)
            if not m_kv:
                valid = False
                break
            col, amb = resolve_column(m_kv.group("col"), columns)
            if amb:
                return PlannedOperation(status="error", operation="UPDATE", error=f"'{m_kv.group('col')}' matches multiple columns ({', '.join(amb)}).", available_columns=columns)
            if not col:
                return PlannedOperation(status="error", operation="UPDATE", error=f"Column '{m_kv.group('col').strip()}' was not found. {available_msg}", available_columns=columns)
            val_raw = m_kv.group("val").strip()
            # Support arithmetic expression on RHS like Salary = Salary * 1.1
            if re.search(r"[+\-*/]", val_raw) and not (val_raw[0] in ("'", '"')):
                expr_sql, err = _translate_formula(val_raw, columns, str_numeric)
                if err or not expr_sql:
                    return PlannedOperation(status="error", operation="UPDATE", error=err, available_columns=columns)
                set_clauses.append(f"{quote_ident(col)} = ({expr_sql})")
            else:
                lit, _ = _format_literal(val_raw)
                set_clauses.append(f"{quote_ident(col)} = {lit}")
        if valid and set_clauses:
            where_sql = ""
            if cond_raw:
                w_sql, w_err = parse_where_clause(cond_raw, columns, numeric, str_numeric)
                if w_err:
                    return PlannedOperation(status="error", operation="UPDATE", error=w_err, available_columns=columns)
                where_sql = f" WHERE {w_sql}"
            sql = f"UPDATE dataset SET {', '.join(set_clauses)}{where_sql}"
            return PlannedOperation(
                status="ok",
                operation="UPDATE",
                sql=sql,
                explanation=f"Updated {', '.join(set_clauses)}{' where ' + cond_raw if cond_raw else ' across all rows'}.",
                mutating=True,
                available_columns=columns,
            )

    # ------------------------------------------------------------------
    # 5. JOINS & UNIONS across workspace tables
    # ------------------------------------------------------------------
    m_join = re.match(
        r"^(?:(?P<jtype>inner|left|right|full(?:\s+outer)?|cross)\s+)?join\s+(?P<t1>[A-Za-z0-9_.\-]+)\s+(?:and|with)\s+(?P<t2>[A-Za-z0-9_.\-]+)(?:\s+(?:tables?|datasets?))?(?:\s+on\s+(?P<on>.+))?$",
        q_clean,
        re.I,
    )
    if m_join:
        jtype = (m_join.group("jtype") or "INNER").upper()
        if jtype == "FULL":
            jtype = "FULL OUTER"
        t1_raw, t2_raw = m_join.group("t1"), m_join.group("t2")
        all_tables = tables or {}
        resolved_t1, cols1 = _resolve_table_name(t1_raw, all_tables, columns)
        resolved_t2, cols2 = _resolve_table_name(t2_raw, all_tables, columns)
        if not resolved_t1 or not resolved_t2:
            avail_t = sorted({sanitize_table_name(k) for k in all_tables.keys()} | {"dataset"})
            return PlannedOperation(
                status="error",
                operation="JOIN",
                error=f"Could not find both tables to join ('{t1_raw}', '{t2_raw}'). Available workspace tables: {', '.join(avail_t)}.",
                available_columns=columns,
            )
        if jtype == "CROSS":
            sql = f"SELECT * FROM {quote_ident(resolved_t1)} CROSS JOIN {quote_ident(resolved_t2)} LIMIT 200"
        else:
            on_raw = (m_join.group("on") or "").strip()
            if on_raw:
                c1, _ = resolve_column(on_raw, cols1)
                c2, _ = resolve_column(on_raw, cols2)
                if not c1 or not c2:
                    return PlannedOperation(
                        status="error",
                        operation="JOIN",
                        error=f"Join column '{on_raw}' was not found in both '{resolved_t1}' ({', '.join(cols1)}) and '{resolved_t2}' ({', '.join(cols2)}).",
                        available_columns=columns,
                    )
            else:
                # Auto-detect matching join column (prefer ID column)
                shared = [c for c in cols1 if any(_norm(c) == _norm(c2) for c2 in cols2)]
                id_shared = [c for c in shared if re.search(r"id$", c, re.I)]
                c1 = id_shared[0] if id_shared else (shared[0] if shared else None)
                c2 = next((x for x in cols2 if c1 and _norm(x) == _norm(c1)), None)
                if not c1 or not c2:
                    return PlannedOperation(
                        status="error",
                        operation="JOIN",
                        error=f"Could not auto-detect a shared join key between '{resolved_t1}' ({', '.join(cols1)}) and '{resolved_t2}' ({', '.join(cols2)}). Specify 'on <column>'.",
                        available_columns=columns,
                    )
            sql = (
                f"SELECT a.*, b.* EXCLUDE ({quote_ident(c2)}) "
                f"FROM {quote_ident(resolved_t1)} a {jtype} JOIN {quote_ident(resolved_t2)} b "
                f"ON a.{quote_ident(c1)} = b.{quote_ident(c2)} LIMIT 200"
            )
        return PlannedOperation(
            status="ok",
            operation="JOIN",
            sql=sql,
            explanation=f"Performed {jtype} JOIN between '{resolved_t1}' and '{resolved_t2}'.",
            mutating=False,
            available_columns=columns,
        )

    # ------------------------------------------------------------------
    # 6. WINDOW FUNCTIONS (ROW_NUMBER / RANK / DENSE_RANK)
    # ------------------------------------------------------------------
    m_win = re.match(
        r"^(?:rank|assign\s+row\s+numbers?\s+to|dense\s+rank)\s+(?:[A-Za-z]+\s+)?(?:by|on)\s+(?P<metric>.+?)(?:\s+(?:within\s+(?:each\s+)?|partitioned\s+by\s+|per\s+|by\s+)(?P<part>.+))?$",
        q_clean,
        re.I,
    )
    if m_win:
        fn = "DENSE_RANK" if "dense" in q_clean.lower() else ("ROW_NUMBER" if "row" in q_clean.lower() else "RANK")
        m_col, amb = resolve_column(m_win.group("metric"), columns)
        if not m_col:
            return PlannedOperation(status="error", operation="WINDOW", error=f"Column '{m_win.group('metric')}' was not found. {available_msg}", available_columns=columns)
        part_sql = ""
        if m_win.group("part"):
            p_col, _ = resolve_column(m_win.group("part"), columns)
            if not p_col:
                return PlannedOperation(status="error", operation="WINDOW", error=f"Partition column '{m_win.group('part')}' was not found. {available_msg}", available_columns=columns)
            part_sql = f"PARTITION BY {quote_ident(p_col)} "
        sql = f'SELECT *, {fn}() OVER ({part_sql}ORDER BY {_col_expr(m_col, str_numeric)} DESC NULLS LAST) AS "rank_position" FROM dataset LIMIT 200'
        return PlannedOperation(
            status="ok",
            operation="WINDOW",
            sql=sql,
            explanation=f"Computed {fn} ordered by '{m_col}' descending.",
            mutating=False,
            available_columns=columns,
        )

    # ------------------------------------------------------------------
    # 7. SORTING: "Sort salary from highest to lowest", "Sort by department ascending and salary descending"
    # ------------------------------------------------------------------
    m_sort = re.match(
        r"^(?:sort|order)\s+(?:the\s+)?(?:dataset|table|rows|records|data)?\s*(?:by\s+)?(?P<body>.+)$",
        q_clean,
        re.I,
    )
    if m_sort and not re.search(r"\b(?:top|bottom)\s+\d+\b", q_clean, re.I):
        clauses = [p.strip() for p in re.split(r"\s*,\s*|\s+and\s+", m_sort.group("body"), flags=re.I) if p.strip()]
        order_parts: list[str] = []
        for cl in clauses:
            dir_sql = "ASC"
            if re.search(r"\b(desc(?:ending)?|highest\s+to\s+lowest|high\s+to\s+low|largest\s+to\s+smallest|z\s+to\s+a)\b", cl, re.I):
                dir_sql = "DESC"
            elif re.search(r"\b(asc(?:ending)?|lowest\s+to\s+highest|low\s+to\s+high|smallest\s+to\s+largest|a\s+to\s+z)\b", cl, re.I):
                dir_sql = "ASC"
            col_phrase = re.sub(
                r"\b(?:from\s+highest\s+to\s+lowest|from\s+lowest\s+to\s+highest|high\s+to\s+low|low\s+to\s+high|in\s+ascending\s+order|in\s+descending\s+order|ascending|descending|asc|desc|order|by)\b",
                "",
                cl,
                flags=re.I,
            ).strip()
            col, amb = resolve_column(col_phrase, columns)
            if amb:
                return PlannedOperation(status="error", operation="ORDER_BY", error=f"'{col_phrase}' matches multiple columns ({', '.join(amb)}).", available_columns=columns)
            if not col:
                return PlannedOperation(status="error", operation="ORDER_BY", error=f"Sort column '{col_phrase}' was not found. {available_msg}", available_columns=columns)
            order_parts.append(f"{_col_expr(col, str_numeric)} {dir_sql} NULLS LAST")
        if order_parts:
            sql = f"SELECT * FROM dataset ORDER BY {', '.join(order_parts)} LIMIT 500"
            return PlannedOperation(
                status="ok",
                operation="ORDER_BY",
                sql=sql,
                explanation=f"Sorted dataset by {', '.join(order_parts)}.",
                mutating=False,
                available_columns=columns,
            )

    # ------------------------------------------------------------------
    # 8. DATA QUALITY AUDIT
    # ------------------------------------------------------------------
    if re.search(r"\b(?:validate\s+data\s+quality|data\s+quality|check\s+duplicates|missing\s+values)\b", q_clean, re.I) and not re.search(
        r"\b(?:where|delete|remove|replace|fill)\b", q_clean, re.I
    ):
        parts = [
            "SELECT 'Duplicate rows' AS \"Check\", (SELECT COUNT(*) FROM dataset) - (SELECT COUNT(*) FROM (SELECT DISTINCT * FROM dataset)) AS \"Count\""
        ]
        for c in columns:
            qid = quote_ident(c)
            parts.append(
                f"SELECT {quote_lit(f'Missing in {c}')} AS \"Check\", "
                f"COUNT(*) - COUNT({qid}) + COUNT(*) FILTER (WHERE TRIM(CAST({qid} AS VARCHAR)) = '') AS \"Count\" FROM dataset"
            )
        sql = f'SELECT "Check", "Count" FROM ({" UNION ALL ".join(parts)}) ORDER BY "Count" DESC, "Check"'
        return PlannedOperation(
            status="ok",
            operation="DATA_QUALITY",
            sql=sql,
            explanation="Audited dataset for duplicate rows and missing/blank cells across all columns.",
            mutating=False,
            available_columns=columns,
        )

    # ------------------------------------------------------------------
    # 9. GROUP BY + HAVING + AGGREGATIONS + TOP/BOTTOM N + MULTI-CONDITION FILTERING
    # ------------------------------------------------------------------
    # Detect optional trailing/embedded WHERE clause
    where_sql = ""
    body = q_clean
    m_where_clause = re.search(r"\b(?:where|whose)\s+(.+?)(?=\s+(?:group\s+by|order\s+by|sort\s+by|having|limit)\b|$)", q_clean, re.I)
    if m_where_clause:
        w_sql, w_err = parse_where_clause(m_where_clause.group(1), columns, numeric, str_numeric)
        if w_err:
            return PlannedOperation(status="error", operation="SELECT", error=w_err, available_columns=columns)
        where_sql = f" WHERE {w_sql}"
        body = (q_clean[: m_where_clause.start()] + " " + q_clean[m_where_clause.end() :]).strip()

    # Check HAVING clause
    having_raw = ""
    m_having = re.search(r"\bhaving\s+(.+?)(?=\s+(?:order\s+by|sort\s+by|limit)\b|$)", body, re.I)
    if m_having:
        having_raw = m_having.group(1).strip()
        body = (body[: m_having.start()] + " " + body[m_having.end() :]).strip()

    # Top / Bottom N
    m_top = re.search(r"\b(top|bottom)\s+(\d+)\b", body, re.I)
    agg_match = re.search(
        r"\b(how\s+many|count|number\s+of|average|avg|mean|sum|total|min(?:imum)?|lowest|max(?:imum)?|highest)\b",
        body,
        re.I,
    )
    grp_match = re.search(r"\b(?:by|per|for\s+each|across)\s+(.+)$", body, re.I)

    # Monthly / period shorthand: "Calculate monthly revenue"
    if re.search(r"\bmonthly\b", body, re.I) and not grp_match:
        date_col = next((c for c in columns if re.search(r"month|date|period", c, re.I)), None)
        mentions = find_column_mentions(body, columns)
        metric_col = next((m["col"] for m in mentions if m["col"] in numeric), None)
        if date_col and metric_col:
            sql = (
                f"SELECT {quote_ident(date_col)}, ROUND(SUM({_col_expr(metric_col, str_numeric)}), 2) AS {quote_ident(f'Total {metric_col}')} "
                f"FROM dataset{where_sql} GROUP BY {quote_ident(date_col)} ORDER BY {quote_ident(date_col)} ASC"
            )
            return PlannedOperation(
                status="ok",
                operation="GROUP_BY",
                sql=sql,
                explanation=f"Calculated monthly total '{metric_col}' grouped by '{date_col}'.",
                mutating=False,
                available_columns=columns,
            )

    def _agg_fn(txt: str) -> str:
        t = txt.lower()
        if any(k in t for k in ("count", "how many", "number of")):
            return "COUNT"
        if any(k in t for k in ("avg", "average", "mean")):
            return "AVG"
        if any(k in t for k in ("min", "lowest")):
            return "MIN"
        if any(k in t for k in ("max", "highest")):
            return "MAX"
        return "SUM"

    # Top / Bottom N query
    if m_top:
        limit_n = min(500, max(1, int(m_top.group(2))))
        dir_sql = "ASC" if m_top.group(1).lower() == "bottom" else "DESC"
        mentions = find_column_mentions(body, columns)
        by_m = re.search(r"\bby\s+(.+)$", body, re.I)
        metric_col = None
        dim_col = None
        if by_m:
            after_mentions = find_column_mentions(by_m.group(1), columns)
            metric_col = next((m["col"] for m in after_mentions if m["col"] in numeric), None)
            if not metric_col and after_mentions:
                return PlannedOperation(
                    status="error",
                    operation="RANKING",
                    error=f"'{after_mentions[0]['col']}' is not numeric, so it cannot be ranked numerically.",
                    available_columns=columns,
                )
            if not after_mentions:
                unknown_phrase = by_m.group(1).strip()
                return PlannedOperation(
                    status="error",
                    operation="RANKING",
                    error=f"Could not find column '{unknown_phrase}'. {available_msg}",
                    available_columns=columns,
                )
            before_mentions = [m for m in mentions if m["end"] <= by_m.start()]
            dim_col = next((m["col"] for m in before_mentions if m["col"] != metric_col), None)
        else:
            metric_col = next((m["col"] for m in mentions if m["col"] in numeric), None)
            dim_col = next((m["col"] for m in mentions if m["col"] != metric_col), None)

        if not metric_col:
            return PlannedOperation(
                status="error",
                operation="RANKING",
                error=f"Please specify a numeric column to rank by. Numeric columns: {', '.join(sorted(numeric)) or 'none'}.",
                available_columns=columns,
            )
        if dim_col:
            fn = _agg_fn(agg_match.group(1)) if agg_match else "SUM"
            alias = f"{fn}({metric_col})"
            expr = f"ROUND({fn}({_col_expr(metric_col, str_numeric)}), 2)"
            sql = (
                f"SELECT {quote_ident(dim_col)}, {expr} AS {quote_ident(alias)} "
                f"FROM dataset{where_sql} GROUP BY {quote_ident(dim_col)} "
                f"ORDER BY {quote_ident(alias)} {dir_sql} NULLS LAST LIMIT {limit_n}"
            )
            return PlannedOperation(
                status="ok",
                operation="RANKING",
                sql=sql,
                explanation=f"Ranked {m_top.group(1).lower()} {limit_n} '{dim_col}' by {fn}({metric_col}).",
                mutating=False,
                available_columns=columns,
            )
        sql = f"SELECT * FROM dataset{where_sql} ORDER BY {_col_expr(metric_col, str_numeric)} {dir_sql} NULLS LAST LIMIT {limit_n}"
        return PlannedOperation(
            status="ok",
            operation="RANKING",
            sql=sql,
            explanation=f"Fetched {m_top.group(1).lower()} {limit_n} rows ordered by '{metric_col}'.",
            mutating=False,
            available_columns=columns,
        )

    # GROUP BY query
    if grp_match:
        dim_mentions = find_column_mentions(grp_match.group(1), columns)
        if not dim_mentions:
            return PlannedOperation(
                status="error",
                operation="GROUP_BY",
                error=f"Could not find grouping column '{grp_match.group(1).strip()}'. {available_msg}",
                available_columns=columns,
            )
        dim_col = dim_mentions[0]["col"]
        before_text = body[: grp_match.start()]
        before_mentions = find_column_mentions(before_text, columns)
        metric_col = next((m["col"] for m in before_mentions if m["col"] in numeric and m["col"] != dim_col), None)
        fn = _agg_fn(agg_match.group(1)) if agg_match else ("SUM" if metric_col else "COUNT")
        if fn != "COUNT" and not metric_col:
            non_num = next((m["col"] for m in before_mentions if m["col"] != dim_col), None)
            if non_num:
                return PlannedOperation(
                    status="error",
                    operation="GROUP_BY",
                    error=f"'{non_num}' is not a numeric column for {fn}. Numeric columns: {', '.join(sorted(numeric)) or 'none'}.",
                    available_columns=columns,
                )
            return PlannedOperation(
                status="error",
                operation="GROUP_BY",
                error=f"Please specify which numeric column to aggregate. Numeric columns: {', '.join(sorted(numeric)) or 'none'}.",
                available_columns=columns,
            )
        agg_expr = "COUNT(*)" if fn == "COUNT" else f"ROUND({fn}({_col_expr(metric_col, str_numeric)}), 2)"
        alias = "Count" if fn == "COUNT" else f"{fn}_{metric_col}"

        having_sql = ""
        if having_raw:
            m_hav = re.search(r"(>=|<=|<>|!=|>|<|=)\s*(-?\d+(?:\.\d+)?)", having_raw)
            if m_hav:
                op = "<>" if m_hav.group(1) == "!=" else m_hav.group(1)
                having_sql = f" HAVING {agg_expr} {op} {m_hav.group(2)}"

        order_dir = "ASC" if fn == "MIN" else "DESC"
        sql = (
            f"SELECT {quote_ident(dim_col)}, {agg_expr} AS {quote_ident(alias)} "
            f"FROM dataset{where_sql} GROUP BY {quote_ident(dim_col)}{having_sql} "
            f"ORDER BY {quote_ident(alias)} {order_dir} NULLS LAST LIMIT 200"
        )
        return PlannedOperation(
            status="ok",
            operation="GROUP_BY",
            sql=sql,
            explanation=f"Grouped by '{dim_col}' computing {alias}.",
            mutating=False,
            available_columns=columns,
        )

    # Single aggregate (without GROUP BY)
    if agg_match:
        fn = _agg_fn(agg_match.group(1))
        mentions = find_column_mentions(body, columns)
        if fn == "COUNT":
            distinct = bool(re.search(r"\b(distinct|unique)\b", body, re.I))
            if mentions:
                c = mentions[0]["col"]
                expr = f"COUNT(DISTINCT {quote_ident(c)})" if distinct else f"COUNT({quote_ident(c)})"
                alias = f"{'Distinct_' if distinct else 'Count_'}{c}"
            else:
                expr = "COUNT(*)"
                alias = "Row_Count"
            sql = f"SELECT {expr} AS {quote_ident(alias)} FROM dataset{where_sql}"
            return PlannedOperation(
                status="ok",
                operation="AGGREGATE",
                sql=sql,
                explanation=f"Computed {alias}.",
                mutating=False,
                available_columns=columns,
            )
        metric_col = next((m["col"] for m in mentions if m["col"] in numeric), None)
        if not metric_col:
            if mentions:
                return PlannedOperation(
                    status="error",
                    operation="AGGREGATE",
                    error=f"'{mentions[0]['col']}' is not numeric, so {fn} cannot be computed on it.",
                    available_columns=columns,
                )
            return PlannedOperation(
                status="error",
                operation="AGGREGATE",
                error=f"Please name a numeric column for {fn}. Numeric columns: {', '.join(sorted(numeric)) or 'none'}.",
                available_columns=columns,
            )
        alias = f"{fn}_{metric_col}"
        sql = f"SELECT ROUND({fn}({_col_expr(metric_col, str_numeric)}), 2) AS {quote_ident(alias)} FROM dataset{where_sql}"
        return PlannedOperation(
            status="ok",
            operation="AGGREGATE",
            sql=sql,
            explanation=f"Computed {fn}({metric_col}).",
            mutating=False,
            available_columns=columns,
        )

    # Distinct values query: "Show unique/distinct Regions"
    if re.search(r"\b(distinct|unique)\b", body, re.I):
        mentions = find_column_mentions(body, columns)
        if mentions:
            cols_sql = ", ".join(quote_ident(m["col"]) for m in mentions)
            sql = f"SELECT DISTINCT {cols_sql} FROM dataset{where_sql} LIMIT 200"
            return PlannedOperation(
                status="ok",
                operation="DISTINCT",
                sql=sql,
                explanation=f"Fetched distinct values for {', '.join(m['col'] for m in mentions)}.",
                mutating=False,
                available_columns=columns,
            )

    # Pure filter listing: "Filter salary greater than 30000" / "Show customers whose age is between 20 and 30"
    m_filter_prefix = re.match(
        r"^(?:filter|show|display|find|get|list|select)\s+(?:all\s+)?(?:rows?|records?|customers?|employees?|users?|items?|orders?|data)?\s*"
        r"(?:where\s+|whose\s+|with\s+|having\s+)?(?P<cond>.+)$",
        q_clean,
        re.I,
    )
    if where_sql:
        mentions = find_column_mentions(body, columns)
        sel = ", ".join(quote_ident(m["col"]) for m in mentions) if mentions else "*"
        sql = f"SELECT {sel} FROM dataset{where_sql} LIMIT 200"
        return PlannedOperation(
            status="ok",
            operation="FILTER",
            sql=sql,
            explanation="Filtered dataset rows matching the specified criteria.",
            mutating=False,
            available_columns=columns,
        )
    if m_filter_prefix:
        cond_text = m_filter_prefix.group("cond").strip()
        w_sql, w_err = parse_where_clause(cond_text, columns, numeric, str_numeric)
        if w_sql and not w_err:
            sql = f"SELECT * FROM dataset WHERE {w_sql} LIMIT 200"
            return PlannedOperation(
                status="ok",
                operation="FILTER",
                sql=sql,
                explanation=f"Filtered dataset where {cond_text}.",
                mutating=False,
                available_columns=columns,
            )
        if w_err and "not found" in w_err.lower():
            return PlannedOperation(
                status="error",
                operation="FILTER",
                error=w_err,
                available_columns=columns,
            )

    return PlannedOperation(
        status="error",
        operation="UNRECOGNIZED",
        error=(
            f"I could not identify a clear operation from '{q_clean}'. "
            f"You can run SQL directly or ask to create/update/delete columns, filter, sort, group, clean, or join tables. "
            f"{available_msg}"
        ),
        available_columns=columns,
    )


def _build_column_values_plan(
    col_name: str,
    raw_vals: list[str],
    columns: list[str],
    rows: list[dict],
    mismatch_strategy: str | None,
) -> PlannedOperation:
    row_count = len(rows)
    if row_count == 0:
        return PlannedOperation(
            status="error",
            operation="ADD_COLUMN",
            error="Cannot insert column values into an empty dataset (0 rows).",
            available_columns=columns,
        )

    if len(raw_vals) != row_count:
        if mismatch_strategy == "pad_null":
            raw_vals = (raw_vals + ["NULL"] * row_count)[:row_count]
        elif mismatch_strategy == "repeat":
            raw_vals = [raw_vals[i % len(raw_vals)] for i in range(row_count)]
        else:
            return PlannedOperation(
                status="needs_clarification",
                operation="ADD_COLUMN",
                error_type="value_count_mismatch",
                error=(
                    f"Value count mismatch for column '{col_name}': you provided {len(raw_vals)} value(s), "
                    f"but the dataset has {row_count} row(s). How would you like to handle this?"
                ),
                available_columns=columns,
                clarification_options=[
                    {"id": "pad_null", "label": f"Pad remaining {max(0, row_count - len(raw_vals))} row(s) with NULL"},
                    {"id": "repeat", "label": "Repeat supplied values across all rows"},
                ],
            )

    dtype, lits = _infer_sql_type_from_values(raw_vals)
    values_sql = ", ".join(f"({idx + 1}, CAST({lit} AS {dtype}))" for idx, lit in enumerate(lits))
    existing = [c for c in columns if c != col_name]
    base_select = ", ".join(f"d.{quote_ident(c)}" for c in existing)
    prefix = f"{base_select}, " if base_select else ""
    sql = (
        f"CREATE OR REPLACE TABLE dataset AS "
        f"SELECT {prefix}v.val AS {quote_ident(col_name)} "
        f"FROM (SELECT *, ROW_NUMBER() OVER () AS __rn FROM dataset) d "
        f"LEFT JOIN (VALUES {values_sql}) AS v(__rn, val) ON d.__rn = v.__rn"
    )
    action = "Updated" if col_name in columns else "Created"
    return PlannedOperation(
        status="ok",
        operation="ADD_COLUMN",
        sql=sql,
        explanation=f"{action} column '{col_name}' ({dtype}) with {len(lits)} value(s).",
        mutating=True,
        available_columns=columns,
    )


def _resolve_table_name(
    raw: str,
    tables: dict[str, dict],
    active_columns: list[str],
) -> tuple[str | None, list[str]]:
    clean = sanitize_table_name(raw)
    if clean.lower() == "dataset":
        return "dataset", active_columns
    for k, v in tables.items():
        sk = sanitize_table_name(k)
        if sk.lower() == clean.lower() or _norm(sk) == _norm(clean):
            return sk, v.get("columns") or []
    # Partial match
    for k, v in tables.items():
        sk = sanitize_table_name(k)
        if len(_norm(clean)) >= 3 and _norm(clean) in _norm(sk):
            return sk, v.get("columns") or []
    return None, []


# ---------------------------------------------------------------------------
# Multi-operation splitter & virtual schema tracker
# ---------------------------------------------------------------------------

def _split_nl_steps(instruction: str) -> list[str]:
    """Split multi-operation natural language requests cleanly while leaving SQL intact."""
    text = instruction.strip()
    if _is_direct_sql(text):
        return [text]
    if re.search(
        r"\b(?:create|add|make)\s+(?:a\s+)?(?:new\s+)?(?:column|col)\b"
        r".*\band\s+set\s+(?:all\s+)?(?:rows|values)\s+to\b",
        text,
        re.I,
    ):
        return [text]

    # Split on explicit step separators: ";", " then ", " and then ", " after that "
    parts = re.split(r"\s*;\s*|\s+(?:and\s+then|then|after\s+that)\s+", text, flags=re.I)
    out: list[str] = []
    for p in parts:
        p = p.strip()
        if not p:
            continue
        # Also split "action1 and action2" when right side starts with an independent imperative verb,
        # but keep single-clause modifiers like "Create column X and insert values ..." or "and set all rows to ..."
        sub = re.split(
            r"\s+and\s+(?=(?:create|add|update|change|delete|drop|remove|rename|convert|cast|sort|order|filter|trim|clean|replace|fill|join|calculate|insert\s+(?!values?\b|these\s+values?\b)|set\s+(?!all\s+(?:rows|values)\s+to\b))\b)",
            p,
            flags=re.I,
        )
        out.extend(s.strip() for s in sub if s.strip())
    return out


def plan_natural_language(
    instruction: str,
    columns: list[str],
    rows: list[dict],
    tables: dict[str, dict] | None = None,
    mismatch_strategy: str | None = None,
) -> PlannedOperation:
    steps = _split_nl_steps(instruction)
    if len(steps) <= 1:
        return _plan_single_instruction(instruction, columns, rows, tables, mismatch_strategy)

    virtual_cols = list(columns)
    sql_steps: list[str] = []
    explanations: list[str] = []
    mutating = False
    destructive = False
    ops: list[str] = []

    for step in steps:
        plan = _plan_single_instruction(step, virtual_cols, rows, tables, mismatch_strategy)
        if plan.status != "ok":
            return plan
        sql_steps.append(plan.sql)
        explanations.append(plan.explanation)
        ops.append(plan.operation)
        mutating = mutating or plan.mutating
        destructive = destructive or plan.destructive

        # Update virtual column list so subsequent steps see newly added / renamed / dropped columns
        if plan.operation == "ADD_COLUMN":
            m_add = re.search(r"ADD COLUMN\s+\"([^\"]+)\"", plan.sql)
            if m_add and m_add.group(1) not in virtual_cols:
                virtual_cols.append(m_add.group(1))
        elif plan.operation == "RENAME_COLUMN":
            m_ren = re.search(r"RENAME COLUMN\s+\"([^\"]+)\"\s+TO\s+\"([^\"]+)\"", plan.sql)
            if m_ren:
                virtual_cols = [m_ren.group(2) if c == m_ren.group(1) else c for c in virtual_cols]
        elif plan.operation == "DROP_COLUMN":
            for dc in re.findall(r"DROP COLUMN\s+\"([^\"]+)\"", plan.sql):
                virtual_cols = [c for c in virtual_cols if c != dc]

    return PlannedOperation(
        status="ok",
        operation="MULTI_STEP" if len(ops) > 1 else ops[0],
        sql="; ".join(sql_steps),
        explanation=" ".join(explanations),
        mutating=mutating,
        destructive=destructive,
        available_columns=columns,
    )
