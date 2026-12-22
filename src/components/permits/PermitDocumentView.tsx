import { PenLine } from 'lucide-react'
import { Fragment, useMemo, type ReactNode } from 'react'
import { formatSiteDate, formatSiteTime, gasLimitText, gasReadingResult, PERMIT_STAMP, sectionHeadings } from '../../lib/permit-format'
import type { GasKey, PermitChecklistItem, PermitPayload, PermitSignature, SignatureSlot } from '../../lib/permit-types'
import { QrCode } from '../ui/qr'
import './permit-document.css'

const WATERMARK: Record<string, string> = {
  Draft: 'Draft', Submitted: 'Not approved', 'Pending approval': 'Not approved', 'Safety checked': 'Not approved',
  Suspended: 'Suspended', Expired: 'Expired', Closed: 'Closed', Cancelled: 'Cancelled',
}
const GAS_KEYS: GasKey[] = ['o2', 'lel', 'h2s', 'co']
const GAS_SHORT: Record<GasKey, string> = { o2: 'O₂', lel: 'LEL', h2s: 'H₂S', co: 'CO' }

function Value({ children }: { children?: ReactNode }) {
  const empty = children === undefined || children === null || children === '' || (Array.isArray(children) && !children.length)
  return <span className={empty ? 'ptw-v ptw-v-empty' : 'ptw-v'}>{empty ? 'Not filled' : children}</span>
}

function Field({ label, children, wide }: { label: string; children?: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'ptw-wide' : undefined}>
      <span className="ptw-k">{label}</span>
      <Value>{children}</Value>
    </div>
  )
}

function Heading({ num, children, note }: { num: number; children: ReactNode; note?: ReactNode }) {
  return (
    <h3 className="ptw-h">
      <span className="ptw-h-num" aria-hidden="true">{num}</span>
      <span>{children}</span>
      {note ? <span className="ptw-h-note">{note}</span> : null}
    </h3>
  )
}

function TickList({ options, selected, extra, label }: { options: string[]; selected: string[]; extra?: string; label: string }) {
  const chosen = new Set(selected)
  const all = [...options, ...selected.filter((item) => !options.includes(item))]
  return (
    <ul className="ptw-chips" aria-label={label}>
      {all.map((option) => (
        <li key={option} className="ptw-chip">
          <span className="ptw-box" aria-hidden="true">{chosen.has(option) ? '✓' : ''}</span>
          <span className={chosen.has(option) ? undefined : 'ptw-muted'}>{option}</span>
          <span className="sr-only">{chosen.has(option) ? '(ticked)' : '(not ticked)'}</span>
        </li>
      ))}
      {extra ? <li className="ptw-chip"><span className="ptw-box" aria-hidden="true">✓</span><span>Other: {extra}</span></li> : null}
    </ul>
  )
}

const ANSWER_TEXT = { yes: 'Yes', no: 'No', na: 'N/A', '': 'Not answered' } as const

function ChecklistRows({ items }: { items: PermitChecklistItem[] }) {
  const headings = sectionHeadings(items)
  return (
    <>
      {items.map((item, index) => {
        return (
          <Fragment key={item.id}>
            {headings[index] ? <tr className="ptw-section-row"><td colSpan={7}>{headings[index]}</td></tr> : null}
            <tr>
              <td className="ptw-sn">{index + 1}</td>
              <td>
                {item.text}
                {item.mandatory ? <span className="ptw-mandatory" title="Mandatory">*<span className="sr-only"> mandatory</span></span> : null}
                {item.remark ? <span className="ptw-remark-inline ptw-muted ptw-small">Remark: {item.remark}</span> : null}
              </td>
              {(['yes', 'no', 'na'] as const).map((answer) => (
                <td key={answer} className="ptw-c ptw-col-wide" aria-label={item.answer === answer ? ANSWER_TEXT[answer] : undefined}>
                  {item.answer === answer ? <span className={`ptw-tick ptw-tick-${answer}`} aria-hidden="true">{answer === 'no' ? '✗' : '✓'}</span> : null}
                </td>
              ))}
              <td className="ptw-col-wide">{item.remark}</td>
              <td className="ptw-c ptw-col-narrow">
                {item.answer
                  ? <span className={`ptw-answer-pill ptw-tick-${item.answer}`}>{ANSWER_TEXT[item.answer]}</span>
                  : <span className="ptw-muted ptw-small">—</span>}
              </td>
            </tr>
          </Fragment>
        )
      })}
    </>
  )
}

