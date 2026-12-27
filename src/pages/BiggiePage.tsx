import { useQuery } from '@tanstack/react-query'
import { ChevronDown, History, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { AiChatPanel } from '../components/ai/AiChatPanel'
import type { useAiChat } from '../components/ai/use-ai-chat'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { Button, IconButton, PageHeader } from '../components/ui/primitives'
import { Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import { getAiStatus } from '../lib/api'
import { useApp } from '../lib/app-context'
import type { AiStatus, ConversationSummary } from '../lib/types'
import { cn, formatRelative } from '../lib/utils'

type Chat = ReturnType<typeof useAiChat>

/** Does a language model set up by the administrator write the answers (rather than SANTRA's own rules)? */
function usesModel(status?: AiStatus): boolean {
  return Boolean(status && (status.engine === 'model' || (status.engine === undefined && status.configured)))
}

function ConversationList({ chat, onPick, onDelete }: { chat: Chat; onPick: (id: string) => void; onDelete: (conversation: ConversationSummary) => void }) {
  if (chat.conversationsLoading) {
    return (
      <div className="space-y-2 p-1" aria-label="Loading conversations">
        {[0, 1, 2, 3].map((index) => <Skeleton key={index} className="h-12" />)}
      </div>
    )
  }
  if (chat.conversations.length === 0) {
    return <p className="px-2 py-4 text-label leading-relaxed text-ink-2">No conversations yet. Each question you ask Biggie starts one, and it is kept here.</p>
  }
  return (
    <ul className="space-y-1">
      {chat.conversations.map((conversation) => {
        const active = conversation.id === chat.conversationId
        return (
          <li key={conversation.id} className={cn('flex items-center gap-1 rounded-lg', active ? 'bg-surface-2 shadow-[inset_3px_0_0_var(--action)]' : 'hover:bg-surface-2')}>
            <button
              type="button"
              onClick={() => onPick(conversation.id)}
              aria-current={active ? 'true' : undefined}
              className="min-h-12 min-w-0 flex-1 cursor-pointer rounded-lg px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              <span className={cn('block truncate text-ui text-ink', active && 'font-semibold')}>{conversation.title}</span>
              <span className="block text-meta text-ink-3">Last used {formatRelative(conversation.updatedAt)}</span>
            </button>
            <IconButton label={`Delete the conversation ${conversation.title}`} onClick={() => onDelete(conversation)} className="mr-0.5">
              <Trash2 size={16} aria-hidden="true" />
            </IconButton>
          </li>
        )
      })}
    </ul>
  )
}

/** How the answers are made, folded away at the foot of the conversation list. */
function AboutBiggie({ status, className }: { status?: AiStatus; className?: string }) {
  const model = usesModel(status)
  const name = status?.label?.trim() || status?.model || 'a language model'
  const topics = status?.knowledgeTopics
  return (
    <details className={cn('group shrink-0', className)}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2.5 px-4 py-2.5 transition-colors hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 text-ui font-semibold text-ink">How Biggie answers</span>
        <ChevronDown size={16} className="shrink-0 text-ink-3 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="px-4 pb-4">
      <p className="text-label leading-relaxed text-ink-2">
        {model
          ? `Your question and this site’s figures go through SANTRA’s server to ${name}, which writes the answer. Your sign-in details are never shared.`
          : 'Biggie answers from this site’s records and SANTRA’s safety knowledge, on SANTRA’s own server. Nothing is sent to an outside AI service.'}
        {topics ? ` The safety knowledge covers ${topics} topics.` : ''}
      </p>
      <p className="mt-2 text-label leading-relaxed text-ink-2">
        Conversations are kept for your account and this project. Do not type passwords or personal details into the chat, and check on site before you act on a safety-critical answer.
      </p>
      </div>
    </details>
  )
}

/**
 * The full Biggie page: the conversation list beside the chat on a desktop (behind a button on a phone),
 * and a short note on how the answers are made.
 */
export function BiggiePage({ chat }: { chat: Chat }) {
  const { projectId } = useApp()
  const toast = useToast()
  const [listOpen, setListOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<ConversationSummary | null>(null)
  const [deleting, setDeleting] = useState(false)
  const statusQuery = useQuery({ queryKey: ['ai-status'], queryFn: ({ signal }) => getAiStatus(signal), staleTime: 5 * 60_000 })
  const active = chat.conversations.find((conversation) => conversation.id === chat.conversationId)

  const startNew = () => {
    chat.setConversationId(null)
    setListOpen(false)
  }
  const pick = (id: string) => {
    if (id !== chat.conversationId) chat.setConversationId(id)
    setListOpen(false)
  }
  const askDelete = (conversation: ConversationSummary) => {
    setListOpen(false)
    setPendingDelete(conversation)
  }
  const confirmDelete = async () => {
    if (!pendingDelete) return
    setDeleting(true)
    try {
      await chat.removeConversation(pendingDelete.id)
      toast.success('Conversation deleted', `“${pendingDelete.title}” is no longer in your list.`)
      setPendingDelete(null)
    } catch {
      toast.error('The conversation was not deleted', 'Check your connection, then try again.')
    } finally {
      setDeleting(false)
    }
  }

  // Below a desktop width the page fills the screen down to the bottom menu (57px high, 12px above it), so
  // the message box is always in view; on a phone the chat runs edge to edge and the screen is kept for it.
  return (
    <div className="flex h-[calc(100dvh-153px-env(safe-area-inset-bottom))] min-h-[26rem] flex-col lg:block lg:h-auto lg:min-h-0">
      <PageHeader
        title="Biggie"
        actions={(
          <>
            <Button variant="secondary" className="lg:hidden" icon={<History size={16} aria-hidden="true" />} onClick={() => setListOpen(true)}>Conversations</Button>
            <Button variant="secondary" icon={<Plus size={16} aria-hidden="true" />} onClick={startNew}>New conversation</Button>
          </>
        )}
      />

      <div className="mt-5 flex min-h-0 flex-1 flex-col gap-5 sm:mt-6 lg:grid lg:grid-cols-[300px_minmax(0,1fr)]">
        <section aria-labelledby="conversations-title" className="surface hidden min-h-0 flex-col overflow-hidden lg:flex lg:h-[calc(100dvh-14rem)] lg:min-h-[560px]">
          <h2 id="conversations-title" className="shrink-0 border-b border-line-soft px-4 py-3 text-lead font-semibold leading-snug text-ink">Conversations</h2>
          <div className="muted-scroll min-h-0 flex-1 overflow-y-auto p-2">
            <ConversationList chat={chat} onPick={pick} onDelete={askDelete} />
          </div>
          <AboutBiggie status={statusQuery.data} className="border-t border-line-soft" />
        </section>

        <section aria-label="Conversation with Biggie" className="surface -mx-4 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-none border-x-0 sm:mx-0 sm:rounded-2xl sm:border-x lg:h-[calc(100dvh-14rem)] lg:min-h-[560px]">
          <div className="flex shrink-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line-soft px-4 py-3 sm:px-6">
            <h2 className="min-w-0 max-w-full truncate text-lead font-semibold leading-snug text-ink">{active?.title ?? 'New conversation'}</h2>
            {/* The project is named in the side menu; only the all-projects view needs saying here. */}
            {projectId === 'all' && <span className="text-meta text-ink-3">All your projects</span>}
          </div>
          <AiChatPanel chat={chat} autoFocus />
        </section>
      </div>

      <Dialog open={listOpen} onOpenChange={setListOpen}>
        <DialogContent variant="sheet" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Conversations</DialogTitle>
          </DialogHeader>
          <DialogBody className="px-3 sm:px-4">
            <Button variant="secondary" className="mb-3 w-full" icon={<Plus size={16} aria-hidden="true" />} onClick={startNew}>New conversation</Button>
            <ConversationList chat={chat} onPick={pick} onDelete={askDelete} />
          </DialogBody>
          <AboutBiggie status={statusQuery.data} className="border-t border-line-soft" />
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(pendingDelete)} onOpenChange={(open) => { if (!open && !deleting) setPendingDelete(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this conversation?</DialogTitle>
            <DialogDescription>
              “{pendingDelete?.title}” and its answers will be removed from your list. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" disabled={deleting} onClick={() => setPendingDelete(null)}>Keep it</Button>
            <Button variant="danger" loading={deleting} onClick={() => void confirmDelete()}>Delete conversation</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
