// Natural-language question planner for the Queryvance Data Analyst.
//
// planQuestion() classifies a question into ONE category and builds the DuckDB SQL for it:
//
//   lookup    "display the first name where Cust_id is 2"   -> answered by the backend lookup logic
//   filter    "show customers from Hyderabad"                -> SELECT ... WHERE <column> = <value>
//   aggregate "find the highest salary", "total salary"      -> one aggregate value
//   group     "count customers by city"                      -> aggregate per category
//   ranking   "show the top 5 customers by salary"           -> ORDER BY ... LIMIT n
//   quality   "identify missing values and duplicates"       -> missing-value / duplicate report
//   sql       "SELECT ... FROM dataset"                      -> typed SQL runs exactly as written
//
// It NEVER guesses. If the operation, a column or a filter cannot be identified, it returns
// { ok: false, message } so the UI can show a clear error. It never falls back to the first
// numeric column, a total row count, or any other substitute query.

export type Row = Record<string, unknown>

export type PlanKind = 'sql' | 'lookup' | 'filter' | 'aggregate' | 'group' | 'ranking' | 'quality'

export interface PlanResult {
  columns: string[]
  rows: Row[]
  row_count: number
}

export type QuestionPlan =
  | {
      ok: true
      kind: PlanKind
      sql: string
      /** true: only the backend lookup logic can answer this; `sql` is a harmless probe. */
      expectLookup: boolean
      /** One-sentence plain-language answer built from the backend result. */
      summarize: (result: PlanResult) => string
    }
  | { ok: false; message: string }

type Agg = 'COUNT' | 'AVG' | 'SUM' | 'MIN' | 'MAX'

interface Mention {
  col: string
  start: number
  end: number
  text: string
}

interface Filter {
  column: string
  value: string
  sql: string
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

// Rough shape of a record lookup: "... where X is Y", "... with ID 5", "... for Employee_ID 25".
export const LOOKUP_SHAPE =
  /\b(?:where|whose|with|for)\b[\s\S]*(?:=|\bis\b|\bequals?\b|\bid\b|\d)/i

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`
const quoteLit = (value: string) => `'${value.replace(/'/g, "''")}'`
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const fmt = (value: unknown): string => {
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? value.toLocaleString()
      : value.toLocaleString(undefined, { maximumFractionDigits: 2 })
  }
  return String(value ?? '')
}

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean))

// Words that never change WHAT is calculated. Anything else left over in a question after the
// columns, filter and operation are removed is reported instead of silently ignored.
const STOP = words(`
  show display find get give list fetch calculate compute identify check tell me what whats what's
  is are was were be the a an of for in on at to from and or with without all any every each my our
  their its please can could would you i want need like see know there here how many much count
  counts number total sum average avg mean min max minimum maximum lowest highest largest smallest
  biggest greatest least most top bottom best worst by per across overall value values amount
  amounts data dataset table unique distinct different group grouped sorted order ordered ranked
  rank asc desc ascending descending paid earning who whose which that this these those it as do
  does did has have had than then also just only report summary summarize analyse analyze run
  perform return output
`)

const ENTITY = words(`
  person people persons customer customers employee employees user users student students patient
  patients member members client clients item items product products order orders account accounts
  individual individuals staff worker workers candidate candidates applicant applicants record
  records row rows entry entries
`)

const isFiller = (w: string) => STOP.has(w) || ENTITY.has(w)

// ---------------------------------------------------------------------------------------------
// Column mentions ("first name" -> FirstName, "cities" -> City, "employee id" -> Employee_ID)
// ---------------------------------------------------------------------------------------------

const splitName = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(t => t.toLowerCase())

const tokenPattern = (t: string): string => {
  if (t.length > 2 && t.endsWith('y')) return `${escapeRe(t.slice(0, -1))}(?:y|ies)`
  if (t.length > 2 && !t.endsWith('s')) return `${escapeRe(t)}(?:e?s)?`
  return escapeRe(t)
}

