/**
 * Biggie's colours, and everything on him that is painted rather than modelled: the face behind his visor
 * glass, the prints on his hard hat, vest, tablet and platform, the visor's outline and sheen, and his
 * contact shadow.
 *
 * This is plain canvas drawing with no 3D library. The 3D scene (`biggie-scene.ts`) wraps these canvases as
 * textures; only the scene imports this file, so none of it is loaded until the 3D companion is.
 *
 * The face follows the SENTRAVA reference art: glowing blue neon ring eyes with a hot white core and a
 * glint, and a soft pink "D" smile. It is one calm face (Biggie has no moods): the eyes blink and look
 * where the body looks, and the mouth moves while he speaks. Authored on a 320 × 230 grid and scaled to
 * the canvas.
 */
import type { BiggiePalette } from './biggie-style'

/**
 * Biggie's official colours, matched to the SENTRAVA reference artwork: a glossy yellow hard hat with the
 * black SENTRAVA mark, a pearl-white body with black joints and sleeves, a black visor with blue LED eyes,
 * a hi-vis yellow vest with reflective bands, white safety boots trimmed with yellow light, a yellow cape
 * and a black display platform ringed in yellow, under a soft studio light.
 */
export const BIGGIE_PALETTE: BiggiePalette = {
  suit: 0xf3f5f8,
  shell: 0xffffff,
  gold: 0xffc20e,
  vest: 0xffd21c,
  joint: 0x15171c,
  sleeve: 0x1c1f26,
  black: 0x0b0c10,
  boot: 0xf3f5f8,
  screen: 0x040507,
  led: 0xffae12,
  ledLight: 0xffe7a6,
  cape: 0xffc20e,
  capeLining: 0xe39a00,
  tabletRim: 0x2a2e36,
  platformBase: 0x0d0f13,
  lightSky: 0xffffff,
  lightGround: 0xb9c6e2,
  lightKey: 0xfffaf2,
  lightFill: 0xdbe6ff,
  lightRim: 0x9cc8ff,
  lightRimWarm: 0xffd2a8,
  lightAmbient: 0xffffff,
}

export interface FaceState {
  /** The mouth moves while Biggie speaks a suggestion. */
  talking: boolean
  time: number
  /** 1 = eyes open, 0 = closed (blink). */
  blink: number
  lookX: number
  lookY: number
}

export interface FaceRig {
  canvas: HTMLCanvasElement
  /** Paint the face if it has visibly changed. Returns true when the canvas was repainted. */
  draw: (state: FaceState, force?: boolean) => boolean
  /** True once the face has stopped changing, so the drawing loop may stop. */
  settled: () => boolean
}

type Ctx = CanvasRenderingContext2D
type Rgb = readonly [number, number, number]

const GRID_W = 320
const GRID_H = 230
const LX = 78
const RX = 242
const EY = 100
const MX = 160
const MY = 126
const TAU = Math.PI * 2
/** Size of the off-screen layer one ring eye is painted on (grid units), so lids can cut it and it can glow. */
const EYE_W = 164
const EYE_H = 168

/** The LED blue of the eyes. */
const TONE: Rgb = [46, 166, 255]

interface FaceParams {
  /** Eye openness 0..1 (the upper lid comes down as it falls). */
  open: number
  /** + inner corners low, − outer corners low. */
  lidTilt: number
  /** Lower lids pushed up by a smile, 0..1. */
  squint: number
  size: number
  /** −1 frown .. 1 smile. */
  mouthCurve: number
  mouthOpen: number
  mouthWidth: number
  /** −1..1 lopsided smirk. */
  mouthSkew: number
}

/** The resting face of the reference art. */
const REST: FaceParams = {
  open: 1, lidTilt: 0, squint: 0, size: 1,
  mouthCurve: 1, mouthOpen: 0.4, mouthWidth: 0.84, mouthSkew: 0,
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const css = (c: Rgb, alpha = 1) => `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${alpha})`
const WHITE: Rgb = [255, 255, 255]

interface EyeLayer {
  canvas: HTMLCanvasElement
  ctx: Ctx
  /** Pixels per grid unit. */
  scale: number
}

function glowStroke(ctx: Ctx, color: string, glow: string, width: number, blur: number) {
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = width
  ctx.shadowColor = glow
  ctx.shadowBlur = blur
}

// ---------- Screen backlight ----------

function paintBacklight(ctx: Ctx, toneRgb: Rgb) {
  // A soft glow behind the features that fades out before the edges, so the visor never shows a hard card.
  const glow = ctx.createRadialGradient(MX, EY + 20, 8, MX, EY + 20, 190)
  glow.addColorStop(0, css(mix([8, 22, 56], toneRgb, 0.14), 0.5))
  glow.addColorStop(0.55, css([4, 12, 32], 0.26))
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, GRID_W, GRID_H)
}

