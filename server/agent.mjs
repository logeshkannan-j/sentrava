// Provider-agnostic tool-calling agent loop used by the WhatsApp channel.
//
// Two providers are supported, both called only from the server:
//   • Ollama  — local and free (OLLAMA_MODEL, optional OLLAMA_BASE_URL / OLLAMA_NUM_CTX)
//   • DeepSeek — cloud, pay-per-use, OpenAI-compatible (DEEPSEEK_API_KEY, optional DEEPSEEK_MODEL / DEEPSEEK_BASE_URL)
// When both are configured DeepSeek is tried first unless AGENT_PROVIDER says otherwise; the other is the fallback.
// customProvider() describes a third, OpenAI-compatible server (SENTRAVA_AI_BASE_URL / SENTRAVA_AI_MODEL, optional
// SENTRAVA_AI_API_KEY) for Biggie's web chat; the WhatsApp agent's own provider list does not change.
// Tools never commit changes themselves: they only read data or prepare drafts that a person confirms.
import { deepSeekConfig } from './deepseek.mjs'

const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434'
const DEFAULT_TIMEOUT_MS = 120_000
// A warm qwen3:4b at 8K context on a 4 GB GPU can take ~120 s for the final answer after tool results.
const OLLAMA_CALL_TIMEOUT_MS = 150_000
const CLOUD_CALL_TIMEOUT_MS = 30_000
const MAX_TOOL_OUTPUT = 6000
// Small local models get shorter tool results and replies so the prompt fits a 4 GB GPU and answers stay quick.
const MAX_LOCAL_TOOL_OUTPUT = 3000
const DEFAULT_OLLAMA_CTX = 4096
const OLLAMA_MAX_REPLY_TOKENS = 320

const positiveInt = (value, fallback) => {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

/** DeepSeek as an agent provider, or null without a key. */
export function deepSeekProvider(env = process.env) {
  const deepseek = deepSeekConfig(env)
  return deepseek.configured
    ? { provider: 'deepseek', kind: 'openai', baseUrl: deepseek.baseUrl, apiKey: deepseek.apiKey, model: deepseek.model, local: false, label: `DeepSeek ${deepseek.model} (cloud)`, extraBody: { thinking: { type: 'disabled' } } }
    : null
}

/** A local Ollama model as an agent provider, or null when OLLAMA_MODEL is not set. */
export function ollamaProvider(env = process.env) {
  const ollamaModel = String(env.OLLAMA_MODEL ?? '').trim()
  return ollamaModel
    ? { provider: 'ollama', kind: 'ollama', baseUrl: (String(env.OLLAMA_BASE_URL ?? '').trim() || DEFAULT_OLLAMA_URL).replace(/\/+$/, ''), model: ollamaModel, numCtx: positiveInt(env.OLLAMA_NUM_CTX, DEFAULT_OLLAMA_CTX), local: true, label: `Ollama ${ollamaModel} (local, free)` }
    : null
}

const LOCAL_HOST = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|::1|0\.0\.0\.0|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|[^.]+\.local)$/i

/**
 * Any OpenAI-compatible server the administrator names (LM Studio, vLLM, Ollama's /v1 API, a hosted service):
 * SENTRAVA_AI_BASE_URL (up to and including /v1) and SENTRAVA_AI_MODEL, with SENTRAVA_AI_API_KEY when the server
 * needs one. Returns null unless both are set and the address is http(s). There is no default address.
 */
export function customProvider(env = process.env) {
  const baseUrl = String(env.SENTRAVA_AI_BASE_URL ?? '').trim().replace(/\/+$/, '')
  const model = String(env.SENTRAVA_AI_MODEL ?? '').trim()
  if (!baseUrl || !model) return null
  let url
  try { url = new URL(baseUrl) } catch { return null }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const local = LOCAL_HOST.test(url.hostname)
  return { provider: 'custom', kind: 'openai', baseUrl, apiKey: String(env.SENTRAVA_AI_API_KEY ?? '').trim(), model, local, label: `${model} at ${url.host}${local ? ' (local)' : ''}` }
}

