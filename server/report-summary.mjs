// Plain-language summaries of a monthly safety report (from the workspace file), shared by
// Biggie's built-in answers and the WhatsApp agent. Everything here only restates figures the
// report contains: nothing is estimated, and a missing figure is left out rather than shown as 0.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MONTHS_TA = ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்']

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const fmt = (value) => (isNumber(value) ? value.toLocaleString('en-IN') : '')
// Rounded, but never 100% while some are open, or 0% once some are closed.
const pct = (part, whole) => {
  if (!(whole > 0)) return 0
  const share = (part / whole) * 100
  const rounded = Math.round(share)
  if (rounded >= 100 && part < whole) return Math.floor(share * 10) / 10
  if (rounded <= 0 && part > 0) return Math.ceil(share * 10) / 10
  return rounded
}
const plural = (count, word, many = `${word}s`) => `${fmt(count)} ${count === 1 ? word : many}`

/** "2026-11" → "November 2026" (or the Tamil month name). */
export function monthName(month, lang = 'en') {
  const [year, index] = String(month ?? '').split('-').map(Number)
  if (!year || !index || index < 1 || index > 12) return String(month ?? '')
  return `${(lang === 'ta' ? MONTHS_TA : MONTHS)[index - 1]} ${year}`
}

/** The most recent month that has a score, with its rating band when the report defines bands. */
export function latestReportScore(data) {
  const scored = (data?.scoreTrend ?? []).filter((point) => isNumber(point?.score))
  const last = scored.at(-1)
  if (!last) return null
  const band = (data?.scoreBands ?? []).find((item) => last.score >= item.min && last.score <= item.max)?.label ?? ''
  return { month: last.month, score: last.score, band }
}

const topHazards = (observations, limit = 3) => (observations?.byHazard ?? [])
  .filter((item) => isNumber(item?.count) && item.count > 0)
  .sort((a, b) => b.count - a.count)
  .slice(0, limit)

const missedWalks = (data) => (data?.walkThroughs ?? []).filter((walk) => !walk?.date)
const statOf = (data, key) => data?.statistics?.[key]

/** A compact, model-friendly view of the report for the WhatsApp agent's project overview tool. */
export function reportFacts(report) {
  const data = report?.data
  if (!data) return null
  const figure = (key) => {
    const value = statOf(data, key)
    return value ? { thisMonth: value.month, sinceStart: value.cumulative } : undefined
  }
  const score = latestReportScore(data)
  const obs = data.observations ?? {}
  const facts = {
    month: monthName(report.month),
    title: report.title || undefined,
    averageManpower: data.averageManpower,
    daysWorked: data.daysWorked,
    manDays: figure('manDays'),
    manHours: figure('manHours'),
    safeManHours: figure('safeManHours'),
    workersInducted: figure('inductionAttendees'),
    toolboxTalks: figure('tbtSessions'),
    toolboxTalkAttendees: figure('tbtAttendees'),
    trainingAttendees: figure('trainingAttendees'),
    nearHits: figure('nearHits'),
    firstAidInjuries: figure('firstAid'),
    medicalTreatmentCases: figure('medicalTreatment'),
    highPotentialIncidents: figure('highPotential'),
    permanentDisability: figure('permanentDisability'),
    fatalities: figure('fatality'),
    firstAidCases: data.firstAidCases?.length ? data.firstAidCases.map((item) => `${item.bodyPart} ${item.count}`) : undefined,
    observationsThisMonth: obs.month,
    observationsSinceStart: obs.tillDate,
    openObservationsByAge: obs.openAgeing?.length ? obs.openAgeing.map((item) => `${item.label} ${item.count}`) : undefined,
    topHazards: topHazards(obs, 5).map((item) => `${item.name} ${item.count}`),
    ncrThisMonth: data.ncr?.month,
    ncrSinceStart: data.ncr?.tillDate,
    latestScore: score ? { score: score.score, month: monthName(score.month), band: score.band || undefined } : undefined,
    unsafeConditions: data.unsafeConditions?.length ? data.unsafeConditions : undefined,
    walkThroughsNotHeld: missedWalks(data).map((walk) => walk.label),
  }
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined && value !== '' && !(Array.isArray(value) && !value.length)))
}

