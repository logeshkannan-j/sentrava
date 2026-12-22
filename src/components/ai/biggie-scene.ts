/**
 * Biggie's 3D scene: the model, its lighting and the drawing loop. This is the only file that loads
 * three.js, and it is itself loaded on demand (`import('./biggie-scene')` in Biggie3D.tsx), only when the
 * companion is really shown on a device that can afford it. Everywhere else Biggie is a still picture.
 *
 * Drawing is on demand. A frame is drawn only while something is changing: Biggie turning to look, raising
 * a hand, speaking, blinking. Once he is still the loop stops, and nothing runs until the next change. The
 * loop also stops while the tab is hidden, while the companion is off screen, and while the caller pauses
 * it because the companion is covered.
 *
 * No colours are written here: the model's colours and everything painted on him come from biggie-face.ts.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { BIGGIE_PALETTE, makeFaceRig, paintContactShadow, paintPrints, paintVisorMask, paintVisorSheen, type BiggiePrints } from './biggie-face'
import type { BiggieMood } from './biggie-mood'
import { BASE_POSE, POSE_KEYS, targetPose, type Pose } from './biggie-poses'
import type { BiggiePalette } from './biggie-style'

/**
 * `full` shows the whole robot on its glowing platform; `bust` frames the hard hat, face and shoulders;
 * `stage` shows the whole robot standing free (no platform).
 */
export type BiggieView = 'full' | 'bust' | 'stage'

export interface BiggieSceneOptions {
  /** The element Biggie is drawn into. Its size and its place on the page drive the drawing. */
  host: HTMLElement
  view: BiggieView
  /** Biggie's colours; his official ones unless a test asks for others. */
  palette?: BiggiePalette
  mood?: BiggieMood
  /** Called once, when the first finished frame is on screen. */
  onReady?: () => void
  /** Called if the browser takes the 3D context away; the caller should go back to the still picture. */
  onLost?: () => void
}

export interface BiggieSceneHandle {
  /** The drawing surface (inside `host`). */
  canvas: HTMLCanvasElement
  setMood: (mood: BiggieMood) => void
  /** A point on the page (client pixels) to turn and look at, or null to face the viewer again. */
  setFocus: (point: { x: number; y: number } | null) => void
  /** Which side of the screen a `point` gesture goes to (+1 the viewer's right, −1 the viewer's left). */
  setPointSide: (side: 1 | -1) => void
  /** Stop drawing while the companion is covered; drawing picks up where it left off afterwards. */
  setPaused: (paused: boolean) => void
  /** True while frames are being drawn (for tests and measurements). */
  isDrawing: () => boolean
  /** Stop, and free everything held on the GPU. */
  dispose: () => void
}

const DOWN = new THREE.Vector3(0, -1, 0)
/** Largest combined body and head turn (radians, about 46°), so Biggie's face is never side-on. */
const YAW_LIMIT = 0.8
/** Never draw more than this many device pixels per CSS pixel: more is not visible at Biggie's size. */
const MAX_PIXEL_RATIO = 1.5
/** Fast screens (120 Hz and up) are held to about 60 frames a second. */
const MIN_FRAME_MS = 1000 / 60 - 2.5
/** A pose value this close to its target counts as arrived. */
const POSE_EPSILON = 0.0015
const LOOK_EPSILON = 0.002
const SHEEN_OPACITY = 0.42
const SHADOW_OPACITY = 0.42

const clamp = THREE.MathUtils.clamp

