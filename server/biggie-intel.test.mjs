// Deterministic safety-intelligence helpers behind Biggie's ultra agent tools. Every fact in their
// output comes from the records and knowledge passed in; these tests never touch the network.
import test from 'node:test'
import assert from 'node:assert/strict'
import { areaKeyOf, permitReview, riskIntel, toolboxTalkFor } from './biggie-intel.mjs'

const TODAY = '2026-12-22'

const record = (overrides) => ({
  id: overrides.code, module: 'Test', name: 'Test record', status: 'Open', owner: 'Owner', date: '2026-12-30',
  priority: 'Medium', meta: {}, ...overrides,
})

test('areaKeyOf reduces a location to the site area people know', () => {
  assert.equal(areaKeyOf('Zone C · Sump 2'), 'Zone C')
  assert.equal(areaKeyOf('Level 18'), 'Level 18')
  assert.equal(areaKeyOf('Block B, Level 3'), 'Block B')
  assert.equal(areaKeyOf('Zone A · Deck 4'), 'Zone A')
  assert.equal(areaKeyOf('North Gate'), 'North Gate')
  assert.equal(areaKeyOf('Store 1'), 'Store 1')
  assert.equal(areaKeyOf(''), '')
  assert.equal(areaKeyOf(null), '')
})

test('riskIntel prioritises overdue, high-risk and permit exposure with a next step for each item', () => {
  const records = [
    record({ code: 'OBS-2026-066', type: 'observation', name: 'Missing toe board', priority: 'High', date: '2026-12-16', owner: 'Civil Zone 2', location: 'Level 18' }),
    record({ code: 'OBS-2026-061', type: 'observation', name: 'Unsecured cable', priority: 'Medium', date: '2026-12-18', owner: 'MEP Team 4', location: 'Zone C · Sump 2' }),
    record({ code: 'OBS-2026-001', type: 'observation', name: 'Closed item', status: 'Closed', priority: 'Critical', date: '2026-12-01', owner: 'Civil Zone 2', location: 'Level 18' }),
    record({ code: 'PTW-2026-196', type: 'permit', name: 'Confined space entry — Sump 2', status: 'Pending approval', priority: 'Critical', date: '2026-12-18', owner: 'Meera S.', location: 'Zone C · Sump 2' }),
    record({ code: 'PTW-2026-179', type: 'permit', name: 'Electrical isolation', status: 'Approved', priority: 'High', date: '2026-12-16', owner: 'Meera S.', location: 'Zone A · Deck 4' }),
    record({ code: 'PTW-2026-200', type: 'permit', name: 'Lifting operation', status: 'Approved', priority: 'High', date: '2026-12-24', owner: 'Arun Kumar', location: 'Zone B · Pier 4' }),
    record({ code: 'PTW-2026-201', type: 'permit', name: 'Hot work at Deck 4', status: 'Draft', priority: 'High', date: '2026-12-19', owner: 'Arun Kumar', location: 'Zone A · Deck 4' }),
    record({ code: 'INC-2026-004', type: 'incident', name: 'Hand injury', status: 'Open', priority: 'High', date: '2026-12-20', owner: 'Safety', location: 'Zone A · Deck 2' }),
    record({ code: 'NCR-2026-018', type: 'ncr', name: 'Concrete cover', status: 'Open', priority: 'Medium', date: '2026-12-10', owner: 'QA', location: 'Block B, Level 3' }),
    record({ code: 'DOC-2026-001', type: 'document', name: 'Archive note', status: 'Open', priority: 'High', date: '2026-12-01', owner: 'QA', location: 'Metro Rail Depot' }),
    record({ code: 'TKT-2026-088', type: 'ticket', name: 'Access card', status: 'Open', priority: 'Low', date: '2026-12-27', owner: 'IT', location: 'All zones' }),
    record({ code: 'VEH-2026-034', type: 'vehicle', name: 'Tagged unsafe tipper', status: 'Tagged unsafe', priority: 'Medium', date: '2026-12-30', owner: 'Plant', location: 'East Gate' }),
    record({ code: 'LFT-2026-009', type: 'lifting', name: 'Lift plan review', status: 'Open', priority: 'Medium', date: '2026-12-23', owner: 'Lifting', location: 'Zone B · Pier 4' }),
    record({ code: 'TRN-2026-003', type: 'training', name: 'Induction refresher', status: 'Open', priority: 'Low', date: '2026-12-24', owner: 'HR', location: 'Induction Hall' }),
  ]
  const dashboard = { stats: { compliance: 87.1, complianceTarget: 95 } }
  const intel = riskIntel({ records, today: TODAY, projectName: 'Metro Rail Depot', dashboard, limit: 8 })

  assert.equal(intel.project, 'Metro Rail Depot')
  assert.equal(intel.date, TODAY)
  assert.equal(intel.totals.records, 14)
  assert.equal(intel.totals.open, 13, 'the closed observation is not outstanding')
  assert.equal(intel.totals.overdue, 7, 'overdue observations, permits, incident, NCR and document; not draft future or closed')
  assert.equal(intel.totals.highRiskOpen, 7)
  assert.equal(intel.compliance.percent, 87.1)
  assert.equal(intel.compliance.target, 95)

  assert.deepEqual(intel.overdue.items.map((item) => item.code).slice(0, 4), ['PTW-2026-196', 'DOC-2026-001', 'OBS-2026-066', 'PTW-2026-179'])
  assert.equal(intel.overdue.items.find((item) => item.code === 'OBS-2026-066').daysOverdue, 6)
  assert.equal(intel.overdue.oldestDays, 21, 'the 1 Dec document is 21 days past')
  assert.equal(intel.overdue.highRisk, 5)

  assert.deepEqual(intel.permits.pendingApproval.map((item) => item.code), ['PTW-2026-196'])
  assert.deepEqual(intel.permits.expiringWithin7Days.map((item) => item.code), ['PTW-2026-200'])
  assert.deepEqual(intel.permits.pastValidityLive.map((item) => item.code), ['PTW-2026-179'])

  assert.deepEqual(intel.upcomingNext7Days.map((item) => item.code), ['LFT-2026-009', 'TRN-2026-003', 'TKT-2026-088'])
  assert.equal(intel.upcomingNext7Days[0].inDays, 1)

  // Hotspots only use site-facing records in real areas, never admin registers, project names or "All zones".
  const spotAreas = intel.hotspots.map((spot) => spot.area)
  assert.ok(spotAreas.includes('Zone A'))
  assert.ok(spotAreas.includes('Level 18'))
  assert.ok(spotAreas.includes('Zone C'))
  for (const banned of ['Metro Rail Depot', 'All zones', 'Induction Hall']) assert.equal(spotAreas.includes(banned), false, banned)
  assert.equal(intel.hotspots.find((spot) => spot.area === 'Zone A').highRisk >= 1, true)
  assert.ok(intel.hotspots.every((spot) => spot.codes.length <= 5))

  const meera = intel.owners.find((item) => item.owner === 'Meera S.')
  assert.deepEqual(meera, { owner: 'Meera S.', open: 2, overdue: 2, highRisk: 2 })
  assert.equal(intel.owners[0].owner, 'Meera S.')

  const watch = Object.fromEntries(intel.watchlist.map((item) => [item.code, item]))
  assert.match(watch['PTW-2026-179'].why, /past its valid-until date \(2026-12-16\) while still Approved/)
  assert.match(watch['PTW-2026-179'].action, /Cancel it if work never started/)
  assert.match(watch['PTW-2026-196'].why, /waiting for approval \(Pending approval\) and its date \(2026-12-18\) has passed/)
  assert.match(watch['PTW-2026-196'].action, /Complete the safety check and approval/)
  assert.match(watch['PTW-2026-200'].why, /expires within 7 days/)
  assert.equal(watch['PTW-2026-201'], undefined, 'lower-scoring items fall below the 8-item watchlist')
  assert.match(watch['INC-2026-004'].action, /Start the investigation/)
  assert.match(watch['OBS-2026-066'].why, /past due 6 days/)
  assert.match(watch['OBS-2026-066'].action, /Chase the owner to fix and verify it/)
  assert.equal(watch['OBS-2026-001'], undefined, 'closed items are not watched')
  assert.equal(watch['TRN-2026-003'], undefined, 'low-priority due-next-week items stay out of the watchlist')

  // A wider watchlist also picks up the draft past its date and the item tagged unsafe.
  const wide = Object.fromEntries(riskIntel({ records, today: TODAY, projectName: 'Metro Rail Depot', limit: 12 }).watchlist.map((item) => [item.code, item]))
  assert.match(wide['PTW-2026-201'].why, /still a draft past its date \(2026-12-19\)/)
  assert.match(wide['VEH-2026-034'].why, /tagged unsafe/)
  assert.match(wide['VEH-2026-034'].action, /Keep it out of use until it is repaired/)

  // Roles only see what they may view; the limit caps list sizes.
  const hidden = riskIntel({ records, today: TODAY, projectName: 'Metro Rail Depot', canView: (type) => type !== 'observation', limit: 2 })
  assert.equal(hidden.totals.records, 11)
  assert.doesNotMatch(JSON.stringify(hidden), /OBS-2026/)
  assert.ok(hidden.watchlist.length <= 2)
  assert.ok(hidden.overdue.items.length <= 2)

  // Empty and missing inputs stay safe and honest.
  const empty = riskIntel({ records: [], today: TODAY, projectName: 'Empty Site' })
  assert.equal(empty.totals.records, 0)
  assert.equal(empty.overdue.oldestDays, 0)
  assert.deepEqual(empty.hotspots, [])
  assert.deepEqual(empty.watchlist, [])
})