function SignBox({ permit, slot, signature, onSign, compactTitle }: {
  permit: PermitPayload
  slot: SignatureSlot
  signature?: PermitSignature
  onSign?: (slot: SignatureSlot) => void
  compactTitle?: string
}) {
  const box = permit.catalog.slots[slot]
  const timeZone = permit.org.timeZone
  const capability = permit.can.sign.find((entry) => entry.slot === slot)
  return (
    <section className="ptw-sign" data-signed={Boolean(signature)} aria-label={`${box.label}: ${signature ? `signed by ${signature.signerName}` : 'not signed'}`}>
      <span className="ptw-sign-role">{box.role}</span>
      <span className="ptw-sign-title">{compactTitle ?? box.label}</span>
      <p className="ptw-statement">{box.statement}</p>
      <div className="ptw-sign-area">
        {signature ? (
          signature.image
            ? <img src={signature.image} alt={`Signature of ${signature.signerName}`} />
            : <span className="ptw-typed">{signature.typedName || signature.signerName}</span>
        ) : <span className="ptw-unsigned">Not signed yet</span>}
      </div>
      {signature ? (
        <>
          <span className="ptw-sign-name">{signature.signerName}</span>
          <span className="ptw-sign-meta">{signature.signerRoleLabel} · {formatSiteTime(signature.signedAt, timeZone)}</span>
          <span className="ptw-sign-meta">{signature.method === 'typed' ? 'Typed name' : 'Drawn signature'} · revision {signature.revision}</span>
          {signature.detail?.note ? <span className="ptw-sign-meta">Note: {signature.detail.note}</span> : null}
          <span className="ptw-fingerprint" title="Code of the permit contents when it was signed">Content code {signature.fingerprint}</span>
        </>
      ) : (
        <>
          <span className="ptw-sign-meta">Name: ______________________</span>
          <span className="ptw-sign-meta">Date / time: ________________</span>
          {capability?.allowed && onSign ? (
            <button type="button" className="ptw-no-print ptw-sign-button mt-2 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-action px-3 text-ui font-semibold text-on-action transition-colors hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus" onClick={() => onSign(slot)}>
              <PenLine size={13} aria-hidden="true" /> Sign here
            </button>
          ) : null}
        </>
      )}
    </section>
  )
}