// ---------- Eyes ----------

/**
 * Neon ring eye (the reference art's look): a glowing blue tube with a hot white core, a faint inner haze
 * and a glint. A blink squashes the ring, and lids can cut it. Painted on its own layer so the cut ring can
 * still glow.
 */
function paintNormalEye(target: Ctx, layer: EyeLayer, cx: number, side: -1 | 1, p: FaceParams, open: number, lookX: number, lookY: number, toneRgb: Rgb) {
  const e = layer.ctx
  const k = layer.scale
  const ox = EYE_W / 2
  const oy = EYE_H / 2
  const r = 42 * p.size
  const thick = 15 * p.size
  const gx = lookX * 11
  const gy = lookY * 8
  const ry = r * clamp(open, 0, 1)
  const core = mix(toneRgb, WHITE, 0.82)

  if (open < 0.16) {
    // Closed: a short glowing line where the ring has squashed flat.
    target.save()
    glowStroke(target, css(mix(toneRgb, WHITE, 0.2)), css(toneRgb, 0.95), 12, 18)
    target.beginPath()
    target.moveTo(cx - r * 0.95 + gx, EY + 3 + gy)
    target.quadraticCurveTo(cx + gx, EY + 9 + gy, cx + r * 0.95 + gx, EY + 3 + gy)
    target.stroke()
    target.shadowBlur = 0
    target.lineWidth = 4
    target.strokeStyle = css(core)
    target.stroke()
    target.restore()
    return
  }

  e.setTransform(1, 0, 0, 1, 0, 0)
  e.clearRect(0, 0, layer.canvas.width, layer.canvas.height)
  e.setTransform(k, 0, 0, k, 0, 0)

  const ex = ox + gx
  const ey = oy + gy
  const reach = ry + thick
  // Lids: tilted upper lids for angry/sad, a domed lower lid for a smile.
  const tilt = p.lidTilt
  const top = (u: number) => ey - reach - 2 + (Math.abs(tilt) > 0.02 ? reach * 0.42 + tilt * 15 * (-side * u) : 0)
  const bottom = (u: number) => ey + reach + 2 - p.squint * reach * 2 * (0.62 - 0.3 * u * u)
  e.save()
  e.beginPath()
  const steps = 16
  for (let i = 0; i <= steps; i += 1) {
    const u = -1 + (2 * i) / steps
    const x = ex + u * (r + thick)
    if (i === 0) e.moveTo(x, top(u))
    else e.lineTo(x, top(u))
  }
  for (let i = steps; i >= 0; i -= 1) {
    const u = -1 + (2 * i) / steps
    e.lineTo(ex + u * (r + thick), bottom(u))
  }
  e.closePath()
  e.clip()

  // A faint haze inside the ring so it reads as a lit lens, not a hole.
  const haze = e.createRadialGradient(ex, ey, 1, ex, ey, r)
  haze.addColorStop(0, css(toneRgb, 0.2))
  haze.addColorStop(1, css(toneRgb, 0.04))
  e.fillStyle = haze
  e.beginPath()
  e.ellipse(ex, ey, r, ry, 0, 0, TAU)
  e.fill()

  // The neon tube: a coloured body, then a hot white core.
  e.beginPath()
  e.ellipse(ex, ey, r, ry, 0, 0, TAU)
  e.lineWidth = thick
  e.strokeStyle = css(mix(toneRgb, WHITE, 0.12))
  e.stroke()
  e.lineWidth = thick * 0.42
  e.strokeStyle = css(core)
  e.stroke()

  // Glint on the upper-left of the ring.
  e.fillStyle = 'rgba(255, 255, 255, 0.96)'
  e.beginPath()
  e.ellipse(ex - r * 0.52, ey - ry * 0.6, thick * 0.34, thick * 0.22, -0.7, 0, TAU)
  e.fill()
  e.restore()

  target.save()
  target.shadowColor = css(toneRgb, 0.95)
  target.shadowBlur = 22
  target.drawImage(layer.canvas, 0, 0, layer.canvas.width, layer.canvas.height, cx - ox, EY - oy, EYE_W, EYE_H)
  target.shadowBlur = 8
  target.globalAlpha *= 0.55
  target.drawImage(layer.canvas, 0, 0, layer.canvas.width, layer.canvas.height, cx - ox, EY - oy, EYE_W, EYE_H)
  target.restore()
}

