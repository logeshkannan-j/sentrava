import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import { createStore } from './store.mjs'
import { getWorkflowActions } from './workflows.mjs'
import { builtInChecklist, normalizeItemText } from './permit-catalog.mjs'
import { gasReadingResult, isoToLocalText, localTextToIso, mergeChecklist, sanitizeChecklistItems } from './permit-document.mjs'

const HOUR = 3600 * 1000
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tempDir = mkdtempSync(join(tmpdir(), 'sentrava-permit-test-'))
const children = []

after(() => {
  for (const child of children) child.kill()
  try { rmSync(tempDir, { recursive: true, force: true }) } catch { /* files may still be locked on Windows */ }
})

/** A real (blank) PNG, like the one the signature pad sends. */
function pngDataUrl(width = 240, height = 80) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 0 // greyscale
  const raw = Buffer.alloc((width + 1) * height, 0xff)
  for (let row = 0; row < height; row += 1) raw[row * (width + 1)] = 0
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ])
  return `data:image/png;base64,${png.toString('base64')}`
}

const PROJECT = 'PR-2026-001'
const person = (actorId, role, name) => ({ actorId, userId: `user-${actorId}`, name, role, projectId: PROJECT, projectIds: [PROJECT] })
const receiver = person('suresh.k', 'supervisor', 'Suresh K.')
const officer = person('meera.s', 'safety_officer', 'Meera S.')
const issuer = person('david.raj', 'safety_manager', 'David Raj')
const admin = person('admin', 'org_admin', 'Logesh Kannan')
const quality = person('priya.n', 'quality_manager', 'Priya N.')
const drawn = { method: 'drawn', image: pngDataUrl() }

function createPermit(store, overrides = {}) {
  return store.createRecord({
    module: 'Permit to Work', type: 'permit', name: 'Hot work — welding at Deck 4', owner: 'Suresh K.', status: 'Draft', date: '2026-12-31',
    location: 'Zone A · Deck 4', description: 'Welding of embed plates on the deck slab edge.',
    meta: { permitType: 'Hot work', workParty: 'Steel Structures', risk: 'High' }, ...overrides,
  }, { projectId: PROJECT })
}

/** Fills in everything the receiver must provide before signing the request. */
function fillRequest(store, id, context = receiver) {
  const permit = store.permits.getPermit(id, context)
  const saved = store.permits.savePermitDocument(id, {
    expectedVersion: permit.record.version,
    data: {
      validFromAt: new Date(Date.now() - 10 * 60000).toISOString(),
      validToAt: new Date(Date.now() + 8 * HOUR).toISOString(),
      workers: [{ name: 'Ravi P.', idNo: 'WRK-1001' }, { name: 'Mani K.', idNo: 'WRK-1002' }],
      hazards: ['Fire or explosion', 'Hot surfaces and sparks'], ppe: ['Safety helmet', 'Welding shield and apron'],
      precautions: 'Fire blanket over the cable tray. 11 m clear zone.', typeFields: { fireWatcher: 'Arjun', hotWorkKind: 'Welding' },
    },
  }, context)
  assert.equal(saved.ok, true, saved.error)
  return saved.permit
}

function answerAll(store, id, context, answer = () => 'yes') {
  const permit = store.permits.getPermit(id, context)
  const saved = store.permits.savePermitDocument(id, {
    expectedVersion: permit.record.version,
    checklist: permit.document.checklist.map((item) => ({ id: item.id, answer: answer(item), remark: answer(item) === 'no' ? 'Not possible at this spot' : '' })),
    data: { gasTests: [{ id: 'g1', at: new Date().toISOString(), o2: 20.9, lel: 0, h2s: 0, co: 2, testedBy: 'Meera S.' }] },
  }, context)
  assert.equal(saved.ok, true, saved.error)
  return saved.permit
}

const sign = (store, permit, slot, context, extra = {}) => store.permits.signPermit(permit.record.id, { slot, expectedVersion: permit.record.version, ...drawn, ...extra }, context)

