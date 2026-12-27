import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from './store.mjs'
import { applyWorkspaceToDatabase, loadWorkspaceFile, monthLabels, normalizeWorkspace, WORKSPACE_FORMAT } from './workspace.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tempDir = mkdtempSync(join(tmpdir(), 'sentrava-workspace-test-'))
const children = []
after(async () => {
  await Promise.all(children.map((child) => new Promise((resolveExit) => {
    if (child.exitCode !== null) { resolveExit(); return }
    child.once('exit', resolveExit)
    child.kill()
    setTimeout(resolveExit, 3000)
  })))
  try { rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* files may still be locked on Windows */ }
})

// A made-up workspace: tests never contain real company data.
const sampleReport = {
  averageManpower: 120,
  daysWorked: 30,
  statistics: { safeManHours: { month: 40000, cumulative: 250000 }, firstAid: { month: 2, cumulative: 9 } },
  manpowerTrend: [
    { month: '2026-09', averageManpower: 100, daysWorked: 30 },
    { month: '2026-10', averageManpower: 110, daysWorked: 31 },
    { month: '2026-11', averageManpower: 120, daysWorked: 30 },
  ],
  scoreTrend: [{ month: '2026-09', score: 84 }, { month: '2026-10', score: 86 }, { month: '2026-11', score: null }],
  observations: { month: { total: 50, closed: 45, open: 5 } },
}
const workspaceInput = {
  format: WORKSPACE_FORMAT,
  id: 'harbour-point',
  name: 'Harbour Point',
  settings: { orgName: 'Harbour Builders', orgShort: 'HB' },
  projects: [{
    id: 'HB-PIER', name: 'Harbour Point Pier', client: 'Harbour Builders', location: 'Test City', manager: 'A. Manager',
    monthlyReports: [
      { month: '2026-10', title: 'October report', data: { ...sampleReport, averageManpower: 110 } },
      { month: '2026-11', title: 'November report', source: 'report.pdf', data: sampleReport },
    ],
  }],
}
const writeWorkspace = (name, input = workspaceInput) => {
  const file = join(tempDir, name)
  writeFileSync(file, JSON.stringify(input, null, 2))
  return file
}

test('workspace files are validated and every problem is reported at once', () => {
  assert.throws(() => normalizeWorkspace([]), /one JSON object/)
  assert.throws(
    () => normalizeWorkspace({ format: 'other', id: 'x', projects: [{ id: 'A A', name: '' }, { id: 'B-1', name: 'B', monthlyReports: [{ month: '2026-13', data: [] }] }], settings: { theme: 'dark' } }),
    (error) => {
      for (const part of ['"format"', '"id"', 'projects[0].id', 'projects[0].name', 'projects[1].monthlyReports[0].month', 'projects[1].monthlyReports[0].data', 'settings.theme']) {
        assert.ok(error.message.includes(part), `missing ${part} in ${error.message}`)
      }
      return true
    },
  )
  const normalized = normalizeWorkspace(workspaceInput)
  assert.equal(normalized.projects[0].code, 'HB-PIER')
  assert.equal(normalized.projects[0].status, 'Active')
  assert.equal(loadWorkspaceFile(join(tempDir, 'missing.json')), null)
  const brokenFile = join(tempDir, 'broken.json')
  writeFileSync(brokenFile, '{ "format": ')
  assert.throws(() => loadWorkspaceFile(brokenFile), /not valid JSON/)
  assert.deepEqual(monthLabels(['2026-11', '2026-12']), ['Nov', 'Dec'])
  assert.deepEqual(monthLabels(['2026-12', '2027-01']), ['Dec 26', 'Jan 27'])
})

