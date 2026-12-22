import { useState } from 'react'
import { useApp } from '../../lib/app-context'
import { roleLabel } from '../../lib/utils'
import { BrandLockup } from '../brand/Logo'
import { Avatar, InlineAlert } from '../ui/states'
import { Button } from '../ui/primitives'

/**
 * "Hide screen": covers the app so people nearby cannot read it. It is not a lock: there is no password and
 * the person stays signed in. One plain card on the concrete page, with one way back.
 */
export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const { context, logout } = useApp()
  const [leaving, setLeaving] = useState(false)
  const displayName = context?.name ?? context?.user?.name ?? 'Local admin'
  const roleText = context?.roleLabel ?? roleLabel(context?.role ?? 'org_admin')
  const departmentText = context?.departmentLabel ?? ''
  const signedIn = context?.authMode === 'session'

  const signOut = () => {
    setLeaving(true)
    void logout().finally(() => setLeaving(false))
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="lock-title" aria-describedby="lock-note" className="fixed inset-0 z-[300] overflow-y-auto bg-canvas text-ink">
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center px-4 py-8">
        <div className="rounded-xl border border-line bg-surface p-6 sm:p-8">
          <BrandLockup size={34} />

          <h1 id="lock-title" className="mt-8 font-display text-h2 font-bold leading-tight text-ink">Screen hidden</h1>
          <p className="mt-2 text-ui leading-relaxed text-ink-2">You are still signed in and nothing has been lost. Your records and unfinished forms are as you left them.</p>

          <div className="mt-6 flex items-center gap-3 rounded-lg border border-line-soft bg-surface-2 p-3">
            <Avatar name={displayName} size="lg" />
            <div className="min-w-0">
              <div className="truncate text-body font-semibold text-ink">{displayName}</div>
              <div className="flex flex-wrap gap-x-3 text-label text-ink-2">
                <span>{roleText}</span>
                {departmentText && <span>{departmentText}</span>}
              </div>
            </div>
          </div>

          <Button variant="primary" size="lg" className="mt-6 w-full" onClick={onUnlock} autoFocus>Show my screen</Button>
          {signedIn && <Button variant="secondary" size="lg" className="mt-2.5 w-full" onClick={signOut} loading={leaving}>Sign out</Button>}

          <div id="lock-note" className="mt-6">
            <InlineAlert tone="info" title="This only hides the screen">
              It does not sign you out or ask for a password. {signedIn ? 'On a shared computer or phone, sign out instead.' : 'Anyone using this computer can show the screen again.'}
            </InlineAlert>
          </div>
        </div>
      </div>
    </div>
  )
}
