import { useQuery } from '@tanstack/react-query'
import { BellOff, ChevronRight, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { getDashboard } from '../../lib/api'
import { useApp } from '../../lib/app-context'
import { useMediaQuery } from '../../lib/hooks'
import { getNav } from '../../lib/navigation'
import { cn } from '../../lib/utils'
import { Button, IconButton } from '../ui/primitives'
import { Biggie3D } from './Biggie3D'
import { BiggieBadge } from './BiggieBadge'
import type { BiggieMood } from './biggie-mood'
import { areaTip, buildTips, greetingTip, pageTip, pickTip, type BiggieTip, type PageInfo, type TipAction } from './biggie-tips'

const MUTE_KEY = 'sentrava.biggie.tipsMutedUntil'
const SEEN_KEY = 'sentrava.biggie.seenTips'
/** Set once Biggie has spoken up by himself this session: he does that at most once. */
const AUTO_KEY = 'sentrava.biggie.autoTipShown'
/** Large screens get the standing figure; smaller ones a small button. Matches Tailwind `lg`. */
const DESKTOP_MIN = 1024
const STAGE_WIDTH = 96
const STAGE_HEIGHT = 120
const BUTTON_SIZE = 48
const BUBBLE_WIDTH = 296
/**
 * A suggestion is first laid out wide and low, to fit the strip the page leaves free at its foot; if that
 * strip is not clear it is tried narrow, beside him or above his hard hat.
 */
const WIDE_BUBBLE_WIDTH = 560
const EDGE = 8
/** Pages where Biggie stays out of the way: the gate scanner and the worker sign-up form. */
const HIDDEN_ON = new Set(['worker-entry', 'worker-registration'])
/** How long Biggie keeps looking at a spot that was tapped. */
const LOOK_MS = 2600
/** At most one question about a tapped section every this often. */
const AREA_COOLDOWN_MS = 30_000
/** A live-figures suggestion: the first after this long, then every few minutes (still at most one a session). */
const INSIGHT_FIRST_MS = 75_000
const INSIGHT_MIN_MS = 150_000
const INSIGHT_SPREAD_MS = 90_000
/** A suggestion stays up this long unless the pointer or focus is on it. */
const TIP_SHOW_MS = 8_000
/** He speaks a suggestion for this long, then points at what it is about or stands at rest. */
const TALK_MS = 1_600
/** After stepping aside, the corner must stay clear (and the page still) this long before he comes back. */
const RETURN_MS = 400
const MUTATION_THROTTLE_MS = 250
/** While the page scrolls, what is under him is checked at most this often. */
const REVIEW_GAP_MS = 80
/** Text this close to a point counts as under it. */
const TEXT_PAD = 6
/** Where his body is inside the standing box (fractions of its width and height): the points that are checked. */
const BODY_COLUMNS = [0.14, 0.34, 0.54, 0.74, 0.9]
const BODY_ROWS = [0.05, 0.22, 0.4, 0.58, 0.76, 0.94]
const BUTTON_POINTS = [0.04, 0.35, 0.65, 0.96]
const SIDES = ['top', 'right', 'bottom', 'left'] as const
/** The outline of his body inside the standing box, for buttons and links small enough to sit between those points. */
const BODY_OUTLINE = { left: 0.12, right: 0.92, top: 0.03, bottom: 0.98 }
/** Points checked for cards and panels under a suggestion (fractions of its width and height). */
const BUBBLE_COLUMNS = [0.02, 0.2, 0.4, 0.6, 0.8, 0.98]
const BUBBLE_ROWS = [0.03, 0.25, 0.5, 0.75, 0.97]

type Point = { x: number; y: number }
type Box = { left: number; top: number; right: number; bottom: number }

const INTERACTIVE = [
  'input', 'textarea', 'select', 'button', 'a', 'label', 'summary', 'option', 'video', 'audio', '[contenteditable=""]', '[contenteditable="true"]',
  '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]', '[role="option"]', '[role="switch"]', '[role="checkbox"]', '[role="radio"]', '[role="slider"]',
].join(', ')
/** Pictures, charts and fields: things to look at or fill in, even where there is no text. */
const MEDIA = 'img, svg, canvas, video, iframe, picture, [role="img"], [role="progressbar"], [role="meter"]'
/** Anything open over the page: a dialog, side sheet, the guided tour, a menu or a list of choices. */
const LAYERS = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="listbox"]'

