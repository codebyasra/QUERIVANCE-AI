import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, LayoutGrid, Plus, Save, Trash2 } from 'lucide-react'
import Papa from 'papaparse'
import { ChartRenderer } from '../../components/common/ChartRenderer'
import { useWorkspace } from '../../context/WorkspaceContext'
import { aggregateChartData } from '../../services/data-processing/analytics'
import { triggerDownload } from '../../services/data-processing/parse'
import { AggregationType, ChartConfig, ChartType } from '../../types/workspace'

const chartTypes: { id: ChartType; label: string }[] = [
  { id: 'bar', label: 'Bar' },
  { id: 'line', label: 'Line' },
  { id: 'area', label: 'Area' },
  { id: 'pie', label: 'Pie' },
  { id: 'donut', label: 'Donut' },
  { id: 'scatter', label: 'Scatter' },
]

export default function Visualizations() {
  const navigate = useNavigate()
  const { datasets, activeDataset, charts, saveChart, deleteChart, addWidget, profile } =
    useWorkspace()

  const [editingId, setEditingId] = useState<string | undefined>(undefined)
  const [datasetId, setDatasetId] = useState(activeDataset?.id ?? datasets[0]?.id ?? '')
  const ds = datasets.find(d => d.id === datasetId) ?? datasets[0]

  const numericCols = useMemo(
    () => (ds ? ds.columns.filter(c => ds.rows.some(r => typeof r[c] === 'number')) : []),
    [ds]
  )
  const catCols = useMemo(
    () => (ds ? ds.columns.filter(c => !numericCols.includes(c)) : []),
    [ds, numericCols]
  )

  const [title, setTitle] = useState('Custom Chart')
  const [chartType, setChartType] = useState<ChartType>(profile.defaultChartType ?? 'bar')
  const [xKey, setXKey] = useState(catCols[0] ?? ds?.columns[0] ?? '')
  const [yKey, setYKey] = useState(numericCols[0] ?? ds?.columns[1] ?? ds?.columns[0] ?? '')
  const [aggregation, setAggregation] = useState<AggregationType>('sum')
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc' | 'none'>('desc')
  const [topN, setTopN] = useState<number>(10)
  const [showGrid, setShowGrid] = useState(true)
  const [showLegend, setShowLegend] = useState(true)

  useEffect(() => {
    if (!ds) return
    if (!ds.columns.includes(xKey)) setXKey(catCols[0] ?? ds.columns[0] ?? '')
    if (!ds.columns.includes(yKey)) setYKey(numericCols[0] ?? ds.columns[0] ?? '')
  }, [ds, catCols, numericCols, xKey, yKey])

  const draftConfig: ChartConfig = {
    id: editingId ?? 'preview',
    title: title || `${yKey} by ${xKey}`,
    datasetId: ds?.id ?? '',
    chartType,
    xKey,
    yKey,
    aggregation,
    sortOrder,
    topN,
    showGrid,
    showLegend,
    createdAt: '',
  }

  const handleLoadChart = (c: ChartConfig) => {
    setEditingId(c.id)
    setDatasetId(c.datasetId)
    setTitle(c.title)
    setChartType(c.chartType)
    setXKey(c.xKey)
    setYKey(c.yKey)
    setAggregation(c.aggregation)
    setSortOrder(c.sortOrder ?? 'desc')
    setTopN(c.topN ?? 10)
    setShowGrid(c.showGrid !== false)
    setShowLegend(c.showLegend !== false)
  }

  const handleResetBuilder = () => {
    setEditingId(undefined)
    setTitle(`${yKey} by ${xKey}`)
  }

  const handleSave = () => {
    const saved = saveChart({
      id: editingId,
      title: title.trim() || `${yKey} by ${xKey}`,
      datasetId: ds?.id ?? '',
      chartType,
      xKey,
      yKey,
      aggregation,
      sortOrder,
      topN,
      showGrid,
      showLegend,
    })
    setEditingId(saved.id)
  }

  const handlePinToWorkspace = () => {
    const saved = saveChart({
      id: editingId,
      title: title.trim() || `${yKey} by ${xKey}`,
      datasetId: ds?.id ?? '',
      chartType,
      xKey,
      yKey,
      aggregation,
      sortOrder,
      topN,
      showGrid,
      showLegend,
    })
    addWidget({
      kind: 'chart',
      title: saved.title,
      chartId: saved.id,
      layout: { i: '', x: 0, y: 99, w: 6, h: 4, minW: 4, minH: 3 },
    })
    navigate('/app/workspace')
  }

  const handleExportData = () => {
    const data = aggregateChartData(ds, draftConfig)
    const csv = Papa.unparse(data)
    triggerDownload(`${draftConfig.title.replace(/\s+/g, '_')}.csv`, csv, 'text/csv;charset=utf-8')
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Visualizations</h1>
          <p className="mt-1 text-sm text-muted">
            Build bar, line, area, pie, donut, and scatter charts from any dataset and pin them to your workspace.
          </p>
        </div>
        <button onClick={handleResetBuilder} className="btn-ghost">
          <Plus size={15} /> New Chart
        </button>
      </div>

      {/* Studio */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="card min-w-0 space-y-4 p-4 sm:p-5 lg:col-span-4">
          <h2 className="font-bold">{editingId ? 'Edit Chart' : 'Chart Builder'}</h2>

          <div>
            <label className="text-xs font-semibold text-muted">Chart Title</label>
            <input
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="input mt-1"
              placeholder="e.g. Revenue by Region"
            />
          </div>

          <div>
            <label className="text-xs font-semibold text-muted">Dataset</label>
            <select
              value={datasetId}
              onChange={e => setDatasetId(e.target.value)}
              className="input mt-1"
            >
              {datasets.map(d => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-muted">Chart Type</label>
            <div className="mt-1 grid grid-cols-3 gap-1.5">
              {chartTypes.map(ct => (
                <button
                  key={ct.id}
                  type="button"
                  onClick={() => setChartType(ct.id)}
                  className={`rounded-xl border py-1.5 text-xs font-semibold transition ${
                    chartType === ct.id
                      ? 'border-brand bg-gradient-to-r from-indigo-600 to-cyan-500 text-white shadow-xs'
                      : 'border-line bg-surface hover:border-brand'
                  }`}
                >
                  {ct.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-muted">
                {chartType === 'scatter' ? 'X Numeric' : 'Category (X)'}
              </label>
              <select
                value={xKey}
                onChange={e => setXKey(e.target.value)}
                className="input mt-1"
              >
                {(ds?.columns ?? []).map(c => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">
                {chartType === 'scatter' ? 'Y Numeric' : 'Value (Y)'}
              </label>
              <select
                value={yKey}
                onChange={e => setYKey(e.target.value)}
                className="input mt-1"
              >
                {(ds?.columns ?? []).map(c => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {chartType !== 'scatter' && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div>
                <label className="text-xs font-semibold text-muted">Aggregation</label>
                <select
                  value={aggregation}
                  onChange={e => setAggregation(e.target.value as AggregationType)}
                  className="input mt-1"
                >
                  <option value="sum">Sum</option>
                  <option value="avg">Avg</option>
                  <option value="count">Count</option>
                  <option value="min">Min</option>
                  <option value="max">Max</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-muted">Sort</label>
                <select
                  value={sortOrder}
                  onChange={e => setSortOrder(e.target.value as 'desc' | 'asc' | 'none')}
                  className="input mt-1"
                >
                  <option value="desc">High → Low</option>
                  <option value="asc">Low → High</option>
                  <option value="none">Natural</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-muted">Top N</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={topN}
                  onChange={e => setTopN(Math.max(1, Number(e.target.value) || 10))}
                  className="input mt-1"
                />
              </div>
            </div>
          )}

          <div className="flex items-center gap-4 text-xs font-medium">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={showGrid}
                onChange={e => setShowGrid(e.target.checked)}
              />
              Show grid
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={showLegend}
                onChange={e => setShowLegend(e.target.checked)}
              />
              Show legend
            </label>
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            <button onClick={handleSave} className="btn-primary flex-1">
              <Save size={15} /> {editingId ? 'Update' : 'Save Chart'}
            </button>
            <button onClick={handlePinToWorkspace} className="btn-soft flex-1">
              <LayoutGrid size={15} /> Pin to Workspace
            </button>
          </div>
        </div>

        {/* Live Preview */}
        <div className="card flex min-w-0 flex-col p-4 sm:p-5 lg:col-span-8">
          <div className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold">{draftConfig.title}</h2>
              <p className="text-xs text-muted">
                {ds?.name} · {chartType.toUpperCase()} · {aggregation.toUpperCase()}({yKey}) by {xKey}
              </p>
            </div>
            <button onClick={handleExportData} className="btn-ghost py-1.5 text-xs">
              <Download size={14} /> Export Chart CSV
            </button>
          </div>
          <div className="relative min-h-[340px] flex-1">
            <div className="absolute inset-0">
              <ChartRenderer config={draftConfig} dataset={ds} height="100%" />
            </div>
          </div>
        </div>
      </div>

      {/* Saved Charts Gallery */}
      <div>
        <h2 className="mb-3 text-lg font-bold">Saved Charts ({charts.length})</h2>
        <div
          className={`grid gap-4 ${
            charts.length === 1
              ? 'grid-cols-1'
              : charts.length === 2
                ? 'sm:grid-cols-2'
                : charts.length % 4 === 0
                  ? 'sm:grid-cols-2 lg:grid-cols-4'
                  : 'sm:grid-cols-2 lg:grid-cols-3'
          }`}
        >
          {charts.map((c, idx) => {
            const chartDs = datasets.find(d => d.id === c.datasetId)
            const isLast = idx === charts.length - 1
            const spanClass =
              charts.length > 4 && charts.length % 4 !== 0 && isLast
                ? charts.length % 3 === 1
                  ? 'lg:col-span-3'
                  : charts.length % 3 === 2
                    ? 'lg:col-span-2'
                    : ''
                : ''
            return (
              <div key={c.id} className={`card flex min-w-0 flex-col justify-between p-4 ${spanClass}`}>
                <div>
                  <div className="mb-1.5 flex items-start justify-between gap-2">
                    <button
                      onClick={() => handleLoadChart(c)}
                      title={c.title}
                      className="min-w-0 truncate text-left font-bold hover:text-brand"
                    >
                      {c.title}
                    </button>
                    <button
                      onClick={() => deleteChart(c.id)}
                      aria-label={`Delete ${c.title}`}
                      className="shrink-0 rounded p-1 text-muted hover:bg-elev hover:text-red-600"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <p className="mb-3 truncate text-xs text-muted">
                    {chartDs?.name ?? 'Unknown dataset'} · {c.chartType.toUpperCase()}
                  </p>
                  <ChartRenderer config={c} dataset={chartDs} height={175} />
                </div>
                <div className="mt-3 flex gap-2 border-t border-line pt-3">
                  <button
                    onClick={() => handleLoadChart(c)}
                    className="btn-ghost flex-1 justify-center py-1.5 text-xs"
                  >
                    Edit
                  </button>
                  <button
                    onClick={() => {
                      addWidget({
                        kind: 'chart',
                        title: c.title,
                        chartId: c.id,
                        layout: { i: '', x: 0, y: 99, w: 6, h: 4, minW: 4, minH: 3 },
                      })
                      navigate('/app/workspace')
                    }}
                    className="btn-ghost flex-1 justify-center py-1.5 text-xs"
                  >
                    Pin
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
