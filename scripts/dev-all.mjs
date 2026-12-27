import { spawn } from 'node:child_process'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { autoWebhookEnabled, pointMetaAt, tunnelAnswers } from '../server/meta-webhook.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const children = [
  spawn(process.execPath, [resolve(root, 'server/index.mjs')], { cwd: root, stdio: 'inherit' }),
  spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1'], { cwd: root, stdio: 'inherit' }),
]
let shuttingDown = false

// ---------- Optional free public tunnel for the WhatsApp webhook ----------
// WHATSAPP_TUNNEL=cloudflared starts a Cloudflare quick tunnel (no account needed) to the webhook-only
// listener on WHATSAPP_WEBHOOK_PORT, so Meta can reach this PC while the rest of the API stays private.
// Quick-tunnel URLs change on every start, so this script also keeps WhatsApp working on its own:
//  - it gives Meta each new URL itself (a phone-number webhook override), so nothing has to be pasted again;
//  - it starts a new tunnel if cloudflared stops, and replaces the tunnel if the public URL stops answering.
const tunnelInfoPath = resolve(root, 'data/whatsapp-tunnel.json')
const tunnelMode = String(process.env.WHATSAPP_TUNNEL ?? '').trim().toLowerCase()
const webhookPort = Number(process.env.WHATSAPP_WEBHOOK_PORT ?? 0)
let tunnel = null
let tunnelUrl = null
let tunnelRestarts = 0
let tunnelFailures = 0
let cloudflaredMissing = false

function cloudflaredPath() {
  const candidates = [
    process.env.CLOUDFLARED_PATH,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'cloudflared', 'cloudflared.exe'),
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
  ].filter(Boolean)
  return candidates.find((candidate) => existsSync(candidate)) ?? 'cloudflared'
}

function removeTunnelInfo() {
  try { rmSync(tunnelInfoPath, { force: true }) } catch { /* already gone */ }
}

let metaRun = 0

/** Give Meta the new URL; a newer tunnel (or shutdown) cancels an older attempt that is still waiting. */
function updateMeta(callback) {
  const run = ++metaRun
  void pointMetaAt(callback, { isCancelled: () => run !== metaRun || shuttingDown })
}

function startTunnel() {
  if (!Number.isInteger(webhookPort) || webhookPort <= 0) {
    console.warn('[tunnel] WHATSAPP_TUNNEL=cloudflared needs WHATSAPP_WEBHOOK_PORT (for example 3002). Tunnel not started.')
    return
  }
  removeTunnelInfo()
  tunnelUrl = null
  const child = spawn(cloudflaredPath(), ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${webhookPort}`], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  let announced = false
  const onOutput = (chunk) => {
    const text = String(chunk)
    const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i)
    if (match && !announced) {
      announced = true
      tunnelUrl = match[0]
      tunnelRestarts = 0
      tunnelFailures = 0
      writeFileSync(tunnelInfoPath, JSON.stringify({ url: match[0], pid: child.pid, startedAt: new Date().toISOString() }, null, 2))
      const callback = `${match[0]}/api/whatsapp/webhook`
      const automatic = autoWebhookEnabled()
      console.log([
        '',
        '──────────────────────────────────────────────────────────────────────',
        ' WhatsApp webhook is reachable from the internet at:',
        `   ${callback}`,
        automatic
          ? ' SANTRA gives this URL to Meta by itself on every start (see the [meta] line below).'
          : ' WHATSAPP_AUTO_WEBHOOK=off: paste this URL in Meta → WhatsApp → Configuration → Webhook.',
        ' First time only: in the Meta app, WhatsApp → Configuration → Webhook → Edit, paste this URL',
        ' and the WHATSAPP_VERIFY_TOKEN value from .env, then subscribe to the "messages" field.',
        '──────────────────────────────────────────────────────────────────────',
        '',
      ].join('\n'))
      updateMeta(callback)
    }
    for (const line of text.split(/\r?\n/)) {
      if (/\bERR\b/.test(line)) console.warn(`[tunnel] ${line.trim()}`)
    }
  }
  child.stdout.on('data', onOutput)
  child.stderr.on('data', onOutput)
  child.on('error', (error) => {
    if (error.code === 'ENOENT') cloudflaredMissing = true
    console.warn(`[tunnel] Could not start cloudflared (${error.message}). Install it, or set CLOUDFLARED_PATH to cloudflared.exe. The app keeps running without a public webhook.`)
  })
  child.on('exit', (code) => {
    if (tunnel === child) tunnel = null
    tunnelUrl = null
    removeTunnelInfo()
    if (shuttingDown || cloudflaredMissing) return
    // Self-healing: start a fresh tunnel (its new URL goes to Meta automatically), backing off if it keeps failing.
    tunnelRestarts += 1
    const wait = Math.min(60_000, 5_000 * tunnelRestarts)
    console.warn(`[tunnel] cloudflared stopped (exit ${code}). Starting a new tunnel in ${Math.round(wait / 1000)} s…`)
    setTimeout(() => { if (!shuttingDown && !tunnel) startTunnel() }, wait)
  })
  tunnel = child
}

/** Every five minutes, check the public URL; after three failed checks in a row, replace the tunnel. */
function watchTunnel() {
  const timer = setInterval(async () => {
    if (shuttingDown || !tunnel || !tunnelUrl) return
    if (await tunnelAnswers(`${tunnelUrl}/api/whatsapp/webhook`)) {
      tunnelFailures = 0
      return
    }
    tunnelFailures += 1
    if (tunnelFailures >= 3 && tunnel) {
      console.warn('[tunnel] The public webhook URL stopped answering. Replacing the tunnel…')
      tunnelFailures = 0
      tunnel.kill()
    }
  }, 5 * 60_000)
  timer.unref()
}

function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  for (const child of children) {
    if (child.exitCode === null) child.kill()
  }
  if (tunnel && tunnel.exitCode === null) tunnel.kill()
  removeTunnelInfo()
  process.exitCode = code
}

for (const child of children) {
  child.on('error', (error) => {
    console.error('Could not start SANTRA development process:', error)
    shutdown(1)
  })
  child.on('exit', (code) => {
    if (!shuttingDown && code !== 0) shutdown(code ?? 1)
  })
}

if (tunnelMode === 'cloudflared') {
  startTunnel()
  watchTunnel()
} else if (tunnelMode) {
  console.warn(`[tunnel] Unknown WHATSAPP_TUNNEL value "${tunnelMode}". Use "cloudflared" or leave it empty.`)
}

process.on('SIGINT', () => shutdown())
process.on('SIGTERM', () => shutdown())
process.on('exit', removeTunnelInfo)