const tidy = (text?: string | null) => {
  const value = (text ?? '').replace(/\s+/g, ' ').trim()
  return value.length >= 3 && value.length <= 60 ? value : null
}

const ownPart = (node: Element | null) => Boolean(node?.closest('[data-biggie]'))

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
      const text = tidy(node.querySelector('h2, h3, h4, caption, legend')?.textContent)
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

/** Is something open on top of the page: a dialog, side sheet, the guided tour, a menu or the phone menu? */
function pageCovered(): boolean {
  if (Array.from(document.querySelectorAll(LAYERS)).some((node) => !ownPart(node))) return true
  return Boolean(document.querySelector('button[aria-label="Close navigation"]'))
}

/** Is a line of the element's own text at this point? */
function textAt(element: Element, x: number, y: number): boolean {
  const range = document.createRange()
  for (const node of Array.from(element.childNodes)) {
    if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue
    range.selectNodeContents(node)
    for (const box of Array.from(range.getClientRects())) {
      if (x >= box.left - TEXT_PAD && x <= box.right + TEXT_PAD && y >= box.top - TEXT_PAD && y <= box.bottom + TEXT_PAD) return true
    }
  }
  return false
}

/** A colour with nothing to show: `transparent`, or a colour whose alpha is zero. */
function seeThrough(color: string): boolean {
  if (!color || color === 'transparent') return true
  const legacy = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/.exec(color)
  if (legacy) return Number(legacy[1]) === 0
  const modern = /\/\s*([\d.]+)%?\s*\)$/.exec(color)
  return modern ? Number(modern[1]) === 0 : false
}

/** Is the element, or anything it sits in on the page, a card, panel, row or line (it paints a background or a border)? */
function onSurface(element: Element, main: Element): boolean {
  for (let node: Element | null = element; node && node !== main; node = node.parentElement) {
    const style = window.getComputedStyle(node)
    if (!seeThrough(style.backgroundColor) || style.backgroundImage !== 'none') return true
    if (SIDES.some((side) => Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 && !seeThrough(style.getPropertyValue(`border-${side}-color`)))) return true
  }
  return false
}

/**
 * Is there anything of the page at this point: a control, text, a chart or picture, or a card or panel
 * (even its empty corner)? Only the page's own empty background is free. Biggie's own parts do not count.
 */
function somethingAt(x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false
  const element = document.elementsFromPoint(x, y).find((node) => !ownPart(node))
  if (!element) return false
  const main = document.getElementById('main-content')
  // The main area's empty margins, and the app shell around it.
  if (element === document.documentElement || (main && element.contains(main))) return false
  // Outside the page: a toast, the bottom menu or another floating panel.
  if (!main || !main.contains(element)) return true
  if (element.closest(INTERACTIVE) || element.closest(MEDIA)) return true
  if (window.getComputedStyle(element).cursor === 'pointer') return true
  return textAt(element, x, y) || onSurface(element, main)
}

function anythingUnder(box: Box, columns: number[], rows: number[]): boolean {
  const width = box.right - box.left
  const height = box.bottom - box.top
  return rows.some((row) => columns.some((column) => somethingAt(box.left + width * column, box.top + height * row)))
}

/** Would this part of the screen hide a button, link or field? */
function controlsUnder(box: Box): boolean {
  for (const node of Array.from(document.querySelectorAll(INTERACTIVE))) {
    if (ownPart(node)) continue
    const rect = node.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) continue
    if (rect.right <= box.left - 4 || rect.left >= box.right + 4 || rect.bottom <= box.top - 4 || rect.top >= box.bottom + 4) continue
    // Hidden controls (in a closed panel, or see-through) do not count, where the browser can tell.
    if (typeof node.checkVisibility !== 'function' || node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return true
  }
  return false
}