// ---------- Mouth ----------

const MOUTH_PINK: Rgb = [255, 106, 158]
const MOUTH_EDGE = 'rgba(255, 230, 240, 0.95)'

function mouthInterior(ctx: Ctx, top: number, bottom: number) {
  const fill = ctx.createLinearGradient(0, top, 0, bottom)
  fill.addColorStop(0, '#fff5f9')
  fill.addColorStop(0.3, '#ffc0d5')
  fill.addColorStop(0.72, '#ff6e9e')
  fill.addColorStop(1, '#de3f78')
  return fill
}

/** The reference art's smile: a glowing pink "D" (flat upper lip, round bottom) that opens as Biggie talks. */
function paintLineMouth(ctx: Ctx, p: FaceParams) {
  const half = 36 * p.mouthWidth
  const c = p.mouthCurve
  const o = p.mouthOpen
  const k = p.mouthSkew
  const lx = MX - half
  const rx = MX + half
  const ly = MY - c * 8 + k * 7
  const ry = MY - c * 8 - k * 7
  const ux = MX + k * 5
  if (o < 0.07) {
    // Closed: a soft glowing smile (or frown) line.
    ctx.save()
    glowStroke(ctx, '#ffe4ef', css(MOUTH_PINK, 0.85), 7, 12)
    ctx.beginPath()
    ctx.moveTo(lx, ly)
    ctx.quadraticCurveTo(ux, MY + c * 14, rx, ry)
    ctx.stroke()
    ctx.restore()
    return
  }
  const uy = MY + c * 3
  const by = MY + c * 12 + o * 50
  const outline = () => {
    ctx.beginPath()
    ctx.moveTo(lx, ly)
    ctx.quadraticCurveTo(ux, uy, rx, ry)
    ctx.bezierCurveTo(rx + 1, ry * 0.45 + by * 0.55, ux + half * 0.62, by, ux, by)
    ctx.bezierCurveTo(ux - half * 0.62, by, lx - 1, ly * 0.45 + by * 0.55, lx, ly)
    ctx.closePath()
  }
  ctx.save()
  outline()
  ctx.fillStyle = mouthInterior(ctx, Math.min(ly, ry), by)
  ctx.shadowColor = css(MOUTH_PINK, 0.9)
  ctx.shadowBlur = 16
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.clip()
  // Tongue.
  const tongueY = by - 3 - o * 5
  const tongue = ctx.createRadialGradient(ux, tongueY, 1, ux, tongueY, half * 0.62)
  tongue.addColorStop(0, 'rgba(255, 150, 186, 0.95)')
  tongue.addColorStop(1, 'rgba(255, 120, 160, 0)')
  ctx.fillStyle = tongue
  ctx.beginPath()
  ctx.ellipse(ux, tongueY, half * 0.58, 5 + o * 10, 0, 0, TAU)
  ctx.fill()
  ctx.restore()
  ctx.save()
  ctx.lineWidth = 2.6
  ctx.strokeStyle = MOUTH_EDGE
  outline()
  ctx.stroke()
  ctx.restore()
}

// ---------- Whole face ----------

interface FrameInput {
  p: FaceParams
  blink: number
  lookX: number
  lookY: number
}

function paintFace(ctx: Ctx, layer: EyeLayer, width: number, height: number, frame: FrameInput) {
  const { p } = frame
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.setTransform(width / GRID_W, 0, 0, height / GRID_H, 0, 0)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.globalAlpha = 1

  paintBacklight(ctx, TONE)

  const open = clamp(p.open, 0, 1) * frame.blink
  ctx.save()
  paintNormalEye(ctx, layer, LX, -1, p, open, frame.lookX, frame.lookY, TONE)
  ctx.restore()
  ctx.save()
  paintNormalEye(ctx, layer, RX, 1, p, open, frame.lookX, frame.lookY, TONE)
  ctx.restore()

  ctx.save()
  paintLineMouth(ctx, p)
  ctx.restore()
}

