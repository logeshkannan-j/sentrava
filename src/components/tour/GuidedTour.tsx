import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check, Compass, X } from 'lucide-react'
import { useApp } from '../../lib/app-context'
import { saveTourProgress } from '../../lib/api'
import { rememberTourHere, tourSeenHere } from '../../lib/tour'
import type { ApiContext, AuthMeResponse } from '../../lib/types'
import { cn } from '../../lib/utils'
import { ShieldMark } from '../brand/Logo'
import { Button, IconButton } from '../ui/primitives'

/**
 * First-time guide: a short, skippable walk past the main buttons of the app.
 * Steps point at elements marked with data-tour="…"; a step whose button is not on screen
 * (for example the rail on a phone) falls back to the next selector or is left out.
 *
 * The app loads this file only when the guide is needed: on a first visit, or when someone chooses
 * "Show me around". Because the file may not be loaded yet at that moment, the app counts those requests
 * and passes the count in as `startSignal`.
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
/** Corner of the highlight, in px: the same as `rounded-xl`. */
const SPOT_RADIUS = 8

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

/*
 * The steps, in the order they are shown. Each points at something in the app frame; a step whose target is not
 * on screen is left out, so wide screens and phones each get their own walk:
 *   desktop: your site, the menu, search, new record, Biggie, alerts, your account;
 *   phone:   your site, alerts, new record, menu.
 */
