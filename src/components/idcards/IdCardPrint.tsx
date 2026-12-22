// Real-size ID card printing (CR80: 85.6 × 54 mm), front and back, on A4 sheets with cut marks or on a card printer.
import { useEffect, useRef, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { formatDate, todayISO } from '../../lib/utils'
import { IdCardBack, IdCardFront, type IdCardData, type IdCardState, type IdCardTone } from '../brand/IdCard'

export type PrintLayout = 'sheet' | 'card'

export interface PrintCard {
  key: string
  data: IdCardData
  state: IdCardState
}

const CARDS_PER_SHEET = 4

const SHEET_CSS = `
@media print {
  @page { size: A4; margin: 8mm; }
  .idp-page { break-after: page; page-break-after: always; }
  .idp-page:last-child { break-after: auto; page-break-after: auto; }
}
.idp-root { color: #111827; font-family: "Manrope Variable", "Segoe UI", sans-serif; }
.idp-page { width: 194mm; margin: 0 auto; }
.idp-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 6mm; border-bottom: 0.4mm solid #8DB9F0; padding-bottom: 2mm; margin-bottom: 7mm; font-size: 7.5pt; color: #4B5563; }
.idp-head strong { display: block; color: #111827; font-size: 10pt; letter-spacing: 0.18em; }
.idp-row { display: flex; justify-content: center; gap: 12mm; margin-bottom: 9mm; break-inside: avoid; page-break-inside: avoid; }
.idp-cell { position: relative; width: 85.6mm; height: 54mm; }
.idp-cell .id-card > div, .idp-card .id-card > div { box-shadow: none !important; }
.idp-cell .id-card > div { border-radius: 3.2mm !important; }
.idp-mark { position: absolute; background: #8A96A8; }
.idp-mark.h { width: 3.5mm; height: 0.2mm; }
.idp-mark.v { width: 0.2mm; height: 3.5mm; }
.idp-side { position: absolute; top: -4mm; left: 0; right: 0; text-align: center; font-size: 6pt; font-weight: 700; letter-spacing: 0.14em; color: #6B7280; text-transform: uppercase; }
.idp-foot { margin-top: 2mm; text-align: center; font-size: 7pt; color: #6B7280; line-height: 1.5; }
`

const CARD_CSS = `
@media print {
  @page { size: 85.6mm 54mm; margin: 0; }
  #print-root { inset: 0 auto auto 0 !important; width: 85.6mm !important; }
}
.idp-card { width: 85.6mm; height: 54mm; overflow: hidden; break-after: page; page-break-after: always; }
.idp-card:last-child { break-after: auto; page-break-after: auto; }
.idp-card .id-card > div { border-radius: 0 !important; }
`

function CropMarks() {
  const gap = '-5mm'
  return (
    <>
      <span className="idp-mark h" style={{ left: gap, top: 0 }} /><span className="idp-mark v" style={{ left: 0, top: gap }} />
      <span className="idp-mark h" style={{ right: gap, top: 0 }} /><span className="idp-mark v" style={{ right: 0, top: gap }} />
      <span className="idp-mark h" style={{ left: gap, bottom: 0 }} /><span className="idp-mark v" style={{ left: 0, bottom: gap }} />
      <span className="idp-mark h" style={{ right: gap, bottom: 0 }} /><span className="idp-mark v" style={{ right: 0, bottom: gap }} />
    </>
  )
}

/** Wait for photos and fonts, open the print window, and report when it closes. */
function usePrintWhenReady(rootRef: RefObject<HTMLDivElement | null>, onDone: () => void) {
  // Print once per print job, even when the page behind re-renders.
  const doneRef = useRef(onDone)
  useEffect(() => { doneRef.current = onDone }, [onDone])
  useEffect(() => {
    let cancelled = false
    const done = () => { if (!cancelled) doneRef.current() }
    window.addEventListener('afterprint', done)
    const run = async () => {
      const images = [...(rootRef.current?.querySelectorAll('img') ?? [])]
      await Promise.all(images.map((image) => (image.complete ? Promise.resolve() : image.decode().catch(() => undefined))))
      await document.fonts?.ready.catch(() => undefined)
      await new Promise((resolve) => window.setTimeout(resolve, 120))
      if (!cancelled) window.print()
    }
    void run()
    return () => {
      cancelled = true
      window.removeEventListener('afterprint', done)
    }
  }, [rootRef])
}

export function IdCardPrint({ cards, layout, tone, projectName, onDone }: { cards: PrintCard[]; layout: PrintLayout; tone: IdCardTone; projectName: string; onDone: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null)
  usePrintWhenReady(rootRef, onDone)
  const pages: PrintCard[][] = []
  for (let index = 0; index < cards.length; index += CARDS_PER_SHEET) pages.push(cards.slice(index, index + CARDS_PER_SHEET))

  return createPortal(
    <div id="print-root" ref={rootRef} className="idp-root" aria-hidden="true">
      <style>{layout === 'card' ? CARD_CSS : SHEET_CSS}</style>
      {layout === 'card'
        ? cards.flatMap((card) => [
          <div key={`${card.key}-front`} className="idp-card"><IdCardFront data={card.data} state={card.state} tone={tone} showStatus={false} /></div>,
          <div key={`${card.key}-back`} className="idp-card"><IdCardBack data={card.data} state={card.state} tone={tone} /></div>,
        ])
        : pages.map((page, pageIndex) => (
          <div key={pageIndex} className="idp-page">
            <div className="idp-head">
              <div><strong>SENTRAVA</strong>Worker ID cards · {projectName}</div>
              <div style={{ textAlign: 'right' }}>Sheet {pageIndex + 1} of {pages.length} · Printed {formatDate(todayISO())}<br />Print at 100% (actual size). Cut on the marks, fold or stick back to back, laminate.</div>
            </div>
            {page.map((card) => (
              <div key={card.key} className="idp-row">
                <div className="idp-cell"><span className="idp-side">Front</span><CropMarks /><IdCardFront data={card.data} state={card.state} tone={tone} showStatus={false} /></div>
                <div className="idp-cell"><span className="idp-side">Back</span><CropMarks /><IdCardBack data={card.data} state={card.state} tone={tone} /></div>
              </div>
            ))}
            <div className="idp-foot">Each card is 85.6 × 54 mm. The QR opens the live card check, so a stopped or replaced card shows as not valid even after printing.</div>
          </div>
        ))}
    </div>,
    document.body,
  )
}
