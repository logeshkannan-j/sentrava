import type { BiggieMood } from './biggie-mood'

/**
 * Full-body pose for Biggie. Limbs are posed with explicit upper-limb and forearm directions in robot space
 * (+X = Biggie's left / viewer's right, +Y up, +Z toward the viewer), so the ball-jointed shoulders,
 * elbows, hips and knees hit readable gestures.
 *
 * Biggie is a professional assistant: he stands at rest, speaks a suggestion with a small hand gesture, or
 * points at the part of the page a suggestion is about. There are no other moves.
 */
export interface Pose {
  rootY: number
  rootX: number
  rootRotY: number
  rootRotZ: number
  rootLean: number
  headRotX: number
  headRotY: number
  headRotZ: number
  leftUpperX: number
  leftUpperY: number
  leftUpperZ: number
  leftForeX: number
  leftForeY: number
  leftForeZ: number
  leftWristZ: number
  leftWristX: number
  leftCurl: number
  leftPoint: number
  rightUpperX: number
  rightUpperY: number
  rightUpperZ: number
  rightForeX: number
  rightForeY: number
  rightForeZ: number
  rightWristZ: number
  rightWristX: number
  rightCurl: number
  rightPoint: number
  leftLegX: number
  leftLegY: number
  leftLegZ: number
  leftKnee: number
  leftFoot: number
  rightLegX: number
  rightLegY: number
  rightLegZ: number
  rightKnee: number
  rightFoot: number
  eyeLookX: number
  eyeLookY: number
  /** Brightness of the headphone rings and the glowing trim, 0..1. */
  earGlow: number
  tabletTilt: number
  /** 1 = tablet in the right hand, 0 = stowed so both hands are free. */
  tabletShow: number
}

/**
 * The resting stance, and the pose of the still picture: facing the viewer, the left hand presenting
 * forward with the index finger half raised, the right hand cradling the tablet.
 */
export const BASE_POSE: Pose = {
  rootY: 0, rootX: 0, rootRotY: 0, rootRotZ: 0, rootLean: 0,
  headRotX: 0, headRotY: 0, headRotZ: 0,
  leftUpperX: 0.6, leftUpperY: -0.6, leftUpperZ: 0.32,
  leftForeX: 0.56, leftForeY: 0.12, leftForeZ: 0.72,
  leftWristZ: 0, leftWristX: 0, leftCurl: 0.3, leftPoint: 0.55,
  rightUpperX: -0.22, rightUpperY: -0.86, rightUpperZ: 0.46,
  rightForeX: 0.28, rightForeY: 0.05, rightForeZ: 0.96,
  rightWristZ: 0, rightWristX: 0, rightCurl: 1.02, rightPoint: 0,
  leftLegX: 0.09, leftLegY: -1, leftLegZ: 0.01, leftKnee: 0.04, leftFoot: 0,
  rightLegX: -0.09, rightLegY: -1, rightLegZ: 0.01, rightKnee: 0.04, rightFoot: 0,
  eyeLookX: 0, eyeLookY: 0, earGlow: 0.4, tabletTilt: 0, tabletShow: 1,
}

export const POSE_KEYS = Object.keys(BASE_POSE) as (keyof Pose)[]

const smooth = (value: number) => {
  const x = Math.min(1, Math.max(0, value))
  return x * x * (3 - 2 * x)
}

type Vec = [number, number, number]

/** Pose both arms symmetrically: vectors are given for the left arm and mirrored for the right. */
function mirrorArms(pose: Pose, upper: Vec, fore: Vec, curl: number) {
  ;[pose.leftUpperX, pose.leftUpperY, pose.leftUpperZ] = upper
  ;[pose.leftForeX, pose.leftForeY, pose.leftForeZ] = fore
  pose.rightUpperX = -upper[0]
  pose.rightUpperY = upper[1]
  pose.rightUpperZ = upper[2]
  pose.rightForeX = -fore[0]
  pose.rightForeY = fore[1]
  pose.rightForeZ = fore[2]
  pose.leftCurl = curl
  pose.rightCurl = curl
  pose.leftPoint = 0
  pose.rightPoint = 0
  pose.leftWristZ = 0
  pose.rightWristZ = 0
  pose.tabletShow = 0
}