test('checklist files are cleaned, merged without duplicates and used by new permits', () => {
  const cleaned = sanitizeChecklistItems([
    { section: 'Fire', text: '  Fire extinguisher   is ready  ', mandatory: false },
    { section: 'Fire', text: 'fire extinguisher is ready.', mandatory: true },
    { text: 'Spark screens are fixed around the welding bay', mandatory: true },
  ])
  assert.deepEqual(cleaned.issues, [])
  assert.equal(cleaned.items.length, 2)
  assert.equal(cleaned.duplicates, 1)
  assert.equal(cleaned.items[0].text, 'Fire extinguisher is ready')
  assert.equal(cleaned.items[0].mandatory, true, 'a duplicate marked mandatory makes the item mandatory')
  assert.ok(sanitizeChecklistItems([{ text: 'x' }]).issues[0].includes('no requirement text'))
  assert.ok(sanitizeChecklistItems([]).issues.length > 0)
  assert.ok(sanitizeChecklistItems([{ text: 'Valid item', mandatory: 'Y' }]).issues[0].includes('mandatory'))

  const builtIn = builtInChecklist('Hot work')
  const merged = mergeChecklist(builtIn, [
    { text: builtIn[1].text.toUpperCase(), mandatory: true },
    { section: 'Company rules', text: 'Hot work is stopped 30 minutes before the shift ends', mandatory: true },
  ])
  assert.equal(merged.added, 1)
  assert.equal(merged.skipped, 1)
  assert.equal(merged.items.length, builtIn.length + 1)
  assert.equal(normalizeItemText('Gas cylinders: upright & chained!'), 'gas cylinders upright chained')

  const store = createStore(':memory:')
  try {
    const old = createPermit(store)
    const before = store.permits.getPermit(old.id, receiver)
    assert.equal(before.document.checklist.length, builtIn.length)
    assert.equal(before.document.checklistSource.kind, 'built-in')

    const denied = store.permits.saveChecklistTemplate('Hot work', { mode: 'merge', items: [{ text: 'Company rule one', mandatory: true }] }, officer)
    assert.equal(denied.status, 403)
    const badMode = store.permits.saveChecklistTemplate('Hot work', { mode: 'append', items: [{ text: 'Company rule one' }] }, issuer)
    assert.equal(badMode.status, 400)
    const unknownType = store.permits.saveChecklistTemplate('Diving', { mode: 'merge', items: [{ text: 'Company rule one' }] }, issuer)
    assert.equal(unknownType.status, 404)

    const saved = store.permits.saveChecklistTemplate('Hot work', {
      mode: 'merge', sourceName: 'Hot work company checklist.xlsx',
      items: [
        { section: 'Company rules', text: 'Hot work is stopped 30 minutes before the shift ends', mandatory: true },
        { section: 'Company rules', text: builtIn[0].text, mandatory: true },
      ],
    }, issuer)
    assert.equal(saved.ok, true, saved.error)
    assert.equal(saved.added, 1)
    assert.equal(saved.skipped, 1)
    assert.equal(saved.total, builtIn.length + 1)
    assert.equal(saved.template.company.sourceName, 'Hot work company checklist.xlsx')

    const fresh = createPermit(store, { name: 'Hot work — cutting at Deck 5' })
    const freshDoc = store.permits.getPermit(fresh.id, receiver).document
    assert.equal(freshDoc.checklist.length, builtIn.length + 1, 'new permits use the saved checklist')
    assert.equal(freshDoc.checklistSource.kind, 'company')
    const companyItem = freshDoc.checklist.find((item) => item.text.startsWith('Hot work is stopped'))
    assert.equal(companyItem.mandatory, true)
    assert.equal(store.permits.getPermit(old.id, receiver).document.checklist.length, builtIn.length, 'existing permits keep the checklist they started with')

    const replaced = store.permits.saveChecklistTemplate('Hot work', { mode: 'replace', sourceName: 'short.csv', items: [{ text: 'Only this rule applies here', mandatory: true }] }, admin)
    assert.equal(replaced.total, 1)
    const third = createPermit(store, { name: 'Hot work — grinding' })
    assert.deepEqual(store.permits.getPermit(third.id, receiver).document.checklist.map((item) => item.text), ['Only this rule applies here'])

    const reset = store.permits.resetChecklistTemplate('Hot work', issuer)
    assert.equal(reset.removed, true)
    assert.equal(store.permits.listChecklistTemplates().find((entry) => entry.type === 'Hot work').company, null)
  } finally {
    store.close()
  }
})