/** Would this part of the screen hide a line of the page's text? Checked line by line, not at a few points. */
function textUnder(box: Box): boolean {
  const root = document.getElementById('main-content') ?? document.body
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!parent || !node.textContent?.trim() || ownPart(parent)) continue
    range.selectNodeContents(node)
    for (const rect of Array.from(range.getClientRects())) {
      if (rect.right <= box.left - TEXT_PAD || rect.left >= box.right + TEXT_PAD || rect.bottom <= box.top - TEXT_PAD || rect.top >= box.bottom + TEXT_PAD) continue
      if (typeof parent.checkVisibility !== 'function' || parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return true
    }
  }
  return false
}

/** Would a suggestion here cover anything of the page: a card or panel, a control, or a line of text? */
function pageUnder(box: Box): boolean {
  return anythingUnder(box, BUBBLE_COLUMNS, BUBBLE_ROWS) || controlsUnder(box) || textUnder(box)
}

const boxOf = (rect: DOMRect): Box => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom })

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

/**
 * Biggie, SENTRAVA's site safety assistant, in the bottom corner of the screen. On large screens the robot
 * stands there and turns to look wherever the person taps or clicks; on phones and tablets he is a small
 * button. Either one opens the chat.
 *
 * He never stands on anything the person needs: whenever a button, text, a chart or a card is under him
 * (as the page scrolls, or as it changes), he fades out of sight, and he comes back once the corner is
 * clear and the page is still. He also steps away while a dialog, side sheet, menu or the phone menu is
 * open, and on the gate scanner and worker sign-up pages. While he is out of sight the 3D model does not
 * draw at all, and it is not even fetched until he has first been in view.
 *
 * At most once a session he offers a suggestion of his own (a greeting, a question about the page or the
 * section tapped, or one from the site's figures). It is shown only where it covers nothing of the page (no
 * button, text, chart or card), closes after a few seconds, when the page changes or when the person clicks
 * elsewhere, and "Quiet today" stops them for a day.
 */