function makeEyeLayer(scale: number): EyeLayer | null {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(EYE_W * scale)
  canvas.height = Math.ceil(EYE_H * scale)
  const ctx = canvas.getContext('2d')
  return ctx ? { canvas, ctx, scale } : null
}

/** The live face: call `draw` each frame; it repaints only when something visibly changed. */
export function makeFaceRig(minIntervalSeconds = 0.042): FaceRig {
  const canvas = document.createElement('canvas')
  canvas.width = 448
  canvas.height = 322
  const ctx = canvas.getContext('2d')
  const layer = makeEyeLayer(canvas.width / GRID_W)

  let blink = 1
  let blinkTarget = 1
  let talking = false
  let lastTime = -1
  let lastDraw = -Infinity
  let lastKey = ''
  let painted = false

  return {
    canvas,
    draw(state, force = false) {
      if (!ctx || !layer) return false
      const time = state.time
      blinkTarget = state.blink
      talking = state.talking
      if (!force && painted && time - lastDraw < minIntervalSeconds) return false
      const dt = lastTime < 0 ? 1 : clamp(time - lastTime, 0, 0.25)
      lastTime = time
      const jump = force || !painted
      blink += (state.blink - blink) * (jump ? 1 : 1 - Math.exp(-dt * 34))

      const p: FaceParams = { ...REST }
      if (state.talking) {
        // Syllables: the mouth opens and closes with a natural, uneven rhythm.
        const syllable = Math.abs(Math.sin(time * 10.5)) * (0.55 + 0.45 * Math.sin(time * 3.3 + Math.sin(time * 1.7) * 2))
        p.mouthOpen = 0.1 + Math.max(0, syllable) * 0.62
        p.mouthWidth = REST.mouthWidth * (0.84 + 0.2 * Math.sin(time * 6.1))
        p.mouthCurve = Math.max(0.25, REST.mouthCurve)
      }
      const lookX = clamp(state.lookX, -1, 1)
      const lookY = clamp(state.lookY, -1, 1)

      // Skip repainting a face that has not visibly changed.
      const key = `${Math.round(blink * 20)}|${Math.round(lookX * 40)}|${Math.round(lookY * 40)}`
      if (!force && painted && !state.talking && key === lastKey) return false
      lastKey = key
      lastDraw = time
      painted = true
      paintFace(ctx, layer, canvas.width, canvas.height, { p, blink, lookX, lookY })
      return true
    },
    settled() {
      return !talking && Math.abs(blinkTarget - blink) < 0.03
    },
  }
}

// ---------- Prints: the SENTRAVA mark on the hard hat, the vest, the tablet screen and the platform ----------

const MARK_URL = `${import.meta.env.BASE_URL}brand/sentrava-mark.png`
let markPromise: Promise<HTMLImageElement | null> | null = null

/** The SENTRAVA mark (hard hat over an S ribbon), loaded once and shared. */
function loadMark(): Promise<HTMLImageElement | null> {
  if (!markPromise) {
    markPromise = new Promise((resolve) => {
      const image = new Image()
      image.decoding = 'async'
      image.onload = () => resolve(image)
      image.onerror = () => resolve(null)
      image.src = MARK_URL
    })
  }
  return markPromise
}

