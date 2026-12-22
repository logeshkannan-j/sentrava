import { useState, type CSSProperties } from 'react'
import { cn } from '../../lib/utils'

/**
 * A person's photo. Without a photo it shows the plain head-and-shoulders outline used on forms, so a missing
 * photo reads as missing instead of looking like a picture of someone.
 * `style` lets a printed card give the outline fixed colours that do not follow the app's theme.
 */
export function WorkerPortrait({ name, code = '', photoUrl, className, rounded = 'xl', style }: { name: string; code?: string; photoUrl?: string; className?: string; rounded?: 'xl' | 'full' | 'lg'; style?: CSSProperties }) {
  const radius = rounded === 'full' ? 'rounded-full' : rounded === 'lg' ? 'rounded-lg' : 'rounded-xl'
  // A photo that cannot be loaded falls back to the outline.
  const [failedUrl, setFailedUrl] = useState('')
  if (photoUrl && photoUrl !== failedUrl) {
    return <img src={photoUrl} alt={`${name} photograph`} className={cn('object-cover', radius, className)} onError={() => setFailedUrl(photoUrl)} draggable={false} />
  }
  return (
    <div className={cn('relative overflow-hidden bg-surface-3 text-ink-3', radius, className)} style={style} role="img" aria-label={`${name || code || 'Worker'}: no photo yet`}>
      <svg viewBox="0 0 120 150" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMax slice" fill="currentColor" aria-hidden="true">
        <circle cx="60" cy="60" r="25" opacity="0.5" />
        <path d="M10 150c0-31 21-52 50-52s50 21 50 52z" opacity="0.5" />
      </svg>
    </div>
  )
}