export function PermitDocumentView({ permit, onSign, printedAt }: {
  permit: PermitPayload
  onSign?: (slot: SignatureSlot) => void
  printedAt?: string
}) {
  const { record, document: doc, type, signatures, org, project, catalog } = permit
  const data = doc.data
  const timeZone = org.timeZone
  const status = record.status
  const stamp = PERMIT_STAMP[status] ?? { label: status, valid: false }
  const latest = (slot: SignatureSlot) => signatures.filter((signature) => signature.slot === slot).at(-1)
  const extensions = signatures.filter((signature) => signature.slot === 'extension')
  const approved = latest('approve')
  const meta = record.meta ?? {}
  const workParty = typeof meta.workParty === 'string' ? meta.workParty : ''
  const risk = typeof meta.risk === 'string' ? meta.risk : ''
  const isolationShown = type.isolation || data.isolationRequired || data.isolations.length > 0
  const checklist = doc.checklist
  const answered = checklist.filter((item) => item.answer).length
  const mandatory = checklist.filter((item) => item.mandatory).length
  const sectionKeys = ['work', 'workers', 'hazards', 'ppe', ...(isolationShown ? ['isolation'] : []), ...(type.gasTest ? ['gas'] : []), 'checklist', 'remarks', 'auth', 'extension', 'closure']
  const num = (key: string) => sectionKeys.indexOf(key) + 1

  const qrText = useMemo(() => [
    `PERMIT TO WORK ${record.code}`,
    `${type.title}`,
    `Status: ${status}`,
    `Location: ${record.location || '-'}`,
    `Valid: ${formatSiteTime(data.validFromAt, timeZone) || '-'} to ${formatSiteTime(data.validToAt, timeZone) || '-'}`,
    `Receiver: ${record.owner || '-'}`,
    approved ? `Approved by: ${approved.signerName}` : 'Not approved',
    `Content code: ${permit.fingerprint}`,
  ].join('\n'), [record.code, record.location, record.owner, type.title, status, data.validFromAt, data.validToAt, timeZone, approved, permit.fingerprint])

  const sourceNote = doc.checklistSource.kind === 'company'
    ? `Company checklist${doc.checklistSource.sourceName ? ` (${doc.checklistSource.sourceName})` : ''}`
    : `Built-in checklist${type.sourceForm ? ` from form ${type.sourceForm}` : ''}`

  return (
    <article className="ptw-paper" aria-label={`Permit to Work ${record.code}`}>
      {WATERMARK[status] ? <div className="ptw-watermark" aria-hidden="true">{[0, 1, 2, 3].map((index) => <span key={index}>{WATERMARK[status]}</span>)}</div> : null}

      <header className="ptw-head">
        <div className="min-w-0">
          <div className="ptw-org">{org.name || 'Site safety'}{project ? ` · ${project.name}` : ''}</div>
          <h2 className="ptw-title">Permit to Work</h2>
          <div className="ptw-subtitle">{type.title}</div>
          <div className="ptw-stamp" data-valid={stamp.valid} data-tone={status === 'Closed' ? 'neutral' : undefined}>{stamp.label}</div>
        </div>
        <div className="ptw-head-side">
          <div className="ptw-number">
            <span className="ptw-number-caption">Permit no.</span>
            <span className="ptw-number-box">{record.code}</span>
            <div className="ptw-fingerprint mt-1">Content code<br />{permit.fingerprint}</div>
          </div>
          <div className="ptw-qr"><QrCode value={qrText} size={72} className="!rounded-none !p-0" label={`QR code with the permit summary for ${record.code}`} /></div>
        </div>
      </header>
      <div className="ptw-meta">
        <div><span className="ptw-k">Project</span><Value>{project ? `${project.code} · ${project.name}` : ''}</Value></div>
        <div><span className="ptw-k">Form</span><Value>{type.sourceForm || 'SENTRAVA PTW'}</Value></div>
        <div><span className="ptw-k">Issued on</span><Value>{approved ? formatSiteDate(approved.signedAt, timeZone) : ''}</Value></div>
        <div><span className="ptw-k">Revision</span><Value>{doc.revision}</Value></div>
      </div>

      <section className="ptw-section">
        <Heading num={num('work')}>Work details</Heading>
        <div className="ptw-grid">
          <Field label="Permit type">{type.title}</Field>
          <Field label="Risk level">{risk}</Field>
          <Field label="Title of the work" wide>{record.name}</Field>
          <Field label="Exact location">{record.location}</Field>
          <Field label="Permit receiver">{record.owner}</Field>
          <Field label="Description of work" wide>{record.description}</Field>
          <Field label="Valid from">{formatSiteTime(data.validFromAt, timeZone)}</Field>
          <Field label="Valid to">
            {formatSiteTime(data.validToAt, timeZone)}
            {extensions.length ? <span className="ptw-muted ptw-small"> (extended {extensions.length}×)</span> : null}
          </Field>
          <Field label="Contractor / work party">{workParty}</Field>
          <Field label="Emergency contact">{data.emergencyContact}</Field>
          <Field label="Tools and equipment" wide>{data.equipment}</Field>
          {type.fields.map((field) => {
            const value = data.typeFields[field.key]
            const text = Array.isArray(value) ? value.join(', ') : value
            return <Field key={field.key} label={field.label} wide={field.kind === 'textarea' || field.kind === 'multi'}>{text}</Field>
          })}
        </div>
      </section>

      <section className="ptw-section">
        <Heading num={num('workers')} note={`${data.workers.length} listed`}>Workers on this permit</Heading>
        {data.workers.length ? (
          <div className="ptw-scroll">
            <table className="ptw-table">
              <thead><tr><th className="ptw-sn">No.</th><th>Name</th><th>ID / pass no.</th></tr></thead>
              <tbody>{data.workers.map((worker, index) => <tr key={`${worker.name}-${index}`}><td className="ptw-sn">{index + 1}</td><td>{worker.name}</td><td>{worker.idNo}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <div className="ptw-text-block" style={{ borderTop: '1px solid var(--p-line)' }}><span className="ptw-muted">No workers listed. The contractor named above is responsible for the work party.</span></div>}
      </section>

      <section className="ptw-section">
        <Heading num={num('hazards')}>Hazards and precautions</Heading>
        <TickList label="Hazards" options={catalog.hazards} selected={data.hazards} extra={data.hazardsOther} />
        <div className="ptw-text-block"><span className="ptw-k">Precautions to be taken</span>{data.precautions || <span className="ptw-v-empty">Not filled</span>}</div>
      </section>

      <section className="ptw-section">
        <Heading num={num('ppe')}>Personal protective equipment (PPE)</Heading>
        <TickList label="PPE" options={catalog.ppe} selected={data.ppe} extra={data.ppeOther} />
      </section>

      {isolationShown ? (
        <section className="ptw-section">
          <Heading num={num('isolation')} note={data.isolationRequired ? 'Isolation needed' : 'Isolation not needed'}>Isolation and lock-out / tag-out (LOTO)</Heading>
          {data.isolationRequired && data.isolations.length ? (
            <div className="ptw-scroll">
              <table className="ptw-table">
                <thead><tr><th className="ptw-sn">No.</th><th>Isolation point</th><th>Type</th><th>Lock no.</th><th>Tag no.</th><th>Isolated by</th><th className="ptw-c">Checked</th></tr></thead>
                <tbody>
                  {data.isolations.map((point, index) => (
                    <tr key={point.id}>
                      <td className="ptw-sn">{index + 1}</td><td>{point.point}</td><td>{point.kind}</td><td>{point.lockNo}</td><td>{point.tagNo}</td><td>{point.isolatedBy}</td>
                      <td className="ptw-c">{point.verified ? <span className="ptw-tick ptw-tick-yes" aria-label="Checked">✓</span> : <span className="ptw-muted" aria-label="Not checked">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="ptw-text-block" style={{ borderTop: '1px solid var(--p-line)' }}>
              <span className="ptw-muted">{data.isolationRequired ? 'Isolation points not listed yet.' : 'No energy or line isolation is needed for this work.'}</span>
            </div>
          )}
        </section>
      ) : null}

      {type.gasTest ? (
        <section className="ptw-section">
          <Heading num={num('gas')} note={GAS_KEYS.map((key) => `${GAS_SHORT[key]} ${gasLimitText(catalog.gasLimits[key], key)}`).join(' · ')}>Gas test readings</Heading>
          {data.gasTests.length ? (
            <div className="ptw-scroll">
              <table className="ptw-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    {GAS_KEYS.map((key) => <th key={key} className="ptw-c" style={{ width: 'auto' }}>{catalog.gasLimits[key].label} ({catalog.gasLimits[key].unit})</th>)}
                    <th>Tested by</th><th className="ptw-c">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {data.gasTests.map((reading) => {
                    const result = gasReadingResult(reading, doc.permitType, catalog.gasLimits)
                    return (
                      <tr key={reading.id}>
                        <td>{formatSiteTime(reading.at, timeZone, { year: false })}</td>
                        {GAS_KEYS.map((key) => <td key={key} className="ptw-c" style={{ width: 'auto' }}>{reading[key] ?? '—'}</td>)}
                        <td>{reading.testedBy}</td>
                        <td className="ptw-c" title={result.issues.join(', ')}><span className={result.pass ? 'ptw-pass' : 'ptw-fail'}>{result.pass ? 'Safe' : 'Unsafe'}</span></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : <div className="ptw-text-block" style={{ borderTop: '1px solid var(--p-line)' }}><span className="ptw-muted">No gas test recorded yet. A safe reading is needed before approval.</span></div>}
        </section>
      ) : null}

      <section className="ptw-section ptw-section-long">
        <Heading num={num('checklist')} note={`${answered} of ${checklist.length} answered · * mandatory (${mandatory})`}>Compliance checklist</Heading>
        <div className="ptw-scroll">
          <table className="ptw-table">
            <thead>
              <tr>
                <th className="ptw-sn">No.</th>
                <th>Requirement</th>
                <th className="ptw-c ptw-col-wide">Yes</th>
                <th className="ptw-c ptw-col-wide">No</th>
                <th className="ptw-c ptw-col-wide">N/A</th>
                <th className="ptw-col-wide" style={{ width: '24%' }}>Remark</th>
                <th className="ptw-c ptw-col-narrow" style={{ width: 64 }}>Answer</th>
              </tr>
            </thead>
            <tbody><ChecklistRows items={checklist} /></tbody>
          </table>
        </div>
        <p className="ptw-small ptw-muted" style={{ marginTop: 3 }}>{sourceNote}. Items marked * must be “Yes” before the permit can be approved.</p>
      </section>

      <section className="ptw-section">
        <Heading num={num('remarks')}>Safety officer’s remarks</Heading>
        <div className="ptw-text-block" style={{ borderTop: '1px solid var(--p-line)', minHeight: 34 }}>{data.safetyRemarks || <span className="ptw-v-empty">No remarks.</span>}</div>
      </section>

      <section className="ptw-section">
        <Heading num={num('auth')}>Authorisation</Heading>
        <div className="ptw-signs">
          <SignBox permit={permit} slot="request" signature={latest('request')} onSign={onSign} />
          <SignBox permit={permit} slot="check" signature={latest('check')} onSign={onSign} />
          <SignBox permit={permit} slot="approve" signature={approved} onSign={onSign} />
        </div>
      </section>

      <section className="ptw-section">
        <Heading num={num('extension')} note={`Up to ${catalog.limits.maxExtensions} extensions of ${catalog.limits.maxExtensionHours} hours each`}>Extension</Heading>
        {extensions.length ? (
          <div className="ptw-scroll">
            <table className="ptw-table">
              <thead><tr><th className="ptw-sn">No.</th><th>Extended to</th><th>Reason</th><th>Signed by</th><th>Signature</th><th>Signed at</th></tr></thead>
              <tbody>
                {extensions.map((signature, index) => (
                  <tr key={signature.id}>
                    <td className="ptw-sn">{index + 1}</td>
                    <td>{formatSiteTime(signature.detail?.newValidToAt, timeZone)}</td>
                    <td>{signature.detail?.note}</td>
                    <td>{signature.signerName}<br /><span className="ptw-muted ptw-small">{signature.signerRoleLabel}</span></td>
                    <td>{signature.image ? <img src={signature.image} alt={`Signature of ${signature.signerName}`} style={{ maxHeight: 30, maxWidth: 110 }} /> : <span className="ptw-typed" style={{ fontSize: 15 }}>{signature.typedName}</span>}</td>
                    <td>{formatSiteTime(signature.signedAt, timeZone, { year: false })}<br /><span className="ptw-fingerprint">{signature.fingerprint}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="ptw-text-block" style={{ borderTop: '1px solid var(--p-line)' }}><span className="ptw-muted">Not extended.</span></div>}
        {permit.can.sign.some((entry) => entry.slot === 'extension' && entry.allowed) && onSign ? (
          <button type="button" className="ptw-no-print mt-2 inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-action px-3 text-ui font-semibold text-on-action transition-colors hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus" onClick={() => onSign('extension')}>
            <PenLine size={13} aria-hidden="true" /> Sign an extension
          </button>
        ) : null}
      </section>

      <section className="ptw-section">
        <Heading num={num('closure')}>Hand-back and closure</Heading>
        <div className="ptw-signs ptw-signs-2">
          <SignBox permit={permit} slot="handback" signature={latest('handback')} onSign={onSign} compactTitle="Hand-back: work done" />
          <SignBox permit={permit} slot="closure" signature={latest('closure')} onSign={onSign} compactTitle="Closure: area safe" />
        </div>
      </section>

      <footer className="ptw-foot">
        <span><strong>Keep this permit at the work spot.</strong> Attach the toolbox talk record.</span>
        <span>Content code {permit.fingerprint} · Revision {doc.revision}{printedAt ? ` · Printed ${formatSiteTime(printedAt, timeZone)}` : ''}</span>
      </footer>
    </article>
  )
}