/** Stand-in while the mark loads (or if it cannot): a slanted S. */
function drawSLetter(ctx: Ctx, x: number, y: number, size: number, color: string) {
  ctx.save()
  ctx.translate(x, y)
  ctx.transform(1, 0, -0.16, 1, size * 0.06, 0)
  ctx.font = `900 ${size}px "Arial Black", "Segoe UI Black", Impact, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = color
  ctx.fillText('S', 0, size * 0.04)
  ctx.restore()
}

/** Draw the mark centred at (x, y), `size` px square: tinted to one colour, or in its own colours when `color` is null. */
function drawMark(ctx: Ctx, image: HTMLImageElement | null, x: number, y: number, size: number, color: string | null) {
  if (!image) {
    drawSLetter(ctx, x, y, size * 0.86, color ?? '#FFC21F')
    return
  }
  if (!color) {
    ctx.drawImage(image, x - size / 2, y - size / 2, size, size)
    return
  }
  const tint = document.createElement('canvas')
  tint.width = Math.ceil(size)
  tint.height = Math.ceil(size)
  const tintCtx = tint.getContext('2d')
  if (!tintCtx) return
  tintCtx.drawImage(image, 0, 0, tint.width, tint.height)
  tintCtx.globalCompositeOperation = 'source-in'
  tintCtx.fillStyle = color
  tintCtx.fillRect(0, 0, tint.width, tint.height)
  ctx.drawImage(tint, x - size / 2, y - size / 2, size, size)
}

/**
 * Layout of the vest's print, in texture pixels: u runs round the body with the front at the centre, v from
 * the collar (top) down to the hem. The V-neck is cut out of the same texture space.
 */
const VEST_TEX = { width: 1024, height: 320, neckHalf: 74, neckDepth: 150 }

export interface BiggiePrints {
  /** The mark printed on the hard hat. */
  hat: HTMLCanvasElement
  vest: HTMLCanvasElement
  /** The V-neck opening, as a mask (data, not colour). */
  vestCut: HTMLCanvasElement
  tablet: HTMLCanvasElement
  /** The wordmark round the display platform, when the platform is shown. */
  platform: HTMLCanvasElement | null
  /** Settles when the prints carry the SENTRAVA mark, or when it is clear they will have to do without. */
  ready: Promise<void>
}

/**
 * Paint Biggie's prints. They are painted at once with a stand-in letter and painted again when the
 * SENTRAVA mark has loaded; `onRepaint` then tells the scene to send the canvases to the GPU again.
 * `ready` does not wait for a slow mark for ever, so Biggie is never held back by one picture.
 */
export function paintPrints(withPlatform: boolean, onRepaint: () => void): BiggiePrints {
  const ink = '#0B0C10'
  const yellow = '#FFC21F'
  const repaint: Array<(image: HTMLImageElement | null) => void> = []
  const painted = (width: number, height: number, draw: (ctx: Ctx, image: HTMLImageElement | null) => void, withMark = true) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    const paint = (image: HTMLImageElement | null) => {
      if (!ctx) return
      ctx.clearRect(0, 0, width, height)
      draw(ctx, image)
    }
    paint(null)
    if (withMark) repaint.push(paint)
    return canvas
  }
  const wordmark = (ctx: Ctx, text: string, x: number, y: number, px: number, color: string, maxWidth: number) => {
    ctx.font = `800 ${px}px "Segoe UI", Arial, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = color
    ctx.fillText(text, x, y, maxWidth)
  }

  // Printed straight onto the yellow hard hat, in black, as in the reference art.
  const hat = painted(512, 512, (ctx, image) => drawMark(ctx, image, 256, 256, 470, ink))

  // Hi-vis vest: yellow, two reflective bands, black binding round the V-neck and hem, a zip down the
  // front, and the mark over the SENTRAVA wordmark on the left chest (the viewer's right).
  const vest = painted(VEST_TEX.width, VEST_TEX.height, (ctx, image) => {
    const { width, height, neckHalf, neckDepth } = VEST_TEX
    const cx = width / 2
    ctx.fillStyle = '#FFD21C'
    ctx.fillRect(0, 0, width, height)
    const band = (y: number, size: number) => {
      const shine = ctx.createLinearGradient(0, y, 0, y + size)
      shine.addColorStop(0, '#AEB8C3')
      shine.addColorStop(0.2, '#E9EEF3')
      shine.addColorStop(0.5, '#FFFFFF')
      shine.addColorStop(0.8, '#E3E8EE')
      shine.addColorStop(1, '#A3ADB9')
      ctx.fillStyle = shine
      ctx.fillRect(0, y, width, size)
    }
    band(200, 32)
    band(248, 14)
    ctx.fillStyle = '#121419'
    ctx.fillRect(0, 0, width, 10)
    ctx.fillRect(0, height - 18, width, 18)
    // Binding along the V: half of this stroke is cut away with the neck opening.
    ctx.strokeStyle = '#121419'
    ctx.lineWidth = 22
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(cx - neckHalf, -6)
    ctx.lineTo(cx, neckDepth)
    ctx.lineTo(cx + neckHalf, -6)
    ctx.stroke()
    // Zip with its teeth and pull.
    ctx.fillStyle = '#1B1E24'
    ctx.fillRect(cx - 4, neckDepth - 6, 8, height - neckDepth)
    ctx.fillStyle = '#8D97A3'
    for (let y = neckDepth + 8; y < height - 22; y += 9) ctx.fillRect(cx - 2, y, 4, 4)
    ctx.fillStyle = '#2A2E36'
    ctx.beginPath()
    ctx.roundRect(cx - 7, neckDepth + 2, 14, 24, 5)
    ctx.fill()
    drawMark(ctx, image, cx + 104, 88, 86, ink)
    wordmark(ctx, 'SENTRAVA', cx + 104, 148, 26, ink, 150)
  })

  // The V-neck opening, as an alpha cut-out in the vest's texture space.
  const vestCut = painted(VEST_TEX.width, VEST_TEX.height, (ctx) => {
    const { width, height, neckHalf, neckDepth } = VEST_TEX
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, width, height)
    ctx.fillStyle = '#000000'
    ctx.beginPath()
    ctx.moveTo(width / 2 - neckHalf, -6)
    ctx.lineTo(width / 2, neckDepth)
    ctx.lineTo(width / 2 + neckHalf, -6)
    ctx.closePath()
    ctx.fill()
  }, false)

  // Tablet screen: the full-colour mark with a white wordmark.
  const tablet = painted(384, 480, (ctx, image) => {
    const glow = ctx.createRadialGradient(192, 190, 10, 192, 190, 220)
    glow.addColorStop(0, 'rgba(255, 194, 31, 0.16)')
    glow.addColorStop(1, 'rgba(255, 194, 31, 0)')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, 384, 480)
    drawMark(ctx, image, 192, 178, 240, image ? null : yellow)
    wordmark(ctx, 'SENTRAVA', 192, 362, 54, '#FFFFFF', 330)
    wordmark(ctx, 'SAFETY  ·  LIVE', 192, 420, 24, 'rgba(255, 216, 130, 0.78)', 300)
  })

  // The wordmark round the front of the display platform, glowing yellow.
  const platform = withPlatform
    ? painted(1024, 104, (ctx) => {
      ctx.shadowColor = 'rgba(255, 174, 18, 0.95)'
      ctx.shadowBlur = 12
      wordmark(ctx, 'S E N T R A V A', 512, 54, 70, yellow, 900)
    }, false)
    : null

  const marked = loadMark().then((image) => {
    if (!image) return
    for (const paint of repaint) paint(image)
    onRepaint()
  })
  const ready = Promise.race([marked, new Promise<void>((resolve) => { setTimeout(resolve, 4000) })])

  return { hat, vest, vestCut, tablet, platform, ready }
}

