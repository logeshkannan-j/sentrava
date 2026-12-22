import { useQuery } from '@tanstack/react-query'
import { BellOff, ChevronRight, Sparkles, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { getDashboard } from '../../lib/api'
import { useApp } from '../../lib/app-context'
import { useMediaQuery } from '../../lib/hooks'
import { getNav } from '../../lib/navigation'
import { cn } from '../../lib/utils'
import { Biggie3D } from './Biggie3D'
import { BIGGIE_ACTION_MS, useBiggieMood, type BiggieMood } from './biggie-mood'
import { areaTip, buildTips, greetingTip, pageTip, pickTip, type BiggieTip, type PageInfo, type TipAction } from './biggie-tips'

const POSITION_KEY = 'sentrava.biggie.fromRight'
const MUTE_KEY = 'sentrava.biggie.tipsMutedUntil'
const SEEN_KEY = 'sentrava.biggie.seenTips'
/** Set once Biggie has spoken up by himself this session: he does that at most once. */
const AUTO_KEY = 'sentrava.biggie.autoTipShown'
const EDGE = 8
const BUBBLE_WIDTH = 288
/** Large screens get the standing figure; smaller ones a round avatar button. Matches Tailwind `lg`. */
const DESKTOP_MIN = 1024
const STAGE_WIDTH = 124
const STAGE_HEIGHT = 154
/** Pages where Biggie stays out of the way: the gate scanner and the worker sign-up form. */
const HIDDEN_ON = new Set(['worker-entry', 'worker-registration'])
/** How long Biggie keeps looking at a spot that was tapped. */
const LOOK_MS = 2600
/** At most one question about a tapped section every this often. */
const AREA_COOLDOWN_MS = 30_000
/** Live-data insights: the first after this long, then every few minutes. */
const INSIGHT_FIRST_MS = 75_000
const INSIGHT_MIN_MS = 150_000
const INSIGHT_SPREAD_MS = 90_000
/** A suggestion stays up this long unless the pointer or focus is on it. */
const TIP_SHOW_MS = 7_000

type Point = { x: number; y: number }

const INTERACTIVE = [
  'input', 'textarea', 'select', 'button', 'a', 'label', 'summary', 'option', 'video', 'audio', '[contenteditable=""]', '[contenteditable="true"]',
  '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]', '[role="option"]', '[role="switch"]', '[role="checkbox"]', '[role="radio"]', '[role="slider"]',
].join(', ')

const tidy = (text?: string | null) => {
  const value = (text ?? '').replace(/\s+/g, ' ').trim()
  return value.length >= 3 && value.length <= 60 ? value : null
}

/**
 * Name the section of the page that was tapped (a card's heading, a labelled region or a table caption),
 * or null when the tap was on a control, in a dialog, in the navigation or nowhere identifiable.
 */
function describeArea(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null
  if (target.closest(INTERACTIVE)) return null
  if (window.getComputedStyle(target).cursor === 'pointer') return null
  if (target.closest('[role="dialog"], [aria-modal="true"], nav, [data-biggie]')) return null
  // The app's top bar is not a section of the page (a card's own <header> is).
  const banner = target.closest('header')
  if (banner && !banner.closest('main')) return null
  let node: Element | null = target
  for (let depth = 0; node && depth < 12; depth += 1, node = node.parentElement) {
    if (node.tagName === 'MAIN' || node === document.body) break
    const named = node.getAttribute('aria-label')
    if (named && /^(SECTION|ARTICLE|ASIDE|FIGURE|TABLE|FORM)$/.test(node.tagName)) return tidy(named)
    if (node.matches('section, article, figure, table, .surface')) {
      const text = tidy(node.querySelector('h2, h3, h4, caption, legend, .eyebrow')?.textContent)
      if (text) return text
    }
  }
  return null
}

/** Where the page's main content is, for Biggie to look at when a new page opens. */
function mainContentPoint(): Point {
  const main = document.getElementById('main-content')
  const rect = main?.getBoundingClientRect()
  if (!rect || rect.width < 10) return { x: window.innerWidth * 0.45, y: window.innerHeight * 0.4 }
  return { x: rect.left + rect.width * 0.42, y: Math.max(rect.top + 80, window.innerHeight * 0.32) }
}

/** Width of the fixed sidebar on large screens (on smaller ones it slides over the page instead). */
function sidebarWidth(): number {
  if (window.innerWidth < DESKTOP_MIN) return 0
  const root = document.querySelector('.app-shell-root')
  const value = root ? Number.parseFloat(window.getComputedStyle(root).getPropertyValue('--sidebar-w')) : Number.NaN
  return Number.isFinite(value) ? value : 0
}

/** Is something open on top of the page: a dialog, side sheet, the guided tour or the phone menu? */
function pageCovered(): boolean {
  const layers = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]'))
  if (layers.some((node) => !node.closest('[data-biggie]'))) return true
  return Boolean(document.querySelector('.app-shell-root > button[aria-label="Close navigation"]'))
}

