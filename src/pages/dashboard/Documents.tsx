import { FormEvent, useState } from 'react'
import { Bot, FileText, Send, Trash2, Upload } from 'lucide-react'
import { DemoBadge } from '../../components/common/ui'
import { useWorkspace } from '../../context/WorkspaceContext'
import { searchDocuments } from '../../services/data-processing/analytics'
import { DocumentItem } from '../../types/workspace'

function makeChunks(text: string) {
  const blocks = text
    .split(/\n{2,}/)
    .map(b => b.trim())
    .filter(Boolean)
  if (!blocks.length && text.trim()) {
    return [{ id: 'chunk-1', heading: 'Document Content', text: text.trim(), page: 1 }]
  }
  return blocks.map((b, idx) => ({
    id: `chunk-${idx + 1}`,
    heading: b.split('\n')[0].replace(/^#+\s*/, '').slice(0, 60) || `Section ${idx + 1}`,
    text: b,
    page: Math.floor(idx / 3) + 1,
  }))
}

async function parseDocumentFile(file: File): Promise<DocumentItem> {
  const ext = (file.name.split('.').pop()?.toLowerCase() ?? 'txt') as DocumentItem['type']
  let content = ''
  let extractionNote: string | undefined

  if (ext === 'pdf') {
    const buf = await file.arrayBuffer()
    const raw = new TextDecoder('latin1').decode(buf)
    const printable = raw.match(/[A-Za-z0-9 ,.;:!?'"()\-/%]{24,}/g) ?? []
    content = printable.join('\n\n').slice(0, 20000)
    if (!content) {
      content = `Uploaded PDF "${file.name}" (${Math.round(file.size / 1024)} KB). Binary or scanned PDF text extraction requires the FastAPI OCR/RAG backend.`
      extractionNote = 'Binary/scanned PDF: connect FastAPI RAG backend for full OCR parsing.'
    } else {
      extractionNote = 'Extracted printable text streams locally; full layout parsing requires FastAPI RAG.'
    }
  } else if (ext === 'docx') {
    content = `Uploaded DOCX "${file.name}" (${Math.round(file.size / 1024)} KB). Full OOXML paragraph extraction requires the FastAPI backend; convert to TXT or MD for immediate local indexing.`
    extractionNote = 'DOCX binary requires FastAPI backend for full text extraction.'
  } else {
    content = await file.text()
  }

  return {
    id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    name: file.name,
    type: ['pdf', 'docx', 'txt', 'md', 'csv', 'json'].includes(ext) ? ext : 'txt',
    sizeBytes: file.size,
    uploadedAt: new Date().toISOString(),
    content,
    chunks: makeChunks(content),
    isSample: false,
    extractionNote,
  }
}

export default function Documents() {
  const { documents, addDocument, removeDocument } = useWorkspace()
  const [selectedId, setSelectedId] = useState(documents[0]?.id ?? '')
  const [question, setQuestion] = useState('')
  const [result, setResult] = useState<ReturnType<typeof searchDocuments> | null>(null)

  const activeDoc = documents.find(d => d.id === selectedId) ?? documents[0]

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length) return
    const doc = await parseDocumentFile(files[0])
    addDocument(doc)
    setSelectedId(doc.id)
  }

  const handleAsk = (e?: FormEvent, preset?: string) => {
    e?.preventDefault()
    const q = (preset ?? question).trim()
    if (!q) return
    setQuestion(q)
    setResult(searchDocuments(documents, q))
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Document Library</h1>
        <p className="mt-1 text-sm text-muted">
          Upload briefs, policies, and notes, inspect indexed sections, and query them with citations.
        </p>
      </div>

      {/* Upload */}
      <label className="card flex cursor-pointer flex-col items-center gap-2 border-2 border-dashed p-5 text-center transition hover:border-brand sm:p-6">
        <Upload className="text-brand" size={22} />
        <p className="font-semibold">Upload TXT, MD, CSV, JSON, PDF, or DOCX</p>
        <p className="text-xs text-muted">
          Text & Markdown files are indexed immediately in your browser for cited search.
        </p>
        <input
          type="file"
          accept=".txt,.md,.csv,.json,.pdf,.docx"
          className="hidden"
          onChange={e => handleFiles(e.target.files)}
        />
      </label>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Document List */}
        <div className="card min-w-0 space-y-2 p-4 lg:col-span-4">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">
            Indexed Documents ({documents.length})
          </p>
          {documents.map(doc => (
            <div
              key={doc.id}
              className={`flex items-start justify-between gap-2 rounded-lg border p-3 transition ${
                activeDoc?.id === doc.id
                  ? 'border-brand bg-elev'
                  : 'border-line hover:border-brand/50'
              }`}
            >
              <button
                onClick={() => setSelectedId(doc.id)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex items-center gap-2">
                  <FileText size={15} className="shrink-0 text-brand" />
                  <span className="truncate text-sm font-semibold">{doc.name}</span>
                </div>
                <p className="mt-1 text-xs text-muted">
                  {doc.type.toUpperCase()} · {(doc.sizeBytes / 1024).toFixed(1)} KB ·{' '}
                  {doc.chunks.length} sections
                </p>
              </button>
              {documents.length > 1 && (
                <button
                  onClick={() => removeDocument(doc.id)}
                  aria-label={`Remove ${doc.name}`}
                  className="rounded p-1 text-muted hover:text-red-600"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Document Viewer */}
        <div className="card min-w-0 p-4 sm:p-5 lg:col-span-8">
          {activeDoc ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                <div>
                  <h2 className="font-bold">{activeDoc.name}</h2>
                  <p className="text-xs text-muted">
                    {activeDoc.chunks.length} indexed passage(s)
                  </p>
                </div>
                {activeDoc.isSample && <DemoBadge label="Sample doc" />}
              </div>
              {activeDoc.extractionNote && (
                <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  {activeDoc.extractionNote}
                </p>
              )}
              <div className="mt-4 max-h-80 space-y-3 overflow-y-auto pr-1">
                {activeDoc.chunks.map(ch => (
                  <div key={ch.id} className="rounded-lg border border-line bg-bg p-3">
                    <div className="flex items-center justify-between text-xs text-muted">
                      <span className="font-bold text-ink">{ch.heading}</span>
                      <span>Page {ch.page}</span>
                    </div>
                    <p className="mt-1.5 whitespace-pre-line text-sm text-muted">{ch.text}</p>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="text-sm text-muted">Select a document to inspect its indexed passages.</p>
          )}
        </div>
      </div>

      {/* Knowledge Assistant */}
      <div className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold">
            <Bot size={18} className="text-brand" />
            <span>Knowledge Assistant</span>
            <DemoBadge label="Local passage retrieval" />
          </div>
          <span className="text-xs text-muted">
            Answers cite matching document sections (upgrades to vector RAG with FastAPI)
          </span>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {[
            'Why is SMB monthly churn high?',
            'What happened with Industrial Hub returns?',
            'Which carrier lane failed the SLA threshold?',
          ].map(preset => (
            <button
              key={preset}
              type="button"
              onClick={() => handleAsk(undefined, preset)}
              className="btn-soft py-1.5 text-xs"
            >
              {preset}
            </button>
          ))}
        </div>

        <form onSubmit={handleAsk} className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            value={question}
            onChange={e => setQuestion(e.target.value)}
            className="input flex-1"
            placeholder="Ask a question across your document library…"
          />
          <button type="submit" className="btn-primary w-full shrink-0 sm:w-auto">
            <Send size={15} /> Search
          </button>
        </form>

        {result && (
          <div className="mt-4 space-y-3 rounded-xl border border-line bg-bg p-4">
            <p className="text-sm font-medium">{result.answer}</p>
            {result.citations.length > 0 && (
              <div className="space-y-2 border-t border-line pt-3">
                <p className="text-xs font-bold uppercase tracking-wider text-muted">
                  Cited Passages
                </p>
                {result.citations.map((c, idx) => (
                  <div key={idx} className="rounded-lg border border-line bg-surface p-3 text-xs">
                    <div className="flex items-center justify-between font-semibold text-brand">
                      <span>
                        {c.docName} — {c.heading}
                      </span>
                      <span>Page {c.page}</span>
                    </div>
                    <p className="mt-1 text-muted">{c.excerpt}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