export function agentConfig(env = process.env) {
  const switchValue = String(env.WHATSAPP_AGENT ?? '').trim().toLowerCase()
  const disabled = ['off', 'false', '0', 'no'].includes(switchValue)
  const available = { deepseek: deepSeekProvider(env), ollama: ollamaProvider(env) }
  const requested = String(env.AGENT_PROVIDER ?? '').trim().toLowerCase()
  const order = requested === 'ollama' ? ['ollama', 'deepseek'] : ['deepseek', 'ollama']
  const providers = order.map((key) => available[key]).filter(Boolean)
  return {
    enabled: !disabled && providers.length > 0,
    disabled,
    providers,
    timeoutMs: positiveInt(env.AGENT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
  }
}

export function agentStatus(env = process.env) {
  const config = agentConfig(env)
  const primary = config.providers[0] ?? null
  return {
    enabled: config.enabled,
    provider: config.enabled ? primary.provider : 'rules',
    model: config.enabled ? primary.model : null,
    local: config.enabled ? primary.local : true,
    label: config.enabled
      ? primary.label
      : config.disabled ? 'Agent switched off (WHATSAPP_AGENT=off) — rule-based replies' : 'No AI model configured — rule-based replies',
    fallback: config.enabled ? config.providers.slice(1).map((provider) => provider.label) : [],
  }
}

// ---------- Provider adapters ----------

function toolSpecs(tools) {
  return tools.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } }))
}

