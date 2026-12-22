import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check, Compass, X } from 'lucide-react'
import { useApp } from '../../lib/app-context'
import { saveTourProgress } from '../../lib/api'
import { rememberTourHere, tourSeenHere, TOUR_START_EVENT } from '../../lib/tour'
import type { ApiContext, AuthMeResponse } from '../../lib/types'
import { cn } from '../../lib/utils'
import { ShieldMark } from '../brand/Logo'

/**
 * First-time guide: a short, skippable walk past the main buttons of the app.
 * Steps point at elements marked with data-tour="…"; a step whose button is not on screen
 * (for example the help button on a phone) falls back to the next selector or is left out.
 */

interface TourStep {
  id: string
  targets: string[]
  title: string
  body: (found: string) => string
}

const EDGE = 12
const GAP = 14
const SPOT_PAD = 6

function quickCreateText(role: string) {
  switch (role) {
    case 'gate_operator': return 'Register a worker or open the gate terminal from here.'
    case 'workforce_admin': return 'Register new workers and add their records from here.'
    case 'procurement_manager': return 'Add store and material records from here, such as a purchase request.'
    case 'contractor': return 'Raise a permit or a report for your crew from here.'
    case 'engineering_manager': return 'Add an equipment inspection or a maintenance record from here.'
    case 'quality_manager': return 'Raise a quality inspection or a non-conformance from here.'
    case 'safety_manager':
    case 'safety_officer': return 'Start a permit, an inspection or an incident report in a few taps.'
    default: return 'Start a new permit, inspection or report. Pick the form you need from the list.'
  }
}

function buildSteps(context: ApiContext | undefined, projectCount: number): TourStep[] {
  const role = context?.role ?? ''
  return [
    {
      id: 'project',
      targets: ['[data-tour="project"]'],
      title: 'Your site',
      body: () => projectCount > 1
        ? 'This shows the site you are working on. Tap it to switch to another project.'
        : 'This is the site you are working on. Everything you see and add belongs to it.',
    },
    {
      id: 'search',
      targets: ['[data-tour="sidebar-search"]', '[data-tour="search"]'],
      title: 'Find anything',
      body: () => 'Search for a worker, permit or inspection by name or number, or jump to any page. On a computer you can press Ctrl + K.',
    },
    {
      id: 'quick-create',
      targets: ['[data-tour="quick-create"]'],
      title: 'Add something new',
      body: () => quickCreateText(role),
    },
    {
      id: 'notifications',
      targets: ['[data-tour="notifications"]'],
      title: 'Alerts and approvals',
      body: () => 'The bell shows what needs you: approvals, permits about to expire and safety alerts. A red number means new items.',
    },
    {
      id: 'biggie',
      targets: ['[data-biggie] button', '[data-tour="biggie"]'],
      title: 'Ask Biggie',
      body: () => 'Biggie is your safety assistant. Ask in plain words, for example “Which permits expire today?”',
    },
    {
      id: 'help',
      targets: ['[data-tour="help"]', '[data-tour="menu"]'],
      title: 'Help is always here',
      body: (found) => found.includes('menu')
        ? 'To see this guide again, open the menu, tap your name at the bottom and choose “Show me around”.'
        : 'Open help any time to see this guide again or to ask for support.',
    },
  ]
}

function visibleElement(selectors: string[]): { element: HTMLElement; selector: string } | null {
  for (const selector of selectors) {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector))
    for (const element of nodes) {
      const rect = element.getBoundingClientRect()
      if (rect.width < 4 || rect.height < 4) continue
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight) continue
      const style = window.getComputedStyle(element)
      if (style.visibility === 'hidden' || style.display === 'none') continue
      return { element, selector }
    }
  }
  return null
}

function firstName(name: string | undefined) {
  const first = (name ?? '').trim().split(/\s+/)[0]
  return first && first.length > 1 ? first.replace(/[.,]$/, '') : ''
}

const someDialogOpen = () => Boolean(document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]'))

