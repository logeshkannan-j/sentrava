import { useState } from 'react'
import { useApp } from '../../lib/app-context'
import { BrandLockup } from '../brand/Logo'
import { Button } from '../ui/primitives'

/**
 * "Hide screen": covers the app so people nearby cannot read it. It is not a lock: there is no password and
 * the person stays signed in. A plain white page with one way back.
 */
export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const { context, logout } = useApp()
  const [leaving, setLeaving] = useState(false)
  const displayName = context?.name ?? context?.user?.name ?? 'Local admin'
  const signedIn = context?.authMode === 'session'

  const signOut = () => {
    setLeaving(true)
    void logout().finally(() => setLeaving(false))
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="lock-title" aria-describedby="lock-note" className="fixed inset-0 z-[300] overflow-y-auto bg-canvas text-ink">
      <div className="mx-auto flex min-h-full w-full max-w-[23.75rem] flex-col justify-center px-5 py-10">
        <BrandLockup size={34} />

        <h1 id="lock-title" className="mt-10 font-display text-h2 font-bold leading-tight text-ink">Screen hidden</h1>
        <p id="lock-note" className="mt-2 text-ui leading-relaxed text-ink-2">
          {signedIn ? <>You are still signed in as <span className="font-semibold text-ink">{displayName}</span>. Nothing has been lost.</> : 'Nothing has been lost. Your records and unfinished forms are as you left them.'}
        </p>

        <Button variant="primary" size="lg" className="mt-7 w-full" onClick={onUnlock} autoFocus>Show my screen</Button>
        {signedIn && <Button variant="secondary" size="lg" className="mt-2.5 w-full" onClick={signOut} loading={leaving}>Sign out</Button>}

        <p className="mt-6 text-label leading-relaxed text-ink-3">
          This only hides the screen. {signedIn ? 'On a shared computer or phone, sign out instead.' : 'Anyone using this computer can show it again.'}
        </p>
      </div>
    </div>
  )
}
