import { ChevronDown, Download } from 'lucide-react'
import { Button } from '../ui/primitives'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/menu'

export type ExportKind = 'csv' | 'excel'

/** One "Export" button that opens the file formats, in place of a button per format. */
export function ExportMenu({ onExport, disabled = false }: { onExport: (kind: ExportKind) => void; disabled?: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" icon={<Download size={16} />} disabled={disabled} className="print:hidden">
          Export
          <ChevronDown size={15} className="-mr-1 text-ink-3" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[11rem]">
        <DropdownMenuItem onSelect={() => onExport('csv')}>CSV file</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onExport('excel')}>Excel file</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
