import { randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { validateTransition } from './workflows.mjs'
import { independenceConflict, prepareStepTransition } from './document-workflows.mjs'
import { nextReference } from './registers.mjs'
import { DEMO_PASSWORD, DEMO_USERS, PUBLIC_DEMO_PASSWORD, hashPassword, hashToken, normalizePhoneNumber, verifyPassword } from './identity.mjs'
import {
  extraRecords, projectProfiles, sampleEmergencyPoints, sampleFireEquipment, sampleGateEvents,
  sampleGateLocations, sampleNotifications, sampleProjects, sampleRecords, sampleZones, trendForProject,
} from './seed.mjs'
import { applyWorkspaceToDatabase, readWorkspaceInfo } from './workspace.mjs'
import { createAccountStore } from './account-store.mjs'
import { createIdCardStore } from './id-cards.mjs'
import { createPermitStore } from './permit-document.mjs'
import { validateGpsReading } from './geo.mjs'
import { DEFAULT_TIME_ZONE, addDaysToDay, setSiteTimeZone, siteDay, siteDayAndMinutes, siteDayPlus, zonedInstant } from './site-time.mjs'

const inClause = (items) => items.map(() => '?').join(', ')
const parseJson = (value, fallback) => {
  try { return JSON.parse(value) } catch { return fallback }
}
const nowIso = () => new Date().toISOString()

const toRecord = (row) => ({
  id: row.id,
  module: row.module,
  type: row.record_type,
  name: row.name,
  code: row.reference,
  owner: row.owner,
  status: row.status,
  date: row.due_date,
  trade: row.trade ?? '',
  description: row.description ?? '',
  location: row.location ?? '',
  priority: row.priority ?? 'Medium',
  meta: parseJson(row.meta_json || '{}', {}),
  version: row.version,
  projectId: row.project_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at ?? row.created_at,
})

const toSecurityGate = (row) => row ? ({
  id: row.id, projectId: row.project_id, name: row.name, area: row.area ?? '',
  lat: row.lat, lng: row.lng, radiusM: row.radius_m,
  active: Boolean(row.active), createdByName: row.created_by_name ?? '',
  createdAt: row.created_at, updatedAt: row.updated_at,
}) : null

const toMonthlyReport = (row) => ({
  projectId: row.project_id, month: row.month, title: row.title ?? '', source: row.source ?? '',
  updatedAt: row.updated_at, data: parseJson(row.data_json, {}),
})

const toProject = (row) => ({
  id: row.id, code: row.code, name: row.name, status: row.status,
  client: row.client ?? '', location: row.location ?? '', manager: row.manager ?? '',
  // A negative value means the progress was not reported: leave it out rather than show 0%.
  progress: row.progress < 0 ? undefined : row.progress ?? 0, startDate: row.start_date ?? '', endDate: row.end_date ?? '',
  description: row.description ?? '', accent: row.accent ?? '#8DB9F0', createdAt: row.created_at,
})

/**
 * `workspace` (from loadWorkspaceFile) replaces the sample projects with an organisation's own projects;
 * `backupDir` receives a copy of the database before a workspace removes anything.
 */
/**
 * adminPassword turns on real-site accounts: only the administrator's own account is created (with this password),
 * the sample people are never added, and any sample account still on the public demo password is switched off.
 */
export function createStore(path = ':memory:', { seed = false, workspace = null, backupDir = '', adminPassword = '' } = {}) {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS records (
      id TEXT PRIMARY KEY, module TEXT NOT NULL, record_type TEXT NOT NULL, name TEXT NOT NULL,
      reference TEXT NOT NULL, owner TEXT NOT NULL, trade TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
      due_date TEXT NOT NULL, project_id TEXT NOT NULL DEFAULT 'PR-2026-001', version INTEGER NOT NULL DEFAULT 1,
      description TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', priority TEXT NOT NULL DEFAULT 'Medium',
      meta_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(project_id, reference)
    );
    CREATE TABLE IF NOT EXISTS app_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS safety_metrics (month TEXT PRIMARY KEY, compliance REAL NOT NULL, lost_time_incidents INTEGER NOT NULL, project_id TEXT NOT NULL DEFAULT 'PR-2026-001');
    CREATE TABLE IF NOT EXISTS attendance_metrics (day_label TEXT PRIMARY KEY, attendance_count INTEGER NOT NULL, project_id TEXT NOT NULL DEFAULT 'PR-2026-001');
    CREATE TABLE IF NOT EXISTS safety_trend (project_id TEXT NOT NULL, month TEXT NOT NULL, compliance REAL NOT NULL, lost_time_incidents INTEGER NOT NULL, position INTEGER NOT NULL, PRIMARY KEY (project_id, month));
    CREATE TABLE IF NOT EXISTS attendance_trend (project_id TEXT NOT NULL, day_label TEXT NOT NULL, attendance_count INTEGER NOT NULL, position INTEGER NOT NULL, PRIMARY KEY (project_id, day_label));
    CREATE TABLE IF NOT EXISTS monthly_reports (
      project_id TEXT NOT NULL, month TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
      data_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (project_id, month)
    );
    CREATE TABLE IF NOT EXISTS workflow_events (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, record_id TEXT NOT NULL, actor_id TEXT NOT NULL, actor_role TEXT NOT NULL,
      action TEXT NOT NULL, from_status TEXT NOT NULL, to_status TEXT NOT NULL, reason TEXT NOT NULL,
      evidence_json TEXT NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY (record_id) REFERENCES records(id)
    );
    CREATE TABLE IF NOT EXISTS gate_events (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, code TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
      direction TEXT NOT NULL, gate TEXT NOT NULL, method TEXT NOT NULL, result TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS security_gates (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, area TEXT NOT NULL DEFAULT '',
      lat REAL NOT NULL, lng REAL NOT NULL, radius_m INTEGER NOT NULL DEFAULT 200,
      active INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL DEFAULT '', created_by_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_security_gates_project ON security_gates(project_id, name);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_security_gates_project_name ON security_gates(project_id, lower(name));
    CREATE TABLE IF NOT EXISTS worker_shift_assignments (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, worker_id TEXT NOT NULL, shift TEXT NOT NULL,
      effective_from TEXT NOT NULL, effective_to TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '', created_by_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      FOREIGN KEY (worker_id) REFERENCES records(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_worker_shift_assignments_worker ON worker_shift_assignments(project_id, worker_id, effective_from);
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, language TEXT NOT NULL DEFAULT 'en', actor_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, meta_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      severity TEXT NOT NULL, link TEXT NOT NULL DEFAULT '', read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS whatsapp_messages (
      wa_message_id TEXT PRIMARY KEY, direction TEXT NOT NULL, phone TEXT NOT NULL,
      record_id TEXT, status TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', project_id TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
      department TEXT NOT NULL, role TEXT NOT NULL, password_hash TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '', project_ids TEXT NOT NULL DEFAULT '*', active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, last_login_at TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS activity_log (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL DEFAULT '', actor_id TEXT NOT NULL, actor_role TEXT NOT NULL,
      action TEXT NOT NULL, entity_type TEXT NOT NULL DEFAULT '', entity_id TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS whatsapp_sessions (
      phone TEXT PRIMARY KEY, role TEXT NOT NULL, project_id TEXT NOT NULL, focus_type TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS whatsapp_turns (
      id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS whatsapp_turns_phone ON whatsapp_turns (phone, id);
    CREATE TABLE IF NOT EXISTS staff_members (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, staff_type TEXT NOT NULL, code TEXT NOT NULL,
      name TEXT NOT NULL, company TEXT NOT NULL DEFAULT '', department TEXT NOT NULL DEFAULT '', role_title TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', id_number TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Out', joined_on TEXT NOT NULL, last_in_at TEXT, last_out_at TEXT,
      notes TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL DEFAULT '', created_by_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(project_id, code)
    );
    CREATE TABLE IF NOT EXISTS staff_movements (
      id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, project_id TEXT NOT NULL, direction TEXT NOT NULL,
      recorded_by TEXT NOT NULL DEFAULT '', recorded_by_name TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', occurred_at TEXT NOT NULL,
      FOREIGN KEY (staff_id) REFERENCES staff_members(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS security_team_members (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, designation TEXT NOT NULL,
      gate_assignment TEXT NOT NULL DEFAULT '', shift TEXT NOT NULL DEFAULT 'General', phone TEXT NOT NULL DEFAULT '',
      id_number TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'On duty', joined_on TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '', created_by_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(project_id, code)
    );
    CREATE TABLE IF NOT EXISTS id_card_controls (
      worker_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
      decided_by TEXT NOT NULL DEFAULT '', decided_by_name TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS legal_documents (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, document_number TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Statutory Licence', party TEXT NOT NULL DEFAULT '', issue_date TEXT NOT NULL DEFAULT '',
      expiry_date TEXT NOT NULL DEFAULT '', confidentiality TEXT NOT NULL DEFAULT 'Internal', status TEXT NOT NULL DEFAULT 'Active',
      version TEXT NOT NULL DEFAULT '1.0', tags TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '', created_by_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
      file_name TEXT NOT NULL, mime_type TEXT NOT NULL DEFAULT 'application/octet-stream', size_bytes INTEGER NOT NULL,
      content BLOB NOT NULL, label TEXT NOT NULL DEFAULT '', uploaded_by TEXT NOT NULL DEFAULT '', uploader_name TEXT NOT NULL DEFAULT '',
      uploader_role TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
      storage_driver TEXT NOT NULL DEFAULT 'sqlite', storage_key TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_attachments_entity ON attachments(entity_type, entity_id);
    CREATE TABLE IF NOT EXISTS induction_documents (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, worker_id TEXT NOT NULL, worker_code TEXT NOT NULL DEFAULT '',
      worker_name TEXT NOT NULL DEFAULT '', contractor TEXT NOT NULL DEFAULT '', induction_ref TEXT NOT NULL DEFAULT '',
      document_type TEXT NOT NULL, title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
      review_status TEXT NOT NULL DEFAULT 'Pending review', reviewed_by TEXT NOT NULL DEFAULT '', reviewed_by_name TEXT NOT NULL DEFAULT '',
      reviewed_at TEXT, review_notes TEXT NOT NULL DEFAULT '', uploaded_by TEXT NOT NULL DEFAULT '', uploader_name TEXT NOT NULL DEFAULT '',
      uploader_role TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      FOREIGN KEY (worker_id) REFERENCES records(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS download_documents (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, section_id TEXT NOT NULL, title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', attachment_id TEXT NOT NULL,
      extracted_text TEXT, extracted_format TEXT NOT NULL DEFAULT '', extracted_note TEXT NOT NULL DEFAULT '',
      uploaded_by TEXT NOT NULL DEFAULT '', uploader_name TEXT NOT NULL DEFAULT '', uploader_role TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_download_documents_section ON download_documents(section_id, project_id);
  `)

  const ensureColumns = (table, columns) => {
    const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name))
    for (const [name, definition] of columns) {
      if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`)
    }
  }
  ensureColumns('projects', [
    ['client', "TEXT NOT NULL DEFAULT ''"], ['location', "TEXT NOT NULL DEFAULT ''"], ['manager', "TEXT NOT NULL DEFAULT ''"],
    ['progress', 'INTEGER NOT NULL DEFAULT 0'], ['start_date', "TEXT NOT NULL DEFAULT ''"], ['end_date', "TEXT NOT NULL DEFAULT ''"],
    ['description', "TEXT NOT NULL DEFAULT ''"], ['accent', "TEXT NOT NULL DEFAULT '#8DB9F0'"],
  ])
  ensureColumns('records', [
    ['trade', "TEXT NOT NULL DEFAULT ''"], ['project_id', "TEXT NOT NULL DEFAULT 'PR-2026-001'"],
    ['version', 'INTEGER NOT NULL DEFAULT 1'], ['description', "TEXT NOT NULL DEFAULT ''"],
    ['location', "TEXT NOT NULL DEFAULT ''"], ['priority', "TEXT NOT NULL DEFAULT 'Medium'"], ['meta_json', "TEXT NOT NULL DEFAULT '{}'"],
  ])
  ensureColumns('safety_metrics', [['project_id', "TEXT NOT NULL DEFAULT 'PR-2026-001'"]])
  ensureColumns('conversations', [['actor_id', "TEXT NOT NULL DEFAULT ''"]])
  ensureColumns('whatsapp_messages', [['actor_id', "TEXT NOT NULL DEFAULT ''"]])
  // Values filled in during a workflow step (root cause, readings, who will fix it), kept with the history entry.
  db.exec('CREATE TABLE IF NOT EXISTS workflow_step_details (event_id TEXT PRIMARY KEY, record_id TEXT NOT NULL, details_json TEXT NOT NULL, created_at TEXT NOT NULL)')
  ensureColumns('whatsapp_sessions', [['pending_json', "TEXT NOT NULL DEFAULT ''"]])
  ensureColumns('attendance_metrics', [['project_id', "TEXT NOT NULL DEFAULT 'PR-2026-001'"]])
  ensureColumns('attachments', [
    ['storage_driver', "TEXT NOT NULL DEFAULT 'sqlite'"], ['storage_key', "TEXT NOT NULL DEFAULT ''"],
  ])
  // Readable text cached from uploaded Downloads documents so Biggie can search them without re-reading the file.
  ensureColumns('download_documents', [
    ['extracted_text', 'TEXT'], ['extracted_format', "TEXT NOT NULL DEFAULT ''"], ['extracted_note', "TEXT NOT NULL DEFAULT ''"],
  ])
  // Security Gate location checks: which gate was used and where the scanning device said it was.
  ensureColumns('gate_events', [
    ['gate_id', "TEXT NOT NULL DEFAULT ''"], ['gps_lat', 'REAL'], ['gps_lng', 'REAL'],
    ['gps_accuracy_m', 'REAL'], ['gps_distance_m', 'REAL'],
    ['shift', "TEXT NOT NULL DEFAULT ''"], ['attendance_date', "TEXT NOT NULL DEFAULT ''"],
    ['manual_reason', "TEXT NOT NULL DEFAULT ''"], ['client_event_id', "TEXT NOT NULL DEFAULT ''"],
  ])
  // One event per client-generated id, so an offline queue can safely retry a send (Phase 3b uses this).
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_gate_events_client_event ON gate_events(client_event_id) WHERE client_event_id <> ''")
  // Sign-in by email, password reset codes, site access codes and the first-time guide (server/account-store.mjs).
  const accounts = createAccountStore(db, { getUser: (id) => getUser(id), createUser: (input) => createUser(input), updateUser: (id, patch) => updateUser(id, patch) })
  db.exec('PRAGMA foreign_keys = ON;')

  const insertProjectStmt = db.prepare(`
    INSERT INTO projects (id, code, name, status, created_at, client, location, manager, progress, start_date, end_date, description, accent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING
  `)
  // A workspace database never gets the sample projects back, even after its workspace file is removed.
  const sampleData = !workspace && db.prepare("SELECT value FROM app_metadata WHERE key = 'dataset'").get()?.value !== 'workspace'
  const createdAt = nowIso()
  if (sampleData) {
    for (const [id, name, status] of sampleProjects) {
      const p = projectProfiles[id]
      insertProjectStmt.run(id, id, name, status, createdAt, p.client, p.location, p.manager, p.progress, p.startDate, p.endDate, p.description, p.accent)
    }
  }
  db.prepare("UPDATE records SET project_id = reference WHERE record_type = 'project'").run()

  // Default project scope: every project in the database (refreshed after a workspace is applied).
  let ALL_PROJECT_IDS = []
  const refreshProjectIds = () => { ALL_PROJECT_IDS = db.prepare('SELECT id FROM projects ORDER BY name').all().map((row) => row.id) }
  refreshProjectIds()

  if (seed && sampleData) {
    const insertRecord = db.prepare(`
      INSERT OR IGNORE INTO records
        (id, module, record_type, name, reference, owner, trade, status, due_date, project_id, version, description, location, priority, meta_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `)
    const insertSafety = db.prepare('INSERT OR IGNORE INTO safety_trend (project_id, month, compliance, lost_time_incidents, position) VALUES (?, ?, ?, ?, ?)')
    const insertAttendance = db.prepare('INSERT OR IGNORE INTO attendance_trend (project_id, day_label, attendance_count, position) VALUES (?, ?, ?, ?)')
    const insertNotification = db.prepare('INSERT INTO notifications (id, project_id, type, title, body, severity, link, read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)')
    const now = nowIso()
    db.exec('BEGIN')
    try {
      for (const [module, type, name, reference, owner, status, dueDate] of sampleRecords) {
        const projectId = type === 'project' ? reference : 'PR-2026-001'
        insertRecord.run(randomUUID(), module, type, name, reference, owner, '', status, dueDate, projectId, '', '', type === 'permit' || type === 'incident' ? 'High' : 'Medium', '{}', now, now)
      }
      for (const [module, type, name, reference, owner, status, dueDate, projectId, trade, priority, location, description, meta] of extraRecords) {
        insertRecord.run(randomUUID(), module, type, name, reference, owner, trade, status, dueDate, projectId, description, location, priority, JSON.stringify(meta ?? {}), now, now)
      }
      for (const projectId of ALL_PROJECT_IDS) {
        const trend = trendForProject(projectId)
        trend.safety.forEach(([month, compliance, lost], index) => insertSafety.run(projectId, month, compliance, lost, index))
        trend.attendance.forEach(([day, count], index) => insertAttendance.run(projectId, day, count, index))
      }
      if (!db.prepare('SELECT 1 FROM notifications LIMIT 1').get()) {
        let minutes = 5
        for (const [projectId, type, title, body, severity, link] of sampleNotifications) {
          insertNotification.run(randomUUID(), projectId, type, title, body, severity, link, new Date(Date.now() - minutes * 60000).toISOString())
          minutes += 37
        }
      }
      const insertGateEvent = db.prepare('INSERT INTO gate_events (id, project_id, code, kind, name, direction, gate, method, result, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      if (!db.prepare('SELECT 1 FROM gate_events LIMIT 1').get()) {
        let mins = 12
        for (const [projectId, code, direction, gate, method, result, detail] of sampleGateEvents) {
          let kind = 'worker'; let name = 'Arun Kumar'
          if (code === 'WRK-09118') name = 'Meena Iyer'
          if (code === 'WRK-07764') { name = 'Joseph D.' }
          if (code === 'GA-001') { kind = 'access'; name = 'North Gate entry · Senthil V.' }
          if (code === 'VIS-0209') { kind = 'visitor'; name = 'Visitor pass V-209 · R. Nair' }
          if (code === 'UNKNOWN-8841') { kind = 'unknown'; name = 'Unregistered card' }
          if (code === 'VEH-0341') { kind = 'vehicle'; name = 'Tipper TN 09 AK 8821' }
          insertGateEvent.run(randomUUID(), projectId, code, kind, name, direction, gate, method, result, detail, new Date(Date.now() - mins * 60000).toISOString())
          mins += 27
        }
      }
      if (!db.prepare('SELECT 1 FROM conversations LIMIT 1').get()) {
        const conversationId = randomUUID()
        const stamp = new Date(Date.now() - 3600000).toISOString()
        db.prepare('INSERT INTO conversations (id, project_id, title, language, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(conversationId, 'PR-2026-001', 'Weekly safety briefing', 'en', stamp, stamp)
        const insertMessage = db.prepare('INSERT INTO messages (id, conversation_id, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        insertMessage.run(randomUUID(), conversationId, 'user', 'Give me this week\'s safety briefing for Metro Rail Depot.', '{}', stamp)
        insertMessage.run(randomUUID(), conversationId, 'assistant', 'Here is the current position for Metro Rail Depot:\n\n• 2 active or approved permits, with 1 expiring today.\n• 2 open observations and 1 open NCR requiring corrective action.\n• 1 incident under review (a dropped hand tool near miss, no injury).\n• 8 fall arrest harnesses in stock against a minimum of 20.\n\nRecommended focus today: close out PTW-2026-184, approve or return PTW-2026-196, and raise a PPE replenishment request for harnesses.', JSON.stringify({ sources: ['PTW-2026-184', 'PTW-2026-196', 'OBS-2026-066', 'NCR-2026-018', 'PPE-2026-054'] }), new Date(Date.now() - 3550000).toISOString())
      }
      if (!db.prepare('SELECT 1 FROM workflow_events LIMIT 1').get()) {
        const find = db.prepare('SELECT id, project_id, status FROM records WHERE reference = ?')
        const addEvent = db.prepare(`INSERT INTO workflow_events (id, project_id, record_id, actor_id, actor_role, action, from_status, to_status, reason, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        const seeds = [
          ['PTW-2026-196', 'suresh.k', 'supervisor', 'submit_for_approval', 'Draft', 'Pending approval', 'RA and confined space controls verified at Sump 2', { risk_assessment_complete: true, controls_verified: true }, 9],
          ['OBS-2026-061', 'meera.s', 'safety_officer', 'assign_corrective_action', 'Open', 'In progress', 'Corrective action assigned to MEP Team 4', { corrective_action_assigned: true }, 26],
          ['OBS-2026-058', 'david.raj', 'safety_manager', 'verify_corrective_action', 'In progress', 'Closed', 'Fire point access restored and photographed', { corrective_action_verified: true }, 18],
          ['NCR-2026-011', 'kavya.m', 'project_admin', 'verify_capa_effectiveness', 'In progress', 'Closed', 'Survey confirms joint tolerance within EHS spec', { capa_verified: true }, 52],
          ['INS-2026-088', 'david.raj', 'safety_manager', 'complete_inspection', 'Scheduled', 'Completed', 'All lifting gear colour codes verified', { checklist_complete: true }, 41],
        ]
        for (const [ref, actor, role, action, from, to, reason, evidence, hoursAgo] of seeds) {
          const record = find.get(ref)
          if (!record) continue
          addEvent.run(randomUUID(), record.project_id, record.id, actor, role, action, from, to, reason, JSON.stringify(evidence), new Date(Date.now() - hoursAgo * 3600000).toISOString())
        }
      }
      db.prepare("INSERT INTO app_metadata (key, value) VALUES ('dataset', 'sample') ON CONFLICT(key) DO NOTHING").run()
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  if (seed && adminPassword) {
    // A real site: the administrator's account only. Accounts left on the public demo password can't be used.
    const [owner] = DEMO_USERS
    const users = db.prepare('SELECT id, username, password_hash, active FROM users').all()
    const admin = users.find((row) => row.username.toLowerCase() === owner.username)
    // The setting is applied when it is new or has been changed, so a password the administrator later chooses
    // in the app is kept across restarts, and changing the setting is the way back in after a forgotten password.
    const marker = db.prepare("SELECT value FROM app_metadata WHERE key = 'admin_password_setting'").get()?.value
    const settingChanged = !marker || !verifyPassword(adminPassword, marker)
    if (!admin) {
      db.prepare(`INSERT INTO users (id, username, display_name, department, role, password_hash, phone, project_ids, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`)
        .run(randomUUID(), owner.username, owner.displayName, owner.department, owner.role, hashPassword(adminPassword), owner.phone ?? '', JSON.stringify(owner.projects), nowIso())
    } else if (settingChanged) {
      db.prepare('UPDATE users SET password_hash = ?, active = 1 WHERE id = ?').run(hashPassword(adminPassword), admin.id)
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(admin.id)
    }
    if (settingChanged) {
      db.prepare("INSERT INTO app_metadata (key, value) VALUES ('admin_password_setting', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(hashPassword(adminPassword))
    }
    const sampleNames = new Set(DEMO_USERS.map((demo) => demo.username))
    for (const row of users) {
      if (row === admin || !row.active || !sampleNames.has(row.username.toLowerCase())) continue
      if (!verifyPassword(PUBLIC_DEMO_PASSWORD, row.password_hash)) continue
      db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(row.id)
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id)
    }
  } else if (seed) {
    const findUser = db.prepare('SELECT 1 FROM users WHERE lower(username) = lower(?)')
    const insertUser = db.prepare(`INSERT INTO users (id, username, display_name, department, role, password_hash, phone, project_ids, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`)
    for (const demo of DEMO_USERS) {
      // Add newly introduced demo accounts to an existing seeded database without touching other users.
      if (findUser.get(demo.username)) continue
      insertUser.run(randomUUID(), demo.username, demo.displayName, demo.department, demo.role, hashPassword(DEMO_PASSWORD), demo.phone ?? '', JSON.stringify(demo.projects), nowIso())
    }
  }
  if (seed && sampleData) {
    if (!db.prepare('SELECT 1 FROM staff_members LIMIT 1').get()) {
      const insertStaff = db.prepare(`INSERT INTO staff_members (id, project_id, staff_type, code, name, company, department, role_title, phone, email, id_number, status, joined_on, last_in_at, last_out_at, notes, active, created_by, created_by_name, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'admin', 'Logesh Kannan', ?, ?)`)
      const insertMovement = db.prepare('INSERT INTO staff_movements (id, staff_id, project_id, direction, recorded_by, recorded_by_name, note, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      const at = (daysAgo, hour, minute = 0) => { const d = new Date(Date.now() - daysAgo * 86400000); d.setUTCHours(hour, minute, 0, 0); return d.toISOString() }
      const staffSeeds = [
        ['PR-2026-001', 'contractor', 'CON-0004', 'Lakshmi N.', 'Metro Contractors', '', 'Welder', '+91 98410 50014', 'lakshmi.n@metrocontractors.in', 'ID-TN-882014', 'In', '2025-06-18', at(0, 8, 40), at(2, 18, 10), '6G certified welder · working at Block C', at(9, 10, 15)],
        ['PR-2026-001', 'contractor', 'CON-0002', 'Fathima A.', 'North Infra Ltd.', '', 'Electrician', '+91 98410 50012', 'fathima.a@northinfra.in', 'ID-KL-771902', 'Out', '2026-10-15', at(3, 8, 5), at(3, 17, 45), 'Valid wireman licence on file', at(6, 11, 20)],
        ['PR-2026-001', 'employee', 'EMP-0001', 'Kavitha R.', 'SANTRA Infra Projects', 'Projects', 'Planning Engineer', '+91 98400 10001', 'kavitha.r@santra.example', 'ID-TN-441020', 'In', '2024-03-11', at(0, 8, 12), at(1, 18, 20), 'Primavera P6 lead for Metro Rail Depot', at(18, 9, 0)],
        ['PR-2026-001', 'contractor', 'CON-0001', 'Murugan S.', 'Metro Contractors', '', 'Steel Fixer', '+91 98410 50011', 'murugan.s@metrocontractors.in', 'ID-TN-661184', 'In', '2026-12-01', at(0, 8, 25), at(1, 18, 5), 'Induction batch W50-A completed', at(4, 9, 30)],
        ['PR-2026-001', 'employee', 'EMP-0002', 'Suresh Babu', 'SANTRA Infra Projects', 'Operations', 'Site Supervisor', '+91 98400 10002', 'suresh.b@santra.example', 'ID-TN-441021', 'In', '2025-01-06', at(0, 7, 55), at(2, 18, 30), 'Supervises Block A & B works', at(14, 15, 10)],
        ['PR-2026-001', 'contractor', 'CON-0003', 'Imran K.', 'East Safety Co.', '', 'Scaffolder', '+91 98410 50013', 'imran.k@eastsafety.in', 'ID-AP-550391', 'In', '2026-12-10', at(0, 8, 18), at(5, 18, 0), 'Scaffold inspector Level 1', at(2, 16, 40)],
        ['PR-2026-001', 'employee', 'EMP-0004', 'Divya S.', 'SANTRA Infra Projects', 'Human Resources', 'HR Executive', '+91 98400 10004', 'divya.s@santra.example', 'ID-TN-441023', 'Out', '2023-08-21', at(4, 8, 50), at(4, 17, 35), 'Handles labour compliance records', at(25, 12, 5)],
        ['PR-2026-001', 'employee', 'EMP-0003', 'Naveen P.', 'SANTRA Infra Projects', 'Procurement', 'Stores Incharge', '+91 98400 10003', 'naveen.p@santra.example', 'ID-TN-441022', 'Out', '2026-11-02', at(6, 8, 15), at(6, 18, 40), 'PPE store custody', at(11, 14, 25)],
        ['PR-2026-014', 'employee', 'EMP-0001', 'Harini M.', 'SANTRA Infra Projects', 'Quality', 'QA/QC Engineer', '+91 98400 20001', 'harini.m@santra.example', 'ID-TN-451001', 'In', '2025-09-08', at(0, 8, 30), at(3, 18, 15), 'Station QA/QC coordination', at(13, 10, 45)],
      ]
      for (const [projectId, staffType, code, name, company, department, roleTitle, phone, email, idNumber, status, joinedOn, lastInAt, lastOutAt, notes, createdAt] of staffSeeds) {
        const id = randomUUID()
        insertStaff.run(id, projectId, staffType, code, name, company, department, roleTitle, phone, email, idNumber, status, joinedOn, lastInAt, lastOutAt, notes, createdAt, lastInAt)
        insertMovement.run(randomUUID(), id, projectId, 'IN', 'admin', 'Logesh Kannan', 'Opened for the day', lastInAt)
        if (status === 'Out') insertMovement.run(randomUUID(), id, projectId, 'OUT', 'admin', 'Logesh Kannan', 'Closed for the day', lastOutAt)
      }
    }

    if (!db.prepare('SELECT 1 FROM security_team_members LIMIT 1').get()) {
      const insertSecurity = db.prepare(`INSERT INTO security_team_members (id, project_id, code, name, designation, gate_assignment, shift, phone, id_number, status, joined_on, notes, created_by, created_by_name, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'admin', 'Logesh Kannan', ?, ?)`)
      const securitySeeds = [
        ['PR-2026-001', 'SEC-001', 'Senthil V.', 'Security Officer', 'North Gate', 'Shift A', '+91 98420 30001', 'PSARA-TN-1108', 'On duty', '2024-01-15', 'Overall gate operations and incident escalation.', 30, 6],
        ['PR-2026-001', 'SEC-002', 'Prakash M.', 'Head Security Supervisor', 'Main Gate', 'General', '+91 98420 30002', 'PSARA-TN-1121', 'On duty', '2023-11-02', 'Supervises all three shifts and visitor escorting.', 27, 8],
        ['PR-2026-001', 'SEC-003', 'Anitha K.', 'Gate Incharge', 'East Gate', 'Shift B', '+91 98420 30003', 'PSARA-TN-1187', 'On duty', '2025-02-10', 'Handles material gate passes and vehicle logging.', 22, 4],
        ['PR-2026-001', 'SEC-004', 'Bala G.', 'Security Guard', 'North Gate', 'Shift C', '+91 98420 30004', 'PSARA-TN-1240', 'Off duty', '2025-07-19', 'Night shift access control.', 16, 3],
        ['PR-2026-001', 'SEC-005', 'Ramesh T.', 'Security Guard', 'South Gate', 'Shift A', '+91 98420 30005', 'PSARA-TN-1262', 'On leave', '2026-03-04', 'Covering South Gate; leave approved to 22 Dec.', 9, 5],
        ['PR-2026-014', 'SEC-001', 'Ganesh P.', 'Security Officer', 'Tunnel Gate', 'General', '+91 98420 30014', 'PSARA-TN-1150', 'On duty', '2024-05-20', 'Tunnel gate incharge for Package 2.', 12, 2],
      ]
      for (const [projectId, code, name, designation, gate, shift, phone, idNumber, status, joinedOn, notes, daysAgo, hour] of securitySeeds) {
        const stamp = new Date(Date.now() - daysAgo * 86400000); stamp.setUTCHours(hour, 15, 0, 0)
        insertSecurity.run(randomUUID(), projectId, code, name, designation, gate, shift, phone, idNumber, status, joinedOn, notes, stamp.toISOString(), stamp.toISOString())
      }
    }

    if (!db.prepare('SELECT 1 FROM legal_documents LIMIT 1').get()) {
      const insertLegal = db.prepare(`INSERT INTO legal_documents (id, project_id, title, document_number, category, party, issue_date, expiry_date, confidentiality, status, version, tags, notes, created_by, created_by_name, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'admin', 'Logesh Kannan', ?, ?)`)
      const legalSeeds = [
        ['PR-2026-001', 'Factory Licence — Metro Rail Depot', 'FL/TN/2026/0412', 'Statutory Licence', 'Directorate of Industrial Safety & Health, Tamil Nadu', '2026-04-01', '2027-03-31', 'Confidential', 'Active', '2.1', 'statutory, factory, licence', 'Renewed for FY 2026–27. Original available in the site admin safe; attach a scanned copy here.', 35],
        ['PR-2026-001', 'Contractor Labour Licence — Metro Contractors', 'CLRA/TN/2026/0198', 'Labour Licence', 'Metro Contractors', '2026-01-12', '2026-12-31', 'Internal', 'Active', '1.0', 'clra, contractor, labour', 'Covers 180 contract workmen. Renewal application due before 15 December 2026.', 28],
        ['PR-2026-001', 'Workmen Compensation Policy', 'WC/2026/77841', 'Insurance Policy', 'New India Assurance Co. Ltd.', '2026-06-15', '2027-06-14', 'Internal', 'Active', '1.0', 'insurance, workmen, policy', 'Group personal accident cover for 450 workmen including subcontractors.', 20],
        ['PR-2026-001', 'ISO 45001:2018 Certificate', 'BSI-OHS-45001-2091', 'Management System', 'BSI Group India', '2025-09-10', '2028-09-09', 'Internal', 'Active', '3.0', 'iso, ohsms, certificate', 'Occupational health & safety management system certification for all southern region projects.', 18],
        ['PR-2026-001', 'Labour Welfare Fund Return — November 2026', 'LWF/TN/2026/11', 'Statutory Return', 'Tamil Nadu Labour Welfare Board', '2025-11-20', '', 'Internal', 'Archived', '1.0', 'lwf, return, 2025', 'Archived filing for the prior financial year; kept for audit traceability.', 22],
      ]
      for (const [projectId, title, docNumber, category, party, issueDate, expiryDate, confidentiality, status, version, tags, notes, daysAgo] of legalSeeds) {
        const stamp = new Date(Date.now() - daysAgo * 86400000).toISOString()
        insertLegal.run(randomUUID(), projectId, title, docNumber, category, party, issueDate, expiryDate, confidentiality, status, version, tags, notes, stamp, stamp)
      }
    }
  }

  const workspaceResult = workspace
    ? applyWorkspaceToDatabase(db, workspace, { backupDir: path === ':memory:' ? '' : backupDir })
    : null
  if (workspace) refreshProjectIds()
  const isWorkspace = () => db.prepare("SELECT value FROM app_metadata WHERE key = 'dataset'").get()?.value === 'workspace'
  // The bundled site layout belongs to the sample projects; a workspace starts without one.
  const siteLayout = isWorkspace()
    ? { gateLocations: [], zones: [], emergencyPoints: [], fireEquipment: [] }
    : { gateLocations: sampleGateLocations, zones: sampleZones, emergencyPoints: sampleEmergencyPoints, fireEquipment: sampleFireEquipment }

  const scopeOf = (projectIds) => (projectIds?.length ? projectIds : ALL_PROJECT_IDS)
  const recordSelect = `SELECT id, module, record_type, name, reference, owner, trade, status, due_date, version, project_id, description, location, priority, meta_json, created_at, updated_at FROM records`

  function listProjects(projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    if (!ids.length) return []
    return db.prepare(`SELECT * FROM projects WHERE id IN (${inClause(ids)}) ORDER BY name`).all(...ids).map(toProject)
  }

  function getProject(id, projectIds = ALL_PROJECT_IDS) {
    return listProjects(projectIds).find((project) => project.id === id) ?? null
  }

  /** The project new records fall back to when the caller does not name one. */
  const defaultProjectId = () => ALL_PROJECT_IDS[0] ?? 'PR-2026-001'

  /** Monthly safety reports for the scope, newest month first. */
  function listMonthlyReports(projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    if (!ids.length) return []
    return db.prepare(`SELECT * FROM monthly_reports WHERE project_id IN (${inClause(ids)}) ORDER BY month DESC, project_id`).all(...ids).map(toMonthlyReport)
  }

  function getWorkspaceInfo() {
    const info = readWorkspaceInfo(db)
    return info ? { id: info.id, name: info.name, appliedAt: info.appliedAt } : null
  }

  function listRecords({ module, type, types, query = '', status, priority, projectIds = ALL_PROJECT_IDS, limit = 100, offset = 0, sort = 'updated' } = {}) {
    const ids = scopeOf(projectIds)
    if (!ids.length) return { records: [], total: 0, limit, offset }
    const conditions = [`project_id IN (${inClause(ids)})`]
    const params = [...ids]
    if (module) { conditions.push('module = ?'); params.push(module) }
    if (type) { conditions.push('record_type = ?'); params.push(type) }
    if (types?.length) { conditions.push(`record_type IN (${inClause(types)})`); params.push(...types) }
    if (status) { conditions.push('status = ?'); params.push(status) }
    if (priority) { conditions.push('priority = ?'); params.push(priority) }
    if (query) {
      conditions.push("(name LIKE ? ESCAPE '\\' OR reference LIKE ? ESCAPE '\\' OR owner LIKE ? ESCAPE '\\' OR status LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')")
      const like = `%${query.replace(/[\\%_]/g, '\\$&')}%`
      params.push(like, like, like, like, like)
    }
    const where = `WHERE ${conditions.join(' AND ')}`
    const count = db.prepare(`SELECT COUNT(*) AS count FROM records ${where}`).get(...params).count
    const order = sort === 'due' ? 'due_date ASC, name ASC' : sort === 'name' ? 'name ASC' : sort === 'priority' ? "CASE priority WHEN 'Critical' THEN 0 WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END, due_date ASC" : 'updated_at DESC, name ASC'
    const rows = db.prepare(`${recordSelect} ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...params, limit, offset)
    return { records: rows.map(toRecord), total: count, limit, offset }
  }

  function getRecord(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    if (!ids.length) return null
    const row = db.prepare(`${recordSelect} WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    return row ? toRecord(row) : null
  }

  function createRecord(input, { projectId = defaultProjectId() } = {}) {
    const now = nowIso()
    let code = typeof input.code === 'string' ? input.code.trim() : ''
    if (!code) {
      if (input.type === 'project') throw Object.assign(new Error('Project code is required.'), { status: 400 })
      const rows = db.prepare('SELECT reference FROM records WHERE project_id = ? AND record_type = ?').all(projectId, input.type)
      code = nextReference(rows, input.type)
      if (!code) throw Object.assign(new Error('This record type does not support automatic numbering.'), { status: 400 })
    }
    const record = {
      id: randomUUID(), module: input.module, type: input.type, name: input.name.trim(), code,
      owner: input.owner.trim(), trade: input.trade?.trim() ?? '', status: input.status.trim(), date: input.date,
      description: input.description?.trim() ?? '', location: input.location?.trim() ?? '', priority: input.priority ?? 'Medium',
      meta: input.meta && typeof input.meta === 'object' ? input.meta : {},
      version: 1, projectId: input.type === 'project' ? code : projectId,
    }
    db.exec('BEGIN')
    try {
      db.prepare(`
        INSERT INTO records (id, module, record_type, name, reference, owner, trade, status, due_date, project_id, version, description, location, priority, meta_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(record.id, record.module, record.type, record.name, record.code, record.owner, record.trade, record.status, record.date, record.projectId, record.version, record.description, record.location, record.priority, JSON.stringify(record.meta), now, now)
      if (record.type === 'project') {
        const accent = record.meta.accent || ['#8DB9F0', '#438BD8', '#20A779', '#A78BFA'][Math.floor(Math.random() * 4)]
        db.prepare(`INSERT INTO projects (id, code, name, status, created_at, client, location, manager, progress, start_date, end_date, description, accent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(record.code, record.code, record.name, record.status, now, record.meta.client ?? '', record.location, record.owner, 0, record.meta.startDate ?? record.date, record.meta.endDate ?? '', record.description, accent)
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      if (String(error?.message ?? '').includes('UNIQUE constraint failed: projects')) {
        throw Object.assign(new Error('A project with that code already exists.'), { status: 409 })
      }
      throw error
    }
    return { ...record, createdAt: now, updatedAt: now }
  }

  function updateRecord(id, input, { projectIds = ALL_PROJECT_IDS } = {}) {
    if (input.status !== undefined) throw Object.assign(new Error('Record status must be changed through a workflow transition.'), { status: 400 })
    const ids = scopeOf(projectIds)
    const existing = db.prepare(`SELECT * FROM records WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!existing) return null
    const clean = (key, fallback) => (input[key] === undefined ? fallback : String(input[key]).trim())
    const next = {
      module: clean('module', existing.module), type: clean('type', existing.record_type), name: clean('name', existing.name),
      code: clean('code', existing.reference), owner: clean('owner', existing.owner), trade: clean('trade', existing.trade),
      status: existing.status, date: clean('date', existing.due_date), description: clean('description', existing.description ?? ''),
      location: clean('location', existing.location ?? ''), priority: clean('priority', existing.priority ?? 'Medium'),
      meta: input.meta && typeof input.meta === 'object' ? input.meta : parseJson(existing.meta_json || '{}', {}),
    }
    const now = nowIso()
    db.exec('BEGIN')
    try {
      const result = db.prepare(`
        UPDATE records SET module = ?, record_type = ?, name = ?, reference = ?, owner = ?, trade = ?, due_date = ?, description = ?, location = ?, priority = ?, meta_json = ?, version = version + 1, updated_at = ?
        WHERE id = ? AND version = ?
      `).run(next.module, next.type, next.name, next.code, next.owner, next.trade, next.date, next.description, next.location, next.priority, JSON.stringify(next.meta), now, id, existing.version)
      if (result.changes !== 1) throw Object.assign(new Error('This record changed since it was loaded. Refresh it before trying again.'), { status: 409 })
      if (existing.record_type === 'project') {
        db.prepare('UPDATE projects SET name = ?, status = ?, description = ?, location = ?, manager = ?, progress = ? WHERE id = ?')
          .run(next.name, next.status, next.description, next.location, next.owner, Number(next.meta.progress ?? 0), existing.reference)
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return { ...toRecord(existing), ...next, version: existing.version + 1, updatedAt: now }
  }

  function getWorkflowHistory(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    return db.prepare(`
      SELECT id, record_id AS recordId, actor_id AS actorId, actor_role AS actorRole, action, from_status AS fromStatus, to_status AS toStatus,
        reason, evidence_json AS evidenceJson, created_at AS createdAt
      FROM workflow_events WHERE record_id = ? AND project_id IN (${inClause(ids)}) ORDER BY rowid DESC
    `).all(id, ...ids).map((event) => ({ ...event, evidence: parseJson(event.evidenceJson, {}), evidenceJson: undefined }))
  }

  const lastStepActor = (id, action) => db.prepare('SELECT actor_id FROM workflow_events WHERE record_id = ? AND action = ? ORDER BY rowid DESC LIMIT 1').get(id, action)?.actor_id

  /** Values entered during workflow steps, keyed by history entry. */
  function getWorkflowStepDetails(recordId) {
    return Object.fromEntries(db.prepare('SELECT event_id, details_json FROM workflow_step_details WHERE record_id = ?').all(recordId).map((row) => [row.event_id, parseJson(row.details_json, {})]))
  }

  function canPerformWorkflowAction(id, action, actorId) {
    const stepType = db.prepare('SELECT record_type FROM records WHERE id = ?').get(id)?.record_type
    if (stepType && independenceConflict(stepType, action, actorId, (name) => lastStepActor(id, name))) return false
    const sourceAction = { verify_worker: 'submit_for_verification', reject_worker: 'submit_for_verification', approve_permit: 'submit_for_approval', close_incident: 'start_incident_review' }[action]
    if (!sourceAction) return true
    const sourceEvent = db.prepare('SELECT actor_id FROM workflow_events WHERE record_id = ? AND action = ? ORDER BY rowid DESC LIMIT 1').get(id, sourceAction)
    // A worker brought in already waiting for a check (imported or seeded) has no sender to differ from.
    if (!sourceEvent) return sourceAction === 'submit_for_verification'
    return sourceEvent.actor_id !== actorId
  }

  function transitionRecord(id, input, context) {
    const ids = scopeOf(context.projectIds)
    const existing = db.prepare(`SELECT * FROM records WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!existing) return { error: 'Record not found in the selected project scope.', status: 404 }
    const record = toRecord(existing)
    const step = prepareStepTransition(record, input, context, (name) => lastStepActor(id, name))
    if (step.error) return step
    const validation = validateTransition(record, step.input, context.role)
    if (validation.error) return validation
    const approvalSourceAction = { verify_worker: 'submit_for_verification', reject_worker: 'submit_for_verification', approve_permit: 'submit_for_approval', close_incident: 'start_incident_review' }[input.action]
    if (approvalSourceAction) {
      const sourceEvent = db.prepare('SELECT actor_id FROM workflow_events WHERE record_id = ? AND action = ? ORDER BY rowid DESC LIMIT 1').get(id, approvalSourceAction)
      if (!sourceEvent && approvalSourceAction !== 'submit_for_verification') return { error: 'The required submitted or review history is missing for this approval.', status: 409 }
      if (sourceEvent?.actor_id === context.actorId) return { error: input.action === 'verify_worker' || input.action === 'reject_worker' ? 'You sent this worker for verification, so another person must check it.' : 'A different authorized reviewer must approve this workflow step.', status: 403 }
    }
    if (input.action === 'verify_access' || input.action === 'admit_worker') {
      const activeWorker = db.prepare("SELECT 1 FROM records WHERE project_id = ? AND record_type = 'worker' AND reference = ? AND status IN ('Active', 'Inside', 'Outside', 'Suspended')").get(existing.project_id, input.evidence.workerCode.trim())
      if (!activeWorker) return { error: 'Gate access requires a matching active worker in this project.', status: 400 }
    }
    const now = nowIso()
    const eventId = randomUUID()
    const evidence = input.evidence ?? {}
    db.exec('BEGIN')
    try {
      const result = db.prepare('UPDATE records SET status = ?, version = version + 1, updated_at = ? WHERE id = ? AND project_id = ? AND version = ?')
        .run(validation.transition.to, now, id, existing.project_id, existing.version)
      if (result.changes !== 1) { db.exec('ROLLBACK'); return { error: 'This record changed since it was loaded. Refresh it before trying again.', status: 409 } }
      db.prepare(`INSERT INTO workflow_events (id, project_id, record_id, actor_id, actor_role, action, from_status, to_status, reason, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(eventId, existing.project_id, id, context.actorId, context.role, validation.transition.action, existing.status, validation.transition.to, input.reason?.trim() ?? '', JSON.stringify(evidence), now)
      if (step.patch) db.prepare('UPDATE records SET meta_json = ?, owner = ?, due_date = ?, location = ? WHERE id = ?').run(JSON.stringify(step.patch.meta), step.patch.owner, step.patch.date, step.patch.location, id)
      if (step.details) db.prepare('INSERT INTO workflow_step_details (event_id, record_id, details_json, created_at) VALUES (?, ?, ?, ?)').run(eventId, id, JSON.stringify(step.details), now)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    return {
      record: { ...record, ...(step.patch ?? {}), status: validation.transition.to, version: existing.version + 1, updatedAt: now },
      event: { id: eventId, action: validation.transition.action, fromStatus: record.status, toStatus: validation.transition.to, createdAt: now },
    }
  }

  function getDashboard(projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const scope = `project_id IN (${inClause(ids)})`
    const count = (sql, ...params) => db.prepare(sql).get(...params, ...ids).count
    const num = (sql, ...params) => Number(db.prepare(sql).get(...params, ...ids)?.value ?? 0)
    const dataset = db.prepare("SELECT value FROM app_metadata WHERE key = 'dataset'").get()?.value ?? 'local'
    let safetyTrend = db.prepare(`SELECT month AS name, ROUND(AVG(compliance), 1) AS score, SUM(lost_time_incidents) AS lostTime FROM safety_trend WHERE ${scope} GROUP BY month ORDER BY MIN(position)`).all(...ids)
    let manpower = db.prepare(`SELECT day_label AS name, SUM(attendance_count) AS count FROM attendance_trend WHERE ${scope} GROUP BY day_label ORDER BY MIN(position)`).all(...ids)
    const workspaceData = dataset === 'workspace'
    if (!safetyTrend.length && !workspaceData) {
      const trend = trendForProject(ids[0])
      safetyTrend = trend.safety.map(([name, score, lostTime]) => ({ name, score, lostTime }))
      manpower = trend.attendance.map(([name, count]) => ({ name, count }))
    }
    const complianceScore = safetyTrend.length ? Number((safetyTrend.reduce((sum, item) => sum + Number(item.score), 0) / safetyTrend.length).toFixed(1)) : 0
    const lastTwo = safetyTrend.slice(-2)
    const complianceDelta = lastTwo.length === 2 ? Number((Number(lastTwo[1].score) - Number(lastTwo[0].score)).toFixed(1)) : 0
    const alertStatuses = ['Expiring', 'Open', 'Due inspection', 'Low stock', 'Action required', 'Review due', 'Overdue', 'Tagged unsafe', 'Due for review']
    const alerts = db.prepare(`${recordSelect} WHERE status IN (${inClause(alertStatuses)}) AND ${scope} ORDER BY CASE priority WHEN 'Critical' THEN 0 WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END, due_date ASC LIMIT 8`).all(...alertStatuses, ...ids).map(toRecord)
    const approvalStatuses = ['Pending', 'Draft', 'Pending approval', 'Pending verification', 'Pending induction', 'In review', 'Pending review', 'Under review', 'Action taken']
    const approvals = db.prepare(`${recordSelect} WHERE status IN (${inClause(approvalStatuses)}) AND ${scope} ORDER BY updated_at DESC LIMIT 8`).all(...approvalStatuses, ...ids).map(toRecord)
    const recentRecords = listRecords({ projectIds: ids, limit: 7 }).records
    const projects = listProjects(ids)
    const inspectionTotal = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'inspection' AND " + scope)
    const inspectionDone = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'inspection' AND status IN ('Completed', 'Closed', 'Findings closed') AND " + scope)
    const incidentTotal = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'incident' AND " + scope)
    const incidentOpen = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'incident' AND status != 'Closed' AND " + scope)
    const lostTime = safetyTrend.reduce((sum, item) => sum + Number(item.lostTime), 0)
    const nearMiss = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'incident' AND lower(name) LIKE '%near miss%' AND " + scope)
    const openObs = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'observation' AND status != 'Closed' AND " + scope)
    const openNcr = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'ncr' AND status != 'Closed' AND " + scope)
    const pendingNcr = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'ncr' AND status NOT IN ('Open', 'Closed') AND " + scope)
    const closedNcr = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'ncr' AND status = 'Closed' AND " + scope)
    const riskDistribution = ['Critical', 'High', 'Medium', 'Low'].map((priority) => ({
      name: priority, value: count('SELECT COUNT(*) AS count FROM records WHERE priority = ? AND ' + scope, priority),
    }))
    const permitStatuses = ['Draft', 'Submitted', 'Pending approval', 'Safety checked', 'Approved', 'Active', 'Expiring', 'Suspended', 'Expired', 'Closed']
    const permitActivity = permitStatuses.map((status) => ({ name: status, count: count('SELECT COUNT(*) AS count FROM records WHERE record_type = ? AND status = ? AND ' + scope, 'permit', status) })).filter((item) => item.count > 0)
    const contractors = listRecords({ projectIds: ids, type: 'contractor', limit: 20 }).records.map((record) => ({
      name: record.name, workers: Number(record.meta.workers ?? 0), compliance: Number(record.meta.compliance ?? 0), status: record.status,
    }))
    const gateInside = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'worker' AND status = 'Inside' AND " + scope)
    const totalWorkforce = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'worker' AND " + scope)
    const activePermits = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'permit' AND status IN ('Active', 'Approved', 'Expiring') AND " + scope)
    const pendingVisitors = count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'visitor' AND status IN ('Pending', 'Approved') AND " + scope)
    const expiringCertificates = db.prepare(`${recordSelect} WHERE record_type = 'equipment' AND status IN ('Due inspection', 'Expiring') AND ${scope} ORDER BY due_date ASC LIMIT 5`).all(...ids).map(toRecord)
    const upcomingInspections = db.prepare(`${recordSelect} WHERE record_type = 'inspection' AND status NOT IN ('Completed', 'Closed', 'Findings closed') AND ${scope} ORDER BY due_date ASC LIMIT 5`).all(...ids).map(toRecord)
    const upcomingInductions = db.prepare(`${recordSelect} WHERE record_type = 'induction' AND status NOT IN ('Completed', 'Closed', 'Cancelled', 'Verified') AND ${scope} ORDER BY due_date ASC LIMIT 5`).all(...ids).map(toRecord)
    const activityFeed = listAuditEvents(ids, 8)
    return {
      dataset,
      generatedAt: nowIso(),
      kpis: {
        projects: count(`SELECT COUNT(*) AS count FROM projects WHERE status = 'Active' AND id IN (${inClause(ids)})`),
        workforceInside: gateInside,
        activePermits,
        openObservations: openObs,
      },
      stats: {
        compliance: complianceScore, complianceDelta, complianceTarget: 95,
        totalWorkforce, workforceInside: gateInside,
        activePermits, pendingPermitApprovals: count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'permit' AND status IN ('Submitted', 'Pending approval', 'Safety checked') AND " + scope),
        expiringPermits: count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'permit' AND status = 'Expiring' AND " + scope),
        openObservations: openObs, openObservationsOverdue: count("SELECT COUNT(*) AS count FROM records WHERE record_type = 'observation' AND status != 'Closed' AND due_date < ? AND " + scope, siteDay()),
        openNcr, pendingNcr, closedNcr,
        incidents: incidentTotal, openIncidents: incidentOpen, nearMiss, lostTime, daysSinceLti: workspaceData ? null : lostTime > 0 ? 42 : 187,
        inspectionsTotal: inspectionTotal, inspectionsCompleted: inspectionDone, inspectionRate: inspectionTotal ? Math.round((inspectionDone / inspectionTotal) * 100) : 100,
        pendingApprovals: approvals.length, pendingVisitors,
        activeProjects: projects.filter((project) => project.status === 'Active').length,
      },
      safetyTrend, manpower,
      riskDistribution, permitActivity, contractorPerformance: contractors,
      correctiveActions: [{ name: 'Closed', value: closedNcr }, { name: 'In progress', value: pendingNcr }, { name: 'Open', value: Math.max(0, openNcr - pendingNcr) }],
      alerts, approvals, recentRecords, projects, activityFeed,
      expiringCertificates, upcomingInspections, upcomingInductions,
      gateSummary: { inside: gateInside, visitorsPending: pendingVisitors, gatesOpen: siteLayout.gateLocations.length },
      workspace: workspaceData ? getWorkspaceInfo() : null,
      // Only shown when every report in scope belongs to one project, so figures are never mixed.
      monthlyReport: (() => {
        const reports = listMonthlyReports(ids)
        return reports.length && new Set(reports.map((report) => report.projectId)).size === 1 ? reports[0] : null
      })(),
    }
  }

  // ---------- Security gates (named GPS points with an allowed radius, per project) ----------

  const gateInputError = (message) => Object.assign(new Error(message), { status: 400 })
  const cleanGateText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
  const gateCoordinate = (value, min, max, label) => {
    const number = Number(value)
    if (value === '' || value === null || value === undefined || !Number.isFinite(number) || number < min || number > max) {
      throw gateInputError(`${label} must be a number between ${min} and ${max}.`)
    }
    return number
  }
  const gateRadius = (value, fallback) => {
    if (value === undefined) return fallback
    const radius = Number(value)
    if (!Number.isInteger(radius) || radius < 10 || radius > 700) throw gateInputError('Radius must be a whole number between 10 and 700 metres.')
    return radius
  }

  function listSecurityGates(projectIds = ALL_PROJECT_IDS, { includeInactive = false } = {}) {
    const ids = scopeOf(projectIds)
    if (!ids.length) return []
    const rows = db.prepare(`SELECT * FROM security_gates WHERE project_id IN (${inClause(ids)})${includeInactive ? '' : ' AND active = 1'} ORDER BY name ASC`).all(...ids)
    return rows.map(toSecurityGate)
  }

  function getSecurityGate(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    if (!ids.length || !id) return null
    return toSecurityGate(db.prepare(`SELECT * FROM security_gates WHERE id = ? AND project_id IN (${inClause(ids)})`).get(String(id), ...ids))
  }

  function createSecurityGate(input = {}, { projectId = defaultProjectId(), actorId = '', actorName = '' } = {}) {
    const name = cleanGateText(input.name, 80)
    if (name.length < 2) throw gateInputError('Enter the gate name (at least 2 characters).')
    const area = cleanGateText(input.area, 120)
    const lat = gateCoordinate(input.lat, -90, 90, 'Latitude')
    const lng = gateCoordinate(input.lng, -180, 180, 'Longitude')
    const radiusM = gateRadius(input.radiusM ?? input.radius, 200)
    const duplicate = db.prepare('SELECT id FROM security_gates WHERE project_id = ? AND lower(name) = lower(?)').get(projectId, name)
    if (duplicate) throw Object.assign(new Error(`A gate named "${name}" already exists in this project.`), { status: 409 })
    const now = nowIso()
    const id = randomUUID()
    db.prepare(`INSERT INTO security_gates (id, project_id, name, area, lat, lng, radius_m, active, created_by, created_by_name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, projectId, name, area, lat, lng, radiusM, input.active === false ? 0 : 1, actorId, actorName, now, now,
    )
    return getSecurityGate(id, [projectId])
  }

  function updateSecurityGate(id, patch = {}, projectIds = ALL_PROJECT_IDS) {
    const existing = getSecurityGate(id, projectIds)
    if (!existing) return null
    const name = patch.name === undefined ? existing.name : cleanGateText(patch.name, 80)
    if (name.length < 2) throw gateInputError('Enter the gate name (at least 2 characters).')
    const duplicate = db.prepare('SELECT id FROM security_gates WHERE project_id = ? AND lower(name) = lower(?) AND id != ?').get(existing.projectId, name, existing.id)
    if (duplicate) throw Object.assign(new Error(`A gate named "${name}" already exists in this project.`), { status: 409 })
    const next = {
      name,
      area: patch.area === undefined ? existing.area : cleanGateText(patch.area, 120),
      lat: patch.lat === undefined ? existing.lat : gateCoordinate(patch.lat, -90, 90, 'Latitude'),
      lng: patch.lng === undefined ? existing.lng : gateCoordinate(patch.lng, -180, 180, 'Longitude'),
      radiusM: gateRadius(patch.radiusM ?? patch.radius, existing.radiusM),
      active: patch.active === undefined ? existing.active : Boolean(patch.active),
    }
    db.prepare('UPDATE security_gates SET name = ?, area = ?, lat = ?, lng = ?, radius_m = ?, active = ?, updated_at = ? WHERE id = ?')
      .run(next.name, next.area, next.lat, next.lng, next.radiusM, next.active ? 1 : 0, nowIso(), existing.id)
    return getSecurityGate(existing.id, [existing.projectId])
  }

  /**
   * The gate a scan/action belongs to and whether the submitted GPS reading may be at it.
   * A gate id wins; a gate name (older clients) is matched against this project's gates.
   * Gates without a GPS point in the database are not enforced (`geo.enforced:false`).
   */
  function evaluateGateGeo(input = {}, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    let gate = null
    const gateId = typeof input?.gateId === 'string' ? input.gateId.trim() : ''
    if (gateId) {
      gate = getSecurityGate(gateId, ids)
    } else if (typeof input?.gate === 'string' && input.gate.trim()) {
      gate = listSecurityGates(ids).find((entry) => entry.name.toLowerCase() === input.gate.trim().toLowerCase()) ?? null
    }
    const gateName = gate?.name || (typeof input?.gate === 'string' && input.gate.trim() ? input.gate.trim() : 'North Gate')
    if (gate && !gate.active) {
      const geo = validateGpsReading(input?.gps, gate)
      return { gate, gateName, geo: { ...geo, enforced: true, ok: false, withinZone: false, code: 'GATE_INACTIVE', message: 'This gate is not active. Choose another gate.' } }
    }
    return { gate, gateName, geo: validateGpsReading(input?.gps, gate) }
  }

  // ---------- Attendance: shift windows, weekly roster and per-shift attendance ----------

  const DEFAULT_SHIFT_CONFIG = { day: { start: '08:00', end: '20:00' }, night: { start: '20:00', end: '08:00' } }
  const SHIFT_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
  const SHIFT_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
  const isValidShiftDay = (value) => typeof value === 'string' && SHIFT_DAY_PATTERN.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  const shiftWindowError = (message) => Object.assign(new Error(message), { status: 400 })

  function normalizeShiftConfig(raw) {
    const pick = (section, field) => {
      const value = raw?.[section]?.[field]
      return typeof value === 'string' && SHIFT_TIME_PATTERN.test(value) ? value : DEFAULT_SHIFT_CONFIG[section][field]
    }
    return {
      day: { start: pick('day', 'start'), end: pick('day', 'end') },
      night: { start: pick('night', 'start'), end: pick('night', 'end') },
    }
  }

  function getShiftConfig(projectId) {
    const raw = projectId ? getSettings()[`securityShifts:${projectId}`] : null
    return normalizeShiftConfig(raw && typeof raw === 'object' ? raw : null)
  }

  function setShiftConfig(projectId, raw = {}) {
    const readTime = (section, field, label) => {
      const value = raw?.[section]?.[field]
      if (typeof value !== 'string' || !SHIFT_TIME_PATTERN.test(value)) throw shiftWindowError(`${label} must be a time such as 08:00.`)
      return value
    }
    const config = {
      day: { start: readTime('day', 'start', 'Day shift start'), end: readTime('day', 'end', 'Day shift end') },
      night: { start: readTime('night', 'start', 'Night shift start'), end: readTime('night', 'end', 'Night shift end') },
    }
    if (config.day.start === config.day.end) throw shiftWindowError('Day shift start and end cannot be the same time.')
    if (config.night.start === config.night.end) throw shiftWindowError('Night shift start and end cannot be the same time.')
    setSetting(`securityShifts:${projectId}`, config)
    return config
  }

  function shiftWindowCandidate(shift, anchorDay, startTime, endTime) {
    const endDay = endTime > startTime ? anchorDay : addDaysToDay(anchorDay, 1)
    return {
      shift, attendanceDate: anchorDay,
      startAt: zonedInstant(anchorDay, startTime)?.toISOString() ?? null,
      endAt: zonedInstant(endDay, endTime)?.toISOString() ?? null,
    }
  }

  /** The Day/Night window a moment belongs to; a night moment after midnight belongs to the day the shift started. */
  function resolveShiftWindow(at = new Date(), config = DEFAULT_SHIFT_CONFIG) {
    const instant = at instanceof Date ? at : new Date(at)
    const { day } = siteDayAndMinutes(instant)
    const normalized = normalizeShiftConfig(config)
    const candidates = [
      shiftWindowCandidate('Day', day, normalized.day.start, normalized.day.end),
      shiftWindowCandidate('Night', day, normalized.night.start, normalized.night.end),
      shiftWindowCandidate('Night', addDaysToDay(day, -1), normalized.night.start, normalized.night.end),
    ]
    const found = candidates.find((candidate) => candidate.startAt && candidate.endAt && instant >= new Date(candidate.startAt) && instant < new Date(candidate.endAt))
    return found ?? candidates[0]
  }

  function shiftWindowForDate(date, shift, config = DEFAULT_SHIFT_CONFIG) {
    const normalized = normalizeShiftConfig(config)
    const section = shift === 'Night' ? normalized.night : normalized.day
    return shiftWindowCandidate(shift === 'Night' ? 'Night' : 'Day', date, section.start, section.end)
  }

  const toShiftAssignment = (row) => row ? ({
    id: row.id, projectId: row.project_id, workerId: row.worker_id,
    workerCode: row.worker_code ?? '', workerName: row.worker_name ?? '',
    shift: row.shift, effectiveFrom: row.effective_from, effectiveTo: row.effective_to ?? '',
    createdByName: row.created_by_name ?? '', createdAt: row.created_at, updatedAt: row.updated_at,
  }) : null

  const shiftAssignmentSelect = `SELECT a.*, r.reference AS worker_code, r.name AS worker_name FROM worker_shift_assignments a LEFT JOIN records r ON r.id = a.worker_id`

  function listShiftAssignments(projectIds = ALL_PROJECT_IDS, { workerId = '', date = '' } = {}) {
    const ids = scopeOf(projectIds)
    if (!ids.length) return []
    const conditions = [`a.project_id IN (${inClause(ids)})`]
    const params = [...ids]
    if (workerId) { conditions.push('a.worker_id = ?'); params.push(String(workerId)) }
    if (date) { conditions.push('a.effective_from <= ? AND (a.effective_to = ? OR a.effective_to >= ?)'); params.push(date, '', date) }
    return db.prepare(`${shiftAssignmentSelect} WHERE ${conditions.join(' AND ')} ORDER BY a.effective_from DESC, r.name ASC`).all(...params).map(toShiftAssignment)
  }

  function getShiftAssignment(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    if (!ids.length || !id) return null
    return toShiftAssignment(db.prepare(`${shiftAssignmentSelect} WHERE a.id = ? AND a.project_id IN (${inClause(ids)})`).get(String(id), ...ids))
  }

  function createShiftAssignment(input = {}, { projectId = defaultProjectId(), actorId = '', actorName = '' } = {}) {
    const workerId = typeof input.workerId === 'string' ? input.workerId.trim() : ''
    const worker = workerId ? getRecord(workerId, [projectId]) : null
    if (!worker || worker.type !== 'worker') throw Object.assign(new Error('Worker not found in this project.'), { status: 404 })
    const shift = input.shift === 'Night' ? 'Night' : input.shift === 'Day' ? 'Day' : null
    if (!shift) throw shiftWindowError('Shift must be Day or Night.')
    if (!isValidShiftDay(input.effectiveFrom)) throw shiftWindowError('Choose the date this shift assignment starts from.')
    const effectiveFrom = input.effectiveFrom
    const effectiveTo = input.effectiveTo === undefined || input.effectiveTo === null ? '' : String(input.effectiveTo)
    if (effectiveTo !== '' && (!isValidShiftDay(effectiveTo) || effectiveTo < effectiveFrom)) throw shiftWindowError('The assignment end date must be on or after its start date.')
    const now = nowIso()
    const id = randomUUID()
    db.exec('BEGIN')
    try {
      // A new assignment supersedes an open-ended earlier one from its start date.
      db.prepare(`UPDATE worker_shift_assignments SET effective_to = ?, updated_at = ? WHERE project_id = ? AND worker_id = ? AND effective_from < ? AND (effective_to = '' OR effective_to >= ?)`)
        .run(addDaysToDay(effectiveFrom, -1), now, projectId, workerId, effectiveFrom, effectiveFrom)
      db.prepare(`INSERT INTO worker_shift_assignments (id, project_id, worker_id, shift, effective_from, effective_to, created_by, created_by_name, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, projectId, workerId, shift, effectiveFrom, effectiveTo, actorId, actorName, now, now)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    return getShiftAssignment(id, [projectId])
  }

  function deleteShiftAssignment(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    if (!ids.length || !id) return false
    return db.prepare(`DELETE FROM worker_shift_assignments WHERE id = ? AND project_id IN (${inClause(ids)})`).run(String(id), ...ids).changes > 0
  }

  /** The rostered shift for a worker on an attendance date: weekly assignments first, then the worker's default shift. */
  function resolveWorkerShift(workerId, attendanceDate, projectIds = ALL_PROJECT_IDS, fallbackShift = '') {
    const ids = scopeOf(projectIds)
    if (workerId && ids.length && attendanceDate) {
      const row = db.prepare(`SELECT shift FROM worker_shift_assignments WHERE worker_id = ? AND project_id IN (${inClause(ids)}) AND effective_from <= ? AND (effective_to = '' OR effective_to >= ?) ORDER BY effective_from DESC LIMIT 1`)
        .get(String(workerId), ...ids, attendanceDate, attendanceDate)
      if (row?.shift === 'Day' || row?.shift === 'Night') return row.shift
    }
    return fallbackShift === 'Night' ? 'Night' : 'Day'
  }

  /** Which shift window a stored gate event belongs to (events stamped before Phase 3 are attributed by their time). */
  function eventAttendance(row, config) {
    if (row.attendance_date && (row.shift === 'Day' || row.shift === 'Night')) return { shift: row.shift, attendanceDate: row.attendance_date }
    const win = resolveShiftWindow(new Date(row.created_at), config)
    return { shift: win.shift, attendanceDate: win.attendanceDate }
  }

  function attendanceEventsInWindow(projectIds, win, config = DEFAULT_SHIFT_CONFIG) {
    const ids = scopeOf(projectIds)
    if (!ids.length) return []
    const rows = db.prepare(`SELECT * FROM gate_events WHERE project_id IN (${inClause(ids)}) AND kind = 'worker' AND result = 'Granted'
      AND ((attendance_date = ? AND shift = ?) OR (attendance_date = '' AND created_at >= ? AND created_at < ?))
      ORDER BY created_at ASC, rowid ASC`).all(...ids, win.attendanceDate, win.shift, win.startAt, win.endAt)
    return rows.filter((row) => {
      const attributed = eventAttendance(row, config)
      return attributed.attendanceDate === win.attendanceDate && attributed.shift === win.shift
    })
  }

  /** Whether a worker is already marked in for a window, and when they first were. */
  function workerAttendanceState(code, projectIds, win, config = DEFAULT_SHIFT_CONFIG) {
    const events = attendanceEventsInWindow(projectIds, win, config).filter((row) => row.code === code)
    const last = events.at(-1)
    const firstIn = events.find((row) => row.direction === 'IN')
    return { alreadyIn: Boolean(last && last.direction === 'IN'), lastInAt: firstIn?.created_at ?? null, insideNow: Boolean(last && last.direction === 'IN') }
  }

  /** Present workers for one attendance date + shift, with the counts the attendance screen (and later DLR) needs. */
  function getAttendance(projectIds = ALL_PROJECT_IDS, { date = '', shift = 'Day' } = {}) {
    const ids = scopeOf(projectIds)
    const attendanceDate = isValidShiftDay(date) ? date : siteDay()
    const wantedShift = shift === 'Night' ? 'Night' : 'Day'
    const config = getShiftConfig(ids[0] ?? '')
    const win = shiftWindowForDate(attendanceDate, wantedShift, config)
    const workersByCode = new Map(
      db.prepare(`${recordSelect} WHERE record_type = 'worker' AND project_id IN (${inClause(ids)})`).all(...ids).map((row) => { const worker = toRecord(row); return [worker.code, worker] }),
    )
    const groups = new Map()
    for (const row of attendanceEventsInWindow(ids, win, config)) {
      const group = groups.get(row.code) ?? { code: row.code, firstInAt: null, lastDirection: '', manual: false }
      if (row.direction === 'IN' && !group.firstInAt) group.firstInAt = row.created_at
      group.lastDirection = row.direction
      if (row.method === 'Manual entry' || row.method === 'Manual' || row.manual_reason) group.manual = true
      groups.set(row.code, group)
    }
    const present = [...groups.values()].filter((group) => group.firstInAt).map((group) => {
      const worker = workersByCode.get(group.code)
      return {
        workerId: worker?.id ?? '', code: group.code, name: worker?.name ?? group.code,
        trade: worker?.trade ?? '', owner: worker?.owner ?? '',
        gender: worker?.meta?.gender ?? '', employmentType: worker?.meta?.employmentType ?? '',
        rosteredShift: worker ? resolveWorkerShift(worker.id, attendanceDate, ids, worker.meta?.shift) : wantedShift,
        insideNow: group.lastDirection === 'IN', firstInAt: group.firstInAt, manual: group.manual,
      }
    }).sort((a, b) => String(a.firstInAt).localeCompare(String(b.firstInAt)))
    const gateEligible = [...workersByCode.values()].filter((worker) => ['Active', 'Inside', 'Outside'].includes(worker.status))
    const counts = {
      present: present.length,
      insideNow: present.filter((entry) => entry.insideNow).length,
      male: present.filter((entry) => entry.gender === 'Male').length,
      female: present.filter((entry) => entry.gender === 'Female').length,
      other: present.filter((entry) => entry.gender === 'Other').length,
      genderUnspecified: present.filter((entry) => !['Male', 'Female', 'Other'].includes(entry.gender)).length,
      inHouse: present.filter((entry) => entry.employmentType === 'In-house').length,
      contractor: present.filter((entry) => entry.employmentType === 'Contractor').length,
      employmentUnspecified: present.filter((entry) => !['In-house', 'Contractor'].includes(entry.employmentType)).length,
    }
    return {
      date: attendanceDate, shift: wantedShift, config,
      window: { startsAt: win.startAt, endsAt: win.endAt },
      counts,
      assignedCount: gateEligible.filter((worker) => resolveWorkerShift(worker.id, attendanceDate, ids, worker.meta?.shift) === wantedShift).length,
      present,
    }
  }

  function getGateData(projectIds = ALL_PROJECT_IDS, activeProjectId = 'all') {
    const ids = scopeOf(projectIds)
    const scope = `project_id IN (${inClause(ids)})`
    const rawWorkers = db.prepare(`${recordSelect} WHERE record_type = 'worker' AND ${scope} ORDER BY CASE status WHEN 'Inside' THEN 0 WHEN 'Active' THEN 1 WHEN 'Outside' THEN 2 ELSE 3 END, name ASC`).all(...ids).map(toRecord)
    const cardControls = new Map(db.prepare(`SELECT * FROM id_card_controls WHERE ${scope}`).all(...ids).map((row) => [row.worker_id, row]))
    const workers = rawWorkers.map((worker) => {
      const control = cardControls.get(worker.id)
      const rejected = control?.status === 'rejected'
      return {
        ...worker, inside: worker.status === 'Inside',
        idCardState: cardStateFor(worker, control), idCardRejected: rejected, idCardReason: rejected ? control.reason : '',
      }
    })
    const passes = db.prepare(`${recordSelect} WHERE record_type = 'access' AND ${scope} ORDER BY updated_at DESC LIMIT 50`).all(...ids).map(toRecord)
    const visitors = db.prepare(`${recordSelect} WHERE record_type = 'visitor' AND ${scope} ORDER BY updated_at DESC LIMIT 50`).all(...ids).map(toRecord)
    const vehicles = db.prepare(`${recordSelect} WHERE record_type = 'vehicle' AND ${scope} ORDER BY updated_at DESC LIMIT 50`).all(...ids).map(toRecord)
    const materials = db.prepare(`${recordSelect} WHERE record_type = 'material' AND ${scope} ORDER BY updated_at DESC LIMIT 50`).all(...ids).map(toRecord)
    const events = db.prepare(`SELECT id, project_id AS projectId, code, kind, name, direction, gate, gate_id AS gateId, gps_lat AS gpsLat, gps_lng AS gpsLng, gps_accuracy_m AS gpsAccuracyM, gps_distance_m AS gpsDistanceM, shift, attendance_date AS attendanceDate, manual_reason AS manualReason, method, result, detail, created_at AS createdAt FROM gate_events WHERE ${scope} ORDER BY created_at DESC LIMIT 40`).all(...ids)
    const pendingPasses = [...passes.filter((p) => p.status === 'Pending'), ...visitors.filter((v) => v.status === 'Pending')]
    const insideWorkers = workers.filter((worker) => worker.status === 'Inside')
    const insideVisitors = visitors.filter((visitor) => visitor.status === 'Checked in')
    const insideVehicles = vehicles.filter((vehicle) => vehicle.status === 'Inside')
    const today = siteDay()
    const eventsToday = events.filter((event) => siteDay(event.createdAt) === today)
    const denied = events.filter((event) => event.result === 'Denied')
    return {
      generatedAt: nowIso(),
      projectId: activeProjectId,
      workers,
      passes, visitors, vehicles, materials, events,
      stats: {
        insideWorkers: insideWorkers.length,
        totalWorkforce: workers.length,
        insideVisitors: insideVisitors.length,
        visitorsOnSite: insideVisitors.length,
        pendingApprovals: pendingPasses.length,
        vehiclesInside: insideVehicles.length,
        vehicleScheduled: vehicles.filter((vehicle) => vehicle.status === 'Scheduled').length,
        invalidAlerts: denied.length,
        unauthorizedAttempts: denied.filter((event) => /unknown|unregistered|invalid|expired|denied/i.test(`${event.code} ${event.detail}`)).length,
        materialPending: materials.filter((m) => m.status === 'Pending').length,
        materialToday: materials.length,
        entriesToday: eventsToday.filter((event) => event.direction === 'IN' && event.result === 'Granted').length,
        exitsToday: eventsToday.filter((event) => event.direction === 'OUT' && event.result === 'Granted').length,
        deniedToday: eventsToday.filter((event) => event.result === 'Denied').length,
      },
      gateLocations: siteLayout.gateLocations,
      securityGates: listSecurityGates(ids),
      pendingList: pendingPasses.slice(0, 8),
      insideWorkerList: insideWorkers,
      insideVisitorList: insideVisitors,
      insideVehicleList: insideVehicles,
    }
  }

  function getGateScanUnchecked(codeInput, projectIds = ALL_PROJECT_IDS) {
    // A scanned ID card address ("…/verify/<card code>") or an older card's QR resolves to the worker it belongs to.
    const scanned = idCards.resolveScanInput(codeInput)
    if (scanned.result) return scanned.result
    const code = String(scanned.code ?? '').trim().toUpperCase()
    const ids = scopeOf(projectIds)
    if (!code) return { found: false, code, message: 'Enter or scan a pass, worker ID or visitor pass.' }
    const findRecord = (types, matcher) => db.prepare(`${recordSelect} WHERE record_type IN (${inClause(types)}) AND project_id IN (${inClause(ids)})`).all(...types, ...ids).map(toRecord).find(matcher)
    const worker = findRecord(['worker'], (r) => (scanned.workerId ? r.id === scanned.workerId : r.code.toUpperCase() === code))
    if (worker) {
      const control = db.prepare('SELECT status, reason, decided_by_name, decided_at FROM id_card_controls WHERE worker_id = ?').get(worker.id)
      const cardRejected = control?.status === 'rejected'
      const statusEligible = ['Active', 'Inside', 'Outside'].includes(worker.status)
      const card = scanned.card ?? idCards.activeCard(worker.id)
      const cardProblem = idCards.cardProblem({ card })
      const eligible = statusEligible && !cardRejected && !cardProblem
      const state = worker.status === 'Inside' ? 'Inside' : 'Outside'
      const inductionValid = !['Draft', 'Pending verification', 'Pending induction', 'Suspended'].includes(worker.status)
      const idCardState = cardStateFor(worker, control)
      const rejectionReason = cardRejected ? control.reason : ''
      return {
        found: true, kind: 'worker', id: worker.id, code: worker.code, name: worker.name, subtitle: `${worker.trade || 'General operative'}, ${worker.owner}`,
        status: worker.status, eligible, currentState: state, suggestedDirection: state === 'Inside' ? 'OUT' : 'IN', projectId: worker.projectId,
        idCard: { state: idCardState, rejected: cardRejected, reason: rejectionReason, decidedBy: control?.decided_by_name ?? '', decidedAt: control?.decided_at ?? null },
        identification: { label: 'Worker ID', value: cardRejected ? `${worker.code}, ID card rejected` : worker.code, verified: eligible },
        induction: { label: 'Induction', value: inductionValid ? 'Induction is current' : `Not completed: ${worker.status}`, verified: inductionValid },
        authorization: { label: 'Project authorization', value: cardRejected ? `ID card rejected: ${rejectionReason}` : cardProblem && statusEligible ? 'ID card expired' : eligible ? 'Authorised for this project' : 'Not authorised for gate entry', verified: eligible },
        photoTag: idCards.photoTag('worker', worker.id),
        notice: eligible ? (card ? idCards.cardNotice({ card }) : 'No ID card has been issued for this worker yet. Entry here is by worker ID — ask the office to issue a card after induction.') : '',
        message: cardRejected
          ? `ID card rejected: ${rejectionReason}. Send the worker to the safety office.`
          : cardProblem && statusEligible ? cardProblem : eligible
            ? (state === 'Inside' ? 'This worker is on site now. Record the exit.' : 'This worker is cleared for this site. Record the entry.')
            : worker.status === 'Suspended'
              ? 'This worker is suspended, so entry is not allowed. Send the worker to the safety office.'
              : `Induction is not completed for this worker (${worker.status}), so entry is not allowed. No ID card is issued until induction is completed.`,
        worker: { ...worker, idCardState, idCardRejected: cardRejected, idCardReason: rejectionReason }, record: worker,
      }
    }
    const pass = findRecord(['access'], (r) => r.code.toUpperCase() === code)
    if (pass) {
      const eligible = ['Verified', 'Inside', 'Outside'].includes(pass.status)
      const state = pass.status === 'Inside' ? 'Inside' : 'Outside'
      return {
        found: true, kind: 'access', id: pass.id, code: pass.code, name: pass.name, subtitle: `Gate pass, ${pass.owner}`,
        status: pass.status, eligible, currentState: state, suggestedDirection: state === 'Inside' ? 'OUT' : 'IN', projectId: pass.projectId,
        identification: { label: 'Gate pass', value: pass.code, verified: true },
        induction: { label: 'Worker clearance', value: pass.meta.workerCode ? `Linked to ${pass.meta.workerCode}` : pass.status === 'Pending' ? 'Pending verification' : 'Verified access', verified: eligible },
        authorization: { label: 'Gate authorization', value: eligible ? 'Authorised at ' + (pass.meta.gate || 'North Gate') : `Not cleared: ${pass.status}`, verified: eligible },
        message: eligible ? 'This gate pass is valid.' : `This pass is marked ${pass.status}. Check it with the gate supervisor first.`,
        worker: pass, record: pass,
      }
    }
    const visitor = findRecord(['visitor'], (r) => r.code.toUpperCase() === code)
    if (visitor) {
      const eligible = ['Approved', 'Checked in', 'Checked out'].includes(visitor.status)
      const state = visitor.status === 'Checked in' ? 'Inside' : 'Outside'
      return {
        found: true, kind: 'visitor', id: visitor.id, code: visitor.code, name: visitor.name, subtitle: `${visitor.meta.company ?? 'Visitor'}, host ${visitor.meta.host ?? 'Reception'}`,
        status: visitor.status, eligible, currentState: state, suggestedDirection: state === 'Inside' ? 'OUT' : 'IN', projectId: visitor.projectId,
        identification: { label: 'Government ID', value: visitor.status === 'Pending' ? 'Not checked yet' : `Verified, ${visitor.meta.company ?? 'Visitor'}`, verified: visitor.status !== 'Pending' },
        induction: { label: 'Safety briefing', value: visitor.status === 'Pending' ? 'Awaiting host approval' : 'Visitor safety briefing acknowledged', verified: visitor.status !== 'Pending' },
        authorization: { label: 'Host approval', value: visitor.status === 'Pending' ? 'Host approval pending' : `Approved by ${visitor.meta.host ?? 'Reception'}`, verified: visitor.status !== 'Pending' },
        message: eligible ? 'The host has approved this visit.' : 'The host has not approved this visit yet.', worker: visitor, record: visitor,
      }
    }
    const vehicle = findRecord(['vehicle'], (r) => r.code.toUpperCase() === code || String(r.meta.plate ?? '').toUpperCase() === code)
    if (vehicle) {
      const eligible = ['Scheduled', 'Inside', 'Exited'].includes(vehicle.status)
      const state = vehicle.status === 'Inside' ? 'Inside' : 'Outside'
      return {
        found: true, kind: 'vehicle', id: vehicle.id, code: vehicle.code, name: vehicle.name, subtitle: `${vehicle.meta.vehicleType ?? 'Vehicle'}, driver ${vehicle.meta.driver ?? 'not recorded'}`,
        status: vehicle.status, eligible, currentState: state, suggestedDirection: state === 'Inside' ? 'OUT' : 'IN', projectId: vehicle.projectId,
        identification: { label: 'Registration', value: vehicle.meta.plate ?? vehicle.code, verified: true },
        induction: { label: 'Vehicle safety check', value: eligible ? 'Vehicle fit for site movement' : 'Not cleared', verified: eligible },
        authorization: { label: 'Gate authorization', value: eligible ? 'Authorised' : vehicle.status, verified: eligible },
        message: eligible ? 'This vehicle is cleared for the site.' : 'This vehicle is not authorised for the site.', worker: vehicle, record: vehicle,
      }
    }
    return {
      found: false, code, kind: 'unknown', eligible: false,
      identification: { label: 'Card or pass', value: 'No matching record', verified: false },
      induction: { label: 'Induction', value: 'Not available', verified: false },
      authorization: { label: 'Authorization', value: 'Not authorised', verified: false },
      message: 'This card or pass is not registered for this project.',
    }
  }

  /**
   * A gate scan with its site-zone verdict. The zone check runs here (and again in gateAction) on the
   * server: when the gate has a GPS point, a missing, stale, inaccurate or outside reading refuses the
   * scan with the reason, whatever the card itself would have allowed.
   */
  function getGateScan(codeInput, projectIds = ALL_PROJECT_IDS, options = {}) {
    const scan = getGateScanUnchecked(codeInput, projectIds)
    const { gate, gateName, geo } = evaluateGateGeo(options, projectIds)
    const located = { ...scan, gateId: gate?.id ?? '', gateName, geo }
    if (scan.kind === 'worker' && scan.id) {
      const config = getShiftConfig(scan.projectId)
      const win = resolveShiftWindow(new Date(), config)
      const state = workerAttendanceState(scan.code, [scan.projectId], win, config)
      located.attendance = {
        shift: win.shift, attendanceDate: win.attendanceDate,
        rosteredShift: resolveWorkerShift(scan.id, win.attendanceDate, [scan.projectId], scan.worker?.meta?.shift),
        alreadyIn: state.alreadyIn, lastInAt: state.lastInAt,
      }
      if (state.alreadyIn && scan.eligible && !(options?.direction === 'OUT')) {
        located.message = 'Attendance already marked for this shift. This worker is on site now — record the exit when they leave.'
      }
    }
    if (!geo.enforced || geo.ok) return located
    return {
      ...located,
      eligible: false,
      logReason: geo.message,
      message: geo.message,
      siteZone: { label: 'Site zone', value: geo.message, verified: false },
      authorization: scan.found ? { label: 'Site zone', value: geo.message, verified: false } : scan.authorization,
    }
  }

  /**
   * Write a refusal to the gate register. A person, pass or vehicle the site knows keeps its own name and kind,
   * so the register says who was refused; only a card the site has never seen is logged as unregistered.
   */
  function gateScanLog(code, reason, projectIds = ALL_PROJECT_IDS, gate = 'North Gate', direction = 'IN', { scan = null, method = 'QR scan', gateId = '', geo = null, manualReason = '' } = {}) {
    const known = Boolean(scan?.found && scan.name)
    const projectId = (known && scan.projectId) || scopeOf(projectIds)[0]
    const kind = known ? scan.kind : 'unknown'
    const name = known ? scan.name : 'Unregistered credential'
    const now = nowIso()
    const id = randomUUID()
    const located = geo ?? scan?.geo ?? null
    db.prepare('INSERT INTO gate_events (id, project_id, code, kind, name, direction, gate, gate_id, gps_lat, gps_lng, gps_accuracy_m, gps_distance_m, shift, attendance_date, manual_reason, method, result, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, projectId, code, kind, name, direction, gate, gateId || located?.gateId || '', located?.lat ?? null, located?.lng ?? null, located?.accuracyM ?? null, located?.distanceM ?? null, scan?.attendance?.shift ?? '', scan?.attendance?.attendanceDate ?? '', manualReason, method, 'Denied', reason, now)
    return { id, projectId, code, kind, name, direction, gate, gateId: gateId || located?.gateId || '', gpsLat: located?.lat ?? null, gpsLng: located?.lng ?? null, gpsAccuracyM: located?.accuracyM ?? null, gpsDistanceM: located?.distanceM ?? null, shift: scan?.attendance?.shift ?? '', attendanceDate: scan?.attendance?.attendanceDate ?? '', manualReason, method, result: 'Denied', detail: reason, createdAt: now }
  }

  function gateAction(input, context) {
    const code = String(input.code ?? '').trim()
    const direction = input.direction === 'OUT' ? 'OUT' : 'IN'
    const method = String(input.method ?? 'QR scan')
    const ids = scopeOf(context.projectIds)
    const clientEventId = typeof input.clientEventId === 'string' ? input.clientEventId.trim().slice(0, 120) : ''
    const manualReason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 500) : typeof input.manualReason === 'string' ? input.manualReason.trim().slice(0, 500) : ''
    const isManual = method === 'Manual entry' || method === 'Manual'
    // A retried send (for example from an offline queue) returns the movement it already recorded.
    if (clientEventId) {
      const existing = db.prepare(`SELECT * FROM gate_events WHERE client_event_id = ? AND project_id IN (${inClause(ids)})`).get(clientEventId, ...ids)
      if (existing) {
        return {
          ok: true, duplicate: true,
          event: { id: existing.id, code: existing.code, kind: existing.kind, name: existing.name, direction: existing.direction, gate: existing.gate, gateId: existing.gate_id, shift: existing.shift, attendanceDate: existing.attendance_date, manualReason: existing.manual_reason, method: existing.method, result: existing.result, detail: existing.detail, createdAt: existing.created_at },
          scan: getGateScan(code, ids, input),
        }
      }
    }
    // The zone verdict is recomputed here from the submitted reading, never trusted from the earlier scan.
    const { gate: locatedGate, gateName: gate, geo } = evaluateGateGeo(input, ids)
    const scan = getGateScan(code, ids, input)
    if (geo.enforced && !geo.ok) {
      if (input.logDenied) gateScanLog(scan.code || code.toUpperCase(), geo.message, ids, gate, direction, { scan, method, gateId: locatedGate?.id ?? '', geo, manualReason })
      return { error: geo.message, status: 403, code: geo.code, scan }
    }
    if (!scan.found) {
      if (input.logDenied) gateScanLog(String(scan.code || code).toUpperCase(), scan.logReason || 'Invalid ID — not registered', ids, gate, direction, { scan, method, gateId: locatedGate?.id ?? '', geo, manualReason })
      return { error: scan.message, status: 404, scan }
    }
    if (!scan.eligible) {
      if (input.logDenied) gateScanLog(scan.code, scan.message, ids, gate, direction, { scan, method, gateId: locatedGate?.id ?? '', geo, manualReason })
      return { error: scan.message, status: 403, scan }
    }
    if (input.direction && scan.suggestedDirection !== direction) {
      if (scan.kind === 'worker' && direction === 'IN' && scan.currentState === 'Inside') {
        return { error: 'Attendance already marked for this shift.', status: 409, code: 'ALREADY_MARKED_IN', scan }
      }
      if (scan.kind === 'worker' && direction === 'OUT' && scan.currentState === 'Outside') {
        return { error: 'Attendance already marked out for this shift.', status: 409, code: 'ALREADY_MARKED_OUT', scan }
      }
      return { error: `This ${scan.kind} is already ${scan.currentState.toLowerCase()}. Use ${scan.suggestedDirection} instead.`, status: 409, scan }
    }
    // Manual (typed) entries must say why, and the reason is kept with the movement. A manual refusal
    // above needs no reason: it is the guard recording that entry was refused.
    if (isManual && manualReason.length < 10) {
      return { error: 'Give a reason for this manual entry (at least 10 characters), for example “Card forgotten — photo checked”.', status: 400, code: 'MANUAL_REASON_REQUIRED', scan }
    }
    const now = nowIso()
    let targetStatus
    let detail
    if (scan.kind === 'worker') {
      targetStatus = direction === 'IN' ? 'Inside' : 'Outside'
      if (scan.status === targetStatus) {
        return direction === 'IN'
          ? { error: 'Attendance already marked for this shift.', status: 409, code: 'ALREADY_MARKED_IN', scan }
          : { error: 'Attendance already marked out for this shift.', status: 409, code: 'ALREADY_MARKED_OUT', scan }
      }
      detail = direction === 'IN' ? 'Identity verified · Induction current · Gate entry granted' : 'Exit recorded · Shift close-out'
    } else if (scan.kind === 'access') {
      targetStatus = direction === 'IN' ? 'Inside' : 'Outside'
      detail = direction === 'IN' ? 'Access pass verified and admitted' : 'Access pass exit recorded'
    } else if (scan.kind === 'visitor') {
      targetStatus = direction === 'IN' ? 'Checked in' : 'Checked out'
      detail = direction === 'IN' ? `Visitor checked in · Host ${scan.record.meta.host ?? 'Reception'}` : 'Visitor checked out · Pass closed'
    } else if (scan.kind === 'vehicle') {
      targetStatus = direction === 'IN' ? 'Inside' : 'Exited'
      detail = direction === 'IN' ? 'Vehicle entry logged · Safety check passed' : 'Vehicle exit logged'
    }
    db.exec('BEGIN')
    try {
      const result = db.prepare('UPDATE records SET status = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?').run(targetStatus, now, scan.id, scan.record.version)
      if (result.changes !== 1) throw Object.assign(new Error('This record changed since it was scanned. Scan again.'), { status: 409 })
      const storedDetail = isManual && manualReason ? `${detail} · Manual entry: ${manualReason}` : detail
      const eventId = randomUUID()
      db.prepare('INSERT INTO gate_events (id, project_id, code, kind, name, direction, gate, gate_id, gps_lat, gps_lng, gps_accuracy_m, gps_distance_m, shift, attendance_date, manual_reason, client_event_id, method, result, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(eventId, scan.projectId, scan.code, scan.kind, scan.name, direction, gate, locatedGate?.id ?? '', geo.lat ?? null, geo.lng ?? null, geo.accuracyM ?? null, geo.distanceM ?? null, scan.attendance?.shift ?? '', scan.attendance?.attendanceDate ?? '', isManual ? manualReason : '', clientEventId, method, 'Granted', storedDetail, now)
      db.exec('COMMIT')
      return { ok: true, event: { id: eventId, code: scan.code, kind: scan.kind, name: scan.name, direction, gate, gateId: locatedGate?.id ?? '', gpsLat: geo.lat ?? null, gpsLng: geo.lng ?? null, gpsAccuracyM: geo.accuracyM ?? null, gpsDistanceM: geo.distanceM ?? null, shift: scan.attendance?.shift ?? '', attendanceDate: scan.attendance?.attendanceDate ?? '', manualReason: isManual ? manualReason : '', clientEventId, method, result: 'Granted', detail: storedDetail, createdAt: now }, scan: { ...scan, status: targetStatus, currentState: direction === 'IN' ? 'Inside' : 'Outside', suggestedDirection: direction === 'IN' ? 'OUT' : 'IN', eligible: true } }
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }

  function listAuditEvents(projectIds = ALL_PROJECT_IDS, limit = 100) {
    const ids = scopeOf(projectIds)
    return db.prepare(`
      SELECT e.id, e.project_id AS projectId, e.record_id AS recordId, r.name AS recordName, r.reference AS recordCode, r.module, r.record_type AS recordType,
        e.actor_id AS actorId, e.actor_role AS actorRole, e.action, e.from_status AS fromStatus, e.to_status AS toStatus,
        e.reason, e.evidence_json AS evidenceJson, e.created_at AS createdAt
      FROM workflow_events e JOIN records r ON r.id = e.record_id
      WHERE e.project_id IN (${inClause(ids)}) ORDER BY e.created_at DESC, e.rowid DESC LIMIT ?
    `).all(...ids, limit).map((event) => ({ ...event, evidence: parseJson(event.evidenceJson, {}), evidenceJson: undefined }))
  }

  function listConversations(projectIds = ALL_PROJECT_IDS, { actorId = '', isAdmin = true } = {}) {
    const ids = scopeOf(projectIds)
    if (!ids.length) return []
    if (isAdmin) {
      return db.prepare(`SELECT id, project_id AS projectId, title, language, actor_id AS actorId, created_at AS createdAt, updated_at AS updatedAt FROM conversations WHERE project_id IN (${inClause(ids)}) ORDER BY updated_at DESC`).all(...ids)
    }
    return db.prepare(`SELECT id, project_id AS projectId, title, language, actor_id AS actorId, created_at AS createdAt, updated_at AS updatedAt FROM conversations WHERE project_id IN (${inClause(ids)}) AND actor_id = ? ORDER BY updated_at DESC`).all(...ids, String(actorId))
  }

  function getConversation(id) {
    const conversation = db.prepare('SELECT id, project_id AS projectId, title, language, actor_id AS actorId, created_at AS createdAt, updated_at AS updatedAt FROM conversations WHERE id = ?').get(id)
    if (!conversation) return null
    const messages = db.prepare('SELECT id, role, content, meta_json AS metaJson, created_at AS createdAt FROM messages WHERE conversation_id = ? ORDER BY rowid ASC').all(id)
      .map((message) => ({ id: message.id, role: message.role, content: message.content, meta: parseJson(message.metaJson, {}), createdAt: message.createdAt }))
    return { ...conversation, messages }
  }

  function createConversation({ projectId = defaultProjectId(), title = 'New conversation', language = 'en', actorId = '' } = {}) {
    const id = randomUUID(); const now = nowIso()
    db.prepare('INSERT INTO conversations (id, project_id, title, language, actor_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, projectId, title.slice(0, 80), language, String(actorId), now, now)
    return getConversation(id)
  }

  function addMessage(conversationId, role, content, meta = {}) {
    const id = randomUUID(); const now = nowIso()
    db.prepare('INSERT INTO messages (id, conversation_id, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, conversationId, role, content, JSON.stringify(meta), now)
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, conversationId)
    if (role === 'user') {
      const conversation = db.prepare('SELECT title FROM conversations WHERE id = ?').get(conversationId)
      if (conversation?.title === 'New conversation') {
        const title = content.trim().replace(/\s+/g, ' ').slice(0, 48) || 'New conversation'
        db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(title, conversationId)
      }
    }
    return { id, role, content, meta, createdAt: now }
  }

  function deleteConversation(id) {
    db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id)
    return db.prepare('DELETE FROM conversations WHERE id = ?').run(id).changes > 0
  }

  function listNotifications(projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    return db.prepare(`SELECT id, project_id AS projectId, type, title, body, severity, link, read, created_at AS createdAt FROM notifications WHERE project_id IN (${inClause(ids)}) ORDER BY created_at DESC LIMIT 40`).all(...ids).map((row) => ({ ...row, read: Boolean(row.read) }))
  }

  function markNotificationRead(id) {
    return db.prepare('UPDATE notifications SET read = 1 WHERE id = ?').run(id).changes > 0
  }

  function markAllNotificationsRead(projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    db.prepare(`UPDATE notifications SET read = 1 WHERE project_id IN (${inClause(ids)})`).run(...ids)
  }

  function getSettings() {
    const rows = db.prepare('SELECT key, value FROM app_settings').all()
    return Object.fromEntries(rows.map((row) => [row.key, parseJson(row.value, row.value)]))
  }

  function setSetting(key, value) {
    db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value))
    if (key === 'timezone') setSiteTimeZone(value)
  }

  function hasWhatsAppMessage(waMessageId) {
    return Boolean(db.prepare('SELECT 1 FROM whatsapp_messages WHERE wa_message_id = ?').get(waMessageId))
  }

  function logWhatsAppMessage({ waMessageId, direction, phone, recordId = null, status, detail = '', projectId = '', actorId = '' }) {
    const result = db.prepare('INSERT OR IGNORE INTO whatsapp_messages (wa_message_id, direction, phone, record_id, status, detail, project_id, actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(waMessageId, direction, phone, recordId, status, detail, projectId, actorId, nowIso())
    return result.changes > 0
  }

  function listWhatsAppMessages(limit = 50, projectIds = ALL_PROJECT_IDS, { actorId = '', isAdmin = true } = {}) {
    const ids = scopeOf(projectIds)
    const scope = ids.length ? `(project_id IN (${inClause(ids)}) OR project_id = '')` : "project_id = ''"
    if (isAdmin) {
      return db.prepare(`SELECT wa_message_id AS waMessageId, direction, phone, record_id AS recordId, status, detail, project_id AS projectId, actor_id AS actorId, created_at AS createdAt FROM whatsapp_messages WHERE ${scope} ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(...ids, limit)
    }
    return db.prepare(`SELECT wa_message_id AS waMessageId, direction, phone, record_id AS recordId, status, detail, project_id AS projectId, actor_id AS actorId, created_at AS createdAt FROM whatsapp_messages WHERE ${scope} AND actor_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(...ids, String(actorId), limit)
  }

  /** Replies successfully handed to Meta since a moment in time (Meta's free tier counts service messages per month). */
  function countWhatsAppOutbound(sinceIso) {
    const row = db.prepare("SELECT COUNT(*) AS count FROM whatsapp_messages WHERE direction = 'outbound' AND status = 'sent' AND created_at >= ?").get(String(sinceIso))
    return Number(row?.count ?? 0)
  }

  function setWhatsAppMessageProject(waMessageId, projectId) {
    db.prepare('UPDATE whatsapp_messages SET project_id = ? WHERE wa_message_id = ?').run(projectId, waMessageId)
  }

  const toUser = (row) => ({
    id: row.id, username: row.username, displayName: row.display_name, department: row.department, role: row.role,
    phone: row.phone ?? '', projectIds: parseJson(row.project_ids || '"*"', '*'), active: Boolean(row.active),
    createdAt: row.created_at, lastLoginAt: row.last_login_at ?? null,
    email: row.email ?? '', tourCompletedAt: row.tour_completed_at ?? null,
  })
  const parseProjects = (value) => {
    if (value === '*' || value === undefined || value === null) return '*'
    const list = Array.isArray(value) ? value : String(value).split(',').map((item) => item.trim()).filter(Boolean)
    return list.includes('*') ? '*' : list
  }

  function listUsers() {
    return db.prepare('SELECT * FROM users ORDER BY department, display_name').all().map(toUser)
  }

  function getUser(id) {
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id)
    return row ? toUser(row) : null
  }

  function getUserByUsername(username) {
    const row = db.prepare('SELECT * FROM users WHERE lower(username) = lower(?)').get(String(username ?? '').trim())
    return row ? toUser(row) : null
  }

  function getUserByPhone(phone) {
    const normalized = normalizePhoneNumber(String(phone ?? ''))
    if (!normalized) return null
    const rows = db.prepare("SELECT * FROM users WHERE phone != ''").all()
    const match = rows.find((row) => normalizePhoneNumber(row.phone) === normalized)
    return match ? toUser(match) : null
  }

  function createUser({ username, displayName, department, role, password, phone = '', projectIds = '*', active = true }) {
    const cleanUsername = String(username ?? '').trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9._-]{2,40}$/.test(cleanUsername)) throw Object.assign(new Error('Username must be 3–41 characters using letters, numbers, dots, underscores or hyphens.'), { status: 400 })
    if (typeof password !== 'string' || password.length < 8) throw Object.assign(new Error('Password must be at least 8 characters.'), { status: 400 })
    if (getUserByUsername(cleanUsername)) throw Object.assign(new Error('That username already exists.'), { status: 409 })
    const id = randomUUID()
    db.prepare('INSERT INTO users (id, username, display_name, department, role, password_hash, phone, project_ids, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, cleanUsername, String(displayName ?? '').trim() || cleanUsername, department, role, hashPassword(password), normalizePhoneNumber(String(phone ?? '')) || String(phone ?? '').trim(), JSON.stringify(parseProjects(projectIds)), active ? 1 : 0, nowIso())
    return getUser(id)
  }

  function updateUser(id, patch = {}) {
    const existing = getUser(id)
    if (!existing) return null
    const next = {
      displayName: patch.displayName !== undefined ? String(patch.displayName).trim() || existing.displayName : existing.displayName,
      department: patch.department ?? existing.department,
      role: patch.role ?? existing.role,
      phone: patch.phone !== undefined ? (normalizePhoneNumber(String(patch.phone)) || String(patch.phone).trim()) : existing.phone,
      projectIds: patch.projectIds !== undefined ? parseProjects(patch.projectIds) : existing.projectIds,
      active: patch.active !== undefined ? Boolean(patch.active) : existing.active,
    }
    db.prepare('UPDATE users SET display_name = ?, department = ?, role = ?, phone = ?, project_ids = ?, active = ? WHERE id = ?')
      .run(next.displayName, next.department, next.role, next.phone, JSON.stringify(next.projectIds), next.active ? 1 : 0, id)
    if (typeof patch.password === 'string' && patch.password) {
      if (patch.password.length < 8) throw Object.assign(new Error('Password must be at least 8 characters.'), { status: 400 })
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(patch.password), id)
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id)
    }
    if (!next.active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id)
    return getUser(id)
  }

  function authenticate(username, password) {
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) return null
    const row = db.prepare('SELECT * FROM users WHERE lower(username) = lower(?) AND active = 1').get(username.trim())
    if (!row || !verifyPassword(password, row.password_hash)) return null
    const stamp = nowIso()
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(stamp, row.id)
    return { ...toUser(row), lastLoginAt: stamp }
  }

  function createSession(userId, ttlHours = 12) {
    const token = randomBytes(32).toString('hex')
    const created = new Date()
    const expires = new Date(created.getTime() + ttlHours * 3600000)
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(created.toISOString())
    db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(hashToken(token), userId, created.toISOString(), expires.toISOString())
    return { token, expiresAt: expires.toISOString() }
  }

  function getSessionUser(token) {
    if (typeof token !== 'string' || token.length < 32) return null
    const row = db.prepare(`SELECT u.*, s.expires_at AS session_expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(hashToken(token))
    if (!row) return null
    if (row.session_expires_at <= nowIso() || !row.active) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token))
      return null
    }
    return toUser(row)
  }

  function deleteSession(token) {
    if (typeof token !== 'string' || !token) return false
    return db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token)).changes > 0
  }

  function logActivity({ projectId = '', actorId = '', actorRole = '', action, entityType = '', entityId = '', detail = '' }) {
    const id = randomUUID()
    db.prepare('INSERT INTO activity_log (id, project_id, actor_id, actor_role, action, entity_type, entity_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, projectId, actorId, actorRole, action, entityType, entityId, String(detail).slice(0, 1000), nowIso())
    return id
  }

  function listActivity(projectIds = ALL_PROJECT_IDS, limit = 100, { actorId = '', includeGlobal = false } = {}) {
    const ids = scopeOf(projectIds)
    const conditions = [`project_id IN (${inClause(ids)})`]
    const params = [...ids]
    if (includeGlobal) { conditions[0] = `(project_id IN (${inClause(ids)}) OR project_id = '')` }
    if (!includeGlobal && actorId) { conditions[0] = `(project_id IN (${inClause(ids)}) OR (project_id = '' AND actor_id = ?))`; params.push(actorId) }
    return db.prepare(`SELECT id, project_id AS projectId, actor_id AS actorId, actor_role AS actorRole, action, entity_type AS entityType, entity_id AS entityId, detail, created_at AS createdAt FROM activity_log WHERE ${conditions[0]} ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(...params, limit)
  }

  function getWhatsAppSession(phone) {
    const row = db.prepare('SELECT phone, role, project_id AS projectId, focus_type AS focusType, pending_json AS pendingJson, updated_at AS updatedAt FROM whatsapp_sessions WHERE phone = ?').get(String(phone))
    if (!row) return null
    let pending = null
    try { pending = row.pendingJson ? JSON.parse(row.pendingJson) : null } catch { pending = null }
    const { pendingJson, ...rest } = row
    void pendingJson
    return { ...rest, pending }
  }

  /** Store (or clear, with null) the draft waiting for the sender's YES. Requires an existing session row. */
  function setWhatsAppPending(phone, pending) {
    db.prepare('UPDATE whatsapp_sessions SET pending_json = ?, updated_at = ? WHERE phone = ?').run(pending ? JSON.stringify(pending) : '', nowIso(), String(phone))
  }

  function addWhatsAppTurn(phone, role, content) {
    db.prepare('INSERT INTO whatsapp_turns (phone, role, content, created_at) VALUES (?, ?, ?, ?)').run(String(phone), role, String(content).slice(0, 4000), nowIso())
    db.prepare('DELETE FROM whatsapp_turns WHERE phone = ? AND id NOT IN (SELECT id FROM whatsapp_turns WHERE phone = ? ORDER BY id DESC LIMIT 40)').run(String(phone), String(phone))
  }

  /** Recent conversation turns for one sender, oldest first. */
  function listWhatsAppTurns(phone, { limit = 10, sinceIso = '' } = {}) {
    const rows = db.prepare('SELECT role, content, created_at AS createdAt FROM whatsapp_turns WHERE phone = ? AND created_at >= ? ORDER BY id DESC LIMIT ?').all(String(phone), sinceIso, limit)
    return rows.reverse()
  }

  function clearWhatsAppTurns(phone) {
    db.prepare('DELETE FROM whatsapp_turns WHERE phone = ?').run(String(phone))
  }

  function setWhatsAppSession(phone, { role, projectId, focusType = '' }) {
    db.prepare(`INSERT INTO whatsapp_sessions (phone, role, project_id, focus_type, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(phone) DO UPDATE SET role = excluded.role, project_id = excluded.project_id, focus_type = excluded.focus_type, updated_at = excluded.updated_at`)
      .run(String(phone), role, projectId, focusType, nowIso())
  }

  // ---------- Workforce: staff directory (employees & contractors) with IN / OUT movements ----------

  const clean = (value, max = 240) => String(value ?? '').trim().slice(0, max)
  const isDateOnly = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  const STAFF_TYPES = new Set(['employee', 'contractor'])
  const STAFF_STATUSES = new Set(['In', 'Out', 'Inactive'])
  const SECURITY_STATUSES = new Set(['On duty', 'Off duty', 'On leave'])
  const INDUCTION_DOCUMENT_TYPES = ['ID Proof', 'Police Verification', 'Medical Fitness', 'Safety Training Certificate', 'Skill Certificate', 'Insurance / WC Policy', 'Induction Acknowledgement', 'Other']
  const INDUCTION_REVIEW_STATUSES = new Set(['Pending review', 'Verified', 'Rejected'])

  function nextSequentialCode(table, projectId, prefix, width = 4) {
    const rows = db.prepare(`SELECT code FROM ${table} WHERE project_id = ? AND code LIKE ?`).all(projectId, `${prefix}-%`)
    const pattern = new RegExp(`^${prefix}-(\\d+)$`)
    let max = 0
    for (const row of rows) {
      const match = String(row.code).match(pattern)
      if (match) max = Math.max(max, Number(match[1]))
    }
    return `${prefix}-${String(max + 1).padStart(width, '0')}`
  }

  const toStaff = (row) => ({
    id: row.id, projectId: row.project_id, staffType: row.staff_type, code: row.code, name: row.name,
    company: row.company ?? '', department: row.department ?? '', roleTitle: row.role_title ?? '',
    phone: row.phone ?? '', email: row.email ?? '', idNumber: row.id_number ?? '', status: row.status,
    joinedOn: row.joined_on, lastInAt: row.last_in_at ?? null, lastOutAt: row.last_out_at ?? null,
    notes: row.notes ?? '', active: Boolean(row.active), createdBy: row.created_by ?? '', createdByName: row.created_by_name ?? '',
    createdAt: row.created_at, updatedAt: row.updated_at,
  })
  const toStaffMovement = (row) => ({
    id: row.id, staffId: row.staff_id, projectId: row.project_id, direction: row.direction,
    recordedBy: row.recorded_by ?? '', recordedByName: row.recorded_by_name ?? '', note: row.note ?? '', occurredAt: row.occurred_at,
  })
  const sortStaffRows = (rows, sort) => {
    const byNewest = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt))
    const sorted = [...rows]
    if (sort === 'oldest') sorted.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    else if (sort === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name))
    else if (sort === 'joined-desc') sorted.sort((a, b) => String(b.joinedOn).localeCompare(String(a.joinedOn)) || a.name.localeCompare(b.name))
    else if (sort === 'joined-asc') sorted.sort((a, b) => String(a.joinedOn).localeCompare(String(b.joinedOn)) || a.name.localeCompare(b.name))
    else if (sort === 'movement') sorted.sort((a, b) => String(b.lastInAt ?? b.lastOutAt ?? '').localeCompare(String(a.lastInAt ?? a.lastOutAt ?? '')))
    else if (sort === 'code') sorted.sort((a, b) => a.code.localeCompare(b.code))
    else sorted.sort(byNewest)
    return sorted
  }

  function getStaff(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT * FROM staff_members WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return null
    const movements = db.prepare('SELECT * FROM staff_movements WHERE staff_id = ? ORDER BY occurred_at DESC, rowid DESC LIMIT 40').all(id).map(toStaffMovement)
    return { ...toStaff(row), movements }
  }

  function listStaff(projectIds = ALL_PROJECT_IDS, { type, status, q, sort = 'newest', month, year } = {}) {
    const ids = scopeOf(projectIds)
    const rows = db.prepare(`SELECT * FROM staff_members WHERE project_id IN (${inClause(ids)})`).all(...ids).map(toStaff)
    const query = String(q ?? '').trim().toLowerCase()
    const filtered = rows.filter((row) => {
      if (type && row.staffType !== type) return false
      if (status && row.status !== status) return false
      if (year && !row.joinedOn.startsWith(`${year}-`)) return false
      if (month && !row.joinedOn.startsWith(`${year || row.joinedOn.slice(0, 4)}-${String(month).padStart(2, '0')}-`)) return false
      if (query && !`${row.name} ${row.code} ${row.company} ${row.department} ${row.roleTitle} ${row.phone} ${row.idNumber}`.toLowerCase().includes(query)) return false
      return true
    })
    const staff = sortStaffRows(filtered, sort).map((row) => ({
      ...row,
      movements: db.prepare('SELECT * FROM staff_movements WHERE staff_id = ? ORDER BY occurred_at DESC, rowid DESC LIMIT 40').all(row.id).map(toStaffMovement),
    }))
    const summary = {
      total: rows.length, employees: rows.filter((row) => row.staffType === 'employee').length,
      contractors: rows.filter((row) => row.staffType === 'contractor').length,
      in: rows.filter((row) => row.status === 'In').length, out: rows.filter((row) => row.status === 'Out').length,
      inactive: rows.filter((row) => row.status === 'Inactive').length,
    }
    return { staff, summary }
  }

  function createStaff(input, { projectId = defaultProjectId(), actorId = '', actorName = '' } = {}) {
    const staffType = STAFF_TYPES.has(input.staffType) ? input.staffType : 'employee'
    const prefix = staffType === 'employee' ? 'EMP' : 'CON'
    const code = clean(input.code, 24).toUpperCase() || nextSequentialCode('staff_members', projectId, prefix, 4)
    if (db.prepare('SELECT 1 FROM staff_members WHERE project_id = ? AND code = ?').get(projectId, code)) {
      throw Object.assign(new Error(`Staff code ${code} already exists in this project.`), { status: 409 })
    }
    const status = input.status === 'In' ? 'In' : 'Out'
    const now = nowIso()
    const id = randomUUID()
    db.prepare(`INSERT INTO staff_members (id, project_id, staff_type, code, name, company, department, role_title, phone, email, id_number, status, joined_on, last_in_at, last_out_at, notes, active, created_by, created_by_name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`)
      .run(id, projectId, staffType, code, clean(input.name), clean(input.company), clean(input.department, 120), clean(input.roleTitle, 120), clean(input.phone, 40), clean(input.email, 160), clean(input.idNumber, 60), status, input.joinedOn || now.slice(0, 10), status === 'In' ? now : null, null, clean(input.notes, 600), actorId, actorName, now, now)
    if (status === 'In') {
      db.prepare('INSERT INTO staff_movements (id, staff_id, project_id, direction, recorded_by, recorded_by_name, note, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(randomUUID(), id, projectId, 'IN', actorId, actorName, 'Initial check-in', now)
    }
    return getStaff(id, [projectId])
  }

  function updateStaff(id, patch = {}, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT * FROM staff_members WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return null
    const now = nowIso()
    const active = patch.active !== undefined ? Boolean(patch.active) : Boolean(row.active)
    let status = row.status
    if (!active) status = 'Inactive'
    else if (row.status === 'Inactive') status = 'Out'
    const next = {
      staffType: patch.staffType !== undefined && STAFF_TYPES.has(patch.staffType) ? patch.staffType : row.staff_type,
      name: patch.name !== undefined ? clean(patch.name) || row.name : row.name,
      company: patch.company !== undefined ? clean(patch.company) : row.company,
      department: patch.department !== undefined ? clean(patch.department, 120) : row.department,
      roleTitle: patch.roleTitle !== undefined ? clean(patch.roleTitle, 120) : row.role_title,
      phone: patch.phone !== undefined ? clean(patch.phone, 40) : row.phone,
      email: patch.email !== undefined ? clean(patch.email, 160) : row.email,
      idNumber: patch.idNumber !== undefined ? clean(patch.idNumber, 60) : row.id_number,
      joinedOn: patch.joinedOn !== undefined && isDateOnly(patch.joinedOn) ? patch.joinedOn : row.joined_on,
      notes: patch.notes !== undefined ? clean(patch.notes, 600) : row.notes,
    }
    db.prepare(`UPDATE staff_members SET staff_type = ?, name = ?, company = ?, department = ?, role_title = ?, phone = ?, email = ?, id_number = ?, joined_on = ?, notes = ?, status = ?, active = ?, updated_at = ? WHERE id = ?`)
      .run(next.staffType, next.name, next.company, next.department, next.roleTitle, next.phone, next.email, next.idNumber, next.joinedOn, next.notes, status, active ? 1 : 0, now, id)
    return getStaff(id, ids)
  }

  function recordStaffMovement(id, direction, context = {}) {
    const projectIds = context.projectIds ?? ALL_PROJECT_IDS
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT * FROM staff_members WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return { error: 'Staff member not found in the selected project scope.', status: 404 }
    if (!row.active || row.status === 'Inactive') return { error: 'This staff member is inactive. Reactivate the record before recording movements.', status: 409 }
    const dir = direction === 'OUT' ? 'OUT' : 'IN'
    if (dir === 'IN' && row.status === 'In') return { error: `${row.name} is already checked in.`, status: 409 }
    if (dir === 'OUT' && row.status === 'Out') return { error: `${row.name} is already checked out.`, status: 409 }
    const now = nowIso()
    const movementId = randomUUID()
    const nextStatus = dir === 'IN' ? 'In' : 'Out'
    db.exec('BEGIN')
    try {
      db.prepare(`UPDATE staff_members SET status = ?, last_in_at = CASE WHEN ? = 'IN' THEN ? ELSE last_in_at END, last_out_at = CASE WHEN ? = 'OUT' THEN ? ELSE last_out_at END, updated_at = ? WHERE id = ?`)
        .run(nextStatus, dir, now, dir, now, now, id)
      db.prepare('INSERT INTO staff_movements (id, staff_id, project_id, direction, recorded_by, recorded_by_name, note, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(movementId, id, row.project_id, dir, context.actorId ?? '', context.name ?? '', clean(context.note, 240) || (dir === 'IN' ? 'Checked in' : 'Checked out'), now)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    return { staff: getStaff(id, ids), movement: { id: movementId, staffId: id, projectId: row.project_id, direction: dir, recordedBy: context.actorId ?? '', recordedByName: context.name ?? '', note: clean(context.note, 240) || (dir === 'IN' ? 'Checked in' : 'Checked out'), occurredAt: now } }
  }

  function deleteStaff(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    return db.prepare(`DELETE FROM staff_members WHERE id = ? AND project_id IN (${inClause(ids)})`).run(id, ...ids).changes > 0
  }

  // ---------- Security team roster ----------

  const toSecurityMember = (row) => ({
    id: row.id, projectId: row.project_id, code: row.code, name: row.name, designation: row.designation,
    gateAssignment: row.gate_assignment ?? '', shift: row.shift ?? 'General', phone: row.phone ?? '',
    idNumber: row.id_number ?? '', status: row.status, joinedOn: row.joined_on, notes: row.notes ?? '',
    createdBy: row.created_by ?? '', createdByName: row.created_by_name ?? '', createdAt: row.created_at, updatedAt: row.updated_at,
  })

  function listSecurityTeam(projectIds = ALL_PROJECT_IDS, { q, status, gate, shift, sort = 'newest' } = {}) {
    const ids = scopeOf(projectIds)
    const rows = db.prepare(`SELECT * FROM security_team_members WHERE project_id IN (${inClause(ids)})`).all(...ids).map(toSecurityMember)
    const query = String(q ?? '').trim().toLowerCase()
    const filtered = rows.filter((row) => {
      if (status && row.status !== status) return false
      if (gate && row.gateAssignment !== gate) return false
      if (shift && row.shift !== shift) return false
      if (query && !`${row.name} ${row.code} ${row.designation} ${row.gateAssignment} ${row.shift} ${row.phone} ${row.idNumber}`.toLowerCase().includes(query)) return false
      return true
    })
    const order = { 'On duty': 0, 'On leave': 1, 'Off duty': 2 }
    if (sort === 'name') filtered.sort((a, b) => a.name.localeCompare(b.name))
    else if (sort === 'oldest') filtered.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    else if (sort === 'joined') filtered.sort((a, b) => String(b.joinedOn).localeCompare(String(a.joinedOn)))
    else if (sort === 'status') filtered.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || a.name.localeCompare(b.name))
    else filtered.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    return {
      members: filtered,
      summary: {
        total: rows.length, onDuty: rows.filter((row) => row.status === 'On duty').length,
        offDuty: rows.filter((row) => row.status === 'Off duty').length, onLeave: rows.filter((row) => row.status === 'On leave').length,
        gates: [...new Set(rows.map((row) => row.gateAssignment).filter(Boolean))].sort(),
      },
    }
  }

  function getSecurityMember(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT * FROM security_team_members WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    return row ? toSecurityMember(row) : null
  }

  function createSecurityTeamMember(input, { projectId = defaultProjectId(), actorId = '', actorName = '' } = {}) {
    const now = nowIso()
    const id = randomUUID()
    const code = clean(input.code, 24).toUpperCase() || nextSequentialCode('security_team_members', projectId, 'SEC', 3)
    if (db.prepare('SELECT 1 FROM security_team_members WHERE project_id = ? AND code = ?').get(projectId, code)) {
      throw Object.assign(new Error(`Security team code ${code} already exists in this project.`), { status: 409 })
    }
    const status = SECURITY_STATUSES.has(input.status) ? input.status : 'On duty'
    db.prepare(`INSERT INTO security_team_members (id, project_id, code, name, designation, gate_assignment, shift, phone, id_number, status, joined_on, notes, created_by, created_by_name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, projectId, code, clean(input.name), clean(input.designation, 100) || 'Security Guard', clean(input.gateAssignment, 80), clean(input.shift, 40) || 'General', clean(input.phone, 40), clean(input.idNumber, 60), status, input.joinedOn || now.slice(0, 10), clean(input.notes, 600), actorId, actorName, now, now)
    return getSecurityMember(id, [projectId])
  }

  function updateSecurityTeamMember(id, patch = {}, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT * FROM security_team_members WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return null
    const next = {
      name: patch.name !== undefined ? clean(patch.name) || row.name : row.name,
      designation: patch.designation !== undefined ? clean(patch.designation, 100) || row.designation : row.designation,
      gateAssignment: patch.gateAssignment !== undefined ? clean(patch.gateAssignment, 80) : row.gate_assignment,
      shift: patch.shift !== undefined ? clean(patch.shift, 40) || 'General' : row.shift,
      phone: patch.phone !== undefined ? clean(patch.phone, 40) : row.phone,
      idNumber: patch.idNumber !== undefined ? clean(patch.idNumber, 60) : row.id_number,
      status: patch.status !== undefined && SECURITY_STATUSES.has(patch.status) ? patch.status : row.status,
      joinedOn: patch.joinedOn !== undefined && isDateOnly(patch.joinedOn) ? patch.joinedOn : row.joined_on,
      notes: patch.notes !== undefined ? clean(patch.notes, 600) : row.notes,
    }
    db.prepare(`UPDATE security_team_members SET name = ?, designation = ?, gate_assignment = ?, shift = ?, phone = ?, id_number = ?, status = ?, joined_on = ?, notes = ?, updated_at = ? WHERE id = ?`)
      .run(next.name, next.designation, next.gateAssignment, next.shift, next.phone, next.idNumber, next.status, next.joinedOn, next.notes, nowIso(), id)
    return getSecurityMember(id, ids)
  }

  function deleteSecurityTeamMember(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    return db.prepare(`DELETE FROM security_team_members WHERE id = ? AND project_id IN (${inClause(ids)})`).run(id, ...ids).changes > 0
  }

  // ---------- ID card control (approval / rejection overlays on worker records) ----------

  const WORKER_GATE_STATUSES = ['Active', 'Inside', 'Outside']

  const cardStateFor = (worker, control) => {
    const gateEligible = WORKER_GATE_STATUSES.includes(worker.status)
    if (control?.status === 'rejected' || worker.status === 'Rejected') return 'Rejected'
    if (!gateEligible) return 'Pending'
    if (control?.status === 'approved') return 'Approved'
    return 'Active'
  }

  const toCardRow = (worker, control) => ({
    workerId: worker.id, code: worker.code, name: worker.name, trade: worker.trade ?? '', contractor: worker.owner ?? '',
    workerStatus: worker.status, projectId: worker.projectId, dueDate: worker.date, priority: worker.priority ?? '',
    meta: worker.meta ?? {},
    cardState: cardStateFor(worker, control),
    decision: control?.status ?? 'auto', reason: control?.reason ?? '',
    decidedBy: control?.decided_by ?? '', decidedByName: control?.decided_by_name ?? '', decidedAt: control?.decided_at ?? null,
    controlUpdatedAt: control?.updated_at ?? null, createdAt: worker.createdAt, updatedAt: worker.updatedAt,
  })

  function listIdCardControl(projectIds = ALL_PROJECT_IDS, { q, status } = {}) {
    const ids = scopeOf(projectIds)
    const workers = db.prepare(`${recordSelect} WHERE record_type = 'worker' AND project_id IN (${inClause(ids)}) ORDER BY name ASC`).all(...ids).map(toRecord)
    const controls = new Map(db.prepare(`SELECT * FROM id_card_controls WHERE project_id IN (${inClause(ids)})`).all(...ids).map((row) => [row.worker_id, row]))
    const query = String(q ?? '').trim().toLowerCase()
    const all = workers.map((worker) => toCardRow(worker, controls.get(worker.id)))
    const filtered = all.filter((row) => {
      if (status && row.cardState !== status) return false
      if (query && !`${row.name} ${row.code} ${row.trade} ${row.contractor} ${row.workerStatus}`.toLowerCase().includes(query)) return false
      return true
    })
    const rank = { Rejected: 0, Pending: 1, Active: 2, Approved: 3 }
    filtered.sort((a, b) => (rank[a.cardState] ?? 9) - (rank[b.cardState] ?? 9) || a.name.localeCompare(b.name))
    return {
      cards: filtered,
      summary: {
        total: all.length, active: all.filter((row) => row.cardState === 'Active').length,
        approved: all.filter((row) => row.cardState === 'Approved').length,
        pending: all.filter((row) => row.cardState === 'Pending').length,
        rejected: all.filter((row) => row.cardState === 'Rejected').length,
      },
    }
  }

  function setIdCardControl(workerId, { decision, reason = '' }, context = {}) {
    const projectIds = scopeOf(context.projectIds)
    const worker = db.prepare(`${recordSelect} WHERE id = ? AND record_type = 'worker' AND project_id IN (${inClause(projectIds)})`).get(workerId, ...projectIds)
    if (!worker) return { error: 'Worker not found in the selected project scope.', status: 404 }
    const record = toRecord(worker)
    const now = nowIso()
    if (decision === 'reset') {
      db.prepare('DELETE FROM id_card_controls WHERE worker_id = ?').run(record.id)
    } else {
      const status = decision === 'reject' || decision === 'rejected' ? 'rejected' : 'approved'
      const cleanReason = status === 'rejected' ? clean(reason, 300) : ''
      if (status === 'rejected' && cleanReason.length < 3) return { error: 'A rejection reason of at least 3 characters is required.', status: 400 }
      if (status === 'approved' && !WORKER_GATE_STATUSES.includes(record.status)) {
        return { error: `This worker is still ${record.status}. Complete onboarding and induction clearance before approving the ID card.`, status: 409 }
      }
      db.prepare(`INSERT INTO id_card_controls (worker_id, project_id, status, reason, decided_by, decided_by_name, decided_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(worker_id) DO UPDATE SET status = excluded.status, reason = excluded.reason, decided_by = excluded.decided_by, decided_by_name = excluded.decided_by_name, decided_at = excluded.decided_at, updated_at = excluded.updated_at`)
        .run(record.id, record.projectId, status, cleanReason, context.actorId ?? '', context.name ?? '', now, now)
    }
    const control = db.prepare('SELECT * FROM id_card_controls WHERE worker_id = ?').get(record.id)
    return { card: toCardRow(record, control) }
  }

  // ---------- Attachments (legal vault copies & induction documents) ----------

  const toAttachment = (row) => ({
    id: row.id, projectId: row.project_id, entityType: row.entity_type, entityId: row.entity_id, fileName: row.file_name,
    mimeType: row.mime_type, sizeBytes: row.size_bytes, label: row.label ?? '', uploadedBy: row.uploaded_by ?? '',
    uploaderName: row.uploader_name ?? '', uploaderRole: row.uploader_role ?? '', createdAt: row.created_at,
  })

  function listAttachments(entityType, entityIds) {
    const ids = (entityIds ?? []).filter(Boolean)
    if (!ids.length) return []
    return db.prepare(`SELECT id, project_id, entity_type, entity_id, file_name, mime_type, size_bytes, label, uploaded_by, uploader_name, uploader_role, created_at FROM attachments WHERE entity_type = ? AND entity_id IN (${inClause(ids)}) ORDER BY created_at DESC, rowid DESC`)
      .all(entityType, ...ids).map(toAttachment)
  }

  // `storage_driver` is 'sqlite' when the bytes live in `content`, or 's3' when they live in cloud
  // object storage under `storage_key` (`content` then holds an empty placeholder BLOB).
  function insertAttachment({
    id: providedId, projectId, entityType, entityId, fileName, mimeType, sizeBytes, data, label = '', storageDriver = 'sqlite', storageKey = '',
  }, context = {}) {
    const id = providedId || randomUUID()
    const inCloud = storageDriver === 's3' && storageKey
    db.prepare(`INSERT INTO attachments (id, project_id, entity_type, entity_id, file_name, mime_type, size_bytes, content, label, uploaded_by, uploader_name, uploader_role, created_at, storage_driver, storage_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, projectId, entityType, entityId, fileName, mimeType || 'application/octet-stream', sizeBytes, inCloud ? Buffer.alloc(0) : data, clean(label, 120), context.actorId ?? '', context.name ?? '', context.actorRole ?? context.role ?? '', nowIso(), inCloud ? 's3' : 'sqlite', inCloud ? storageKey : '')
    return id
  }

  function getAttachment(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT * FROM attachments WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return null
    return { ...toAttachment(row), content: Buffer.from(row.content), storageDriver: row.storage_driver ?? 'sqlite', storageKey: row.storage_key ?? '' }
  }

  /** Cloud object references attached to one legal document or induction document (used for cleanup). */
  function listAttachmentStorage(entityType, entityId) {
    return db.prepare("SELECT id, storage_driver, storage_key FROM attachments WHERE entity_type = ? AND entity_id = ? AND storage_driver = 's3' AND storage_key <> ''")
      .all(entityType, entityId)
      .map((row) => ({ id: row.id, storageDriver: 's3', storageKey: row.storage_key }))
  }

  function deleteAttachment(id, { entityType, entityId, projectIds = ALL_PROJECT_IDS }) {
    const ids = scopeOf(projectIds)
    return db.prepare(`DELETE FROM attachments WHERE id = ? AND entity_type = ? AND entity_id = ? AND project_id IN (${inClause(ids)})`).run(id, entityType, entityId, ...ids).changes > 0
  }

  function copyAttachment(sourceId, {
    id: providedId, entityType, entityId, projectId, label = '', sourceData = null, storageDriver = 'sqlite', storageKey = '',
  }, context = {}) {
    const ids = scopeOf(context.projectIds)
    const source = db.prepare(`SELECT * FROM attachments WHERE id = ? AND project_id IN (${inClause(ids)})`).get(sourceId, ...ids)
    if (!source) return { error: 'Source attachment not found in the selected project scope.', status: 404 }
    const id = insertAttachment({
      id: providedId, projectId, entityType, entityId, fileName: source.file_name, mimeType: source.mime_type, sizeBytes: source.size_bytes,
      data: sourceData ?? Buffer.from(source.content), label: clean(label, 120) || `Copy of ${source.label || source.file_name}`,
      storageDriver, storageKey,
    }, context)
    return { attachment: toAttachment(db.prepare('SELECT id, project_id, entity_type, entity_id, file_name, mime_type, size_bytes, label, uploaded_by, uploader_name, uploader_role, created_at FROM attachments WHERE id = ?').get(id)) }
  }

  // ---------- Attachment storage migration + database backup helpers ----------

  function listSqliteAttachments() {
    return db.prepare("SELECT id, project_id, entity_type, entity_id, file_name, mime_type, size_bytes, content FROM attachments WHERE storage_driver = 'sqlite' ORDER BY created_at ASC")
      .all()
      .map((row) => ({ ...row, content: Buffer.from(row.content) }))
  }

  function markAttachmentMoved(id, storageKey) {
    return db.prepare("UPDATE attachments SET storage_driver = 's3', storage_key = ?, content = ? WHERE id = ? AND storage_driver = 'sqlite'").run(storageKey, Buffer.alloc(0), id).changes > 0
  }

  function getAttachmentStorageStats() {
    const rows = db.prepare("SELECT COALESCE(storage_driver, 'sqlite') AS driver, COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS bytes FROM attachments GROUP BY COALESCE(storage_driver, 'sqlite')").all()
    const byDriver = Object.fromEntries(rows.map((row) => [row.driver, { count: row.count, bytes: row.bytes }]))
    return { local: byDriver.sqlite ?? { count: 0, bytes: 0 }, cloud: byDriver.s3 ?? { count: 0, bytes: 0 } }
  }

  /** Write a consistent snapshot of the live database to `targetPath` using SQLite VACUUM INTO. */
  function backupTo(targetPath) {
    db.exec(`VACUUM INTO '${String(targetPath).replace(/'/g, "''")}'`)
  }

  // Rows changed through this connection since it opened: the cloud sync uploads a snapshot when this moves.
  const totalChangesQuery = db.prepare('SELECT total_changes() AS n')
  function totalChanges() {
    return Number(totalChangesQuery.get().n)
  }

  // ---------- Legal document vault ----------

  const toLegalDocument = (row, attachments = []) => ({
    id: row.id, projectId: row.project_id, title: row.title, documentNumber: row.document_number ?? '', category: row.category,
    party: row.party ?? '', issueDate: row.issue_date ?? '', expiryDate: row.expiry_date ?? '', confidentiality: row.confidentiality ?? 'Internal',
    status: row.status, version: row.version ?? '1.0', tags: row.tags ?? '', notes: row.notes ?? '',
    createdBy: row.created_by ?? '', createdByName: row.created_by_name ?? '', createdAt: row.created_at, updatedAt: row.updated_at,
    attachments,
  })

  const legalExpiryState = (doc, today = siteDay()) => {
    if (!doc.expiryDate) return 'none'
    if (doc.expiryDate < today) return 'expired'
    const soon = siteDayPlus(60)
    return doc.expiryDate <= soon ? 'expiring' : 'valid'
  }

  function listLegalDocuments(projectIds = ALL_PROJECT_IDS, { q, category, status, sort = 'newest', year, month, expiry } = {}) {
    const ids = scopeOf(projectIds)
    const rows = db.prepare(`SELECT * FROM legal_documents WHERE project_id IN (${inClause(ids)})`).all(...ids)
    const attachmentsByDoc = new Map()
    for (const attachment of listAttachments('legal_document', rows.map((row) => row.id))) {
      const list = attachmentsByDoc.get(attachment.entityId) ?? []
      list.push(attachment)
      attachmentsByDoc.set(attachment.entityId, list)
    }
    const all = rows.map((row) => toLegalDocument(row, attachmentsByDoc.get(row.id) ?? []))
    const query = String(q ?? '').trim().toLowerCase()
    const filtered = all.filter((doc) => {
      if (category && doc.category !== category) return false
      if (status && doc.status !== status) return false
      if (year && !doc.issueDate.startsWith(`${year}-`)) return false
      if (month && !doc.issueDate.startsWith(`${year || doc.issueDate.slice(0, 4)}-${String(month).padStart(2, '0')}-`)) return false
      if (expiry && legalExpiryState(doc) !== expiry) return false
      if (query && !`${doc.title} ${doc.documentNumber} ${doc.party} ${doc.category} ${doc.tags} ${doc.notes}`.toLowerCase().includes(query)) return false
      return true
    })
    if (sort === 'oldest') filtered.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    else if (sort === 'issue-desc') filtered.sort((a, b) => String(b.issueDate).localeCompare(String(a.issueDate)))
    else if (sort === 'issue-asc') filtered.sort((a, b) => String(a.issueDate).localeCompare(String(b.issueDate)))
    else if (sort === 'expiry-asc') filtered.sort((a, b) => String(a.expiryDate || '9999-12-31').localeCompare(String(b.expiryDate || '9999-12-31')))
    else if (sort === 'title') filtered.sort((a, b) => a.title.localeCompare(b.title))
    else filtered.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    const today = siteDay()
    const soonEnd = siteDayPlus(60)
    return {
      documents: filtered,
      summary: {
        total: all.length, active: all.filter((doc) => doc.status === 'Active').length,
        archived: all.filter((doc) => doc.status === 'Archived').length,
        expiringSoon: all.filter((doc) => doc.expiryDate && doc.expiryDate >= today && doc.expiryDate <= soonEnd).length,
        expired: all.filter((doc) => doc.expiryDate && doc.expiryDate < today).length,
        copies: all.reduce((sum, doc) => sum + doc.attachments.length, 0),
        categories: [...new Set(all.map((doc) => doc.category))].sort(),
      },
    }
  }

  function getLegalDocument(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT * FROM legal_documents WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return null
    return toLegalDocument(row, listAttachments('legal_document', [row.id]))
  }

  function createLegalDocument(input, { projectId = defaultProjectId(), actorId = '', actorName = '' } = {}) {
    const id = randomUUID()
    const now = nowIso()
    db.prepare(`INSERT INTO legal_documents (id, project_id, title, document_number, category, party, issue_date, expiry_date, confidentiality, status, version, tags, notes, created_by, created_by_name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, projectId, clean(input.title, 200), clean(input.documentNumber, 80), clean(input.category, 80) || 'Statutory Licence', clean(input.party, 160),
        isDateOnly(input.issueDate) ? input.issueDate : '', isDateOnly(input.expiryDate) ? input.expiryDate : '',
        clean(input.confidentiality, 40) || 'Internal', input.status === 'Archived' ? 'Archived' : 'Active', clean(input.version, 24) || '1.0',
        clean(input.tags, 200), clean(input.notes, 1000), actorId, actorName, now, now)
    return getLegalDocument(id, [projectId])
  }

  function updateLegalDocument(id, patch = {}, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT * FROM legal_documents WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return null
    const next = {
      title: patch.title !== undefined ? clean(patch.title, 200) || row.title : row.title,
      documentNumber: patch.documentNumber !== undefined ? clean(patch.documentNumber, 80) : row.document_number,
      category: patch.category !== undefined ? clean(patch.category, 80) || row.category : row.category,
      party: patch.party !== undefined ? clean(patch.party, 160) : row.party,
      issueDate: patch.issueDate !== undefined ? (isDateOnly(patch.issueDate) ? patch.issueDate : '') : row.issue_date,
      expiryDate: patch.expiryDate !== undefined ? (isDateOnly(patch.expiryDate) ? patch.expiryDate : '') : row.expiry_date,
      confidentiality: patch.confidentiality !== undefined ? clean(patch.confidentiality, 40) || row.confidentiality : row.confidentiality,
      status: patch.status !== undefined ? (patch.status === 'Archived' ? 'Archived' : 'Active') : row.status,
      version: patch.version !== undefined ? clean(patch.version, 24) || row.version : row.version,
      tags: patch.tags !== undefined ? clean(patch.tags, 200) : row.tags,
      notes: patch.notes !== undefined ? clean(patch.notes, 1000) : row.notes,
    }
    db.prepare(`UPDATE legal_documents SET title = ?, document_number = ?, category = ?, party = ?, issue_date = ?, expiry_date = ?, confidentiality = ?, status = ?, version = ?, tags = ?, notes = ?, updated_at = ? WHERE id = ?`)
      .run(next.title, next.documentNumber, next.category, next.party, next.issueDate, next.expiryDate, next.confidentiality, next.status, next.version, next.tags, next.notes, nowIso(), id)
    return getLegalDocument(id, ids)
  }

  function deleteLegalDocument(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT id FROM legal_documents WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return false
    db.exec('BEGIN')
    try {
      db.prepare("DELETE FROM attachments WHERE entity_type = 'legal_document' AND entity_id = ?").run(id)
      db.prepare('DELETE FROM legal_documents WHERE id = ?').run(id)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    return true
  }

  // ---------- Induction documents (contractor uploads + screening with timestamps) ----------

  function defaultInductionRef(projectId) {
    const row = db.prepare("SELECT reference FROM records WHERE record_type = 'induction' AND project_id = ? ORDER BY CASE status WHEN 'Completed' THEN 0 WHEN 'Scheduled' THEN 1 ELSE 2 END, due_date DESC LIMIT 1").get(projectId)
    return row?.reference ?? ''
  }

  function listInductionWorkers(projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const workers = db.prepare(`${recordSelect} WHERE record_type = 'worker' AND project_id IN (${inClause(ids)}) ORDER BY name ASC`).all(...ids).map(toRecord)
    const refCache = new Map()
    return workers.map((worker) => {
      if (!refCache.has(worker.projectId)) refCache.set(worker.projectId, defaultInductionRef(worker.projectId))
      const inductionMeta = worker.meta?.induction && typeof worker.meta.induction === 'object' ? worker.meta.induction : {}
      return {
        id: worker.id, code: worker.code, name: worker.name, contractor: worker.owner ?? '', trade: worker.trade ?? '',
        status: worker.status, projectId: worker.projectId, joinedOn: worker.date,
        inductionRef: String(inductionMeta.batch ?? inductionMeta.reference ?? inductionMeta.batchCode ?? '') || refCache.get(worker.projectId) || '',
      }
    })
  }

  function listInductionDocuments(projectIds = ALL_PROJECT_IDS, { workerId, status, q, documentType, sort = 'newest' } = {}) {
    const ids = scopeOf(projectIds)
    const rows = db.prepare(`SELECT * FROM induction_documents WHERE project_id IN (${inClause(ids)})`).all(...ids)
    const attachmentsByDoc = new Map()
    for (const attachment of listAttachments('induction_document', rows.map((row) => row.id))) {
      const list = attachmentsByDoc.get(attachment.entityId) ?? []
      list.push(attachment)
      attachmentsByDoc.set(attachment.entityId, list)
    }
    const all = rows.map((row) => ({
      id: row.id, projectId: row.project_id, workerId: row.worker_id, workerCode: row.worker_code ?? '', workerName: row.worker_name ?? '',
      contractor: row.contractor ?? '', inductionRef: row.induction_ref ?? '', documentType: row.document_type, title: row.title,
      notes: row.notes ?? '', reviewStatus: row.review_status, reviewedBy: row.reviewed_by ?? '', reviewedByName: row.reviewed_by_name ?? '',
      reviewedAt: row.reviewed_at ?? null, reviewNotes: row.review_notes ?? '', uploadedBy: row.uploaded_by ?? '',
      uploaderName: row.uploader_name ?? '', uploaderRole: row.uploader_role ?? '', createdAt: row.created_at, updatedAt: row.updated_at,
      attachments: attachmentsByDoc.get(row.id) ?? [],
    }))
    const query = String(q ?? '').trim().toLowerCase()
    const filtered = all.filter((doc) => {
      if (workerId && doc.workerId !== workerId) return false
      if (status && doc.reviewStatus !== status) return false
      if (documentType && doc.documentType !== documentType) return false
      if (query && !`${doc.title} ${doc.workerName} ${doc.workerCode} ${doc.contractor} ${doc.documentType} ${doc.inductionRef} ${doc.uploaderName}`.toLowerCase().includes(query)) return false
      return true
    })
    if (sort === 'oldest') filtered.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    else if (sort === 'worker') filtered.sort((a, b) => a.workerName.localeCompare(b.workerName) || String(b.createdAt).localeCompare(String(a.createdAt)))
    else if (sort === 'status') filtered.sort((a, b) => a.reviewStatus.localeCompare(b.reviewStatus) || String(b.createdAt).localeCompare(String(a.createdAt)))
    else filtered.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    return {
      documents: filtered,
      summary: {
        total: all.length, pending: all.filter((doc) => doc.reviewStatus === 'Pending review').length,
        verified: all.filter((doc) => doc.reviewStatus === 'Verified').length, rejected: all.filter((doc) => doc.reviewStatus === 'Rejected').length,
      },
    }
  }

  function getInductionDocument(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT * FROM induction_documents WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return null
    const { documents } = listInductionDocuments(ids, {})
    return documents.find((doc) => doc.id === row.id) ?? null
  }

  function createInductionDocument(input, attachment, context = {}) {
    const projectIds = scopeOf(context.projectIds)
    const workerRow = db.prepare(`${recordSelect} WHERE id = ? AND record_type = 'worker' AND project_id IN (${inClause(projectIds)})`).get(input.workerId, ...projectIds)
    if (!workerRow) return { error: 'Worker not found in the selected project scope.', status: 404 }
    const worker = toRecord(workerRow)
    const id = randomUUID()
    const now = nowIso()
    const inductionRef = clean(input.inductionRef, 60) || defaultInductionRef(worker.projectId)
    db.exec('BEGIN')
    try {
      db.prepare(`INSERT INTO induction_documents (id, project_id, worker_id, worker_code, worker_name, contractor, induction_ref, document_type, title, notes, review_status, uploaded_by, uploader_name, uploader_role, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending review', ?, ?, ?, ?, ?)`)
        .run(id, worker.projectId, worker.id, worker.code, worker.name, worker.owner ?? '', inductionRef, clean(input.documentType, 80) || 'Other',
          clean(input.title, 160) || `${clean(input.documentType, 80) || 'Induction'} — ${worker.name}`, clean(input.notes, 600),
          context.actorId ?? '', context.name ?? '', context.actorRole ?? context.role ?? '', now, now)
      insertAttachment({
        id: attachment.id, projectId: worker.projectId, entityType: 'induction_document', entityId: id, fileName: attachment.fileName,
        mimeType: attachment.mimeType, sizeBytes: attachment.sizeBytes, data: attachment.data, label: clean(attachment.label, 120) || clean(input.documentType, 80) || 'Induction document',
        storageDriver: attachment.storageDriver, storageKey: attachment.storageKey,
      }, context)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    return { document: getInductionDocument(id, [worker.projectId]) }
  }

  function reviewInductionDocument(id, { decision, notes = '' }, context = {}) {
    const projectIds = scopeOf(context.projectIds)
    const row = db.prepare(`SELECT * FROM induction_documents WHERE id = ? AND project_id IN (${inClause(projectIds)})`).get(id, ...projectIds)
    if (!row) return { error: 'Induction document not found in the selected project scope.', status: 404 }
    const decisionValue = decision === 'Verified' || decision === 'Rejected' ? decision : 'Pending review'
    const cleanNotes = clean(notes, 600)
    if (decisionValue === 'Rejected' && cleanNotes.length < 3) return { error: 'Add a short reason when rejecting an induction document.', status: 400 }
    const now = nowIso()
    if (decisionValue === 'Pending review') {
      db.prepare("UPDATE induction_documents SET review_status = 'Pending review', reviewed_by = '', reviewed_by_name = '', reviewed_at = NULL, review_notes = '', updated_at = ? WHERE id = ?").run(now, id)
    } else {
      db.prepare('UPDATE induction_documents SET review_status = ?, reviewed_by = ?, reviewed_by_name = ?, reviewed_at = ?, review_notes = ?, updated_at = ? WHERE id = ?')
        .run(decisionValue, context.actorId ?? '', context.name ?? '', now, cleanNotes, now, id)
    }
    return { document: getInductionDocument(id, projectIds) }
  }

  function deleteInductionDocument(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT id FROM induction_documents WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return false
    db.exec('BEGIN')
    try {
      db.prepare("DELETE FROM attachments WHERE entity_type = 'induction_document' AND entity_id = ?").run(id)
      db.prepare('DELETE FROM induction_documents WHERE id = ?').run(id)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    return true
  }

  // ---------- Downloads library uploads (extra documents stored under each Downloads section) ----------

  const toDownloadDocument = (row, attachment) => ({
    id: row.id, projectId: row.project_id, sectionId: row.section_id, title: row.title, description: row.description ?? '',
    fileName: attachment?.fileName ?? '', mimeType: attachment?.mimeType ?? 'application/octet-stream',
    sizeBytes: attachment?.sizeBytes ?? 0, uploadedBy: row.uploaded_by ?? '', uploaderName: row.uploader_name ?? '',
    uploaderRole: row.uploader_role ?? '', createdAt: row.created_at,
  })

  function listDownloadDocuments(projectIds = ALL_PROJECT_IDS, { sectionId } = {}) {
    const ids = scopeOf(projectIds)
    if (!ids.length) return []
    const params = [...ids]
    let where = `project_id IN (${inClause(ids)})`
    if (sectionId) { where += ' AND section_id = ?'; params.push(sectionId) }
    const rows = db.prepare(`SELECT * FROM download_documents WHERE ${where} ORDER BY created_at DESC, rowid DESC`).all(...params)
    const attachmentsByDoc = new Map(listAttachments('download_document', rows.map((row) => row.id)).map((attachment) => [attachment.entityId, attachment]))
    return rows.map((row) => toDownloadDocument(row, attachmentsByDoc.get(row.id) ?? null))
  }

  function getDownloadDocument(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT * FROM download_documents WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return null
    const attachment = listAttachments('download_document', [row.id])[0] ?? null
    return toDownloadDocument(row, attachment)
  }

  /** Full stored attachment (bytes or cloud reference) for an uploaded Downloads document. */
  function getDownloadDocumentAttachment(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT attachment_id FROM download_documents WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return null
    return getAttachment(row.attachment_id, projectIds)
  }

  /** Cached readable text for one uploaded Downloads document (extracted: false means not read yet). */
  function getDownloadDocumentExtraction(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT extracted_text, extracted_format, extracted_note FROM download_documents WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return null
    return {
      extracted: row.extracted_text !== null && row.extracted_text !== undefined,
      text: row.extracted_text ?? '', format: row.extracted_format ?? '', note: row.extracted_note ?? '',
    }
  }

  function saveDownloadDocumentExtraction(id, extraction = {}, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const text = typeof extraction.text === 'string' ? extraction.text : ''
    const format = clean(extraction.format, 40)
    const note = clean(extraction.note, 500)
    return db.prepare(`UPDATE download_documents SET extracted_text = ?, extracted_format = ?, extracted_note = ? WHERE id = ? AND project_id IN (${inClause(ids)})`)
      .run(text.slice(0, 200_000), format, note, id, ...ids).changes > 0
  }

  function createDownloadDocument(input, attachment, context = {}) {
    const id = randomUUID()
    const attachmentId = attachment.id || randomUUID()
    const title = clean(input.title, 160) || clean(attachment.fileName, 160) || 'Document'
    const extraction = input.extraction && typeof input.extraction === 'object' ? input.extraction : null
    db.exec('BEGIN')
    try {
      insertAttachment({
        id: attachmentId, projectId: input.projectId, entityType: 'download_document', entityId: id,
        fileName: attachment.fileName, mimeType: attachment.mimeType, sizeBytes: attachment.sizeBytes, data: attachment.data,
        label: title, storageDriver: attachment.storageDriver, storageKey: attachment.storageKey,
      }, context)
      db.prepare(`INSERT INTO download_documents (id, project_id, section_id, title, description, attachment_id, extracted_text, extracted_format, extracted_note, uploaded_by, uploader_name, uploader_role, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, input.projectId, clean(input.sectionId, 40), title, clean(input.description, 1000), attachmentId,
          extraction ? String(extraction.text ?? '').slice(0, 200_000) : null, clean(extraction?.format, 40), clean(extraction?.note, 500),
          context.actorId ?? '', context.name ?? '', context.actorRole ?? context.role ?? '', nowIso())
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    return getDownloadDocument(id, [input.projectId])
  }

  function deleteDownloadDocument(id, projectIds = ALL_PROJECT_IDS) {
    const ids = scopeOf(projectIds)
    const row = db.prepare(`SELECT id FROM download_documents WHERE id = ? AND project_id IN (${inClause(ids)})`).get(id, ...ids)
    if (!row) return false
    db.exec('BEGIN')
    try {
      db.prepare("DELETE FROM attachments WHERE entity_type = 'download_document' AND entity_id = ?").run(row.id)
      db.prepare('DELETE FROM download_documents WHERE id = ?').run(row.id)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    return true
  }

  // Worker photos and QR ID cards (server/id-cards.mjs).
  const idCards = createIdCardStore(db)

  // "Today", overdue and new reference years follow the organization's time zone (India unless Settings say otherwise).
  setSiteTimeZone(idCards.orgProfile().timezone || DEFAULT_TIME_ZONE)

  function getStats() {
    const count = (table) => db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count
    return {
      projects: count('projects'), records: count('records'), workflowEvents: count('workflow_events'),
      gateEvents: count('gate_events'), conversations: count('conversations'), notifications: count('notifications'),
      whatsappMessages: count('whatsapp_messages'), users: count('users'), activity: count('activity_log'),
    }
  }

  // Permit to Work documents: checklist, e-signatures and the permit lifecycle (server/permit-document.mjs).
  const permits = createPermitStore(db, { getRecord, getProject, getSettings, getWorkflowHistory, logActivity })

  return {
    permits,
    close: () => db.close(), createRecord, canPerformWorkflowAction, getDashboard, getGateData, getGateScan, gateAction, gateScanLog,
    listSecurityGates, getSecurityGate, createSecurityGate, updateSecurityGate, evaluateGateGeo,
    getShiftConfig, setShiftConfig, resolveShiftWindow, shiftWindowForDate, listShiftAssignments, getShiftAssignment, createShiftAssignment, deleteShiftAssignment, resolveWorkerShift, getAttendance,
    getRecord, getWorkflowHistory, getWorkflowStepDetails, listRecords, listProjects, getProject, transitionRecord, updateRecord, listAuditEvents,
    listConversations, getConversation, createConversation, addMessage, deleteConversation,
    listNotifications, markNotificationRead, markAllNotificationsRead, getSettings, setSetting, getStats,
    hasWhatsAppMessage, logWhatsAppMessage, listWhatsAppMessages, countWhatsAppOutbound, setWhatsAppMessageProject,
    listUsers, getUser, getUserByUsername, getUserByPhone, createUser, updateUser, authenticate,
    createSession, getSessionUser, deleteSession, logActivity, listActivity, getWhatsAppSession, setWhatsAppSession,
    setWhatsAppPending, addWhatsAppTurn, listWhatsAppTurns, clearWhatsAppTurns,
    listStaff, getStaff, createStaff, updateStaff, recordStaffMovement, deleteStaff,
    listSecurityTeam, getSecurityMember, createSecurityTeamMember, updateSecurityTeamMember, deleteSecurityTeamMember,
    listIdCardControl, setIdCardControl, idCards,
    listLegalDocuments, getLegalDocument, createLegalDocument, updateLegalDocument, deleteLegalDocument,
    listAttachments, getAttachment, insertAttachment, deleteAttachment, copyAttachment, listAttachmentStorage,
    listSqliteAttachments, markAttachmentMoved, getAttachmentStorageStats, backupTo, totalChanges,
    listInductionDocuments, getInductionDocument, listInductionWorkers, createInductionDocument, reviewInductionDocument, deleteInductionDocument,
    listDownloadDocuments, getDownloadDocument, getDownloadDocumentAttachment, getDownloadDocumentExtraction, saveDownloadDocumentExtraction, createDownloadDocument, deleteDownloadDocument,
    INDUCTION_DOCUMENT_TYPES,
    listMonthlyReports, getWorkspaceInfo, workspaceResult,
    ...accounts,
    sampleGateLocations: siteLayout.gateLocations, sampleZones: siteLayout.zones,
    sampleEmergencyPoints: siteLayout.emergencyPoints, sampleFireEquipment: siteLayout.fireEquipment,
  }
}