function parseArgs(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** Some small local models print the call as text instead of a structured tool call. */
function textToolCalls(content, knownTools) {
  const calls = []
  const pattern = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g
  for (const match of String(content ?? '').matchAll(pattern)) {
    try {
      const parsed = JSON.parse(match[1])
      if (parsed && typeof parsed.name === 'string' && knownTools.has(parsed.name)) {
        calls.push({ name: parsed.name, args: parseArgs(parsed.arguments ?? parsed.parameters ?? {}) })
      }
    } catch { /* not a tool call */ }
  }
  return calls
}

export function cleanModelText(content) {
  return String(content ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '')
    .replace(/^```(?:markdown|md|text)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim()
}

function openAiMessages(system, transcript) {
  const messages = [{ role: 'system', content: system }]
  for (const item of transcript) {
    if (item.role === 'tool') messages.push({ role: 'tool', tool_call_id: item.toolCallId, content: item.content })
    else if (item.role === 'assistant' && item.toolCalls?.length) {
      messages.push({
        role: 'assistant', content: item.content || '',
        tool_calls: item.toolCalls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) } })),
      })
    } else messages.push({ role: item.role, content: item.content })
  }
  return messages
}

function ollamaMessages(system, transcript) {
  const messages = [{ role: 'system', content: system }]
  for (const item of transcript) {
    if (item.role === 'tool') messages.push({ role: 'tool', content: item.content, tool_name: item.name })
    else if (item.role === 'assistant' && item.toolCalls?.length) {
      messages.push({ role: 'assistant', content: item.content || '', tool_calls: item.toolCalls.map((call) => ({ function: { name: call.name, arguments: call.args ?? {} } })) })
    } else messages.push({ role: item.role, content: item.content })
  }
  return messages
}

async function postJson(fetchImpl, url, body, { headers = {}, timeoutMs }) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const text = await response.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = null }
  return { ok: response.ok, status: response.status, data, text }
}

const thinkingUnsupported = new Set()

async function callModel(provider, system, transcript, tools, { fetchImpl, timeoutMs, step }) {
  const known = new Set(tools.map((tool) => tool.name))
  if (provider.kind === 'ollama') {
    const body = {
      model: provider.model,
      messages: ollamaMessages(system, transcript),
      stream: false,
      keep_alive: '30m',
      options: { temperature: 0.2, num_ctx: provider.numCtx, num_predict: OLLAMA_MAX_REPLY_TOKENS },
      ...(tools.length ? { tools: toolSpecs(tools) } : {}),
      ...(thinkingUnsupported.has(provider.model) ? {} : { think: false }),
    }
    let result = await postJson(fetchImpl, `${provider.baseUrl}/api/chat`, body, { timeoutMs })
    if (!result.ok && /think/i.test(result.text) && body.think !== undefined) {
      // Models without a thinking mode reject the flag: remember that and retry once without it.
      thinkingUnsupported.add(provider.model)
      delete body.think
      result = await postJson(fetchImpl, `${provider.baseUrl}/api/chat`, body, { timeoutMs })
    }
    if (!result.ok) throw new Error(`Ollama HTTP ${result.status}: ${result.text.slice(0, 200)}`)
    const message = result.data?.message ?? {}
    let toolCalls = (Array.isArray(message.tool_calls) ? message.tool_calls : [])
      .map((call, index) => ({ id: `call_${step}_${index}`, name: call?.function?.name, args: parseArgs(call?.function?.arguments) }))
      .filter((call) => known.has(call.name))
    if (!toolCalls.length && known.size) toolCalls = textToolCalls(message.content, known).map((call, index) => ({ ...call, id: `call_${step}_t${index}` }))
    return { content: message.content ?? '', toolCalls, model: typeof result.data?.model === 'string' ? result.data.model : '' }
  }

  const body = {
    model: provider.model,
    messages: openAiMessages(system, transcript),
    temperature: 0.2,
    max_tokens: 900,
    stream: false,
    ...(provider.extraBody ?? {}),
    ...(tools.length ? { tools: toolSpecs(tools), tool_choice: 'auto' } : {}),
  }
  const result = await postJson(fetchImpl, `${provider.baseUrl}/chat/completions`, body, { headers: authHeaders(provider), timeoutMs })
  if (!result.ok) throw new Error(`${provider.provider} HTTP ${result.status}: ${String(result.data?.error?.message ?? result.text).slice(0, 200)}`)
  const message = result.data?.choices?.[0]?.message ?? {}
  let toolCalls = (Array.isArray(message.tool_calls) ? message.tool_calls : [])
    .map((call, index) => ({ id: call?.id || `call_${step}_${index}`, name: call?.function?.name, args: parseArgs(call?.function?.arguments) }))
    .filter((call) => known.has(call.name))
  if (!toolCalls.length && known.size) toolCalls = textToolCalls(message.content, known).map((call, index) => ({ ...call, id: `call_${step}_t${index}` }))
  return { content: message.content ?? '', toolCalls, model: typeof result.data?.model === 'string' ? result.data.model : '' }
}

// The bearer key goes only to a provider that has one: a local OpenAI-compatible server may need none.
const authHeaders = (provider) => (provider.apiKey ? { authorization: `Bearer ${provider.apiKey}` } : {})

// ---------- Loop ----------

async function loopWith(provider, { system, messages, tools, executeTool, maxSteps, fetchImpl, deadline }) {
  const transcript = [...messages]
  const toolsUsed = []
  let responseModel = ''
  const remaining = () => deadline - Date.now()
  const callTimeout = () => Math.max(1000, Math.min(remaining(), provider.local ? OLLAMA_CALL_TIMEOUT_MS : CLOUD_CALL_TIMEOUT_MS))
  for (let step = 0; step < maxSteps; step += 1) {
    if (remaining() <= 1000) throw new Error('agent time budget exhausted')
    const reply = await callModel(provider, system, transcript, tools, { fetchImpl, timeoutMs: callTimeout(), step })
    if (reply.model) responseModel = reply.model
    if (!reply.toolCalls.length) {
      const content = cleanModelText(reply.content)
      if (!content) throw new Error('model returned an empty reply')
      return { content, toolsUsed, steps: step + 1, responseModel }
    }
    transcript.push({ role: 'assistant', content: cleanModelText(reply.content), toolCalls: reply.toolCalls })
    for (const call of reply.toolCalls.slice(0, 4)) {
      let output
      try {
        output = await executeTool(call.name, call.args ?? {})
      } catch (error) {
        output = { error: error instanceof Error ? error.message : 'Tool failed.' }
      }
      toolsUsed.push({ name: call.name, args: call.args ?? {}, output })
      const text = typeof output === 'string' ? output : JSON.stringify(output)
      transcript.push({ role: 'tool', toolCallId: call.id, name: call.name, content: text.slice(0, provider.local ? MAX_LOCAL_TOOL_OUTPUT : MAX_TOOL_OUTPUT) })
    }
  }
  // Out of tool steps: ask once more for a plain answer from what was gathered.
  if (remaining() <= 1000) throw new Error('agent time budget exhausted')
  const final = await callModel(provider, system, transcript, [], { fetchImpl, timeoutMs: callTimeout(), step: maxSteps })
  const content = cleanModelText(final.content)
  if (!content) throw new Error('model returned an empty reply')
  return { content, toolsUsed, steps: maxSteps + 1, responseModel: final.model || responseModel }
}

/**
 * Run the tool-calling loop. `messages` are prior turns plus the new user message ({ role, content }).
 * Returns { content, toolsUsed, provider, model, responseModel } or null when every provider failed — callers then
 * answer with the deterministic engine so the person still gets a reply. `responseModel` is the model name the
 * server reported, when it reported one.
 */
export async function runAgent({ config = agentConfig(), system, messages, tools, executeTool, maxSteps = 5, fetchImpl = fetch, onProviderError, logPrefix = '[whatsapp-agent]' }) {
  if (!config.enabled) return null
  const deadline = Date.now() + config.timeoutMs
  for (const provider of config.providers) {
    if (deadline - Date.now() <= 1000) break
    try {
      const result = await loopWith(provider, { system, messages, tools, executeTool, maxSteps, fetchImpl, deadline })
      return { ...result, provider: provider.provider, model: provider.model }
    } catch (error) {
      const reason = error?.name === 'TimeoutError' ? 'timed out' : error?.message ?? 'request failed'
      console.warn(`${logPrefix} ${provider.label} failed: ${reason}`)
      onProviderError?.(provider, reason)
    }
  }
  return null
}

/**
 * Ask the model to fill one structured object (for example the fields of a draft record) and nothing else.
 * Ollama uses grammar-constrained JSON output (format = JSON schema), so even a small model returns valid
 * arguments; OpenAI-compatible providers are forced to call the single tool. Returns { args, provider, model }
 * or null when no provider produced usable JSON.
 */
export async function extractWithModel({ config = agentConfig(), system, messages, name, description = '', schema, fetchImpl = fetch }) {
  if (!config.enabled) return null
  const deadline = Date.now() + config.timeoutMs
  for (const provider of config.providers) {
    const remaining = deadline - Date.now()
    if (remaining <= 1000) break
    const timeoutMs = Math.max(1000, Math.min(remaining, provider.local ? OLLAMA_CALL_TIMEOUT_MS : CLOUD_CALL_TIMEOUT_MS))
    try {
      let args = null
      if (provider.kind === 'ollama') {
        const body = {
          model: provider.model,
          messages: ollamaMessages(system, messages),
          stream: false,
          keep_alive: '30m',
          format: schema,
          options: { temperature: 0, num_ctx: provider.numCtx, num_predict: OLLAMA_MAX_REPLY_TOKENS },
          ...(thinkingUnsupported.has(provider.model) ? {} : { think: false }),
        }
        let result = await postJson(fetchImpl, `${provider.baseUrl}/api/chat`, body, { timeoutMs })
        if (!result.ok && /think/i.test(result.text) && body.think !== undefined) {
          thinkingUnsupported.add(provider.model)
          delete body.think
          result = await postJson(fetchImpl, `${provider.baseUrl}/api/chat`, body, { timeoutMs })
        }
        if (!result.ok) throw new Error(`Ollama HTTP ${result.status}: ${result.text.slice(0, 200)}`)
        args = parseArgs(cleanModelText(result.data?.message?.content))
      } else {
        const body = {
          model: provider.model,
          messages: openAiMessages(system, messages),
          temperature: 0,
          max_tokens: 600,
          stream: false,
          ...(provider.extraBody ?? {}),
          tools: toolSpecs([{ name, description, parameters: schema }]),
          tool_choice: { type: 'function', function: { name } },
        }
        const result = await postJson(fetchImpl, `${provider.baseUrl}/chat/completions`, body, { headers: authHeaders(provider), timeoutMs })
        if (!result.ok) throw new Error(`${provider.provider} HTTP ${result.status}: ${String(result.data?.error?.message ?? result.text).slice(0, 200)}`)
        const call = (result.data?.choices?.[0]?.message?.tool_calls ?? []).find((item) => item?.function?.name === name)
        args = call ? parseArgs(call.function.arguments) : null
      }
      if (args && Object.keys(args).length) return { args, provider: provider.provider, model: provider.model }
      throw new Error('model returned no structured data')
    } catch (error) {
      const reason = error?.name === 'TimeoutError' ? 'timed out' : error?.message ?? 'request failed'
      console.warn(`[whatsapp-agent] ${provider.label} could not extract ${name}: ${reason}`)
    }
  }
  return null
}

/** Convert common Markdown to WhatsApp formatting. */
export function toWhatsAppText(text) {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/__(.+?)__/g, '_$1_')
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
    .replace(/^\s*[-+]\s+/gm, '• ')
    .replace(/^\s*\*\s+(?=\S)/gm, '• ')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
