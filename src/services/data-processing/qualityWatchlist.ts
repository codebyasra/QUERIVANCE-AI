import { Dataset, DocumentItem, Row } from '../../types/workspace'

export const DATA_UNAVAILABLE = 'Data unavailable'

export type RiskLevel = 'High' | 'Medium' | 'Unknown'

export interface WatchlistRow {
  area: string
  issue: string
  risk: RiskLevel
  action: string
}

export type WatchlistChartPoint = {
  Indicator: string
  Rate_Pct: number
}

export interface QualityWatchlistData {
  insights: { title: string; text: string }[]
  chartRows: WatchlistChartPoint[]
  rows: WatchlistRow[]
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

const round1 = (n: number) => Math.round(n * 10) / 10

function findDataset(datasets: Dataset[], cols: string[]): Dataset | undefined {
  return datasets.find(d => cols.every(c => d.columns.includes(c)))
}

// SLA thresholds come from the workspace's own SLA policy document (never hardcoded).
function readSlaThresholds(documents: DocumentItem[]): { onTimePct: number | null; delayHours: number | null } {
  const text = documents.map(d => d.content).join('\n')
  const onTime = text.match(/below\s+(\d+(?:\.\d+)?)%\s+on-time/i)
  const delay = text.match(/exceeding\s+(\d+(?:\.\d+)?)\s+hours/i)
  return {
    onTimePct: onTime ? Number(onTime[1]) : null,
    delayHours: delay ? Number(delay[1]) : null,
  }
}

export function buildQualityWatchlist(datasets: Dataset[], documents: DocumentItem[]): QualityWatchlistData {
  const chartRows: WatchlistChartPoint[] = []
  const rows: WatchlistRow[] = []
  const insights: { title: string; text: string }[] = []

  // 1. June Industrial Hub returns (sales dataset)
  const sales = findDataset(datasets, ['Month', 'Region', 'Product', 'Units_Sold', 'Returns'])
  const hubRows: Row[] = sales ? sales.rows.filter(r => r.Product === 'Industrial Hub') : []
  const june = hubRows.filter(r => String(r.Month).endsWith('-06'))
  const juneReturns = june.reduce<number | null>((s, r) => {
    const v = num(r.Returns)
    return v === null ? s : (s ?? 0) + v
  }, null)
  const juneUnits = june.reduce<number | null>((s, r) => {
    const v = num(r.Units_Sold)
    return v === null ? s : (s ?? 0) + v
  }, null)
  const juneRegion = june.length ? String(june[0].Region) : null
  const earlier = hubRows
    .filter(r => !String(r.Month).endsWith('-06'))
    .map(r => num(r.Returns))
    .filter((v): v is number => v !== null)

  let hubRate: number | null = null
  let hubInsight = DATA_UNAVAILABLE
  if (juneReturns !== null && juneUnits) {
    hubRate = round1((juneReturns / juneUnits) * 100)
    hubInsight = `${juneReturns} returns on ${juneUnits} units (${hubRate}%)`
    if (earlier.length) {
      const lo = Math.min(...earlier)
      const hi = Math.max(...earlier)
      hubInsight += ` vs ${lo === hi ? lo : `${lo}–${hi}`} in earlier Industrial Hub batches.`
    } else hubInsight += '.'
  }
  const hubArea = `June Industrial Hub Returns${juneRegion ? ` (${juneRegion})` : ''}`
  if (hubRate !== null) chartRows.push({ Indicator: 'Industrial Hub returns', Rate_Pct: hubRate })
  insights.push({ title: 'June Industrial Hub Returns', text: hubInsight })

  // 2. Kolkata carrier SLA (fulfillment dataset)
  const ops = findDataset(datasets, ['Warehouse', 'Carrier', 'On_Time_Pct', 'Avg_Delay_Hours'])
  const kol = ops?.rows.find(r => r.Warehouse === 'Kolkata')
  const onTime = kol ? num(kol.On_Time_Pct) : null
  const delay = kol ? num(kol.Avg_Delay_Hours) : null
  const carrier = kol ? String(kol.Carrier) : null
  const sla = readSlaThresholds(documents)

  let kolInsight = DATA_UNAVAILABLE
  if (onTime !== null) {
    const parts = [`${onTime}% on-time`]
    if (sla.onTimePct !== null) parts[0] += ` vs ${sla.onTimePct}% threshold`
    if (delay !== null) parts.push(`${delay}h avg delay${sla.delayHours !== null ? ` vs ${sla.delayHours}h limit` : ''}`)
    kolInsight = `${parts.join(', ')}.`
    chartRows.push({ Indicator: 'Kolkata late deliveries', Rate_Pct: round1(100 - onTime) })
  }
  const kolArea = `Kolkata Carrier SLA${carrier ? ` (${carrier})` : ''}`
  insights.push({ title: 'Kolkata Carrier SLA Compliance', text: kolInsight })

  // Risk status: only derived from facts in the data; otherwise unknown.
  const hubRisk: RiskLevel =
    juneReturns !== null && earlier.length ? (juneReturns > Math.max(...earlier) ? 'High' : 'Medium') : 'Unknown'
  const slaBreaches =
    (onTime !== null && sla.onTimePct !== null && onTime < sla.onTimePct ? 1 : 0) +
    (delay !== null && sla.delayHours !== null && delay > sla.delayHours ? 1 : 0)
  const kolRisk: RiskLevel =
    onTime === null || sla.onTimePct === null ? 'Unknown' : slaBreaches === 2 ? 'High' : 'Medium'

  rows.push({
    area: hubArea,
    issue: hubRate !== null ? `Return spike: ${juneReturns} units` : DATA_UNAVAILABLE,
    risk: hubRisk,
    action: hubRate !== null ? 'Investigate QA lot / firmware batch' : DATA_UNAVAILABLE,
  })
  rows.push({
    area: kolArea,
    issue: onTime !== null ? `${onTime}% on-time delivery` : DATA_UNAVAILABLE,
    risk: kolRisk,
    action: onTime !== null ? 'Reroute high-value orders via BlueDart' : DATA_UNAVAILABLE,
  })

  return { insights, chartRows, rows }
}
