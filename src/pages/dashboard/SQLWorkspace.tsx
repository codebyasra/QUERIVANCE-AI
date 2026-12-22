import { useEffect, useMemo, useRef, useState } from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view'
import { sql } from '@codemirror/lang-sql'
import { defaultKeymap, indentWithTab } from '@codemirror/commands'
import * as XLSX from 'xlsx'
import {
  AlertTriangle,
  Database,
  Download,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { SQLBuilderPanel } from '../../components/sql/SQLBuilderPanel'
import { useWorkspace } from '../../context/WorkspaceContext'
import {
  classifySQL,
  convertNaturalLanguageToSQL,
  getPersistentWorkspaceState,
  queryWorkspaceSandbox,
  savePersistentWorkspaceState,
} from '../../services/api'

interface HistoryEntry {
  id: string
  sql: string
  timestamp: string
  status: 'success' | 'error' | 'confirmation'
}

const HISTORY_KEY = 'qv_sql_history'
const SAVED_QUERIES_KEY = 'qv_saved_sql_queries'

interface SavedQuery {
  id: string
  name: string
  sql: string
  timestamp: string
}

export default function SQLWorkspace() {
  const {
    serverSession,
    serverSessionReady,
    activeDataset,
    refreshServerSession,
    applyServerSandbox,
    discardServerSandbox,
    undoServerApply,
  } = useWorkspace()

  const editorHost = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<EditorView | null>(null)
  const [sqlText, setSqlText] = useState(
    activeDataset ? `SELECT * FROM dataset LIMIT 25` : `SELECT 1 AS example`
  )
  const [activeLayer, setActiveLayer] = useState<'original' | 'working' | 'sandbox'>('sandbox')
  const [selectedTableId, setSelectedTableId] = useState(activeDataset?.id ?? '')
  const [result, setResult] = useState<{
    columns: string[]
    rows: Record<string, unknown>[]
  } | null>(null)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [naturalLanguageInstruction, setNaturalLanguageInstruction] = useState('')
  const [converting, setConverting] = useState(false)
  const [pendingConfirm, setPendingConfirm] = useState<{
    sql: string
    affectedRows?: number
  } | null>(null)
  const [history, setHistory] = useState<HistoryEntry[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as HistoryEntry[]
    } catch {
      return []
    }
  })
  const [savedQueries, setSavedQueries] = useState<SavedQuery[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(SAVED_QUERIES_KEY) ?? '[]') as SavedQuery[]
    } catch {
      return []
    }
  })

  useEffect(() => {
    let cancelled = false
    void getPersistentWorkspaceState().then(({ state }) => {
      if (cancelled || !state) return
      if (Array.isArray(state.sql_history)) {
        const restoredHistory = state.sql_history as HistoryEntry[]
        setHistory(restoredHistory)
        localStorage.setItem(HISTORY_KEY, JSON.stringify(restoredHistory))
      }
      if (Array.isArray(state.sql_saved_queries)) {
        const restoredQueries = state.sql_saved_queries as SavedQuery[]
        setSavedQueries(restoredQueries)
        localStorage.setItem(SAVED_QUERIES_KEY, JSON.stringify(restoredQueries))
      }
    }).catch(caught => {
      if (!cancelled) setError(caught instanceof Error ? caught.message : 'Could not restore saved SQL data')
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!editorHost.current) return
    const state = EditorState.create({
      doc: sqlText,
      extensions: [
        sql(),
        lineNumbers(),
        highlightActiveLine(),
        EditorView.lineWrapping,
        EditorView.theme({
          '&': { minHeight: '360px', fontSize: '13px' },
          '.cm-scroller': {
            overflow: 'auto',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          },
        }),
        keymap.of([...defaultKeymap, indentWithTab]),
        EditorView.updateListener.of(update => {
          if (update.docChanged) setSqlText(update.state.doc.toString())
        }),
      ],
    })
    const view = new EditorView({ state, parent: editorHost.current })
    editorRef.current = view
    return () => view.destroy()
  }, [])

  useEffect(() => {
    if (!activeDataset) return
    setSelectedTableId(current => current || activeDataset.id)
  }, [activeDataset])

  const layerDatasets = useMemo(() => {
    if (!serverSession) return []
    if (activeLayer === 'original') return serverSession.original
    if (activeLayer === 'working') return serverSession.working
    return serverSession.sandbox
  }, [activeLayer, serverSession])

  const selectedTable = layerDatasets.find(table => table.id === selectedTableId) ?? layerDatasets[0]

  const pushHistory = (entry: Omit<HistoryEntry, 'id' | 'timestamp'>) => {
    setHistory(previous => {
      const next = [
        { ...entry, id: `sql-${Date.now()}`, timestamp: new Date().toISOString() },
        ...previous,
      ].slice(0, 50)
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next))
      void savePersistentWorkspaceState({ sql_history: next }).catch(caught => {
        setError(caught instanceof Error ? caught.message : 'Could not save SQL history')
      })
      return next
    })
  }

  const replaceEditorText = (text: string) => {
    setSqlText(text)
    const view = editorRef.current
    if (!view) return
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
    })
  }

  const convertInstruction = async () => {
    if (!selectedTable) {
      setError('Select a Sandbox table before generating SQL.')
      return
    }
    if (!naturalLanguageInstruction.trim()) {
      setError('Enter an instruction to convert to SQL.')
      return
    }

    setError('')
    setStatus('')
    setConverting(true)
    try {
      const tables = Object.fromEntries(
        layerDatasets.map(table => [table.name, { columns: table.columns, rows: table.rows }])
      )
      const converted = await convertNaturalLanguageToSQL({
        instruction: naturalLanguageInstruction.trim(),
        columns: selectedTable.columns,
        rows: selectedTable.rows,
        tables,
      })
      if (converted.status !== 'success' || !converted.sql) {
        setError(converted.error || converted.explanation || 'Could not generate SQL for that instruction.')
        return
      }
      replaceEditorText(converted.sql)
      setStatus(`${converted.explanation} Review the SQL before running it.`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setConverting(false)
    }
  }

  const getSelectionOrDocument = () => {
    const view = editorRef.current
    if (!view) return sqlText
    const selection = view.state.selection.main
    if (!selection.empty) return view.state.doc.sliceString(selection.from, selection.to).trim()
    return view.state.doc.toString().trim()
  }

  const runSql = async (text = getSelectionOrDocument(), confirmed = false) => {
    if (!serverSessionReady) {
      setError('Workspace session is still initializing.')
      return
    }
    if (!serverSession) {
      setError('No server workspace session is available.')
      return
    }
    if (!text.trim()) {
      setError('Enter a SQL statement to run.')
      return
    }

    setError('')
    setStatus('Classifying and executing...')
    setPendingConfirm(null)
    try {
      await classifySQL(text)
      const response = await queryWorkspaceSandbox(
        serverSession.session_id,
        sessionOwnerToken(),
        text,
        selectedTable?.id,
        confirmed
      )
      if (response.confirmation_required) {
        setPendingConfirm({ sql: text, affectedRows: response.affected_rows })
        setStatus('Confirmation required')
        pushHistory({ sql: text, status: 'confirmation' })
        await refreshServerSession()
        return
      }
      setResult({
        columns: response.columns ?? [],
        rows: response.rows ?? [],
      })
      setStatus(
        `${response.row_count ?? response.rows?.length ?? 0} row(s) returned${
          response.mutated && response.affected_rows
            ? `; ${response.affected_rows} affected`
            : ''
        }`
      )
      pushHistory({ sql: text, status: 'success' })
      await refreshServerSession()
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught)
      setError(message)
      setStatus('Execution failed')
      pushHistory({ sql: text, status: 'error' })
    }
  }

  const sessionOwnerToken = () =>
    sessionStorage.getItem('qv_sql_session_token') ?? ''

  const saveQuery = async () => {
    const text = getSelectionOrDocument()
    if (!text) {
      setError('Enter SQL before saving.')
      return
    }
    const name = `Saved Query ${savedQueries.length + 1}`
    const next = [
      { id: `saved-${Date.now()}`, name, sql: text, timestamp: new Date().toISOString() },
      ...savedQueries,
    ].slice(0, 50)
    setSavedQueries(next)
    localStorage.setItem(SAVED_QUERIES_KEY, JSON.stringify(next))
    try {
      await savePersistentWorkspaceState({ sql_saved_queries: next })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save SQL query')
      return
    }
    setStatus('Query saved to workspace')
  }

  const exportCsv = () => {
    if (!result) {
      setError('Run a query before exporting.')
      return
    }
    const escapeCsv = (value: unknown) => {
      const text = value === null || value === undefined ? '' : String(value)
      return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
    }
    const lines = [
      result.columns.map(escapeCsv).join(','),
      ...result.rows.map(row => result.columns.map(column => escapeCsv(row[column])).join(',')),
    ]
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'queryvance-query-results.csv'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
    setStatus('CSV export downloaded')
  }

  const exportExcel = () => {
    if (!result) {
      setError('Run a query before exporting.')
      return
    }
    const worksheet = XLSX.utils.json_to_sheet(result.rows, { header: result.columns })
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Query Results')
    XLSX.writeFile(workbook, 'queryvance-query-results.xlsx')
    setStatus('Excel export downloaded')
  }

  const clearQuery = () => {
    replaceEditorText('')
    setResult(null)
    setError('')
    setStatus('Editor cleared')
  }

  const tableColumns = selectedTable?.columns ?? []

  return (
    <main className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-brand">Sandbox SQL</p>
          <h1 className="mt-1 text-2xl font-black text-ink">SQL Workspace</h1>
          <p className="mt-1 text-sm text-muted">
            Develop queries, inspect results, and manage changes in the isolated workspace sandbox.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-ghost" onClick={() => void discardServerSandbox()}>
            <Trash2 size={15} /> Discard
          </button>
          <button type="button" className="btn-ghost" onClick={() => void undoServerApply()}>
            <Undo2 size={15} /> Undo
          </button>
          <button type="button" className="btn-primary" onClick={() => void applyServerSandbox()}>
            <Save size={15} /> Apply
          </button>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="card h-fit p-3">
          <div className="flex items-center gap-2 font-bold">
            <Database size={16} /> Database Explorer
          </div>
          <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-bg p-1">
            {(['original', 'working', 'sandbox'] as const).map(layer => (
              <button
                key={layer}
                type="button"
                onClick={() => setActiveLayer(layer)}
                className={`rounded-md px-2 py-1 text-[11px] font-bold capitalize ${
                  activeLayer === layer ? 'bg-surface text-brand shadow-sm' : 'text-muted'
                }`}
              >
                {layer}
              </button>
            ))}
          </div>
          <div className="mt-3 space-y-2">
            {layerDatasets.map(table => (
              <button
                key={table.id}
                type="button"
                onClick={() => setSelectedTableId(table.id)}
                className={`w-full rounded-lg border px-3 py-2 text-left ${
                  table.id === selectedTable?.id ? 'border-brand bg-brand/5' : 'border-line'
                }`}
              >
                <span className="block truncate text-xs font-bold">{table.name}</span>
                <span className="text-[11px] text-muted">{table.rows.length} rows</span>
              </button>
            ))}
          </div>
          {selectedTable && (
            <div className="mt-4 border-t border-line pt-3">
              <p className="text-xs font-bold">Columns</p>
              <div className="mt-2 space-y-1">
                {tableColumns.map(column => (
                  <code key={column} className="block truncate rounded bg-bg px-2 py-1 text-[11px]">
                    {column}
                  </code>
                ))}
              </div>
            </div>
          )}
        </aside>

        <section className="space-y-4">
          <div className="card p-4">
            <label htmlFor="sql-natural-language" className="text-sm font-bold">
              Natural Language to SQL
            </label>
            <p className="mt-1 text-xs text-muted">
              Describe the query or transformation. Try "Remove duplicate rows", "Trim whitespace", or "Fill missing values in a column with mean". Generated SQL is placed in the editor for review and is not run automatically.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                id="sql-natural-language"
                value={naturalLanguageInstruction}
                onChange={event => setNaturalLanguageInstruction(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                    event.preventDefault()
                    void convertInstruction()
                  }
                }}
                placeholder="e.g. Count rows by region and sort from highest to lowest"
                className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink"
              />
              <button
                type="button"
                className="btn-primary py-2 text-xs"
                disabled={converting || !selectedTable}
                onClick={() => void convertInstruction()}
              >
                <Sparkles size={14} /> {converting ? 'Generating...' : 'Generate SQL'}
              </button>
            </div>
          </div>

          <SQLBuilderPanel
            tables={layerDatasets}
            selectedTable={selectedTable}
            onUseSQL={generatedSQL => {
              replaceEditorText(generatedSQL)
              setResult(null)
              setError('')
              setStatus('Review the generated SQL, then run it in Sandbox.')
            }}
          />

          <div className="card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold uppercase tracking-wider text-muted">SQL Editor</div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-ghost py-1.5 text-xs" onClick={() => void runSql(getSelectionOrDocument())}>
                  <Play size={14} /> Run Selection
                </button>
                <button type="button" className="btn-ghost py-1.5 text-xs" onClick={clearQuery}>
                  <X size={14} /> Clear
                </button>
                <button type="button" className="btn-ghost py-1.5 text-xs" onClick={saveQuery}>
                  <Save size={14} /> Save
                </button>
                <button type="button" className="btn-primary py-1.5 text-xs" onClick={() => void runSql()}>
                  <Play size={14} /> Run Query
                </button>
              </div>
            </div>
            <div ref={editorHost} className="mt-3 overflow-hidden rounded-xl border border-line bg-bg" />
          </div>

          {pendingConfirm && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 text-amber-500" size={18} />
                <div className="min-w-0 flex-1">
                  <p className="font-bold">Confirm destructive operation</p>
                  <p className="mt-1 text-xs text-muted">
                    Estimated affected rows: {pendingConfirm.affectedRows ?? 'unknown'}
                  </p>
                  <code className="mt-2 block overflow-x-auto rounded bg-surface p-2 text-xs">
                    {pendingConfirm.sql}
                  </code>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      className="btn bg-rose-600 text-white"
                      onClick={() => void runSql(pendingConfirm.sql, true)}
                    >
                      Confirm & Execute
                    </button>
                    <button type="button" className="btn-ghost" onClick={() => setPendingConfirm(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {(status || error) && (
            <div className={`rounded-lg border px-3 py-2 text-xs ${error ? 'border-red-500/40 text-red-500' : 'border-line text-muted'}`}>
              {error || status}
            </div>
          )}

          <div className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <div className="text-sm font-bold">Query Results</div>
              <div className="flex gap-2">
                <button type="button" className="btn-ghost py-1 text-xs" onClick={exportCsv} disabled={!result}>
                  <Download size={13} /> CSV
                </button>
                <button type="button" className="btn-ghost py-1 text-xs" onClick={exportExcel} disabled={!result}>
                  <Download size={13} /> Excel
                </button>
              </div>
            </div>
            <div className="max-h-[420px] overflow-auto">
              {result ? (
                <table className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 bg-surface">
                    <tr>
                      {result.columns.map(column => (
                        <th key={column} className="border-b border-line px-3 py-2 text-left">{column}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row, index) => (
                      <tr key={index} className="border-b border-line/60">
                        {result.columns.map(column => (
                          <td key={column} className="whitespace-nowrap px-3 py-2">
                            {row[column] === null || row[column] === undefined ? '' : String(row[column])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="p-4 text-xs text-muted">Run a query to view results.</p>
              )}
            </div>
          </div>

          <div className="card p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold">Query History</p>
              <button
                type="button"
                className="btn-ghost py-1 text-xs"
                onClick={() => {
                  setHistory([])
                  localStorage.removeItem(HISTORY_KEY)
                }}
              >
                <RotateCcw size={13} /> Clear History
              </button>
            </div>
            <div className="mt-3 space-y-2">
              {history.slice(0, 12).map(entry => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => replaceEditorText(entry.sql)}
                  className="block w-full truncate rounded-lg border border-line px-3 py-2 text-left font-mono text-xs"
                >
                  {entry.sql}
                </button>
              ))}
              {!history.length && <p className="text-xs text-muted">No queries yet.</p>}
            </div>
          </div>

          <div className="card p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold">Saved Queries</p>
              {savedQueries.length > 0 && (
                <button
                  type="button"
                  className="btn-ghost py-1 text-xs"
                  onClick={() => {
                    setSavedQueries([])
                    localStorage.removeItem(SAVED_QUERIES_KEY)
                  }}
                >
                  <Trash2 size={13} /> Clear Saved
                </button>
              )}
            </div>
            <div className="mt-3 space-y-2">
              {savedQueries.map(entry => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => replaceEditorText(entry.sql)}
                  className="block w-full truncate rounded-lg border border-line px-3 py-2 text-left font-mono text-xs"
                >
                  {entry.name}: {entry.sql}
                </button>
              ))}
              {!savedQueries.length && <p className="text-xs text-muted">No saved queries yet.</p>}
            </div>
          </div>
        </section>
      </div>
    </main>
  )
}
