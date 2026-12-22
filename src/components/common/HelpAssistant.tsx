import { FormEvent, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, Loader2, MessageCircle, Send, X } from 'lucide-react'
import { sendAssistantMessage, AssistantMessage } from '../../services/api'

const quickLinks = [
  ['/features', 'Explore platform features'],
  ['/solutions', 'Browse industry solutions'],
  ['/app/datasets', 'Upload a CSV / Excel dataset'],
  ['/app/workspace', 'Open Dashboard Workspace'],
  ['/signin', 'Sign in to demo workspace'],
] as const

export function HelpAssistant() {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'navigation' | 'chat'>('navigation')
  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = useNavigate()
  const location = useLocation()
  const threadRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight })
  }, [messages, busy, mode])

  const sendMessage = async (event: FormEvent) => {
    event.preventDefault()
    const content = draft.trim()
    if (!content || busy) return

    const nextMessages: AssistantMessage[] = [
      ...messages,
      { role: 'user', content },
    ].slice(-12)
    setMessages(nextMessages)
    setDraft('')
    setError('')
    setBusy(true)

    try {
      const response = await sendAssistantMessage(nextMessages, location.pathname)
      setMessages([
        ...nextMessages,
        { role: 'assistant', content: response.reply },
      ])
    } catch (caught) {
      setMessages(nextMessages)
      setError(caught instanceof Error ? caught.message : 'The help assistant could not respond.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed bottom-4 right-4 z-40 sm:bottom-5 sm:right-5">
      {open && (
        <section
          aria-label="Queryvance AI Help"
          className="card mb-3 flex max-h-[min(78vh,38rem)] w-[calc(100vw-2rem)] max-w-sm flex-col overflow-hidden shadow-2xl"
        >
          <header className="flex items-center justify-between border-b border-line px-4 py-3">
            <div>
              <p className="font-bold">Queryvance AI Help</p>
              <p className="text-xs text-muted">Navigation and troubleshooting</p>
            </div>
            <button
              onClick={() => setOpen(false)}
              aria-label="Close help"
              className="rounded-lg p-1 text-muted hover:bg-elev hover:text-ink"
            >
              <X size={16} />
            </button>
          </header>

          <div className="grid grid-cols-2 gap-1 border-b border-line p-2">
            {(['navigation', 'chat'] as const).map(tab => (
              <button
                key={tab}
                type="button"
                onClick={() => setMode(tab)}
                className={`rounded-lg px-2 py-2 text-xs font-semibold capitalize ${
                  mode === tab ? 'bg-brand text-white' : 'text-muted hover:bg-elev'
                }`}
              >
                {tab === 'navigation' ? 'Quick navigation' : 'AI help'}
              </button>
            ))}
          </div>

          {mode === 'navigation' ? (
            <div className="overflow-y-auto p-3">
              <p className="mb-2 text-xs text-muted">
                Jump to a product overview or launch the interactive workspace.
              </p>
              <div className="space-y-1">
                {quickLinks.map(([to, label]) => (
                  <button
                    key={to}
                    onClick={() => {
                      go(to)
                      setOpen(false)
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-sm transition hover:bg-elev"
                  >
                    <span>{label}</span>
                    <ArrowRight size={14} className="text-brand" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              <div ref={threadRef} className="min-h-48 flex-1 space-y-3 overflow-y-auto p-3">
                {!messages.length && (
                  <p className="rounded-xl bg-elev p-3 text-sm text-muted">
                    Ask how a feature works or describe an upload, SQL, chart, document,
                    report, sign-in, or persistence issue. Include the exact error message
                    when you have one.
                  </p>
                )}
                {messages.map((message, index) => (
                  <div
                    key={`${index}-${message.role}`}
                    className={`whitespace-pre-wrap rounded-xl p-3 text-sm ${
                      message.role === 'user'
                        ? 'ml-6 bg-brand text-white'
                        : 'mr-4 bg-elev text-ink'
                    }`}
                  >
                    {message.content}
                  </div>
                ))}
                {busy && (
                  <div className="flex items-center gap-2 text-xs text-muted">
                    <Loader2 size={14} className="animate-spin" />
                    Checking the available guidance…
                  </div>
                )}
                {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
              </div>
              <form onSubmit={sendMessage} className="flex items-end gap-2 border-t border-line p-2">
                <label className="sr-only" htmlFor="assistant-message">Ask for help</label>
                <textarea
                  id="assistant-message"
                  value={draft}
                  onChange={event => setDraft(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      event.currentTarget.form?.requestSubmit()
                    }
                  }}
                  rows={2}
                  maxLength={4000}
                  placeholder="Ask a question or paste an exact error…"
                  className="input max-h-28 min-h-10 resize-y text-sm"
                  disabled={busy}
                />
                <button
                  type="submit"
                  aria-label="Send message"
                  disabled={busy || !draft.trim()}
                  className="btn-primary h-10 w-10 shrink-0 justify-center px-0"
                >
                  {busy ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                </button>
              </form>
            </>
          )}
        </section>
      )}
      <button
        onClick={() => setOpen(value => !value)}
        aria-label="Website help"
        aria-expanded={open}
        className="ml-auto flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-r from-indigo-600 to-cyan-500 text-white shadow-lg transition hover:scale-105"
      >
        {open ? <X size={20} /> : <MessageCircle size={20} />}
      </button>
    </div>
  )
}