test('toolboxTalkFor builds a sourced talk from the safety knowledge base and company checklist', () => {
  const talk = toolboxTalkFor('hot work toolbox talk')
  assert.equal(talk.kind, 'toolbox_talk')
  assert.equal(talk.topicId, 'hot-work')
  assert.equal(talk.source, 'Company permit checklist')
  assert.match(talk.whyItMatters, /sparks, flame or heat/i)
  assert.match(JSON.stringify(talk.beforeStart), /11 m/)
  assert.ok(talk.keyControls.length > 0 && talk.keyControls.length <= 5)
  assert.ok(talk.stopWorkIf.length > 0)
  assert.ok(talk.ppe.length > 0)
  assert.equal(talk.permit, 'Hot work')
  assert.equal(talk.checklist.form, 'Hot Work Permit')
  assert.equal(talk.checklist.source, 'Company permit checklist')
  assert.ok(talk.checklist.required.some((line) => /fire watcher/i.test(line)))
  assert.equal(talk.discussion.length, 3)

  const confined = toolboxTalkFor('confined space')
  assert.equal(confined.topicId, 'confined-space')
  assert.equal(confined.permit, 'Confined space')
  assert.match(confined.checklist.form, /Confined Space Entry Permit/)
  assert.match(JSON.stringify(talk), /fire/i)

  // A topic without a permit checklist still gives sourced guidance; the stemmer handles a plural/hyphen.
  const manual = toolboxTalkFor('manual-handling')
  assert.equal(manual.topicId, 'manual-handling')
  assert.match(manual.checklist.form, /General Work Permit/)

  const ppe = toolboxTalkFor('grinding PPE toolbox talk')
  assert.equal(ppe.topicId, 'ppe-by-task')
  assert.equal(ppe.checklist, undefined)

  assert.deepEqual(toolboxTalkFor(''), { error: 'topic is required.' })
  const none = toolboxTalkFor('xyzzy nonsense')
  assert.match(none.error, /No safety topic matches/)
})

