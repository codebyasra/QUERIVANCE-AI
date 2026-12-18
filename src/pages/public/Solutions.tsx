import { ClipboardList, Factory, FileSearch, ShoppingCart, Users, Wallet } from 'lucide-react'
import CardGrid, { Item } from './CardGrid'

const items: Item[] = [
  {
    title: 'Sales Analytics',
    icon: ShoppingCart,
    category: 'Revenue & Growth',
    badge: 'Sample Loaded',
    image: '/images/hero-analytics.jpg',
    desc: 'Revenue by product, region, and period.',
    detail:
      'Track revenue growth, top performers, unit velocity, and return spikes across your commercial datasets.',
    to: '/app/visualizations',
    highlights: [
      'Preloaded Retail Sales Q1–Q2 dataset',
      'Regional & category mix breakdowns',
      'Outlier alerts on abnormal return batches',
    ],
  },
  {
    title: 'Customer Analytics',
    icon: Users,
    category: 'Revenue & Growth',
    badge: 'Churn Cohorts',
    image: '/images/ai-insights.jpg',
    desc: 'Segments, retention, NPS, and churn cohorts.',
    detail:
      'Understand which customer segments expand, which monthly plans churn fastest, and where onboarding needs attention.',
    to: '/app/insights',
    highlights: [
      'Preloaded Customer Retention Cohorts dataset',
      'NPS vs churn correlation detection',
      'Linked retention playbook recommendations',
    ],
  },
  {
    title: 'Financial Analysis',
    icon: Wallet,
    category: 'Operations & Risk',
    badge: 'Margin Tracking',
    image: '/images/hero-analytics.jpg',
    desc: 'Margins, costs, and monthly cash trends.',
    detail:
      'Compare revenue against cost structures, spot missing financial entries, and monitor margin changes across periods.',
    to: '/app/workspace',
    highlights: [
      'KPI margin & cost tracking widgets',
      'Missing cost-cell data quality checks',
      'Executive board-ready financial summaries',
    ],
  },
  {
    title: 'Operational Analytics',
    icon: Factory,
    category: 'Operations & Risk',
    badge: 'SLA Monitor',
    image: '/images/ai-insights.jpg',
    desc: 'Throughput, carrier SLAs, and fulfillment delays.',
    detail:
      'Pinpoint warehouse bottlenecks, late-delivery lanes, and elevated damage rates before SLAs slip.',
    to: '/app/datasets',
    highlights: [
      'Preloaded Supply Chain Fulfillment dataset',
      'Instant carrier comparison charts',
      'SLA threshold policy cross-referencing',
    ],
  },
  {
    title: 'Business Reporting',
    icon: ClipboardList,
    category: 'Knowledge & Reporting',
    badge: 'Print Ready',
    image: '/images/document-rag.jpg',
    desc: 'Recurring executive reports without the busywork.',
    detail:
      'Assemble live charts, verified insights, and executive commentary into structured reports exportable as PDF or Markdown.',
    to: '/app/reports',
    highlights: [
      'Reusable report sections',
      'Auto-populated dataset highlights',
      'Clean A4 PDF print stylesheet',
    ],
  },
  {
    title: 'Document Intelligence',
    icon: FileSearch,
    category: 'Knowledge & Reporting',
    badge: 'Cited Q&A',
    image: '/images/document-rag.jpg',
    desc: 'Search and summarize strategy briefs and SLA policies.',
    detail:
      'Ask questions across uploaded briefs, playbooks, and policies with answers cited back to the exact file and section.',
    to: '/app/documents',
    highlights: [
      'Multi-document passage search',
      'Cited file & page excerpts',
      'Preloaded strategy, retention & SLA docs',
    ],
  },
]

export default function Solutions() {
  return (
    <CardGrid
      variant="row"
      heading="Solutions"
      sub="Built for the questions each business team asks most."
      items={items}
    />
  )
}
