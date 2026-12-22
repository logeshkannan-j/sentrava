import type { DashboardData } from '../../lib/types'
import type { BiggieMood } from './biggie-mood'

/** "Work permit" reads "work permit" inside a sentence; a leading short form such as "NCR" stays as it is. */
const midSentence = (label: string) => (/^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label)

/**
 * What Biggie says on his own: a greeting, a question about the page you open, a question about the section
 * you tap, and insights from the project's live figures. Each one offers a few ready-made questions (or a
 * page to open) and "Not now". The same page questions are what the chat suggests when the server has no
 * briefing to offer.
 */
export interface TipAction {
  label: string
  kind: 'ask' | 'chat' | 'navigate' | 'dismiss'
  /** The question to ask (`ask`) or the page to open (`navigate`). */
  value?: string
}

export interface BiggieTip {
  id: string
  text: string
  /** A short heading above the text: the page or section the tip is about. */
  title?: string
  /** How Biggie stands once he has said it: pointing at what it is about, or at rest. */
  mood: BiggieMood
  actions: TipAction[]
  priority: number
  /** Pages (menu keys) the tip is most useful on. */
  pages?: string[]
}

export interface BiggieTopic {
  label: string
  prompt: string
}

/** The topics Biggie offers in his greeting. */
export const BIGGIE_TOPICS: BiggieTopic[] = [
  { label: 'What needs attention today', prompt: 'What needs my attention on site today, and what should I check first?' },
  { label: 'Permit status', prompt: 'Show the permit status: active permits, permits waiting for approval and anything expiring today.' },
  { label: 'Who is on site', prompt: 'How many workers are on site right now, by contractor, and is anyone missing an induction?' },
]

type Stats = Partial<DashboardData['stats']>