test('signatures follow the order, the roles and separation of duties', () => {
  const store = createStore(':memory:')
  try {
    const record = createPermit(store)
    let permit = store.permits.getPermit(record.id, receiver)
    assert.equal(permit.progress.stage, 'Draft')
    assert.equal(permit.can.edit, 'full')

    const early = sign(store, permit, 'approve', issuer)
    assert.equal(early.status, 409)
    assert.match(early.error, /receiver must sign the request first/)

    const incomplete = sign(store, permit, 'request', receiver)
    assert.equal(incomplete.status, 400)
    assert.ok(incomplete.missing.some((item) => /starts and ends/.test(item)))

    permit = fillRequest(store, record.id)
    const wrongRole = sign(store, permit, 'request', quality)
    assert.equal(wrongRole.status, 403)
    const stale = sign(store, { record: { ...permit.record, version: permit.record.version - 1 } }, 'request', receiver)
    assert.equal(stale.status, 409)
    const badImage = store.permits.signPermit(record.id, { slot: 'request', expectedVersion: permit.record.version, method: 'drawn', image: 'data:image/png;base64,AAAA' }, receiver)
    assert.equal(badImage.status, 400)
    const emptyTyped = store.permits.signPermit(record.id, { slot: 'request', expectedVersion: permit.record.version, method: 'typed', typedName: ' ' }, receiver)
    assert.equal(emptyTyped.status, 400)

    const requested = sign(store, permit, 'request', receiver)
    assert.equal(requested.ok, true, requested.error)
    permit = requested.permit
    assert.equal(permit.record.status, 'Submitted')
    const requestSignature = permit.signatures.find((signature) => signature.slot === 'request')
    assert.equal(requestSignature.signerName, 'Suresh K.')
    assert.equal(requestSignature.signerRole, 'supervisor')
    assert.equal(requestSignature.method, 'drawn')
    assert.match(requestSignature.contentHash, /^[0-9a-f]{64}$/)
    assert.match(requestSignature.fingerprint, /^[0-9A-F]{4} [0-9A-F]{4} [0-9A-F]{4} [0-9A-F]{4}$/)
    assert.ok(requestSignature.image.startsWith('data:image/png;base64,'))

    // Once requested, the receiver can no longer change the permit.
    const lockedEdit = store.permits.savePermitDocument(record.id, { expectedVersion: permit.record.version, record: { location: 'Somewhere else' } }, receiver)
    assert.equal(lockedEdit.status, 403)
    const again = sign(store, permit, 'request', receiver)
    assert.equal(again.status, 409)
    const selfCheck = sign(store, permit, 'check', person('suresh.k', 'safety_officer', 'Suresh K.'))
    assert.equal(selfCheck.status, 403)
    assert.match(selfCheck.error, /different person/)

    const unanswered = sign(store, permit, 'check', officer)
    assert.equal(unanswered.status, 400)
    assert.ok(unanswered.missing.some((item) => /checklist/.test(item)))

    const mandatory = permit.document.checklist.find((item) => item.mandatory)
    const naMandatory = store.permits.savePermitDocument(record.id, { expectedVersion: permit.record.version, checklist: [{ id: mandatory.id, answer: 'na' }] }, officer)
    assert.equal(naMandatory.status, 400)
    assert.match(naMandatory.details.join(' '), /mandatory, so it cannot be N\/A/)

    permit = answerAll(store, record.id, officer)
    const checked = sign(store, permit, 'check', officer, { method: 'typed', typedName: 'Meera S.', image: undefined })
    assert.equal(checked.ok, true, checked.error)
    permit = checked.permit
    assert.equal(permit.record.status, 'Safety checked')
    assert.equal(permit.signatures.find((signature) => signature.slot === 'check').typedName, 'Meera S.')

    const checkerApproves = sign(store, permit, 'approve', person('meera.s', 'safety_manager', 'Meera S.'))
    assert.equal(checkerApproves.status, 403)
    const requesterApproves = sign(store, permit, 'approve', person('suresh.k', 'safety_manager', 'Suresh K.'))
    assert.equal(requesterApproves.status, 403)
    const officerApproves = sign(store, permit, 'approve', person('someone.else', 'safety_officer', 'Someone'))
    assert.equal(officerApproves.status, 403, 'a safety officer cannot issue permits')

    const approved = sign(store, permit, 'approve', issuer)
    assert.equal(approved.ok, true, approved.error)
    assert.equal(approved.permit.record.status, 'Approved')
    assert.deepEqual(approved.permit.signatures.map((signature) => signature.slot), ['request', 'check', 'approve'])
    assert.notEqual(approved.permit.signatures[0].contentHash, approved.permit.signatures[1].contentHash, 'the checklist answers changed the contents between the two signatures')
  } finally {
    store.close()
  }
})

