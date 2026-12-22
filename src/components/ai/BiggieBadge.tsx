import { cn } from '../../lib/utils'
import bustPicture from './biggie-bust.webp'
import stagePicture from './biggie-stage.webp'

/** `bust`: the hard hat, face and shoulders, for small slots. `stage`: the whole robot standing. */
export type BiggieStillView = 'bust' | 'stage'

/**
 * The still picture of Biggie: the chat's avatar, the phone button, and what the corner companion shows on
 * devices that should not draw 3D (and until the 3D model has drawn its first frame). The two pictures were
 * rendered from the 3D model in `biggie-scene.ts` on a clear background; render them again if the model
 * changes. A picture costs nothing to show.
 */
export function BiggieBadge({ size = 36, view = 'bust', width, height, fill = false, className, label }: {
  size?: number
  view?: BiggieStillView
  /** For slots that are not square (the standing figure). */
  width?: number
  height?: number
  /** Fill the parent (which must be positioned) instead of taking a size. */
  fill?: boolean
  className?: string
  /** Read out to screen readers. Leave it out where the words beside the picture already say "Biggie". */
  label?: string
}) {
  const w = width ?? size
  const h = height ?? (view === 'stage' && width === undefined ? Math.round(size * 1.25) : size)
  return (
    <img
      src={view === 'stage' ? stagePicture : bustPicture}
      alt={label ?? ''}
      aria-hidden={label ? undefined : true}
      width={fill ? undefined : w}
      height={fill ? undefined : h}
      draggable={false}
      decoding="async"
      data-view={view}
      className={cn('pointer-events-none shrink-0 select-none object-contain', fill && 'absolute inset-0 h-full w-full', className)}
      style={fill ? undefined : { width: w, height: h }}
    />
  )
}
