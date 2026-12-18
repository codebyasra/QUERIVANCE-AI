import {
  ChartConfig,
  DashboardWidget,
  Dataset,
  DocumentItem,
  ReportDraft,
  UserProfile,
} from '../types/workspace'

export const DEFAULT_PROFILE: UserProfile = {
  name: 'Demo User',
  email: 'analyst@queryvance.ai',
  role: 'Lead Data Analyst',
  workspaceName: 'Queryvance Demo Workspace',
  compactDensity: false,
  defaultChartType: 'bar',
  notifications: {
    anomalyAlerts: true,
    reportReady: true,
    weeklyDigest: false,
  },
}

export const SAMPLE_DATASETS: Dataset[] = [
  {
    id: 'ds-sales-2026',
    name: 'Retail_Sales_Q1_Q2_2026.csv',
    isSample: true,
    uploadedAt: '2026-12-01T09:30:00.000Z',
    columns: ['Month', 'Region', 'Category', 'Product', 'Units_Sold', 'Revenue_INR', 'Cost_INR', 'Returns'],
    rows: [
      { Month: '2026-01', Region: 'North', Category: 'Electronics', Product: 'Smart Sensor Pro', Units_Sold: 420, Revenue_INR: 1680000, Cost_INR: 1092000, Returns: 12 },
      { Month: '2026-01', Region: 'West', Category: 'Software', Product: 'Analytics Seat', Units_Sold: 310, Revenue_INR: 1240000, Cost_INR: 372000, Returns: 3 },
      { Month: '2026-01', Region: 'South', Category: 'Hardware', Product: 'Edge Gateway', Units_Sold: 195, Revenue_INR: 1280000, Cost_INR: 896000, Returns: 9 },
      { Month: '2026-02', Region: 'North', Category: 'Electronics', Product: 'Smart Sensor Pro', Units_Sold: 455, Revenue_INR: 1820000, Cost_INR: 1183000, Returns: 14 },
      { Month: '2026-02', Region: 'West', Category: 'Software', Product: 'Analytics Seat', Units_Sold: 350, Revenue_INR: 1400000, Cost_INR: 420000, Returns: 2 },
      { Month: '2026-02', Region: 'East', Category: 'Hardware', Product: 'Edge Gateway', Units_Sold: 240, Revenue_INR: 1580000, Cost_INR: 1106000, Returns: 11 },
      { Month: '2026-03', Region: 'South', Category: 'Software', Product: 'AI Copilot Addon', Units_Sold: 510, Revenue_INR: 1785000, Cost_INR: 446250, Returns: 4 },
      { Month: '2026-03', Region: 'West', Category: 'Electronics', Product: 'Smart Sensor Pro', Units_Sold: 390, Revenue_INR: 1560000, Cost_INR: 1014000, Returns: 19 },
      { Month: '2026-03', Region: 'North', Category: 'Services', Product: 'Onboarding Pack', Units_Sold: 110, Revenue_INR: 1155000, Cost_INR: 577500, Returns: 1 },
      { Month: '2026-04', Region: 'West', Category: 'Software', Product: 'AI Copilot Addon', Units_Sold: 620, Revenue_INR: 2170000, Cost_INR: 542500, Returns: 5 },
      { Month: '2026-04', Region: 'South', Category: 'Electronics', Product: 'Industrial Hub', Units_Sold: 275, Revenue_INR: 1925000, Cost_INR: 1309000, Returns: 16 },
      { Month: '2026-04', Region: 'East', Category: 'Hardware', Product: 'Edge Gateway', Units_Sold: 260, Revenue_INR: 1605000, Cost_INR: 1123500, Returns: 12 },
      { Month: '2026-05', Region: 'North', Category: 'Software', Product: 'AI Copilot Addon', Units_Sold: 690, Revenue_INR: 2415000, Cost_INR: 603750, Returns: 4 },
      { Month: '2026-05', Region: 'West', Category: 'Electronics', Product: 'Industrial Hub', Units_Sold: 310, Revenue_INR: 2170000, Cost_INR: 1475600, Returns: 15 },
      { Month: '2026-05', Region: 'South', Category: 'Services', Product: 'Onboarding Pack', Units_Sold: 145, Revenue_INR: 1715000, Cost_INR: 857500, Returns: 0 },
      { Month: '2026-06', Region: 'West', Category: 'Software', Product: 'AI Copilot Addon', Units_Sold: 810, Revenue_INR: 2835000, Cost_INR: 708750, Returns: 6 },
      { Month: '2026-06', Region: 'North', Category: 'Electronics', Product: 'Industrial Hub', Units_Sold: 360, Revenue_INR: 2520000, Cost_INR: 1713600, Returns: 38 },
      { Month: '2026-06', Region: 'East', Category: 'Services', Product: 'Enterprise Audit', Units_Sold: 95, Revenue_INR: 1745000, Cost_INR: 785250, Returns: 2 },
      // Intentional duplicate & missing value for data-quality demo
      { Month: '2026-06', Region: 'East', Category: 'Services', Product: 'Enterprise Audit', Units_Sold: 95, Revenue_INR: 1745000, Cost_INR: 785250, Returns: 2 },
      { Month: '2026-06', Region: 'South', Category: 'Hardware', Product: 'Edge Gateway', Units_Sold: 215, Revenue_INR: 1397500, Cost_INR: null, Returns: 8 },
    ],
  },
  {
    id: 'ds-customers-2026',
    name: 'Customer_Retention_Cohorts.csv',
    isSample: true,
    uploadedAt: '2026-12-02T14:15:00.000Z',
    columns: ['Segment', 'Plan', 'Accounts', 'Avg_MRR_INR', 'NPS_Score', 'Churn_Rate_Pct', 'Support_Tickets'],
    rows: [
      { Segment: 'Enterprise', Plan: 'Annual', Accounts: 48, Avg_MRR_INR: 85000, NPS_Score: 68, Churn_Rate_Pct: 1.4, Support_Tickets: 22 },
      { Segment: 'Mid-Market', Plan: 'Annual', Accounts: 134, Avg_MRR_INR: 32000, NPS_Score: 61, Churn_Rate_Pct: 2.8, Support_Tickets: 64 },
      { Segment: 'Mid-Market', Plan: 'Monthly', Accounts: 92, Avg_MRR_INR: 29500, NPS_Score: 52, Churn_Rate_Pct: 4.9, Support_Tickets: 81 },
      { Segment: 'SMB', Plan: 'Annual', Accounts: 265, Avg_MRR_INR: 11500, NPS_Score: 58, Churn_Rate_Pct: 3.5, Support_Tickets: 95 },
      { Segment: 'SMB', Plan: 'Monthly', Accounts: 410, Avg_MRR_INR: 9800, NPS_Score: 41, Churn_Rate_Pct: 7.8, Support_Tickets: 189 },
      { Segment: 'Startup', Plan: 'Monthly', Accounts: 185, Avg_MRR_INR: 6200, NPS_Score: 49, Churn_Rate_Pct: 6.4, Support_Tickets: 73 },
    ],
  },
  {
    id: 'ds-ops-2026',
    name: 'Supply_Chain_Fulfillment.csv',
    isSample: true,
    uploadedAt: '2026-12-03T11:00:00.000Z',
    columns: ['Warehouse', 'Carrier', 'Shipments', 'On_Time_Pct', 'Avg_Delay_Hours', 'Damage_Rate_Pct'],
    rows: [
      { Warehouse: 'Mumbai Hub', Carrier: 'BlueDart', Shipments: 1240, On_Time_Pct: 96.4, Avg_Delay_Hours: 2.1, Damage_Rate_Pct: 0.4 },
      { Warehouse: 'Delhi NCR', Carrier: 'Delhivery', Shipments: 1580, On_Time_Pct: 91.2, Avg_Delay_Hours: 5.8, Damage_Rate_Pct: 0.9 },
      { Warehouse: 'Bengaluru', Carrier: 'BlueDart', Shipments: 1110, On_Time_Pct: 97.1, Avg_Delay_Hours: 1.8, Damage_Rate_Pct: 0.3 },
      { Warehouse: 'Kolkata', Carrier: 'EcomExpress', Shipments: 690, On_Time_Pct: 84.5, Avg_Delay_Hours: 11.4, Damage_Rate_Pct: 1.7 },
      { Warehouse: 'Hyderabad', Carrier: 'Delhivery', Shipments: 890, On_Time_Pct: 93.8, Avg_Delay_Hours: 3.9, Damage_Rate_Pct: 0.6 },
      { Warehouse: 'Pune', Carrier: 'Shadowfax', Shipments: 540, On_Time_Pct: 89.2, Avg_Delay_Hours: 6.7, Damage_Rate_Pct: 1.1 },
    ],
  },
]