test('approval is refused while a mandatory item is not ticked Yes', () => {
  const store = createStore(':memory:')
  try {
    const record = createPermit(store)
    let permit = fillRequest(store, record.id)
    permit = sign(store, permit, 'request', receiver).permit
    const firstMandatory = permit.document.checklist.find((item) => item.mandatory)
    permit = answerAll(store, record.id, officer, (item) => (item.id === firstMandatory.id ? 'no' : 'yes'))
    const checked = sign(store, permit, 'check', officer)
    assert.equal(checked.ok, true, 'the check only needs every item answered, with a reason for each No')
    permit = checked.permit

    const blocked = sign(store, permit, 'approve', issuer)
    assert.equal(blocked.status, 400)
    assert.equal(blocked.error, 'Approval is blocked.')
    assert.match(blocked.missing[0], /1 mandatory checklist item is not ticked "Yes"/)
    assert.equal(store.getRecord(record.id).status, 'Safety checked')
    assert.equal(permit.can.sign.find((entry) => entry.slot === 'approve').allowed, false)

    // Unsafe gas also blocks approval.
    const shortReason = store.permits.actOnPermit(record.id, { action: 'reject_permit', expectedVersion: permit.record.version, reason: 'no' }, issuer)
    assert.equal(shortReason.status, 400)
    const rejected = store.permits.actOnPermit(record.id, { action: 'reject_permit', expectedVersion: permit.record.version, reason: 'Fire blanket is missing on the cable tray' }, issuer)
    assert.equal(rejected.ok, true, rejected.error)
    permit = rejected.permit
    assert.equal(permit.record.status, 'Draft')
    assert.equal(permit.signatures.length, 0, 'sending back cancels the signatures')
    assert.equal(permit.voided.length, 2)
    assert.equal(permit.progress.banner.title, 'Sent back for changes')

    const fixed = store.permits.savePermitDocument(record.id, {
      expectedVersion: permit.record.version,
      checklist: [{ id: firstMandatory.id, answer: 'yes', remark: '' }],
      data: { gasTests: [{ id: 'g2', at: new Date().toISOString(), o2: 18.2, lel: 12, testedBy: 'Meera S.' }] },
    }, receiver)
    assert.equal(fixed.ok, true, fixed.error)
    permit = sign(store, fixed.permit, 'request', receiver).permit
    permit = sign(store, permit, 'check', officer).permit
    const unsafeGas = sign(store, permit, 'approve', issuer)
    assert.equal(unsafeGas.status, 400)
    assert.ok(unsafeGas.missing.some((item) => /gas test is not safe/.test(item)))

    assert.equal(gasReadingResult({ o2: 20.9, lel: 0 }, 'Hot work').pass, true)
    assert.equal(gasReadingResult({ o2: 20.9, lel: 10 }, 'Hot work').pass, false)
    assert.equal(gasReadingResult({ o2: 20.9, lel: 0 }, 'Confined space').pass, false, 'confined space needs H2S and CO too')
    assert.equal(gasReadingResult({ o2: 23.6, lel: 0, h2s: 0, co: 0 }, 'Confined space').pass, false)
  } finally {
    store.close()
  }
})

