export type Row = Record<string, unknown>

export type ColumnType = 'number' | 'date' | 'text' | 'boolean' | 'empty'

export interface ColumnProfile {
  name: string
  type: ColumnType
  missing: number
  unique: number
  min?: number
  max?: number
  mean?: number
  median?: number
  topValues: { value: string; count: number }[]
}

export interface DatasetProfile {
  cols: ColumnProfile[]
  dupes: number
  completeness: number
}

export interface Dataset {
  id: string
  name: string
  columns: string[]
  columnTypes?: Record<string, string>
  rows: Row[]
  sheetNames?: string[]
  activeSheet?: string
  originalFileAvailable?: boolean
  uploadedAt: string
  isSample?: boolean
  history?: { columns: string[]; rows: Row[]; label: string }[]
  future?: { columns: string[]; rows: Row[]; label: string }[]
}

export type ChartType = 'bar' | 'line' | 'area' | 'pie' | 'donut' | 'scatter'
export type AggregationType = 'sum' | 'avg' | 'count' | 'min' | 'max'

export interface ChartConfig {
  id: string
  title: string
  datasetId: string
  chartType: ChartType
  xKey: string
  yKey: string
  aggregation: AggregationType
  data?: { name: string; value: number; x?: number; y?: number }[]
  topN?: number
  sortOrder?: 'desc' | 'asc' | 'none'
  showGrid?: boolean
  showLegend?: boolean
  createdAt: string
}

export interface GridLayoutItem {
  i: string
  x: number
  y: number
  w: number
  h: number
  minW?: number
  minH?: number
}

export type WidgetKind = 'kpi' | 'chart' | 'note' | 'table'

export interface DashboardWidget {
  id: string
  kind: WidgetKind
  title: string
  datasetId?: string
  chartId?: string
  kpiMetric?: {
    column: string
    aggregation: AggregationType
    prefix?: string
    suffix?: string
    subtitle?: string
  }
  noteText?: string
  layout: GridLayoutItem
}

export interface DocumentItem {
  id: string
  name: string
  type: 'pdf' | 'docx' | 'txt' | 'md' | 'csv' | 'json'
  sizeBytes: number
  uploadedAt: string
  content: string
  chunks: { id: string; heading: string; text: string; page: number }[]
  isSample?: boolean
  extractionNote?: string
}

export type InsightSeverity = 'high' | 'medium' | 'info'
export type InsightCategory = 'Anomaly' | 'Trend' | 'Data Quality' | 'Correlation' | 'Concentration'

export interface InsightItem {
  id: string
  datasetId: string
  datasetName: string
  title: string
  severity: InsightSeverity
  category: InsightCategory
  summary: string
  evidence: string
  recommendation: string
  pinned?: boolean
}

export interface ReportSection {
  id: string
  kind: 'summary' | 'chart' | 'insight' | 'note' | 'watchlist'
  title: string
  body?: string
  chartId?: string
  insightId?: string
}

export interface ReportDraft {
  id: string
  title: string
  subtitle: string
  author: string
  createdAt: string
  updatedAt: string
  sections: ReportSection[]
}

export interface ActivityItem {
  id: string
  action: string
  detail: string
  timestamp: string
}

export interface UserProfile {
  name: string
  email: string
  role: string
  workspaceName: string
  compactDensity: boolean
  defaultChartType: ChartType
  notifications: {
    anomalyAlerts: boolean
    reportReady: boolean
    weeklyDigest: boolean
  }
}

export interface QueryResult {
  question: string
  answer: string
  plan: string
  rows?: Row[]
  columns?: string[]
  suggestedChart?: Omit<ChartConfig, 'id' | 'createdAt'>
  mode: 'local' | 'backend'
  operation?: string
  executionTimeMs?: number
  affectedRows?: number
  addedColumns?: string[]
  removedColumns?: string[]
  mutated?: boolean
}

export interface OperationHistoryEntry {
  id: string
  instruction: string
  operation: string
  explanation: string
  timestamp: string
  affectedRows: number
  executionTimeMs?: number
  status: 'success' | 'cancelled' | 'error'
  error?: string
}

export interface ToastItem {
  id: string
  message: string
  tone?: 'success' | 'info' | 'error'
}
