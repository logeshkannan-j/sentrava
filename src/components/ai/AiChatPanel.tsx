import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronRight, Copy, Download, Eye, FileText, Loader2, Mic, Paperclip, Pencil, Send, Square, Volume2, X } from 'lucide-react'
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { aiLanguages, type AiLanguage } from '../../lib/ai-presets'
import { createRecord, downloadDownloadDocument, getAiBriefing, getAiStatus, isInlinePreviewable, openAttachmentTab, viewDownloadDocument } from '../../lib/api'
import { useApp } from '../../lib/app-context'
import { useCopyToClipboard, useMediaQuery } from '../../lib/hooks'
import { getNav } from '../../lib/navigation'
import type { AiAsk, AiBriefing, AiMessage, AiProposal, AiReference, AiStatus, AiStep, CreateRecordInput, PromptAction, SourceRef } from '../../lib/types'
import { cn, formatDate, formatTime, statusTone } from '../../lib/utils'
import { Badge, Button, ButtonLink, IconButton, SignMark } from '../ui/primitives'
import { DetailGrid } from '../ui/tabs'
import { InlineAlert, Skeleton } from '../ui/states'
import { useToast } from '../ui/toast'
import { BiggieBadge } from './BiggieBadge'
import { pageSuggestions } from './biggie-tips'
import type { useAiChat } from './use-ai-chat'

type Chat = ReturnType<typeof useAiChat>
type Ask = (prompt: string) => void

// ---------------------------------------------------------------------------------------------------------
// Words

/** "pending_approval" → "Pending approval": record words as people say them. */
function words(value?: string | null): string {
  const text = String(value ?? '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  return text ? `${text[0].toUpperCase()}${text.slice(1)}` : ''
}

const STEP_WORD: Record<string, string> = {
  records: 'Records', report: 'Report', guidance: 'Safety guidance', procedure: 'Procedure', checklist: 'Checklist', calculation: 'Worked out', document: 'Uploaded document',
}
const REFERENCE_WORD: Record<string, string> = {
  procedure: 'Procedure', checklist: 'Checklist', guidance: 'Safety guidance', report: 'Report', document: 'Uploaded document',
}

/** The plain line that says which brain writes the answers. */
function brainLine(status?: AiStatus): string {
  const model = status && (status.engine === 'model' || (status.engine === undefined && status.configured))
  if (model) return `Answers are written by ${status.label?.trim() || status.model}, from this site’s records.`
  return 'Answers come from this site’s records and SANTRA’s safety knowledge.'
}

/** What went wrong with a message, in words for site staff, with what to do next. */
function friendlyError(message: string): string {
  if (/fetch|network|ECONN|unavailable|did not respond|timed? ?out|offline|server isn/i.test(message)) {
    return 'SANTRA’s server could not be reached. Check your connection, then send it again.'
  }
  if (/\b(401|403)\b|sign in|signed in|session|not allowed|permission/i.test(message)) {
    return 'Your sign-in may have ended. Sign in again, then send it again.'
  }
  return 'Something went wrong while the answer was being prepared. Send it again in a moment.'
}

// ---------------------------------------------------------------------------------------------------------
// Formatting an answer: paragraphs, lists, bold, headings and small tables. Nothing from the answer is ever
// treated as HTML.

type Block =
  | { kind: 'p'; text: string }
  | { kind: 'h'; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[]; start: number }
  | { kind: 'table'; head: string[]; rows: string[][] }

const BULLET = /^\s*(?:•\s*|[-*–]\s+)(.+)$/
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.+)$/
const HEADING = /^\s*#{1,4}\s+(.+)$/
const WHOLE_BOLD = /^\s*\*\*([^*]+)\*\*:?\s*$/
const TABLE_ROW = /^\s*\|.*\|\s*$/
const TABLE_RULE = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*(?::?-{2,}:?\s*)?\|?\s*$/

const splitRow = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim())

function parseBlocks(content: string): Block[] {
  const blocks: Block[] = []
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) {
      index += 1
      continue
    }
    if (TABLE_ROW.test(line)) {
      const rows: string[][] = []
      while (index < lines.length && TABLE_ROW.test(lines[index])) {
        if (!TABLE_RULE.test(lines[index])) rows.push(splitRow(lines[index]))
        index += 1
      }
      if (rows.length) blocks.push({ kind: 'table', head: rows[0], rows: rows.slice(1) })
      continue
    }
    if (BULLET.test(line) && !WHOLE_BOLD.test(line)) {
      const items: string[] = []
      let match: RegExpExecArray | null
      while (index < lines.length && !WHOLE_BOLD.test(lines[index]) && (match = BULLET.exec(lines[index]))) {
        items.push(match[1].trim())
        index += 1
      }
      blocks.push({ kind: 'ul', items })
      continue
    }
    const numbered = NUMBERED.exec(line)
    if (numbered) {
      const items: string[] = []
      let match: RegExpExecArray | null
      while (index < lines.length && (match = NUMBERED.exec(lines[index]))) {
        items.push(match[2].trim())
        index += 1
      }
      blocks.push({ kind: 'ol', items, start: Number(numbered[1]) || 1 })
      continue
    }
    const heading = HEADING.exec(line) ?? WHOLE_BOLD.exec(line)
    blocks.push(heading ? { kind: 'h', text: heading[1].trim() } : { kind: 'p', text: line.trim() })
    index += 1
  }
  return blocks
}