test('permit steps run through the document: start, extend, suspend, hand back, close and expire', () => {
  const store = createStore(':memory:')
  try {
    const record = createPermit(store)
    let permit = fillRequest(store, record.id)
    permit = sign(store, permit, 'request', receiver).permit
    permit = answerAll(store, record.id, officer)
    permit = sign(store, permit, 'check', officer).permit
    permit = sign(store, permit, 'approve', issuer).permit

    // The general workflow route cannot skip the signatures.
    assert.deepEqual(getWorkflowActions(permit.record, 'org_admin'), [])
    const generic = store.transitionRecord(record.id, { action: 'activate_permit', expectedVersion: permit.record.version, evidence: { toolbox_talk_done: true, permit_displayed: true } }, { ...admin })
    assert.equal(generic.status, 409)
    assert.match(generic.error, /permit document/)

    const noEvidence = store.permits.actOnPermit(record.id, { action: 'activate_permit', expectedVersion: permit.record.version, evidence: { toolbox_talk_done: true } }, receiver)
    assert.equal(noEvidence.status, 400)
    const started = store.permits.actOnPermit(record.id, { action: 'activate_permit', expectedVersion: permit.record.version, evidence: { toolbox_talk_done: true, permit_displayed: true } }, receiver)
    assert.equal(started.ok, true, started.error)
    permit = started.permit
    assert.equal(permit.record.status, 'Active')

    const originalEnd = Date.parse(permit.document.data.validToAt)
    const tooLong = sign(store, permit, 'extension', issuer, { reason: 'Concrete pour delayed by rain', newValidToAt: new Date(originalEnd + 13 * HOUR).toISOString() })
    assert.equal(tooLong.status, 400)
    const ownExtension = sign(store, permit, 'extension', person('suresh.k', 'safety_manager', 'Suresh K.'), { reason: 'Concrete pour delayed by rain', newValidToAt: new Date(originalEnd + HOUR).toISOString() })
    assert.equal(ownExtension.status, 403)
    const extended = sign(store, permit, 'extension', issuer, { reason: 'Concrete pour delayed by rain', newValidToAt: new Date(originalEnd + 2 * HOUR).toISOString() })
    assert.equal(extended.ok, true, extended.error)
    permit = extended.permit
    assert.equal(Date.parse(permit.document.data.validToAt), originalEnd + 2 * HOUR)
    assert.equal(permit.record.meta.validTo, isoToLocalText(permit.document.data.validToAt, 'Asia/Kolkata'))
    assert.equal(permit.signatures.find((signature) => signature.slot === 'extension').detail.extensionNumber, 1)

    const suspended = store.permits.actOnPermit(record.id, { action: 'suspend_permit', expectedVersion: permit.record.version, reason: 'Gas alarm near the work spot' }, officer)
    assert.equal(suspended.permit.record.status, 'Suspended')
    assert.equal(suspended.permit.progress.banner.title, 'Work is stopped')
    const resumed = store.permits.actOnPermit(record.id, { action: 'resume_permit', expectedVersion: suspended.permit.record.version, reason: 'Area ventilated and gas test passed', evidence: { conditions_rechecked: true } }, issuer)
    assert.equal(resumed.ok, true, resumed.error)
    permit = resumed.permit

    const closeFirst = sign(store, permit, 'closure', officer)
    assert.equal(closeFirst.status, 409)
    assert.match(closeFirst.error, /hand back/)
    const handedBack = sign(store, permit, 'handback', receiver, { reason: 'Work completed, area cleared' })
    assert.equal(handedBack.ok, true, handedBack.error)
    permit = handedBack.permit
    assert.equal(permit.record.status, 'Active')
    assert.equal(permit.progress.steps.find((step) => step.key === 'handback').state, 'done')
    const extendAfterHandBack = sign(store, permit, 'extension', issuer, { reason: 'More work found on site', newValidToAt: new Date(originalEnd + 3 * HOUR).toISOString() })
    assert.equal(extendAfterHandBack.status, 409)
    const selfClose = sign(store, permit, 'closure', person('suresh.k', 'safety_officer', 'Suresh K.'))
    assert.equal(selfClose.status, 403)
    const closed = sign(store, permit, 'closure', officer)
    assert.equal(closed.ok, true, closed.error)
    permit = closed.permit
    assert.equal(permit.record.status, 'Closed')
    assert.ok(permit.progress.steps.every((step) => step.state === 'done'))
    const afterClose = store.permits.savePermitDocument(record.id, { expectedVersion: permit.record.version, data: { precautions: 'x' } }, admin)
    assert.equal(afterClose.status, 403)

    // History keeps every step in order, with who did it.
    const history = store.getWorkflowHistory(record.id, [PROJECT]).map((event) => event.action).reverse()
    assert.deepEqual(history, ['request_permit', 'safety_check_permit', 'approve_permit', 'activate_permit', 'extend_permit', 'suspend_permit', 'resume_permit', 'hand_back_permit', 'close_permit'])
    assert.equal(permit.history[0].actorName, 'meera.s')
    assert.equal(permit.history[0].label, 'Permit closed')
    const audit = store.listAuditEvents([PROJECT], 50).filter((event) => event.recordId === record.id)
    assert.equal(audit.length, 9)
    const notifications = store.listNotifications([PROJECT]).filter((item) => item.title.startsWith(record.code))
    assert.ok(notifications.some((item) => /needs a safety check/.test(item.title)))
    assert.ok(notifications.some((item) => /is approved/.test(item.title)))

    // Expiry: an approved permit whose end time has passed becomes Expired, then can be handed back and closed.
    const second = createPermit(store, { name: 'Hot work — cutting at Deck 6' })
    let other = fillRequest(store, second.id)
    other = sign(store, other, 'request', receiver).permit
    other = answerAll(store, second.id, officer)
    other = sign(store, other, 'check', officer).permit
    other = sign(store, other, 'approve', issuer).permit
    assert.deepEqual(store.permits.expireDuePermits(), [])
    const expired = store.permits.expireDuePermits(Date.now() + 9 * HOUR)
    assert.deepEqual(expired, [second.code])
    other = store.permits.getPermit(second.id, receiver)
    assert.equal(other.record.status, 'Expired')
    assert.equal(other.history[0].action, 'expire_permit')
    assert.equal(other.history[0].actorId, 'system')
    const startExpired = store.permits.actOnPermit(second.id, { action: 'activate_permit', expectedVersion: other.record.version, evidence: { toolbox_talk_done: true, permit_displayed: true } }, receiver)
    assert.equal(startExpired.status, 409)
    other = sign(store, other, 'handback', receiver).permit
    other = sign(store, other, 'closure', officer).permit
    assert.equal(other.record.status, 'Closed')

    const cancelledRecord = createPermit(store, { name: 'Hot work — not needed' })
    const draft = store.permits.getPermit(cancelledRecord.id, receiver)
    const cancelled = store.permits.actOnPermit(cancelledRecord.id, { action: 'cancel_permit', expectedVersion: draft.record.version, reason: 'Work moved to next week' }, receiver)
    assert.equal(cancelled.permit.record.status, 'Cancelled')
    assert.ok(cancelled.permit.progress.steps.every((step) => step.state === 'skipped'))
  } finally {
    store.close()
  }
})

