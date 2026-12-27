import type { SignatureSlot } from '../../lib/permit-types'

/** The name of each signing step. The same words are on the button that opens the signing dialog, its title and its button. */
export const SIGN_LABELS: Record<SignatureSlot, string> = {
  request: 'Sign the request',
  check: 'Sign safety check',
  approve: 'Approve and sign',
  extension: 'Extend the permit',
  handback: 'Hand back',
  closure: 'Close the permit',
}
