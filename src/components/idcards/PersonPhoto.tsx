// Show and change the photo of a worker or staff member.
import { Camera, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useApp } from '../../lib/app-context'
import { canChangeWorkerPhotos, deletePhoto, uploadPhoto, usePersonPhoto, usePhotoIndex, useRefreshIdCardData, type PersonType, type PhotoIndex } from '../../lib/id-cards'
import { cn } from '../../lib/utils'
import { WorkerPortrait } from '../brand/WorkerPortrait'
import { Button, SignMark } from '../ui/primitives'
import { Avatar } from '../ui/states'
import { useToast } from '../ui/toast'
import { PhotoCaptureDialog } from './PhotoCapture'

export function PersonPhoto({ type, id, name, code, index, className, rounded = 'xl' }: {
  type: PersonType; id: string; name: string; code?: string; index: PhotoIndex | undefined; className?: string; rounded?: 'xl' | 'full' | 'lg'
}) {
  const src = usePersonPhoto(type, id, index)
  return <WorkerPortrait name={name} code={code} photoUrl={src} className={className} rounded={rounded} />
}

/** Photo for lists (staff directory); initials when there is no photo. Same name-tag square as Avatar. */
export function PersonAvatar({ type, id, name, index, size = 'md', className }: {
  type: PersonType; id: string; name: string; index: PhotoIndex | undefined; size?: 'sm' | 'md' | 'lg'; className?: string
}) {
  const src = usePersonPhoto(type, id, index)
  const [failed, setFailed] = useState('')
  const sizes = { sm: 'size-8', md: 'size-10', lg: 'size-12' }
  if (src && src !== failed) {
    return <img src={src} alt={`${name} photograph`} onError={() => setFailed(src)} className={cn('shrink-0 rounded-lg border border-line object-cover', sizes[size], className)} draggable={false} />
  }
  return <Avatar name={name} size={size} className={className} />
}

/**
 * The stored photo of someone on record, with "Add photo" / "Change photo" and "Remove" for people who may change
 * it. The picture speaks for itself; words appear only while there is none.
 */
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
    toast.success('Photo saved')
  }
  const remove = async () => {
    setRemoving(true)
    try {
      await deletePhoto(type, id, projectId)
      refresh()
      toast.success('Photo removed')
    } catch (error) {
      toast.error('The photo was not removed', (error as Error).message)
    } finally {
      setRemoving(false)
    }
  }

  return (
    <div className={cn(layout === 'row' ? 'flex items-center gap-3.5' : 'flex flex-col items-center gap-3 text-center', className)}>
      <PersonPhoto type={type} id={id} name={name} code={code} index={index} className={cn('aspect-[4/5] shrink-0 border border-line', layout === 'row' ? 'w-[76px]' : 'w-[132px]')} rounded="lg" />
      {(canEdit || !hasPhoto) && (
        <div className={cn('min-w-0 space-y-2', layout === 'row' ? 'flex-1' : 'w-full')}>
          {!hasPhoto && (
            <div className={cn('flex items-center gap-1.5 text-ui font-semibold text-ink', layout === 'stack' && 'justify-center')}>
              <SignMark tone="warning" size={10} />
              No photo yet
            </div>
          )}
          {canEdit && (
            <div className={cn('flex flex-wrap gap-2', layout === 'stack' && 'justify-center')}>
              <Button size="md" variant="secondary" icon={<Camera size={15} />} onClick={() => setOpen(true)}>{hasPhoto ? 'Change photo' : 'Add photo'}</Button>
              {hasPhoto && <Button size="md" variant="ghost" icon={<Trash2 size={15} />} loading={removing} onClick={() => { void remove() }}>Remove</Button>}
            </div>
          )}
        </div>
      )}
      {canEdit && <PhotoCaptureDialog open={open} onOpenChange={setOpen} personName={name} onConfirm={save} confirmLabel="Save photo" />}
    </div>
  )
}

/**
 * A photo for someone who is not on record yet (a worker being registered, a person being added): it is kept in
 * the form as a JPEG data address until the form is saved. `column-from-sm` puts the buttons under the picture on
 * wider screens and keeps one compact row on a phone.
 */
export function PhotoField({ value, onChange, name, layout = 'row', className }: {
  value: string
  onChange: (dataUrl: string) => void
  /** Whose photo this is, for the picture's label and the dialog's title. */
  name?: string
  layout?: 'row' | 'column-from-sm'
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const column = layout === 'column-from-sm'
  return (
    <div className={cn('flex items-center gap-3.5', column && 'sm:flex-col sm:items-stretch sm:gap-2', className)}>
      <WorkerPortrait name={name || 'New person'} photoUrl={value || undefined} className={cn('aspect-[4/5] w-[76px] shrink-0 border border-line', column && 'sm:w-full')} rounded="lg" />
      <div className={cn('flex min-w-0 flex-wrap gap-2', column && 'sm:flex-col sm:flex-nowrap')}>
        <Button size="md" variant="secondary" icon={<Camera size={15} />} onClick={() => setOpen(true)}>{value ? 'Change photo' : 'Add photo'}</Button>
        {value && <Button size="md" variant="ghost" icon={<Trash2 size={15} />} onClick={() => onChange('')}>Remove</Button>}
      </div>
      <PhotoCaptureDialog open={open} onOpenChange={setOpen} personName={name || undefined} onConfirm={onChange} />
    </div>
  )
}

/** Photo section for a worker record (record detail sheet). */
export function WorkerPhotoSection({ workerId, name, code, projectId }: { workerId: string; name: string; code: string; projectId: string }) {
  const { context } = useApp()
  const { data: index } = usePhotoIndex()
  return (
    <div>
      <div className="mb-2 text-label font-semibold text-ink-2">ID card photo</div>
      <div className="rounded-xl bg-surface-2 p-3">
        <PersonPhotoPanel type="worker" id={workerId} name={name} code={code} index={index} canEdit={canChangeWorkerPhotos(context)} projectId={projectId} />
      </div>
    </div>
  )
}