export function GuidedTour({ disabled = false }: { disabled?: boolean }) {
  const { context, activeNav, projects } = useApp()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  // 0 is the welcome card; 1…n are the steps that point at the screen.
  const [index, setIndex] = useState(0)
  const [steps, setSteps] = useState<TourStep[]>([])
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [found, setFound] = useState('')
  const [cardPos, setCardPos] = useState<{ left: number; top: number } | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const primaryRef = useRef<HTMLButtonElement | null>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const autoTried = useRef(false)
  const titleId = useId()
  const bodyId = useId()
  const maskId = `tour-mask-${useId().replace(/:/g, '')}`

  const isSession = context?.authMode === 'session' && Boolean(context?.user)
  const accountKey = isSession ? `user:${context?.user?.id}` : 'local'
  const doneOnServer = isSession ? Boolean(context?.user?.tourCompletedAt) : false

  const begin = useCallback((startAt: number) => {
    const available = buildSteps(context, projects.length).filter((step) => visibleElement(step.targets))
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSteps(available)
    setIndex(available.length ? Math.min(startAt, available.length) : 0)
    setOpen(true)
  }, [context, projects.length])

  const finish = useCallback(() => {
    setOpen(false)
    setRect(null)
    setCardPos(null)
    rememberTourHere(accountKey)
    if (isSession) {
      saveTourProgress(true)
        .then((result) => {
          const stamp = result.tourCompletedAt ?? new Date().toISOString()
          queryClient.setQueryData<ApiContext | undefined>(['context'], (current) => (current?.user ? { ...current, user: { ...current.user, tourCompletedAt: stamp } } : current))
          queryClient.setQueryData<AuthMeResponse | undefined>(['auth-me'], (current) => (current?.user ? { ...current, user: { ...current.user, tourCompletedAt: stamp } } : current))
        })
        .catch(() => { /* remembered in this browser anyway */ })
    }
    const target = returnFocus.current
    returnFocus.current = null
    window.setTimeout(() => { if (target?.isConnected) target.focus() }, 0)
  }, [accountKey, isSession, queryClient])

  // "Show me around" from the help or account menu.
  useEffect(() => {
    const onStart = () => {
      // Let the menu that started the tour close (and hand focus back) first.
      window.setTimeout(() => begin(1), 80)
    }
    window.addEventListener(TOUR_START_EVENT, onStart)
    return () => window.removeEventListener(TOUR_START_EVENT, onStart)
  }, [begin])

  // First visit: open the welcome card once the screen has settled.
  useEffect(() => {
    if (autoTried.current || open || disabled || !context) return
    if (doneOnServer || tourSeenHere(accountKey)) { autoTried.current = true; return }
    if (activeNav === 'worker-entry') return // never cover the gate terminal; try again on the next page
    const timer = window.setTimeout(() => {
      if (someDialogOpen()) return
      autoTried.current = true
      begin(0)
    }, 900)
    return () => window.clearTimeout(timer)
  }, [accountKey, activeNav, begin, context, disabled, doneOnServer, open])

  // Hidden while the workspace is locked; it comes back where it was after unlocking.
  const visible = open && !disabled
  const step = index > 0 ? steps[index - 1] : null
  const shownRect = visible && step ? rect : null

  // Follow the highlighted button while the page moves or resizes.
  useEffect(() => {
    if (!visible || !step) return
    let frame = 0
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const hit = visibleElement(step.targets)
        setFound(hit?.selector ?? '')
        setRect((current) => {
          const next = hit?.element.getBoundingClientRect() ?? null
          if (!next || !current) return next
          const same = Math.abs(next.left - current.left) < 0.5 && Math.abs(next.top - current.top) < 0.5 && Math.abs(next.width - current.width) < 0.5 && Math.abs(next.height - current.height) < 0.5
          return same ? current : next
        })
      })
    }
    measure()
    const timer = window.setInterval(measure, 400)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      cancelAnimationFrame(frame)
      window.clearInterval(timer)
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [visible, step])

  // Place the card next to the highlighted button (below it, or above when there is no room).
  useLayoutEffect(() => {
    if (!visible) return
    const card = cardRef.current
    if (!card) return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const width = card.offsetWidth
    const height = card.offsetHeight
    const rect = shownRect
    if (!rect) {
      setCardPos({ left: Math.max(EDGE, (vw - width) / 2), top: Math.max(EDGE, (vh - height) / 2) })
      return
    }
    let top: number
    if (rect.bottom + SPOT_PAD + GAP + height <= vh - EDGE) top = rect.bottom + SPOT_PAD + GAP
    else if (rect.top - SPOT_PAD - GAP - height >= EDGE) top = rect.top - SPOT_PAD - GAP - height
    else top = Math.max(EDGE, vh - height - EDGE)
    const left = Math.min(Math.max(EDGE, rect.left + rect.width / 2 - width / 2), Math.max(EDGE, vw - width - EDGE))
    setCardPos((current) => (current && Math.abs(current.left - left) < 0.5 && Math.abs(current.top - top) < 0.5 ? current : { left, top }))
  }, [visible, shownRect, index, steps.length, found])

  // Keyboard: Esc skips, arrows move, Tab stays inside the card.
  useEffect(() => {
    if (!visible) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(); return }
      if (event.key === 'ArrowRight' && index > 0) { event.preventDefault(); if (index >= steps.length) finish(); else setIndex(index + 1); return }
      if (event.key === 'ArrowLeft' && index > 1) { event.preventDefault(); setIndex(index - 1); return }
      if (event.key === 'Tab' && cardRef.current) {
        const focusable = Array.from(cardRef.current.querySelectorAll<HTMLElement>('button:not([disabled])'))
        if (!focusable.length) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        const inside = cardRef.current.contains(document.activeElement)
        if (event.shiftKey && (document.activeElement === first || !inside)) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && (document.activeElement === last || !inside)) { event.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [finish, index, visible, steps.length])

  // Keep keyboard focus on the main button of each card.
  useEffect(() => {
    if (!visible) return
    const timer = window.setTimeout(() => primaryRef.current?.focus({ preventScroll: true }), 30)
    return () => window.clearTimeout(timer)
  }, [visible, index])

  // Local mode has no real person behind it, so greet generally there.
  const name = isSession ? firstName(context?.name ?? context?.user?.name) : ''
  const roleText = context?.roleLabel ?? ''
  const total = steps.length
  const lastStep = index >= total

  const spotlight = useMemo(() => {
    if (!shownRect) return null
    return { left: shownRect.left - SPOT_PAD, top: shownRect.top - SPOT_PAD, width: shownRect.width + SPOT_PAD * 2, height: shownRect.height + SPOT_PAD * 2 }
  }, [shownRect])

  if (!visible || typeof document === 'undefined') return null

  const next = () => { if (lastStep) finish(); else setIndex(index + 1) }

  return createPortal(
    <div className="fixed inset-0 z-[250]" data-tour-overlay="">
      {/* Dim the page with a cut-out around the highlighted button; clicks on the dim area do nothing,
          so the guide is not lost by accident. */}
      {spotlight ? (
        <svg className="absolute inset-0 h-full w-full" aria-hidden="true">
          <defs>
            <mask id={maskId}>
              <rect x="0" y="0" width="100%" height="100%" fill="white" />
              <rect x={spotlight.left} y={spotlight.top} width={spotlight.width} height={spotlight.height} rx="14" fill="black" />
            </mask>
          </defs>
          <rect x="0" y="0" width="100%" height="100%" fill="rgba(4, 7, 13, 0.62)" mask={`url(#${maskId})`} />
        </svg>
      ) : (
        <div className="absolute inset-0 bg-[#04070d]/60 backdrop-blur-[2px]" aria-hidden="true" />
      )}
      {spotlight && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-[14px] border-2 border-gold-bright shadow-[0_0_0_6px_rgba(141,185,240,0.28)]"
          style={spotlight}
        />
      )}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className={cn(
          'fixed w-[min(348px,calc(100vw-24px))] rounded-2xl border border-line bg-surface p-5 text-ink shadow-[var(--shadow-pop)] transition-[left,top,opacity] duration-300 ease-[cubic-bezier(.2,.7,.2,1)] motion-reduce:transition-none',
          cardPos ? 'opacity-100' : 'opacity-0',
        )}
        style={cardPos ?? { left: EDGE, top: EDGE }}
      >
        {index === 0 ? (
          <>
            <div className="flex items-start justify-between gap-3">
              <span className="grid size-11 place-items-center rounded-xl bg-gold-soft" aria-hidden="true"><ShieldMark size={26} /></span>
              <button type="button" onClick={finish} className="-mr-1.5 -mt-1.5 grid size-8 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink" aria-label="Close the guide">
                <X size={16} />
              </button>
            </div>
            <h2 id={titleId} className="mt-3 font-display text-[19px] font-semibold leading-tight tracking-[-0.02em]">
              {name ? `Welcome, ${name}` : 'Welcome to SENTRAVA'}
            </h2>
            <div id={bodyId} className="mt-1.5 space-y-2 text-[13px] leading-relaxed text-ink-2">
              {roleText && <p>{isSession ? 'You are signed in as' : 'You are working as'} <span className="font-bold text-ink">{roleText}</span>.</p>}
              <p>{total > 0 ? `Here is a quick look at the main buttons. It takes about a minute, in ${total} short steps.` : 'You can open this guide again from the help menu at any time.'}</p>
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button ref={total > 0 ? undefined : primaryRef} type="button" onClick={finish} className="h-10 rounded-xl px-3.5 text-[13px] font-bold text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink">{total > 0 ? 'Skip for now' : 'Got it'}</button>
              {total > 0 && (
                <button ref={primaryRef} type="button" onClick={() => setIndex(1)} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[linear-gradient(120deg,#8DB9F0,#F5B69E)] px-4 text-[13px] font-extrabold text-[#13213A] shadow-[0_12px_24px_-14px_rgba(47,101,157,.8)] transition-[filter] hover:brightness-[1.04] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold">
                  <Compass size={15} aria-hidden="true" />Show me around
                </button>
              )}
            </div>
          </>
        ) : step && (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-gold">Step {index} of {total}</span>
              <button type="button" onClick={finish} className="-mr-1.5 grid size-8 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink" aria-label="Close the guide">
                <X size={16} />
              </button>
            </div>
            <h2 id={titleId} className="mt-1 font-display text-[18px] font-semibold leading-tight tracking-[-0.02em]">{step.title}</h2>
            <p id={bodyId} className="mt-1.5 text-[13px] leading-relaxed text-ink-2">{step.body(found)}</p>
            <span className="sr-only" aria-live="polite">{`Step ${index} of ${total}. ${step.title}. ${step.body(found)}`}</span>
            <div className="mt-4 flex items-center gap-1.5" aria-hidden="true">
              {steps.map((item, position) => (
                <span key={item.id} className={cn('h-1.5 rounded-full transition-all', position + 1 === index ? 'w-6 bg-gold-bright' : position + 1 < index ? 'w-1.5 bg-gold-bright/60' : 'w-1.5 bg-surface-3')} />
              ))}
            </div>
            <div className="mt-4 flex items-center gap-2">
              <button type="button" onClick={finish} className="mr-auto h-9 rounded-lg px-2 text-[12.5px] font-bold text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink">Skip tour</button>
              {index > 1 && (
                <button type="button" onClick={() => setIndex(index - 1)} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line px-3 text-[12.5px] font-bold text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink">
                  <ArrowLeft size={14} aria-hidden="true" />Back
                </button>
              )}
              <button ref={primaryRef} type="button" onClick={next} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[linear-gradient(120deg,#8DB9F0,#F5B69E)] px-3.5 text-[12.5px] font-extrabold text-[#13213A] transition-[filter] hover:brightness-[1.04] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold">
                {lastStep ? <><Check size={14} aria-hidden="true" />Finish</> : <>Next<ArrowRight size={14} aria-hidden="true" /></>}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
