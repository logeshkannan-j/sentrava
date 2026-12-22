import { Maximize2, Plus, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { PendingPrompt } from '../../lib/app-context'
import { useApp } from '../../lib/app-context'
import { useMediaQuery } from '../../lib/hooks'
import { IconButton } from '../ui/primitives'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { AiChatPanel } from './AiChatPanel'
import { BiggieBadge } from './BiggieBadge'
import type { useAiChat } from './use-ai-chat'

/** "Work permit" reads "work permit" inside a sentence; a leading short form such as "NCR" stays as it is. */
const midSentence = (label: string) => (/^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label)

/**
 * Biggie's chat in a side sheet, opened from "Ask Biggie", the companion or a question offered anywhere in
 * the app. A question passed in (`pendingPrompt`) is sent as soon as the sheet opens.
 */
export function AiDrawer({ open, onOpenChange, chat, pendingPrompt, onConsumePrompt, onOpenWorkspace }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  chat: ReturnType<typeof useAiChat>
  pendingPrompt: PendingPrompt | null
  onConsumePrompt: () => void
  onOpenWorkspace: () => void
}) {
  const { aiFocus, activeNav, navigate } = useApp()
  const sendRef = useRef(chat.send)
  const pageRef = useRef(activeNav)
  useEffect(() => {
    sendRef.current = chat.send
    pageRef.current = activeNav
  })
  const consumedRef = useRef<number | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const touch = useMediaQuery('(pointer: coarse)')

  useEffect(() => {
    if (!open || !pendingPrompt) return
    if (consumedRef.current === pendingPrompt.id) return
    consumedRef.current = pendingPrompt.id
    onConsumePrompt()
    void sendRef.current(pendingPrompt.prompt, { page: pageRef.current })
  }, [open, pendingPrompt, onConsumePrompt])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={contentRef}
        variant="sheet"
        hideClose
        className="flex flex-col gap-0 overflow-hidden p-0"
        aria-describedby="ai-drawer-description"
        onOpenAutoFocus={(event) => {
          // The message box takes the focus, not the first button in the header. On a touch screen the sheet
          // itself does, so the on-screen keyboard does not open by itself and cover half of the chat.
          event.preventDefault()
          const target = (touch ? null : contentRef.current?.querySelector('textarea')) ?? contentRef.current
          target?.focus({ preventScroll: true })
        }}
      >
        <DialogHeader className="shrink-0 flex-row items-center gap-3 px-4 py-3 pr-2 sm:pl-5 sm:pr-3">
          <BiggieBadge size={40} />
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-title">Biggie</DialogTitle>
            <DialogDescription id="ai-drawer-description" className="truncate text-label">
              {aiFocus ? `Asking about ${midSentence(aiFocus.label)}` : 'Site safety assistant'}
            </DialogDescription>
          </div>
          <div className="flex shrink-0 items-center">
            <IconButton label="New conversation" onClick={() => chat.setConversationId(null)}>
              <Plus size={18} aria-hidden="true" />
            </IconButton>
            <IconButton label="Open the Biggie page" onClick={onOpenWorkspace}>
              <Maximize2 size={18} aria-hidden="true" />
            </IconButton>
            <IconButton label="Close Biggie" onClick={() => onOpenChange(false)}>
              <X size={18} aria-hidden="true" />
            </IconButton>
          </div>
        </DialogHeader>
        <AiChatPanel
          chat={chat}
          compact
          autoFocus={open}
          onSuggestionNavigate={(key) => {
            onOpenChange(false)
            navigate(key)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
