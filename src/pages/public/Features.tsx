import {
  Activity,
  BarChart3,
  FileBarChart,
  FileSearch,
  LayoutGrid,
  MessageSquareText,
  Upload,
} from 'lucide-react'
import CardGrid, { Item } from './CardGrid'

const items: Item[] = [
  {
    title: 'Smart Dataset Upload',
    icon: Upload,
    category: 'Data & Query',
    badge: 'Local-first',
    image: '/images/hero-analytics.jpg',
    desc: 'Drop in CSV or multi-sheet Excel files and inspect quality immediately.',
    detail:
      'Files are parsed locally in your browser. Column types, missing values, duplicates, and numeric distributions are computed automatically with undo/redo cleaning.',
    to: '/app/datasets',
    highlights: [
      'CSV, XLS & multi-sheet XLSX parsing',
      'One-click deduplication & missing-value imputation',
      'Undo/Redo history and CSV/JSON export',
    ],
  },
  {
    title: 'Ask Your Data',
    icon: MessageSquareText,
    category: 'Data & Query',
    badge: 'Verifiable',
    image: '/images/ai-insights.jpg',
    desc: 'Ask questions in plain language and inspect the calculation plan.',
    detail:
      'Local browser analytics runs aggregations, rankings, and quality checks right now, and upgrades to Pandas + DuckDB when the FastAPI backend is connected.',
    to: '/app/datasets',
    highlights: [
      'Transparent SQL-style execution plan',
      'Instant result table & chart preview',
      'Save query charts straight to Visualizations',
    ],
  },
  {
    title: 'Automatic Dashboard Generation',
    icon: LayoutGrid,
    category: 'Dashboards',
    badge: 'Drag & Resize',
    image: '/images/hero-analytics.jpg',
    desc: 'Build draggable, resizable dashboards from any dataset.',
    detail:
      'KPI cards and charts are auto-proposed from your dataset schema, then rearranged and resized freely with persistent layouts.',
    to: '/app/workspace',
    highlights: [
      'Drag & resize grid powered by react-grid-layout',
      'One-click Auto-Build from active dataset',
      'Custom KPI, chart & analyst note widgets',
    ],
  },
  {
    title: 'Interactive Visualizations',
    icon: BarChart3,
    category: 'Dashboards',
    badge: '6 Chart Types',
    image: '/images/hero-analytics.jpg',
    desc: 'Craft bar, line, area, pie, donut, and scatter charts visually.',
    detail:
      'Choose aggregations (sum, average, count, min, max), top-N filters, and sort orders—then pin saved charts to dashboards or reports.',
    to: '/app/visualizations',
    highlights: [
      '6 chart types with live Recharts preview',
      'Configurable aggregation & top-N filtering',
      'Export aggregated chart data as CSV',
    ],
  },
  {
    title: 'AI Insights & Anomaly Detection',
    icon: Activity,
    category: 'AI & Documents',
    badge: 'Z-Score + Pearson',
    image: '/images/ai-insights.jpg',
    desc: 'Spot trends, outliers, correlations, and data risks with evidence.',
    detail:
      'Each insight displays exact statistical evidence—such as z-scores, period deltas, and Pearson correlations—so nothing is guesswork.',
    to: '/app/insights',
    highlights: [
      'Z-score outlier detection',
      'Multi-period trend & correlation analysis',
      'Pin findings directly into Reports',
    ],
  },
  {
    title: 'Document Library & Knowledge Q&A',
    icon: FileSearch,
    category: 'AI & Documents',
    badge: 'Cited Passages',
    image: '/images/document-rag.jpg',
    desc: 'Index business briefs and policies with cited passage answers.',
    detail:
      'Upload TXT, MD, CSV, JSON, or PDF files, inspect indexed chunks, and ask questions with file and page citations.',
    to: '/app/documents',
    highlights: [
      'Instant client-side passage retrieval',
      'File, heading & page citations',
      'Ready for FastAPI vector RAG upgrade',
    ],
  },
  {
    title: 'AI Report Generator',
    icon: FileBarChart,
    category: 'Reporting',
    badge: 'PDF & MD',
    image: '/images/document-rag.jpg',
    desc: 'Compose executive summaries with charts and export to PDF.',
    detail:
      'Combine narrative sections, saved charts, and verified insights into clean, print-ready reports.',
    to: '/app/reports',
    highlights: [
      'Executive summary auto-drafting',
      'Attach live charts & verified insights',
      'Print-optimized PDF & Markdown export',
    ],
  },
]

export default function Features() {
  return (
    <CardGrid
      variant="tile"
      heading="Features"
      sub="Everything you need to go from a raw spreadsheet to a verified decision."
      items={items}
    />
  )
}
