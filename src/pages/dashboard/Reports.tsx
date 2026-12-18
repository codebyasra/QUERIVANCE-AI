import { useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Download,
  FileText,
  Plus,
  Printer,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { ChartRenderer } from '../../components/common/ChartRenderer'
import { useWorkspace } from '../../context/WorkspaceContext'
import { triggerDownload } from '../../services/data-processing/parse'
import { buildQualityWatchlist, DATA_UNAVAILABLE, RiskLevel } from '../../services/data-processing/qualityWatchlist'
import { ChartConfig, Dataset, ReportDraft, ReportSection } from '../../types/workspace'

const RISK_STYLE: Record<RiskLevel, string> = {
  High: 'bg-red-500/15 text-red-500',
  Medium: 'bg-amber-500/15 text-amber-500',
  Unknown: 'bg-elev text-muted',
}

function QualityWatchlist({ compact = false }: { compact?: boolean }) {
  const { datasets, documents } = useWorkspace()
  const wl = buildQualityWatchlist(datasets, documents)

  const chartDataset: Dataset = {
    id: 'ds-watchlist',
    name: 'Quality Watchlist',
    columns: ['Indicator', 'Rate_Pct'],
    rows: wl.chartRows,
    uploadedAt: '',
  }
  const chartConfig: ChartConfig = {
    id: 'chart-watchlist',
    title: 'Quality indicators',
    datasetId: 'ds-watchlist',
    chartType: 'bar',
    xKey: 'Indicator',
    yKey: 'Rate_Pct',
    aggregation: 'sum',
    sortOrder: 'none',
    showGrid: true,
    showLegend: false,
    createdAt: '',
  }

  if (compact) {
    return (
      <div className="space-y-3">
        <div className="rounded-lg bg-surface p-3">
          <p className="mb-1 text-xs text-muted">Issue rate (%) · returns ÷ units sold vs. late share (100 − on-time %)</p>
          <ChartRenderer config={chartConfig} dataset={chartDataset} height={150} />
        </div>
        {wl.rows.map((r, idx) => (
          <div key={r.area} className="space-y-1.5 rounded-lg bg-surface p-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold">{r.area}</p>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${RISK_STYLE[r.risk]}`}>
                {r.risk === 'Unknown' ? DATA_UNAVAILABLE : r.risk}
              </span>
            </div>
            <p>
              <span className="text-muted">Issue: </span>
              {r.issue}
            </p>
            <p className={wl.insights[idx]?.text === DATA_UNAVAILABLE ? 'text-muted' : 'text-brand'}>
              {wl.insights[idx]?.text}
            </p>
            <p>
              <span className="text-muted">Action: </span>
              {r.action}
            </p>
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="grid items-stretch gap-3 sm:grid-cols-2">
        <div className="rounded-lg bg-surface p-3">
          <p className="mb-1 text-xs text-muted">
            Issue rate (%) · returns ÷ units sold vs. late share (100 − on-time %)
          </p>
          <ChartRenderer config={chartConfig} dataset={chartDataset} height={150} />
        </div>

        <div className="flex flex-col gap-3">
          {wl.insights.map(i => (
            <div key={i.title} className="flex flex-1 flex-col justify-center rounded-lg bg-surface p-3">
              <p className="text-xs font-semibold">{i.title}</p>
              <p className={`mt-1 text-xs ${i.text === DATA_UNAVAILABLE ? 'text-muted' : 'text-brand'}`}>{i.text}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="text-muted">
            <tr className="border-b border-line">
              <th className="px-3 py-2 font-semibold">Area</th>
              <th className="px-3 py-2 font-semibold">Issue</th>
              <th className="px-3 py-2 font-semibold">Risk Status</th>
              <th className="px-3 py-2 font-semibold">Recommended Action</th>
            </tr>
          </thead>
          <tbody>
            {wl.rows.map(r => (
              <tr key={r.area} className="border-b border-line last:border-0">
                <td className="px-3 py-2 font-semibold">{r.area}</td>
                <td className="px-3 py-2">{r.issue}</td>
                <td className="px-3 py-2">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${RISK_STYLE[r.risk]}`}>
                    {r.risk === 'Unknown' ? DATA_UNAVAILABLE : r.risk}
                  </span>
                </td>
                <td className="px-3 py-2">{r.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default function Reports() {
  const {
    datasets,
    documents,
    activeDataset,
    charts,
    insights,
    reports,
    saveReport,
    createReport,
    deleteReport,
  } = useWorkspace()

  const [selectedId, setSelectedId] = useState(reports[0]?.id ?? '')
  const current = reports.find(r => r.id === selectedId) ?? reports[0]
  const [draft, setDraft] = useState<ReportDraft | null>(current ?? null)

  const selectReport = (rep: ReportDraft) => {
    setSelectedId(rep.id)
    setDraft(rep)
  }

  const watchSec = draft?.sections.find(sec => sec.kind === 'watchlist')

  const updateDraft = (patch: Partial<ReportDraft>) => {
    if (!draft) return
    setDraft({ ...draft, ...patch })
  }

  const addSection = (section: ReportSection) => {
    if (!draft) return
    setDraft({ ...draft, sections: [...draft.sections, section] })
  }

  const removeSection = (secId: string) => {
    if (!draft) return
    setDraft({ ...draft, sections: draft.sections.filter(s => s.id !== secId) })
  }

  const moveSection = (idx: number, dir: -1 | 1) => {
    if (!draft) return
    const nextIdx = idx + dir
    if (nextIdx < 0 || nextIdx >= draft.sections.length) return
    const copy = draft.sections.slice()
    const [item] = copy.splice(idx, 1)
    copy.splice(nextIdx, 0, item)
    setDraft({ ...draft, sections: copy })
  }

  const autoDraftSummary = () => {
    if (!draft) return
    const pinned = insights.filter(i => i.pinned)
    const highlights = (pinned.length ? pinned : insights.slice(0, 3))
      .map(i => `• ${i.title}: ${i.evidence} (${i.recommendation})`)
      .join('\n')

    const summaryBody = `Analyzed ${datasets.length} dataset(s) with primary focus on ${
      activeDataset?.name ?? 'workspace metrics'
    } (${activeDataset?.rows.length ?? 0} rows).\n\nKey Verified Findings:\n${
      highlights || '• No anomalies detected in current dataset.'
    }`

    const existingIdx = draft.sections.findIndex(s => s.kind === 'summary')
    if (existingIdx >= 0) {
      const nextSections = draft.sections.map((s, idx) =>
        idx === existingIdx ? { ...s, body: summaryBody } : s
      )
      setDraft({ ...draft, sections: nextSections })
    } else {
      addSection({
        id: `sec-${Date.now()}`,
        kind: 'summary',
        title: 'Executive Summary',
        body: summaryBody,
      })
    }
  }

  const exportMarkdown = () => {
    if (!draft) return
    const lines = [
      `# ${draft.title}`,
      `_${draft.subtitle}_`,
      `Author: ${draft.author} | Updated: ${new Date(draft.updatedAt).toLocaleDateString()}`,
      '',
    ]
    for (const sec of draft.sections) {
      lines.push(`## ${sec.title}`)
      if (sec.body) lines.push(sec.body)
      if (sec.chartId) {
        const ch = charts.find(c => c.id === sec.chartId)
        if (ch) lines.push(`[Embedded Chart: ${ch.title} (${ch.chartType.toUpperCase()})]`)
      }
      if (sec.kind === 'watchlist') {
        const wl = buildQualityWatchlist(datasets, documents)
        for (const i of wl.insights) lines.push(`- **${i.title}:** ${i.text}`)
        lines.push('', '| Area | Issue | Risk Status | Recommended Action |', '|---|---|---|---|')
        for (const r of wl.rows) {
          lines.push(`| ${r.area} | ${r.issue} | ${r.risk === 'Unknown' ? DATA_UNAVAILABLE : r.risk} | ${r.action} |`)
        }
      }
      if (sec.insightId) {
        const ins = insights.find(i => i.id === sec.insightId)
        if (ins) {
          lines.push(`- **Finding:** ${ins.summary}`)
          lines.push(`- **Evidence:** ${ins.evidence}`)
          lines.push(`- **Recommendation:** ${ins.recommendation}`)
        }
      }
      lines.push('')
    }
    triggerDownload(
      `${draft.title.replace(/\s+/g, '_')}.md`,
      lines.join('\n'),
      'text/markdown;charset=utf-8'
    )
  }

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Reports</h1>
          <p className="mt-1 text-sm text-muted">
            Compose executive reports with charts and verified insights, then export to PDF or Markdown.
          </p>
        </div>

        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <button
            onClick={() => {
              const created = createReport(`Executive Report ${reports.length + 1}`)
              selectReport(created)
            }}
            className="btn-ghost w-full px-3 text-xs sm:w-auto sm:px-4 sm:text-sm"
          >
            <Plus size={15} /> New Report
          </button>
          {draft && (
            <>
              <button onClick={autoDraftSummary} className="btn-ghost w-full px-3 text-xs sm:w-auto sm:px-4 sm:text-sm">
                <Sparkles size={15} /> Auto-Draft
              </button>
              <button onClick={() => saveReport(draft)} className="btn-ghost w-full px-3 text-xs sm:w-auto sm:px-4 sm:text-sm">
                <Save size={15} /> Save
              </button>
              <button onClick={exportMarkdown} className="btn-ghost w-full px-3 text-xs sm:w-auto sm:px-4 sm:text-sm">
                <Download size={15} /> Markdown
              </button>
              <button onClick={() => window.print()} className="btn-primary col-span-2 w-full sm:col-span-1 sm:w-auto">
                <Printer size={15} /> Export PDF
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Saved Drafts & Add Blocks */}
        <div className="no-print min-w-0 space-y-4 lg:col-span-4">
          <div className="card space-y-2 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-muted">
              Saved Reports ({reports.length})
            </p>
            {reports.map(r => (
              <div
                key={r.id}
                className={`flex items-center justify-between rounded-lg border p-3 transition ${
                  draft?.id === r.id ? 'border-brand bg-elev' : 'border-line hover:border-brand/50'
                }`}
              >
                <button
                  onClick={() => selectReport(r)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-sm font-semibold">{r.title}</p>
                  <p className="text-xs text-muted">{r.sections.length} section(s)</p>
                </button>
                {reports.length > 1 && (
                  <button
                    onClick={() => {
                      deleteReport(r.id)
                      const next = reports.find(x => x.id !== r.id) ?? null
                      setDraft(next)
                    }}
                    className="rounded p-1 text-muted hover:text-red-600"
                    aria-label={`Delete ${r.title}`}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>

          {draft && (
            <div className="card space-y-3 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-muted">
                Append Content
              </p>
              <button
                onClick={() =>
                  addSection({
                    id: `sec-${Date.now()}`,
                    kind: 'note',
                    title: 'Key Takeaways',
                    body: 'Add commentary or strategic decisions here.',
                  })
                }
                className="btn-ghost w-full justify-start text-xs"
              >
                <FileText size={14} /> + Narrative Section
              </button>

              {charts.length > 0 && (
                <div>
                  <label className="text-xs font-semibold text-muted">Attach Saved Chart</label>
                  <select
                    defaultValue=""
                    onChange={e => {
                      const ch = charts.find(c => c.id === e.target.value)
                      if (!ch) return
                      addSection({
                        id: `sec-${Date.now()}`,
                        kind: 'chart',
                        title: ch.title,
                        chartId: ch.id,
                      })
                      e.target.value = ''
                    }}
                    className="input mt-1 text-xs"
                  >
                    <option value="">Choose a chart to append…</option>
                    {charts.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {insights.length > 0 && (
                <div>
                  <label className="text-xs font-semibold text-muted">Attach Verified Insight</label>
                  <select
                    defaultValue=""
                    onChange={e => {
                      const ins = insights.find(i => i.id === e.target.value)
                      if (!ins) return
                      addSection({
                        id: `sec-${Date.now()}`,
                        kind: 'insight',
                        title: ins.title,
                        insightId: ins.id,
                      })
                      e.target.value = ''
                    }}
                    className="input mt-1 text-xs"
                  >
                    <option value="">Choose an insight to append…</option>
                    {insights.map(i => (
                      <option key={i.id} value={i.id}>
                        {i.pinned ? '★ ' : ''}
                        {i.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {watchSec && (
            <div className="card hidden space-y-3 p-4 lg:block">
              <div className="flex items-center justify-between gap-2">
                <p className="text-base font-bold">{watchSec.title}</p>
                <button
                  onClick={() => removeSection(watchSec.id)}
                  className="rounded p-1 text-muted hover:text-red-600"
                  aria-label="Remove section"
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <QualityWatchlist compact />
            </div>
          )}
        </div>

        {/* Report Document Canvas */}
        <div className="min-w-0 lg:col-span-8">
          {draft ? (
            <div className="card print-report space-y-6 p-4 sm:p-8">
              <div className="border-b border-line pb-5">
                <input
                  value={draft.title}
                  onChange={e => updateDraft({ title: e.target.value })}
                  className="w-full bg-transparent text-2xl font-extrabold outline-none focus:underline sm:text-3xl"
                />
                <input
                  value={draft.subtitle}
                  onChange={e => updateDraft({ subtitle: e.target.value })}
                  className="mt-1 w-full bg-transparent text-sm text-muted outline-none focus:underline"
                />
                <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted">
                  <span>
                    Author:{' '}
                    <input
                      value={draft.author}
                      onChange={e => updateDraft({ author: e.target.value })}
                      className="bg-transparent font-semibold text-ink outline-none"
                    />
                  </span>
                  <span>Date: {new Date().toLocaleDateString()}</span>
                </div>
              </div>

              <div className="space-y-6">
                {draft.sections.map((sec, idx) => {
                  const chart = sec.chartId ? charts.find(c => c.id === sec.chartId) : undefined
                  const chartDs = chart
                    ? datasets.find(d => d.id === chart.datasetId)
                    : undefined
                  const ins = sec.insightId
                    ? insights.find(i => i.id === sec.insightId)
                    : undefined

                  return (
                    <div
                      key={sec.id}
                      className={`rounded-xl border border-line bg-elev/40 p-3.5 sm:p-4 ${
                        sec.kind === 'watchlist' ? 'lg:hidden print:!block' : ''
                      }`}
                    >
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <input
                          value={sec.title}
                          onChange={e =>
                            setDraft({
                              ...draft,
                              sections: draft.sections.map(s =>
                                s.id === sec.id ? { ...s, title: e.target.value } : s
                              ),
                            })
                          }
                          className="w-full bg-transparent text-base font-bold outline-none"
                        />
                        <div className="no-print flex items-center gap-1">
                          <button
                            onClick={() => moveSection(idx, -1)}
                            disabled={idx === 0}
                            className="rounded p-1 text-muted hover:bg-elev disabled:opacity-40"
                            aria-label="Move up"
                          >
                            <ArrowUp size={14} />
                          </button>
                          <button
                            onClick={() => moveSection(idx, 1)}
                            disabled={idx === draft.sections.length - 1}
                            className="rounded p-1 text-muted hover:bg-elev disabled:opacity-40"
                            aria-label="Move down"
                          >
                            <ArrowDown size={14} />
                          </button>
                          <button
                            onClick={() => removeSection(sec.id)}
                            className="rounded p-1 text-muted hover:text-red-600"
                            aria-label="Remove section"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      {(sec.kind === 'summary' || sec.kind === 'note') && (
                        <textarea
                          rows={4}
                          value={sec.body ?? ''}
                          onChange={e =>
                            setDraft({
                              ...draft,
                              sections: draft.sections.map(s =>
                                s.id === sec.id ? { ...s, body: e.target.value } : s
                              ),
                            })
                          }
                          className="w-full resize-y rounded-lg border border-line bg-surface p-3 text-sm leading-relaxed outline-none focus:border-brand"
                        />
                      )}

                      {sec.kind === 'chart' && chart && (
                        <div className="rounded-lg bg-surface p-3">
                          <ChartRenderer config={chart} dataset={chartDs} height={240} />
                        </div>
                      )}

                      {sec.kind === 'watchlist' && <QualityWatchlist />}

                      {sec.kind === 'insight' && ins && (
                        <div className="space-y-2 rounded-lg bg-surface p-4 text-sm">
                          <p className="font-medium">{ins.summary}</p>
                          <p className="text-xs text-muted">
                            <strong>Evidence:</strong> {ins.evidence}
                          </p>
                          <p className="text-xs text-brand">
                            <strong>Recommendation:</strong> {ins.recommendation}
                          </p>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className="card p-10 text-center text-muted">
              Select or create a report draft to begin.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
