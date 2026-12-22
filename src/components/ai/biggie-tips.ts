import type { LucideIcon } from 'lucide-react'
import {
  AlertTriangle, BarChart3, ClipboardCheck, DoorOpen, Eye, FileBarChart, FileSearch, HardHat, HelpCircle, LifeBuoy, ListChecks,
  MessageCircle, PenLine, ShieldCheck, Sparkles, Timer, Users,
} from 'lucide-react'
import type { DashboardData } from '../../lib/types'
import type { BiggieMood } from './biggie-mood'

/**
 * What Biggie says on his own: a greeting with the topics he can help with, a question about each page
 * you open, a question about the section you tap, and insights from live project numbers. Every
 * suggestion offers one-tap actions that ask the assistant a ready-made question, open the chat or open
 * a page, plus "Not now".
 */
export interface TipAction {
  label: string
  kind: 'ask' | 'chat' | 'navigate' | 'dismiss'
  value?: string
  icon?: LucideIcon
}

export interface BiggieTip {
  id: string
  text: string
  /** Small heading above the text, such as the page or section the tip is about. */
  title?: string
  /** How Biggie reacts once the words are out. */
  mood: BiggieMood
  actions: TipAction[]
  priority: number
  /** Pages (navigation keys) the tip is most useful on. */
  pages?: string[]
}

export interface BiggieTopic {
  label: string
  icon: LucideIcon
  prompt: string
}

/** The topics Biggie offers in his greeting and on the Biggie page. */
export const BIGGIE_TOPICS: BiggieTopic[] = [
  { label: 'Safety queries', icon: ShieldCheck, prompt: 'What are the top safety risks on site today, and what should I check first?' },
  { label: 'Permit status', icon: HardHat, prompt: 'Show the permit status: active permits, permits waiting for approval and anything expiring today.' },
  { label: 'Reports & analytics', icon: FileBarChart, prompt: 'Summarise this week’s safety performance with the key numbers and trends.' },
  { label: 'Workforce info', icon: Users, prompt: 'How many workers are on site right now, by contractor, and is anyone missing an induction?' },
  { label: 'Site support', icon: LifeBuoy, prompt: 'I need help on site. What can you help me with, and how do I report a hazard or an incident?' },
]

type Stats = Partial<DashboardData['stats']>

