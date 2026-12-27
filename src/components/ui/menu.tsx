import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { MoreHorizontal } from 'lucide-react'
import type { ComponentPropsWithoutRef, ElementRef, ReactNode } from 'react'
import { forwardRef } from 'react'
import { cn } from '../../lib/utils'
import { IconButton } from './primitives'

export const DropdownMenu = DropdownMenuPrimitive.Root
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger

export const DropdownMenuContent = forwardRef<ElementRef<typeof DropdownMenuPrimitive.Content>, ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content>>(function DropdownMenuContent(
  { className, sideOffset = 6, align = 'end', ...props }, ref,
) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        ref={ref}
        align={align}
        sideOffset={sideOffset}
        className={cn('z-[120] min-w-[220px] overflow-hidden rounded-xl border border-line bg-surface p-1.5 text-ink shadow-pop data-[state=open]:animate-scale-in', className)}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  )
})

export const DropdownMenuItem = forwardRef<ElementRef<typeof DropdownMenuPrimitive.Item>, ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item> & { inset?: boolean }>(function DropdownMenuItem(
  { className, inset, ...props }, ref,
) {
  return (
    <DropdownMenuPrimitive.Item
      ref={ref}
      className={cn('relative flex min-h-10 cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 py-2 text-ui font-medium text-ink outline-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-surface-3', inset && 'pl-9', className)}
      {...props}
    />
  )
})

export const DropdownMenuLabel = forwardRef<ElementRef<typeof DropdownMenuPrimitive.Label>, ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Label>>(function DropdownMenuLabel({ className, ...props }, ref) {
  return <DropdownMenuPrimitive.Label ref={ref} className={cn('px-2.5 pb-1.5 pt-2 text-meta font-semibold text-ink-3', className)} {...props} />
})

export const DropdownMenuSeparator = forwardRef<ElementRef<typeof DropdownMenuPrimitive.Separator>, ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Separator>>(function DropdownMenuSeparator({ className, ...props }, ref) {
  return <DropdownMenuPrimitive.Separator ref={ref} className={cn('my-1 h-px bg-line-soft', className)} {...props} />
})

export const DropdownMenuCheckboxItem = forwardRef<ElementRef<typeof DropdownMenuPrimitive.CheckboxItem>, ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.CheckboxItem>>(function DropdownMenuCheckboxItem({ className, children, ...props }, ref) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      ref={ref}
      className={cn('group relative flex min-h-10 cursor-pointer select-none items-center gap-2.5 rounded-md py-2 pl-9 pr-2.5 text-ui font-medium text-ink outline-none transition-colors data-[highlighted]:bg-surface-3', className)}
      {...props}
    >
      <span className="absolute left-2.5 grid size-4.5 place-items-center rounded-[5px] border border-line-strong bg-input text-on-action group-data-[state=checked]:border-action group-data-[state=checked]:bg-action">
        <DropdownMenuPrimitive.ItemIndicator>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2.5 6.2 5 8.5l4.5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  )
})

/**
 * The overflow menu: everything a page header or a row offers that is not needed every time. One per header
 * or row, last in line. Fill it with DropdownMenuItem, DropdownMenuLabel and DropdownMenuSeparator.
 */
export function MoreMenu({ label = 'More actions', icon, align = 'end', className, contentClassName, children }: {
  label?: string
  icon?: ReactNode
  align?: 'start' | 'center' | 'end'
  className?: string
  contentClassName?: string
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={label} className={cn('print:hidden', className)}>{icon ?? <MoreHorizontal size={18} />}</IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className={contentClassName}>{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}
