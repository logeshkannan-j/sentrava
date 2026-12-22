/**
 * The names of Biggie's colours. The values are in `biggie-face.ts` (`BIGGIE_PALETTE`) and match the SENTRAVA
 * reference artwork: a glossy yellow hard hat with the black SENTRAVA mark, a pearl-white body with black
 * joints and sleeves, a black visor with blue LED eyes, a hi-vis yellow vest with reflective bands, white
 * safety boots trimmed with yellow light, a yellow cape and a black display platform ringed in yellow.
 */
export interface BiggiePalette {
  /** Torso, limbs and boots. */
  suit: number
  /** Head shell and gloves. */
  shell: number
  /** Hard hat and yellow trim. */
  gold: number
  vest: number
  /** Ball joints, collar and belt. */
  joint: number
  /** Upper-arm sleeves. */
  sleeve: number
  black: number
  boot: number
  /** Visor glass. */
  screen: number
  /** Glowing accents: headphone rings, boot and cuff trim, the platform ring. */
  led: number
  ledLight: number
  cape: number
  capeLining: number
  /** The tablet's frame. */
  tabletRim: number
  /** The display platform's body. */
  platformBase: number
  /** Studio lighting. */
  lightSky: number
  lightGround: number
  lightKey: number
  lightFill: number
  lightRim: number
  lightRimWarm: number
  lightAmbient: number
}