test('applying a workspace replaces the sample projects and keeps accounts', () => {
  const dbPath = join(tempDir, 'apply.sqlite')
  const sample = createStore(dbPath, { seed: true })
  assert.equal(sample.listProjects().length, 3)
  assert.ok(sample.listRecords({ limit: 1 }).total > 0)
  const usersBefore = sample.listUsers().length
  sample.close()

  const workspace = loadWorkspaceFile(writeWorkspace('apply.json'))
  const backupDir = join(tempDir, 'backups')
  let store = createStore(dbPath, { seed: true, workspace, backupDir })
  const result = store.workspaceResult
  assert.equal(result.changed, true)
  assert.deepEqual([...result.removedProjects].sort(), ['PR-2026-001', 'PR-2026-014', 'PR-2026-021'])
  assert.ok(result.backupFile && existsSync(result.backupFile), 'the previous database is backed up first')
  assert.deepEqual(store.listProjects().map((project) => project.id), ['HB-PIER'])
  assert.equal(store.listRecords({ limit: 1 }).total, 0)
  assert.equal(store.listStaff().staff.length, 0)
  assert.equal(store.listNotifications().length, 0)
  assert.equal(store.listConversations().length, 0)
  assert.equal(store.listUsers().length, usersBefore)
  for (const user of store.listUsers()) {
    assert.ok(user.projectIds === '*' || (Array.isArray(user.projectIds) && user.projectIds.join() === 'HB-PIER'), `${user.username} is scoped to the workspace`)
  }
  assert.equal(store.getSettings().orgName, 'Harbour Builders')

  const dashboard = store.getDashboard()
  assert.equal(dashboard.dataset, 'workspace')
  assert.equal(dashboard.workspace.name, 'Harbour Point')
  assert.equal(dashboard.monthlyReport.month, '2026-11')
  assert.equal(dashboard.monthlyReport.data.averageManpower, 120)
  assert.deepEqual(dashboard.safetyTrend.map((point) => [point.name, point.score]), [['Sep', 84], ['Oct', 86]], 'months without a score are left out')
  assert.deepEqual(dashboard.manpower.map((point) => [point.name, point.count]), [['Sep', 100], ['Oct', 110], ['Nov', 120]])
  assert.equal(dashboard.stats.daysSinceLti, null, 'no invented lost-time streak')
  assert.deepEqual(store.listMonthlyReports().map((report) => report.month), ['2026-11', '2026-10'])
  assert.equal(store.sampleZones.length, 0, 'the sample site layout is not shown for a workspace')

  const record = store.createRecord({ module: 'Safety', type: 'observation', name: 'Handrail missing', owner: 'Safety team', status: 'Open', date: '2026-12-30' })
  assert.equal(record.projectId, 'HB-PIER', 'new records default to the workspace project')
  store.close()

  store = createStore(dbPath, { seed: true, workspace, backupDir })
  assert.equal(store.workspaceResult.changed, false, 'the same file is applied only once')
  assert.equal(store.listRecords({ limit: 5 }).total, 1, 'records added later are kept')
  store.close()

  store = createStore(dbPath, { seed: true })
  assert.deepEqual(store.listProjects().map((project) => project.id), ['HB-PIER'], 'sample projects do not come back without the file')
  assert.equal(store.getDashboard().dataset, 'workspace')
  store.close()
})

test('a changed workspace file updates projects and reports without touching their records', () => {
  const dbPath = join(tempDir, 'changed.sqlite')
  let store = createStore(dbPath, { seed: true, workspace: { ...normalizeWorkspace(workspaceInput), hash: 'first' } })
  store.createRecord({ module: 'Safety', type: 'observation', name: 'Edge protection', owner: 'Safety team', status: 'Open', date: '2026-12-30' })
  store.close()
  const project = workspaceInput.projects[0]
  const changed = normalizeWorkspace({ ...workspaceInput, projects: [{ ...project, name: 'Harbour Point Pier – Phase 2', monthlyReports: [project.monthlyReports[1]] }] })
  store = createStore(dbPath, { seed: true, workspace: { ...changed, hash: 'second' } })
  assert.equal(store.workspaceResult.changed, true)
  assert.deepEqual(store.workspaceResult.removedProjects, [])
  assert.equal(store.listProjects()[0].name, 'Harbour Point Pier – Phase 2')
  assert.deepEqual(store.listMonthlyReports().map((report) => report.month), ['2026-11'])
  assert.equal(store.listRecords({ limit: 5 }).total, 1, 'the project keeps its records')
  store.close()
})