test('permitReview checks status, date, company checklist and guidance for one permit', () => {
  const pending = permitReview(record({
    code: 'PTW-2026-196', type: 'permit', name: 'Confined space entry — Sump 2', status: 'Pending approval', priority: 'Critical',
    date: '2026-12-18', owner: 'Meera S.', location: 'Zone C · Sump 2', meta: { permitType: 'Confined space', risk: 'Critical' },
  }), { today: TODAY })
  assert.equal(pending.permit.code, 'PTW-2026-196')
  assert.equal(pending.permitType, 'Confined space')
  assert.equal(pending.statusCheck.waitingForApproval, true)
  assert.equal(pending.statusCheck.overdue, true)
  assert.equal(pending.statusCheck.daysOverdue, 4)
  assert.equal(pending.statusCheck.pastValidity, false)
  assert.equal(pending.statusCheck.expiringSoon, false)
  assert.match(pending.statusCheck.notes.join(' '), /Waiting for approval \(Pending approval\)/)
  assert.match(pending.statusCheck.notes.join(' '), /Past its date \(2026-12-18\)/)
  assert.equal(pending.checklist.form, 'Confined Space Entry Permit (form CG-ORG-SFT-P-08-00)')
  assert.equal(pending.checklist.source, 'Company permit checklist')
  assert.ok(pending.checklist.required.some((line) => /gas/i.test(line)))
  assert.equal(pending.guidance.kind, 'guidance')
  assert.equal(pending.guidance.source, 'Company permit checklist')
  assert.ok(pending.guidance.stopWork.length > 0)
  assert.ok(pending.permit.details.length > 0)

  const livePast = permitReview(record({
    code: 'PTW-2026-179', type: 'permit', name: 'Electrical isolation', status: 'Approved', priority: 'High', date: '2026-12-16',
  }), { today: TODAY })
  assert.equal(livePast.permitType, 'Electrical')
  assert.equal(livePast.statusCheck.pastValidity, true)
  assert.equal(livePast.statusCheck.overdue, true)
  assert.match(livePast.statusCheck.notes.join(' '), /Past its valid-until date \(2026-12-16\) while still Approved/)
  assert.match(livePast.statusCheck.notes.join(' '), /Work must stop/)
  assert.match(livePast.checklist.form, /Electrical Work Permit/)

  const expiring = permitReview(record({
    code: 'PTW-2026-200', type: 'permit', name: 'Crane lifting operation', status: 'Approved', date: '2026-12-24', meta: { permitType: 'Lifting' },
  }), { today: TODAY })
  assert.equal(expiring.statusCheck.expiringSoon, true)
  assert.equal(expiring.statusCheck.pastValidity, false)
  assert.match(expiring.statusCheck.notes.join(' '), /Expires within 7 days \(2026-12-24\)/)
  assert.match(expiring.checklist.form, /Lifting Work Permit/)

  const suspended = permitReview(record({
    code: 'PTW-2026-210', type: 'permit', name: 'Excavation near Gate 2', status: 'Suspended', date: '2026-12-30',
  }), { today: TODAY })
  assert.equal(suspended.permitType, 'Excavation')
  assert.match(suspended.statusCheck.notes.join(' '), /Suspended\. Work stays stopped/)

  const expired = permitReview(record({
    code: 'PTW-2026-211', type: 'permit', name: 'Hot work welding', status: 'Expired', date: '2026-12-18',
  }), { today: TODAY })
  assert.match(expired.statusCheck.notes.join(' '), /Marked Expired but not closed/)

  const draft = permitReview(record({
    code: 'PTW-2026-201', type: 'permit', name: 'Hot work — welding at Deck 4', status: 'Draft', date: '2026-12-19', meta: { permitType: 'Hot work' },
  }), { today: TODAY })
  assert.equal(draft.permitType, 'Hot work')
  assert.match(draft.statusCheck.notes.join(' '), /Still a draft past its date \(2026-12-19\)/)

  const fine = permitReview(record({
    code: 'PTW-2026-220', type: 'permit', name: 'Work at height — facade access', status: 'Approved', date: '2027-01-15', meta: { permitType: 'Work at height' },
  }), { today: TODAY })
  assert.equal(fine.statusCheck.overdue, false)
  assert.equal(fine.statusCheck.expiringSoon, false)
  assert.deepEqual(fine.statusCheck.notes, ['No status or date warning from the recorded values.'])
  assert.match(fine.checklist.form, /Work at Height Permit/)

  const unmatched = permitReview(record({ code: 'PTW-2026-230', type: 'permit', name: 'zzz qqq', status: 'Approved', date: '2027-01-15' }), { today: TODAY })
  assert.equal(unmatched.permitType, null)
  assert.equal(unmatched.checklist, undefined)
  assert.match(unmatched.note, /No company permit type matched/)

  assert.deepEqual(permitReview(record({ code: 'OBS-2026-066', type: 'observation' }), { today: TODAY }), { error: 'Not a permit record.' })
  assert.deepEqual(permitReview(null, { today: TODAY }), { error: 'Not a permit record.' })
})