function readStorage(storage: 'local' | 'session', key: string): string | null {
  try {
    return (storage === 'local' ? window.localStorage : window.sessionStorage).getItem(key)
  } catch {
    return null
  }
}

function writeStorage(storage: 'local' | 'session', key: string, value: string) {
  try {
    ;(storage === 'local' ? window.localStorage : window.sessionStorage).setItem(key, value)
  } catch {
    /* storage unavailable (private mode): keep working without persistence */
  }
}

function readSeen(): string[] {
  try {
    const parsed = JSON.parse(readStorage('session', SEEN_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

interface DragState {
  pointerId: number
  startX: number
  startY: number
  grabX: number
  grabY: number
  restTop: number
  moved: boolean
}

/**
 * Biggie, SENTRAVA's on-screen safety assistant. On large screens the 3D model stands in the bottom corner:
 * he powers up when the app opens, follows your cursor with his eyes and turns to look wherever you tap or
 * click. He speaks up by himself at most once a session (a greeting, or a question about the page), and
 * that suggestion closes on its own after a few seconds or when you change page. He can be dragged along
 * the bottom of the screen, clicked to open the chat, and silenced for a day with “Quiet today”. On phones
 * and tablets he is a small round button that opens the chat. He steps aside while a dialog, side sheet or
 * the phone menu is open, and on the gate scanner and worker sign-up pages.
 */
export function BiggieCompanion({ hidden = false }: { hidden?: boolean }) {
  const { openAI, navigate, projectId, aiFocus, context, activeNav } = useApp()
  const chatMood = useBiggieMood()
  const desktop = useMediaQuery(`(min-width: ${DESKTOP_MIN}px)`)
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const off = hidden || HIDDEN_ON.has(activeNav)
  const width = STAGE_WIDTH
  const height = STAGE_HEIGHT

  const dashboardQuery = useQuery({
    queryKey: ['dashboard', projectId],
    queryFn: ({ signal }) => getDashboard(signal),
    staleTime: 60_000,
    enabled: !off && desktop,
  })
  const stats = dashboardQuery.data?.stats
  const name = context?.user?.name ?? context?.name ?? null
  const focusLabel = aiFocus?.label ?? null

  const [localMood, setLocalMood] = useState<BiggieMood>('idle')
  const [pointDir, setPointDir] = useState<-1 | 0 | 1>(0)
  const [focusPoint, setFocusPoint] = useState<Point | null>(null)
  const [dragging, setDragging] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [tip, setTip] = useState<BiggieTip | null>(null)
  const [typed, setTyped] = useState(0)
  const [bubbleLeft, setBubbleLeft] = useState(0)
  const [muted, setMuted] = useState(() => Number(readStorage('local', MUTE_KEY) ?? 0) > Date.now())
  const [ready, setReady] = useState(false)
  // Something (a dialog, side sheet, tour or the phone menu) is open over the page.
  const [covered, setCovered] = useState(false)
  // Switching between the standing figure, the avatar button and nothing unmounts the 3D view; the
  // standing figure then waits for its new first frame again.
  const view = off ? 'off' : desktop ? 'stage' : 'avatar'
  const [shownView, setShownView] = useState(view)
  if (view !== shownView) {
    setShownView(view)
    setReady(false)
  }

  const containerRef = useRef<HTMLElement>(null)
  const bubbleHoverRef = useRef(false)
  const tipRef = useRef<BiggieTip | null>(null)
  const hoverRef = useRef(false)
  const chatActiveRef = useRef(false)
  const coveredRef = useRef(false)
  const motion = useRef({
    x: 0, dy: 0, fromRight: 12, busy: false, actionTimer: 0, lookTimer: 0, shown: 0, placed: false, lastAreaAt: 0,
    seen: new Set<string>(), drag: null as DragState | null, suppressClick: false, autoShown: false,
    reposition: null as (() => void) | null,
  })

  const chatActive = chatMood !== 'idle' && chatMood !== 'blink'
  // Suggestions are built when Biggie is about to speak, from the latest numbers.
  const tipInputs = useRef({ stats, focusLabel, name, activeNav })
  useEffect(() => { tipInputs.current = { stats, focusLabel, name, activeNav } }, [stats, focusLabel, name, activeNav])
  useEffect(() => { tipRef.current = tip }, [tip])
  useEffect(() => { chatActiveRef.current = chatActive }, [chatActive])

  /** Keep Biggie on screen and clear of the sidebar. */
  const clampX = useCallback((x: number) => {
    const max = Math.max(EDGE, window.innerWidth - width - EDGE)
    const min = Math.min(max, EDGE + sidebarWidth())
    return Math.min(max, Math.max(min, x))
  }, [width])

  const place = useCallback(() => {
    const node = containerRef.current
    if (node) node.style.transform = `translate3d(${Math.round(motion.current.x)}px, ${Math.round(motion.current.dy)}px, 0)`
  }, [])

  // His place is kept as a distance from the right edge, so he returns to it when the window grows again.
  const savePosition = useCallback(() => {
    const state = motion.current
    state.fromRight = Math.max(0, Math.round(window.innerWidth - state.x - width))
    writeStorage('local', POSITION_KEY, String(state.fromRight))
  }, [width])

  /** Play a mood for a while, then settle back to idle. */
  const act = useCallback((mood: BiggieMood, ms = BIGGIE_ACTION_MS[mood] ?? 2400) => {
    const state = motion.current
    window.clearTimeout(state.actionTimer)
    state.busy = true
    setLocalMood(mood)
    state.actionTimer = window.setTimeout(() => {
      state.busy = false
      setLocalMood('idle')
    }, ms)
  }, [])

  /** Turn to look at a point on the page; `holdMs` 0 keeps looking until told otherwise. */
  const lookAt = useCallback((point: Point | null, holdMs = LOOK_MS) => {
    const state = motion.current
    window.clearTimeout(state.lookTimer)
    setFocusPoint(point)
    if (point) {
      const center = state.x + width / 2
      setPointDir(point.x < center ? -1 : 1)
      if (holdMs > 0) state.lookTimer = window.setTimeout(() => setFocusPoint(null), holdMs)
    }
  }, [width])

  const pageInfo = useCallback((): PageInfo => {
    const nav = getNav(tipInputs.current.activeNav)
    return { key: nav.key, label: nav.label, kind: nav.kind, group: nav.group }
  }, [])

  // Start where the person last left Biggie (bottom-right the first time). Whenever the window or the
  // sidebar changes size, work his spot out again from that distance to the right edge.
  useLayoutEffect(() => {
    if (off || !desktop) return
    const state = motion.current
    if (!state.placed) {
      const stored = readStorage('local', POSITION_KEY)
      if (stored !== null && Number.isFinite(Number(stored))) state.fromRight = Math.max(0, Number(stored))
      state.seen = new Set(readSeen())
      state.placed = true
    }
    const reposition = () => {
      if (state.drag) return
      state.x = clampX(window.innerWidth - width - state.fromRight)
      place()
    }
    reposition()
    state.reposition = reposition
    window.addEventListener('resize', reposition)
    return () => {
      window.removeEventListener('resize', reposition)
      if (state.reposition === reposition) state.reposition = null
    }
  }, [off, desktop, clampX, place, width])

  const closeTip = useCallback(() => {
    setTip(null)
    bubbleHoverRef.current = false
    const state = motion.current
    window.clearTimeout(state.actionTimer)
    state.busy = false
    setLocalMood('idle')
    window.clearTimeout(state.lookTimer)
    state.lookTimer = window.setTimeout(() => setFocusPoint(null), 250)
  }, [])

  /** Speak up with a suggestion; `focus` is the spot it is about, which Biggie turns to and points at. */
  const showTip = useCallback((next: BiggieTip, focus: Point | null = null) => {
    const state = motion.current
    state.shown += 1
    state.seen.add(next.id)
    writeStorage('session', SEEN_KEY, JSON.stringify([...state.seen]))
    const bubbleWidth = Math.min(BUBBLE_WIDTH, window.innerWidth - EDGE * 2)
    const onRightHalf = state.x + width / 2 > window.innerWidth / 2
    const preferred = onRightHalf ? width * 0.66 - bubbleWidth : width * 0.34
    const minLeft = EDGE - state.x
    const maxLeft = window.innerWidth - EDGE - bubbleWidth - state.x
    setBubbleLeft(Math.round(Math.min(maxLeft, Math.max(minLeft, preferred))))
    setTyped(reducedMotion ? next.text.length : 0)
    setTip(next)
    window.clearTimeout(state.actionTimer)
    state.busy = true
    setLocalMood(reducedMotion ? next.mood : 'talk')
    if (focus) lookAt(focus, 0)
  }, [lookAt, reducedMotion, width])

  // Long-lived listeners and one-shot timers read the latest callbacks and settings from here.
  const latest = useRef({ act, showTip, closeTip, lookAt, pageInfo, muted, reducedMotion })
  useEffect(() => { latest.current = { act, showTip, closeTip, lookAt, pageInfo, muted, reducedMotion } })

  /** May Biggie start a new suggestion now? (He can still be finishing a wave.) */
  const canSpeak = () => {
    const state = motion.current
    return !latest.current.muted && !tipRef.current && !chatActiveRef.current && !state.drag && !document.hidden
      && !coveredRef.current && !pageCovered()
  }

  /** A suggestion nobody asked for: at most one a session, on large screens only, never over a dialog. */
  const autoShow = (next: BiggieTip, focus: Point | null = null) => {
    const state = motion.current
    if (!canSpeak() || window.innerWidth < DESKTOP_MIN) return
    if (state.autoShown || readStorage('session', AUTO_KEY)) return
    state.autoShown = true
    writeStorage('session', AUTO_KEY, '1')
    latest.current.showTip(next, focus)
  }

  const askAboutPage = () => {
    const next = pageTip(latest.current.pageInfo(), tipInputs.current.stats)
    if (next && !motion.current.seen.has(next.id)) autoShow(next, next.mood === 'point' ? mainContentPoint() : null)
  }

  // Watch for anything opening over the page (dialogs and sheets are added to <body>; the phone menu's
  // backdrop and the sidebar width live on the app shell), and step aside while it is open.
  useEffect(() => {
    if (off) return
    const root = document.querySelector('.app-shell-root')
    let frame = 0
    const check = () => {
      frame = 0
      const next = pageCovered()
      if (next !== coveredRef.current) {
        coveredRef.current = next
        setCovered(next)
        if (next && tipRef.current) latest.current.closeTip()
      }
      motion.current.reposition?.()
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(check)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true })
    if (root) observer.observe(root, { childList: true, attributes: true, attributeFilter: ['style'] })
    schedule()
    return () => {
      observer.disconnect()
      window.cancelAnimationFrame(frame)
    }
  }, [off])

  // Suggestions are for large screens only: close one if the window shrinks.
  useEffect(() => {
    if (!desktop && tipRef.current) latest.current.closeTip()
  }, [desktop])

  // Entrance: once the first frame is drawn Biggie powers up and waves, then greets you or asks about
  // the page you are on (once a session, see autoShow).
  useEffect(() => {
    if (off || !ready) return
    const calm = latest.current.reducedMotion
    const timers = [
      window.setTimeout(() => latest.current.act(calm ? 'idle' : 'wave', 2200), calm ? 0 : 520),
      window.setTimeout(() => {
        if (!canSpeak()) return
        const greeting = greetingTip(tipInputs.current.name)
        if (!motion.current.seen.has(greeting.id)) autoShow(greeting)
        else askAboutPage()
      }, calm ? 600 : 1900),
    ]
    return () => timers.forEach((timer) => window.clearTimeout(timer))
    // canSpeak, autoShow and askAboutPage only read refs, so they are not dependencies.
  }, [off, ready])

  // A new page: any open suggestion was about the old page, so it closes. Biggie looks over at the new
  // page (and may ask about it, if he has not spoken up yet this session).
  const navRef = useRef(activeNav)
  useEffect(() => {
    if (navRef.current === activeNav) return
    navRef.current = activeNav
    if (tipRef.current) latest.current.closeTip()
    if (off || !ready) return
    const timers = [
      window.setTimeout(() => {
        if (!motion.current.drag && !tipRef.current) latest.current.lookAt(mainContentPoint(), 1800)
      }, 250),
      window.setTimeout(() => {
        if (canSpeak()) askAboutPage()
      }, 1100),
    ]
    return () => timers.forEach((timer) => window.clearTimeout(timer))
    // canSpeak and askAboutPage only read refs, so they are not dependencies.
  }, [activeNav, off, ready])

  // Touch or click anywhere: Biggie turns to look at the spot. A tap (not a scroll) on a named section of
  // the page can also get a question about that section, if he has not spoken up yet this session.
  useEffect(() => {
    if (off || !desktop) return
    const outside = (target: EventTarget | null) => !(target instanceof Element && target.closest('[data-biggie]'))
    const onPointerDown = (event: PointerEvent) => {
      if (event.button > 0 || !outside(event.target) || motion.current.drag) return
      latest.current.lookAt({ x: event.clientX, y: event.clientY }, tipRef.current ? 0 : LOOK_MS)
    }
    const onClick = (event: MouseEvent) => {
      const state = motion.current
      if (event.button > 0 || !outside(event.target) || latest.current.reducedMotion || !canSpeak()) return
      const now = Date.now()
      if (now - state.lastAreaAt < AREA_COOLDOWN_MS) return
      const area = describeArea(event.target)
      if (!area) return
      const next = areaTip(area, latest.current.pageInfo())
      if (state.seen.has(next.id)) return
      state.lastAreaAt = now
      const point = { x: event.clientX, y: event.clientY }
      window.setTimeout(() => autoShow(next, point), 420)
    }
    window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true })
    window.addEventListener('click', onClick, { capture: true, passive: true })
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, { capture: true })
      window.removeEventListener('click', onClick, { capture: true })
    }
    // canSpeak and autoShow only read refs, so they are not dependencies.
  }, [off, desktop])

  // Keyboard users: Biggie glances at the field or control that receives focus.
  useEffect(() => {
    if (off || !desktop || reducedMotion) return
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (!(target instanceof HTMLElement) || target.closest('[data-biggie]') || tipRef.current) return
      if (!target.matches(':focus-visible')) return
      const rect = target.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) return
      latest.current.lookAt({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, 1600)
    }
    window.addEventListener('focusin', onFocusIn)
    return () => window.removeEventListener('focusin', onFocusIn)
  }, [off, desktop, reducedMotion])

  // An insight from live numbers, preferring one about the page that is open, if Biggie has not spoken
  // up yet this session.
  useEffect(() => {
    if (off || !desktop || muted) return
    let timer = 0
    const tick = () => {
      if (motion.current.autoShown || readStorage('session', AUTO_KEY)) return
      timer = window.setTimeout(tick, INSIGHT_MIN_MS + Math.random() * INSIGHT_SPREAD_MS)
      if (!canSpeak() || motion.current.busy) return
      const inputs = tipInputs.current
      const next = pickTip(buildTips({ stats: inputs.stats, focusLabel: inputs.focusLabel }), motion.current.seen, inputs.activeNav)
      if (next) autoShow(next, next.mood === 'point' ? mainContentPoint() : null)
    }
    timer = window.setTimeout(tick, INSIGHT_FIRST_MS)
    return () => window.clearTimeout(timer)
    // canSpeak and autoShow only read refs, so they are not dependencies.
  }, [off, desktop, muted])

  // Typewriter: Biggie talks while the words appear, then holds the tip's pose (pointing at what it is about).
  useEffect(() => {
    if (!tip) return
    if (typed < tip.text.length) {
      const timer = window.setTimeout(() => setTyped((count) => Math.min(tip.text.length, count + 2)), 24)
      return () => window.clearTimeout(timer)
    }
    const react = window.setTimeout(() => {
      const state = motion.current
      window.clearTimeout(state.actionTimer)
      state.busy = true
      setLocalMood(tip.mood === 'point' || tip.mood === 'think' ? tip.mood : 'idle')
      if (tip.mood === 'wave') act('wave', 1800)
    }, 120)
    return () => window.clearTimeout(react)
  }, [act, tip, typed])

  // A suggestion stays up for a while (longer while the pointer or focus is on it).
  useEffect(() => {
    if (!tip || typed < tip.text.length) return
    let timer = 0
    const check = () => {
      if (bubbleHoverRef.current) timer = window.setTimeout(check, 4000)
      else closeTip()
    }
    timer = window.setTimeout(check, TIP_SHOW_MS)
    return () => window.clearTimeout(timer)
  }, [closeTip, tip, typed])

  useEffect(() => {
    if (!tip) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeTip()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [closeTip, tip])

  useEffect(() => () => {
    const state = motion.current
    window.clearTimeout(state.actionTimer)
    window.clearTimeout(state.lookTimer)
    state.busy = false
  }, [])

  const runAction = (action: TipAction) => {
    closeTip()
    switch (action.kind) {
      case 'ask':
        openAI(action.value)
        break
      case 'chat':
        openAI()
        break
      case 'navigate':
        if (action.value) navigate(action.value)
        break
      default:
        break
    }
  }

  const muteTips = () => {
    writeStorage('local', MUTE_KEY, String(Date.now() + 24 * 60 * 60 * 1000))
    setMuted(true)
    closeTip()
  }

  // ----- Drag along the bottom of the screen -----
  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    const node = containerRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    motion.current.drag = {
      pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      grabX: event.clientX - rect.left, grabY: event.clientY - rect.top, restTop: rect.top - motion.current.dy, moved: false,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const state = motion.current
    const drag = state.drag
    if (!drag || drag.pointerId !== event.pointerId) return
    if (!drag.moved) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return
      drag.moved = true
      window.clearTimeout(state.actionTimer)
      state.busy = true
      setDragging(true)
      setLocalMood('idle')
      setFocusPoint(null)
      closeTip()
      state.busy = true
    }
    state.x = clampX(event.clientX - drag.grabX)
    state.dy = Math.min(0, Math.max(-drag.restTop, event.clientY - drag.grabY - drag.restTop))
    place()
  }

  const drop = () => {
    const state = motion.current
    const node = containerRef.current
    setDragging(false)
    const settle = () => {
      if (node) node.style.transition = ''
      savePosition()
      state.busy = false
      setLocalMood('idle')
    }
    if (!node || reducedMotion || state.dy > -4) {
      state.dy = 0
      place()
      settle()
      return
    }
    // Set back down on the floor smoothly.
    const duration = Math.round(Math.min(520, 200 + Math.sqrt(-state.dy) * 14))
    node.style.transition = `transform ${duration}ms cubic-bezier(0.3, 0.7, 0.4, 1)`
    state.dy = 0
    place()
    window.setTimeout(settle, duration)
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const state = motion.current
    const drag = state.drag
    if (!drag || drag.pointerId !== event.pointerId) return
    state.drag = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (!drag.moved) return
    state.suppressClick = true
    drop()
  }

  const onClick = () => {
    const state = motion.current
    if (state.suppressClick) {
      state.suppressClick = false
      return
    }
    closeTip()
    act('listen', 1400)
    openAI()
  }

  const setHover = (value: boolean) => {
    hoverRef.current = value
    setHovered(value)
    const state = motion.current
    if (value && !state.busy && !state.drag && !tipRef.current && !reducedMotion) act('wave', 1600)
  }

  if (off) return null

  const shownMood: BiggieMood = chatActive ? chatMood : localMood

  // Phones and tablets: a small round button in the corner, above the bottom navigation.
  if (!desktop) {
    return (
      <aside
        key="avatar"
        data-biggie=""
        aria-label="Biggie, your AI safety companion"
        aria-hidden={covered || undefined}
        className={cn(
          'fixed bottom-[calc(env(safe-area-inset-bottom)+66px)] right-3 z-40 transition-opacity duration-200',
          covered && 'pointer-events-none invisible opacity-0',
        )}
      >
        <button
          type="button"
          onClick={() => openAI()}
          aria-label="Ask Biggie"
          title="Ask Biggie"
          className="grid size-12 place-items-center overflow-hidden rounded-full border border-gold-bright/50 bg-[radial-gradient(circle_at_50%_28%,#FFFFFF_0%,#E9E8F8_58%,#CFE0F7_100%)] shadow-pop outline-none transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-gold-bright focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
        >
          <Biggie3D size={44} view="bust" mood={shownMood} lookAtPointer="none" paused={covered} className="pointer-events-none" label="Biggie" />
        </button>
      </aside>
    )
  }

  const bubbleWidth = typeof window === 'undefined' ? BUBBLE_WIDTH : Math.min(BUBBLE_WIDTH, window.innerWidth - EDGE * 2)
  const tailLeft = Math.min(bubbleWidth - 22, Math.max(14, width / 2 - bubbleLeft - 8))
  const typing = tip ? typed < tip.text.length : false
  const choices = tip ? tip.actions.filter((action) => action.kind !== 'dismiss') : []
  const dismiss = tip?.actions.find((action) => action.kind === 'dismiss')

  return (
    <aside
      key="stage"
      ref={containerRef}
      data-biggie=""
      aria-label="Biggie, your AI safety companion"
      aria-hidden={covered || undefined}
      className={cn('pointer-events-none fixed bottom-2 left-0 z-40 transition-opacity duration-200', covered && 'invisible opacity-0')}
      style={{ width, height }}
    >
      <div className={cn('h-full w-full', ready ? (reducedMotion ? '' : 'biggie-enter') : 'opacity-0')}>
        <Biggie3D
          view="stage"
          width={width}
          height={height}
          mood={shownMood}
          heading={0}
          travel={pointDir}
          focusPoint={dragging || chatActive ? null : focusPoint}
          lookAtPointer="window"
          paused={covered}
          onReady={() => setReady(true)}
          className="biggie-outline pointer-events-none"
          label="Biggie, SENTRAVA’s 3D safety assistant"
        />
      </div>

      <button
        type="button"
        aria-label="Open Biggie chat (you can also drag Biggie along the bottom of the screen)"
        title="Ask Biggie — or drag to move"
        onClick={onClick}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        className={cn(
          'pointer-events-auto absolute left-[22%] top-[6%] h-[90%] w-[56%] touch-none rounded-[42%] outline-none',
          'focus-visible:ring-2 focus-visible:ring-gold-bright focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
          dragging ? 'cursor-grabbing' : 'cursor-grab',
        )}
      />

      {hovered && !tip && !dragging && (
        <div className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-gold-bright/45 bg-surface/95 px-2.5 py-1 text-[10.5px] font-bold text-ink shadow-pop backdrop-blur" style={{ animation: 'fade-in .18s ease-out' }}>
          Ask Biggie · drag to move
        </div>
      )}

      {tip && (
        <div
          role="dialog"
          aria-label={`Biggie: ${tip.title ?? 'suggestion'}`}
          className="pointer-events-auto absolute bottom-[93%] rounded-2xl border border-gold-bright/50 bg-surface/97 p-3 text-left shadow-[0_22px_48px_-18px_rgba(19,33,58,.55)] backdrop-blur-md"
          style={{ left: bubbleLeft, width: bubbleWidth, animation: 'rise .22s cubic-bezier(.2,.7,.2,1)' }}
          onMouseEnter={() => { bubbleHoverRef.current = true }}
          onMouseLeave={() => { bubbleHoverRef.current = false }}
          onFocus={() => { bubbleHoverRef.current = true }}
          onBlur={() => { bubbleHoverRef.current = false }}
        >
          <div className="flex items-center gap-1.5">
            <Sparkles size={12} className="shrink-0 text-gold" aria-hidden="true" />
            <span className="shrink-0 text-[9px] font-extrabold uppercase tracking-[0.16em] text-gold">Biggie</span>
            {tip.title && (
              <>
                <span className="text-[9px] text-ink-3" aria-hidden="true">·</span>
                <span className="min-w-0 truncate text-[10px] font-bold text-ink-2">{tip.title}</span>
              </>
            )}
            <button type="button" onClick={closeTip} aria-label="Close suggestion" className="ml-auto grid size-6 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink">
              <X size={13} />
            </button>
          </div>
          <p className="mt-1 min-h-[2.6em] text-[12.5px] font-semibold leading-snug text-ink" aria-hidden="true">
            {tip.text.slice(0, typed)}
            {typing && <span className="ml-0.5 inline-block h-3 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-gold-bright" />}
          </p>
          <p className="sr-only" aria-live="polite">{tip.text}</p>
          {choices.length > 0 && !typing && (
            <div className="mt-2 space-y-1" style={{ animation: reducedMotion ? undefined : 'fade-up .2s ease-out' }}>
              {choices.map((action) => {
                const Icon = action.icon ?? Sparkles
                return (
                  <button
                    key={action.label}
                    type="button"
                    onClick={() => runAction(action)}
                    className="group flex w-full items-center gap-2 rounded-xl border border-line bg-surface-2/70 px-2 py-1.5 text-left transition-colors hover:border-gold-bright/50 hover:bg-gold-soft focus-visible:border-gold-bright focus-visible:outline-none"
                  >
                    <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-gold-soft text-gold" aria-hidden="true"><Icon size={13} /></span>
                    <span className="min-w-0 flex-1 truncate text-[11.5px] font-bold text-ink-2 group-hover:text-ink">{action.label}</span>
                    <ChevronRight size={13} className="shrink-0 text-ink-3 group-hover:text-gold" aria-hidden="true" />
                  </button>
                )
              })}
            </div>
          )}
          <div className="mt-2 flex items-center justify-between gap-2">
            <button type="button" onClick={closeTip} className="rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold text-ink-3 transition-colors hover:text-ink-2">
              {dismiss?.label ?? 'Not now'}
            </button>
            <button type="button" onClick={muteTips} className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-ink-3 transition-colors hover:text-ink-2">
              <BellOff size={11} aria-hidden="true" />
              Quiet today
            </button>
          </div>
          <span
            aria-hidden="true"
            className="absolute -bottom-[7px] size-3.5 rotate-45 border-b border-r border-gold-bright/50 bg-surface"
            style={{ left: tailLeft }}
          />
        </div>
      )}
    </aside>
  )
}
