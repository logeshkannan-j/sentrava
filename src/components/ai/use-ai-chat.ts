import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { aiChat, deleteConversation, getConversation, getConversations } from '../../lib/api'
import type { AiLanguage } from '../../lib/ai-presets'
import type { AiMessage, Conversation } from '../../lib/types'

function makeTempUserMessage(content: string): AiMessage {
  return { id: `local-${Date.now()}`, role: 'user', content, meta: {}, createdAt: new Date().toISOString() }
}

/** How a message is sent: the reply language, and the page the person is on (so the answer can be about it). */
export interface SendOptions {
  language?: AiLanguage
  page?: string
}

/**
 * One conversation with Biggie: its messages, sending, the reply language and the list of past
 * conversations. Used by the chat drawer and the full Biggie page. `send` resolves to true once the answer
 * is in, and to false when nothing was sent or it failed (the message is then taken back out of the list,
 * so the screen can give the typed text back).
 */
export function useAiChat(options: { conversationId?: string | null; onConversationChange?: (id: string | null) => void; focusType?: string | null; enabled?: boolean } = {}) {
  const { conversationId: externalId, onConversationChange, focusType, enabled = true } = options
  const queryClient = useQueryClient()
  const [internalId, setInternalId] = useState<string | null>(externalId ?? null)
  const conversationId = externalId !== undefined ? externalId : internalId
  const [messages, setMessages] = useState<AiMessage[]>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [language, setLanguage] = useState<AiLanguage>('auto')
  // The conversation whose saved messages are on screen.
  const [loadedId, setLoadedId] = useState<string | null>(null)

  const setConversationId = useCallback((id: string | null) => {
    setLoadedId(null)
    setMessages([])
    setError(null)
    if (externalId !== undefined) onConversationChange?.(id)
    else setInternalId(id)
  }, [externalId, onConversationChange])

  const conversationsQuery = useQuery({ queryKey: ['ai-conversations'], queryFn: ({ signal }) => getConversations(signal), enabled })
  const conversations = conversationsQuery.data?.conversations ?? []

  const conversationQuery = useQuery({
    queryKey: ['ai-conversation', conversationId],
    queryFn: ({ signal }) => getConversation(conversationId as string, signal),
    enabled: enabled && Boolean(conversationId),
    staleTime: 0,
  })

  // A conversation that was picked shows its saved messages once they arrive.
  const saved = conversationQuery.data?.conversation
  if (conversationId && saved && saved.id === conversationId && loadedId !== conversationId) {
    setLoadedId(conversationId)
    setMessages(saved.messages)
    if (saved.language && ['en', 'ta', 'tanglish'].includes(saved.language)) setLanguage(saved.language as AiLanguage)
  }

  const send = useCallback(async (text: string, override?: SendOptions): Promise<boolean> => {
    const trimmed = text.trim()
    if (!trimmed || sending) return false
    const lang = override?.language ?? language
    setError(null)
    setSending(true)
    const temp = makeTempUserMessage(trimmed)
    setMessages((current) => [...current, temp])
    try {
      const response = await aiChat({
        message: trimmed,
        conversationId: conversationId ?? undefined,
        language: lang === 'auto' ? 'auto' : lang,
        ...(focusType ? { focusType } : {}),
        ...(override?.page ? { page: override.page } : {}),
      })
      const conversation: Conversation = response.conversation
      setLoadedId(conversation.id)
      setMessages(conversation.messages)
      if (externalId !== undefined) onConversationChange?.(conversation.id)
      else setInternalId(conversation.id)
      queryClient.setQueryData(['ai-conversation', conversation.id], { conversation })
      queryClient.invalidateQueries({ queryKey: ['ai-conversations'] })
      return true
    } catch (caught) {
      setMessages((current) => current.filter((message) => message.id !== temp.id))
      setError(caught instanceof Error && caught.message ? caught.message : 'The answer did not arrive.')
      return false
    } finally {
      setSending(false)
    }
  }, [conversationId, externalId, focusType, language, onConversationChange, queryClient, sending])

  const clearError = useCallback(() => setError(null), [])

  const removeConversation = useCallback(async (id: string) => {
    await deleteConversation(id)
    if (id === conversationId) setConversationId(null)
    queryClient.invalidateQueries({ queryKey: ['ai-conversations'] })
    queryClient.removeQueries({ queryKey: ['ai-conversation', id] })
  }, [conversationId, queryClient, setConversationId])

  return {
    conversationId, setConversationId, messages, setMessages, sending, error, clearError, language, setLanguage, send,
    conversations, conversationsLoading: conversationsQuery.isLoading, removeConversation,
    refreshConversations: () => queryClient.invalidateQueries({ queryKey: ['ai-conversations'] }),
  }
}