function buildSteps(context: ApiContext | undefined, projectCount: number): TourStep[] {
  const role = context?.role ?? ''
  return [
    {
      id: 'project',
      targets: ['[data-tour="project"]'],
      title: 'Your site',
      body: () => projectCount > 1
        ? 'This shows the site you are working on. Tap it to switch to another project.'
        : 'This is the site you are working on. Everything you see and add belongs to it. Tap it to go back to the dashboard.',
    },
    {
      id: 'workspaces',
      targets: ['[data-tour="workspaces"]'],
      title: 'Every page, in eight groups',
      body: () => 'The menu groups the pages into areas such as Safety, People and Gate. Open one to see its pages. The black tag marks the page you are on.',
    },
    {
      id: 'search',
      targets: ['[data-tour="search"]'],
      title: 'Find anything',
      body: () => 'Search for a worker, permit or inspection by name or number, or jump to any page. You can also press Ctrl and K together.',
    },
    {
      id: 'quick-create',
      targets: ['[data-tour="quick-create"]'],
      title: 'Add something new',
      body: () => quickCreateText(role),
    },
    {
      // Biggie's corner figure steps aside while anything covers the page (this guide too), so point at the menu's row.
      id: 'biggie',
      targets: ['[data-tour="biggie"]'],
      title: 'Ask Biggie',
      body: () => 'Biggie is your safety assistant. Ask in plain words, for example “Which permits expire today?”',
    },
    {
      id: 'notifications',
      targets: ['[data-tour="notifications"]'],
      title: 'Alerts and approvals',
      body: () => 'The bell shows what needs you: approvals, permits about to expire and safety alerts. A red number means new items.',
    },
    {
      id: 'menu',
      targets: ['[data-tour="menu"]'],
      title: 'Every page',
      body: () => 'Tap Menu to see every page, grouped into areas such as Safety, People and Gate, with search, Biggie and your account. The buttons beside it open the pages used most.',
    },
    {
      id: 'account',
      targets: ['[data-tour="account"]'],
      title: 'Your account',
      body: () => 'Your settings, a dark screen or larger text, help, Hide screen and signing out are here. You can open this guide again from here too.',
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

export function GuidedTour({ disabled = false, startSignal = 0 }: { disabled?: boolean; startSignal?: number }) {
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
  const handledSignal = useRef(0)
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
    if (!startSignal || startSignal === handledSignal.current) return
    // Let the menu that started the tour close (and hand focus back) first.
    const timer = window.setTimeout(() => {
      handledSignal.current = startSignal
      autoTried.current = true
      begin(1)
    }, 80)
    return () => window.clearTimeout(timer)
  }, [begin, startSignal])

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
    let left: number
    // Past the side menu's width, so the card does not cover it.
    const menuWidth = parseFloat(window.getComputedStyle(document.querySelector('.app-shell-root') ?? document.documentElement).getPropertyValue('--sidebar-w')) || 0
    const beside = Math.max(rect.right + SPOT_PAD + GAP, rect.left < menuWidth ? menuWidth + GAP : 0)
    if (rect.left < vw * 0.25 && rect.right < vw * 0.4 && beside + width <= vw - EDGE) {
      // Something in the side menu: the card stands beside it, so the menu stays visible.
      left = beside
      top = Math.min(Math.max(EDGE, rect.top + Math.min(rect.height, 160) / 2 - height / 2), Math.max(EDGE, vh - height - EDGE))
    } else {
      if (rect.bottom + SPOT_PAD + GAP + height <= vh - EDGE) top = rect.bottom + SPOT_PAD + GAP
      else if (rect.top - SPOT_PAD - GAP - height >= EDGE) top = rect.top - SPOT_PAD - GAP - height
      else top = Math.max(EDGE, vh - height - EDGE)
      left = Math.min(Math.max(EDGE, rect.left + rect.width / 2 - width / 2), Math.max(EDGE, vw - width - EDGE))
    }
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
              <rect x={spotlight.left} y={spotlight.top} width={spotlight.width} height={spotlight.height} rx={SPOT_RADIUS} fill="black" />
            </mask>
          </defs>
          <rect x="0" y="0" width="100%" height="100%" className="fill-scrim" mask={`url(#${maskId})`} />
        </svg>
      ) : (
        <div className="absolute inset-0 bg-scrim" aria-hidden="true" />
      )}
      {spotlight && (
        // Drawn with the dark theme's colours, so the ring stays bright against the dimmed page in both themes.
        <div data-theme="dark" aria-hidden="true" className="pointer-events-none fixed rounded-xl border-2 border-action" style={spotlight} />
      )}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className={cn('fixed w-[min(22rem,calc(100vw-1.5rem))] rounded-xl border border-line bg-surface p-5 text-ink shadow-pop', cardPos ? 'opacity-100' : 'opacity-0')}
        style={cardPos ?? { left: EDGE, top: EDGE }}
      >
        {index === 0 ? (
          <>
            <div className="flex items-start justify-between gap-3">
              <ShieldMark size={36} />
              <IconButton label="Close the guide" onClick={finish} className="-mr-2 -mt-2"><X size={18} aria-hidden="true" /></IconButton>
            </div>
            <h2 id={titleId} className="mt-3 font-display text-h3 font-bold leading-tight">
              {name ? `Welcome, ${name}` : 'Welcome to SANTRA'}
            </h2>
            <div id={bodyId} className="mt-2 space-y-2 text-body leading-relaxed text-ink-2">
              {roleText && <p>{isSession ? 'You are signed in as' : 'You are working as'} <span className="font-semibold text-ink">{roleText}</span>.</p>}
              <p>{total > 0 ? `Here is a quick look at the main buttons. It takes about a minute, in ${total} short steps.` : 'You can open this guide again from the help menu at any time.'}</p>
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <Button ref={total > 0 ? undefined : primaryRef} variant={total > 0 ? 'ghost' : 'primary'} onClick={finish}>{total > 0 ? 'Skip for now' : 'Got it'}</Button>
              {total > 0 && <Button ref={primaryRef} variant="primary" icon={<Compass size={17} aria-hidden="true" />} onClick={() => setIndex(1)}>Show me around</Button>}
            </div>
          </>
        ) : step && (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-label font-semibold text-ink-2">Step {index} of {total}</span>
              <IconButton label="Close the guide" onClick={finish} className="-mr-2 -mt-1"><X size={18} aria-hidden="true" /></IconButton>
            </div>
            <h2 id={titleId} className="mt-1 font-display text-title font-bold leading-tight">{step.title}</h2>
            <p id={bodyId} className="mt-1.5 text-body leading-relaxed text-ink-2">{step.body(found)}</p>
            <span className="sr-only" aria-live="polite">{`Step ${index} of ${total}. ${step.title}. ${step.body(found)}`}</span>
            <div className="mt-4 flex items-center gap-1" aria-hidden="true">
              {steps.map((item, position) => (
                <span key={item.id} className={cn('h-1.5 flex-1 rounded-xs', position < index ? 'bg-action' : 'bg-surface-3')} />
              ))}
            </div>
            <div className="mt-4 flex items-center gap-2">
              <Button variant="ghost" className="-ml-2 mr-auto px-2.5" onClick={finish}>Skip</Button>
              {index > 1 && <Button variant="secondary" icon={<ArrowLeft size={16} aria-hidden="true" />} onClick={() => setIndex(index - 1)}>Back</Button>}
              <Button ref={primaryRef} variant="primary" onClick={next}>
                {lastStep ? <><Check size={16} aria-hidden="true" />Finish</> : <>Next<ArrowRight size={16} aria-hidden="true" /></>}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
