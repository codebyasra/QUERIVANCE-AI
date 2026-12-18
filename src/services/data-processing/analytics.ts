import {
  AggregationType,
  ChartConfig,
  Dataset,
  DocumentItem,
  InsightItem,
  QueryResult,
  Row,
} from '../../types/workspace'
import { isEmptyValue, profile } from './parse'

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return '0'
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (Math.abs(n) >= 10_000) return `${(n / 1_000).toFixed(1)}K`
  return Number.isInteger(n) ? n.toLocaleString() : n.toFixed(2)
}

export function computeAggregation(values: number[], agg: AggregationType): number {
  if (agg === 'count') return values.length
  if (!values.length) return 0
  if (agg === 'sum') return values.reduce((a, b) => a + b, 0)
  if (agg === 'avg') return values.reduce((a, b) => a + b, 0) / values.length
  if (agg === 'min') return Math.min(...values)
  return Math.max(...values)
}

export function computeKPI(ds: Dataset | undefined, column: string, agg: AggregationType): number {
  if (!ds) return 0
  if (agg === 'count') return ds.rows.filter(r => !isEmptyValue(r[column])).length
  const nums = ds.rows
    .map(r => Number(r[column]))
    .filter(n => !Number.isNaN(n) && Number.isFinite(n))
  return computeAggregation(nums, agg)
}

export interface ChartDatum {
  name: string
  value: number
  x?: number
  y?: number
}

export function aggregateChartData(ds: Dataset | undefined, cfg: Pick<ChartConfig, 'chartType' | 'xKey' | 'yKey' | 'aggregation' | 'sortOrder' | 'topN'>): ChartDatum[] {
  if (!ds || !cfg.xKey || !cfg.yKey) return []

  if (cfg.chartType === 'scatter') {
    return ds.rows
      .map(r => ({
        name: String(r[cfg.xKey] ?? ''),
        x: Number(r[cfg.xKey]),
        y: Number(r[cfg.yKey]),
        value: Number(r[cfg.yKey]),
      }))
      .filter(d => !Number.isNaN(d.x) && !Number.isNaN(d.y))
      .slice(0, cfg.topN ?? 200)
  }

  const groups = new Map<string, number[]>()
  for (const r of ds.rows) {
    const key = isEmptyValue(r[cfg.xKey]) ? 'Unknown' : String(r[cfg.xKey])
    const num = cfg.aggregation === 'count' ? 1 : Number(r[cfg.yKey])
    if (cfg.aggregation !== 'count' && (isEmptyValue(r[cfg.yKey]) || Number.isNaN(num))) continue
    const arr = groups.get(key)
    if (arr) arr.push(num)
    else groups.set(key, [num])
  }

  let data: ChartDatum[] = Array.from(groups.entries()).map(([name, vals]) => ({
    name,
    value: Math.round(computeAggregation(vals, cfg.aggregation) * 100) / 100,
  }))

  if (cfg.sortOrder === 'desc') data.sort((a, b) => b.value - a.value)
  else if (cfg.sortOrder === 'asc') data.sort((a, b) => a.value - b.value)

  if (cfg.topN && cfg.topN > 0) data = data.slice(0, cfg.topN)
  return data
}

function findMentionedColumn(q: string, columns: string[], preferNumeric = false, numericCols: string[] = []): string | undefined {
  const ql = q.toLowerCase()
  const exact = columns.find(c => ql.includes(c.toLowerCase()) || ql.includes(c.toLowerCase().replace(/_/g, ' ')))
  if (exact) return exact
  // partial token match
  for (const c of columns) {
    const parts = c.toLowerCase().split(/[_\s-]+/).filter(p => p.length > 2)
    if (parts.some(p => ql.includes(p))) return c
  }
  return preferNumeric ? numericCols[0] : columns[0]
}