export const SAMPLE_CHARTS: ChartConfig[] = [
  {
    id: 'chart-rev-month',
    title: 'Monthly Revenue Trend (INR)',
    datasetId: 'ds-sales-2026',
    chartType: 'area',
    xKey: 'Month',
    yKey: 'Revenue_INR',
    aggregation: 'sum',
    sortOrder: 'none',
    showGrid: true,
    showLegend: true,
    createdAt: '2026-12-04T10:00:00.000Z',
  },
  {
    id: 'chart-rev-region',
    title: 'Revenue by Region',
    datasetId: 'ds-sales-2026',
    chartType: 'bar',
    xKey: 'Region',
    yKey: 'Revenue_INR',
    aggregation: 'sum',
    sortOrder: 'desc',
    showGrid: true,
    showLegend: false,
    createdAt: '2026-12-04T10:05:00.000Z',
  },
  {
    id: 'chart-cat-share',
    title: 'Revenue Share by Category',
    datasetId: 'ds-sales-2026',
    chartType: 'donut',
    xKey: 'Category',
    yKey: 'Revenue_INR',
    aggregation: 'sum',
    sortOrder: 'desc',
    showGrid: false,
    showLegend: true,
    createdAt: '2026-12-04T10:10:00.000Z',
  },
  {
    id: 'chart-churn-segment',
    title: 'Churn Rate by Customer Segment (%)',
    datasetId: 'ds-customers-2026',
    chartType: 'bar',
    xKey: 'Segment',
    yKey: 'Churn_Rate_Pct',
    aggregation: 'avg',
    sortOrder: 'desc',
    showGrid: true,
    showLegend: false,
    createdAt: '2026-12-04T10:15:00.000Z',
  },
]

