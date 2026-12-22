// Show and change the stored photo of a worker or staff member.
import { Camera, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useApp } from '../../lib/app-context'
import { canChangeWorkerPhotos, deletePhoto, uploadPhoto, usePersonPhoto, usePhotoIndex, useRefreshIdCardData, type PersonType, type PhotoIndex } from '../../lib/id-cards'
import { cn, initials } from '../../lib/utils'
import { WorkerPortrait } from '../brand/WorkerPortrait'
import { Button } from '../ui/primitives'
import { useToast } from '../ui/toast'
import { PhotoCaptureDialog } from './PhotoCapture'

export function PersonPhoto({ type, id, name, code, index, className, rounded = 'xl' }: {
  type: PersonType; id: string; name: string; code?: string; index: PhotoIndex | undefined; className?: string; rounded?: 'xl' | 'full' | 'lg'
}) {
  const src = usePersonPhoto(type, id, index)
  return <WorkerPortrait name={name} code={code} photoUrl={src} className={className} rounded={rounded} />
}

/** Round photo for lists (staff directory); initials when there is no photo. */
export function PersonAvatar({ type, id, name, index, size = 'md', className }: {
  type: PersonType; id: string; name: string; index: PhotoIndex | undefined; size?: 'sm' | 'md' | 'lg'; className?: string
}) {
  const src = usePersonPhoto(type, id, index)
  const [failed, setFailed] = useState('')
  const sizes = { sm: 'size-8 text-[10px]', md: 'size-9 text-[11px]', lg: 'size-12 text-sm' }
  if (src && src !== failed) {
    return <img src={src} alt={`${name} photograph`} onError={() => setFailed(src)} className={cn('shrink-0 rounded-full border border-gold-bright/30 object-cover', sizes[size], className)} draggable={false} />
  }
  return (
    <span className={cn('inline-grid shrink-0 place-items-center rounded-full border border-gold-bright/30 bg-gradient-to-br from-[#25344b] to-[#111a28] font-display font-semibold uppercase tracking-wide text-[#F3D27E]', sizes[size], className)} aria-hidden="true">
      {initials(name)}
    </span>
  )
}

/** Photo with "Take or upload photo" and "Remove" buttons, for edit forms and detail panels. */
export function PersonPhotoPanel({ type, id, name, code, index, canEdit, projectId, className, layout = 'row' }: {
  type: PersonType; id: string; name: string; code?: string; index: PhotoIndex | undefined; canEdit: boolean; projectId?: string; className?: string; layout?: 'row' | 'stack'
}) {
  const toast = useToast()
  const refresh = useRefreshIdCardData()
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState(false)
  const hasPhoto = Boolean(index?.[type]?.[id])

  const save = async (dataUrl: string) => {
    await uploadPhoto(type, id, dataUrl, projectId)
    refresh()
    toast.success('Photo saved', `${name}'s photo is now on the ID card.`)
  }
  const remove = async () => {
    setRemoving(true)
    try {
      await deletePhoto(type, id, projectId)
      refresh()
      toast.success('Photo removed', `${name} now shows initials until a new photo is added.`)
    } catch (error) {
      toast.error('Photo not removed', (error as Error).message)
    } finally {
      setRemoving(false)
    }
  }

  return (
    <div className={cn(layout === 'row' ? 'flex items-center gap-3.5' : 'flex flex-col items-center gap-3 text-center', className)}>
      <PersonPhoto type={type} id={id} name={name} code={code} index={index} className={cn('aspect-[4/5] shrink-0 border border-line', layout === 'row' ? 'w-[76px]' : 'w-[132px]')} />
      <div className={cn('min-w-0', layout === 'row' ? 'flex-1' : 'w-full')}>
        <div className="text-[12.5px] font-bold text-ink">{hasPhoto ? 'Photo on file' : 'No photo yet'}</div>
        <p className="mt-0.5 text-[11.5px] leading-snug text-ink-2">{hasPhoto ? 'Shown on the ID card, the gate screen and the card check.' : canEdit ? 'Add a clear face photo for the ID card and the gate check.' : 'Ask the HR or safety team to add a photo.'}</p>
        {canEdit && (
          <div className={cn('mt-2 flex flex-wrap gap-2', layout === 'stack' && 'justify-center')}>
            <Button size="sm" variant={hasPhoto ? 'secondary' : 'primary'} icon={<Camera size={14} />} onClick={() => setOpen(true)}>{hasPhoto ? 'Change photo' : 'Take or upload photo'}</Button>
            {hasPhoto && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} loading={removing} onClick={() => { void remove() }}>Remove</Button>}
          </div>
        )}
      </div>
      {canEdit && <PhotoCaptureDialog open={open} onOpenChange={setOpen} personName={name} onConfirm={save} confirmLabel="Save photo" />}
    </div>
  )
}

/** Photo section for a worker record (record detail sheet). */
export function WorkerPhotoSection({ workerId, name, code, projectId }: { workerId: string; name: string; code: string; projectId: string }) {
  const { context } = useApp()
  const { data: index } = usePhotoIndex()
  return (
    <div>
      <div className="eyebrow mb-2">ID card photo</div>
      <div className="rounded-xl border border-line-soft bg-surface-2/40 p-3">
        <PersonPhotoPanel type="worker" id={workerId} name={name} code={code} index={index} canEdit={canChangeWorkerPhotos(context)} projectId={projectId} />
      </div>
    </div>
  )
}
