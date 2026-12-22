import { PERMIT_TEMPLATE_ROLES } from './permit-workflow.mjs'

const decode = (value) => {
  try { return decodeURIComponent(value) } catch { return value }
}

export const isPermitRoute = (pathname) => pathname === '/api/permit-checklists'
  || pathname.startsWith('/api/permit-checklists/')
  || pathname.startsWith('/api/permits/')

/**
 * Permit document and company checklist routes. `send` and `readJson` are the server's helpers.
 * Returns true when the request was answered.
 */
export async function handlePermitRequest({ request, response, pathname, context, store, send, readJson }) {
  const permits = store.permits
  const reply = (result) => {
    if (result?.error) {
      send(response, result.status ?? 400, { error: result.error, ...(result.details ? { details: result.details } : {}) })
    } else {
      send(response, 200, result)
    }
    return true
  }
  if (context.allowedTypes !== '*' && !context.allowedTypes.includes('permit')) {
    send(response, 403, { error: 'Your role cannot open work permits.' })
    return true
  }

  if (pathname === '/api/permit-checklists') {
    if (request.method !== 'GET') return false
    send(response, 200, { templates: permits.listChecklistTemplates(), canManage: PERMIT_TEMPLATE_ROLES.includes(context.role) })
    return true
  }
  const templateMatch = pathname.match(/^\/api\/permit-checklists\/([^/]+)$/)
  if (templateMatch) {
    const type = decode(templateMatch[1])
    if (request.method === 'PUT') return reply(permits.saveChecklistTemplate(type, await readJson(request, { maxBytes: 512 * 1024 }), context))
    if (request.method === 'DELETE') return reply(permits.resetChecklistTemplate(type, context))
    return false
  }

  const permitMatch = pathname.match(/^\/api\/permits\/([^/]+)(?:\/(document|sign|actions))?$/)
  if (!permitMatch) return false
  const id = decode(permitMatch[1])
  const part = permitMatch[2] ?? ''
  if (!part && request.method === 'GET') {
    const permit = permits.getPermit(id, context)
    if (!permit) { send(response, 404, { error: 'Permit not found in the selected project.' }); return true }
    send(response, 200, { permit })
    return true
  }
  if (part === 'document' && request.method === 'PUT') return reply(permits.savePermitDocument(id, await readJson(request), context))
  if (part === 'sign' && request.method === 'POST') return reply(permits.signPermit(id, await readJson(request), context))
  if (part === 'actions' && request.method === 'POST') return reply(permits.actOnPermit(id, await readJson(request), context))
  return false
}

/** Checks for expired permits now and then every minute. */
export function startPermitExpiryTimer(store, intervalMs = 60_000) {
  const run = () => {
    try {
      const expired = store.permits.expireDuePermits()
      if (expired.length) console.log(`Permits expired: ${expired.join(', ')}`)
    } catch (error) {
      console.error('Permit expiry check failed:', error)
    }
  }
  run()
  const timer = setInterval(run, intervalMs)
  timer.unref?.()
  return timer
}