export const SAMPLE_WIDGETS: DashboardWidget[] = [
  {
    id: 'w-kpi-rev',
    kind: 'kpi',
    title: 'Total Revenue',
    datasetId: 'ds-sales-2026',
    kpiMetric: { column: 'Revenue_INR', aggregation: 'sum', prefix: '₹', subtitle: 'Across all regions' },
    layout: { i: 'w-kpi-rev', x: 0, y: 0, w: 3, h: 2, minW: 2, minH: 2 },
  },
  {
    id: 'w-kpi-units',
    kind: 'kpi',
    title: 'Total Units Sold',
    datasetId: 'ds-sales-2026',
    kpiMetric: { column: 'Units_Sold', aggregation: 'sum', subtitle: 'Q1–Q2 cumulative' },
    layout: { i: 'w-kpi-units', x: 3, y: 0, w: 3, h: 2, minW: 2, minH: 2 },
  },
  {
    id: 'w-kpi-returns',
    kind: 'kpi',
    title: 'Avg Returns / Batch',
    datasetId: 'ds-sales-2026',
    kpiMetric: { column: 'Returns', aggregation: 'avg', subtitle: 'Monitor June North spike' },
    layout: { i: 'w-kpi-returns', x: 6, y: 0, w: 3, h: 2, minW: 2, minH: 2 },
  },
  {
    id: 'w-kpi-churn',
    kind: 'kpi',
    title: 'Avg Churn Rate',
    datasetId: 'ds-customers-2026',
    kpiMetric: { column: 'Churn_Rate_Pct', aggregation: 'avg', suffix: '%', subtitle: 'Customer cohorts' },
    layout: { i: 'w-kpi-churn', x: 9, y: 0, w: 3, h: 2, minW: 2, minH: 2 },
  },
  {
    id: 'w-chart-trend',
    kind: 'chart',
    title: 'Monthly Revenue Trend',
    chartId: 'chart-rev-month',
    layout: { i: 'w-chart-trend', x: 0, y: 2, w: 6, h: 4, minW: 4, minH: 3 },
  },
  {
    id: 'w-chart-cat',
    kind: 'chart',
    title: 'Revenue Share by Category',
    chartId: 'chart-cat-share',
    layout: { i: 'w-chart-cat', x: 6, y: 2, w: 6, h: 4, minW: 4, minH: 3 },
  },
  {
    id: 'w-note-exec',
    kind: 'note',
    title: 'Analyst Watchlist',
    noteText:
      '1. AI Copilot Addon drove strong West/North growth in Q2.\n2. June Industrial Hub batch in North showed 38 returns — investigate QA lot.\n3. Deduplicate Enterprise Audit entry and fill missing Cost_INR on South Edge Gateway.',
    layout: { i: 'w-note-exec', x: 0, y: 6, w: 12, h: 2, minW: 3, minH: 2 },
  },
]

