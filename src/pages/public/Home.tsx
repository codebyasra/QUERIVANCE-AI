import { useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { Link } from 'react-router-dom'
import {
  Activity,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Database,
  FileBarChart,
  FileSearch,
  Layers,
  Lightbulb,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react'
import { ChartRenderer } from '../../components/common/ChartRenderer'
import { SAMPLE_CHARTS, SAMPLE_DATASETS } from '../../data/sampleData'

const showcaseTabs = [
  {
    id: 'sales',
    label: 'Sales Revenue',
    chart: SAMPLE_CHARTS[0],
    dataset: SAMPLE_DATASETS[0],
    kpiLabel: '6-Month Revenue',
    kpiValue: '₹35.33M',
    delta: '+58% software lift',
  },
  {
    id: 'region',
    label: 'Regional Mix',
    chart: SAMPLE_CHARTS[1],
    dataset: SAMPLE_DATASETS[0],
    kpiLabel: 'Top Region',
    kpiValue: 'West',
    delta: '40% of total volume',
  },
  {
    id: 'churn',
    label: 'Churn Risk',
    chart: SAMPLE_CHARTS[3],
    dataset: SAMPLE_DATASETS[1],
    kpiLabel: 'SMB Monthly Churn',
    kpiValue: '7.8%',
    delta: '41 NPS alert',
  },
] as const

const workflow = [
  {
    step: '01',
    icon: Database,
    title: 'Upload & Profile Instantly',
    text: 'Drop CSV or multi-sheet Excel workbooks. Queryvance detects column types, missing cells, duplicates, and distributions in your browser.',
    to: '/app/datasets',
    tag: 'CSV / XLS / XLSX',
  },
  {
    step: '02',
    icon: BarChart3,
    title: 'Build Dashboards & Charts',
    text: 'Generate bar, line, area, pie, donut, and scatter charts, then drag and resize KPI and chart cards in your interactive workspace.',
    to: '/app/workspace',
    tag: '6 Chart Types',
  },
  {
    step: '03',
    icon: FileBarChart,
    title: 'Verify Insights & Export Reports',
    text: 'Surface statistical anomalies, correlations, and trends with supporting evidence—then compose print-ready executive PDF reports.',
    to: '/app/reports',
    tag: 'PDF & Markdown',
  },
]

const pillars = [
  {
    icon: ShieldCheck,
    title: 'Browser-First Privacy',
    text: 'Spreadsheets and text documents are parsed locally in your browser during demo mode—nothing leaves your device unless you connect a backend.',
  },
  {
    icon: Lightbulb,
    title: 'Evidence-Backed Findings',
    text: 'Every insight and recommendation displays exact z-scores, sample counts, Pearson correlations, or source document citations.',
  },
  {
    icon: Layers,
    title: 'FastAPI & RAG Ready',
    text: 'Clean API service layer in place for connecting Pandas, DuckDB, Gemini planning, and document RAG whenever your backend is online.',
  },
]

export default function Home() {
  const { authReady, isAuthenticated } = useAuth()
  const getStartedTo = authReady && isAuthenticated ? '/app/overview' : '/signin'
  const [activeTab, setActiveTab] = useState<(typeof showcaseTabs)[number]['id']>('sales')
  const current = showcaseTabs.find(t => t.id === activeTab) ?? showcaseTabs[0]

  return (
    <div>
      {/* Hero */}
      <section className="relative overflow-hidden border-b border-line px-4 py-10 sm:px-5 sm:py-16 lg:py-20">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-24 left-1/2 h-[420px] w-[760px] -translate-x-1/2 rounded-full bg-gradient-to-r from-indigo-500/20 via-cyan-400/20 to-emerald-400/15 blur-3xl"
        />
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full text-brand"
          viewBox="0 0 1200 700"
          preserveAspectRatio="none"
          aria-hidden
        >
          {[0, 1, 2].map(i => (
            <path
              key={i}
              className="trend"
              style={{ animationDelay: `${i * 0.7}s` }}
              fill="none"
              stroke="currentColor"
              strokeOpacity={0.14 - i * 0.03}
              strokeWidth={2}
              d={`M0 ${560 - i * 60} C 200 ${520 - i * 50}, 300 ${600 - i * 40}, 480 ${470 - i * 60} S 800 ${380 - i * 50}, 960 ${300 - i * 40} S 1150 ${200 - i * 30}, 1200 ${170 - i * 30}`}
            />
          ))}
        </svg>

        <div className="relative mx-auto grid max-w-7xl items-center gap-8 sm:gap-12 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-6">
            <span className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3.5 py-1 text-xs font-bold text-indigo-700 shadow-sm dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
              <Sparkles size={14} /> AI-Powered Business Intelligence Workspace
            </span>
            <h1 className="mt-5 text-4xl font-extrabold tracking-tight sm:text-6xl">
              Beyond Data.{' '}
              <span className="bg-gradient-to-r from-indigo-600 via-indigo-500 to-cyan-500 bg-clip-text text-transparent dark:from-indigo-400 dark:to-cyan-300">
                Toward Intelligence.
              </span>
            </h1>
            <p className="mt-5 max-w-xl text-lg text-muted">
              Transform raw spreadsheets and business documents into interactive dashboards,
              evidence-backed anomaly detection, and executive-ready reports—all from one unified
              workspace.
            </p>
            <div className="mt-7 flex flex-col gap-3 sm:mt-8 sm:flex-row sm:flex-wrap">
              <Link to={getStartedTo} className="btn-primary w-full px-5 py-3 text-base sm:w-auto">
                Get Started <ArrowRight size={18} />
              </Link>
              <Link to="/features" className="btn-soft w-full px-5 py-3 text-base sm:w-auto">
                Explore Features
              </Link>
            </div>
            <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-xs font-semibold text-muted">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 size={15} className="text-brand" /> 3 Preloaded Sample Datasets
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 size={15} className="text-accent" /> Drag & Resize Grid Studio
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 size={15} className="text-emerald-500" /> Statistical Z-Score & Pearson Engine
              </span>
            </div>
          </div>

          <div className="min-w-0 space-y-4 lg:col-span-6">
            {/* Hero Visual Image Card */}
            <div className="card overflow-hidden p-2 shadow-2xl">
              <div className="relative overflow-hidden rounded-xl">
                <img
                  src="/images/hero-analytics.jpg"
                  alt="Queryvance AI 3D Analytics Dashboard Illustration"
                  className="h-56 w-full object-cover sm:h-64"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/20 to-transparent" />
                <div className="absolute bottom-3 left-4 right-4 flex flex-wrap items-center justify-between gap-2 text-white">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
                      Interactive Preview
                    </p>
                    <p className="text-sm font-bold">Live Demo Analytics Engine</p>
                  </div>
                  <Link
                    to="/app/workspace"
                    className="rounded-xl bg-white/15 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur transition hover:bg-white/25"
                  >
                    Open Grid Studio →
                  </Link>
                </div>
              </div>

              {/* Interactive Live Mini Chart Switcher */}
              <div className="p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {showcaseTabs.map(tab => (
                      <button
                        key={tab.id}
                        onClick={() => setActiveTab(tab.id)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                          activeTab === tab.id
                            ? 'bg-gradient-to-r from-indigo-600 to-cyan-500 text-white shadow-xs'
                            : 'bg-elev text-muted hover:text-ink'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  <div className="text-left sm:text-right">
                    <span className="text-xs text-muted">{current.kpiLabel}: </span>
                    <span className="text-sm font-extrabold text-brand">{current.kpiValue}</span>
                    <span className="ml-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                      {current.delta}
                    </span>
                  </div>
                </div>
                <ChartRenderer config={current.chart} dataset={current.dataset} height={185} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Visual Feature Spotlights */}
      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-5 sm:py-16">
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="card group overflow-hidden p-5 transition hover:border-brand">
            <div className="grid items-center gap-5 sm:grid-cols-12">
              <div className="overflow-hidden rounded-xl sm:col-span-5">
                <img
                  src="/images/ai-insights.jpg"
                  alt="AI Anomaly and Insights Engine"
                  className="h-44 w-full object-cover transition duration-300 group-hover:scale-105"
                />
              </div>
              <div className="sm:col-span-7">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                  <Activity size={12} /> Statistical Detection
                </span>
                <h3 className="mt-2 text-xl font-bold">Automated Anomaly & Trend Engine</h3>
                <p className="mt-2 text-sm text-muted">
                  Flags Z-score outliers, missing/duplicate rows, period deltas, and Pearson correlations with exact row evidence.
                </p>
                <div className="mt-4">
                  <Link to="/app/insights" className="btn-soft py-1.5 text-xs">
                    Explore AI Insights <ArrowRight size={14} />
                  </Link>
                </div>
              </div>
            </div>
          </div>

          <div className="card group overflow-hidden p-5 transition hover:border-brand">
            <div className="grid items-center gap-5 sm:grid-cols-12">
              <div className="overflow-hidden rounded-xl sm:col-span-5">
                <img
                  src="/images/document-rag.jpg"
                  alt="Document Library and Knowledge Assistant"
                  className="h-44 w-full object-cover transition duration-300 group-hover:scale-105"
                />
              </div>
              <div className="sm:col-span-7">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-cyan-50 px-2.5 py-0.5 text-[11px] font-bold text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300">
                  <FileSearch size={12} /> Cited Retrieval
                </span>
                <h3 className="mt-2 text-xl font-bold">Document Library & Knowledge Q&A</h3>
                <p className="mt-2 text-sm text-muted">
                  Index executive briefs, playbooks, and SLA policies to retrieve cited answers linked straight to file and page.
                </p>
                <div className="mt-4">
                  <Link to="/app/documents" className="btn-soft py-1.5 text-xs">
                    Open Document Library <ArrowRight size={14} />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Workflow */}
      <section className="mx-auto max-w-7xl px-4 pb-14 sm:px-5 sm:pb-20">
        <div className="max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-widest text-brand">How it works</p>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight sm:text-4xl">
            From raw spreadsheet to boardroom decision
          </h2>
          <p className="mt-3 text-muted">
            Every stage of the analytics workflow lives inside a single, fast interface.
          </p>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {workflow.map(item => (
            <Link
              key={item.step}
              to={item.to}
              className="card group flex flex-col justify-between p-6 transition hover:-translate-y-1 hover:border-brand hover:shadow-md"
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-500 text-white shadow-sm">
                    <item.icon size={21} />
                  </span>
                  <span className="rounded-full bg-elev px-2.5 py-0.5 text-[11px] font-bold text-muted">
                    {item.tag}
                  </span>
                </div>
                <h3 className="mt-5 text-lg font-bold">{item.title}</h3>
                <p className="mt-2 text-sm text-muted">{item.text}</p>
              </div>
              <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-brand">
                Open module <ArrowRight size={15} className="transition group-hover:translate-x-1" />
              </span>
            </Link>
          ))}
        </div>
      </section>

      {/* Architecture Pillars & Bottom CTA */}
      <section className="border-t border-line bg-surface/70 px-5 py-16">
        <div className="mx-auto max-w-7xl space-y-10">
          <div className="grid gap-6 md:grid-cols-3">
            {pillars.map(p => (
              <div key={p.title} className="card p-6">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                  <p.icon size={20} />
                </div>
                <h3 className="mt-4 font-bold">{p.title}</h3>
                <p className="mt-2 text-sm text-muted">{p.text}</p>
              </div>
            ))}
          </div>

          <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 p-6 text-white shadow-xl sm:p-10">
            <div className="relative flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
              <div className="max-w-xl">
                <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-cyan-300">
                  <TrendingUp size={14} /> Ready in seconds
                </p>
                <h2 className="mt-2 text-2xl font-extrabold sm:text-3xl">
                  Start analyzing your own CSV or Excel data right now
                </h2>
                <p className="mt-2 text-sm text-slate-300">
                  Create your private workspace account in seconds—explore preloaded business datasets or upload your own files.
                </p>
              </div>
              <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap">
                <Link to={getStartedTo} className="btn-primary w-full sm:w-auto">
                  Get Started <ArrowRight size={16} />
                </Link>
                <Link
                  to="/signin"
                  className="btn w-full border border-white/20 bg-white/10 text-white hover:bg-white/20 sm:w-auto"
                >
                  Sign In
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
