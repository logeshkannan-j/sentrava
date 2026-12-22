import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A workspace file replaces the bundled sample projects with an organisation's own projects and monthly
 * safety reports. It lives outside git (for example data/workspace.json) because it holds company data.
 *
 * Applying a workspace keeps every record that already belongs to one of its projects. Projects that are
 * not listed in the file are removed together with all of their data, after a backup copy of the
 * database has been written.
 */
export const WORKSPACE_FORMAT = 'sentrava-workspace/1'

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{1,31}$/
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/
const SETTING_KEYS = new Set(['orgName', 'orgShort', 'orgTagline', 'region', 'timezone', 'language'])
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const text = (value) => (typeof value === 'string' ? value.trim() : '')

/** Reads and checks a workspace file. Returns null when there is no file at `filePath`. */
export function loadWorkspaceFile(filePath) {
  if (!filePath || !existsSync(filePath)) return null
  const raw = readFileSync(filePath, 'utf8')
  let input
  try {
    input = JSON.parse(raw)
  } catch (error) {
    throw new Error(`Workspace file ${filePath} is not valid JSON: ${error.message}`)
  }
  const workspace = normalizeWorkspace(input)
  return { ...workspace, hash: createHash('sha256').update(raw).digest('hex').slice(0, 16), file: filePath }
}

/** Validates a parsed workspace object and returns a normalised copy. Throws one error listing every problem. */
export function normalizeWorkspace(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('A workspace file must contain one JSON object.')
  const problems = []
  if (input.format !== WORKSPACE_FORMAT) problems.push(`"format" must be "${WORKSPACE_FORMAT}".`)
  const id = text(input.id)
  if (!ID_PATTERN.test(id)) problems.push('"id" must be 2-32 letters, numbers or dashes, such as "harbour-point".')

  const projectList = Array.isArray(input.projects) ? input.projects : []
  if (!projectList.length) problems.push('"projects" must list at least one project.')
  const seenIds = new Set()
  const seenCodes = new Set()
  const projects = projectList.map((project, index) => {
    const where = `projects[${index}]`
    const projectId = text(project?.id)
    if (!ID_PATTERN.test(projectId)) problems.push(`${where}.id must be 2-32 letters, numbers or dashes.`)
    if (seenIds.has(projectId.toLowerCase())) problems.push(`${where}.id "${projectId}" is listed twice.`)
    seenIds.add(projectId.toLowerCase())
    const code = text(project?.code) || projectId
    if (seenCodes.has(code.toLowerCase())) problems.push(`${where}.code "${code}" is listed twice.`)
    seenCodes.add(code.toLowerCase())
    const name = text(project?.name)
    if (!name) problems.push(`${where}.name is required.`)
    // Progress is optional; -1 stores "not reported" so no one reads an unknown value as 0%.
    const progress = project?.progress === undefined || project?.progress === null ? -1 : Number(project.progress)
    const months = new Set()
    const monthlyReports = (Array.isArray(project?.monthlyReports) ? project.monthlyReports : []).map((report, reportIndex) => {
      const at = `${where}.monthlyReports[${reportIndex}]`
      const month = text(report?.month)
      if (!MONTH_PATTERN.test(month)) problems.push(`${at}.month must look like "2026-11".`)
      if (months.has(month)) problems.push(`${at}.month ${month} is listed twice.`)
      months.add(month)
      const data = report?.data
      if (!data || typeof data !== 'object' || Array.isArray(data)) problems.push(`${at}.data must be an object.`)
      return { month, title: text(report?.title), source: text(report?.source), data: data && typeof data === 'object' ? data : {} }
    })
    return {
      id: projectId, code, name, status: text(project?.status) || 'Active',
      client: text(project?.client), location: text(project?.location), manager: text(project?.manager),
      progress: progress === -1 || !Number.isFinite(progress) ? -1 : Math.max(0, Math.min(100, Math.round(progress))),
      startDate: text(project?.startDate), endDate: text(project?.endDate), description: text(project?.description),
      accent: /^#[0-9a-f]{6}$/i.test(text(project?.accent)) ? text(project.accent) : '#8DB9F0',
      monthlyReports,
    }
  })

  const settings = {}
  const settingInput = input.settings && typeof input.settings === 'object' && !Array.isArray(input.settings) ? input.settings : {}
  for (const [key, value] of Object.entries(settingInput)) {
    if (!SETTING_KEYS.has(key)) { problems.push(`settings.${key} is not a supported setting.`); continue }
    if (typeof value !== 'string' || !value.trim()) { problems.push(`settings.${key} must be non-empty text.`); continue }
    settings[key] = value.trim()
  }

  if (problems.length) throw new Error(`The workspace file is not valid:\n- ${problems.join('\n- ')}`)
  return { format: WORKSPACE_FORMAT, id, name: text(input.name) || id, settings, projects }
}