/** One line for the WhatsApp agent's live snapshot, from reportFacts() output. */
export function reportSnapshotLine(facts) {
  if (!facts) return ''
  const obs = facts.observationsThisMonth
  const score = facts.latestScore
  const parts = [
    isNumber(facts.averageManpower) && `average manpower ${fmt(facts.averageManpower)}`,
    facts.safeManHours && `${fmt(facts.safeManHours.thisMonth)} safe man-hours`,
    obs && `${fmt(obs.total)} observations (${fmt(obs.closed)} closed, ${fmt(obs.open)} open)`,
    facts.firstAidInjuries && plural(facts.firstAidInjuries.thisMonth, 'first-aid case'),
    facts.nearHits && plural(facts.nearHits.thisMonth, 'near hit'),
    facts.ncrSinceStart && `${plural(facts.ncrSinceStart.open, 'NCR')} open`,
    score && `latest score ${score.score} (${score.month}${score.band ? `, ${score.band}` : ''})`,
  ].filter(Boolean)
  return parts.length ? `- Monthly safety report, ${facts.month}: ${parts.join(', ')}` : ''
}

function sectionLines(report, section, lang) {
  const data = report.data
  const ta = lang === 'ta'
  const obs = data.observations ?? {}
  const lines = []
  const trend = data.manpowerTrend ?? []
  const previous = trend.length > 1 ? trend.at(-2) : null

  if (section === 'all' || section === 'workforce') {
    const bits = []
    if (isNumber(data.averageManpower)) {
      const change = previous && isNumber(previous.averageManpower) ? data.averageManpower - previous.averageManpower : null
      bits.push(ta
        ? `சராசரி ${fmt(data.averageManpower)}`
        : `average ${fmt(data.averageManpower)} a day${isNumber(data.daysWorked) ? ` over ${fmt(data.daysWorked)} days worked` : ''}${change ? ` (${change > 0 ? 'up' : 'down'} ${fmt(Math.abs(change))} on ${monthName(previous.month).split(' ')[0]})` : ''}`)
    }
    if (statOf(data, 'manDays')) bits.push(`${fmt(statOf(data, 'manDays').month)} ${ta ? 'மனித நாட்கள்' : 'man-days'}`)
    if (statOf(data, 'manHours')) bits.push(`${fmt(statOf(data, 'manHours').month)} ${ta ? 'மனித மணிநேரம்' : 'man-hours'}`)
    if (statOf(data, 'safeManHours')) bits.push(`${fmt(statOf(data, 'safeManHours').month)} ${ta ? 'பாதுகாப்பான மனித மணிநேரம்' : 'safe man-hours'} (${fmt(statOf(data, 'safeManHours').cumulative)} ${ta ? 'தொடக்கத்திலிருந்து' : 'since start'})`)
    if (bits.length) lines.push(`${ta ? 'பணியாளர்கள்' : 'Manpower'}: ${bits.join(' · ')}`)
  }

  if (section === 'all' || section === 'observations') {
    if (obs.month) {
      const fresh = (obs.openAgeing ?? []).find((item) => /under|<|less/i.test(item.label))
      lines.push(ta
        ? `கவனிப்புகள்: ${fmt(obs.month.total)} பதிவு, ${fmt(obs.month.closed)} மூடப்பட்டவை (${pct(obs.month.closed, obs.month.total)}%), ${fmt(obs.month.open)} திறந்தவை`
        : `Observations: ${fmt(obs.month.total)} raised, ${fmt(obs.month.closed)} closed (${pct(obs.month.closed, obs.month.total)}%), ${fmt(obs.month.open)} open${fresh && obs.month.open && fresh.count === obs.month.open ? `, all ${fmt(fresh.count)} ${fresh.label.toLowerCase()} old` : ''}${obs.tillDate ? `. Since start: ${fmt(obs.tillDate.total)} raised, ${fmt(obs.tillDate.open)} open` : ''}`)
    }
    const hazards = topHazards(obs)
    if (hazards.length && !ta) lines.push(`Most observed hazards: ${hazards.map((item) => `${item.name} ${fmt(item.count)}`).join(', ')}`)
    if (section === 'observations' && !ta) {
      const staff = [...(obs.byStaff ?? [])].sort((a, b) => b.raised - a.raised).slice(0, 3)
      if (staff.length) lines.push(`Most observations raised by: ${staff.map((item) => `${item.name} ${fmt(item.raised)}`).join(', ')}`)
      const causes = [...(obs.byCause ?? [])].sort((a, b) => (b.open + b.closed) - (a.open + a.closed)).slice(0, 3)
      if (causes.length) lines.push(`Main root causes: ${causes.map((item) => `${item.name} ${fmt(item.open + item.closed)}`).join(', ')}`)
      if (obs.violations?.length) lines.push(`Action on violations: ${obs.violations.map((item) => `${item.name} ${fmt(item.count)}`).join(', ')}`)
    }
  }

  if (section === 'all' || section === 'injuries') {
    const firstAid = statOf(data, 'firstAid')
    const parts = []
    if (firstAid) parts.push(ta ? `முதலுதவி ${fmt(firstAid.month)}` : `${plural(firstAid.month, 'first-aid case')}${data.firstAidCases?.length && firstAid.month ? ` (${data.firstAidCases.map((item) => item.bodyPart.toLowerCase()).join('; ')})` : ''}`)
    for (const [key, one, many] of [['nearHits', 'near hit'], ['medicalTreatment', 'medical treatment case'], ['highPotential', 'high-potential incident'], ['permanentDisability', 'permanent disability case'], ['fatality', 'fatality', 'fatalities']]) {
      const value = statOf(data, key)
      if (value && !ta) parts.push(plural(value.month, one, many))
    }
    if (parts.length) lines.push(`${ta ? 'காயங்கள்' : 'Injuries'}: ${parts.join(', ')}`)
  }

  if ((section === 'all' || section === 'training') && !ta) {
    const parts = []
    if (statOf(data, 'inductionAttendees')) parts.push(`${fmt(statOf(data, 'inductionAttendees').month)} workers inducted`)
    if (statOf(data, 'tbtAttendees')) parts.push(`${fmt(statOf(data, 'tbtAttendees').month)} toolbox talk attendees${statOf(data, 'tbtSessions') ? ` (${plural(statOf(data, 'tbtSessions').month, 'talk')})` : ''}`)
    if (statOf(data, 'trainingAttendees')) parts.push(`${fmt(statOf(data, 'trainingAttendees').month)} at job-specific training${statOf(data, 'trainingSessions') ? ` (${plural(statOf(data, 'trainingSessions').month, 'session')})` : ''}`)
    if (parts.length) lines.push(`Training: ${parts.join(', ')}`)
  } else if ((section === 'all' || section === 'training') && ta && statOf(data, 'tbtAttendees')) {
    lines.push(`பயிற்சி: ${fmt(statOf(data, 'tbtAttendees').month)} பேர் டூல்பாக்ஸ் பேச்சில் பங்கேற்றனர்`)
  }

  if ((section === 'all' || section === 'ncr') && data.ncr?.month && !ta) {
    lines.push(`NCRs: ${fmt(data.ncr.month.total)} raised this month${data.ncr.tillDate ? `; ${fmt(data.ncr.tillDate.total)} since start, ${data.ncr.tillDate.open ? `${fmt(data.ncr.tillDate.open)} still open` : 'all closed'}` : ''}`)
  }

  if (section === 'all' || section === 'score') {
    const score = latestReportScore(data)
    const unscored = (data.scoreTrend ?? []).filter((point) => !isNumber(point?.score)).map((point) => monthName(point.month, lang).split(' ')[0])
    if (score) {
      lines.push(ta
        ? `பாதுகாப்பு மதிப்பெண்: ${score.score} (${monthName(score.month, 'ta')})`
        : `Site safety score: ${score.score} in ${monthName(score.month)}${score.band ? ` (${score.band})` : ''}${unscored.length ? `; ${unscored.join(', ')} not scored yet` : ''}`)
    }
    if (section === 'score' && data.negativeScores?.length && !ta) {
      lines.push(`Score deductions: ${data.negativeScores.map((item) => `${item.label} ${fmt(item.count)} × ${item.weight} = ${fmt(item.points)}`).join('; ')}`)
    }
  }

  if (section === 'all' && !ta) {
    if (data.unsafeConditions?.length) lines.push(`Unsafe conditions highlighted: ${data.unsafeConditions.join('; ')}`)
    const walks = data.walkThroughs ?? []
    if (walks.length) {
      const missed = missedWalks(data)
      lines.push(`Walk-throughs with the project head: ${fmt(walks.length - missed.length)} of ${fmt(walks.length)} held${missed.length ? `; ${missed.map((walk) => walk.label).join(', ')} not held` : ''}`)
    }
  }
  return lines
}

