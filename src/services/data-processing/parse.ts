import Papa from 'papaparse'
import * as XLSX from 'xlsx'
import { ColumnProfile, ColumnType, Dataset, DatasetProfile, Row } from '../../types/workspace'

export type { Dataset, Row }

export async function parseFile(file: File, sheetName?: string): Promise<Dataset> {
  const ext = file.name.split('.').pop()?.toLowerCase()
  const now = new Date().toISOString()
  const id = `ds-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

  if (ext === 'csv') {
    const text = await file.text()
    const r = Papa.parse<Row>(text, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: true,
    })
    return {
      id,
      name: file.name,
      columns: r.meta.fields ?? (r.data[0] ? Object.keys(r.data[0]) : []),
      rows: r.data,
      uploadedAt: now,
      isSample: false,
    }
  }

  if (ext === 'xlsx' || ext === 'xls') {
    const wb = XLSX.read(await file.arrayBuffer())
    const targetSheet = sheetName && wb.SheetNames.includes(sheetName) ? sheetName : wb.SheetNames[0]
    const rows = XLSX.utils.sheet_to_json<Row>(wb.Sheets[targetSheet], { defval: null })
    return {
      id,
      name: file.name,
      columns: rows[0] ? Object.keys(rows[0]) : [],
      rows,
      sheetNames: wb.SheetNames,
      activeSheet: targetSheet,
      uploadedAt: now,
      isSample: false,
    }
  }

  throw new Error('Unsupported file type. Upload a CSV, XLS or XLSX file.')
}

export function isEmptyValue(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '')
}

export function profile(ds: Dataset): DatasetProfile {
  const totalCells = Math.max(1, ds.rows.length * ds.columns.length)
  let missingCells = 0

  const cols: ColumnProfile[] = ds.columns.map(c => {
    const vals = ds.rows.map(r => r[c])
    const present = vals.filter(v => !isEmptyValue(v))
    const missing = vals.length - present.length
    missingCells += missing

    let type: ColumnType = 'empty'
    if (present.length > 0) {
      if (present.every(v => typeof v === 'number' && !Number.isNaN(v))) {
        type = 'number'
      } else if (present.every(v => typeof v === 'boolean')) {
        type = 'boolean'
      } else if (
        present.every(
          v => typeof v === 'string' && isNaN(Number(v)) && !isNaN(Date.parse(v))
        )
      ) {
        type = 'date'
      } else {
        type = 'text'
      }
    }

    const freq = new Map<string, number>()
    for (const v of present) {
      const k = String(v)
      freq.set(k, (freq.get(k) ?? 0) + 1)
    }
    const topValues = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([value, count]) => ({ value, count }))

    let min: number | undefined
    let max: number | undefined
    let mean: number | undefined
    let median: number | undefined

    if (type === 'number') {
      const nums = (present as number[]).slice().sort((a, b) => a - b)
      min = nums[0]
      max = nums[nums.length - 1]
      mean = nums.reduce((acc, n) => acc + n, 0) / nums.length
      const mid = Math.floor(nums.length / 2)
      median = nums.length % 2 === 0 ? (nums[mid - 1] + nums[mid]) / 2 : nums[mid]
    }

    return {
      name: c,
      type,
      missing,
      unique: freq.size,
      min,
      max,
      mean,
      median,
      topValues,
    }
  })

  const dupes = ds.rows.length - new Set(ds.rows.map(r => JSON.stringify(r))).size
  const completeness = Math.round(((totalCells - missingCells) / totalCells) * 1000) / 10

  return { cols, dupes, completeness }
}

export function removeDuplicateRows(ds: Dataset): { columns: string[]; rows: Row[]; removed: number } {
  const seen = new Set<string>()
  const nextRows: Row[] = []
  for (const r of ds.rows) {
    const key = JSON.stringify(r)
    if (!seen.has(key)) {
      seen.add(key)
      nextRows.push(r)
    }
  }
  return { columns: ds.columns, rows: nextRows, removed: ds.rows.length - nextRows.length }
}

export function fillMissingValues(
  ds: Dataset,
  strategy: 'zero-or-unknown' | 'mean-or-mode'
): { columns: string[]; rows: Row[]; filled: number } {
  const prof = profile(ds)
  const colDefaults = new Map<string, unknown>()
  for (const col of prof.cols) {
    if (strategy === 'zero-or-unknown') {
      colDefaults.set(col.name, col.type === 'number' ? 0 : 'Unknown')
    } else {
      if (col.type === 'number' && col.mean !== undefined) {
        colDefaults.set(col.name, Math.round(col.mean * 100) / 100)
      } else {
        colDefaults.set(col.name, col.topValues[0]?.value ?? 'N/A')
      }
    }
  }

  let filled = 0
  const nextRows = ds.rows.map(r => {
    const copy: Row = { ...r }
    for (const c of ds.columns) {
      if (isEmptyValue(copy[c])) {
        copy[c] = colDefaults.get(c) ?? ''
        filled += 1
      }
    }
    return copy
  })

  return { columns: ds.columns, rows: nextRows, filled }
}

export function trimAllText(ds: Dataset): { columns: string[]; rows: Row[]; changed: number } {
  let changed = 0
  const nextRows = ds.rows.map(r => {
    const copy: Row = { ...r }
    for (const c of ds.columns) {
      if (typeof copy[c] === 'string') {
        const trimmed = (copy[c] as string).trim().replace(/\s+/g, ' ')
        if (trimmed !== copy[c]) {
          copy[c] = trimmed
          changed += 1
        }
      }
    }
    return copy
  })
  return { columns: ds.columns, rows: nextRows, changed }
}

export function dropColumnFromDataset(ds: Dataset, column: string): { columns: string[]; rows: Row[] } {
  const columns = ds.columns.filter(c => c !== column)
  const rows = ds.rows.map(r => {
    const copy: Row = {}
    for (const c of columns) copy[c] = r[c]
    return copy
  })
  return { columns, rows }
}

export function triggerDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function exportDatasetCSV(ds: Dataset) {
  const csv = Papa.unparse(ds.rows, { columns: ds.columns })
  const base = ds.name.replace(/\.(csv|xlsx|xls)$/i, '')
  triggerDownload(`${base}_export.csv`, csv, 'text/csv;charset=utf-8')
}

export function exportDatasetJSON(ds: Dataset) {
  const base = ds.name.replace(/\.(csv|xlsx|xls)$/i, '')
  triggerDownload(`${base}_export.json`, JSON.stringify(ds.rows, null, 2), 'application/json')
}