/** Chart labels for YYYY-MM months: "Apr", or "Dec 26" when the series crosses a calendar year. */
export function monthLabels(months) {
  const years = new Set(months.map((month) => String(month).slice(0, 4)))
  return months.map((month) => {
    const [year, number] = String(month).split('-')
    const name = MONTH_NAMES[Number(number) - 1] ?? String(month)
    return years.size > 1 ? `${name} ${year.slice(2)}` : name
  })
}

function scoreSeries(data) {
  const points = (Array.isArray(data?.scoreTrend) ? data.scoreTrend : [])
    .filter((point) => MONTH_PATTERN.test(String(point?.month ?? '')) && typeof point.score === 'number' && Number.isFinite(point.score))
  const labels = monthLabels(points.map((point) => point.month))
  return points.map((point, index) => [labels[index], point.score])
}

function manpowerSeries(data) {
  const points = (Array.isArray(data?.manpowerTrend) ? data.manpowerTrend : [])
    .filter((point) => MONTH_PATTERN.test(String(point?.month ?? '')) && typeof point.averageManpower === 'number' && Number.isFinite(point.averageManpower))
  const labels = monthLabels(points.map((point) => point.month))
  return points.map((point, index) => [labels[index], Math.round(point.averageManpower)])
}

const readMetadata = (db, key) => db.prepare('SELECT value FROM app_metadata WHERE key = ?').get(key)?.value ?? null
const writeMetadata = (db, key, value) => db.prepare('INSERT INTO app_metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)

/** The workspace recorded in the database, or null for the sample dataset. */
export function readWorkspaceInfo(db) {
  const value = readMetadata(db, 'workspace')
  if (!value) return null
  try { return JSON.parse(value) } catch { return null }
}

function projectScopedTables(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'projects'").all()
    .map((row) => row.name)
    .filter((name) => db.prepare(`PRAGMA table_info("${name.replace(/"/g, '""')}")`).all().some((column) => column.name === 'project_id'))
}

const quoteName = (name) => `"${String(name).replace(/"/g, '""')}"`

/** Deletes rows whose foreign key points at a row that no longer exists, repeating until nothing changes. */
function removeOrphans(db) {
  const links = []
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    const keys = db.prepare(`PRAGMA foreign_key_list(${quoteName(name)})`).all()
    for (const key of keys) {
      if (keys.filter((other) => other.id === key.id).length > 1) continue // composite keys are not used here
      const target = key.to ?? db.prepare(`PRAGMA table_info(${quoteName(key.table)})`).all().find((column) => column.pk === 1)?.name
      if (target) links.push({ child: name, column: key.from, parent: key.table, target })
    }
  }
  let removed = 0
  for (let pass = 0; pass < 6; pass += 1) {
    let changes = 0
    for (const link of links) {
      changes += Number(db.prepare(`DELETE FROM ${quoteName(link.child)} WHERE ${quoteName(link.column)} IS NOT NULL AND ${quoteName(link.column)} NOT IN (SELECT ${quoteName(link.target)} FROM ${quoteName(link.parent)})`).run().changes)
    }
    removed += changes
    if (!changes) break
  }
  return removed
}

/** Users limited to projects that no longer exist get the workspace's projects instead. Users with "*" keep it. */
export function rescopeUsers(db) {
  const existing = db.prepare('SELECT id FROM projects ORDER BY name').all().map((row) => row.id)
  const known = new Set(existing)
  const update = db.prepare('UPDATE users SET project_ids = ? WHERE id = ?')
  let changed = 0
  for (const user of db.prepare('SELECT id, project_ids FROM users').all()) {
    let scope
    try { scope = JSON.parse(user.project_ids || '"*"') } catch { scope = '*' }
    if (!Array.isArray(scope)) continue
    const kept = scope.filter((projectId) => known.has(projectId))
    const next = kept.length ? kept : existing
    if (next.length === scope.length && next.every((projectId, index) => projectId === scope[index])) continue
    update.run(JSON.stringify(next), user.id)
    changed += 1
  }
  return changed
}