function nextSteps(report) {
  const data = report.data
  const steps = []
  const open = data.observations?.month?.open ?? 0
  if (open > 0) steps.push(`Close the ${fmt(open)} open observation${open === 1 ? '' : 's'} before ${open === 1 ? 'it passes' : 'they pass'} 7 days.`)
  const hazard = topHazards(data.observations, 1)[0]
  if (hazard) steps.push(`${hazard.name} is the most observed hazard (${fmt(hazard.count)}): make it the focus of the next toolbox talks.`)
  if (data.unsafeConditions?.length) steps.push(`Fix and verify the ${data.unsafeConditions.length === 1 ? 'unsafe condition' : `${data.unsafeConditions.length} unsafe conditions`} the report highlights.`)
  const missed = missedWalks(data)
  if (missed.length) steps.push(`Schedule the walk-through with the project head that was not held (${missed.map((walk) => walk.label).join(', ')}).`)
  const score = latestReportScore(data)
  const nextBand = score ? [...(data.scoreBands ?? [])].sort((a, b) => a.min - b.min).find((band) => band.min > score.score) : null
  if (score && nextBand) steps.push(`Lift the site score from ${score.score} to ${nextBand.label} (${nextBand.min}+).`)
  return steps.slice(0, 4)
}

const SECTION_TITLES = {
  all: 'monthly safety report', next: 'what to focus on next', workforce: 'manpower', observations: 'observations', injuries: 'injuries and near hits',
  training: 'training', ncr: 'NCRs', score: 'site safety score',
}