/** Rounded-rectangle mask, in UV space, that shapes the visor on its curved patch. */
export function paintVisorMask(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, 256, 256)
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    ctx.roundRect(6, 6, 244, 244, 84)
    ctx.fill()
  }
  return canvas
}

/** Soft glass highlights for the visor, clipped to the visor outline. */
export function paintVisorSheen(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.clearRect(0, 0, 256, 256)
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(10, 10, 236, 236, 80)
    ctx.clip()
    // A broad soft gleam across the upper left, like the studio light in the reference art.
    const gleam = ctx.createRadialGradient(78, 58, 4, 78, 58, 120)
    gleam.addColorStop(0, 'rgba(255, 255, 255, 0.34)')
    gleam.addColorStop(0.45, 'rgba(255, 255, 255, 0.08)')
    gleam.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = gleam
    ctx.fillRect(0, 0, 256, 256)
    ctx.translate(128, 128)
    ctx.rotate(-0.62)
    const band = ctx.createLinearGradient(-70, 0, -20, 0)
    band.addColorStop(0, 'rgba(255,255,255,0)')
    band.addColorStop(0.5, 'rgba(255,255,255,0.16)')
    band.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = band
    ctx.fillRect(-70, -230, 50, 460)
    ctx.restore()
  }
  return canvas
}

/** The soft shadow under Biggie's boots. */
export function paintContactShadow(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 62)
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.62)')
    gradient.addColorStop(0.55, 'rgba(0, 0, 0, 0.26)')
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 128, 128)
  }
  return canvas
}
