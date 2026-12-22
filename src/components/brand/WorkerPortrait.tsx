import { useState } from 'react'
import { cn, initials } from '../../lib/utils'

const palettes = [
  ['#20324C', '#3E668F', '#8DB9F0'],
  ['#233A36', '#2E7A67', '#B7E4D4'],
  ['#332A47', '#6650A4', '#D9C8FF'],
  ['#403126', '#946135', '#F4D2AE'],
  ['#1F3345', '#2F7494', '#B8E2F2'],
  ['#3B2730', '#8B4A63', '#F3C4D4'],
]

function hashName(name: string) {
  let hash = 0
  for (const char of name) hash = (hash * 33 + char.charCodeAt(0)) % 9973
  return hash
}

export function WorkerPortrait({ name, code = '', photoUrl, className, rounded = 'xl' }: { name: string; code?: string; photoUrl?: string; className?: string; rounded?: 'xl' | 'full' | 'lg' }) {
  const radius = rounded === 'full' ? 'rounded-full' : rounded === 'lg' ? 'rounded-lg' : 'rounded-xl'
  // A photo that cannot be loaded falls back to the initials portrait.
  const [failedUrl, setFailedUrl] = useState('')
  if (photoUrl && photoUrl !== failedUrl) {
    return <img src={photoUrl} alt={`${name} photograph`} className={cn('object-cover', radius, className)} onError={() => setFailedUrl(photoUrl)} draggable={false} />
  }
  const [dark, mid, accent] = palettes[hashName(name || code) % palettes.length]
  const seed = hashName(name + code)
  return (
    <div className={cn('relative overflow-hidden', radius, className)} style={{ background: `linear-gradient(155deg, ${dark} 0%, ${mid} 100%)` }} role="img" aria-label={`${name} portrait`}>
      <svg viewBox="0 0 120 120" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <circle cx={92 + (seed % 12)} cy="12" r="36" fill={accent} opacity="0.12" />
        <circle cx="10" cy="108" r="38" fill="#000" opacity="0.14" />
        <path d="M15 126c3-27 20-42 45-42s42 15 45 42z" fill="#0B111C" opacity="0.72" />
        <path d="M22 124c3-20 15-33 38-34s35 13 38 34z" fill={accent} opacity="0.2" />
        <path d="M60 85l13 6-13 7-13-7z" fill={accent} opacity="0.55" />
        <circle cx="60" cy="49" r="21" fill="#F1D4BE" />
        <path d="M39 47c0-16 9-25 21-25s21 9 21 25c-3-7-8-11-13-12-8-2-17-2-25 2-2 2-3 5-4 10z" fill={dark} />
        <path d="M39 47c-1 3-1 7 0 10 1-3 2-6 3-8zM81 47c1 3 1 7 0 10-1-3-2-6-3-8z" fill={dark} />
        {seed % 3 !== 0 && <path d="M49 58c3 3 7 4.5 11 4.5s8-1.5 11-4.5" stroke={accent} strokeWidth="1.6" strokeLinecap="round" fill="none" opacity="0.85" />}
        <path d="M48 42c3-2 6-2 9-1M63 41c3-1 6-1 9 1" stroke={dark} strokeWidth="2.6" strokeLinecap="round" opacity="0.8" />
      </svg>
      <span className="absolute bottom-1 right-1.5 rounded-md bg-black/35 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white/85 backdrop-blur-sm">{initials(name || code)}</span>
    </div>
  )
}