/**
 * Biggie's deterministic answer from the report. section: all | workforce | observations | injuries | training | ncr | score.
 * Returns '' when the report has nothing for the section.
 */
export function reportAnswer(report, { projectName, lang = 'en', section = 'all', liveRecordCount = 0 } = {}) {
  if (!report?.data) return ''
  const month = monthName(report.month, lang)
  if (section === 'next') {
    const steps = nextSteps(report)
    if (!steps.length) return reportAnswer(report, { projectName, lang, section: 'all', liveRecordCount })
    const why = sectionLines(report, 'observations', 'en').slice(0, 2)
    return `What to focus on next, from the ${monthName(report.month)} monthly safety report for ${projectName}:\n\n${steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}${why.length ? `\n\nWhy\n${why.map((line) => `• ${line}`).join('\n')}` : ''}`
  }
  const lines = sectionLines(report, section, lang)
  if (!lines.length) return ''
  if (lang === 'ta') {
    return `${projectName} — ${month} மாதாந்திர பாதுகாப்பு அறிக்கை:\n\n${lines.map((line) => `• ${line}`).join('\n')}`
  }
  const header = lang === 'tanglish'
    ? `${projectName} — ${month} monthly safety report-la irukkura figures:`
    : `${section === 'all' ? `${month} monthly safety report` : `From the ${month} monthly safety report (${SECTION_TITLES[section] ?? section})`} for ${projectName}:`
  const steps = section === 'all' || section === 'observations' ? nextSteps(report) : []
  const note = liveRecordCount === 0 && section !== 'all'
    ? '\n\nThere are no live register records for this yet, so these figures come from the monthly report.'
    : ''
  return `${header}\n\n${lines.map((line) => `• ${line}`).join('\n')}${steps.length ? `\n\n${lang === 'tanglish' ? 'Next month focus' : 'What to focus on next'}\n${steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}` : ''}${note}`
}