export function runLocalQuery(ds: Dataset, question: string): QueryResult {
  const q = question.trim()
  const ql = q.toLowerCase()
  const prof = profile(ds)
  const numCols = prof.cols.filter(c => c.type === 'number').map(c => c.name)
  const catCols = prof.cols.filter(c => c.type === 'text' || c.type === 'date').map(c => c.name)

  // 1. Quality / duplicates / missing check
  if (/duplicat|missing|null|quality|clean/.test(ql)) {
    const missingCols = prof.cols.filter(c => c.missing > 0)
    const rows: Row[] = missingCols.map(c => ({
      Column: c.name,
      Type: c.type,
      Missing_Count: c.missing,
      Unique_Values: c.unique,
    }))
    return {
      question: q,
      mode: 'local',
      plan: `profile("${ds.name}") -> countDuplicates() & scanNulls()`,
      answer: `${ds.name} has ${ds.rows.length} rows, ${prof.dupes} duplicate row(s), and ${prof.completeness}% overall completeness.${
        missingCols.length
          ? ` Missing values found in: ${missingCols.map(c => `${c.name} (${c.missing})`).join(', ')}.`
          : ' No missing values were detected.'
      }`,
      columns: rows.length ? ['Column', 'Type', 'Missing_Count', 'Unique_Values'] : undefined,
      rows: rows.length ? rows : undefined,
    }
  }

  // 2. Determine metric and dimension
  const metricCol = findMentionedColumn(ql, numCols.length ? numCols : ds.columns, true, numCols) ?? ds.columns[0]
  const dimCandidates = catCols.filter(c => c !== metricCol)
  const dimCol =
    dimCandidates.find(
      c => ql.includes(c.toLowerCase()) || c.toLowerCase().split(/[_\s-]+/).some(p => p.length > 2 && ql.includes(p))
    ) ?? dimCandidates[0]

  const wantsAvg = /\b(avg|average|mean)\b/.test(ql)
  const wantsMin = /\b(min|lowest|bottom|worst|smallest)\b/.test(ql)
  const wantsMax = /\b(max|highest|top|best|largest)\b/.test(ql)
  const wantsCount = /\b(count|how many)\b/.test(ql) && !/\btotal\b/.test(ql)
  const agg: AggregationType = wantsCount ? 'count' : wantsAvg ? 'avg' : wantsMin ? 'min' : wantsMax ? 'max' : 'sum'

  const topMatch = ql.match(/\b(?:top|bottom|first)\s+(\d+)\b/)
  const limit = topMatch ? Math.min(20, Number(topMatch[1])) : 10
  const sortOrder: 'asc' | 'desc' = wantsMin ? 'asc' : 'desc'

  // If dimension exists and query implies grouping ("by X", "top", "compare", "per")
  if (dimCol && (/\b(by|per|each|top|bottom|compare|breakdown|across|group)\b/.test(ql) || numCols.includes(metricCol))) {
    const effectiveAgg: AggregationType = wantsAvg ? 'avg' : wantsCount ? 'count' : 'sum'
    const grouped = aggregateChartData(ds, {
      chartType: 'bar',
      xKey: dimCol,
      yKey: metricCol,
      aggregation: effectiveAgg,
      sortOrder,
      topN: limit,
    })

    const total = grouped.reduce((s, d) => s + d.value, 0)
    const top = grouped[0]
    const rows: Row[] = grouped.map((d, idx) => ({
      Rank: idx + 1,
      [dimCol]: d.name,
      [`${effectiveAgg.toUpperCase()}(${metricCol})`]: d.value,
      Share_Pct: total > 0 ? `${((d.value / total) * 100).toFixed(1)}%` : '0%',
    }))

    const chartType = dimCol.toLowerCase().includes('month') || dimCol.toLowerCase().includes('date') ? 'area' : 'bar'

    return {
      question: q,
      mode: 'local',
      plan: `SELECT ${dimCol}, ${effectiveAgg.toUpperCase()}(${metricCol}) FROM "${ds.name}" GROUP BY ${dimCol} ORDER BY 2 ${sortOrder.toUpperCase()} LIMIT ${limit}`,
      answer: top
        ? `${wantsMin ? 'Lowest' : 'Top'} ${dimCol} by ${effectiveAgg} of ${metricCol} is "${top.name}" (${formatNumber(top.value)}). Computed across ${ds.rows.length} rows in-browser.`
        : `No numeric values found for ${metricCol}.`,
      columns: rows[0] ? Object.keys(rows[0]) : undefined,
      rows,
      suggestedChart: {
        title: `${metricCol} by ${dimCol}`,
        datasetId: ds.id,
        chartType,
        xKey: dimCol,
        yKey: metricCol,
        aggregation: effectiveAgg,
        sortOrder: chartType === 'area' ? 'none' : sortOrder,
        topN: limit,
        showGrid: true,
        showLegend: false,
      },
    }
  }

  // Fallback: column summary
  const summaryRows: Row[] = prof.cols.map(c => ({
    Column: c.name,
    Type: c.type,
    Unique: c.unique,
    Missing: c.missing,
    Min: c.min ?? '—',
    Mean: c.mean !== undefined ? Math.round(c.mean * 100) / 100 : '—',
    Max: c.max ?? '—',
  }))

  return {
    question: q,
    mode: 'local',
    plan: `DESCRIBE "${ds.name}" (${agg.toUpperCase()}(${metricCol}))`,
    answer: `Dataset "${ds.name}" contains ${ds.rows.length} rows and ${ds.columns.length} columns. Total ${metricCol}: ${formatNumber(computeKPI(ds, metricCol, 'sum'))}.`,
    columns: ['Column', 'Type', 'Unique', 'Missing', 'Min', 'Mean', 'Max'],
    rows: summaryRows,
  }
}