test('applying a workspace also removes rows that point at removed data', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(':memory:')
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE projects (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
      client TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', manager TEXT NOT NULL DEFAULT '', progress INTEGER NOT NULL DEFAULT 0,
      start_date TEXT NOT NULL DEFAULT '', end_date TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', accent TEXT NOT NULL DEFAULT '');
    CREATE TABLE app_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE users (id TEXT PRIMARY KEY, project_ids TEXT NOT NULL DEFAULT '*');
    CREATE TABLE records (id TEXT PRIMARY KEY, project_id TEXT NOT NULL);
    CREATE TABLE workflow_events (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, record_id TEXT NOT NULL REFERENCES records(id));
    CREATE TABLE monthly_reports (project_id TEXT NOT NULL, month TEXT NOT NULL, title TEXT NOT NULL, source TEXT NOT NULL, data_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (project_id, month));
    CREATE TABLE safety_trend (project_id TEXT NOT NULL, month TEXT NOT NULL, compliance REAL NOT NULL, lost_time_incidents INTEGER NOT NULL, position INTEGER NOT NULL);
    CREATE TABLE attendance_trend (project_id TEXT NOT NULL, day_label TEXT NOT NULL, attendance_count INTEGER NOT NULL, position INTEGER NOT NULL);
    INSERT INTO projects (id, code, name, status, created_at) VALUES ('OLD-1', 'OLD-1', 'Old', 'Active', 'now');
    INSERT INTO records (id, project_id) VALUES ('r1', 'OLD-1');
    -- An event filed under the kept project but pointing at a record of the removed one.
    INSERT INTO workflow_events (id, project_id, record_id) VALUES ('e1', 'HB-PIER', 'r1');
  `)
  const result = applyWorkspaceToDatabase(db, { ...normalizeWorkspace(workspaceInput), hash: 'x' })
  assert.deepEqual(result.removedProjects, ['OLD-1'])
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM workflow_events').get().n, 0, 'orphaned rows are removed')
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1, 'foreign keys are switched back on')
  db.close()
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

function serverEnv(name, port, env) {
  const base = {
    ...process.env, OLLAMA_MODEL: '', AGENT_PROVIDER: '', SENTRAVA_AI_BASE_URL: '', SENTRAVA_AI_MODEL: '', SENTRAVA_AI_API_KEY: '', SENTRAVA_AI_CHAT: '', WHATSAPP_AGENT: '', WHATSAPP_WEBHOOK_PORT: '', HOST: '', SENTRAVA_SERVE_APP: '',
    SENTRAVA_DEMO_SIGN_IN: '', DEEPSEEK_API_KEY: '', SENTRAVA_ADMIN_PASSWORD: '', SENTRAVA_DEMO_PASSWORD: '', SENTRAVA_STORAGE_DRIVER: '',
  }
  // Developer shell settings must not change which projects or role the test server uses.
  delete base.SENTRAVA_DEV_ROLE
  delete base.SENTRAVA_DEV_PROJECTS
  delete base.SENTRAVA_DEV_ACTOR_ID
  return {
    ...base, ...env,
    SENTRAVA_DB_PATH: join(tempDir, `${name}.sqlite`), SENTRAVA_BACKUP_DIR: join(tempDir, `${name}-backups`),
    WHATSAPP_TUNNEL_INFO: join(tempDir, `${name}-tunnel.json`), API_PORT: String(port),
  }
}

async function startServer(name, env) {
  const port = await freePort()
  const child = spawn(process.execPath, [resolve(root, 'server/index.mjs')], {
    cwd: root,
    env: serverEnv(name, port, env),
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
      if ((await fetch(`${baseUrl}/api/health`)).ok) return { baseUrl, output: () => output }
    } catch { /* not listening yet */ }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100))
  }
  throw new Error(`${name} server did not start in time: ${output}`)
}

const getJson = async (baseUrl, path, headers = {}) => {
  const response = await fetch(`${baseUrl}${path}`, { headers })
  return { status: response.status, data: await response.json() }
}

test('the API serves one workspace project and its monthly reports', async () => {
  const file = writeWorkspace('server.json')
  const server = await startServer('workspace-api', { SENTRAVA_WORKSPACE_FILE: file, SENTRAVA_AUTH_REQUIRED: 'false', SENTRAVA_DEV_ROLE: 'org_admin' })
  assert.match(server.output(), /workspace "Harbour Point".*applied/)

  // A removed sample project is refused (the app then asks again for all permitted projects).
  const stale = await getJson(server.baseUrl, '/api/context', { 'x-project-id': 'PR-2026-001' })
  assert.equal(stale.status, 403)
  const context = await getJson(server.baseUrl, '/api/context', { 'x-project-id': 'all' })
  assert.equal(context.status, 200)
  assert.deepEqual(context.data.projects.map((project) => project.id), ['HB-PIER'])

  const dashboard = await getJson(server.baseUrl, '/api/dashboard', { 'x-project-id': 'HB-PIER' })
  assert.equal(dashboard.status, 200)
  assert.equal(dashboard.data.monthlyReport.month, '2026-11')
  const reports = await getJson(server.baseUrl, '/api/monthly-reports', { 'x-project-id': 'HB-PIER' })
  assert.equal(reports.status, 200)
  assert.deepEqual(reports.data.reports.map((report) => report.month), ['2026-11', '2026-10'])
  assert.equal(reports.data.workspace.name, 'Harbour Point')
  const settings = await getJson(server.baseUrl, '/api/settings', { 'x-project-id': 'HB-PIER' })
  assert.equal(settings.data.settings.orgName, 'Harbour Builders')
})

test('roles without safety registers do not receive the monthly report', async () => {
  const file = writeWorkspace('gate.json')
  const server = await startServer('workspace-gate', { SENTRAVA_WORKSPACE_FILE: file, SENTRAVA_AUTH_REQUIRED: 'false', SENTRAVA_DEV_ROLE: 'gate_operator' })
  const reports = await getJson(server.baseUrl, '/api/monthly-reports', { 'x-project-id': 'HB-PIER' })
  assert.equal(reports.status, 403)
  const dashboard = await getJson(server.baseUrl, '/api/dashboard', { 'x-project-id': 'HB-PIER' })
  assert.equal(dashboard.status, 200)
  assert.equal(dashboard.data.monthlyReport, null)
})

test('SENTRAVA_WORKSPACE_FILE=none keeps the sample dataset', async () => {
  const server = await startServer('workspace-none', { SENTRAVA_WORKSPACE_FILE: 'none', SENTRAVA_AUTH_REQUIRED: 'false', SENTRAVA_DEV_ROLE: 'org_admin' })
  const context = await getJson(server.baseUrl, '/api/context')
  assert.equal(context.data.projects.length, 3)
  // Several projects: the sign-in page is named after the organization.
  const options = await getJson(server.baseUrl, '/api/auth/options')
  assert.equal(options.data.siteName, 'SANTRA Infra Projects')
})

test('a workspace behind sign-in is a real site: a private administrator password and no sample accounts', async () => {
  const file = writeWorkspace('real-site.json')
  await assert.rejects(startServer('real-site-no-password', { SENTRAVA_WORKSPACE_FILE: file, SENTRAVA_AUTH_REQUIRED: 'true' }), /SENTRAVA_ADMIN_PASSWORD/)
  await assert.rejects(startServer('real-site-public-password', { SENTRAVA_WORKSPACE_FILE: file, SENTRAVA_AUTH_REQUIRED: 'true', SENTRAVA_ADMIN_PASSWORD: 'Sentrava@2026' }), /public demo password/)
  const server = await startServer('real-site', { SENTRAVA_WORKSPACE_FILE: file, SENTRAVA_AUTH_REQUIRED: 'true', SENTRAVA_ADMIN_PASSWORD: 'Harbour2026site' })
  const login = (username, password) => fetch(`${server.baseUrl}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) })
  assert.equal((await login('safety.manager', 'Sentrava@2026')).status, 401)
  assert.equal((await login('admin', 'Sentrava@2026')).status, 401)
  const signedIn = await login('admin', 'Harbour2026site')
  assert.equal(signedIn.status, 200)
  const demos = await getJson(server.baseUrl, '/api/auth/demo-accounts')
  assert.deepEqual(demos.data.accounts, [])
  assert.equal(demos.data.visible, false)
  // One project: the sign-in page is named after it, before anyone has signed in.
  const options = await getJson(server.baseUrl, '/api/auth/options')
  assert.equal(options.status, 200)
  assert.equal(options.data.siteName, 'Harbour Point Pier')
})