test('older permits open as documents and local times round-trip in the site time zone', () => {
  assert.equal(localTextToIso('2026-12-19 08:00', 'Asia/Kolkata'), '2026-12-19T02:30:00.000Z')
  assert.equal(isoToLocalText('2026-12-19T02:30:00.000Z', 'Asia/Kolkata'), '2026-12-19 08:00')
  assert.equal(localTextToIso('2026-02-30 08:00', 'Asia/Kolkata'), '')
  assert.equal(localTextToIso('tomorrow', 'Asia/Kolkata'), '')

  const store = createStore(':memory:', { seed: true })
  try {
    const legacy = store.listRecords({ type: 'permit', query: 'PTW-2026-196' }).records[0]
    assert.equal(legacy.status, 'Pending approval')
    const permit = store.permits.getPermit(legacy.id, officer)
    assert.equal(permit.document.permitType, 'Confined space')
    assert.equal(permit.document.data.validFromAt, '2026-12-18T01:30:00.000Z')
    assert.equal(permit.progress.stage, 'Submitted')
    assert.equal(permit.progress.steps[0].state, 'done')
    assert.equal(permit.progress.steps[1].state, 'current')
    // Requested by suresh.k before e-signatures existed: still counts for separation of duties.
    const selfCheck = sign(store, permit, 'check', person('suresh.k', 'safety_officer', 'Suresh K.'))
    assert.equal(selfCheck.status, 403)
    const dashboard = store.getDashboard()
    assert.equal(dashboard.kpis.activePermits, 2)
    assert.ok(dashboard.stats.pendingPermitApprovals >= 1)
  } finally {
    store.close()
  }
})

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createNetServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolvePort(port))
    })
  })
}

