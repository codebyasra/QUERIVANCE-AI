import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { aggregateChartData, formatNumber } from '../../services/data-processing/analytics'
import { ChartConfig, Dataset } from '../../types/workspace'

const PALETTE = ['#6366F1', '#06B6D4', '#10B981', '#A855F7', '#F59E0B', '#EC4899', '#3B82F6']

export function ChartRenderer({
  config,
  dataset,
  height = 280,
}: {
  config: ChartConfig
  dataset: Dataset | undefined
  height?: number | string
}) {
  const data = config.data ?? aggregateChartData(dataset, config)

  if (!dataset || !data.length) {
    return (
      <div
        className="flex items-center justify-center rounded-xl border border-dashed border-line p-4 text-center text-sm text-muted"
        style={{ height }}
      >
        No plottable data for {config.xKey} / {config.yKey}
      </div>
    )
  }

  const tooltipStyle = {
    backgroundColor: 'var(--surface)',
    border: '1px solid var(--border)',
    borderRadius: '0.75rem',
    color: 'var(--text)',
    fontSize: '12px',
    boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.22)',
  }

  const tooltipItemStyle = { color: 'var(--text)', fontWeight: 600 }
  const tooltipLabelStyle = { color: 'var(--muted)', fontWeight: 600, marginBottom: '2px' }
  const legendStyle = { fontSize: '12px', color: 'var(--muted)' }

  const gradId = `grad-${config.id.replace(/[^a-zA-Z0-9_-]/g, '')}`

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer width="100%" height="100%">
        {config.chartType === 'bar' ? (
          <BarChart data={data} margin={{ top: 8, right: 8, left: -6, bottom: 4 }}>
            {config.showGrid !== false && <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />}
            <XAxis dataKey="name" stroke="var(--muted)" tick={{ fontSize: 11, fill: 'var(--muted)' }} />
            <YAxis width={48} stroke="var(--muted)" tick={{ fontSize: 11, fill: 'var(--muted)' }} tickFormatter={formatNumber} />
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              labelStyle={tooltipLabelStyle}
              formatter={(v: number) => formatNumber(v)}
            />
            {config.showLegend && <Legend wrapperStyle={legendStyle} />}
            <Bar dataKey="value" name={config.yKey} radius={[8, 8, 0, 0]}>
              {data.map((_, idx) => (
                <Cell key={idx} fill={PALETTE[idx % PALETTE.length]} />
              ))}
            </Bar>
          </BarChart>
        ) : config.chartType === 'line' ? (
          <LineChart data={data} margin={{ top: 8, right: 8, left: -6, bottom: 4 }}>
            {config.showGrid !== false && <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />}
            <XAxis dataKey="name" stroke="var(--muted)" tick={{ fontSize: 11, fill: 'var(--muted)' }} />
            <YAxis width={48} stroke="var(--muted)" tick={{ fontSize: 11, fill: 'var(--muted)' }} tickFormatter={formatNumber} />
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              labelStyle={tooltipLabelStyle}
              formatter={(v: number) => formatNumber(v)}
            />
            {config.showLegend && <Legend wrapperStyle={legendStyle} />}
            <Line
              type="monotone"
              dataKey="value"
              name={config.yKey}
              stroke="var(--primary)"
              strokeWidth={3}
              dot={{ r: 4, fill: 'var(--accent)', strokeWidth: 2, stroke: 'var(--surface)' }}
              activeDot={{ r: 6 }}
            />
          </LineChart>
        ) : config.chartType === 'area' ? (
          <AreaChart data={data} margin={{ top: 8, right: 8, left: -6, bottom: 4 }}>
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--primary)" stopOpacity={0.36} />
                <stop offset="95%" stopColor="var(--accent)" stopOpacity={0.04} />
              </linearGradient>
            </defs>
            {config.showGrid !== false && <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />}
            <XAxis dataKey="name" stroke="var(--muted)" tick={{ fontSize: 11, fill: 'var(--muted)' }} />
            <YAxis width={48} stroke="var(--muted)" tick={{ fontSize: 11, fill: 'var(--muted)' }} tickFormatter={formatNumber} />
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              labelStyle={tooltipLabelStyle}
              formatter={(v: number) => formatNumber(v)}
            />
            {config.showLegend && <Legend wrapperStyle={legendStyle} />}
            <Area
              type="monotone"
              dataKey="value"
              name={config.yKey}
              stroke="var(--primary)"
              strokeWidth={2.5}
              fill={`url(#${gradId})`}
            />
          </AreaChart>
        ) : config.chartType === 'scatter' ? (
          <ScatterChart margin={{ top: 8, right: 8, left: -6, bottom: 4 }}>
            {config.showGrid !== false && <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />}
            <XAxis type="number" dataKey="x" name={config.xKey} stroke="var(--muted)" tick={{ fontSize: 11, fill: 'var(--muted)' }} />
            <YAxis width={48} type="number" dataKey="y" name={config.yKey} stroke="var(--muted)" tick={{ fontSize: 11, fill: 'var(--muted)' }} />
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              labelStyle={tooltipLabelStyle}
              cursor={{ strokeDasharray: '3 3' }}
            />
            <Scatter name={`${config.xKey} vs ${config.yKey}`} data={data} fill="var(--accent)" />
          </ScatterChart>
        ) : (
          <PieChart>
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              labelStyle={tooltipLabelStyle}
              formatter={(v: number) => formatNumber(v)}
            />
            {config.showLegend !== false && <Legend wrapperStyle={legendStyle} />}
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={config.chartType === 'donut' ? '56%' : 0}
              outerRadius="78%"
              paddingAngle={config.chartType === 'donut' ? 3 : 0}
              stroke="var(--surface)"
              strokeWidth={2}
            >
              {data.map((_, idx) => (
                <Cell key={idx} fill={PALETTE[idx % PALETTE.length]} />
              ))}
            </Pie>
          </PieChart>
        )}
      </ResponsiveContainer>
    </div>
  )
}
