// Biggie's and the WhatsApp agent's answers from a monthly safety report. Fictional data only.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generateAiReply } from './ai.mjs'
import { latestReportScore, monthName, reportAnswer, reportFacts, reportSnapshotLine } from './report-summary.mjs'
import { snapshotText } from './whatsapp-agent.mjs'

const report = {
  projectId: 'HB-PIER',
  month: '2026-03',
  title: 'Monthly Safety Performance Report – March 2026',
  source: 'harbour-point-march.pdf',
  updatedAt: '2026-04-02T09:00:00.000Z',
  data: {
    averageManpower: 140,
    daysWorked: 26,
    statistics: {
      manDays: { month: 3640, cumulative: 21000 },
      manHours: { month: 32760, cumulative: 189000 },
      safeManHours: { month: 32760, cumulative: 189000 },
      tbtSessions: { month: 4, cumulative: 40 },
      tbtAttendees: { month: 520, cumulative: 5100 },
      firstAid: { month: 2, cumulative: 9 },
      nearHits: { month: 1, cumulative: 4 },
    },
    manpowerTrend: [{ month: '2026-02', averageManpower: 150 }, { month: '2026-03', averageManpower: 140 }],
    scoreTrend: [{ month: '2026-02', score: 84 }, { month: '2026-03', score: null }],
    scoreBands: [{ label: 'Good', min: 81, max: 90 }, { label: 'Very good', min: 91, max: 100 }],
    observations: {
      month: { total: 200, closed: 180, open: 20 },
      tillDate: { total: 1500, closed: 1480, open: 20 },
      openAgeing: [{ label: 'Under 7 days', count: 20 }, { label: '7 days or older', count: 0 }],
      byHazard: [{ name: 'Housekeeping', count: 60 }, { name: 'Working at height', count: 90 }, { name: 'Lifting', count: 0 }],
    },
    ncr: { month: { total: 1, closed: 0, open: 1 }, tillDate: { total: 6, closed: 5, open: 1 } },
    walkThroughs: [{ label: 'Week 1', date: '2026-03-03' }, { label: 'Week 2', date: '' }],
  },
}

const stats = {
  compliance: 80, complianceTarget: 90, complianceDelta: 0, activePermits: 0, pendingPermitApprovals: 0, expiringPermits: 0,
  openObservations: 0, openNcr: 0, pendingNcr: 0, incidents: 0, openIncidents: 0, nearMiss: 0, lostTime: 0,
  workforceInside: 0, totalWorkforce: 0, closedNcr: 0, inspectionRate: 0, inspectionsCompleted: 0, inspectionsTotal: 0,
}
const dashboard = (withReport = true) => ({ stats, alerts: [], approvals: [], correctiveActions: [], expiringCertificates: [], monthlyReport: withReport ? report : null })
const ask = (message, { records = [], withReport = true } = {}) => generateAiReply({ message, dashboard: dashboard(withReport), records, projectName: 'Harbour Point' })

test('report helpers name months, find the latest score and leave out what the report lacks', () => {
  assert.equal(monthName('2026-03'), 'March 2026')
  assert.equal(monthName('nonsense'), 'nonsense')
  assert.deepEqual(latestReportScore(report.data), { month: '2026-02', score: 84, band: 'Good' })

  const text = reportAnswer(report, { projectName: 'Harbour Point' })
  assert.match(text, /^March 2026 monthly safety report for Harbour Point/)
  assert.match(text, /average 140 a day over 26 days worked \(down 10 on February\)/)
  assert.match(text, /200 raised, 180 closed \(90%\), 20 open, all 20 under 7 days old/)
  assert.match(text, /Most observed hazards: Working at height 90, Housekeeping 60/)
  assert.doesNotMatch(text, /Lifting/, 'a hazard with no observations is not listed')
  assert.match(text, /2 first-aid cases, 1 near hit\b/)
  assert.doesNotMatch(text, /fatalit|medical treatment/i, 'figures the report does not contain are left out, not shown as 0')
  assert.match(text, /Site safety score: 84 in February 2026 \(Good\); March not scored yet/)
  assert.match(text, /1 of 2 held; Week 2 not held/)
  assert.match(text, /1\. Close the 20 open observations/)
  assert.match(text, /Lift the site score from 84 to Very good \(91\+\)/)
})