/** A line of text with its **bold** parts. */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  return (
    <>
      {parts.map((part, index) => (part.length > 4 && part.startsWith('**') && part.endsWith('**')
        ? <strong key={index} className="font-semibold text-ink">{part.slice(2, -2)}</strong>
        : <Fragment key={index}>{part}</Fragment>))}
    </>
  )
}

function RichText({ content }: { content: string }) {
  const blocks = useMemo(() => parseBlocks(content), [content])
  return (
    <div className="max-w-[70ch] space-y-3 text-body leading-relaxed text-ink [overflow-wrap:anywhere]">
      {blocks.map((block, index) => {
        if (block.kind === 'h') return <p key={index} className="pt-1 font-semibold text-ink"><Inline text={block.text} /></p>
        if (block.kind === 'p') return <p key={index}><Inline text={block.text} /></p>
        if (block.kind === 'ul') {
          return (
            <ul key={index} className="space-y-1.5">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex} className="flex gap-2.5">
                  <span className="mt-[0.8em] h-px w-2.5 shrink-0 bg-ink-3" aria-hidden="true" />
                  <span className="min-w-0"><Inline text={item} /></span>
                </li>
              ))}
            </ul>
          )
        }
        if (block.kind === 'ol') {
          return (
            <ol key={index} start={block.start} className="list-decimal space-y-1.5 pl-6 marker:text-ink-2">
              {block.items.map((item, itemIndex) => <li key={itemIndex} className="pl-1"><Inline text={item} /></li>)}
            </ol>
          )
        }
        return (
          <div key={index} className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full border-collapse text-ui">
              <thead className="bg-surface-2">
                <tr>{block.head.map((cell, cellIndex) => <th key={cellIndex} scope="col" className="px-3 py-2 text-left text-meta font-semibold text-ink-2"><Inline text={cell} /></th>)}</tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={rowIndex} className="border-t border-line-soft">
                    {row.map((cell, cellIndex) => <td key={cellIndex} className="px-3 py-2 align-top text-ink"><Inline text={cell} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------
// What comes with an answer

function normalizeSources(raw: unknown): SourceRef[] {
  if (!Array.isArray(raw)) return []
  return raw.map((item): SourceRef => {
    if (typeof item === 'string') return { id: '', code: item, name: '', module: '', type: '', status: '' }
    const source = (item && typeof item === 'object' ? item : {}) as Partial<SourceRef>
    return { id: source.id ?? '', code: source.code ?? '', name: source.name ?? '', module: source.module ?? '', type: source.type ?? '', status: source.status ?? '', dueDate: source.dueDate }
  }).filter((source) => source.code || source.name)
}

const listOf = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])

function Checked({ steps }: { steps: AiStep[] }) {
  return (
    <details className="group">
      <summary className="-mx-2 flex min-h-10 w-fit cursor-pointer list-none items-center gap-1.5 rounded-lg px-2 text-label font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
        <ChevronRight size={16} className="text-ink-3 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
        What I checked
        <span className="font-normal text-ink-3">{steps.length === 1 ? '1 step' : `${steps.length} steps`}</span>
      </summary>
      <ol className="mb-1 ml-2 mt-1 space-y-2 border-l border-line pl-4">
        {steps.map((step, index) => (
          <li key={index} className="text-label text-ink-2">
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-semibold text-ink">{step.label}</span>
              {STEP_WORD[step.kind] && <span className="text-meta text-ink-3">{STEP_WORD[step.kind]}</span>}
            </span>
            {step.detail && <span className="block">{step.detail}</span>}
          </li>
        ))}
      </ol>
    </details>
  )
}

function From({ references }: { references: AiReference[] }) {
  const toast = useToast()
  const [busyId, setBusyId] = useState<string | null>(null)

  const open = async (reference: AiReference) => {
    if (!reference.documentId || busyId) return
    const tab = openAttachmentTab()
    setBusyId(reference.documentId)
    try {
      const result = await viewDownloadDocument(reference.documentId, reference.fileName || reference.title, tab)
      if (result === 'downloaded') {
        toast.toast({ title: 'Preview saved as a download', description: 'Your browser blocked the new tab, so the file was downloaded instead.', variant: 'info' })
      }
    } catch (caught) {
      try { tab?.close() } catch { /* tab may already be closed */ }
      toast.error('Could not open the document', (caught as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  const download = async (reference: AiReference) => {
    if (!reference.documentId || busyId) return
    setBusyId(reference.documentId)
    try {
      await downloadDownloadDocument(reference.documentId, reference.fileName || reference.title)
      toast.success('Download started', reference.fileName || reference.title)
    } catch (caught) {
      toast.error('Download failed', (caught as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div>
      <p className="text-label font-semibold text-ink-2">From</p>
      <ul className="mt-1 space-y-1.5">
        {references.map((reference, index) => {
          const busy = Boolean(reference.documentId) && busyId === reference.documentId
          const canOpen = Boolean(reference.documentId) && isInlinePreviewable(reference.mimeType ?? '')
          const staticHref = !reference.documentId && reference.url ? reference.url : null
          const referenceWord = reference.kind === 'document' && staticHref ? 'Downloads form' : REFERENCE_WORD[reference.kind]
          return (
            <li key={`${reference.documentId ?? reference.title}-${index}`} className="flex gap-2 text-label">
              <FileText size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
              <span className="min-w-0">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-ink">{reference.title}</span>
                  {referenceWord && <span className="text-meta text-ink-3">{referenceWord}</span>}
                </span>
                {reference.note && <span className="block text-ink-2">{reference.note}</span>}
                {reference.documentId && (
                  <span className="mt-1.5 flex flex-wrap items-center gap-2">
                    {canOpen && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void open(reference)}
                        aria-label={`Open ${reference.fileName || reference.title}`}
                        icon={busy ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                      >
                        Open
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void download(reference)}
                      aria-label={`Download ${reference.fileName || reference.title}`}
                      icon={busy ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
                    >
                      Download
                    </Button>
                  </span>
                )}
                {staticHref && (
                  <span className="mt-1.5 flex flex-wrap items-center gap-2">
                    <ButtonLink
                      href={staticHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      variant="secondary"
                      size="sm"
                      aria-label={`Open ${reference.fileName || reference.title}`}
                    >
                      <Eye size={14} aria-hidden="true" />
                      Open
                    </ButtonLink>
                    <ButtonLink
                      href={staticHref}
                      download={reference.fileName || reference.title}
                      variant="secondary"
                      size="sm"
                      aria-label={`Download ${reference.fileName || reference.title}`}
                    >
                      <Download size={14} aria-hidden="true" />
                      Download
                    </ButtonLink>
                  </span>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const RECORDS_SHOWN = 5

function RecordsUsed({ sources, onOpen }: { sources: SourceRef[]; onOpen: (source: SourceRef) => void }) {
  const [all, setAll] = useState(false)
  const shown = all ? sources : sources.slice(0, RECORDS_SHOWN)
  return (
    <div>
      <p className="text-label font-semibold text-ink-2">Records used</p>
      <ul className="mt-1.5 divide-y divide-line-soft border-y border-line-soft">
        {shown.map((source, index) => {
          const row = (
            <>
              {source.code && <span className="tabular shrink-0 text-label font-semibold text-ink-2">{source.code}</span>}
              <span className="min-w-0 flex-1 truncate text-ui text-ink">{source.name || source.code}</span>
              {source.status && <Badge tone={statusTone(source.status)} className="shrink-0">{words(source.status)}</Badge>}
              {source.id && <ChevronRight size={16} className="shrink-0 text-ink-3" aria-hidden="true" />}
            </>
          )
          return (
            <li key={`${source.id || source.code}-${index}`}>
              {source.id ? (
                <button
                  type="button"
                  onClick={() => onOpen(source)}
                  className="flex min-h-11 w-full cursor-pointer items-center gap-3 px-1 py-2 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
                >
                  {row}
                </button>
              ) : (
                <div className="flex min-h-11 items-center gap-3 px-1 py-2">{row}</div>
              )}
            </li>
          )
        })}
      </ul>
      {!all && sources.length > RECORDS_SHOWN && (
        <Button variant="ghost" size="md" className="-ml-2 mt-1 px-2" onClick={() => setAll(true)}>
          Show {sources.length - RECORDS_SHOWN} more
        </Button>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------
// A drafted record: nothing is saved until the person presses "Save record".

type DraftOutcome = { state: 'saved'; id: string; code: string; type: string; module: string } | { state: 'discarded' }
const draftKey = (messageId: string) => `sentrava.biggie.draft:${messageId}`
const PRIORITIES = ['Low', 'Medium', 'High', 'Critical']

function readOutcome(messageId: string): DraftOutcome | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(draftKey(messageId)) ?? 'null') as DraftOutcome | null
    return value && (value.state === 'saved' || value.state === 'discarded') ? value : null
  } catch {
    return null
  }
}

function writeOutcome(messageId: string, outcome: DraftOutcome) {
  try {
    window.localStorage.setItem(draftKey(messageId), JSON.stringify(outcome))
  } catch {
    /* storage unavailable: the card still shows the outcome until the page is reloaded */
  }
}

function DraftCard({ messageId, proposal }: { messageId: string; proposal: AiProposal }) {
  const { projectId, openRecord } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const fieldId = useId()
  const [outcome, setOutcome] = useState<DraftOutcome | null>(() => readOutcome(messageId))
  const [payload, setPayload] = useState<CreateRecordInput>(() => ({ ...proposal.payload }))
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const readOnly = projectId === 'all'
  const complete = Boolean(payload.name.trim() && payload.owner.trim() && payload.date)

  const change = (field: keyof CreateRecordInput) => (event: { target: { value: string } }) => {
    const value = event.target.value
    setPayload((current) => ({ ...current, [field]: value }))
  }

  const save = async () => {
    if (readOnly || !complete) return
    setSaving(true)
    setError('')
    try {
      const { record } = await createRecord({ ...payload, name: payload.name.trim(), owner: payload.owner.trim() })
      const next: DraftOutcome = { state: 'saved', id: record.id, code: record.code, type: record.type, module: record.module }
      writeOutcome(messageId, next)
      setOutcome(next)
      setEditing(false)
      toast.success('Record saved', `${record.code} is saved as a draft. Its approval steps still apply.`)
      queryClient.invalidateQueries({ queryKey: ['records'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard', projectId] })
      queryClient.invalidateQueries({ queryKey: ['overview', projectId] })
      queryClient.invalidateQueries({ queryKey: ['audit', projectId] })
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : 'The record was not saved.')
    } finally {
      setSaving(false)
    }
  }

  const discard = () => {
    const next: DraftOutcome = { state: 'discarded' }
    writeOutcome(messageId, next)
    setOutcome(next)
    setEditing(false)
  }

  if (outcome?.state === 'discarded') {
    return <p className="text-label text-ink-3">Draft discarded. Nothing was saved.</p>
  }

  if (outcome?.state === 'saved') {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-lg bg-surface-2 px-4 py-3">
        <SignMark tone="success" size={12} />
        <span className="text-ui text-ink">Saved as <span className="tabular font-semibold">{outcome.code}</span></span>
        <Button variant="secondary" size="md" className="ml-auto" onClick={() => openRecord({ id: outcome.id, type: outcome.type, module: outcome.module })}>
          Open record
        </Button>
      </div>
    )
  }

  return (
    <section aria-label="Draft record" className="rounded-lg bg-surface-2 p-4">
      <p className="text-label font-semibold text-ink-2">Draft record, not saved yet</p>
      <p className="mt-1 font-display text-sub font-semibold leading-snug text-ink">{payload.name || 'Untitled'}</p>
      <p className="text-label text-ink-2">{proposal.label}, {proposal.projectName}</p>

      {editing ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor={`${fieldId}-name`} className="label">Title</label>
            <input id={`${fieldId}-name`} className="field" value={payload.name} onChange={change('name')} />
          </div>
          <div>
            <label htmlFor={`${fieldId}-owner`} className="label">Owner</label>
            <input id={`${fieldId}-owner`} className="field" value={payload.owner} onChange={change('owner')} />
          </div>
          <div>
            <label htmlFor={`${fieldId}-priority`} className="label">Priority</label>
            <select id={`${fieldId}-priority`} className="field" value={payload.priority ?? 'Medium'} onChange={change('priority')}>
              {PRIORITIES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${fieldId}-date`} className="label">Due date</label>
            <input id={`${fieldId}-date`} type="date" className="field" value={payload.date} onChange={change('date')} />
          </div>
          <div>
            <label htmlFor={`${fieldId}-location`} className="label">Location</label>
            <input id={`${fieldId}-location`} className="field" value={payload.location ?? ''} onChange={change('location')} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor={`${fieldId}-description`} className="label">Details</label>
            <textarea id={`${fieldId}-description`} rows={3} className="field" value={payload.description ?? ''} onChange={change('description')} />
          </div>
        </div>
      ) : (
        <>
          <DetailGrid
            className="mt-4 gap-y-3"
            items={[
              { label: 'Type', value: words(payload.type) },
              { label: 'Owner', value: payload.owner || '—' },
              { label: 'Priority', value: payload.priority ?? 'Medium' },
              { label: 'Due date', value: formatDate(payload.date) },
              ...(payload.location ? [{ label: 'Location', value: payload.location }] : []),
              { label: 'Status when saved', value: words(payload.status) },
            ]}
          />
          {payload.description && <p className="mt-3 max-w-[70ch] text-ui text-ink-2">{payload.description}</p>}
        </>
      )}

      {error && (
        <div className="mt-4">
          <InlineAlert tone="critical" title="The record was not saved">{friendlyError(error)}</InlineAlert>
        </div>
      )}
      {readOnly && (
        <p className="mt-4 text-label text-ink-2">To save it, choose one project at the top of the screen. All projects together can only be read.</p>
      )}
      {editing && !complete && <p className="mt-4 text-label text-ink-2">A title, an owner and a due date are needed to save it.</p>}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="primary" loading={saving} disabled={readOnly || !complete} onClick={() => void save()} icon={<Check size={16} aria-hidden="true" />}>
          Save record
        </Button>
        <Button variant="secondary" onClick={() => setEditing((current) => !current)} icon={editing ? undefined : <Pencil size={16} aria-hidden="true" />}>
          {editing ? 'Done' : 'Change'}
        </Button>
        <Button variant="ghost" onClick={discard}>Discard</Button>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------------------
// Reading an answer aloud

function useSpeech(language: AiLanguage) {
  const available = typeof window !== 'undefined' && 'speechSynthesis' in window
  const [speakingId, setSpeakingId] = useState<string | null>(null)
  useEffect(() => () => {
    if (available) window.speechSynthesis.cancel()
  }, [available])
  const toggle = useCallback((message: AiMessage) => {
    if (!available) return
    const synth = window.speechSynthesis
    synth.cancel()
    if (speakingId === message.id) {
      setSpeakingId(null)
      return
    }
    const utterance = new SpeechSynthesisUtterance(message.content.replace(/[•*#|]/g, ' '))
    const lang = String(message.meta?.language ?? language)
    utterance.lang = lang === 'ta' ? 'ta-IN' : 'en-IN'
    const done = () => setSpeakingId((current) => (current === message.id ? null : current))
    utterance.onend = done
    utterance.onerror = done
    setSpeakingId(message.id)
    synth.speak(utterance)
  }, [available, language, speakingId])
  return { available, speakingId, toggle }
}

// ---------------------------------------------------------------------------------------------------------
// One message

function Answer({ message, isLast, sending, onAsk, onNavigate, onOpenRecord, copied, onCopy, speech }: {
  message: AiMessage
  isLast: boolean
  sending: boolean
  onAsk: Ask
  onNavigate: (key: string) => void
  onOpenRecord: (source: SourceRef) => void
  copied: boolean
  onCopy: (message: AiMessage) => void
  speech: ReturnType<typeof useSpeech>
}) {
  const meta = message.meta ?? {}
  const sources = normalizeSources(meta.sources)
  const steps = listOf<AiStep>(meta.steps).filter((step) => step && step.label)
  const references = listOf<AiReference>(meta.references).filter((reference) => reference && reference.title)
  const actions = listOf<PromptAction>(meta.suggestedActions).filter((action) => action && action.label)
  const proposal = meta.proposal && typeof meta.proposal === 'object' && (meta.proposal as AiProposal).payload ? (meta.proposal as AiProposal) : null
  const ask = meta.ask && typeof meta.ask === 'object' && (meta.ask as AiAsk).question ? (meta.ask as AiAsk) : null
  const options = listOf<string>(ask?.options).filter((option) => typeof option === 'string' && option.trim())
  const speaking = speech.speakingId === message.id

  return (
    <article aria-label={`Biggie’s answer, ${formatTime(message.createdAt)}`} className="min-w-0">
      <div className="mb-2 flex items-center gap-2.5">
        <BiggieBadge size={28} />
        <span className="text-label font-semibold text-ink">Biggie</span>
        <span className="text-meta text-ink-3">{formatTime(message.createdAt)}</span>
      </div>
      <RichText content={message.content} />

      <div className="mt-4 max-w-[70ch] space-y-4 empty:hidden">
        {ask && isLast && (
          <div>
            {!message.content.includes(ask.question) && <p className="text-body font-semibold text-ink">{ask.question}</p>}
            {options.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {options.map((option) => (
                  <Button key={option} variant="secondary" size="md" disabled={sending} onClick={() => onAsk(option)}>{option}</Button>
                ))}
              </div>
            )}
          </div>
        )}
        {proposal && <DraftCard messageId={message.id} proposal={proposal} />}
        {sources.length > 0 && <RecordsUsed sources={sources} onOpen={onOpenRecord} />}
        {references.length > 0 && <From references={references} />}
        {steps.length > 0 && <Checked steps={steps} />}
        {actions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {actions.map((action, index) => (
              <Button
                key={`${action.label}-${index}`}
                variant="secondary"
                size="md"
                disabled={sending && action.action !== 'navigate'}
                onClick={() => (action.action === 'navigate' && action.target ? onNavigate(action.target) : onAsk(action.prompt ?? action.label))}
              >
                {action.label}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="-ml-2.5 mt-2 flex items-center gap-1">
        <IconButton label={copied ? 'Answer copied' : 'Copy answer'} onClick={() => onCopy(message)}>
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
        </IconButton>
        {speech.available && (
          <IconButton label={speaking ? 'Stop reading' : 'Read aloud'} aria-pressed={speaking} active={speaking} onClick={() => speech.toggle(message)}>
            {speaking ? <Square size={14} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
          </IconButton>
        )}
      </div>
    </article>
  )
}

function Question({ message }: { message: AiMessage }) {
  return (
    <div className="flex flex-col items-end">
      <div className="max-w-[85%] whitespace-pre-wrap rounded-lg bg-surface-3 px-4 py-2.5 text-body leading-relaxed text-ink [overflow-wrap:anywhere] sm:max-w-[75%]">
        {message.content}
      </div>
      <span className="mt-1 text-meta text-ink-3">{formatTime(message.createdAt)}</span>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------
// Before the first message: the briefing, or questions for the page the person is on

function SuggestionRow({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-left text-ui text-ink hover:border-line-strong hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-default disabled:opacity-50"
    >
      <span className="min-w-0 flex-1">{label}</span>
      <ChevronRight size={16} className="shrink-0 text-ink-3" aria-hidden="true" />
    </button>
  )
}

function Briefing({ briefing, sending, onAsk, onNavigate }: { briefing: AiBriefing; sending: boolean; onAsk: Ask; onNavigate: (key: string) => void }) {
  const items = listOf<AiBriefing['items'][number]>(briefing.items).filter((item) => item && item.title).slice(0, 6)
  const questions = listOf<string>(briefing.questions).filter((question) => typeof question === 'string' && question.trim()).slice(0, 4)
  return (
    <section aria-label="Today’s briefing" className="mt-6 first:mt-0">
      <h3 className="max-w-[70ch] font-display text-title font-semibold leading-snug text-ink">{briefing.headline}</h3>
      {items.length > 0 && (
        <ul className="mt-3 divide-y divide-line-soft border-y border-line-soft">
          {items.map((item, index) => (
            <li key={`${item.title}-${index}`} className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3">
              <SignMark tone={item.tone} size={12} className="mt-1.5" />
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-ui font-semibold text-ink">{item.title}</p>
                {item.detail && <p className="text-label text-ink-2">{item.detail}</p>}
              </div>
              {item.action && (
                <Button
                  variant="secondary"
                  size="md"
                  className="ml-6 sm:ml-0"
                  disabled={sending && item.action.action !== 'navigate'}
                  onClick={() => {
                    const action = item.action as PromptAction
                    if (action.action === 'navigate' && action.target) onNavigate(action.target)
                    else onAsk(action.prompt ?? action.label)
                  }}
                >
                  {item.action.label}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {questions.length > 0 && (
        <>
          <p className="mt-6 text-label font-semibold text-ink-2">You can also ask</p>
          <div className="mt-2 grid gap-2">
            {questions.map((question) => <SuggestionRow key={question} label={question} disabled={sending} onClick={() => onAsk(question)} />)}
          </div>
        </>
      )}
    </section>
  )
}

function Welcome({ compact, sending, onAsk, onNavigate, hint }: { compact: boolean; sending: boolean; onAsk: Ask; onNavigate: (key: string) => void; hint?: ReactNode }) {
  const { projectId, activeNav } = useApp()
  const briefingQuery = useQuery({
    queryKey: ['ai-briefing', projectId, activeNav],
    queryFn: ({ signal }) => getAiBriefing(activeNav, signal),
    retry: false,
    staleTime: 60_000,
  })
  const page = getNav(activeNav)
  const suggestions = pageSuggestions({ key: page.key, label: page.label, kind: page.kind, group: page.group }, null, compact ? 4 : 5)
  const briefing = briefingQuery.data
  const hasBriefing = Boolean(briefing?.headline)

  return (
    <div className="mx-auto w-full max-w-3xl">
      {/* The drawer's header already names Biggie, so only the full page shows who is answering. */}
      {!compact && (
        <div className="mb-1 flex items-center gap-3">
          <BiggieBadge size={44} />
          <div className="min-w-0">
            <p className="font-display text-sub font-semibold leading-tight text-ink">Biggie</p>
            <p className="text-label text-ink-2">Site safety assistant</p>
          </div>
        </div>
      )}

      {briefingQuery.isLoading ? (
        <div className="mt-6 space-y-3 first:mt-0" aria-label="Loading today’s briefing">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-5/6" />
        </div>
      ) : hasBriefing && briefing ? (
        <Briefing briefing={briefing} sending={sending} onAsk={onAsk} onNavigate={onNavigate} />
      ) : (
        <div className="mt-5 first:mt-0">
          <p className="max-w-[60ch] text-body leading-relaxed text-ink-2">
            Ask about this page or anything on site, in English, தமிழ் or Tanglish. I answer from the site’s records and show what I checked.
          </p>
          <p className="mt-6 text-label font-semibold text-ink-2">{page.key === 'ai' || page.key === 'dashboard' ? 'You could ask' : `For ${page.label}`}</p>
          <div className="mt-2 grid gap-2">
            {suggestions.map((item) => <SuggestionRow key={item.label} label={item.label} disabled={sending} onClick={() => onAsk(item.prompt)} />)}
          </div>
        </div>
      )}
      {hint}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------
// Writing a message

interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  continuous: boolean
  start: () => void
  stop: () => void
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((event: { error?: string }) => void) | null
  onend: (() => void) | null
}

function getRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null
  const scope = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

interface Attachment { id: string; name: string; content: string }

const ATTACH_TYPES = '.txt,.md,.csv,.json,.log,text/plain,text/csv,text/markdown'
const MAX_ATTACHMENTS = 4
const MAX_ATTACH_BYTES = 4 * 1024 * 1024

function Composer({ chat, text, setText, onSubmit, autoFocus, compact, status }: {
  chat: Chat
  text: string
  setText: (value: string | ((current: string) => string)) => void
  onSubmit: (message: string, restore: () => void) => void
  autoFocus: boolean
  compact: boolean
  status?: AiStatus
}) {
  const { aiFocus } = useApp()
  const toast = useToast()
  const fieldId = useId()
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [listening, setListening] = useState(false)
  const recognition = useRef<SpeechRecognitionLike | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const micSupported = getRecognitionCtor() !== null
  const touch = useMediaQuery('(pointer: coarse)')

  // On a touch screen the on-screen keyboard would cover half of the chat, so there it opens only when asked.
  useEffect(() => {
    if (autoFocus && !touch) field.current?.focus({ preventScroll: true })
  }, [autoFocus, touch])

  // The field grows with what is typed, up to a few lines, then scrolls. Empty, it is one line high.
  useEffect(() => {
    const node = field.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = text ? `${Math.min(168, node.scrollHeight + 2)}px` : ''
  }, [text])

  useEffect(() => () => recognition.current?.stop(), [])

  const toggleMic = () => {
    if (listening) {
      recognition.current?.stop()
      setListening(false)
      return
    }
    const Recognition = getRecognitionCtor()
    if (!Recognition) return
    try {
      const instance = new Recognition()
      instance.lang = chat.language === 'ta' ? 'ta-IN' : 'en-IN'
      instance.interimResults = false
      instance.continuous = false
      instance.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript ?? ''
        if (transcript) setText((current) => (current.trim() ? `${current.trimEnd()} ${transcript}` : transcript))
      }
      instance.onerror = (event) => {
        setListening(false)
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          toast.toast({ title: 'The microphone is blocked', description: 'Allow the microphone for this site in the browser, or type your question.', variant: 'warning' })
        } else if (event.error !== 'aborted' && event.error !== 'no-speech') {
          toast.toast({ title: 'Your voice was not picked up', description: 'Try again closer to the microphone, or type your question.', variant: 'info' })
        }
      }
      instance.onend = () => setListening(false)
      recognition.current = instance
      instance.start()
      setListening(true)
    } catch {
      setListening(false)
      toast.toast({ title: 'The microphone could not start', description: 'Check that the browser may use the microphone, then try again.', variant: 'warning' })
    }
  }

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return
    const next: Attachment[] = []
    for (const file of Array.from(files).slice(0, MAX_ATTACHMENTS)) {
      const isText = /^(text\/|application\/json)/.test(file.type) || /\.(txt|md|csv|json|log)$/i.test(file.name)
      if (!isText) {
        toast.toast({ title: `${file.name} cannot be read here`, description: 'Attach a text document, such as a .txt or .csv file.', variant: 'warning' })
        continue
      }
      if (file.size > MAX_ATTACH_BYTES) {
        toast.toast({ title: `${file.name} is larger than 4 MB`, description: 'Choose a smaller document.', variant: 'warning' })
        continue
      }
      next.push({ id: `${file.name}-${file.lastModified}-${next.length}`, name: file.name, content: (await file.text()).slice(0, 8000) })
    }
    if (next.length) setAttachments((current) => [...current, ...next].slice(0, MAX_ATTACHMENTS))
    if (fileInput.current) fileInput.current.value = ''
  }

  const submit = () => {
    const base = text.trim()
    if ((!base && attachments.length === 0) || chat.sending) return
    const kept = attachments
    const message = kept.length
      ? `${base || 'Please review the attached document for this project.'}${kept.map((item) => `\n\n[Attached document: ${item.name}]\n${item.content}`).join('')}`
      : base
    recognition.current?.stop()
    setText('')
    setAttachments([])
    // If the message does not go through, the typed words and the documents come back.
    onSubmit(message, () => {
      setText(base)
      setAttachments(kept)
    })
  }

  return (
    <div className={cn('shrink-0 border-t border-line bg-surface py-3', compact ? 'px-3 sm:px-4' : 'px-3 sm:px-5')}>
      {attachments.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-2" aria-label="Attached documents">
          {attachments.map((item) => (
            <li key={item.id} className="flex max-w-full items-center gap-2 rounded-md border border-line bg-surface-2 py-0.5 pl-2.5 pr-0.5 text-label text-ink-2">
              <FileText size={16} className="shrink-0 text-ink-3" aria-hidden="true" />
              <span className="max-w-[180px] truncate">{item.name}</span>
              <IconButton label={`Remove ${item.name}`} className="size-9" onClick={() => setAttachments((current) => current.filter((entry) => entry.id !== item.id))}>
                <X size={16} aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <label htmlFor={fieldId} className="sr-only">Message to Biggie</label>
      <textarea
        id={fieldId}
        ref={field}
        rows={1}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            submit()
          }
        }}
        placeholder={listening ? 'Listening. Speak your question.' : aiFocus ? 'Ask about this page or anything on site' : 'Ask about permits, people or reports'}
        className="field block max-h-[168px] resize-none leading-normal"
      />
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <input ref={fileInput} type="file" multiple accept={ATTACH_TYPES} className="hidden" onChange={(event) => void onFiles(event.target.files)} tabIndex={-1} aria-hidden="true" />
        {/* Text documents are rarely at hand on a phone, and the row needs the room there for Send. */}
        <IconButton label="Attach a text document" className="hidden sm:inline-grid" onClick={() => fileInput.current?.click()}>
          <Paperclip size={18} aria-hidden="true" />
        </IconButton>
        {micSupported && (
          <IconButton
            label={listening ? 'Stop listening' : 'Speak your question'}
            aria-pressed={listening}
            onClick={toggleMic}
            className={cn(listening && 'bg-critical-soft text-critical hover:bg-critical-soft hover:text-critical')}
          >
            <Mic size={18} aria-hidden="true" />
          </IconButton>
        )}
        <select
          value={chat.language}
          onChange={(event) => chat.setLanguage(event.target.value as AiLanguage)}
          aria-label="Reply language"
          className="field ml-1 h-10 min-h-10 w-auto py-0 text-ui"
        >
          {aiLanguages.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        <Button
          variant="primary"
          className="ml-auto"
          onClick={submit}
          disabled={chat.sending || (!text.trim() && attachments.length === 0)}
          icon={chat.sending ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
        >
          Send
        </Button>
      </div>
      <div className="mt-2 flex items-start justify-between gap-3 text-meta text-ink-3">
        <p className="min-w-0">{listening ? 'Listening. Press the microphone again to stop.' : brainLine(status)}</p>
        {!compact && <p className="hidden shrink-0 sm:block">Enter sends. Shift+Enter adds a line.</p>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------

/**
 * Biggie's chat, used by the drawer and by the full Biggie page. Before the first message it shows the
 * site's briefing (or questions for the page the person is on); then the conversation, with what each
 * answer checked, where it came from, the records it used, next steps, and any record it drafted, which is
 * saved only when the person presses "Save record".
 */
export function AiChatPanel({ chat, compact = false, autoFocus = false, emptyHint, onSuggestionNavigate, onSent }: {
  chat: Chat
  compact?: boolean
  autoFocus?: boolean
  emptyHint?: ReactNode
  onSuggestionNavigate?: (key: string) => void
  onSent?: () => void
}) {
  const { navigate, openRecord, activeNav } = useApp()
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [text, setText] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const lastAnswerRef = useRef<HTMLDivElement>(null)
  const [copied, copy] = useCopyToClipboard()
  const speech = useSpeech(chat.language)
  const statusQuery = useQuery({ queryKey: ['ai-status'], queryFn: ({ signal }) => getAiStatus(signal), staleTime: 5 * 60_000 })

  const deliver = useCallback((message: string, restore: () => void) => {
    onSent?.()
    void chat.send(message, { page: activeNav }).then((sent) => {
      if (!sent) restore()
    })
  }, [activeNav, chat, onSent])

  const ask = useCallback((prompt: string) => {
    if (chat.sending) return
    deliver(prompt, () => setText(prompt))
  }, [chat.sending, deliver])

  const handleNavigate = (key: string) => {
    if (onSuggestionNavigate) onSuggestionNavigate(key)
    else navigate(key)
  }
  const openSource = (source: SourceRef) => {
    if (source.id) openRecord({ id: source.id, type: source.type, module: source.module })
  }

  // A new question scrolls to the bottom; a new answer scrolls to where it starts.
  const count = chat.messages.length
  const lastRole = chat.messages[count - 1]?.role
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || count === 0) return
    const behavior = reducedMotion ? 'auto' : 'smooth'
    const answer = lastAnswerRef.current
    if (lastRole === 'assistant' && answer && !chat.sending) scroller.scrollTo({ top: Math.max(0, answer.offsetTop - 16), behavior })
    else scroller.scrollTo({ top: scroller.scrollHeight, behavior })
  }, [count, lastRole, chat.sending, reducedMotion])

  // When a message does not go through, the note about it sits at the end, so bring it into view.
  const showError = Boolean(chat.error) && !chat.sending
  useEffect(() => {
    const scroller = scrollRef.current
    if (!showError || !scroller) return
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: reducedMotion ? 'auto' : 'smooth' })
  }, [showError, reducedMotion])

  const lastAssistantIndex = chat.messages.reduce((found, message, index) => (message.role === 'assistant' ? index : found), -1)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} className={cn('muted-scroll relative min-h-0 flex-1 overflow-y-auto py-5', compact ? 'px-4 sm:px-5' : 'px-4 sm:px-6')}>
        {count === 0 ? (
          <Welcome compact={compact} sending={chat.sending} onAsk={ask} onNavigate={handleNavigate} hint={emptyHint} />
        ) : (
          <div className="mx-auto max-w-3xl space-y-6">
            {chat.messages.map((message, index) => (
              <div key={message.id} ref={index === lastAssistantIndex ? lastAnswerRef : undefined}>
                {message.role === 'user' ? (
                  <Question message={message} />
                ) : (
                  <Answer
                    message={message}
                    isLast={index === count - 1}
                    sending={chat.sending}
                    onAsk={ask}
                    onNavigate={handleNavigate}
                    onOpenRecord={openSource}
                    copied={copied === message.id}
                    onCopy={(item) => void copy(item.content, item.id)}
                    speech={speech}
                  />
                )}
              </div>
            ))}
            {chat.sending && (
              <div className="flex items-center gap-2.5" role="status">
                <BiggieBadge size={28} />
                <Loader2 size={16} className="animate-spin text-ink-3 motion-reduce:animate-none" aria-hidden="true" />
                <span className="text-ui text-ink-2">Checking the site records…</span>
              </div>
            )}
          </div>
        )}
        {showError && (
          <div className="mx-auto mt-6 max-w-3xl">
            <InlineAlert tone="critical" title="Biggie could not answer">
              <span className="block">{friendlyError(chat.error ?? '')} Your message is back in the box below.</span>
              <Button variant="secondary" size="md" className="mt-2" onClick={chat.clearError}>Dismiss</Button>
            </InlineAlert>
          </div>
        )}
      </div>

      <Composer
        chat={chat}
        text={text}
        setText={setText}
        onSubmit={deliver}
        autoFocus={autoFocus}
        compact={compact}
        status={statusQuery.data}
      />
    </div>
  )
}
