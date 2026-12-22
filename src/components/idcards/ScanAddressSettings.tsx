// Organization Settings section: the web address printed in every ID card QR code.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Globe, QrCode, Save, Smartphone } from 'lucide-react'
import { useState } from 'react'
import { getScanAddressSettings, saveScanAddress } from '../../lib/id-cards'
import { Badge, Button } from '../ui/primitives'
import { InlineAlert, Skeleton } from '../ui/states'
import { useToast } from '../ui/toast'

const SOURCE_LABEL = {
  setting: 'Set here',
  env: 'From the server setting',
  browser: 'This browser’s address',
  server: 'This server’s address',
} as const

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
      toast.success('Scan address saved', data.scanUrl ? `New ID card QR codes open ${data.scanUrl}.` : 'QR codes use the default address again.')
    },
  })
  const settings = query.data
  const value = draft ?? settings?.scanUrl ?? ''
  const dirty = draft !== null && draft.trim() !== (settings?.scanUrl ?? '')
  const canEdit = Boolean(settings?.canEdit)

  return (
    <section className="surface p-4 sm:p-5 xl:col-span-2" aria-labelledby="scan-address-title">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-gold-bright/25 bg-gold-soft text-gold"><QrCode size={18} /></span>
        <div className="min-w-0 flex-1">
          <div className="eyebrow">Worker ID cards</div>
          <h2 id="scan-address-title" className="font-display text-[16px] font-semibold tracking-tight text-ink">ID card scan address</h2>
        </div>
        {settings && <Badge tone={settings.isLocal ? 'warning' : 'success'} dot>{settings.isLocal ? 'Phones can’t open it' : 'Phones can open it'}</Badge>}
      </div>
      <p className="mt-3 max-w-3xl text-[12.5px] leading-relaxed text-ink-2">
        When someone scans an ID card with a phone camera, the phone opens this web address to check the card. Use the hosted site, or this computer’s network address (for example <span className="font-mono text-ink">http://192.168.1.20:3001</span>) if phones on the site Wi-Fi should reach it. Cards printed before a change keep their old address, so print new cards after changing it.
      </p>

      {query.isLoading ? (
        <Skeleton className="mt-4 h-24 rounded-xl" />
      ) : query.isError ? (
        <div className="mt-4"><InlineAlert tone="critical">{(query.error as Error).message}</InlineAlert></div>
      ) : settings && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
          <form
            onSubmit={(event) => { event.preventDefault(); if (canEdit) mutation.mutate(value.trim()) }}
            className="space-y-2"
          >
            <label htmlFor="idCardScanUrl" className="label">Scan address</label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="idCardScanUrl"
                type="text"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={value}
                disabled={!canEdit || mutation.isPending}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={settings.envUrl || 'https://sentrava-safety.onrender.com'}
                aria-describedby="idCardScanUrl-hint"
                className="field h-10 min-w-0 flex-1 font-mono text-[12.5px]"
              />
              <div className="flex gap-2">
                <Button type="submit" variant="primary" size="md" icon={<Save size={14} />} loading={mutation.isPending} disabled={!canEdit || !dirty}>Save</Button>
                {settings.scanUrl && canEdit && (
                  <Button variant="ghost" size="md" disabled={mutation.isPending} onClick={() => mutation.mutate('')}>Use default</Button>
                )}
              </div>
            </div>
            <p id="idCardScanUrl-hint" className="text-[11.5px] text-ink-3">
              {canEdit ? 'Leave empty to use the default address.' : 'Only organization or project administrators can change this.'}
            </p>
            {mutation.isError && <InlineAlert tone="critical">{(mutation.error as Error).message}</InlineAlert>}
          </form>

          <div className="rounded-xl border border-line-soft bg-surface-2/50 p-3.5">
            <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.12em] text-ink-3"><Smartphone size={13} />QR codes open now</div>
            <div className="mt-1.5 break-all font-mono text-[12.5px] font-semibold text-ink">{settings.effectiveUrl}/verify/…</div>
            <div className="mt-2 flex items-center gap-1.5 text-[11.5px] text-ink-2">
              {settings.isLocal ? <Globe size={13} className="text-warning" /> : <CheckCircle2 size={13} className="text-success" />}
              {SOURCE_LABEL[settings.source] ?? settings.source}
            </div>
            {settings.isLocal && <p className="mt-2 text-[11.5px] leading-snug text-warning">Phones can’t open this address. Enter the hosted site or this computer’s network address.</p>}
          </div>
        </div>
      )}
    </section>
  )
}