function backupDatabase(db, backupDir, workspaceId, now) {
  mkdirSync(backupDir, { recursive: true })
  const stamp = now.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  const file = join(backupDir, `before-workspace-${workspaceId}-${stamp}.sqlite`)
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`)
  return file
}

/**
 * Brings the database in line with the workspace. Does nothing but re-check user scopes when the same
 * file was applied before. `backupDir` (optional) receives a copy of the database before anything is removed.
 */
export function applyWorkspaceToDatabase(db, workspace, { backupDir = '', now = new Date().toISOString() } = {}) {
  const current = readWorkspaceInfo(db)
  const keepIds = workspace.projects.map((project) => project.id)
  const result = { changed: false, removedProjects: [], backupFile: '', rescopedUsers: 0 }
  if (!current || current.id !== workspace.id || current.hash !== workspace.hash) {
    result.changed = true
    const existing = db.prepare('SELECT id FROM projects').all().map((row) => row.id)
    result.removedProjects = existing.filter((projectId) => !keepIds.includes(projectId))
    const hasData = existing.length > 0 || Boolean(db.prepare('SELECT 1 FROM records LIMIT 1').get())
    if (backupDir && hasData) result.backupFile = backupDatabase(db, backupDir, workspace.id, now)

    // Foreign keys are checked once at the end instead of row by row, so tables can be cleared in any order.
    const foreignKeysOn = db.prepare('PRAGMA foreign_keys').get()?.foreign_keys === 1
    if (foreignKeysOn) db.exec('PRAGMA foreign_keys = OFF')
    db.exec('BEGIN')
    try {
      if (result.removedProjects.length) {
        const placeholders = result.removedProjects.map(() => '?').join(', ')
        for (const table of projectScopedTables(db)) {
          db.prepare(`DELETE FROM "${table}" WHERE project_id IN (${placeholders})`).run(...result.removedProjects)
        }
        db.prepare(`DELETE FROM projects WHERE id IN (${placeholders})`).run(...result.removedProjects)
      }
      removeOrphans(db)
      const broken = db.prepare('PRAGMA foreign_key_check').all()
      if (broken.length) throw new Error(`The workspace was not applied: ${broken.length} row(s) would point at removed data.`)

      const upsertProject = db.prepare(`
        INSERT INTO projects (id, code, name, status, created_at, client, location, manager, progress, start_date, end_date, description, accent)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET code = excluded.code, name = excluded.name, status = excluded.status, client = excluded.client,
          location = excluded.location, manager = excluded.manager, progress = excluded.progress, start_date = excluded.start_date,
          end_date = excluded.end_date, description = excluded.description, accent = excluded.accent
      `)
      const clearReports = db.prepare('DELETE FROM monthly_reports WHERE project_id = ?')
      const insertReport = db.prepare('INSERT INTO monthly_reports (project_id, month, title, source, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      const clearSafety = db.prepare('DELETE FROM safety_trend WHERE project_id = ?')
      const clearAttendance = db.prepare('DELETE FROM attendance_trend WHERE project_id = ?')
      const insertSafety = db.prepare('INSERT INTO safety_trend (project_id, month, compliance, lost_time_incidents, position) VALUES (?, ?, ?, 0, ?)')
      const insertAttendance = db.prepare('INSERT INTO attendance_trend (project_id, day_label, attendance_count, position) VALUES (?, ?, ?, ?)')
      for (const project of workspace.projects) {
        upsertProject.run(project.id, project.code, project.name, project.status, now, project.client, project.location, project.manager,
          project.progress, project.startDate, project.endDate, project.description, project.accent)
        clearReports.run(project.id)
        for (const report of project.monthlyReports) {
          insertReport.run(project.id, report.month, report.title, report.source, JSON.stringify(report.data), now, now)
        }
        // The charts that read the trend tables show the latest report's series.
        const latest = [...project.monthlyReports].sort((a, b) => b.month.localeCompare(a.month))[0]
        if (latest) {
          clearSafety.run(project.id)
          clearAttendance.run(project.id)
          scoreSeries(latest.data).forEach(([label, score], index) => insertSafety.run(project.id, label, score, index))
          manpowerSeries(latest.data).forEach(([label, count], index) => insertAttendance.run(project.id, label, count, index))
        }
      }
      const setSetting = db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      for (const [key, value] of Object.entries(workspace.settings)) setSetting.run(key, JSON.stringify(value))
      writeMetadata(db, 'dataset', 'workspace')
      writeMetadata(db, 'workspace', JSON.stringify({ id: workspace.id, name: workspace.name, hash: workspace.hash ?? '', projects: keepIds, appliedAt: now }))
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    } finally {
      if (foreignKeysOn) db.exec('PRAGMA foreign_keys = ON')
    }
  }
  result.rescopedUsers = rescopeUsers(db)
  return result
}
