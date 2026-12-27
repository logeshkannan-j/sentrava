// Organization Settings section: the web address printed in every ID card QR code.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { getScanAddressSettings, saveScanAddress } from '../../lib/id-cards'
import { Button, Panel, SignMark } from '../ui/primitives'
import { FieldError } from '../ui/controls'
import { InlineAlert, Skeleton } from '../ui/states'
import { useToast } from '../ui/toast'

export function ScanAddressSettings() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['id-card-scan-address'], queryFn: ({ signal }) => getScanAddressSettings(signal) })
  const [draft, setDraft] = useState<string | null>(null)
  const mutation = useMutation({
    mutationFn: (value: string) => saveScanAddress(value),
    onSuccess: (data) => {
      queryClient.setQueryData(['id-card-scan-address'], data)
      void queryClient.invalidateQueries({ queryKey: ['id-cards'] })
      setDraft(null)
      toast.success(data.scanUrl ? 'Scan address saved' : 'Scan address back to the default')
    },
  })
  const settings = query.data
  const value = draft ?? settings?.scanUrl ?? ''
  const dirty = draft !== null && draft.trim() !== (settings?.scanUrl ?? '')
  const canEdit = Boolean(settings?.canEdit)

  return (
    <Panel title={<span id="scan-address-title">ID card scan address</span>}>
      <p id="scan-address-help" className="max-w-[75ch] text-ui leading-relaxed text-ink-2">
        The web address a phone opens when it scans an ID card. Print new cards after you change it.
      </p>

      {query.isLoading ? (
        <Skeleton className="mt-4 h-10 max-w-[46rem]" />
      ) : query.isError ? (
        <div className="mt-4"><InlineAlert tone="critical">{(query.error as Error).message}</InlineAlert></div>
      ) : settings && (
        <>
          <form className="mt-4 max-w-[46rem]" onSubmit={(event) => { event.preventDefault(); if (canEdit && dirty) mutation.mutate(value.trim()) }}>
            <div className="flex flex-wrap gap-2">
              <input
                id="idCardScanUrl"
                type="text"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={value}
                disabled={!canEdit || mutation.isPending}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={settings.envUrl || settings.effectiveUrl}
                aria-labelledby="scan-address-title"
                aria-describedby="scan-address-help"
                aria-invalid={mutation.isError ? true : undefined}
                className="field min-w-0 flex-1 basis-48"
              />
              {canEdit && <Button type="submit" variant="secondary" className="h-11" loading={mutation.isPending} disabled={!dirty}>Save</Button>}
              {canEdit && settings.scanUrl && <Button variant="ghost" className="h-11" disabled={mutation.isPending} onClick={() => mutation.mutate('')}>Use default</Button>}
            </div>
            {mutation.isError && <FieldError message={(mutation.error as Error).message} />}
          </form>

          <p className="mt-3 flex items-baseline gap-2 text-label leading-relaxed text-ink-2">
            {settings.isLocal && <SignMark tone="warning" size={11} className="translate-y-px" />}
            <span>
              QR codes now open <span className="break-all font-semibold text-ink">{settings.effectiveUrl}/verify/…</span>
              {settings.isLocal && ' Phones can’t open this address: enter the hosted site or this computer’s network address.'}
            </span>
          </p>
        </>
      )}
    </Panel>
  )
}