async function startServer(name, env = {}) {
  const port = await freePort()
  const child = spawn(process.execPath, [resolve(root, 'server/index.mjs')], {
    cwd: root,
    env: {
      ...process.env, OLLAMA_MODEL: '', AGENT_PROVIDER: '', SENTRAVA_AI_BASE_URL: '', SENTRAVA_AI_MODEL: '', SENTRAVA_AI_API_KEY: '', SENTRAVA_AI_CHAT: '', WHATSAPP_AGENT: '', WHATSAPP_WEBHOOK_PORT: '', HOST: '', SENTRAVA_SERVE_APP: '',
      SENTRAVA_DEMO_SIGN_IN: '', SENTRAVA_WORKSPACE_FILE: 'none', DEEPSEEK_API_KEY: '', ...env,
      SENTRAVA_DB_PATH: join(tempDir, `${name}.sqlite`), WHATSAPP_TUNNEL_INFO: join(tempDir, `${name}-tunnel.json`), API_PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (chunk) => { output += chunk })
  child.stderr.on('data', (chunk) => { output += chunk })
  children.push(child)
  const baseUrl = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${name} server exited early (${child.exitCode}): ${output}`)
    try {
      const response = await fetch(`${baseUrl}/api/health`)
      if (response.ok) return { baseUrl }
    } catch { /* not listening yet */ }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100))
  }
  throw new Error(`${name} server did not start in time: ${output}`)
}

async function api(baseUrl, path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'x-project-id': PROJECT,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  return { status: response.status, data }
}

test('permit documents over HTTP: signed by three people, checklist upload, and role checks', async () => {
  const server = await startServer('permits-http', { SENTRAVA_AUTH_REQUIRED: 'true' })
  const login = async (username) => {
    const result = await api(server.baseUrl, '/api/auth/login', { method: 'POST', body: { username, password: 'Sentrava@2026' } })
    assert.equal(result.status, 200, `login ${username}`)
    return result.data.token
  }
  const adminToken = await login('admin')
  const officerToken = await login('safety.officer')
  const managerToken = await login('safety.manager')
  const contractorToken = await login('contractor')

  const created = await api(server.baseUrl, '/api/records', {
    method: 'POST', token: adminToken,
    body: {
      module: 'Permit to Work', type: 'permit', name: 'Electrical isolation at DB-3', owner: 'Logesh Kannan', status: 'Draft', date: '2026-12-31',
      location: 'Block C · Level 4', description: 'Replace the incomer breaker in DB-3.', meta: { permitType: 'Electrical', workParty: 'MEP Team 2', risk: 'High' },
    },
  })
  assert.equal(created.status, 201)
  const id = created.data.record.id

  const denied = await api(server.baseUrl, `/api/permits/${id}`, { token: contractorToken })
  assert.equal(denied.status, 403)
  const generic = await api(server.baseUrl, `/api/records/${id}/transitions`, { method: 'POST', token: adminToken, body: { action: 'request_permit', expectedVersion: 1 } })
  assert.equal(generic.status, 409)

  let permit = (await api(server.baseUrl, `/api/permits/${id}`, { token: adminToken })).data.permit
  assert.equal(permit.type.title, 'Electrical Work Permit (LOTO)')
  assert.equal(permit.document.data.isolationRequired, true)
  assert.equal(permit.org.timeZone, 'Asia/Kolkata')

  const stale = await api(server.baseUrl, `/api/permits/${id}/document`, { method: 'PUT', token: adminToken, body: { expectedVersion: permit.record.version + 3, data: { equipment: 'Insulated tools' } } })
  assert.equal(stale.status, 409)
  const saved = await api(server.baseUrl, `/api/permits/${id}/document`, {
    method: 'PUT', token: adminToken,
    body: {
      expectedVersion: permit.record.version,
      data: {
        validFromAt: new Date(Date.now() - 5 * 60000).toISOString(), validToAt: new Date(Date.now() + 6 * HOUR).toISOString(),
        workers: [{ name: 'Karthik', idNo: 'WRK-2001' }], isolations: [{ id: 'iso1', point: 'DB-3 incomer', kind: 'Electrical', lockNo: 'L-14', tagNo: 'T-14', isolatedBy: 'Karthik', verified: true }],
      },
    },
  })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  permit = saved.data.permit
  const requested = await api(server.baseUrl, `/api/permits/${id}/sign`, { method: 'POST', token: adminToken, body: { slot: 'request', expectedVersion: permit.record.version, ...drawn } })
  assert.equal(requested.status, 200, JSON.stringify(requested.data))
  permit = requested.data.permit
  assert.equal(permit.signatures[0].signerName, 'Logesh Kannan')
  assert.equal(permit.signatures[0].signerRoleLabel, 'Organization Admin')

  const officerView = (await api(server.baseUrl, `/api/permits/${id}`, { token: officerToken })).data.permit
  assert.equal(officerView.can.edit, 'checklist')
  const answered = await api(server.baseUrl, `/api/permits/${id}/document`, {
    method: 'PUT', token: officerToken,
    body: { expectedVersion: officerView.record.version, checklist: officerView.document.checklist.map((item) => ({ id: item.id, answer: 'yes' })) },
  })
  assert.equal(answered.status, 200, JSON.stringify(answered.data))
  const checked = await api(server.baseUrl, `/api/permits/${id}/sign`, { method: 'POST', token: officerToken, body: { slot: 'check', expectedVersion: answered.data.permit.record.version, method: 'typed', typedName: 'Meera S.' } })
  assert.equal(checked.status, 200, JSON.stringify(checked.data))

  const selfApproval = await api(server.baseUrl, `/api/permits/${id}/sign`, { method: 'POST', token: adminToken, body: { slot: 'approve', expectedVersion: checked.data.permit.record.version, ...drawn } })
  assert.equal(selfApproval.status, 403)
  const approved = await api(server.baseUrl, `/api/permits/${id}/sign`, { method: 'POST', token: managerToken, body: { slot: 'approve', expectedVersion: checked.data.permit.record.version, ...drawn } })
  assert.equal(approved.status, 200, JSON.stringify(approved.data))
  assert.equal(approved.data.permit.record.status, 'Approved')
  assert.deepEqual(approved.data.permit.signatures.map((signature) => signature.signerName), ['Logesh Kannan', 'Meera S.', 'David Raj'])

  const history = await api(server.baseUrl, `/api/records/${id}/history`, { token: adminToken })
  assert.deepEqual(history.data.events.map((event) => event.action), ['approve_permit', 'safety_check_permit', 'request_permit'])
  assert.equal(history.data.events[0].actorId, 'safety.manager')

  const templates = await api(server.baseUrl, '/api/permit-checklists', { token: officerToken })
  assert.equal(templates.status, 200)
  assert.equal(templates.data.canManage, false)
  assert.equal(templates.data.templates.length, 8)
  const officerUpload = await api(server.baseUrl, '/api/permit-checklists/Electrical', { method: 'PUT', token: officerToken, body: { mode: 'merge', items: [{ text: 'Rubber mat is placed in front of the panel', mandatory: true }] } })
  assert.equal(officerUpload.status, 403)
  const upload = await api(server.baseUrl, `/api/permit-checklists/${encodeURIComponent('Work at height')}`, {
    method: 'PUT', token: managerToken,
    body: { mode: 'merge', sourceName: 'height.xlsx', items: [{ section: 'Company', text: 'Rescue plan is briefed before work at height', mandatory: true }] },
  })
  assert.equal(upload.status, 200, JSON.stringify(upload.data))
  assert.equal(upload.data.added, 1)
  const reset = await api(server.baseUrl, `/api/permit-checklists/${encodeURIComponent('Work at height')}`, { method: 'DELETE', token: managerToken })
  assert.equal(reset.status, 200)
  assert.equal(reset.data.removed, true)
})
