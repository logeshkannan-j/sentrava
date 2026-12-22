import { useQuery } from '@tanstack/react-query'
import { getRecord } from '../../lib/api'
import { useApp } from '../../lib/app-context'
import { RecordDetailSheet } from '../records/RecordDetailSheet'
import { PermitDocumentDialog } from './PermitDocumentDialog'

const isPermit = (type?: string, module?: string) => type === 'permit' || (!type && module === 'Permit to Work')

/** Opens work permits as the Permit to Work document, and every other record in the usual record sheet. */
export function RecordSheetRouter({ recordId, type, module, open, onClose }: { recordId: string; type?: string; module?: string; open: boolean; onClose: () => void }) {
  const { projectId } = useApp()
  const known = Boolean(type)
  const lookup = useQuery({
    queryKey: ['record', recordId, projectId],
    queryFn: ({ signal }) => getRecord(recordId, signal),
    enabled: open && !known && Boolean(recordId),
  })
  const resolvedType = type ?? lookup.data?.record.type
  if (!known && lookup.isLoading) return null
  if (isPermit(resolvedType, module ?? lookup.data?.record.module)) return <PermitDocumentDialog recordId={recordId} open={open} onClose={onClose} />
  return <RecordDetailSheet recordId={recordId} open={open} onClose={onClose} />
}
