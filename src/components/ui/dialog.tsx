import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ComponentPropsWithoutRef, ElementRef, HTMLAttributes } from 'react'
import { forwardRef } from 'react'
import { cn } from '../../lib/utils'

export const Dialog = DialogPrimitive.Root
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogClose = DialogPrimitive.Close

const overlayClass = 'fixed inset-0 z-[80] bg-[#04070d]/70 backdrop-blur-[3px] data-[state=open]:animate-fade-in'

type Variant = 'center' | 'wide' | 'xl' | 'sheet' | 'full' | 'palette'

const variantClass: Record<Variant, string> = {
  center: 'fixed left-1/2 top-1/2 z-[90] w-[calc(100vw-1.5rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-line bg-surface shadow-pop data-[state=open]:animate-scale-in',
  wide: 'fixed left-1/2 top-1/2 z-[90] w-[calc(100vw-1.5rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-line bg-surface shadow-pop data-[state=open]:animate-scale-in',
  xl: 'fixed left-1/2 top-1/2 z-[90] w-[calc(100vw-1.5rem)] max-w-4xl -translate-x-1/2 -translate-y-1/2 max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-line bg-surface shadow-pop data-[state=open]:animate-scale-in',
  sheet: 'fixed right-0 top-0 z-[90] h-dvh w-full max-w-[540px] overflow-y-auto border-l border-line bg-surface shadow-pop data-[state=open]:animate-slide-in',
  full: 'fixed inset-0 z-[90] h-dvh w-full overflow-y-auto bg-canvas data-[state=open]:animate-fade-in sm:inset-3 sm:h-[calc(100dvh-1.5rem)] sm:rounded-2xl sm:border sm:border-line sm:shadow-pop',
  palette: 'fixed left-1/2 top-[10vh] z-[90] w-[calc(100vw-1.5rem)] max-w-2xl -translate-x-1/2 overflow-hidden rounded-2xl border border-line bg-surface shadow-pop data-[state=open]:animate-scale-in',
}

export interface DialogContentProps extends ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  variant?: Variant
  hideClose?: boolean
  overlayClassName?: string
}

export const DialogContent = forwardRef<ElementRef<typeof DialogPrimitive.Content>, DialogContentProps>(function DialogContent(
  { className, children, variant = 'center', hideClose = false, overlayClassName, ...props }, ref,
) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={cn(overlayClass, overlayClassName)} />
      <DialogPrimitive.Content ref={ref} className={cn('outline-none', variantClass[variant], className)} {...props}>
        {children}
        {!hideClose && (
          <DialogPrimitive.Close className="absolute right-3.5 top-3.5 z-10 inline-grid size-8 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink focus-visible:outline-2 focus-visible:outline-gold" aria-label="Close dialog">
            <X size={16} />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
})

export function DialogHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col gap-1.5 border-b border-line-soft px-5 py-4 pr-12 sm:pl-6 sm:pr-12', className)} {...props} />
}

export const DialogTitle = forwardRef<ElementRef<typeof DialogPrimitive.Title>, ComponentPropsWithoutRef<typeof DialogPrimitive.Title>>(function DialogTitle({ className, ...props }, ref) {
  return <DialogPrimitive.Title ref={ref} className={cn('font-display text-[17px] font-semibold tracking-[-0.02em] text-ink', className)} {...props} />
})

export const DialogDescription = forwardRef<ElementRef<typeof DialogPrimitive.Description>, ComponentPropsWithoutRef<typeof DialogPrimitive.Description>>(function DialogDescription({ className, ...props }, ref) {
  return <DialogPrimitive.Description ref={ref} className={cn('text-xs leading-relaxed text-ink-2', className)} {...props} />
})

export function DialogBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-5 py-5 sm:px-6', className)} {...props} />
}

export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-wrap items-center justify-end gap-2 border-t border-line-soft bg-surface-2/60 px-5 py-3.5 sm:px-6', className)} {...props} />
}