export function BiggieCompanion({ hidden = false }: { hidden?: boolean }) {
  const { openAI, navigate, projectId, aiFocus, context, activeNav } = useApp()
  const desktop = useMediaQuery(`(min-width: ${DESKTOP_MIN}px)`)
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const off = hidden || HIDDEN_ON.has(activeNav)

  const dashboardQuery = useQuery({
    queryKey: ['dashboard', projectId],
    queryFn: ({ signal }) => getDashboard(signal),
    staleTime: 60_000,
    enabled: !off && desktop,
  })
  const stats = dashboardQuery.data?.stats
  // Greet by name only someone who signed in: without sign-in the local account is called "Local admin".
  const name = context?.authMode === 'session' ? (context.user?.name ?? context.name ?? null) : null
  const focusLabel = aiFocus?.label ?? null

  const [mood, setMood] = useState<BiggieMood>('idle')
  const [pointSide, setPointSide] = useState<-1 | 1>(-1)
  const [focusPoint, setFocusPoint] = useState<Point | null>(null)
  const [tip, setTip] = useState<BiggieTip | null>(null)
  const [bubbleAt, setBubbleAt] = useState<{ left: number; top: number } | null>(null)
  const [bubbleWide, setBubbleWide] = useState(true)
  const [muted, setMuted] = useState(() => Number(readStorage('local', MUTE_KEY) ?? 0) > Date.now())
  // Out of the way because something is under him. He starts that way, so he never shows over the page
  // before it has been checked.
  const [tucked, setTucked] = useState(true)
  // Something (a dialog, side sheet, menu, the tour or the phone menu) is open over the page.
  const [covered, setCovered] = useState(false)
  // Switching between the standing figure, the phone button and nothing: the new one starts out of sight too.
  const variant = off ? 'off' : desktop ? 'stage' : 'button'
  const [placedVariant, setPlacedVariant] = useState(variant)
  if (placedVariant !== variant) {
    setPlacedVariant(variant)
    setTucked(true)
  }
  const shown = !off && !tucked && !covered
  // The 3D model (and three.js) is fetched only once he has actually been in view; until then, and on pages
  // where the corner is never clear, he costs nothing.
  const [awake, setAwake] = useState(false)
  if (shown && !awake) setAwake(true)

  const asideRef = useRef<HTMLElement>(null)
  const bubbleRef = useRef<HTMLElement>(null)
  const tipRef = useRef<BiggieTip | null>(null)
  const tuckedRef = useRef(true)
  const coveredRef = useRef(false)
  const bubbleHoverRef = useRef(false)
  const motion = useRef({
    talkTimer: 0, lookTimer: 0, lastAreaAt: 0, lastScrollAt: 0, freeSince: 0, autoShown: false, greeted: false,
    seen: new Set<string>(readSeen()),
    /** The suggestion being placed: where it points, and whether nobody asked for it. */
    offer: null as { focus: Point | null; auto: boolean } | null,
  })

  // Suggestions are built when Biggie is about to speak, from the latest figures.
  const tipInputs = useRef({ stats, focusLabel, name, activeNav, desktop })
  useEffect(() => { tipInputs.current = { stats, focusLabel, name, activeNav, desktop } }, [stats, focusLabel, name, activeNav, desktop])
  useEffect(() => { tipRef.current = tip }, [tip])

  /** Turn to look at a point on the page; `holdMs` 0 keeps looking until told otherwise. */
  const lookAt = useCallback((point: Point | null, holdMs = LOOK_MS) => {
    const state = motion.current
    window.clearTimeout(state.lookTimer)
    setFocusPoint(point)
    if (!point) return
    const box = asideRef.current?.getBoundingClientRect()
    if (box) setPointSide(point.x < box.left + box.width / 2 ? -1 : 1)
    if (holdMs > 0) state.lookTimer = window.setTimeout(() => setFocusPoint(null), holdMs)
  }, [])

  const pageInfo = useCallback((): PageInfo => {
    const nav = getNav(tipInputs.current.activeNav)
    return { key: nav.key, label: nav.label, kind: nav.kind, group: nav.group }
  }, [])

  const closeTip = useCallback(() => {
    const state = motion.current
    state.offer = null
    bubbleHoverRef.current = false
    setTip(null)
    setBubbleAt(null)
    window.clearTimeout(state.talkTimer)
    setMood('idle')
    window.clearTimeout(state.lookTimer)
    state.lookTimer = window.setTimeout(() => setFocusPoint(null), 250)
  }, [])

  /** May Biggie start a suggestion now? */
  const canSpeak = useCallback(() => (
    tipInputs.current.desktop && !tipRef.current && !document.hidden && !tuckedRef.current && !coveredRef.current
    && Number(readStorage('local', MUTE_KEY) ?? 0) <= Date.now() && !pageCovered()
  ), [])

  /** Offer a suggestion; `focus` is the spot it is about, which he turns to and points at. */
  const offerTip = useCallback((next: BiggieTip, focus: Point | null, auto: boolean) => {
    if (!canSpeak()) return
    const state = motion.current
    if (auto && (state.autoShown || readStorage('session', AUTO_KEY))) return
    state.offer = { focus, auto }
    setBubbleAt(null)
    setBubbleWide(true)
    setTip(next)
  }, [canSpeak])

  const askAboutPage = useCallback(() => {
    const next = pageTip(pageInfo(), tipInputs.current.stats)
    if (next && !motion.current.seen.has(next.id)) offerTip(next, next.mood === 'point' ? mainContentPoint() : null, true)
  }, [offerTip, pageInfo])

  // Long-lived listeners and one-shot timers read the latest callbacks from here.
  const latest = useRef({ closeTip, lookAt, offerTip, askAboutPage, canSpeak, pageInfo })
  useEffect(() => { latest.current = { closeTip, lookAt, offerTip, askAboutPage, canSpeak, pageInfo } })

  // Place a new suggestion where it covers nothing of the page (no button, text, chart or card): wide and low
  // beside him first, then narrow beside him or above his hard hat. If no spot is clear it is not shown.
  useLayoutEffect(() => {
    if (!tip || bubbleAt) return
    const state = motion.current
    const bubble = bubbleRef.current?.getBoundingClientRect()
    const stage = asideRef.current?.getBoundingClientRect()
    if (!bubble || !stage || !state.offer) {
      setTip(null)
      return
    }
    const viewWidth = document.documentElement.clientWidth
    const viewHeight = window.innerHeight
    const size = { width: bubble.width, height: bubble.height }
    // Which layout was measured: the wide one is the wider of the two.
    const wide = size.width > BUBBLE_WIDTH + 1
    const beside = { left: stage.left + stage.width * 0.2 - EDGE - size.width, top: stage.bottom - size.height }
    const above = { left: stage.right - size.width, top: stage.top + stage.height * 0.06 - EDGE - size.height }
    const candidates = (wide ? [beside] : [beside, above])
      .filter((spot) => spot.left >= EDGE && spot.top >= EDGE && spot.left + size.width <= viewWidth - EDGE && spot.top + size.height <= viewHeight - EDGE)
    const asBox = (spot: { left: number; top: number }): Box => ({ left: spot.left, top: spot.top, right: spot.left + size.width, bottom: spot.top + size.height })
    const clear = candidates.find((spot) => !pageUnder(asBox(spot)))
    if (!clear) {
      // Not clear wide and low: measure it narrow next. Not clear either way: say nothing.
      if (wide) {
        setBubbleWide(false)
        return
      }
      state.offer = null
      setTip(null)
      return
    }
    const { focus, auto } = state.offer
    state.offer = null
    state.seen.add(tip.id)
    writeStorage('session', SEEN_KEY, JSON.stringify([...state.seen]))
    if (auto) {
      state.autoShown = true
      writeStorage('session', AUTO_KEY, '1')
    }
    setBubbleAt({ left: Math.round(clear.left), top: Math.round(clear.top) })
    window.clearTimeout(state.talkTimer)
    const settled: BiggieMood = tip.mood === 'point' && focus ? 'point' : 'idle'
    if (reducedMotion) {
      setMood(settled)
    } else {
      setMood('talk')
      state.talkTimer = window.setTimeout(() => setMood(settled), TALK_MS)
    }
    if (focus) lookAt(focus, 0)
  }, [bubbleAt, bubbleWide, lookAt, reducedMotion, tip])

  // Check what is under him whenever the page scrolls, changes or resizes, and whether anything is open over
  // it. Something under him: he steps out of sight at once. Clear again: he waits until the page is still.
  useEffect(() => {
    const state = motion.current
    tuckedRef.current = true
    state.freeSince = 0
    if (off) return
    let frame = 0
    let gapTimer = 0
    let returnTimer = 0
    let mutationTimer = 0
    let lastMutationCheck = 0
    let lastReview = 0

    const review = () => {
      frame = 0
      lastReview = performance.now()
      window.clearTimeout(returnTimer)
      returnTimer = 0
      const coveredNow = pageCovered()
      if (coveredNow !== coveredRef.current) {
        coveredRef.current = coveredNow
        setCovered(coveredNow)
      }
      if (coveredNow) {
        if (tipRef.current) latest.current.closeTip()
        return
      }
      const stage = asideRef.current?.getBoundingClientRect()
      if (!stage || stage.width < 1) return
      const box = boxOf(stage)
      const body = tipInputs.current.desktop
        ? {
            left: box.left + stage.width * BODY_OUTLINE.left, right: box.left + stage.width * BODY_OUTLINE.right,
            top: box.top + stage.height * BODY_OUTLINE.top, bottom: box.top + stage.height * BODY_OUTLINE.bottom,
          }
        : box
      // The points first (cheap); the full list of buttons and links only when those are all clear.
      const busy = (tipInputs.current.desktop ? anythingUnder(box, BODY_COLUMNS, BODY_ROWS) : anythingUnder(box, BUTTON_POINTS, BUTTON_POINTS))
        || controlsUnder(body)
      const now = performance.now()
      if (busy) {
        state.freeSince = 0
        if (!tuckedRef.current) {
          tuckedRef.current = true
          setTucked(true)
        }
        if (tipRef.current) latest.current.closeTip()
        return
      }
      if (tuckedRef.current) {
        if (!state.freeSince) state.freeSince = now
        const wait = Math.max(RETURN_MS - (now - state.freeSince), RETURN_MS - (now - state.lastScrollAt))
        if (wait > 0) {
          returnTimer = window.setTimeout(review, wait + 20)
          return
        }
        tuckedRef.current = false
        setTucked(false)
        return
      }
      // A suggestion that now covers part of the page (it scrolled or changed under it) closes.
      const bubble = bubbleRef.current
      if (tipRef.current && bubble && bubble.style.visibility !== 'hidden' && pageUnder(boxOf(bubble.getBoundingClientRect()))) {
        latest.current.closeTip()
      }
    }
    const soon = () => {
      if (frame || gapTimer) return
      const since = performance.now() - lastReview
      if (since >= REVIEW_GAP_MS) {
        frame = window.requestAnimationFrame(review)
        return
      }
      gapTimer = window.setTimeout(() => {
        gapTimer = 0
        frame = window.requestAnimationFrame(review)
      }, REVIEW_GAP_MS - since)
    }
    const onScroll = () => {
      state.lastScrollAt = performance.now()
      soon()
    }
    const onMutations = (records: MutationRecord[]) => {
      const elsewhere = records.some((record) => {
        const target = record.target instanceof Element ? record.target : record.target.parentElement
        return !ownPart(target)
      })
      if (!elsewhere || mutationTimer) return
      const wait = Math.max(0, MUTATION_THROTTLE_MS - (performance.now() - lastMutationCheck))
      mutationTimer = window.setTimeout(() => {
        mutationTimer = 0
        lastMutationCheck = performance.now()
        soon()
      }, wait)
    }
    const observer = new MutationObserver(onMutations)
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('resize', soon)
    soon()
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', onScroll, { capture: true })
      window.removeEventListener('resize', soon)
      window.cancelAnimationFrame(frame)
      window.clearTimeout(gapTimer)
      window.clearTimeout(returnTimer)
      window.clearTimeout(mutationTimer)
    }
  }, [off, desktop])

  // Suggestions are for large screens only: close one if the window shrinks.
  useEffect(() => {
    if (!desktop && tipRef.current) latest.current.closeTip()
  }, [desktop])

  // The first time he is in view this session: a greeting, or a question about the page if he has
  // already greeted the person (see offerTip: at most one suggestion of his own a session).
  useEffect(() => {
    if (!shown || !desktop || motion.current.greeted) return
    const timer = window.setTimeout(() => {
      const state = motion.current
      if (state.greeted || !latest.current.canSpeak()) return
      state.greeted = true
      const greeting = greetingTip(tipInputs.current.name)
      if (!state.seen.has(greeting.id)) latest.current.offerTip(greeting, null, true)
      else latest.current.askAboutPage()
    }, 1200)
    return () => window.clearTimeout(timer)
  }, [shown, desktop])

  // A new page: a suggestion about the old page closes. Biggie looks over at the new page, and may ask
  // about it if he has not spoken up yet this session.
  const navRef = useRef(activeNav)
  useEffect(() => {
    if (navRef.current === activeNav) return
    navRef.current = activeNav
    if (tipRef.current) latest.current.closeTip()
    if (off || !desktop) return
    const timers = [
      window.setTimeout(() => {
        if (!tuckedRef.current && !coveredRef.current && !tipRef.current) latest.current.lookAt(mainContentPoint(), 1800)
      }, 250),
      window.setTimeout(() => {
        if (latest.current.canSpeak()) latest.current.askAboutPage()
      }, 1100),
    ]
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [activeNav, off, desktop])

  // A tap or click anywhere: Biggie turns to look at the spot, and an open suggestion closes. A click on a
  // named section of the page can bring a question about that section, if he has not spoken up yet.
  useEffect(() => {
    if (off || !desktop) return
    const outside = (target: EventTarget | null) => !(target instanceof Element && ownPart(target))
    const onPointerDown = (event: PointerEvent) => {
      if (event.button > 0 || !outside(event.target)) return
      if (tipRef.current) latest.current.closeTip()
      if (tuckedRef.current || coveredRef.current) return
      latest.current.lookAt({ x: event.clientX, y: event.clientY }, LOOK_MS)
    }
    const onClick = (event: MouseEvent) => {
      const state = motion.current
      if (event.button > 0 || !outside(event.target) || state.autoShown || !latest.current.canSpeak()) return
      const now = Date.now()
      if (now - state.lastAreaAt < AREA_COOLDOWN_MS) return
      const area = describeArea(event.target)
      if (!area) return
      const next = areaTip(area, latest.current.pageInfo())
      if (state.seen.has(next.id)) return
      state.lastAreaAt = now
      const point = { x: event.clientX, y: event.clientY }
      window.setTimeout(() => latest.current.offerTip(next, point, true), 420)
    }
    window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true })
    window.addEventListener('click', onClick, { capture: true, passive: true })
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, { capture: true })
      window.removeEventListener('click', onClick, { capture: true })
    }
  }, [off, desktop])

  // Keyboard users: Biggie glances at the field or control that receives focus.
  useEffect(() => {
    if (off || !desktop || reducedMotion) return
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (!(target instanceof HTMLElement) || ownPart(target) || tipRef.current || tuckedRef.current || coveredRef.current) return
      if (!target.matches(':focus-visible')) return
      const rect = target.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) return
      latest.current.lookAt({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, 1600)
    }
    window.addEventListener('focusin', onFocusIn)
    return () => window.removeEventListener('focusin', onFocusIn)
  }, [off, desktop, reducedMotion])

  // A suggestion from the site's figures, preferring one about the page that is open, if he has not spoken
  // up yet this session.
  useEffect(() => {
    if (off || !desktop || muted) return
    let timer = 0
    const tick = () => {
      if (motion.current.autoShown || readStorage('session', AUTO_KEY)) return
      timer = window.setTimeout(tick, INSIGHT_MIN_MS + Math.random() * INSIGHT_SPREAD_MS)
      if (!latest.current.canSpeak()) return
      const inputs = tipInputs.current
      const next = pickTip(buildTips({ stats: inputs.stats, focusLabel: inputs.focusLabel }), motion.current.seen, inputs.activeNav)
      if (next) latest.current.offerTip(next, next.mood === 'point' ? mainContentPoint() : null, true)
    }
    timer = window.setTimeout(tick, INSIGHT_FIRST_MS)
    return () => window.clearTimeout(timer)
  }, [off, desktop, muted])

  // A suggestion stays up for a while (longer while the pointer or focus is on it).
  useEffect(() => {
    if (!tip || !bubbleAt) return
    let timer = 0
    const check = () => {
      if (bubbleHoverRef.current) timer = window.setTimeout(check, 4000)
      else closeTip()
    }
    timer = window.setTimeout(check, TIP_SHOW_MS)
    return () => window.clearTimeout(timer)
  }, [bubbleAt, closeTip, tip])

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
    window.clearTimeout(state.talkTimer)
    window.clearTimeout(state.lookTimer)
  }, [])

  const runAction = (action: TipAction) => {
    closeTip()
    if (action.kind === 'ask') openAI(action.value)
    else if (action.kind === 'chat') openAI()
    else if (action.kind === 'navigate' && action.value) navigate(action.value)
  }

  const muteTips = () => {
    writeStorage('local', MUTE_KEY, String(Date.now() + 24 * 60 * 60 * 1000))
    setMuted(true)
    closeTip()
  }

  const openChat = () => {
    closeTip()
    openAI()
  }

  if (off) return null

  // Phones and tablets: a small button in the corner, above the bottom menu.
  if (!desktop) {
    return (
      <aside
        ref={asideRef}
        data-biggie=""
        aria-label="Biggie"
        aria-hidden={!shown || undefined}
        inert={!shown}
        className="pointer-events-none fixed bottom-[calc(env(safe-area-inset-bottom)+68px)] right-3 z-40"
        style={{ width: BUTTON_SIZE, height: BUTTON_SIZE }}
      >
        <div
          className={cn(
            'size-full transition-[opacity,visibility] duration-150 ease-out motion-reduce:transition-none',
            shown ? 'visible opacity-100' : 'invisible opacity-0',
          )}
        >
          <button
            type="button"
            onClick={openChat}
            aria-label="Ask Biggie"
            title="Ask Biggie"
            className="pointer-events-auto relative grid size-12 cursor-pointer place-items-center overflow-hidden rounded-xl border border-line bg-surface shadow-pop hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            <BiggieBadge size={BUTTON_SIZE - 6} view="bust" />
          </button>
        </div>
      </aside>
    )
  }

  const choices = tip ? tip.actions.filter((action) => action.kind !== 'dismiss').slice(0, 3) : []
  const dismiss = tip?.actions.find((action) => action.kind === 'dismiss')
  const wantedWidth = bubbleWide ? WIDE_BUBBLE_WIDTH : BUBBLE_WIDTH
  const bubbleWidth = typeof window === 'undefined' ? wantedWidth : Math.min(wantedWidth, document.documentElement.clientWidth - EDGE * 2)
  const notNowButton = (
    <Button variant="ghost" size="md" onClick={closeTip} className={cn('px-2', !bubbleWide && '-ml-2')}>
      {dismiss?.label ?? 'Not now'}
    </Button>
  )
  const quietButton = (
    <Button variant="ghost" size="md" onClick={muteTips} icon={<BellOff size={16} aria-hidden="true" />} className={cn('px-2', !bubbleWide && '-mr-2')}>
      Quiet today
    </Button>
  )

  return (
    <>
      <aside
        ref={asideRef}
        data-biggie=""
        aria-label="Biggie, site safety assistant"
        aria-hidden={!shown || undefined}
        inert={!shown}
        className="pointer-events-none fixed bottom-2 right-3 z-40"
        style={{ width: STAGE_WIDTH, height: STAGE_HEIGHT }}
      >
        <div
          className={cn(
            'relative size-full transition-[opacity,visibility] duration-150 ease-out motion-reduce:transition-none',
            shown ? 'visible opacity-100' : 'invisible opacity-0',
          )}
        >
          <Biggie3D
            view="stage"
            width={STAGE_WIDTH}
            height={STAGE_HEIGHT}
            mood={mood}
            focusPoint={focusPoint}
            pointSide={pointSide}
            paused={!shown}
            live={awake}
            className="pointer-events-none"
            label="Biggie"
          />
          <button
            type="button"
            onClick={openChat}
            aria-label="Ask Biggie"
            title="Ask Biggie"
            className="pointer-events-auto absolute left-[20%] top-[8%] h-[88%] w-[60%] cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          />
        </div>
      </aside>

      {tip && (
        <section
          ref={bubbleRef}
          data-biggie=""
          aria-label="Suggestion from Biggie"
          className="fixed z-40 rounded-lg border border-line bg-surface p-3 text-left shadow-pop"
          style={bubbleAt ? { left: bubbleAt.left, top: bubbleAt.top, width: bubbleWidth } : { left: 0, top: 0, width: bubbleWidth, visibility: 'hidden' }}
          onMouseEnter={() => { bubbleHoverRef.current = true }}
          onMouseLeave={() => { bubbleHoverRef.current = false }}
          onFocus={() => { bubbleHoverRef.current = true }}
          onBlur={() => { bubbleHoverRef.current = false }}
        >
          <div className={cn('flex gap-2', bubbleWide ? 'items-center' : 'items-start')}>
            <div className={cn('min-w-0 flex-1', bubbleWide ? 'flex items-baseline gap-2' : 'pt-1')}>
              <p className="shrink-0 text-meta text-ink-2">Biggie</p>
              {tip.title && <p className="min-w-0 truncate text-label font-semibold text-ink">{tip.title}</p>}
            </div>
            {bubbleWide ? (
              <div className="-my-1 -mr-1 flex shrink-0 items-center">
                {quietButton}
                {notNowButton}
              </div>
            ) : (
              <IconButton label="Close suggestion" onClick={closeTip} className="-mr-1.5 -mt-1.5">
                <X size={16} aria-hidden="true" />
              </IconButton>
            )}
          </div>
          <p className="mt-1 text-ui text-ink" aria-live="polite">{tip.text}</p>
          {choices.length > 0 && (
            <div className={cn('mt-3 gap-1.5', bubbleWide ? 'flex flex-wrap' : 'grid')}>
              {choices.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  onClick={() => runAction(action)}
                  className={cn(
                    'flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-line bg-surface px-3 py-2 text-left text-label font-semibold text-ink hover:border-line-strong hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                    bubbleWide ? 'w-auto' : 'w-full',
                  )}
                >
                  <span className="min-w-0 flex-1">{action.label}</span>
                  <ChevronRight size={16} className="shrink-0 text-ink-3" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
          {!bubbleWide && (
            <div className="mt-2 flex items-center justify-between gap-2">
              {notNowButton}
              {quietButton}
            </div>
          )}
        </section>
      )}
    </>
  )
}