function colourTexture(canvas: HTMLCanvasElement) {
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

/** A mask: its values are data, not colour. */
function dataTexture(canvas: HTMLCanvasElement) {
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.NoColorSpace
  return texture
}

/**
 * Push a unit sphere (or a patch of one) out onto a superellipsoid |x/a|^p + |y/b|^p + |z/c|^p = 1 with
 * exact normals. With p ≈ 3 this is a soft rounded cube: the reference art's head shape.
 */
function superellipsoid(geometry: THREE.BufferGeometry, a: number, b: number, c: number, p: number) {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute
  const point = new THREE.Vector3()
  const direction = new THREE.Vector3()
  for (let index = 0; index < position.count; index += 1) {
    direction.fromBufferAttribute(position, index).normalize()
    const reach = (Math.abs(direction.x / a) ** p + Math.abs(direction.y / b) ** p + Math.abs(direction.z / c) ** p) ** (-1 / p)
    point.copy(direction).multiplyScalar(reach)
    position.setXYZ(index, point.x, point.y, point.z)
    direction.set(
      (Math.sign(point.x) * Math.abs(point.x / a) ** (p - 1)) / a,
      (Math.sign(point.y) * Math.abs(point.y / b) ** (p - 1)) / b,
      (Math.sign(point.z) * Math.abs(point.z / c) ** (p - 1)) / c,
    ).normalize()
    normal.setXYZ(index, direction.x, direction.y, direction.z)
  }
  position.needsUpdate = true
  normal.needsUpdate = true
  geometry.computeBoundingSphere()
  return geometry
}

interface FingerRig {
  group: THREE.Group
  isIndex: boolean
}

interface ArmRig {
  shoulder: THREE.Group
  elbow: THREE.Group
  wrist: THREE.Group
  fingers: FingerRig[]
  thumb: THREE.Group
  side: -1 | 1
}

interface LegRig {
  hip: THREE.Group
  knee: THREE.Group
  foot: THREE.Group
}

const HEAD = { a: 0.5, b: 0.43, c: 0.44, p: 3.2 }
/** Height of the head's centre. Biggie stands with his soles at y = 0 and is about 2.3 units tall. */
const HEAD_Y = 1.62

/**
 * Biggie, built to the proportions of the SENTRAVA reference art: a chibi safety robot whose head and hard
 * hat make up nearly half his height. A glossy yellow hard hat printed with the black SENTRAVA mark sits
 * low over a rounded pearl-white head wrapped by a big black glass visor (blue neon eyes and a pink smile
 * are drawn live behind it), between large black-and-yellow headphones with glowing rings. Below: a black
 * collar and undersuit, a hi-vis V-neck vest with black binding, reflective bands, a zip and the SENTRAVA
 * chest print, a yellow cape, black sleeves, white gauntlets and big white gloves, a black SENTRAVA
 * tablet, short white armoured legs with glowing trim, chunky white safety boots on black soles, and a
 * black display platform ringed in yellow light.
 */
function buildBiggie(faceInterval: number, palette: BiggiePalette, prints: BiggiePrints) {
  const robot = new THREE.Group()
  const printTextures: THREE.CanvasTexture[] = []
  const printTexture = (canvas: HTMLCanvasElement, colour = true) => {
    const texture = colour ? colourTexture(canvas) : dataTexture(canvas)
    texture.anisotropy = 4
    printTextures.push(texture)
    return texture
  }

  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) => {
    const item = new THREE.Mesh(geometry, material)
    item.position.set(x, y, z)
    return item
  }
  const flatRing = (radius: number, tube: number, material: THREE.Material, y: number, radialSegments = 12) => {
    const ring = mesh(new THREE.TorusGeometry(radius, tube, radialSegments, 64), material, 0, y, 0)
    ring.rotation.x = Math.PI / 2
    return ring
  }
  /** A body of revolution from a (radius, height) profile, resampled evenly so textures are not stretched. */
  const lathe = (profile: [number, number][], material: THREE.Material, samples = 30) => {
    const curve = new THREE.SplineCurve(profile.map(([radius, height]) => new THREE.Vector2(radius, height)))
    // Starting the sweep at the back puts the texture's centre (u = 0.5) on the front.
    return mesh(new THREE.LatheGeometry(curve.getSpacedPoints(samples), 80, Math.PI, Math.PI * 2), material)
  }

  // Glossy "toy" plastics: a clear coat over every painted shell so the studio light rolls across them.
  const gloss = (color: number, roughness = 0.3, clearcoat = 0.7, metalness = 0.04) =>
    new THREE.MeshPhysicalMaterial({ color, roughness, metalness, clearcoat, clearcoatRoughness: 0.16 })
  const suit = gloss(palette.suit, 0.3, 0.8)
  const shell = gloss(palette.shell, 0.24, 0.9)
  const glove = gloss(palette.shell, 0.3, 0.65)
  const sleeve = gloss(palette.sleeve, 0.32, 0.8, 0.12)
  const jointMat = gloss(palette.joint, 0.36, 0.6, 0.2)
  const gold = gloss(palette.gold, 0.28, 0.8)
  const hatMat = gloss(palette.gold, 0.2, 1)
  const vestPlain = gloss(palette.vest, 0.46, 0.25)
  const vestMat = new THREE.MeshPhysicalMaterial({
    map: printTexture(prints.vest), alphaMap: printTexture(prints.vestCut, false), alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide,
    roughness: 0.46, metalness: 0.02, clearcoat: 0.25, clearcoatRoughness: 0.35,
  })
  const boot = gloss(palette.boot, 0.3, 0.75)
  const black = new THREE.MeshStandardMaterial({ color: palette.black, roughness: 0.34, metalness: 0.3 })
  const tabletRimMat = gloss(palette.tabletRim, 0.3, 0.8, 0.25)
  const glowMat = new THREE.MeshStandardMaterial({ color: palette.ledLight, emissive: palette.led, emissiveIntensity: 1.6, roughness: 0.3, toneMapped: false })
  const trimGlow = new THREE.MeshStandardMaterial({ color: palette.ledLight, emissive: palette.led, emissiveIntensity: 1.15, roughness: 0.3, toneMapped: false })
  const capeMat = new THREE.MeshPhysicalMaterial({ color: palette.cape, roughness: 0.46, metalness: 0.04, clearcoat: 0.35, clearcoatRoughness: 0.4, side: THREE.DoubleSide })
  const capeLining = new THREE.MeshStandardMaterial({ color: palette.capeLining, roughness: 0.52, metalness: 0.04, side: THREE.DoubleSide })

  // ---------- Body: black undersuit (seen at the V-neck), white hips, black collar ----------
  robot.add(lathe([[0.001, 0.6], [0.2, 0.62], [0.28, 0.68], [0.305, 0.78], [0.312, 0.9], [0.302, 1.0], [0.278, 1.08], [0.228, 1.15], [0.17, 1.2], [0.001, 1.23]], sleeve))
  robot.add(mesh(new RoundedBoxGeometry(0.44, 0.18, 0.34, 6, 0.085), suit, 0, 0.635, 0))
  robot.add(mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.1, 32), jointMat, 0, 1.2, 0))
  robot.add(flatRing(0.172, 0.034, jointMat, 1.205, 14))

  // ---------- Hi-vis vest with its print, and yellow straps over the shoulders ----------
  robot.add(lathe([[0.346, 0.662], [0.352, 0.7], [0.35, 0.8], [0.34, 0.92], [0.324, 1.02], [0.297, 1.09], [0.256, 1.145], [0.205, 1.188]], vestMat))
  for (const side of [-1, 1] as const) {
    const strap = mesh(new THREE.SphereGeometry(0.125, 28, 20), vestPlain, side * 0.335, 1.115, 0)
    strap.scale.set(1.1, 0.6, 1.05)
    robot.add(strap)
  }

  const capeShape = new THREE.Shape()
  capeShape.moveTo(-0.22, 0)
  capeShape.quadraticCurveTo(0.04, 0.045, 0.2, 0)
  capeShape.quadraticCurveTo(0.44, -0.33, 0.53, -0.72)
  capeShape.quadraticCurveTo(0.37, -0.86, 0.18, -0.77)
  capeShape.quadraticCurveTo(-0.05, -0.7, -0.22, -0.52)
  capeShape.quadraticCurveTo(-0.29, -0.28, -0.22, 0)
  const cape = new THREE.Group()
  cape.position.set(0.02, 1.16, -0.3)
  const capeGeo = new THREE.ExtrudeGeometry(capeShape, { depth: 0.03, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 18 })
  cape.add(mesh(capeGeo, capeMat))
  const capeInnerGeo = new THREE.ExtrudeGeometry(capeShape, { depth: 0.012, bevelEnabled: false, curveSegments: 18 })
  const capeInner = mesh(capeInnerGeo, capeLining, 0.016, -0.02, 0.036)
  capeInner.scale.set(0.9, 0.93, 1)
  cape.add(capeInner)
  const collarRoll = mesh(new THREE.CapsuleGeometry(0.05, 0.38, 6, 14), capeMat, 0.0, -0.02, 0.03)
  collarRoll.rotation.z = Math.PI / 2
  cape.add(collarRoll)
  robot.add(cape)

  // ---------- Arms: black sleeves, white gauntlets with a glowing cuff, big white gloves ----------
  const fingerLayout: { x: number; length: number; radius: number }[] = [
    { x: -0.066, length: 0.056, radius: 0.031 },
    { x: -0.022, length: 0.062, radius: 0.032 },
    { x: 0.022, length: 0.059, radius: 0.0315 },
    { x: 0.064, length: 0.048, radius: 0.029 },
  ]

  function makeArm(side: -1 | 1): ArmRig {
    const shoulder = new THREE.Group()
    shoulder.position.set(side * 0.4, 1.06, 0)
    shoulder.add(mesh(new THREE.SphereGeometry(0.102, 24, 18), jointMat))
    shoulder.add(mesh(new THREE.CapsuleGeometry(0.094, 0.07, 8, 22), sleeve, 0, -0.1, 0))

    const elbow = new THREE.Group()
    elbow.position.set(0, -0.19, 0)
    shoulder.add(elbow)
    elbow.add(mesh(new THREE.SphereGeometry(0.09, 22, 16), jointMat))
    elbow.add(mesh(new THREE.CapsuleGeometry(0.1, 0.06, 8, 22), suit, 0, -0.098, 0))
    const cuffGlow = mesh(new THREE.TorusGeometry(0.1, 0.012, 10, 36), trimGlow, 0, -0.162, 0)
    cuffGlow.rotation.x = Math.PI / 2
    elbow.add(cuffGlow)

    const wrist = new THREE.Group()
    wrist.position.set(0, -0.212, 0.004)
    elbow.add(wrist)
    const palm = mesh(new THREE.SphereGeometry(0.112, 24, 18), glove, 0, -0.032, 0)
    palm.scale.set(1, 0.95, 0.84)
    wrist.add(palm)

    const fingers: FingerRig[] = fingerLayout.map((spec, index) => {
      const isIndex = index === 0
      const group = new THREE.Group()
      const x = spec.x * side
      group.position.set(x, -0.106, 0.014)
      group.rotation.z = x * 2.2
      group.add(mesh(new THREE.SphereGeometry(spec.radius + 0.003, 12, 10), glove))
      group.add(mesh(new THREE.CapsuleGeometry(spec.radius, spec.length, 5, 14), glove, 0, -(spec.length / 2 + 0.028), 0))
      wrist.add(group)
      return { group, isIndex }
    })

    const thumb = new THREE.Group()
    thumb.position.set(-side * 0.09, -0.036, 0.04)
    thumb.add(mesh(new THREE.CapsuleGeometry(0.036, 0.046, 5, 14), glove, 0, -0.04, 0.012))
    wrist.add(thumb)

    return { shoulder, elbow, wrist, fingers, thumb, side }
  }

  const rightArm = makeArm(-1)
  const leftArm = makeArm(1)
  robot.add(rightArm.shoulder, leftArm.shoulder)

  // SENTRAVA tablet carried in the right hand (viewer's left); positioned by FK every frame.
  const tablet = new THREE.Group()
  tablet.add(mesh(new RoundedBoxGeometry(0.3, 0.39, 0.022, 7, 0.036), tabletRimMat))
  tablet.add(mesh(new RoundedBoxGeometry(0.278, 0.368, 0.036, 7, 0.03), black, 0, 0, 0.006))
  const tabletLogoMat = new THREE.MeshBasicMaterial({ map: printTexture(prints.tablet), transparent: true, toneMapped: false, depthWrite: false })
  tablet.add(mesh(new THREE.PlaneGeometry(0.236, 0.295), tabletLogoMat, 0, 0.004, 0.0255))
  const tabletLedMat = new THREE.MeshStandardMaterial({ color: palette.ledLight, emissive: palette.led, emissiveIntensity: 1.6, roughness: 0.3, toneMapped: false })
  tablet.add(mesh(new THREE.SphereGeometry(0.012, 12, 10), tabletLedMat, 0.104, 0.157, 0.025))
  robot.add(tablet)

  // ---------- Legs: short white armour, black knees, glowing trim, big boots ----------
  function makeLeg(side: -1 | 1): LegRig {
    const hip = new THREE.Group()
    hip.position.set(side * 0.16, 0.6, 0)
    hip.add(mesh(new THREE.SphereGeometry(0.115, 22, 16), jointMat, 0, 0.005, 0))
    hip.add(mesh(new THREE.CapsuleGeometry(0.112, 0.06, 8, 22), suit, 0, -0.1, 0))

    const knee = new THREE.Group()
    knee.position.set(0, -0.19, 0.012)
    hip.add(knee)
    knee.add(mesh(new THREE.SphereGeometry(0.098, 20, 14), jointMat, 0, 0, 0.008))
    knee.add(mesh(new RoundedBoxGeometry(0.17, 0.125, 0.155, 5, 0.05), jointMat, 0, -0.004, 0.018))
    knee.add(mesh(new RoundedBoxGeometry(0.136, 0.084, 0.05, 5, 0.024), suit, 0, 0.002, 0.108))
    knee.add(mesh(new RoundedBoxGeometry(0.094, 0.015, 0.012, 3, 0.006), trimGlow, 0, -0.014, 0.134))
    // Shin armour flaring down into the boot, with a glowing seam down the front.
    knee.add(mesh(new THREE.CylinderGeometry(0.1, 0.124, 0.17, 30), suit, 0, -0.115, 0))
    const seam = mesh(new RoundedBoxGeometry(0.016, 0.1, 0.012, 3, 0.006), trimGlow, 0, -0.112, 0.118)
    seam.rotation.x = -0.13
    knee.add(seam)

    const foot = new THREE.Group()
    foot.position.set(0, -0.2, 0)
    knee.add(foot)
    // Boot collar: a black band and a ring of light where the shin meets the boot.
    foot.add(mesh(new THREE.CylinderGeometry(0.134, 0.138, 0.05, 32), jointMat, 0, 0.04, 0))
    const collarGlow = mesh(new THREE.TorusGeometry(0.136, 0.009, 8, 40), trimGlow, 0, 0.066, 0)
    collarGlow.rotation.x = Math.PI / 2
    foot.add(collarGlow)
    // Chunky white boot: upper, rounded toe cap, glowing toe strip, black heel, black sole edged in light.
    foot.add(mesh(new RoundedBoxGeometry(0.29, 0.19, 0.4, 7, 0.085), boot, 0, -0.06, 0.055))
    foot.add(mesh(new RoundedBoxGeometry(0.284, 0.12, 0.2, 6, 0.056), boot, 0, -0.095, 0.215))
    foot.add(mesh(new RoundedBoxGeometry(0.18, 0.022, 0.02, 4, 0.01), trimGlow, 0, -0.06, 0.316))
    foot.add(mesh(new RoundedBoxGeometry(0.24, 0.1, 0.07, 5, 0.03), jointMat, 0, -0.08, -0.14))
    foot.add(mesh(new RoundedBoxGeometry(0.31, 0.06, 0.47, 5, 0.028), black, 0, -0.18, 0.065))
    foot.add(mesh(new RoundedBoxGeometry(0.314, 0.012, 0.474, 4, 0.006), trimGlow, 0, -0.147, 0.065))
    return { hip, knee, foot }
  }

  const rightLeg = makeLeg(-1)
  const leftLeg = makeLeg(1)
  robot.add(rightLeg.hip, leftLeg.hip)

  // ---------- Head: rounded white shell, wrap-around glass visor with the live face, headphones ----------
  const head = new THREE.Group()
  head.position.set(0, HEAD_Y, 0)
  robot.add(head)
  head.add(mesh(superellipsoid(new THREE.SphereGeometry(1, 72, 54), HEAD.a, HEAD.b, HEAD.c, HEAD.p), shell))

  // Curved patches of the head surface, pushed out a hair, carry the visor glass, the face and the sheen.
  const headPatch = (scale: number, phiLength: number, thetaLength: number, thetaCenter: number, material: THREE.Material) => {
    const geometry = new THREE.SphereGeometry(1, 64, 40, Math.PI / 2 - phiLength / 2, phiLength, thetaCenter - thetaLength / 2, thetaLength)
    return mesh(superellipsoid(geometry, HEAD.a * scale, HEAD.b * scale, HEAD.c * scale, HEAD.p), material)
  }
  const visorCenter = Math.PI / 2 + 0.12
  const visorMat = new THREE.MeshPhysicalMaterial({
    color: palette.screen, roughness: 0.08, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.04,
    alphaMap: dataTexture(paintVisorMask()), alphaTest: 0.5, alphaToCoverage: true,
  })
  head.add(headPatch(1.014, 1.8, 1.12, visorCenter, visorMat))

  // Live canvas face (biggie-face.ts): neon ring eyes and a pink smile that blink, glance and talk.
  const faceRig = makeFaceRig(faceInterval)
  const faceTexture = new THREE.CanvasTexture(faceRig.canvas)
  faceTexture.colorSpace = THREE.SRGBColorSpace
  faceTexture.anisotropy = 4
  faceTexture.minFilter = THREE.LinearFilter
  faceTexture.generateMipmaps = false
  const faceMat = new THREE.MeshBasicMaterial({ map: faceTexture, transparent: true, toneMapped: false, depthWrite: false })
  head.add(headPatch(1.022, 1.42, 1.06, visorCenter - 0.03, faceMat))

  const sheenMat = new THREE.MeshBasicMaterial({
    map: colourTexture(paintVisorSheen()), transparent: true, opacity: SHEEN_OPACITY, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  })
  head.add(headPatch(1.03, 1.8, 1.12, visorCenter, sheenMat))

  // Headphones: big black cups with glowing yellow rings and yellow caps, on black stems up into the hat.
  const earRings: THREE.Mesh[] = []
  for (const side of [-1, 1] as const) {
    const cup = mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.15, 48), jointMat, side * 0.5, -0.02, -0.01)
    cup.rotation.z = Math.PI / 2
    head.add(cup)
    const bevel = mesh(new THREE.TorusGeometry(0.178, 0.018, 12, 52), black, side * 0.576, -0.02, -0.01)
    bevel.rotation.y = Math.PI / 2
    head.add(bevel)
    const ring = mesh(new THREE.TorusGeometry(0.12, 0.028, 16, 52), glowMat, side * 0.58, -0.02, -0.01)
    ring.rotation.y = Math.PI / 2
    earRings.push(ring)
    head.add(ring)
    const inner = mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.02, 40), black, side * 0.579, -0.02, -0.01)
    inner.rotation.z = Math.PI / 2
    head.add(inner)
    const cap = mesh(new THREE.CylinderGeometry(0.058, 0.062, 0.034, 36), gold, side * 0.594, -0.02, -0.01)
    cap.rotation.z = Math.PI / 2
    head.add(cap)
    const stem = mesh(new RoundedBoxGeometry(0.08, 0.24, 0.12, 5, 0.036), jointMat, side * 0.455, 0.19, -0.03)
    stem.rotation.z = side * -0.14
    head.add(stem)
  }

  // ---------- Hard hat: big glossy yellow dome sitting low, ridges, brim with a front peak, the mark ----------
  const hat = new THREE.Group()
  hat.position.set(0, 0.2, 0.01)
  hat.rotation.x = -0.05
  head.add(hat)
  const domeScale = new THREE.Vector3(1, 0.86, 1.05)
  const dome = mesh(new THREE.SphereGeometry(0.56, 72, 36, 0, Math.PI * 2, 0, Math.PI / 2), hatMat)
  dome.scale.copy(domeScale)
  hat.add(dome)
  const brim = mesh(new THREE.CylinderGeometry(0.612, 0.618, 0.05, 72), hatMat, 0, 0.005, 0.03)
  brim.scale.z = 1.08
  hat.add(brim)
  const brimUnderside = mesh(new THREE.CylinderGeometry(0.606, 0.6, 0.02, 72), jointMat, 0, -0.024, 0.03)
  brimUnderside.scale.z = 1.08
  hat.add(brimUnderside)
  const peak = mesh(new RoundedBoxGeometry(0.7, 0.05, 0.2, 6, 0.05), hatMat, 0, 0.03, 0.62)
  peak.rotation.x = 0.14
  hat.add(peak)
  hat.add(mesh(new RoundedBoxGeometry(0.13, 0.09, 0.46, 5, 0.044), hatMat, 0, 0.47, -0.07))
  for (const side of [-1, 1] as const) {
    const sideRidge = mesh(new RoundedBoxGeometry(0.08, 0.06, 0.42, 4, 0.03), hatMat, side * 0.235, 0.42, -0.06)
    sideRidge.rotation.z = side * -0.42
    hat.add(sideRidge)
  }
  const hatLogoMat = new THREE.MeshBasicMaterial({ map: printTexture(prints.hat), transparent: true, toneMapped: false, depthWrite: false })
  const hatLogo = mesh(new THREE.SphereGeometry(0.5625, 40, 24, Math.PI / 2 - 0.42, 0.84, 0.5, 0.66), hatLogoMat)
  hatLogo.scale.copy(domeScale)
  hat.add(hatLogo)

  // ---------- Display platform: black disc ringed in yellow light, with the SENTRAVA wordmark ----------
  let platform: THREE.Group | null = null
  let platformGlow: THREE.MeshStandardMaterial | null = null
  let underGlowMat: THREE.MeshBasicMaterial | null = null
  if (prints.platform) {
    platform = new THREE.Group()
    platformGlow = new THREE.MeshStandardMaterial({ color: palette.ledLight, emissive: palette.led, emissiveIntensity: 1.2, roughness: 0.3, toneMapped: false })
    const baseMat = new THREE.MeshPhysicalMaterial({ color: palette.platformBase, roughness: 0.3, metalness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.2 })
    platform.add(mesh(new THREE.CylinderGeometry(0.86, 0.94, 0.16, 88), baseMat, 0, -0.08, 0))
    underGlowMat = new THREE.MeshBasicMaterial({ color: palette.led, transparent: true, opacity: 0.22, depthWrite: false, toneMapped: false })
    const underGlow = mesh(new THREE.CircleGeometry(1.02, 72), underGlowMat, 0, -0.162, 0)
    underGlow.rotation.x = -Math.PI / 2
    platform.add(underGlow)
    platform.add(mesh(new THREE.CylinderGeometry(0.8, 0.805, 0.034, 88), black, 0, -0.016, 0))
    platform.add(mesh(new THREE.CylinderGeometry(0.66, 0.68, 0.02, 88), jointMat, 0, -0.004, 0))
    platform.add(flatRing(0.82, 0.028, platformGlow, 0.006, 14))
    platform.add(flatRing(0.67, 0.01, platformGlow, 0.006, 10))
    const textStripGeo = new THREE.CylinderGeometry(0.903, 0.903, 0.11, 64, 1, true, -0.62, 1.24)
    const textStripMat = new THREE.MeshBasicMaterial({ map: printTexture(prints.platform), transparent: true, side: THREE.DoubleSide, toneMapped: false, depthWrite: false })
    platform.add(mesh(textStripGeo, textStripMat, 0, -0.08, 0))
  }

  return {
    robot, platform, head, faceRig, faceTexture, earRings, rightArm, leftArm, tablet, rightLeg, leftLeg, cape,
    glowMat, trimGlow, platformGlow, underGlowMat, tabletLedMat,
    /** The prints, sent to the GPU again once the SENTRAVA mark has loaded and they are repainted. */
    printTextures,
  }
}