function pearson(xs: number[], ys: number[]): number | null {
  if (xs.length < 4 || xs.length !== ys.length) return null
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = ys.reduce((a, b) => a + b, 0) / ys.length
  let num = 0
  let dx = 0
  let dy = 0
  for (let i = 0; i < xs.length; i++) {
    const vx = xs[i] - mx
    const vy = ys[i] - my
    num += vx * vy
    dx += vx * vx
    dy += vy * vy
  }
  const denom = Math.sqrt(dx * dy)
  return denom === 0 ? null : num / denom
}

export function generateInsights(datasets: Dataset[]): InsightItem[] {
  const insights: InsightItem[] = []

  for (const ds of datasets) {
    const prof = profile(ds)

    // 1. Data quality: duplicates & missing
    if (prof.dupes > 0) {
      insights.push({
        id: `ins-${ds.id}-dupes`,
        datasetId: ds.id,
        datasetName: ds.name,
        title: `${prof.dupes} duplicate row(s) detected`,
        severity: 'medium',
        category: 'Data Quality',
        summary: `Exact duplicate records inflate sums and row counts in ${ds.name}.`,
        evidence: `${prof.dupes} of ${ds.rows.length} rows (${((prof.dupes / Math.max(1, ds.rows.length)) * 100).toFixed(1)}%) match an earlier row verbatim.`,
        recommendation: 'Run "Remove Duplicates" in My Datasets before exporting executive reports.',
      })
    }

    const missingCols = prof.cols.filter(c => c.missing > 0)
    if (missingCols.length > 0) {
      insights.push({
        id: `ins-${ds.id}-missing`,
        datasetId: ds.id,
        datasetName: ds.name,
        title: `Missing values in ${missingCols.map(c => c.name).join(', ')}`,
        severity: 'medium',
        category: 'Data Quality',
        summary: `Incomplete cells reduce aggregation accuracy for affected metrics.`,
        evidence: missingCols.map(c => `${c.name}: ${c.missing} missing`).join(' • '),
        recommendation: 'Impute missing cells with column mean/mode or review source records.',
      })
    }

    // 2. Z-score outliers in numeric columns
    const numCols = prof.cols.filter(c => c.type === 'number')
    for (const col of numCols) {
      const vals = ds.rows
        .map((r, idx) => ({ idx: idx + 1, v: Number(r[col.name]), row: r }))
        .filter(x => !Number.isNaN(x.v))
      if (vals.length < 5) continue
      const mean = vals.reduce((s, x) => s + x.v, 0) / vals.length
      const variance = vals.reduce((s, x) => s + (x.v - mean) ** 2, 0) / vals.length
      const std = Math.sqrt(variance)
      if (std === 0) continue

      const outliers = vals
        .map(x => ({ ...x, z: (x.v - mean) / std }))
        .filter(x => Math.abs(x.z) >= 2.0)
        .sort((a, b) => Math.abs(b.z) - Math.abs(a.z))

      if (outliers.length > 0) {
        const top = outliers[0]
        const labelKey = prof.cols.find(c => c.type === 'text' || c.type === 'date')?.name
        const contextLabel = labelKey ? ` (${String(top.row[labelKey])})` : ''
        insights.push({
          id: `ins-${ds.id}-outlier-${col.name}`,
          datasetId: ds.id,
          datasetName: ds.name,
          title: `Outlier spike in ${col.name}${contextLabel}`,
          severity: 'high',
          category: 'Anomaly',
          summary: `Row #${top.idx} deviates significantly from the ${col.name} distribution.`,
          evidence: `Value = ${formatNumber(top.v)} vs mean ${formatNumber(mean)} (z-score = ${top.z.toFixed(2)}, σ = ${formatNumber(std)}).`,
          recommendation: `Audit row #${top.idx}${contextLabel} to confirm whether this reflects an operational incident or data entry error.`,
        })
      }
    }

    // 3. Time/sequence trend on first date/month column + primary numeric metric
    const dateCol = prof.cols.find(
      c => c.type === 'date' || /month|date|period|quarter|week/i.test(c.name)
    )
    const primaryNum = numCols.find(c => /rev|sales|mrr|ship|time|profit/i.test(c.name)) ?? numCols[0]
    if (dateCol && primaryNum) {
      const series = aggregateChartData(ds, {
        chartType: 'line',
        xKey: dateCol.name,
        yKey: primaryNum.name,
        aggregation: 'sum',
        sortOrder: 'none',
      })
      if (series.length >= 3) {
        const first = series[0]
        const last = series[series.length - 1]
        if (first.value !== 0) {
          const pct = ((last.value - first.value) / Math.abs(first.value)) * 100
          insights.push({
            id: `ins-${ds.id}-trend-${primaryNum.name}`,
            datasetId: ds.id,
            datasetName: ds.name,
            title: `${primaryNum.name} ${pct >= 0 ? 'grew' : 'declined'} ${Math.abs(pct).toFixed(1)}% over ${series.length} periods`,
            severity: 'info',
            category: 'Trend',
            summary: `Comparing ${first.name} (${formatNumber(first.value)}) to ${last.name} (${formatNumber(last.value)}).`,
            evidence: `${series.map(s => `${s.name}: ${formatNumber(s.value)}`).join(' → ')}`,
            recommendation:
              pct >= 0
                ? `Sustain momentum by allocating capacity to top-performing segments driving ${primaryNum.name}.`
                : `Investigate root causes behind the ${Math.abs(pct).toFixed(1)}% contraction in ${last.name}.`,
          })
        }
      }
    }

    // 4. Strong correlation between numeric pairs
    for (let i = 0; i < numCols.length; i++) {
      for (let j = i + 1; j < numCols.length; j++) {
        const c1 = numCols[i].name
        const c2 = numCols[j].name
        const pairs = ds.rows
          .map(r => [Number(r[c1]), Number(r[c2])] as const)
          .filter(([a, b]) => !Number.isNaN(a) && !Number.isNaN(b))
        const r = pearson(
          pairs.map(p => p[0]),
          pairs.map(p => p[1])
        )
        if (r !== null && Math.abs(r) >= 0.78) {
          insights.push({
            id: `ins-${ds.id}-corr-${c1}-${c2}`,
            datasetId: ds.id,
            datasetName: ds.name,
            title: `${r > 0 ? 'Positive' : 'Inverse'} correlation between ${c1} & ${c2}`,
            severity: 'info',
            category: 'Correlation',
            summary: `Changes in ${c1} closely track ${r > 0 ? 'increases' : 'decreases'} in ${c2}.`,
            evidence: `Pearson r = ${r.toFixed(2)} across ${pairs.length} paired observations.`,
            recommendation: `Use ${c1} as a leading driver when forecasting or optimizing ${c2}.`,
          })
          break
        }
      }
    }
  }

  return insights
}

