import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight, Check, Clock3, FileBarChart, History, Layers, MessageSquarePlus, Plus, ShieldCheck, Sparkles, Trash2,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import { getAiStatus, getDashboard } from '../lib/api'
import { aiCapabilities } from '../lib/ai-presets'
import { cn, formatRelative, roleLabel } from '../lib/utils'
import { AiChatPanel } from '../components/ai/AiChatPanel'
import { Biggie3D } from '../components/ai/Biggie3D'
import type { useAiChat } from '../components/ai/use-ai-chat'
import { Badge, Button } from '../components/ui/primitives'
import { useToast } from '../components/ui/toast'

type Chat = ReturnType<typeof useAiChat>

export function BiggiePage({ chat }: { chat: Chat }) {
  const { projectId, projects, context, navigate, openAI, aiFocus } = useApp()
  const toast = useToast()
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const biggieModelUrl = (import.meta.env.VITE_BIGGIE_MODEL_URL as string | undefined)?.trim() || null
  const activeProject = projects.find((project) => project.id === projectId)
  const scopeName = projectId === 'all' ? 'All authorised projects' : activeProject?.name ?? 'Active project'
  const role = context?.role ?? 'worker'
  const userName = context?.authMode === 'session' ? context.name?.trim() : ''

  const dashboardQuery = useQuery({ queryKey: ['dashboard', projectId], queryFn: ({ signal }) => getDashboard(signal) })
  const aiStatusQuery = useQuery({ queryKey: ['ai-status'], queryFn: ({ signal }) => getAiStatus(signal), staleTime: 60_000 })
  const stats = dashboardQuery.data?.stats
  const aiStatus = aiStatusQuery.data
  const providerConfigured = Boolean(aiStatus?.configured)

  const conversations = chat.conversations
  const activeConversationId = chat.conversationId
  const activeConversation = useMemo(() => conversations.find((item) => item.id === activeConversationId), [conversations, activeConversationId])

  const handleDelete = async (id: string, title: string) => {
    setDeletingId(id)
    try {
      await chat.removeConversation(id)
      toast.success('Conversation deleted', `“${title}” was removed from your history.`)
    } catch (caught) {
      toast.error('Could not delete the conversation', (caught as Error).message)
    } finally {
      setDeletingId(null)
    }
  }

  const startNew = () => {
    chat.setConversationId(null)
    chat.setMessages([])
  }

  const contextMetrics = [
    { label: 'Workforce inside', value: stats ? `${stats.workforceInside}/${stats.totalWorkforce}` : '—' },
    { label: 'Active permits', value: stats ? String(stats.activePermits) : '—' },
    { label: 'Open observations', value: stats ? String(stats.openObservations) : '—' },
    { label: 'Pending approvals', value: stats ? String(stats.pendingApprovals) : '—' },
  ]

  const providerBadge = !aiStatus
    ? 'Checking…'
    : providerConfigured
      ? 'AI answers · DeepSeek'
      : 'Answers from your site records'

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="eyebrow mb-1.5 flex items-center gap-2 text-gold"><span className="h-px w-5 bg-gold-bright/70" />Intelligence · Biggie</div>
          <h1 className="font-display text-[24px] font-semibold leading-tight tracking-[-0.03em] text-ink sm:text-[28px]">Biggie Workspace</h1>
          <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-ink-2">SENTRAVA’s safety companion. Ask questions grounded in live project records, analyse documents, draft new records with confirmation, and listen to replies — in English, தமிழ் or Tanglish.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={providerConfigured ? 'gold' : 'info'} icon={<Sparkles size={11} />}>{providerBadge}</Badge>
          {aiFocus && <Badge tone="info" icon={<Layers size={11} />}>Focused on {aiFocus.label}</Badge>}
          <Button variant="secondary" size="sm" icon={<Plus size={13} />} onClick={startNew}>New conversation</Button>
        </div>
      </div>

      {/* Mobile conversations strip */}
      <details className="surface overflow-hidden lg:hidden">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-[12.5px] font-bold text-ink">
          <History size={14} className="text-gold" />
          Previous conversations
          <span className="ml-auto text-[10.5px] font-semibold text-ink-3">{conversations.length}</span>
        </summary>
        <div className="border-t border-line-soft p-3">
          <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
            {conversations.length === 0 ? (
              <span className="text-[11.5px] text-ink-2">No previous conversations yet — ask your first question below.</span>
            ) : conversations.map((conversation) => (
              <button
                key={conversation.id}
                type="button"
                onClick={() => chat.setConversationId(conversation.id)}
                className={cn('shrink-0 rounded-xl border px-3 py-2 text-left transition-colors', conversation.id === activeConversationId ? 'border-gold-bright/45 bg-gold-soft text-ink' : 'border-line bg-surface-2 text-ink-2')}
              >
                <span className="block max-w-[180px] truncate text-[11.5px] font-bold">{conversation.title}</span>
                <span className="mt-0.5 block text-[9.5px] text-ink-3">{formatRelative(conversation.updatedAt)}</span>
              </button>
            ))}
          </div>
        </div>
      </details>

      <div className="grid gap-4 lg:grid-cols-[250px_minmax(0,1fr)] xl:grid-cols-[250px_minmax(0,1fr)_300px]">
        {/* Left panel */}
        <aside className="surface hidden min-h-0 flex-col overflow-hidden lg:flex lg:h-[calc(100dvh-205px)] lg:min-h-[540px]">
          <div className="flex items-center justify-between gap-2 border-b border-line-soft px-3.5 py-3">
            <div className="flex items-center gap-2">
              <History size={14} className="text-gold" />
              <span className="text-[12px] font-bold text-ink">Previous conversations</span>
            </div>
            <button type="button" onClick={startNew} className="grid size-7 place-items-center rounded-lg border border-line bg-surface-2 text-ink-2 transition-colors hover:border-gold-bright/40 hover:text-gold" aria-label="New conversation" title="New conversation"><MessageSquarePlus size={14} /></button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto muted-scroll p-2">
            {chat.conversationsLoading ? (
              <div className="space-y-1.5 p-1">{[...Array(4)].map((_, index) => <div key={index} className="skeleton h-12 rounded-xl" />)}</div>
            ) : conversations.length === 0 ? (
              <div className="px-2 py-6 text-center text-[11.5px] leading-relaxed text-ink-2">No conversations yet. Each conversation is saved automatically when you ask Biggie a question.</div>
            ) : (
              <ul className="space-y-0.5">
                {conversations.map((conversation) => {
                  const active = conversation.id === activeConversationId
                  return (
                    <li key={conversation.id} className="group relative">
                      <button
                        type="button"
                        onClick={() => chat.setConversationId(conversation.id)}
                        aria-current={active ? 'true' : undefined}
                        className={cn('flex w-full items-start gap-2 rounded-xl px-2.5 py-2 pr-8 text-left transition-colors', active ? 'bg-gold-soft ring-1 ring-gold-bright/30' : 'hover:bg-surface-2')}
                      >
                        <span className="min-w-0 flex-1">
                          <span className={cn('block truncate text-[11.5px] font-bold', active ? 'text-ink' : 'text-ink-2')}>{conversation.title}</span>
                          <span className="mt-0.5 flex items-center gap-1.5 text-[9.5px] text-ink-3">
                            <Clock3 size={10} />{formatRelative(conversation.updatedAt)}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(conversation.id, conversation.title)}
                        disabled={deletingId === conversation.id}
                        className="absolute right-1.5 top-2 grid size-6 place-items-center rounded-md text-ink-3 opacity-0 transition-all hover:bg-critical-soft hover:text-critical focus-visible:opacity-100 group-hover:opacity-100 disabled:opacity-50"
                        aria-label={`Delete conversation ${conversation.title}`}
                        title="Delete conversation"
                      >
                        <Trash2 size={12} />
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* Chat workspace */}
        <section className="surface flex h-[calc(100dvh-240px)] min-h-[540px] flex-col overflow-hidden lg:h-[calc(100dvh-205px)]" aria-label="Biggie chat workspace">
          <div className="flex flex-wrap items-center gap-2.5 border-b border-line-soft bg-surface-2/40 px-4 py-3">
            <div className="pointer-events-none relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-[radial-gradient(circle_at_50%_28%,#FFFFFF_0%,#E9E8F8_58%,#CFE0F7_100%)] ring-1 ring-gold-bright/45">
              <Biggie3D size={44} view="bust" modelUrl={biggieModelUrl} className="pointer-events-none" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h2 className="truncate font-display text-[14px] font-semibold tracking-tight text-ink">{activeConversation?.title ?? 'New conversation'}</h2>
                {chat.sending && <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-gold">Thinking…</span>}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 truncate text-[10.5px] text-ink-3">
                <Layers size={11} className="shrink-0" />
                <span className="truncate">Context: {scopeName}</span>
              </div>
            </div>
          </div>
          <AiChatPanel
            chat={chat}
            autoFocus
            emptyHint={
              <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[10px] font-bold text-ink-2">English</span>
                <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[10px] font-bold text-ink-2">தமிழ் · Tamil</span>
                <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[10px] font-bold text-ink-2">Tanglish</span>
              </div>
            }
          />
        </section>

        {/* Right panel */}
        <aside className="hidden min-h-0 flex-col gap-4 overflow-y-auto muted-scroll xl:flex xl:h-[calc(100dvh-205px)] xl:min-h-[540px]">
          <section className="surface shrink-0 overflow-hidden p-4">
            <div className="eyebrow flex items-center gap-1.5"><Sparkles size={12} className="text-gold" />Biggie</div>
            <div className="relative mx-auto mt-3 w-full max-w-[236px]">
              <div className="pointer-events-none absolute inset-x-4 bottom-5 top-4 rounded-[2rem] bg-[radial-gradient(circle_at_50%_30%,var(--gold-soft)_0%,transparent_68%)]" aria-hidden="true" />
              <Biggie3D size="full" modelUrl={biggieModelUrl} className="relative pointer-events-none" />
            </div>
            <h3 className="mt-1 font-display text-[15px] font-semibold tracking-tight text-ink">Your safety companion</h3>
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-2">Ask about permits, workers, observations or today’s risks. Type or use the microphone, in English, தமிழ் or Tanglish. Around the app, Biggie sits in the corner and offers help for the page you are on; drag him to move him.</p>
          </section>

          <section className="surface shrink-0 p-4">
            <div className="eyebrow flex items-center gap-1.5"><Layers size={12} className="text-gold" />Project context</div>
            <h3 className="mt-1.5 truncate font-display text-[15px] font-semibold tracking-tight text-ink">{scopeName}</h3>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-ink-3">
              {userName && <><span className="truncate font-semibold text-ink-2">{userName}</span><span aria-hidden="true">·</span></>}
              <span>{context?.roleLabel ?? roleLabel(role)}</span>
            </div>
            {projectId === 'all' && (
              <div className="mt-2.5 rounded-lg border border-warning/25 bg-warning-soft/60 px-2.5 py-2 text-[10.5px] leading-snug text-ink-2">You are viewing all projects. Biggie answers across them all, and can draft records once you pick one project.</div>
            )}
            <div className="mt-3 grid grid-cols-2 gap-2">
              {contextMetrics.map((item) => (
                <div key={item.label} className="rounded-xl border border-line-soft bg-surface-2/40 px-2.5 py-2">
                  <div className="text-[8.5px] font-extrabold uppercase tracking-[0.11em] text-ink-3">{item.label}</div>
                  <div className="mt-0.5 font-display text-[17px] font-semibold leading-none text-ink">{item.value}</div>
                </div>
              ))}
            </div>
            <p className="mt-2.5 text-[10px] leading-relaxed text-ink-3">Answers point to this project’s records. Always check on site before acting on a safety-critical answer.</p>
          </section>

          <section className="surface shrink-0 p-4">
            <div className="eyebrow flex items-center gap-1.5"><ShieldCheck size={12} className="text-success" />How Biggie answers</div>
            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-line-soft bg-surface-2/40 px-3 py-2">
              <span className="text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-ink-3">Answers from</span>
              <span className="truncate text-[11px] font-bold text-gold">{!aiStatus ? '…' : providerConfigured ? 'DeepSeek AI' : 'Your site records'}</span>
            </div>
            <p className="mt-2.5 text-[10.5px] leading-relaxed text-ink-2">
              {providerConfigured
                ? 'Your question and this project’s figures go through SENTRAVA’s server to DeepSeek, which writes the answer. Your sign-in details are never shared.'
                : 'Biggie answers from this project’s records on SENTRAVA’s own server. Nothing is sent to an outside AI service.'}
            </p>
            <p className="mt-2 text-[10px] leading-relaxed text-ink-3">Your conversations are saved for your account and this project. Don’t share passwords or personal details in chat.</p>
          </section>

          <section className="surface shrink-0 p-4">
            <div className="eyebrow flex items-center gap-1.5"><ShieldCheck size={12} className="text-success" />Capabilities</div>
            <ul className="mt-2.5 space-y-2">
              {aiCapabilities.map((capability) => (
                <li key={capability} className="flex items-start gap-2 text-[11.5px] leading-snug text-ink-2">
                  <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-success-soft text-success"><Check size={10} strokeWidth={3} /></span>
                  {capability}
                </li>
              ))}
            </ul>
            <div className="mt-3 rounded-xl border border-line-soft bg-surface-2/40 px-3 py-2.5 text-[10.5px] leading-relaxed text-ink-3">
              <span className="font-bold text-ink-2">Approval before action.</span> When you ask Biggie to create a record, it shows a confirmation card. Nothing is saved until you approve it.
            </div>
          </section>

          <section className="surface shrink-0 p-4">
            <div className="eyebrow flex items-center gap-1.5"><FileBarChart size={12} className="text-violet" />Report previews</div>
            <p className="mt-2 text-[11.5px] leading-relaxed text-ink-2">Turn this project’s live data into branded, print-ready reports with PDF and Excel export.</p>
            <ul className="mt-2.5 space-y-1.5 text-[11px]">
              {['Executive Safety & Operations Brief', 'Safety Performance Report', 'Workforce & Induction Report', 'Gate & Access Control Report'].map((title) => (
                <li key={title} className="flex items-center gap-2 rounded-lg border border-line-soft bg-surface-2/40 px-2.5 py-1.5 text-ink-2">
                  <span className="size-1.5 shrink-0 rounded-full bg-gold-bright" aria-hidden="true" />
                  <span className="truncate">{title}</span>
                </li>
              ))}
            </ul>
            <Button variant="secondary" size="sm" className="mt-3 w-full" icon={<ArrowRight size={13} />} onClick={() => navigate('reports')}>Open reports</Button>
            <Button variant="ghost" size="xs" className="mt-1.5 w-full" icon={<Sparkles size={12} className="text-gold" />} onClick={() => openAI('Give me today’s safety briefing')}>Quick brief in the chat drawer</Button>
          </section>
        </aside>
      </div>
    </div>
  )
}
