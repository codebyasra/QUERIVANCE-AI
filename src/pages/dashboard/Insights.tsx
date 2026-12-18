import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  FileBarChart,
  Lightbulb,
  RotateCcw,
  Target,
  TrendingUp,
  X,
} from 'lucide-react'
import { DemoBadge } from '../../components/common/ui'
import { useWorkspace } from '../../context/WorkspaceContext'
import { InsightCategory, InsightSeverity } from '../../types/workspace'

const categories: ('All' | InsightCategory)[] = [
  'All',
  'Anomaly',
  'Trend',
  'Data Quality',
  'Correlation',
]

export default function Insights() {
  const navigate = useNavigate()
  const {
    datasets,
    insights,
    dismissedInsightIds,
    pinnedInsightIds,
    togglePinInsight,
    dismissInsight,
    restoreInsights,
  } = useWorkspace()

  const [datasetFilter, setDatasetFilter] = useState<string>('all')
  const [catFilter, setCatFilter] = useState<'All' | InsightCategory>('All')
  const [sevFilter, setSevFilter] = useState<'all' | InsightSeverity>('all')

  const filtered = useMemo(() => {
    return insights.filter(i => {
      if (datasetFilter !== 'all' && i.datasetId !== datasetFilter) return false
      if (catFilter !== 'All' && i.category !== catFilter) return false
      if (sevFilter !== 'all' && i.severity !== sevFilter) return false
      return true
    })
  }, [insights, datasetFilter, catFilter, sevFilter])

  const counts = useMemo(
    () => ({
      total: insights.length,
      high: insights.filter(i => i.severity === 'high').length,
      quality: insights.filter(i => i.category === 'Data Quality').length,
      trends: insights.filter(i => i.category === 'Trend' || i.category === 'Correlation').length,
    }),
    [insights]
  )

  const sevBadge = (s: InsightSeverity) => {
    if (s === 'high') {
      return 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
    }
    if (s === 'medium') {
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
    }
    return 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold">AI Insights & Recommendations</h1>
            <DemoBadge label="Statistical Engine" />
          </div>
          <p className="mt-1 text-sm text-muted">
            Every finding is computed directly from your datasets with verifiable calculations and linked next steps.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {dismissedInsightIds.length > 0 && (
            <button onClick={restoreInsights} className="btn-ghost">
              <RotateCcw size={15} /> Restore Dismissed ({dismissedInsightIds.length})
            </button>
          )}
          <button onClick={() => navigate('/app/reports')} className="btn-primary">
            <FileBarChart size={15} /> Open Reports ({pinnedInsightIds.length} pinned)
          </button>
        </div>
      </div>

      {/* Analytics Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Total Findings</p>
          <p className="mt-1 text-2xl font-extrabold">{counts.total}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">
            High-Severity Outliers
          </p>
          <p className="mt-1 text-2xl font-extrabold">{counts.high}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-brand">
            Trends & Correlations
          </p>
          <p className="mt-1 flex items-center gap-2 text-2xl font-extrabold">
            {counts.trends} <TrendingUp size={18} className="text-accent" />
          </p>
        </div>
        <div className="card p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
            Data Quality Alerts
          </p>
          <p className="mt-1 text-2xl font-extrabold">{counts.quality}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="card flex flex-wrap items-center gap-3 p-4">
        <div className="flex flex-wrap gap-1.5">
          {categories.map(c => (
            <button
              key={c}
              onClick={() => setCatFilter(c)}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                catFilter === c
                  ? 'bg-gradient-to-r from-indigo-600 to-cyan-500 text-white shadow-xs'
                  : 'bg-elev text-muted hover:text-ink'
              }`}
            >
              {c}
            </button>
          ))}
        </div>

        <div className="flex-1" />

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <select
            aria-label="Filter by dataset"
            value={datasetFilter}
            onChange={e => setDatasetFilter(e.target.value)}
            className="w-full rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-semibold outline-none focus:border-brand sm:w-auto"
          >
            <option value="all">All Datasets</option>
            {datasets.map(d => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by severity"
            value={sevFilter}
            onChange={e => setSevFilter(e.target.value as 'all' | InsightSeverity)}
            className="w-full rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-semibold outline-none focus:border-brand sm:w-auto"
          >
            <option value="all">All Severities</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="info">Info</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card p-10 text-center">
          <Lightbulb className="mx-auto mb-3 text-brand" size={32} />
          <p className="font-bold">No matching insights</p>
          <p className="mt-1 text-sm text-muted">
            Adjust filters or upload a new dataset in My Datasets to scan for trends and anomalies.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filtered.map((ins, idx) => {
            const isOddLast = filtered.length % 2 === 1 && idx === filtered.length - 1
            return (
              <div
                key={ins.id}
                className={`card flex min-w-0 flex-col justify-between p-4 transition hover:border-brand sm:p-5 ${
                  isOddLast ? 'md:col-span-2' : ''
                }`}
              >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${sevBadge(
                        ins.severity
                      )}`}
                    >
                      {ins.severity === 'high' && <AlertTriangle size={12} />}
                      {ins.severity}
                    </span>
                    <span className="rounded-full bg-elev px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                      {ins.category}
                    </span>
                    <span className="text-xs text-muted">{ins.datasetName}</span>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => togglePinInsight(ins.id)}
                      title={ins.pinned ? 'Unpin from reports' : 'Pin for reports'}
                      className={`rounded-lg p-1.5 transition ${
                        ins.pinned
                          ? 'bg-gradient-to-r from-indigo-600 to-cyan-500 text-white'
                          : 'text-muted hover:bg-elev hover:text-ink'
                      }`}
                    >
                      <Bookmark size={14} />
                    </button>
                    <button
                      onClick={() => dismissInsight(ins.id)}
                      title="Dismiss insight"
                      className="rounded-lg p-1.5 text-muted hover:bg-elev hover:text-ink"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>

                <h2 className="mt-3 text-lg font-bold">{ins.title}</h2>
                <p className="mt-1 text-sm text-muted">{ins.summary}</p>

                <div className="mt-4 rounded-xl border border-line bg-bg p-3 text-xs">
                  <p className="flex items-center gap-1.5 font-bold text-ink">
                    <Activity size={13} className="text-brand" /> Supporting Evidence
                  </p>
                  <p className="mt-1 text-muted">{ins.evidence}</p>
                </div>

                <div className="mt-3 rounded-xl bg-indigo-50/70 p-3 text-xs dark:bg-indigo-500/10">
                  <p className="flex items-center gap-1.5 font-bold text-brand">
                    <Target size={13} /> Recommended Action
                  </p>
                  <p className="mt-1 text-ink">{ins.recommendation}</p>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-xs">
                <span className="inline-flex items-center gap-1 text-muted">
                  <CheckCircle2 size={13} className="text-emerald-500" /> Computed locally from rows
                </span>
                <button
                  onClick={() => togglePinInsight(ins.id)}
                  className="btn-soft py-1 px-2.5 text-xs"
                >
                  {ins.pinned ? 'Pinned ✓' : 'Pin to Report'}
                </button>
              </div>
            </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