function disposeScene(scene: THREE.Scene) {
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    object.geometry.dispose()
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of materials) {
      const mapped = material as THREE.Material & { map?: THREE.Texture | null; alphaMap?: THREE.Texture | null }
      mapped.map?.dispose()
      mapped.alphaMap?.dispose()
      material.dispose()
    }
  })
}

/**
 * Put a live Biggie into `host`. Throws when the browser has no hardware 3D to offer, so the caller can
 * keep the still picture.
 */
export function mountBiggieScene(options: BiggieSceneOptions): BiggieSceneHandle {
  const { host, view, palette = BIGGIE_PALETTE } = options
  const bust = view === 'bust'

  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'display:block;width:100%;height:100%'
  canvas.setAttribute('aria-hidden', 'true')
  // Asked for directly, not through three.js, so that a refusal is a quiet fallback and not a console
  // error. Software rendering counts as a refusal: drawing 3D on the processor is the load to avoid.
  const context = canvas.getContext('webgl2', {
    alpha: true, depth: true, stencil: false, antialias: true, premultipliedAlpha: true,
    preserveDrawingBuffer: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true,
  })
  if (!context) throw new Error('This browser has no hardware 3D to offer.')

  const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true, antialias: true })
  renderer.setClearAlpha(0)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1.0

  const scene = new THREE.Scene()

  // Image-based lighting from a procedural studio room, so the glossy hard hat and visor pick up real
  // reflections. Skipped for the head-and-shoulders view, where it would not be visible.
  let envTarget: THREE.WebGLRenderTarget | null = null
  if (!bust) {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer)
      const envScene = new RoomEnvironment()
      envTarget = pmrem.fromScene(envScene, 0.04)
      scene.environment = envTarget.texture
      scene.environmentIntensity = 0.55
      envScene.dispose()
      pmrem.dispose()
    } catch {
      envTarget = null
    }
  }

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40)
  if (bust) {
    // Head and the whole hard hat, with the shoulders below.
    camera.position.set(0, HEAD_Y + 0.17, 3.3)
    camera.lookAt(0, HEAD_Y + 0.16, 0)
  } else if (view === 'stage') {
    // Whole figure, boots near the bottom edge and a little room above the hat.
    camera.position.set(0, 1.2, 5.05)
    camera.lookAt(0, 1.2, 0)
  } else {
    // Whole robot on its display platform, seen from slightly above.
    camera.position.set(0, 1.5, 6.05)
    camera.lookAt(0, 0.95, 0)
  }

  const hemi = new THREE.HemisphereLight(palette.lightSky, palette.lightGround, 1.05)
  const key = new THREE.DirectionalLight(palette.lightKey, 2.7)
  key.position.set(2.4, 4.2, 3.8)
  const fill = new THREE.DirectionalLight(palette.lightFill, 0.95)
  fill.position.set(-3.2, 1.8, 2.6)
  const rim = new THREE.DirectionalLight(palette.lightRim, 2.4)
  rim.position.set(-2.2, 3.2, -3.2)
  const rimWarm = new THREE.DirectionalLight(palette.lightRimWarm, 1.5)
  rimWarm.position.set(2.8, 2.4, -2.8)
  const ambient = new THREE.AmbientLight(palette.lightAmbient, 0.2)
  scene.add(hemi, key, fill, rim, rimWarm, ambient)

  // The prints are painted at once with a stand-in letter, and again when the SENTRAVA mark has loaded.
  const prints = paintPrints(view === 'full', () => {
    if (disposed) return
    for (const texture of parts.printTextures) texture.needsUpdate = true
    wake()
  })
  const parts = buildBiggie(bust ? 0.08 : 0.042, palette, prints)
  const robot = parts.robot
  // The root carries his stance: where he stands and which way he is turned.
  const root = new THREE.Group()
  root.rotation.order = 'YXZ'
  root.add(robot)
  scene.add(root)
  if (parts.platform) scene.add(parts.platform)

  const shadowMaterial = new THREE.MeshBasicMaterial({ map: colourTexture(paintContactShadow()), transparent: true, depthWrite: false, opacity: SHADOW_OPACITY })
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), shadowMaterial)
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.01
  scene.add(shadow)

  host.appendChild(canvas)

  // ---------- State ----------
  const pose: Pose = { ...BASE_POSE }
  let mood: BiggieMood = options.mood ?? 'idle'
  let pointSide: 1 | -1 = 1
  let paused = false
  let disposed = false
  /** Shaders compiled and the prints painted: frames may be drawn. */
  let ready = false
  let presented = false
  let onScreen = true
  /** Something still has to be drawn. Cleared by the frame that finds everything at rest. */
  let pending = true
  let raf = 0
  let lastFrame = 0
  /** Animation clock, in seconds. It only runs while frames are drawn. */
  let elapsed = 0
  let moodChangedAt = 0
  let blinkAt = Infinity
  let blinkUntil = 0
  // Turning to look at a point of interest (a tap, the part of the page being discussed) eases in and out.
  let looking = false
  let lookAmount = 0
  const lookGoal = { x: 0, y: 0 }
  const lookAim = { x: 0, y: 0 }

  const upperDir = new THREE.Vector3()
  const foreDir = new THREE.Vector3()
  const foreLocal = new THREE.Vector3()
  const legDir = new THREE.Vector3()
  const shoulderQuat = new THREE.Quaternion()
  const inverseQuat = new THREE.Quaternion()
  const tabletAnchor = new THREE.Vector3()

  const poseArm = (arm: ArmRig, upperX: number, upperY: number, upperZ: number, foreX: number, foreY: number, foreZ: number) => {
    upperDir.set(upperX, upperY, upperZ).normalize()
    shoulderQuat.setFromUnitVectors(DOWN, upperDir)
    arm.shoulder.quaternion.copy(shoulderQuat)
    foreDir.set(foreX, foreY, foreZ).normalize()
    inverseQuat.copy(shoulderQuat).invert()
    foreLocal.copy(foreDir).applyQuaternion(inverseQuat).normalize()
    arm.elbow.quaternion.setFromUnitVectors(DOWN, foreLocal)
  }

  const paintFace = (blinkAmount: number, force: boolean) => {
    const changed = parts.faceRig.draw(
      {
        talking: mood === 'talk',
        time: elapsed,
        blink: blinkAmount,
        lookX: clamp(pose.eyeLookX + lookAim.x * lookAmount * 0.95, -1, 1),
        lookY: clamp(pose.eyeLookY - lookAim.y * lookAmount * 0.85, -1, 1),
      },
      force,
    )
    if (changed) parts.faceTexture.needsUpdate = true
  }

  const applyPose = (blinkAmount: number, forceFace: boolean) => {
    root.position.set(pose.rootX, pose.rootY, 0)
    const lookX = lookAim.x * lookAmount
    const lookY = lookAim.y * lookAmount
    // Turning to look at something: body and head share the turn, which stops short of a side view so his
    // face stays visible.
    let bodyYaw = pose.rootRotY + lookX * 0.5
    let headYaw = pose.headRotY + lookX * 0.34
    const turn = Math.abs(bodyYaw + headYaw)
    if (turn > YAW_LIMIT) {
      bodyYaw *= YAW_LIMIT / turn
      headYaw *= YAW_LIMIT / turn
    }
    root.rotation.set(pose.rootLean, bodyYaw, pose.rootRotZ)
    // Positive X rotation nods the face down, so a point above Biggie tips the head back.
    parts.head.rotation.set(pose.headRotX - lookY * 0.24, headYaw, pose.headRotZ)

    poseArm(parts.rightArm, pose.rightUpperX, pose.rightUpperY, pose.rightUpperZ, pose.rightForeX, pose.rightForeY, pose.rightForeZ)
    parts.rightArm.wrist.rotation.set(pose.rightWristX, 0, pose.rightWristZ)
    for (const finger of parts.rightArm.fingers) {
      const curl = finger.isIndex ? pose.rightCurl * (1 - pose.rightPoint * 0.92) : pose.rightCurl
      finger.group.rotation.x = -curl * 1.18
    }
    parts.rightArm.thumb.rotation.x = -0.2 - pose.rightCurl * (1 - pose.rightPoint * 0.5) * 0.58

    poseArm(parts.leftArm, pose.leftUpperX, pose.leftUpperY, pose.leftUpperZ, pose.leftForeX, pose.leftForeY, pose.leftForeZ)
    parts.leftArm.wrist.rotation.set(pose.leftWristX, 0, pose.leftWristZ)
    for (const finger of parts.leftArm.fingers) {
      // Pointing keeps the index finger extended while the other fingers curl.
      const curl = finger.isIndex ? pose.leftCurl * (1 - pose.leftPoint * 0.92) : pose.leftCurl
      finger.group.rotation.x = -curl * 1.22
    }
    parts.leftArm.thumb.rotation.x = -0.18 - pose.leftCurl * (1 - pose.leftPoint * 0.5) * 0.55

    legDir.set(pose.rightLegX, pose.rightLegY, pose.rightLegZ).normalize()
    parts.rightLeg.hip.quaternion.setFromUnitVectors(DOWN, legDir)
    parts.rightLeg.knee.rotation.x = pose.rightKnee
    parts.rightLeg.foot.rotation.x = pose.rightFoot
    legDir.set(pose.leftLegX, pose.leftLegY, pose.leftLegZ).normalize()
    parts.leftLeg.hip.quaternion.setFromUnitVectors(DOWN, legDir)
    parts.leftLeg.knee.rotation.x = pose.leftKnee
    parts.leftLeg.foot.rotation.x = pose.leftFoot

    // The tablet rides with the right palm, or is put away when that hand is busy.
    root.updateMatrixWorld(true)
    const tabletScale = clamp(pose.tabletShow, 0, 1)
    parts.tablet.visible = tabletScale > 0.04
    if (parts.tablet.visible) {
      tabletAnchor.set(0, -0.15, 0.124).applyMatrix4(parts.rightArm.wrist.matrixWorld)
      robot.worldToLocal(tabletAnchor)
      parts.tablet.position.copy(tabletAnchor)
      parts.tablet.rotation.set(-0.12 + pose.tabletTilt * 0.55, 0.07, 0.03 + pose.rightWristZ)
      parts.tablet.scale.setScalar(tabletScale)
    }

    // The lights on him are steady; they brighten a little while he speaks or points.
    parts.glowMat.emissiveIntensity = 1.1 + pose.earGlow * 2.1
    parts.trimGlow.emissiveIntensity = 0.95 + pose.earGlow * 0.4
    parts.tabletLedMat.emissiveIntensity = 1.15 + pose.earGlow * 0.55
    if (parts.platformGlow) parts.platformGlow.emissiveIntensity = 0.95 + pose.earGlow * 0.45
    if (parts.underGlowMat) parts.underGlowMat.opacity = 0.16 + pose.earGlow * 0.1
    for (const ring of parts.earRings) ring.scale.setScalar(1 + pose.earGlow * 0.04)

    parts.cape.rotation.set(0.2 + pose.earGlow * 0.02, 0.16, -0.03)
    shadow.position.x = pose.rootX

    paintFace(blinkAmount, forceFace)
  }
  applyPose(1, true)

  // ---------- The drawing loop ----------
  const canDraw = () => ready && !disposed && !paused && onScreen && !document.hidden

  const schedule = () => {
    if (raf !== 0 || !pending || !canDraw()) return
    lastFrame = 0
    raf = requestAnimationFrame(frame)
  }
  /** Something changed: draw until Biggie is still again. */
  const wake = () => {
    pending = true
    schedule()
  }
  const stop = () => {
    if (raf !== 0) cancelAnimationFrame(raf)
    raf = 0
  }

  function frame(now: number) {
    raf = 0
    if (!canDraw()) return
    if (lastFrame !== 0 && now - lastFrame < MIN_FRAME_MS) {
      raf = requestAnimationFrame(frame)
      return
    }
    const dt = lastFrame === 0 ? 1 / 60 : Math.min((now - lastFrame) / 1000, 0.05)
    lastFrame = now
    elapsed += dt

    // While he speaks his hand and mouth keep moving; everything else comes to rest.
    let moving = mood === 'talk'

    const target = targetPose(mood, elapsed - moodChangedAt, pointSide)
    const blend = 1 - Math.exp(-dt * 9)
    for (const poseKey of POSE_KEYS) {
      const gap = target[poseKey] - pose[poseKey]
      if (Math.abs(gap) < POSE_EPSILON) {
        pose[poseKey] = target[poseKey]
      } else {
        pose[poseKey] += gap * blend
        moving = true
      }
    }

    const ease = 1 - Math.exp(-dt * 5.5)
    const lookTarget = looking ? 1 : 0
    if (Math.abs(lookTarget - lookAmount) < LOOK_EPSILON) {
      lookAmount = lookTarget
    } else {
      lookAmount += (lookTarget - lookAmount) * ease
      moving = true
    }
    if (looking) {
      // A second tap somewhere else swings the look across; it does not jump.
      for (const axis of ['x', 'y'] as const) {
        const gap = lookGoal[axis] - lookAim[axis]
        if (Math.abs(gap) < LOOK_EPSILON) {
          lookAim[axis] = lookGoal[axis]
        } else {
          lookAim[axis] += gap * ease
          moving = true
        }
      }
    }

    if (elapsed >= blinkAt) {
      blinkUntil = elapsed + 0.13
      blinkAt = mood === 'talk' ? elapsed + 2.6 + Math.random() * 2.4 : Infinity
    }
    const blinking = elapsed < blinkUntil
    if (blinking || blinkAt !== Infinity) moving = true

    applyPose(blinking ? 0 : 1, false)
    if (!parts.faceRig.settled()) moving = true
    // The last frame before the loop stops shows the face exactly as it ends up.
    else if (!moving) paintFace(1, true)

    renderer.render(scene, camera)
    pending = moving
    if (!presented) {
      presented = true
      options.onReady?.()
    }
    if (pending && !disposed) raf = requestAnimationFrame(frame)
  }

  const onVisibility = () => {
    if (document.hidden) stop()
    else schedule()
  }
  document.addEventListener('visibilitychange', onVisibility)

  const visibilityObserver = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1]?.isIntersecting ?? true
    if (onScreen) schedule()
    else stop()
  }, { threshold: 0.01 })
  visibilityObserver.observe(host)

  let sizedWidth = 0
  let sizedHeight = 0
  let sizedRatio = 0
  const resize = () => {
    if (disposed) return
    const width = Math.max(1, host.clientWidth)
    const height = Math.max(1, host.clientHeight)
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO)
    if (width === sizedWidth && height === sizedHeight && ratio === sizedRatio) return
    sizedWidth = width
    sizedHeight = height
    sizedRatio = ratio
    renderer.setPixelRatio(ratio)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    // Resizing empties the canvas, so draw again in the same turn where that is allowed.
    if (presented && canDraw()) renderer.render(scene, camera)
    else wake()
  }
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(host)
  window.addEventListener('resize', resize)
  resize()

  const onContextLost = (event: Event) => {
    event.preventDefault()
    if (disposed) return
    stop()
    options.onLost?.()
  }
  canvas.addEventListener('webglcontextlost', onContextLost)

  // Compile every shader before the first frame (in parallel where the GPU driver allows), and wait for
  // the prints, so the page never stalls and the first frame Biggie shows is already the finished model.
  const start = () => {
    if (disposed) return
    ready = true
    schedule()
  }
  Promise.all([renderer.compileAsync(scene, camera), prints.ready]).then(start, start)

  return {
    canvas,
    setMood(next) {
      if (next === mood) return
      mood = next
      moodChangedAt = elapsed
      blinkAt = elapsed + 0.4
      wake()
    },
    setFocus(point) {
      if (!point) {
        if (!looking) return
        looking = false
        blinkAt = elapsed + 0.3
        wake()
        return
      }
      const rect = host.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      lookGoal.x = clamp((point.x - (rect.left + rect.width / 2)) / Math.max(300, rect.width * 2.4), -1, 1)
      lookGoal.y = clamp(-(point.y - (rect.top + rect.height * 0.3)) / Math.max(260, rect.height * 1.7), -1, 1)
      if (lookAmount < 0.02) {
        lookAim.x = lookGoal.x
        lookAim.y = lookGoal.y
      }
      if (!looking) blinkAt = elapsed + 0.4
      looking = true
      wake()
    },
    setPointSide(next) {
      if (next === pointSide) return
      pointSide = next
      wake()
    },
    setPaused(next) {
      if (next === paused) return
      paused = next
      if (paused) stop()
      else schedule()
    },
    isDrawing: () => raf !== 0,
    dispose() {
      if (disposed) return
      disposed = true
      stop()
      resizeObserver.disconnect()
      visibilityObserver.disconnect()
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', onVisibility)
      canvas.removeEventListener('webglcontextlost', onContextLost)
      disposeScene(scene)
      envTarget?.dispose()
      renderer.dispose()
      // Hand the 3D context back now instead of waiting for the browser to collect it.
      context.getExtension('WEBGL_lose_context')?.loseContext()
      canvas.remove()
    },
  }
}
