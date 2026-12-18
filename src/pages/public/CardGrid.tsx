import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CheckCircle2, LucideIcon, Search, X } from 'lucide-react'

export type Item = {
  title: string
  desc: string
  detail: string
  icon: LucideIcon
  category: string
  badge?: string
  image?: string
  to?: string
  highlights?: string[]
}

export default function CardGrid({
  heading,
  sub,
  items,
  variant,
}: {
  heading: string
  sub: string
  items: Item[]
  variant: 'tile' | 'row'
}) {
  const [sel, setSel] = useState<Item | null>(null)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('All')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSel(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(items.map(i => i.category)))],
    [items]
  )

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase()
    return items.filter(it => {
      if (cat !== 'All' && it.category !== cat) return false
      if (!t) return true
      return (
        it.title.toLowerCase().includes(t) ||
        it.desc.toLowerCase().includes(t) ||
        it.detail.toLowerCase().includes(t)
      )
    })
  }, [items, q, cat])

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-5 sm:py-14">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{heading}</h1>
          <p className="mt-3 max-w-2xl text-muted">{sub}</p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search size={16} className="absolute left-3.5 top-2.5 text-muted" />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder={`Filter ${heading.toLowerCase()}…`}
            className="input pl-10"
          />
        </div>
      </div>

      {/* Category Filter Pills */}
      <div className="mt-6 flex flex-wrap gap-2">
        {categories.map(c => (
          <button
            key={c}
            onClick={() => setCat(c)}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
              cat === c
                ? 'bg-gradient-to-r from-indigo-600 to-cyan-500 text-white shadow-sm'
                : 'border border-line bg-surface text-muted hover:border-brand hover:text-ink'
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="card mt-10 p-10 text-center text-muted">
          No matching items for "{q}".
        </div>
      ) : (
        <div
          className={`mt-8 grid gap-5 ${
            variant === 'tile' ? 'sm:grid-cols-2 lg:grid-cols-3' : 'md:grid-cols-2'
          }`}
        >
          {filtered.map(it => (
            <button
              key={it.title}
              onClick={() => setSel(it)}
              className={`card group overflow-hidden text-left transition hover:-translate-y-1 hover:border-brand hover:shadow-md ${
                variant === 'row' ? 'flex flex-col sm:flex-row' : 'flex flex-col'
              }`}
            >
              <div
                className={`relative flex items-center justify-center overflow-hidden bg-gradient-to-br from-slate-900 via-indigo-950 to-cyan-950 text-cyan-300 ${
                  variant === 'tile' ? 'h-40' : 'h-32 w-full shrink-0 sm:h-auto sm:w-32'
                }`}
              >
                {it.image && (
                  <img
                    src={it.image}
                    alt=""
                    className="absolute inset-0 h-full w-full object-cover opacity-35 transition duration-300 group-hover:scale-105 group-hover:opacity-45"
                  />
                )}
                <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-white/15 bg-white/10 backdrop-blur">
                  <it.icon size={28} strokeWidth={1.7} />
                </div>
                {it.badge && variant === 'tile' && (
                  <span className="absolute right-3 top-3 rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white backdrop-blur">
                    {it.badge}
                  </span>
                )}
              </div>

              <div className="flex flex-1 flex-col justify-between p-5">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-brand">
                      {it.category}
                    </span>
                    {it.badge && variant === 'row' && (
                      <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                        {it.badge}
                      </span>
                    )}
                  </div>
                  <h3 className="mt-1.5 text-lg font-bold">{it.title}</h3>
                  <p className="mt-1.5 text-sm text-muted">{it.desc}</p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-brand">
                  Inspect capability <ArrowRight size={13} className="transition group-hover:translate-x-1" />
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      {sel && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setSel(null)}
        >
          <div
            className="card max-h-[90vh] w-full max-w-lg overflow-y-auto shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="relative flex items-center justify-between bg-gradient-to-r from-slate-900 via-indigo-950 to-cyan-950 px-6 py-5 text-white">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 text-cyan-300">
                  <sel.icon size={24} />
                </div>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
                    {sel.category}
                  </p>
                  <h2 className="text-xl font-bold">{sel.title}</h2>
                </div>
              </div>
              <button
                onClick={() => setSel(null)}
                aria-label="Close"
                className="rounded-xl p-1.5 text-slate-300 hover:bg-white/15 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6">
              <p className="text-sm leading-relaxed text-muted">{sel.detail}</p>
              {sel.highlights && (
                <ul className="mt-4 space-y-2 border-t border-line pt-4 text-sm">
                  {sel.highlights.map(h => (
                    <li key={h} className="flex items-start gap-2">
                      <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-brand" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button onClick={() => setSel(null)} className="btn-ghost w-full sm:w-auto">
                  Close
                </button>
                {sel.to && (
                  <Link to={sel.to} className="btn-primary w-full sm:w-auto">
                    Try in Workspace <ArrowRight size={16} />
                  </Link>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