export function searchDocuments(
  docs: DocumentItem[],
  query: string
): {
  answer: string
  citations: { docId: string; docName: string; heading: string; page: number; excerpt: string; score: number }[]
} {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(t => t.length >= 2)

  if (!tokens.length) {
    return { answer: 'Enter a question or keywords to search your uploaded documents.', citations: [] }
  }

  const scored: {
    docId: string
    docName: string
    heading: string
    page: number
    excerpt: string
    score: number
  }[] = []

  for (const doc of docs) {
    for (const chunk of doc.chunks) {
      const lower = chunk.text.toLowerCase()
      let score = 0
      for (const tok of tokens) {
        const matches = lower.split(tok).length - 1
        if (matches > 0) score += 2 + Math.min(3, matches)
      }
      if (score > 0) {
        scored.push({
          docId: doc.id,
          docName: doc.name,
          heading: chunk.heading,
          page: chunk.page,
          excerpt: chunk.text,
          score,
        })
      }
    }
  }

  scored.sort((a, b) => b.score - a.score)
  const top = scored.slice(0, 4)

  if (!top.length) {
    return {
      answer: `No passages matched "${query}" across ${docs.length} document(s). Try broader terms like "revenue", "churn", "carrier", or "returns".`,
      citations: [],
    }
  }

  const lead = top[0]
  return {
    answer: `Based on ${top.length} matching passage(s) (most relevant in ${lead.docName}, p.${lead.page}): ${lead.excerpt}`,
    citations: top,
  }
}