const plural = (count: number, word: string, many = `${word}s`) => `${count} ${count === 1 ? word : many}`
const positive = (value: number | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0
const ask = (label: string, value: string): TipAction => ({ label, kind: 'ask', value })
const notNow: TipAction = { label: 'Not now', kind: 'dismiss' }

/**
 * A first name to greet with, skipping account ids such as "local-developer". The companion passes a name
 * only for someone who signed in, so the local account ("Local admin") is greeted without one.
 */
function firstName(name?: string | null) {
  const first = String(name ?? '').trim().split(/\s+/)[0] ?? ''
  return /^\p{L}[\p{L}'.]*$/u.test(first) ? first : ''
}

/** The greeting when Biggie first appears: who he is, and a few things he can help with. */
export function greetingTip(name?: string | null): BiggieTip {
  const first = firstName(name)
  return {
    id: 'greeting', priority: 100, mood: 'idle', title: 'Site safety assistant',
    text: `Hello${first ? ` ${first}` : ''}. I’m Biggie. Ask me about this page, or choose a topic.`,
    actions: [...BIGGIE_TOPICS.map((topic) => ask(topic.label, topic.prompt)), notNow],
  }
}

export interface PageInfo {
  key: string
  label: string
  kind: string
  group: string
}

const RECORD_WORDS: Record<string, string> = {
  safety: 'records',
  workforce: 'records',
  security: 'passes and records',
}

/** A question about the page the person has just opened, using live figures where they help. */
export function pageTip(page: PageInfo, stats?: Stats | null): BiggieTip | null {
  const id = `page:${page.key}`
  const base = { id, priority: 80, mood: 'point' as BiggieMood, title: page.label, pages: [page.key] }
  const s = stats ?? {}
  switch (page.key) {
    case 'ai':
      return null
    case 'dashboard':
      return {
        ...base,
        text: 'This is the site’s safety overview. Shall I go through today’s briefing, or what needs attention first?',
        actions: [ask('Today’s safety briefing', 'Give me today’s safety briefing'), ask('What needs attention', 'What needs my attention right now on site?'), notNow],
      }
    case 'monthly-report':
      return {
        ...base,
        text: 'This is the monthly safety report. Shall I summarise it, or list what to fix first next month?',
        actions: [ask('Summarise this month', 'Summarise this month’s safety report'), ask('What to fix next month', 'Based on the monthly safety report, what should we fix first next month?'), notNow],
      }
    case 'command-centre':
      return {
        ...base,
        text: 'This is what is happening on site now. Shall I check the gates, alerts and approvals for anything unusual?',
        actions: [ask('Anything unusual', 'Is anything unusual right now at the gates, in alerts or in approvals?'), ask('Gate summary', 'Summarise gate activity today: entries, exits, visitors and vehicles.'), notNow],
      }
    case 'project-overview':
      return {
        ...base,
        text: 'This is the site map. I can list active permits and open incidents by zone, or show the emergency points.',
        actions: [ask('Permits and incidents by zone', 'List the active permits and open incidents on this project by zone.'), ask('Emergency points', 'Where are the emergency assembly points and first-aid stations on this project?'), notNow],
      }
    case 'departments':
      return {
        ...base,
        text: 'These are the department dashboards. Shall I find the department with the most overdue or pending work?',
        actions: [ask('Most overdue work', 'Which department has the most overdue or pending records right now?'), ask('Each department’s work', 'Summarise the workload for each department.'), notNow],
      }
    case 'projects':
      return {
        ...base,
        text: 'These are your projects. Shall I compare their safety figures?',
        actions: [ask('Compare projects', 'Compare the safety performance of my projects: incidents, observations and compliance.'), notNow],
      }
    case 'permits': {
      const pending = positive(s.pendingPermitApprovals) ? s.pendingPermitApprovals : 0
      const expiring = positive(s.expiringPermits) ? s.expiringPermits : 0
      const facts = [pending ? `${plural(pending, 'permit')} waiting for approval` : '', expiring ? `${expiring} expiring soon` : ''].filter(Boolean).join(' and ')
      return {
        ...base,
        text: facts ? `${facts[0].toUpperCase()}${facts.slice(1)}. Shall I check them?` : 'Shall I check approvals and expiry dates, or help you draft a permit?',
        actions: [
          ask('Rank waiting permits by risk', 'Which permits are waiting for approval? Rank them by risk and tell me what to check first.'),
          ask('What expires soon', 'Which permits are expiring soon, and who needs to renew or close them?'),
          ask('Draft a permit', 'Help me draft a new permit to work for this project. Ask me for the details one at a time.'),
          notNow,
        ],
      }
    }
    case 'incidents':
      return {
        ...base,
        text: positive(s.openIncidents) ? `${plural(s.openIncidents, 'incident')} ${s.openIncidents === 1 ? 'is' : 'are'} open. Shall I summarise them, or help you report a new one?` : 'Do you need to report an incident, or check the open ones?',
        actions: [ask('Report an incident', 'Help me report an incident. Ask me for the details one at a time.'), ask('Open incidents', 'Summarise the open incidents and their next steps.'), notNow],
      }
    case 'observations':
      return {
        ...base,
        text: positive(s.openObservationsOverdue) ? `${plural(s.openObservationsOverdue, 'observation')} ${s.openObservationsOverdue === 1 ? 'is' : 'are'} overdue. Shall I find who owns ${s.openObservationsOverdue === 1 ? 'it' : 'them'}?` : 'Shall I find the overdue observations, or help you report a new one?',
        actions: [ask('Overdue and who owns them', 'Which observations are overdue, and who owns each one?'), ask('Report an observation', 'Help me report a safety observation. Ask me for the details one at a time.'), notNow],
      }
    case 'inspections':
      return {
        ...base,
        text: 'Shall I list the inspections due this week, or the checks that found problems?',
        actions: [ask('Due this week', 'Which inspections are due this week, and which are overdue?'), ask('Checks with problems', 'Which recent inspections found problems, and what actions are still open?'), notNow],
      }
    case 'ncr':
      return {
        ...base,
        text: positive(s.openNcr) ? `${plural(s.openNcr, 'NCR')} ${s.openNcr === 1 ? 'is' : 'are'} open. Shall I check which are closest to their due date?` : 'Shall I check which corrective actions are closest to their due date?',
        actions: [ask('Closest to their due date', 'Which open NCRs are closest to their due date?'), notNow],
      }
    case 'risk-assessments':
    case 'jsa':
      return {
        ...base,
        text: 'Shall I find the ones due for review, or the highest remaining risks?',
        actions: [ask('Due for review', `Which ${page.label} records are due for review?`), ask('Highest risks', `Which ${page.label} records have the highest residual risk, and what controls are missing?`), notNow],
      }
    case 'workforce':
    case 'staff-directory':
    case 'worker-registration':
    case 'induction':
    case 'induction-documents':
    case 'training':
    case 'attendance':
    case 'identity-verification':
    case 'id-cards':
    case 'id-card-control':
      return {
        ...base,
        text: positive(s.workforceInside) ? `${plural(s.workforceInside, 'person', 'people')} on site right now. Shall I give the headcount by contractor, or who is missing an induction?` : 'Shall I give the headcount by contractor, or who is missing an induction?',
        actions: [ask('Headcount by contractor', 'Give me today’s headcount by contractor.'), ask('Missing inductions', 'Which workers are missing an induction or have expired training?'), notNow],
      }
    case 'gate-dashboard':
    case 'worker-entry':
    case 'visitors':
    case 'vehicles':
    case 'materials':
    case 'access-control':
    case 'security-team':
      return {
        ...base,
        text: 'Shall I give today’s entries and exits, or who is still inside?',
        actions: [ask('Gate summary', 'Summarise gate activity today: entries, exits, visitors and vehicles.'), ask('Who is still inside', 'Who is still on site right now, and has anyone overstayed their shift?'), notNow],
      }
    case 'analytics':
    case 'reports':
    case 'predictive-risk':
      return {
        ...base,
        text: 'Shall I explain the main trends in plain words?',
        actions: [ask('Explain the trends', 'Explain the key safety trends on this project in plain words.'), ask('This week’s summary', 'Summarise this week’s safety performance with the key numbers.'), notNow],
      }
    case 'whatsapp':
    case 'email':
    case 'notifications':
      return {
        ...base,
        text: 'Shall I summarise the latest alerts and messages, and what needs action?',
        actions: [ask('Latest alerts', 'Summarise the latest alerts and notifications and what needs action.'), notNow],
      }
    default:
      break
  }
  if (page.key.startsWith('downloads')) {
    return {
      ...base, mood: 'idle',
      text: 'Looking for a form? Tell me the job and I will point you to the right one.',
      actions: [{ label: 'Find the right form', kind: 'chat' }, notNow],
    }
  }
  if (page.kind === 'records') {
    const what = RECORD_WORDS[page.group] ?? 'records'
    return {
      ...base,
      text: 'Shall I find what needs attention here, or help you draft a new one?',
      actions: [
        ask('What needs attention', `Which ${page.label} ${what} need attention right now (overdue, waiting for approval or high risk)?`),
        ask('Help me draft one', `Help me draft a new ${page.label} record for this project. Ask me for the details one at a time.`),
        notNow,
      ],
    }
  }
  return {
    ...base, mood: 'idle',
    text: 'Do you need help with anything on this page?',
    actions: [ask('Explain this page', `Explain the ${page.label} page in SENTRAVA and how to use it.`), notNow],
  }
}

/** A question about the section the person just tapped. */
export function areaTip(area: string, page: PageInfo): BiggieTip {
  return {
    id: `area:${page.key}:${area}`, priority: 85, mood: 'point', title: area, pages: [page.key],
    text: 'Shall I check what needs attention here, or explain this section?',
    actions: [
      ask('What needs attention here', `On the ${page.label} page, look at “${area}”. What needs my attention there?`),
      ask('Explain this section', `Explain the “${area}” section on the ${page.label} page and what its numbers mean.`),
      notNow,
    ],
  }
}

/** Insights from the project's live figures. */
export function buildTips({ stats, focusLabel }: { stats?: Stats | null; focusLabel?: string | null }): BiggieTip[] {
  const tips: BiggieTip[] = []
  if (stats) {
    if (positive(stats.pendingPermitApprovals)) {
      const n = stats.pendingPermitApprovals
      tips.push({
        id: 'permits-pending', priority: 90, mood: 'point', title: 'Permit to work', pages: ['permits', 'dashboard', 'command-centre'],
        text: `${plural(n, 'permit')} ${n === 1 ? 'is' : 'are'} waiting for approval. Shall I rank ${n === 1 ? 'it' : 'them'} by risk?`,
        actions: [ask('Rank by risk', 'Which permits are waiting for approval? Rank them by risk and tell me what to check first.'), notNow],
      })
    }
    if (positive(stats.openObservationsOverdue)) {
      const n = stats.openObservationsOverdue
      tips.push({
        id: 'observations-overdue', priority: 85, mood: 'point', title: 'Observations', pages: ['observations', 'dashboard'],
        text: `${plural(n, 'observation')} ${n === 1 ? 'is' : 'are'} overdue. Shall I find who owns ${n === 1 ? 'it' : 'them'}?`,
        actions: [ask('Who owns them', 'Which observations are overdue, and who owns each one?'), notNow],
      })
    }
    if (positive(stats.expiringPermits)) {
      const n = stats.expiringPermits
      tips.push({
        id: 'permits-expiring', priority: 80, mood: 'point', title: 'Permit to work', pages: ['permits', 'dashboard'],
        text: `${plural(n, 'permit')} ${n === 1 ? 'expires' : 'expire'} soon. Shall I list ${n === 1 ? 'it' : 'them'} before the shift changes?`,
        actions: [ask('List them', 'Which permits are expiring soon, and who needs to renew or close them?'), notNow],
      })
    }
    if (positive(stats.openIncidents)) {
      const n = stats.openIncidents
      tips.push({
        id: 'incidents-open', priority: 75, mood: 'point', title: 'Incidents', pages: ['incidents', 'dashboard'],
        text: `${plural(n, 'incident')} ${n === 1 ? 'is' : 'are'} still open. Shall I summarise where ${n === 1 ? 'it stands' : 'they stand'}?`,
        actions: [ask('Summarise', 'Summarise the open incidents and their next steps.'), notNow],
      })
    }
    if (typeof stats.compliance === 'number' && typeof stats.complianceTarget === 'number' && stats.compliance < stats.complianceTarget) {
      tips.push({
        id: 'compliance-gap', priority: 70, mood: 'idle', title: 'Compliance', pages: ['dashboard', 'analytics'],
        text: `Compliance is ${stats.compliance}% against a ${stats.complianceTarget}% target. Shall I show what is pulling it down?`,
        actions: [ask('Show me', 'Why is compliance below target, and what should we fix first?'), notNow],
      })
    }
    if (positive(stats.openNcr)) {
      const n = stats.openNcr
      tips.push({
        id: 'ncr-open', priority: 50, mood: 'point', title: 'NCR and CAPA', pages: ['ncr'],
        text: `${plural(n, 'NCR')} ${n === 1 ? 'is' : 'are'} open. Shall I check which are closest to their due date?`,
        actions: [ask('Check NCRs', 'Which open NCRs are closest to their due date?'), notNow],
      })
    }
    if (stats.daysSinceLti != null && positive(stats.daysSinceLti) && stats.daysSinceLti >= 7) {
      tips.push({
        id: 'lti-streak', priority: 45, mood: 'idle', title: 'Safety record', pages: ['dashboard', 'analytics'],
        text: `${stats.daysSinceLti} days without a lost-time injury. Shall I add that to today’s briefing?`,
        actions: [ask('Brief me', 'Give me today’s safety briefing'), notNow],
      })
    }
    if (positive(stats.workforceInside)) {
      tips.push({
        id: 'headcount', priority: 40, mood: 'point', title: 'Workforce', pages: ['workforce', 'gate-dashboard', 'staff-directory', 'dashboard'],
        text: `${plural(stats.workforceInside, 'person', 'people')} ${stats.workforceInside === 1 ? 'is' : 'are'} on site right now. Shall I give the headcount by contractor?`,
        actions: [ask('Headcount', 'Give me today’s headcount by contractor.'), notNow],
      })
    }
  }
  if (focusLabel) {
    tips.push({
      id: `focus:${focusLabel}`, priority: 55, mood: 'point', title: focusLabel,
      text: `You are looking at ${midSentence(focusLabel)} records. Shall I summarise them and flag anything urgent?`,
      actions: [ask('Summarise', `Summarise the ${midSentence(focusLabel)} records for this project and flag anything urgent.`), notNow],
    })
  }
  tips.push({
    id: 'report-hazard', priority: 30, mood: 'idle', title: 'Report a hazard',
    text: 'Seen a hazard? Tell me in your own words and I will draft the record. Nothing is saved until you confirm.',
    actions: [{ label: 'Report a hazard', kind: 'chat' }, notNow],
  })
  return tips
}

/** The most useful tip not yet seen, preferring ones about the page that is open. */
export function pickTip(tips: BiggieTip[], seen: ReadonlySet<string>, page?: string | null): BiggieTip | null {
  const unseen = tips.filter((tip) => !seen.has(tip.id))
  const score = (tip: BiggieTip) => tip.priority + (page && tip.pages?.includes(page) ? 50 : 0)
  return [...unseen].sort((a, b) => score(b) - score(a))[0] ?? null
}

/**
 * Questions to offer in the chat for the page the person is on: the page's own questions first, then the
 * everyday ones. Used when the server has no briefing to give.
 */
export function pageSuggestions(page: PageInfo, stats?: Stats | null, limit = 4): Array<{ label: string; prompt: string }> {
  const fromPage = (pageTip(page, stats)?.actions ?? [])
    .filter((action): action is TipAction & { value: string } => action.kind === 'ask' && Boolean(action.value))
    .map((action) => ({ label: action.label, prompt: action.value }))
  const everyday = [
    { label: 'Today’s safety briefing', prompt: 'Give me today’s safety briefing' },
    { label: 'What needs attention', prompt: 'What needs my attention right now on site?' },
    { label: 'Permit status', prompt: 'Show permit status' },
    { label: 'Who is on site', prompt: 'Who is on site?' },
    { label: 'Report a hazard', prompt: 'Help me report a safety observation. Ask me for the details one at a time.' },
  ]
  const seen = new Set<string>()
  return [...fromPage, ...everyday].filter((item) => {
    const key = item.label.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, limit)
}