function setLeftArm(pose: Pose, upper: Vec, fore: Vec, curl: number, point = 0) {
  ;[pose.leftUpperX, pose.leftUpperY, pose.leftUpperZ] = upper
  ;[pose.leftForeX, pose.leftForeY, pose.leftForeZ] = fore
  pose.leftCurl = curl
  pose.leftPoint = point
}

function setRightArm(pose: Pose, upper: Vec, fore: Vec, curl: number, point = 0) {
  ;[pose.rightUpperX, pose.rightUpperY, pose.rightUpperZ] = upper
  ;[pose.rightForeX, pose.rightForeY, pose.rightForeZ] = fore
  pose.rightCurl = curl
  pose.rightPoint = point
}

/**
 * Target pose for what Biggie is doing, `since` seconds after it started. `dir` is the side of the screen
 * he points to (+1 the viewer's right, −1 the viewer's left). At rest the pose does not change with time,
 * so the drawing loop can stop.
 */
export function targetPose(mood: BiggieMood, since: number, dir: 1 | -1 = 1): Pose {
  const pose: Pose = { ...BASE_POSE }

  switch (mood) {
    case 'talk': {
      // A small open-hand gesture and a slight nod while the words come out.
      const beat = since * 3.1
      setLeftArm(pose, [0.56, -0.5, 0.32], [0.34 + Math.sin(beat) * 0.2, 0.2 + Math.sin(beat * 0.9 + 0.6) * 0.14, 0.8], 0.1 + Math.sin(beat * 0.7) * 0.05)
      pose.leftWristZ = Math.sin(beat + 0.8) * 0.2
      pose.leftWristX = Math.sin(beat * 1.3) * 0.1
      pose.headRotX = Math.sin(since * 6.2) * 0.03 + 0.01
      pose.headRotZ = Math.sin(since * 2.7) * 0.035
      pose.headRotY = Math.sin(since * 1.8) * 0.05
      pose.rootRotY = Math.sin(since * 1.9) * 0.035
      pose.rootY = Math.sin(since * 3.2) * 0.008
      pose.rootRotZ = Math.sin(since * 1.6) * 0.014
      pose.rightUpperY = -0.86 + Math.sin(since * 2.6) * 0.02
      pose.rightForeY = 0.05 + Math.sin(since * 2.6) * 0.025
      pose.tabletTilt = Math.sin(since * 3.2) * 0.03
      pose.earGlow = 0.6 + Math.abs(Math.sin(since * 7.5)) * 0.25
      pose.eyeLookX = 0.06
      break
    }

    case 'point': {
      // Point at what Biggie is talking about: to the viewer's left with the right hand (the tablet goes
      // away), or to the viewer's right with the left hand (the tablet stays in the right hand).
      const up = smooth(since / 0.3)
      if (dir < 0) {
        mirrorArms(pose, [0.78, -0.55, -0.05], [-0.75, -0.42, 0.18], 1)
        setRightArm(pose, [-0.9, -0.4 + up * 0.65, 0.35], [-0.92, 0.05 + up * 0.3, 0.3], 0.95, 1)
      } else {
        setLeftArm(pose, [0.9, -0.4 + up * 0.65, 0.35], [0.92, 0.05 + up * 0.3, 0.3], 0.95, 1)
        pose.leftWristZ = 0
      }
      pose.headRotY = 0.3 * dir
      pose.headRotX = -0.06
      pose.rootRotY = 0.12 * dir
      pose.eyeLookX = 0.7 * dir
      pose.eyeLookY = -0.3
      pose.earGlow = 0.8
      break
    }

    default:
      break
  }

  return pose
}