const columnRegex = (name: string): RegExp | null => {
  const tokens = splitName(name)
  if (!tokens.length) return null
  return new RegExp(`\\b${tokens.map(tokenPattern).join('[\\s_-]*')}\\b`, 'gi')
}

const findMentions = (text: string, columns: string[]): Mention[] => {
  const all: Mention[] = []
  for (const col of columns) {
    const re = columnRegex(col)
    if (!re) continue
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++
        continue
      }
      all.push({ col, start: m.index, end: m.index + m[0].length, text: m[0] })
    }
  }
  // longest match wins ("first name" beats "name"), then drop overlaps
  all.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)
  const chosen: Mention[] = []
  for (const m of all) {
    if (!chosen.some(c => m.start < c.end && c.start < m.end)) chosen.push(m)
  }
  return chosen.sort((a, b) => a.start - b.start)
}

/** Replace spans with spaces (same length, so indexes stay aligned with the original text). */
const blank = (text: string, spans: { start: number; end: number }[]): string => {
  let out = text
  for (const s of spans) out = out.slice(0, s.start) + ' '.repeat(s.end - s.start) + out.slice(s.end)
  return out
}

const inRange = (m: Mention, start: number, end: number) => m.start >= start && m.end <= end

/** Words in `text[start:end]` that are neither a column mention nor harmless filler. */
const leftoverWords = (plain: string, mentions: Mention[], start = 0, end = plain.length): string[] => {
  const segment = blank(
    plain.slice(start, end),
    mentions.filter(m => inRange(m, start, end)).map(m => ({ start: m.start - start, end: m.end - start })),
  )
  return (segment.toLowerCase().match(/[a-z][a-z'-]*/g) ?? []).filter(w => !isFiller(w))
}

// ---------------------------------------------------------------------------------------------
// Column typing
// ---------------------------------------------------------------------------------------------

interface ColumnInfo {
  numeric: Set<string>
  /** numeric columns whose cells are strings ("42"): wrapped in TRY_CAST */
  stringNumeric: Set<string>
}

const analyseColumns = (columns: string[], rows: Row[]): ColumnInfo => {
  const numeric = new Set<string>()
  const stringNumeric = new Set<string>()
  for (const col of columns) {
    let seen = 0
    let ok = true
    let hasString = false
    for (const row of rows) {
      const v = row[col]
      if (v === null || v === undefined || v === '') continue
      if (typeof v === 'number' && Number.isFinite(v)) {
        seen++
      } else if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) {
        seen++
        hasString = true
      } else {
        ok = false
        break
      }
    }
    if (ok && seen > 0) {
      numeric.add(col)
      if (hasString) stringNumeric.add(col)
    }
  }
  return { numeric, stringNumeric }
}

// ---------------------------------------------------------------------------------------------
// Operation detection
// ---------------------------------------------------------------------------------------------

const RANK_RE = /\b(top|bottom)\s+(\d+)\b/i
const GROUP_RE = /\b(?:by|per|for\s+each|in\s+each|across|each)\b/i
const QUALITY_RE = /\b(?:duplicat\w*|missing|nulls?|blanks?|empty|incomplete|quality|clean\w*)\b/i

const detectAgg = (plain: string, ranking = false): Agg | null => {
  if (/\b(?:how\s+many|count|counts|number\s+of|no\.?\s+of)\b/i.test(plain)) return 'COUNT'
  if (/\b(?:average|avg|mean)\b/i.test(plain)) return 'AVG'
  if (!ranking) {
    if (/\b(?:minimum|min|lowest|smallest|least)\b/i.test(plain)) return 'MIN'
    if (/\b(?:maximum|max|highest|largest|biggest|greatest)\b/i.test(plain)) return 'MAX'
  }
  if (/\b(?:total|sum|add\s+up)\b/i.test(plain)) return 'SUM'
  return null
}

const AGG_WORD: Record<Agg, string> = {
  COUNT: 'Count',
  AVG: 'Average',
  SUM: 'Total',
  MIN: 'Minimum',
  MAX: 'Maximum',
}
const AGG_SENTENCE: Record<Agg, string> = {
  COUNT: 'count',
  AVG: 'average',
  SUM: 'total',
  MIN: 'lowest',
  MAX: 'highest',
}

// ---------------------------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------------------------

const EXPLICIT_FILTER_RE =
  /\b(?:where|whose|having)\s+(?:the\s+)?(.+?)\s*(?:=|\bis\s+equal\s+to\b|\bequals?\b|\bequal\s+to\b|\bis\b)\s*(.+?)\s*$/i
const IMPLICIT_FILTER_RE =
  /\b(?:from|in|at|within|living\s+in|located\s+in|based\s+in)\s+(?:the\s+)?(.+?)(?=\s+(?:by|per|for\s+each|grouped|group|where|and|sorted|ordered|order|limit)\b|\s*$)/i
const NOT_A_VALUE_RE = /^(?:each|every|all|total|general|this|that|these|those|dataset|data|table|file|sheet|here|above|least|most)\b/i

const cleanValue = (raw: string) =>
  raw
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/[\s,]*(?:please|thanks|thank\s+you)$/i, '')
    .trim()

const cellMatches = (cell: unknown, value: string): boolean => {
  if (cell === null || cell === undefined) return false
  const a = String(cell).trim().toLowerCase()
  const b = value.trim().toLowerCase()
  if (a === b) return true
  const na = Number(a)
  const nb = Number(b)
  return a !== '' && b !== '' && Number.isFinite(na) && Number.isFinite(nb) && na === nb
}

const filterSql = (column: string, value: string): string =>
  /^-?\d+(?:\.\d+)?$/.test(value.trim())
    ? `TRY_CAST(${quoteIdent(column)} AS DOUBLE) = ${Number(value)}`
    : `LOWER(TRIM(CAST(${quoteIdent(column)} AS VARCHAR))) = ${quoteLit(value.trim().toLowerCase())}`

type FilterOutcome =
  | { filter: Filter | null; body: string }
  | { error: string }

const parseFilter = (q: string, columns: string[], rows: Row[]): FilterOutcome => {
  const explicit = EXPLICIT_FILTER_RE.exec(q)
  if (explicit) {
    const phrase = explicit[1]
    const value = cleanValue(explicit[2])
    if (/\s(?:and|or)\s/i.test(value)) {
      return { error: 'Only one filter condition is supported. Please ask about one column at a time.' }
    }
    const mention = findMentions(phrase, columns)[0]
    if (!mention) {
      return {
        error: `Filter column '${phrase.trim()}' was not found. Available columns: ${columns.join(', ')}.`,
      }
    }
    const span = { start: explicit.index, end: explicit.index + explicit[0].length }
    return {
      filter: { column: mention.col, value, sql: filterSql(mention.col, value) },
      body: blank(q, [span]),
    }
  }

  const implicit = IMPLICIT_FILTER_RE.exec(q)
  if (implicit) {
    const value = cleanValue(implicit[1])
    if (value && !NOT_A_VALUE_RE.test(value)) {
      const candidates = columns.filter(c => rows.some(r => cellMatches(r[c], value)))
      let column: string | undefined
      if (candidates.length === 1) {
        column = candidates[0]
      } else if (candidates.length > 1) {
        column = findMentions(q, candidates).find(m => candidates.includes(m.col))?.col
        if (!column) {
          return {
            error: `'${value}' appears in several columns (${candidates.join(', ')}). Please say which one, e.g. "where ${candidates[0]} is ${value}".`,
          }
        }
      } else {
        return {
          error: `I couldn't find '${value}' in any column of this dataset. To filter on a column, say e.g. "where ${columns.find(c => typeof rows[0]?.[c] === 'string') ?? columns[0]} is ${value}".`,
        }
      }
      const span = { start: implicit.index, end: implicit.index + implicit[0].length }
      return {
        filter: { column, value, sql: filterSql(column, value) },
        body: blank(q, [span]),
      }
    }
  }
  return { filter: null, body: q }
}

// ---------------------------------------------------------------------------------------------
// Planner
// ---------------------------------------------------------------------------------------------

const fail = (message: string): QuestionPlan => ({ ok: false, message })

export function planQuestion(question: string, columns: string[], rows: Row[]): QuestionPlan {
  const q = question.trim().replace(/[?.!\s]+$/, '').replace(/\s+/g, ' ')
  if (!q) return fail('Please type a question first.')

  // ---- 0. typed SQL runs as written (the backend only allows a single read-only SELECT) -------
  if (/^(?:select|with)\s/i.test(question.trim())) {
    return {
      ok: true,
      kind: 'sql',
      expectLookup: false,
      sql: question.trim().replace(/;\s*$/, ''),
      summarize: r => `Your SQL query returned ${r.row_count} row(s).`,
    }
  }

  const info = analyseColumns(columns, rows)
  const numericList = columns.filter(c => info.numeric.has(c))
  const available = `Available columns: ${columns.join(', ')}.`

  const metricExpr = (col: string) =>
    info.stringNumeric.has(col) ? `TRY_CAST(${quoteIdent(col)} AS DOUBLE)` : quoteIdent(col)

  // Example questions for error messages: a real measure (not an ID) and a real category column.
  const isIdLike = (c: string) => /(?:^|[^A-Za-z])id(?:$|[^A-Za-z])|[a-z](?:ID|Id)$/.test(c)
  const distinctCount = (c: string) => new Set(rows.map(r => String(r[c] ?? ''))).size
  const measureCol = numericList.find(c => !isIdLike(c)) ?? numericList[0]
  const categoryCol =
    columns
      .filter(c => !info.numeric.has(c) && distinctCount(c) > 1)
      .sort((a, b) => distinctCount(a) - distinctCount(b))[0] ?? columns.find(c => !info.numeric.has(c))

  const examples = () => {
    const out: string[] = []
    if (measureCol && categoryCol) out.push(`"Average ${measureCol} by ${categoryCol}"`)
    if (measureCol) out.push(`"Top 5 records by ${measureCol}"`)
    if (categoryCol) out.push(`"Count records by ${categoryCol}"`)
    out.push(`"Show ${columns[1] ?? columns[0]} where ${columns[0]} is ${String(rows[0]?.[columns[0]] ?? '1')}"`)
    out.push('"Check duplicates and missing values"')
    return out.join(', ')
  }
  const unsupported = () =>
    fail(`I could not identify an analysis operation in that question. Try something like: ${examples()}.`)

  const numericProblem = (col: string, what: string): QuestionPlan =>
    info.numeric.has(col)
      ? unsupported()
      : fail(`'${col}' is not a numeric column, so I can't calculate ${what} of it. Numeric columns: ${numericList.join(', ') || 'none'}.`)

  const needNumeric = (what: string): QuestionPlan =>
    fail(
      numericList.length
        ? `Which column should I use for the ${what}? Please name one of the numeric columns: ${numericList.join(', ')}.`
        : `This dataset has no numeric columns, so I can't calculate the ${what}.`,
    )

  const unknownWord = (word: string): QuestionPlan =>
    fail(`I couldn't find a column matching "${word}". ${available}`)

  // ---- 1. data quality ---------------------------------------------------------------------
  const allMentions = findMentions(q, columns)
  const plainAll = blank(q, allMentions)

  if (QUALITY_RE.test(plainAll)) {
    const wantsDup = /duplicat/i.test(plainAll)
    const wantsMissing = /missing|null|blank|empty|incomplete/i.test(plainAll)
    const both = !wantsDup && !wantsMissing
    const parts: string[] = []
    if (wantsDup || both) {
      parts.push(
        `SELECT 'Duplicate rows' AS "Check", (SELECT COUNT(*) FROM dataset) - (SELECT COUNT(*) FROM (SELECT DISTINCT * FROM dataset)) AS "Count"`,
      )
    }
    if (wantsMissing || both) {
      for (const c of columns) {
        const id = quoteIdent(c)
        parts.push(
          `SELECT ${quoteLit(`Missing values in ${c}`)} AS "Check", COUNT(*) - COUNT(${id}) + COUNT(*) FILTER (WHERE TRIM(CAST(${id} AS VARCHAR)) = '') AS "Count" FROM dataset`,
        )
      }
    }
    return {
      ok: true,
      kind: 'quality',
      expectLookup: false,
      sql: `SELECT "Check", "Count" FROM (${parts.join(' UNION ALL ')}) ORDER BY "Count" DESC, "Check"`,
      summarize: r => {
        const count = (row: Row) => Number(row['Count'] ?? 0)
        const missing = r.rows
          .filter(row => String(row['Check']).startsWith('Missing values in'))
          .reduce((n, row) => n + count(row), 0)
        const dup = r.rows.find(row => row['Check'] === 'Duplicate rows')
        const bits: string[] = []
        if (wantsMissing || both) bits.push(`${missing.toLocaleString()} missing value(s)`)
        if (dup) bits.push(`${count(dup).toLocaleString()} duplicate row(s)`)
        return `Data quality check: found ${bits.join(' and ')}.`
      },
    }
  }

  // ---- 2. lookup ("... where Cust_id is 2", "... with ID 5", "... for Employee_ID 25") -----------
  const lookupShape = LOOKUP_SHAPE.test(q)
  const aggAll = detectAgg(plainAll)
  const rankAll = RANK_RE.test(plainAll)
  const groupAll = GROUP_RE.test(plainAll)

  if (lookupShape && aggAll === null && !rankAll && !groupAll) {
    return {
      ok: true,
      kind: 'lookup',
      expectLookup: true,
      sql: 'SELECT 1 AS lookup_probe', // ignored: the backend answers lookups from the question itself
      summarize: () => '',
    }
  }

  // ---- 3. filters for everything else -------------------------------------------------------
  const outcome = parseFilter(q, columns, rows)
  if ('error' in outcome) return fail(outcome.error)
  const { filter, body } = outcome
  if (lookupShape && !filter) {
    return fail(
      `I understood the calculation but not the filter in that question. Please phrase it as "where <column> is <value>". ${available}`,
    )
  }
  const where = filter ? ` WHERE ${filter.sql}` : ''
  const filterText = filter ? ` where ${filter.column} = ${filter.value}` : ''

  const mentions = findMentions(body, columns)
  const plain = blank(body, mentions)

  // ---- 4. ranking: "top 5 customers by salary", "top 5 City by Salary" ---------------------------
  const rank = RANK_RE.exec(plain)
  if (rank) {
    const n = Math.min(100, Math.max(1, parseInt(rank[2], 10)))
    const dir = rank[1].toLowerCase() === 'bottom' ? 'ASC' : 'DESC'
    const restStart = rank.index + rank[0].length
    const byMatch = /\b(?:by|with|having|based\s+on|according\s+to|in\s+terms\s+of)\b/i.exec(plain.slice(restStart))
    const beforeEnd = byMatch ? restStart + byMatch.index : restStart
    const afterStart = byMatch ? beforeEnd + byMatch[0].length : restStart
    const beforeM = mentions.filter(m => inRange(m, restStart, beforeEnd))
    const afterM = mentions.filter(m => inRange(m, afterStart, plain.length))
    const agg = detectAgg(plain, true)

    let metric: Mention | undefined = afterM.find(m => info.numeric.has(m.col))
    if (!metric && !byMatch) metric = beforeM.find(m => info.numeric.has(m.col))
    const dimM = beforeM.find(m => m !== metric)

    const bad = leftoverWords(plain, mentions, restStart, beforeEnd)
    if (bad.length) return unknownWord(bad[0])
    const badAfter = leftoverWords(plain, mentions, afterStart, plain.length)
    if (byMatch && badAfter.length) return unknownWord(badAfter[0])

    if (agg === 'COUNT') {
      if (!dimM) return unsupported()
      const alias = 'Count'
      return {
        ok: true,
        kind: 'ranking',
        expectLookup: false,
        sql: `SELECT ${quoteIdent(dimM.col)}, COUNT(*) AS ${quoteIdent(alias)} FROM dataset${where} GROUP BY ${quoteIdent(dimM.col)} ORDER BY ${quoteIdent(alias)} ${dir} NULLS LAST LIMIT ${n}`,
        summarize: () => `${dir === 'ASC' ? 'Bottom' : 'Top'} ${n} ${dimM.col} values by number of records${filterText}.`,
      }
    }
    if (!metric) {
      const stray = afterM.find(m => !info.numeric.has(m.col))
      return stray ? numericProblem(stray.col, 'a ranking') : needNumeric('ranking')
    }
    if (dimM) {
      const fn = agg ?? 'SUM'
      const alias = `${AGG_WORD[fn]} ${metric.col}`
      return {
        ok: true,
        kind: 'ranking',
        expectLookup: false,
        sql: `SELECT ${quoteIdent(dimM.col)}, ${fn}(${metricExpr(metric.col)}) AS ${quoteIdent(alias)} FROM dataset${where} GROUP BY ${quoteIdent(dimM.col)} ORDER BY ${quoteIdent(alias)} ${dir} NULLS LAST LIMIT ${n}`,
        summarize: () =>
          `${dir === 'ASC' ? 'Bottom' : 'Top'} ${n} ${dimM.col} values by ${AGG_SENTENCE[fn]} ${metric!.col}${agg ? '' : ' (summed; ask for "average", "minimum" or "maximum" to change this)'}${filterText}.`,
      }
    }
    return {
      ok: true,
      kind: 'ranking',
      expectLookup: false,
      sql: `SELECT * FROM dataset${where} ORDER BY ${metricExpr(metric.col)} ${dir} NULLS LAST LIMIT ${n}`,
      summarize: r =>
        `${dir === 'ASC' ? 'Bottom' : 'Top'} ${r.row_count} record(s) by ${metric!.col}${filterText}.`,
    }
  }

  const agg = detectAgg(plain)

  // ---- 5. grouping: "count customers by city", "average salary by department" -----------------
  const grp = GROUP_RE.exec(plain)
  if (grp) {
    const afterStart = grp.index + grp[0].length
    const beforeM = mentions.filter(m => inRange(m, 0, grp.index))
    const afterM = mentions.filter(m => inRange(m, afterStart, plain.length))
    const dimM = afterM[0]
    if (!dimM) {
      const bad = leftoverWords(plain, mentions, afterStart, plain.length)
      return bad.length ? unknownWord(bad[0]) : unsupported()
    }
    const badAfter = leftoverWords(plain, mentions, afterStart, plain.length)
    if (badAfter.length) return unknownWord(badAfter[0])

    const metric = beforeM.find(m => info.numeric.has(m.col) && m.col !== dimM.col)
    const stray = beforeM.find(m => !info.numeric.has(m.col) && m.col !== dimM.col)
    const badBefore = leftoverWords(plain, mentions, 0, grp.index)
    if (badBefore.length) return unknownWord(badBefore[0])

    let fn: Agg
    let note = ''
    if (agg === 'COUNT') {
      fn = 'COUNT'
    } else if (agg) {
      fn = agg
      if (!metric) return stray ? numericProblem(stray.col, AGG_SENTENCE[agg]) : needNumeric(AGG_SENTENCE[agg])
    } else if (metric) {
      fn = 'SUM'
      note = ' (summed; ask for "average", "minimum" or "maximum" to change this)'
    } else if (/\b(?:customers?|employees?|people|persons?|records?|rows?|items?|products?|orders?)\b/i.test(plain)) {
      fn = 'COUNT'
      note = ' (counting records)'
    } else {
      return unsupported()
    }

    const alias = fn === 'COUNT' ? 'Count' : `${AGG_WORD[fn]} ${metric!.col}`
    const expr = fn === 'COUNT' ? 'COUNT(*)' : `${fn}(${metricExpr(metric!.col)})`
    const order = fn === 'MIN' ? 'ASC' : 'DESC'
    return {
      ok: true,
      kind: 'group',
      expectLookup: false,
      sql: `SELECT ${quoteIdent(dimM.col)}, ${expr} AS ${quoteIdent(alias)} FROM dataset${where} GROUP BY ${quoteIdent(dimM.col)} ORDER BY ${quoteIdent(alias)} ${order} NULLS LAST LIMIT 100`,
      summarize: r =>
        `${fn === 'COUNT' ? 'Number of records' : `${AGG_WORD[fn]} ${metric!.col}`} by ${dimM.col}: ${r.row_count} group(s)${note}${filterText}.`,
    }
  }

  // ---- 6. single aggregate value ------------------------------------------------------------
  if (agg) {
    if (agg === 'COUNT') {
      const colM = mentions[0]
      const bad = leftoverWords(plain, mentions)
      if (bad.length) return unknownWord(bad[0])
      if (colM) {
        const distinct = /\b(?:unique|distinct|different)\b/i.test(plain) ||
          (/s$/i.test(colM.text) && !/s$/i.test(colM.col))
        const expr = distinct ? `COUNT(DISTINCT ${quoteIdent(colM.col)})` : `COUNT(${quoteIdent(colM.col)})`
        const alias = distinct ? `Distinct ${colM.col}` : `Count of ${colM.col}`
        return {
          ok: true,
          kind: 'aggregate',
          expectLookup: false,
          sql: `SELECT ${expr} AS ${quoteIdent(alias)} FROM dataset${where}`,
          summarize: r => `There are ${fmt(r.rows[0]?.[alias])} ${distinct ? 'distinct values' : 'values'} in ${colM.col}${filterText}.`,
        }
      }
      const alias = filter ? 'Count' : 'Row Count'
      return {
        ok: true,
        kind: 'aggregate',
        expectLookup: false,
        sql: `SELECT COUNT(*) AS ${quoteIdent(alias)} FROM dataset${where}`,
        summarize: r => `There are ${fmt(r.rows[0]?.[alias])} record(s)${filterText}.`,
      }
    }

    const metric = mentions.find(m => info.numeric.has(m.col))
    if (!metric) {
      const stray = mentions[0]
      return stray ? numericProblem(stray.col, AGG_SENTENCE[agg]) : needNumeric(AGG_SENTENCE[agg])
    }
    const bad = leftoverWords(plain, mentions)
    if (bad.length) return unknownWord(bad[0])
    const alias = `${AGG_WORD[agg]} ${metric.col}`
    return {
      ok: true,
      kind: 'aggregate',
      expectLookup: false,
      sql: `SELECT ${agg}(${metricExpr(metric.col)}) AS ${quoteIdent(alias)} FROM dataset${where}`,
      summarize: r => {
        const v = r.rows[0]?.[alias]
        return v === null || v === undefined || v === ''
          ? `No ${metric.col} values found${filterText}.`
          : `The ${AGG_SENTENCE[agg]} ${metric.col}${filterText} is ${fmt(v)}.`
      },
    }
  }

  // ---- 7. filtered listing: "show customers from Hyderabad" ---------------------------------
  if (filter) {
    const outMentions = mentions.filter(m => m.col !== filter.column)
    const bad = leftoverWords(plain, mentions)
    if (bad.length) return unknownWord(bad[0])
    const select = outMentions.length
      ? [...new Set(outMentions.map(m => quoteIdent(m.col)))].join(', ')
      : '*'
    return {
      ok: true,
      kind: 'filter',
      expectLookup: false,
      sql: `SELECT ${select} FROM dataset WHERE ${filter.sql} LIMIT 100`,
      summarize: r =>
        `Found ${r.row_count} matching record(s) where ${filter.column} = ${filter.value}${r.row_count >= 100 ? ' (showing the first 100)' : ''}.`,
    }
  }

  return unsupported()
}