test('Biggie briefs from the report when the live registers are empty', () => {
  const briefing = ask('Give me today’s safety briefing')
  assert.match(briefing.content, /March 2026 monthly safety report for Harbour Point/)
  assert.ok(briefing.meta.suggestedActions.some((action) => action.target === 'monthly-report'))

  assert.match(ask('How many first aid cases?').content, /Injuries: 2 first-aid cases/)
  assert.match(ask('What is our manpower?').content, /Manpower: average 140/)
  assert.match(ask('Show open observations').content, /no live register records for this yet/)
  assert.match(ask('NCR status').content, /1 raised this month; 6 since start, 1 still open/)
  assert.match(ask('What should we fix first next month?').content, /^What to focus on next, from the March 2026 monthly safety report/)
  assert.match(ask('hi').content, /March 2026 monthly safety report of Harbour Point/)
})

test('live records still answer register questions; the report answers questions about the month', () => {
  const records = [{ id: 'r1', code: 'OBS-2026-001', name: 'Loose planks on deck', type: 'observation', module: 'safety', status: 'Open', priority: 'High', owner: 'Site engineer', date: '2026-04-01', meta: {} }]
  assert.match(ask('Show open observations', { records }).content, /OBS-2026-001/)
  assert.match(ask('How many observations this month?', { records }).content, /From the March 2026 monthly safety report \(observations\)/)
  assert.match(ask('Show permit status').content, /Work Permit/, 'registers the report does not cover keep their live answer')
  assert.doesNotMatch(ask('Show the daily progress report').content, /monthly safety report/)
})

test('"show me those" after report figures says the report has totals, not a list', () => {
  const history = []
  for (const message of ['How many open observations are there?', 'show me those']) {
    const result = generateAiReply({ message, history: [...history], dashboard: dashboard(), records: [], projectName: 'Harbour Point' })
    history.push({ role: 'user', content: message }, { role: 'assistant', content: result.content, meta: result.meta })
  }
  const followUp = history.at(-1)
  assert.match(followUp.content, /^The March 2026 monthly safety report gives totals, not a list/)
  assert.match(followUp.content, /logged in the Observation register/)
  assert.ok(followUp.meta.suggestedActions.some((action) => action.action === 'navigate' && action.target === 'observations'))
})

test('without a report Biggie keeps its live-records answers', () => {
  const briefing = ask('Give me today’s safety briefing', { withReport: false })
  assert.match(briefing.content, /live position for Harbour Point/)
  assert.doesNotMatch(briefing.content, /monthly safety report/)
  assert.match(ask('hi', { withReport: false }).content, /working from the live records of Harbour Point/)
})

test('the WhatsApp snapshot quotes the report facts', () => {
  const facts = reportFacts(report)
  assert.equal(facts.month, 'March 2026')
  assert.deepEqual(facts.observationsThisMonth, { total: 200, closed: 180, open: 20 })
  assert.deepEqual(facts.walkThroughsNotHeld, ['Week 2'])
  assert.equal(facts.fatalities, undefined)
  assert.equal(reportSnapshotLine(facts), '- Monthly safety report, March 2026: average manpower 140, 32,760 safe man-hours, 200 observations (180 closed, 20 open), 2 first-aid cases, 1 near hit, 1 NCR open, latest score 84 (February 2026, Good)')
  assert.equal(reportSnapshotLine(null), '')

  const snapshot = snapshotText({ project: { name: 'Harbour Point', code: 'HB-PIER' }, stats: {}, monthlySafetyReport: facts }, '2026-04-02')
  assert.match(snapshot, /Monthly safety report, March 2026: average manpower 140/)
  assert.doesNotMatch(snapshotText({ project: { name: 'Harbour Point', code: 'HB-PIER' }, stats: {} }, '2026-04-02'), /Monthly safety report/)
})