function chunkText(text: string): { id: string; heading: string; text: string; page: number }[] {
  const blocks = text.split(/\n{2,}/).map(b => b.trim()).filter(Boolean)
  return blocks.map((b, idx) => {
    const firstLine = b.split('\n')[0].replace(/^#+\s*/, '').slice(0, 60)
    return {
      id: `chunk-${idx + 1}`,
      heading: firstLine || `Section ${idx + 1}`,
      text: b,
      page: Math.floor(idx / 3) + 1,
    }
  })
}

const doc1Text = `# Q2 2026 Executive Strategy Brief

Revenue Acceleration: Software subscriptions led by AI Copilot Addon grew 58% between March and June 2026, raising overall gross margins above 64%.

Regional Expansion: The West region accounts for the largest share of software renewals, while the East region shows strong enterprise services demand with low return rates.

Hardware Quality Alert: Industrial Hub shipments in June experienced an elevated return spike (38 units in the North region). Engineering has initiated firmware thermal testing on Batch #IH-062.

Data Governance Policy: All quarterly datasets must be deduplicated and checked for null cost entries before executive board reporting.`

const doc2Text = `# Customer Retention Playbook 2026

SMB Monthly Cohort Risk: Customers on monthly SMB plans exhibit a 7.8% churn rate and an NPS score of 41, driven primarily by onboarding friction during the first 14 days.

Recommended Intervention: Offer annual plan migration incentives (15% discount) paired with the Onboarding Pack workshop to accounts generating more than 3 support tickets in month one.

Enterprise Benchmarks: Enterprise annual cohorts maintain 1.4% churn and 68 NPS when assigned a dedicated quarterly business review.`

const doc3Text = `# Operations & Fulfillment SLA Policy

Carrier Performance Threshold: Any warehouse-carrier lane falling below 90% on-time delivery or exceeding 8 hours average delay triggers an automated carrier review.

Kolkata Hub Remediation: Kolkata (EcomExpress) currently records 84.5% on-time delivery, 11.4 hours average delay, and 1.7% damage rate. Backup routing through BlueDart is pre-approved for high-value electronics.`

export const SAMPLE_DOCUMENTS: DocumentItem[] = [
  {
    id: 'doc-strategy-q2',
    name: 'Q2_2026_Executive_Strategy_Brief.md',
    type: 'md',
    sizeBytes: doc1Text.length,
    uploadedAt: '2026-12-02T09:00:00.000Z',
    content: doc1Text,
    chunks: chunkText(doc1Text),
    isSample: true,
  },
  {
    id: 'doc-retention-playbook',
    name: 'Customer_Retention_Playbook.txt',
    type: 'txt',
    sizeBytes: doc2Text.length,
    uploadedAt: '2026-12-03T13:20:00.000Z',
    content: doc2Text,
    chunks: chunkText(doc2Text),
    isSample: true,
  },
  {
    id: 'doc-ops-sla',
    name: 'Operations_Fulfillment_SLA.txt',
    type: 'txt',
    sizeBytes: doc3Text.length,
    uploadedAt: '2026-12-04T08:45:00.000Z',
    content: doc3Text,
    chunks: chunkText(doc3Text),
    isSample: true,
  },
]

export const SAMPLE_REPORTS: ReportDraft[] = [
  {
    id: 'rep-q2-exec',
    title: 'H1 2026 Commercial & Operations Review',
    subtitle: 'Verified revenue performance, category mix, and quality watchlist',
    author: 'Demo User',
    createdAt: '2026-12-05T10:00:00.000Z',
    updatedAt: '2026-12-05T10:00:00.000Z',
    sections: [
      {
        id: 'sec-1',
        kind: 'summary',
        title: 'Executive Summary',
        body: 'Commercial revenue expanded steadily across H1 2026, propelled by AI Copilot Addon adoption in West and North regions. Key operational priorities include addressing June Industrial Hub returns in North and improving Kolkata carrier SLA compliance.',
      },
      {
        id: 'sec-2',
        kind: 'chart',
        title: 'Monthly Revenue Trajectory',
        chartId: 'chart-rev-month',
      },
      {
        id: 'sec-3',
        kind: 'chart',
        title: 'Category Revenue Mix',
        chartId: 'chart-cat-share',
      },
      {
        id: 'sec-4',
        kind: 'watchlist',
        title: 'Quality Watchlist',
      },
    ],
  },
]