const plural = (count: number, word: string, many = `${word}s`) => `${count} ${count === 1 ? word : many}`
const positive = (value: number | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0
const ask = (label: string, value: string, icon?: LucideIcon): TipAction => ({ label, kind: 'ask', value, icon })
const notNow: TipAction = { label: 'Not now', kind: 'dismiss' }

/** A first name to greet with, skipping account ids such as "local-developer". */
function firstName(name?: string | null) {
  const first = String(name ?? '').trim().split(/\s+/)[0] ?? ''
  return /^\p{L}[\p{L}'.]*$/u.test(first) ? first : ''
}

/** The greeting when Biggie arrives: who he is, and the topics he can help with. */
export function greetingTip(name?: string | null): BiggieTip {
  const first = firstName(name)
  return {
    id: 'greeting', priority: 100, mood: 'wave', title: 'Your AI safety assistant',
    text: `Hi${first ? ` ${first}` : ''}! I’m Biggie. Ask me anything about this page, or pick a topic:`,
    actions: [...BIGGIE_TOPICS.map((topic) => ask(topic.label, topic.prompt, topic.icon)), notNow],
  }
}

export interface PageInfo {
  key: string
  label: string
  kind: string
  group: string
}

const RECORD_GROUPS: Record<string, { what: string; icon: LucideIcon }> = {
  safety: { what: 'records', icon: ShieldCheck },
  workforce: { what: 'records', icon: Users },
  security: { what: 'passes and records', icon: DoorOpen },
}

/** A question about the page the person has just opened, using live numbers where they help. */
export function pageTip(page: PageInfo, stats?: Stats | null): BiggieTip | null {
  const id = `page:${page.key}`
  const base = { id, priority: 80, mood: 'point' as BiggieMood, title: page.label, pages: [page.key] }
  const s = stats ?? {}
  switch (page.key) {
    case 'ai':
      return null
    case 'dashboard':
      return {
        ...base, mood: 'talk',
        text: 'This is your safety overview. Want today’s briefing, or the things that need attention first?',
        actions: [ask('Today’s safety briefing', 'Give me today’s safety briefing', Sparkles), ask('What needs attention?', 'What needs my attention right now on site?', AlertTriangle), notNow],
      }
    case 'monthly-report':
      return {
        ...base, mood: 'talk',
        text: 'This is the monthly safety report. Want a short summary, or the things to fix first next month?',
        actions: [ask('Summarise this month', 'Summarise this month’s safety report', Sparkles), ask('What to fix next month', 'Based on the monthly safety report, what should we fix first next month?', AlertTriangle), notNow],
      }
    case 'command-centre':
      return {
        ...base,
        text: 'Live operations. Shall I flag anything unusual at the gates, in alerts or in approvals?',
        actions: [ask('Flag anything unusual', 'Is anything unusual right now at the gates, in alerts or in approvals?', AlertTriangle), ask('Gate summary', 'Summarise gate activity today: entries, exits, visitors and vehicles.', DoorOpen), notNow],
      }
    case 'project-overview':
      return {
        ...base,
        text: 'Looking at the site map? I can list active permits and open incidents by zone, or show the emergency points.',
        actions: [ask('Permits and incidents by zone', 'List the active permits and open incidents on this project by zone.', ShieldCheck), ask('Emergency points', 'Where are the emergency assembly points and first-aid stations on this project?', LifeBuoy), notNow],
      }
    case 'departments':
      return {
        ...base,
        text: 'Department dashboards. Want to know which department has the most overdue or pending work?',
        actions: [ask('Most overdue work', 'Which department has the most overdue or pending records right now?', Timer), ask('Summarise each department', 'Summarise the workload for each department.', ListChecks), notNow],
      }
    case 'projects':
      return {
        ...base,
        text: 'Your projects. Shall I compare their safety performance?',
        actions: [ask('Compare projects', 'Compare the safety performance of my projects: incidents, observations and compliance.', BarChart3), notNow],
      }
    case 'permits': {
      const pending = positive(s.pendingPermitApprovals) ? s.pendingPermitApprovals : 0
      const expiring = positive(s.expiringPermits) ? s.expiringPermits : 0
      const facts = [pending ? `${plural(pending, 'permit')} waiting for approval` : '', expiring ? `${expiring} expiring soon` : ''].filter(Boolean).join(' and ')
      return {
        ...base,
        text: facts ? `${facts[0].toUpperCase()}${facts.slice(1)}. Want me to check them?` : 'Want me to check approvals and expiry dates, or help you draft a permit?',
        actions: [
          ask('Rank pending by risk', 'Which permits are waiting for approval? Rank them by risk and tell me what to check first.', ShieldCheck),
          ask('What expires soon?', 'Which permits are expiring soon, and who needs to renew or close them?', Timer),
          ask('Draft a permit', 'Help me draft a new permit to work for this project. Ask me for the details step by step.', PenLine),
          notNow,
        ],
      }
    }
    case 'incidents':
      return {
        ...base,
        text: positive(s.openIncidents) ? `${plural(s.openIncidents, 'incident')} ${s.openIncidents === 1 ? 'is' : 'are'} open. Need a status summary, or to report a new one?` : 'Need to report an incident, or check the open cases?',
        actions: [ask('Report an incident', 'Help me report an incident. Ask me for the details step by step.', PenLine), ask('Open incidents summary', 'Summarise the open incidents and their next steps.', ListChecks), notNow],
      }
    case 'observations':
      return {
        ...base,
        text: positive(s.openObservationsOverdue) ? `${plural(s.openObservationsOverdue, 'observation')} ${s.openObservationsOverdue === 1 ? 'is' : 'are'} overdue. Shall I find the owners?` : 'Shall I find the overdue observations, or help you report a new one?',
        actions: [ask('Overdue and owners', 'Which observations are overdue, and who owns each one?', Eye), ask('Report an observation', 'Help me report a safety observation. Ask me for the details step by step.', PenLine), notNow],
      }
    case 'inspections':
      return {
        ...base,
        text: 'Want to see which inspections are due this week, or which checks found problems?',
        actions: [ask('Due this week', 'Which inspections are due this week, and which are overdue?', ClipboardCheck), ask('Checks with problems', 'Which recent inspections found problems, and what actions are still open?', AlertTriangle), notNow],
      }
    case 'ncr':
      return {
        ...base,
        text: positive(s.openNcr) ? `${plural(s.openNcr, 'NCR')} ${s.openNcr === 1 ? 'is' : 'are'} open. Shall I check which are closest to their due date?` : 'Shall I check which corrective actions are closest to their due date?',
        actions: [ask('Closest to due', 'Which open NCRs are closest to their due date?', Timer), notNow],
      }
    case 'risk-assessments':
    case 'jsa':
      return {
        ...base,
        text: 'Want me to find the ones due for review, or the highest residual risks?',
        actions: [ask('Due for review', `Which ${page.label} records are due for review?`, Timer), ask('Highest risks', `Which ${page.label} records have the highest residual risk, and what controls are missing?`, AlertTriangle), notNow],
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
        text: positive(s.workforceInside) ? `${plural(s.workforceInside, 'person', 'people')} on site right now. Want a headcount by contractor, or who is missing an induction?` : 'Want a headcount by contractor, or who is missing an induction?',
        actions: [ask('Headcount by contractor', 'Give me today’s headcount by contractor.', Users), ask('Missing inductions', 'Which workers are missing an induction or have expired training?', ClipboardCheck), notNow],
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
        text: 'Want today’s entries and exits, or who is still inside?',
        actions: [ask('Gate summary', 'Summarise gate activity today: entries, exits, visitors and vehicles.', DoorOpen), ask('Who is still inside?', 'Who is still on site right now, and has anyone overstayed their shift?', Users), notNow],
      }
    case 'analytics':
    case 'reports':
    case 'predictive-risk':
      return {
        ...base, mood: 'talk',
        text: 'Want the key trends explained in plain words?',
        actions: [ask('Explain the trends', 'Explain the key safety trends on this project in plain words.', BarChart3), ask('Weekly summary', 'Summarise this week’s safety performance with the key numbers.', FileBarChart), notNow],
      }
    case 'whatsapp':
    case 'email':
    case 'notifications':
      return {
        ...base, mood: 'talk',
        text: 'Shall I summarise the latest alerts and messages, and what needs action?',
        actions: [ask('Latest alerts', 'Summarise the latest alerts and notifications and what needs action.', MessageCircle), notNow],
      }
    default:
      break
  }
  if (page.key.startsWith('downloads')) {
    return {
      ...base, mood: 'talk',
      text: 'Looking for a form? Tell me the task and I’ll point you to the right download.',
      actions: [{ label: 'Find the right form', kind: 'chat', icon: FileSearch }, notNow],
    }
  }
  if (page.kind === 'records') {
    const group = RECORD_GROUPS[page.group]
    return {
      ...base,
      text: 'Want me to find what needs attention here, or help you draft a new one?',
      actions: [
        ask('What needs attention?', `Which ${page.label} ${group?.what ?? 'records'} need attention right now (overdue, pending approval or high risk)?`, group?.icon ?? AlertTriangle),
        ask('Help me draft one', `Help me draft a new ${page.label} record for this project. Ask me for the details step by step.`, PenLine),
        notNow,
      ],
    }
  }
  return {
    ...base, mood: 'talk',
    text: 'Need help with anything on this page?',
    actions: [ask('Explain this page', `Explain the ${page.label} page in SENTRAVA and how to use it.`, HelpCircle), notNow],
  }
}

/** A question about the section the person just tapped. */
export function areaTip(area: string, page: PageInfo): BiggieTip {
  return {
    id: `area:${page.key}:${area}`, priority: 85, mood: 'point', title: area, pages: [page.key],
    text: 'Want me to check what needs attention here, or explain this section?',
    actions: [
      ask('What needs attention here?', `On the ${page.label} page, look at “${area}”. What needs my attention there?`, AlertTriangle),
      ask('Explain this section', `Explain the “${area}” section on the ${page.label} page and what its numbers mean.`, HelpCircle),
      notNow,
    ],
  }
}

/** Insights from live project numbers, offered every few minutes. */
export function buildTips({ stats, focusLabel }: { stats?: Stats | null; focusLabel?: string | null }): BiggieTip[] {
  const tips: BiggieTip[] = []
  if (stats) {
    if (positive(stats.pendingPermitApprovals)) {
      const n = stats.pendingPermitApprovals
      tips.push({
        id: 'permits-pending', priority: 90, mood: 'point', title: 'Permit to Work', pages: ['permits', 'dashboard', 'command-centre'],
        text: `${plural(n, 'permit')} ${n === 1 ? 'is' : 'are'} waiting for approval. Want me to rank ${n === 1 ? 'it' : 'them'} by risk?`,
        actions: [ask('Rank by risk', 'Which permits are waiting for approval? Rank them by risk and tell me what to check first.', ShieldCheck), notNow],
      })
    }
    if (positive(stats.openObservationsOverdue)) {
      const n = stats.openObservationsOverdue
      tips.push({
        id: 'observations-overdue', priority: 85, mood: 'point', title: 'Observations', pages: ['observations', 'dashboard'],
        text: `${plural(n, 'observation')} ${n === 1 ? 'is' : 'are'} overdue. Shall I find who owns ${n === 1 ? 'it' : 'them'}?`,
        actions: [ask('Show owners', 'Which observations are overdue, and who owns each one?', Eye), notNow],
      })
    }
    if (positive(stats.expiringPermits)) {
      const n = stats.expiringPermits
      tips.push({
        id: 'permits-expiring', priority: 80, mood: 'point', title: 'Permit to Work', pages: ['permits', 'dashboard'],
        text: `${plural(n, 'permit')} ${n === 1 ? 'expires' : 'expire'} soon. Want the list before the shift changes?`,
        actions: [ask('List them', 'Which permits are expiring soon, and who needs to renew or close them?', Timer), notNow],
      })
    }
    if (positive(stats.openIncidents)) {
      const n = stats.openIncidents
      tips.push({
        id: 'incidents-open', priority: 75, mood: 'think', title: 'Incidents', pages: ['incidents', 'dashboard'],
        text: `${plural(n, 'incident')} ${n === 1 ? 'is' : 'are'} still open. Need a quick status summary?`,
        actions: [ask('Summarise', 'Summarise the open incidents and their next steps.', ListChecks), notNow],
      })
    }
    if (typeof stats.compliance === 'number' && typeof stats.complianceTarget === 'number' && stats.compliance < stats.complianceTarget) {
      tips.push({
        id: 'compliance-gap', priority: 70, mood: 'think', title: 'Compliance', pages: ['dashboard', 'analytics'],
        text: `Compliance is ${stats.compliance}% against a ${stats.complianceTarget}% target. Want to see what’s pulling it down?`,
        actions: [ask('Show me', 'Why is compliance below target, and what should we fix first?', BarChart3), notNow],
      })
    }
    if (positive(stats.openNcr)) {
      const n = stats.openNcr
      tips.push({
        id: 'ncr-open', priority: 50, mood: 'point', title: 'NCR / CAPA', pages: ['ncr'],
        text: `${plural(n, 'NCR')} ${n === 1 ? 'is' : 'are'} open. Shall I check which ones are closest to their due date?`,
        actions: [ask('Check NCRs', 'Which open NCRs are closest to their due date?', Timer), notNow],
      })
    }
    if (stats.daysSinceLti != null && positive(stats.daysSinceLti) && stats.daysSinceLti >= 7) {
      tips.push({
        id: 'lti-streak', priority: 45, mood: 'talk', title: 'Safety record', pages: ['dashboard', 'analytics'],
        text: `${stats.daysSinceLti} days without a lost-time injury. Shall I add the streak to today’s briefing?`,
        actions: [ask('Yes, brief me', 'Give me today’s safety briefing', Sparkles), notNow],
      })
    }
    if (positive(stats.workforceInside)) {
      tips.push({
        id: 'headcount', priority: 40, mood: 'point', title: 'Workforce', pages: ['workforce', 'gate-dashboard', 'staff-directory', 'dashboard'],
        text: `${plural(stats.workforceInside, 'person', 'people')} ${stats.workforceInside === 1 ? 'is' : 'are'} on site right now. Need a headcount by contractor?`,
        actions: [ask('Headcount', 'Give me today’s headcount by contractor.', Users), notNow],
      })
    }
  }
  if (focusLabel) {
    tips.push({
      id: `focus:${focusLabel}`, priority: 55, mood: 'point', title: focusLabel,
      text: `You’re looking at ${focusLabel}. Want a quick summary with anything urgent flagged?`,
      actions: [ask('Summarise', `Summarise the ${focusLabel} for this project and flag anything urgent.`, ListChecks), notNow],
    })
  }
  tips.push({
    id: 'report-hazard', priority: 30, mood: 'talk', title: 'Report a hazard',
    text: 'Spotted a hazard? Tell me in your own words and I’ll draft the record — nothing is saved until you confirm.',
    actions: [{ label: 'Report a hazard', kind: 'chat', icon: PenLine }, notNow],
  })
  return tips
}

/** The most useful unseen tip, preferring ones about the page that is open. */
export function pickTip(tips: BiggieTip[], seen: ReadonlySet<string>, page?: string | null): BiggieTip | null {
  const unseen = tips.filter((tip) => !seen.has(tip.id))
  const score = (tip: BiggieTip) => tip.priority + (page && tip.pages?.includes(page) ? 50 : 0)
  return [...unseen].sort((a, b) => score(b) - score(a))[0] ?? null
}
