# SENTRAVA — Safety Intelligence Platform

**YOUR SITE. YOUR TEAM. YOUR INTELLIGENCE.**

SENTRAVA is a premium construction safety, security and workforce operations workspace built with React, TypeScript, Tailwind CSS and a local Node.js + SQLite API. Every dashboard figure, table row, chart, notification, audit entry, gate movement and AI answer is read from the local database — there are no static mock charts or placeholder buttons.

Founder & brand: **Logesh Kannan** · *ONE PLATFORM. EVERY RISK. ZERO COMPROMISE.*

---

## Quick start

Requires **Node.js 24 or newer** (the API uses the built-in `node:sqlite` module).

```powershell
npm install
npm run dev:full
```

`dev:full` starts the local API (default `http://127.0.0.1:3001`) and the Vite frontend together. Open the URL Vite prints (default `http://127.0.0.1:5173`). The frontend proxies `/api` to the API.

On first run the API creates the local SQLite database at `data/sentrava.sqlite` and seeds a clearly labelled **sample dataset** (three projects, workers, permits, observations, incidents, gate movements, notifications and more). This is local demonstration data, not a connection to a real organization or live site.

To start the frontend and API separately:

```powershell
npm run dev:api
npm run dev
```

### Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev:full` | Start the local API and Vite frontend together |
| `npm run dev:api` | Start only the SQLite API (`server/index.mjs`) |
| `npm run dev` | Start only the Vite frontend |
| `npm run build` | Type-check (`tsc -b`) and build the production bundle to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm start` | Serve the built app (`dist/`) and the API from one Node.js server, the way the hosted site runs. Run `npm run build` first. |
| `npm run lint` | Run oxlint |
| `npm run test:api` | Run the store, HTTP API, cloud storage and backup test suites (`node --test`) |
| `npm run backup:db` | Create a consistent SQLite snapshot in `data/backups/` and, when cloud storage is configured, upload it to `<prefix>/backups/` (`-- --local-only`, `-- --keep 14`, `-- --db path`) |
| `npm run restore:db -- <file> [--yes]` | Validate a backup file and (with `--yes`, API stopped) restore it; `--from-cloud <backup-file-name>` downloads it from the bucket first |
| `npm run storage:migrate` | Move existing SQLite-stored document copies and induction files to the configured cloud bucket (`-- --dry-run`, `-- --db path`) |

### Configuration

The API development commands (`npm run dev:api` and `npm run dev:full`) load environment variables from the project-root `.env` file when it exists. That file is Git-ignored; enter local secrets there and never commit or share it. Leave a channel's variables blank when it is not configured, and restart the API after changing it.

| Variable | Default | Purpose |
| --- | --- | --- |
| `SENTRAVA_DB_PATH` | `data/sentrava.sqlite` | Path to the SQLite database file. Point this elsewhere to keep the starter database untouched. |
| `API_PORT` | `3001` | Port for the local API server |
| `PORT` | — | Used by `npm start` when `API_PORT` is not set. Hosts such as Render set it for you. |
| `HOST` | `127.0.0.1` | Network interface the API listens on. Hosts such as Render need `0.0.0.0`. |
| `SENTRAVA_SERVE_APP` | `false` | Set `true` to serve the built app from `dist/` (same as `npm start`, which passes `--serve-app`). |
| `API_PROXY_TARGET` | `http://127.0.0.1:3001` | Where the Vite dev server proxies `/api` requests |
| `VITE_API_BASE_URL` | `/api` | API base URL baked into a frontend build |
| `VITE_BIGGIE_MODEL_URL` | — | Optional build-time URL of a supplied Biggie GLB/GLTF model. When set, the 3D companion loads that model and maps clips by name (`idle`, `blink`, `wave`, `walk`, `talk`, `listen`, `think`, `celebrate`; missing moods fall back to `idle`). When unset, or if loading fails, the live procedural Three.js Biggie renders instead. |
| `SENTRAVA_DEV_ROLE` | `org_admin` | Development fallback role used when no session is present and auth is not required: `org_admin`, `project_admin`, `safety_manager`, `safety_officer`, `workforce_admin`, `engineering_manager`, `quality_manager`, `procurement_manager`, `supervisor`, `gate_operator` or `worker` |
| `SENTRAVA_DEV_PROJECTS` | `*` | Comma-separated project IDs the development fallback may access (`*` = all sample projects) |
| `SENTRAVA_DEV_ACTOR_ID` | `local-developer` | Actor id for the development fallback on workflow transitions (used for approval separation) |
| `SENTRAVA_AUTH_REQUIRED` | `false` | Set `true` to require a signed-in session on every API route. When `false` (default), requests without a session use the `SENTRAVA_DEV_*` fallback so local tools and tests keep working. |
| `SENTRAVA_SHOW_DEMO_CREDENTIALS` | unset | Controls the `GET /api/auth/demo-accounts` endpoint. When unset, the endpoint reports demo accounts while auth is not required or `SENTRAVA_DEMO_SIGN_IN` is on, except when a workspace file is loaded (a real site never lists them); set `true` to always report them (for local demos/tests) or `false` to hide them everywhere. |
| `SENTRAVA_DEMO_SIGN_IN` | `false` | Set `true` on a public demo (the hosted site does) to list the demo accounts on the sign-in page, so visitors can pick one. Otherwise the sign-in page is manual username/password only. |
| `SENTRAVA_SESSION_HOURS` | `12` | Session lifetime in hours (tokens are stored hashed, sent as an HttpOnly cookie and/or `Authorization: Bearer`). |
| `SENTRAVA_DEMO_PASSWORD` | `Sentrava@2026` | Password for the seeded demo accounts. Change it before sharing a database. |
| `SMTP_HOST` | — | Mail server for sign-in emails (forgot-password codes, email checks, access codes). For free Gmail use `smtp.gmail.com`. When unset, emails are not sent: each one is saved as a text file in the outbox folder instead, and the sign-in page tells people to ask their administrator. |
| `SMTP_PORT` | `465` | Mail server port (`465` for Gmail with SSL, `587` for STARTTLS servers). |
| `SMTP_SECURE` | `true` on port 465 | Set `false` for a STARTTLS server on port 587. |
| `SMTP_USER` | — | Mail account user name (for Gmail, the full Gmail address). |
| `SMTP_PASS` | — | Mail account password. For Gmail this must be a 16-character **app password** (Google Account → Security → 2-Step Verification → App passwords), not the normal password; spaces are ignored. |
| `MAIL_FROM` | `SENTRAVA <SMTP_USER>` | Sender shown on emails, e.g. `SENTRAVA Safety <safety.site@gmail.com>`. |
| `SENTRAVA_OUTBOX_DIR` | `data/outbox` | Folder where emails are saved when SMTP is not set up (or a send fails). Git-ignored; it holds sign-in codes, so keep it private. |
| `SENTRAVA_TRUST_PROXY` | `false` | Set `true` behind a reverse proxy (Render does this) so sign-in rate limits use the visitor's address from `X-Forwarded-For` instead of the proxy's. |
| `DEEPSEEK_API_KEY` | — | DeepSeek API key, read **only on the server** for Biggie's secure proxy. Never put it in frontend code or any `VITE_*` variable. When unset, Biggie uses the local deterministic engine and `/api/ai/status` reports `provider: "local"`. |
| `DEEPSEEK_MODEL` | `deepseek-flash` | DeepSeek model used by the server proxy (for example `deepseek-flash`, or `deepseek-v4-pro`). |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | DeepSeek API base URL used by the server proxy (override for a local mock in tests). |
| `WHATSAPP_ACCESS_TOKEN` | — | Meta WhatsApp Business Cloud API access token. Required before any outbound message can be sent. |
| `WHATSAPP_PHONE_NUMBER_ID` | — | WhatsApp Business phone number id used for outbound messages. |
| `WHATSAPP_VERIFY_TOKEN` | — | Verify token for the `GET /api/whatsapp/webhook` subscription handshake. |
| `WHATSAPP_APP_SECRET` | — | Meta app secret used to verify `X-Hub-Signature-256` on inbound webhooks. |
| `WHATSAPP_AUTHORIZED_USERS` | — | Optional JSON object mapping authorized sender phone numbers to their identity and permissions, e.g. `{"+919876543210": {"name": "David Raj", "role": "safety_manager", "projects": ["PR-2026-001"], "actorId": "whatsapp:david"}}`. Unknown senders are rejected; the role and project scope given here are enforced on every question and submission. |
| `WHATSAPP_GRAPH_VERSION` | `v21.0` | Meta Graph API version for the Cloud API. |
| `WHATSAPP_API_BASE_URL` | `https://graph.facebook.com` | Override the Graph API base URL (for example a local mock in tests). |
| `OLLAMA_MODEL` | — | Local, free model for the WhatsApp AI agent, served by [Ollama](https://ollama.com) (for example `qwen3:4b-instruct`; pull it first with `ollama pull`). When neither this nor `DEEPSEEK_API_KEY` is set, WhatsApp uses the rule-based replies. |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | Ollama server address. |
| `OLLAMA_NUM_CTX` | `4096` | Context window requested from Ollama for each agent call. 4096 keeps a 4B model mostly on a 4 GB GPU; raise it on machines with more memory. |
| `AGENT_PROVIDER` | — | Which configured model the WhatsApp agent tries first: `deepseek` (default when a key is set) or `ollama`. The other one is the fallback. |
| `AGENT_TIMEOUT_MS` | `120000` | Time budget for one agent reply (all model and tool calls). When it runs out the sender gets the rule-based reply instead. |
| `WHATSAPP_AGENT` | on | Set `off` to keep the rule-based WhatsApp replies even when a model is configured. |
| `WHATSAPP_WEBHOOK_PORT` | — | Starts a second listener that serves **only** `/api/whatsapp/webhook` (for example `3002`). Point a public tunnel at this port so the rest of the API stays private. |
| `WHATSAPP_TUNNEL` | — | Set `cloudflared` and `npm run dev:full` opens a free Cloudflare quick tunnel to `WHATSAPP_WEBHOOK_PORT`, prints the public callback URL (also shown in the WhatsApp Centre) and gives it to Meta automatically. The URL changes on every restart; a stopped or unreachable tunnel is replaced by itself. |
| `WHATSAPP_AUTO_WEBHOOK` | on | With the tunnel running, SENTRAVA sets Meta's phone-number webhook override to the current URL on every start (needs `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`). Set `off` to manage the callback URL by hand. |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | — | Optional, recommended: the WhatsApp Business Account ID from Meta → WhatsApp → API Setup. When set, SENTRAVA also makes sure the app is subscribed to that account's webhooks, which the automatic URL update relies on. |
| `CLOUDFLARED_PATH` | — | Full path to `cloudflared.exe` if it is not on `PATH` or in `%LOCALAPPDATA%\Programs\cloudflared`. |
| `SENTRAVA_STORAGE_DRIVER` | `sqlite` | Where uploaded document copies and induction files are stored. `sqlite` (default) keeps them as BLOBs in the database; `s3` / `r2` store new uploads in an S3-compatible bucket. Set to `s3`/`r2` only with the `SENTRAVA_S3_*` variables below, otherwise the API refuses to start with a clear error. |
| `SENTRAVA_S3_ENDPOINT` | — | S3-compatible endpoint, e.g. `https://<account-id>.r2.cloudflarestorage.com` (Cloudflare R2), `https://s3.us-west-004.backblazeb2.com` (Backblaze B2) or `https://<project>.supabase.co/storage/v1/s3` (Supabase Storage). |
| `SENTRAVA_S3_REGION` | `auto` | Signing region. Use `auto` for R2, or the bucket's region for B2 / Supabase / AWS S3. |
| `SENTRAVA_S3_BUCKET` | — | Bucket that holds document copies and backups. |
| `SENTRAVA_S3_ACCESS_KEY_ID` | — | Bucket API access key (server-side only). |
| `SENTRAVA_S3_SECRET_ACCESS_KEY` | — | Bucket API secret (server-side only; never sent to the browser). |
| `SENTRAVA_S3_PREFIX` | `sentrava` | Key prefix inside the bucket: `<prefix>/attachments/...` for documents and `<prefix>/backups/...` for SQLite snapshots. |
| `SENTRAVA_S3_FORCE_PATH_STYLE` | `true` | Path-style URLs (`endpoint/bucket/key`). Set `false` for virtual-host buckets (`bucket.endpoint/key`). |
| `SENTRAVA_S3_TIMEOUT_MS` | `30000` | Timeout for each cloud storage request. |
| `SENTRAVA_BACKUP_DIR` | `data/backups` | Local folder for database snapshots (kept alongside the cloud copy). |

`.env.example` lists every variable with safe placeholder values; copy it to `.env` and fill in what you need.

Without a session and with auth required, `/api/context` and every operational route return `401`. Sessions are stored in SQLite (`sessions` table) and every web/WhatsApp action is recorded against the signed-in user in the audit trail.

### Demo accounts

Seeded on first run (password `Sentrava@2026` unless `SENTRAVA_DEMO_PASSWORD` is set):

| Username | Person | Role | Department | Project scope |
| --- | --- | --- | --- | --- |
| `admin` | Logesh Kannan | Organization Admin | Administration | All projects |
| `safety.manager` | David Raj | Safety Manager | Safety | `PR-2026-001`, `PR-2026-014` |
| `safety.officer` | Meera S. | Safety Officer | Safety | `PR-2026-001` |
| `hr.manager` | Kavya M. | Workforce / HR Admin | HR | `PR-2026-001`, `PR-2026-014`, `PR-2026-021` |
| `engineering.manager` | Anand R. | Engineering Manager | Engineering + MEP | `PR-2026-001`, `PR-2026-014` |
| `quality.manager` | Priya N. | Quality Manager | Quality | All projects |
| `security.officer` | Senthil V. | Gate Operator | Security | `PR-2026-001` |
| `procurement.manager` | Vishal Steel | Procurement Manager | Procurement | All projects |
| `contractor` | Rajesh Kumar | Contractor | Operations | `PR-2026-001`, `PR-2026-014` |

### Your own projects and monthly safety reports

To run SENTRAVA for your own site instead of the sample projects, put a workspace file at `data/workspace.json` (or point `SENTRAVA_WORKSPACE_FILE` at one). The file is git-ignored, so company data never reaches GitHub.

On the next start the server:

1. Saves a copy of the database to `data/backups/before-workspace-…sqlite` (`SENTRAVA_BACKUP_DIR` changes the folder).
2. Removes every project that is not in the file, with all of its records, chats, staff and gate history.
3. Adds the file's projects and monthly reports, and moves user accounts that only had removed projects onto the new ones.

After that the sample data never comes back. Edit the file and restart to change a project or add a month: only the reports are replaced, and live records are kept. With one project there is no portfolio view: the dashboard leads with the latest monthly report, and **Overview → Monthly Safety Report** shows the whole report. Biggie and the WhatsApp agent answer from it too. `SENTRAVA_WORKSPACE_FILE=none` ignores the file (the tests use this).

A minimal file (every report field is optional; a missing figure is left out, never shown as 0):

```json
{
  "format": "sentrava-workspace/1",
  "id": "harbour-point",
  "name": "Harbour Point",
  "settings": { "orgName": "Harbour Builders", "orgShort": "HB" },
  "projects": [{
    "id": "HB-PIER", "code": "HB-PIER", "name": "Harbour Point Pier", "client": "Harbour Builders", "location": "Pier Road",
    "monthlyReports": [{
      "month": "2026-03", "title": "Monthly Safety Report – March 2026",
      "data": {
        "averageManpower": 140, "daysWorked": 26,
        "statistics": { "safeManHours": { "month": 32760, "cumulative": 189000 }, "firstAid": { "month": 2, "cumulative": 9 } },
        "manpowerTrend": [{ "month": "2026-02", "averageManpower": 150 }, { "month": "2026-03", "averageManpower": 140 }],
        "observations": { "month": { "total": 200, "closed": 180, "open": 20 } }
      }
    }]
  }]
}
```

The full list of report fields is the `MonthlyReportData` type in [src/lib/types.ts](src/lib/types.ts).

## Host it online for free

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/logeshkannan-j/sentrava)

SENTRAVA can run as a single Node.js web service: `npm start` serves the built app and the API from the same address. The repository includes a [`render.yaml`](render.yaml) Blueprint for Render's free plan:

1. Click **Deploy to Render** above and sign in to Render (a GitHub login works).
2. Review the `sentrava-safety` web service it lists and approve the deploy. The first build takes a few minutes.
3. Open the address Render shows, normally `https://sentrava-safety.onrender.com`. The sign-in page lists the demo accounts.

What to expect on the free plan:

- It sleeps after 15 minutes without visitors, and the next visit wakes it in about a minute.
- Its disk is temporary, so the sample data is created again after every sleep, restart or redeploy. Use it as a demo, not for real records.
- A service made from the public repository link does not redeploy when you push: click **Manual Deploy → Deploy latest commit** in the Render dashboard, or connect GitHub as below so every push to `main` redeploys it.
- Biggie answers with the built-in engine; add `DEEPSEEK_API_KEY` in the Render dashboard to use DeepSeek. The local Ollama model and the WhatsApp agent stay on your own computer.

To redeploy on every push, connect GitHub to Render once:

1. In Render, open **Account Settings**. Under **Account Security → Git Deployment Credentials**, click **Add credential**, choose **GitHub** and approve it. When GitHub asks which repositories the Render app may use, include this one.
2. Open the `sentrava-safety` service and go to **Settings**. Under **Build → Source**, click **Edit**, choose this GitHub repository and the `main` branch, keep the build and start commands, and save. Render then deploys the latest commit.
3. In the same settings, check that **Auto-Deploy** is **On Commit**.

To run the same build on your computer, run `npm run build`, then `npm start`, and open `http://127.0.0.1:3001`. Stop `npm run dev:full` first, because it uses the same port.

---

## What is included

### Brand and design system

- Original SENTRAVA shield mark, wordmark, loading screen, favicon and app icons in `public/` and `src/components/brand/`.
- Light (default) and dark themes plus a system option, driven by CSS tokens in `src/index.css` and persisted in `localStorage`. The pastel palette is Powder Blue `#8DB9F0`, Soft Lavender White `#E9E8F8` and Warm Sunset Peach `#F5B69E`.
- Pastel surfaces with explicit semantic tokens (success, warning, critical, info, violet) and icons/labels alongside colour so status is never colour-only. The uploaded SENTRAVA logo mark is extracted to transparent PNGs in `public/brand/` (`sentrava-mark.png`, `sentrava-mark-192.png`) and animated in the loader/header.
- Typography: Space Grotesk (display), Manrope (body) and JetBrains Mono (codes and figures), bundled locally through `@fontsource-variable`.
- Reusable primitives under `src/components/ui/`: buttons, badges, cards, KPI cards, dialogs, sheets, menus, tabs, toasts, tooltips, switches, a generic `DataTable`, chart kit and QR renderer.

### Application shell

- Multi-department navigation across 9 groups (Overview, Project Operations, Safety Management, Security & Access, Workforce, Intelligence, Communication, Administration, Downloads) in a collapsible sidebar with favourites and recently visited shortcuts; the sidebar uses a navy-to-powder-blue/peach brand gradient in both themes. Destinations are filtered by role and project scope, so restricted users never see links that would dead-end or return 403.
- Top command bar: universal search with live API results, command palette (`Ctrl/⌘ + K`), organization / project switcher, date-range selector, notifications sheet, theme toggle, AI launcher, quick-create menu (ranked by the registers your role can create), help and profile/account menu.
- Hash-based routing (`#dashboard`, `#permits`, `#ai`, …) with the last page remembered; mobile bottom navigation, drawer sidebar and responsive layouts down to 390 px.
- Session sign-in (`/api/auth/login`, HttpOnly `sentrava_session` cookie or `Authorization: Bearer`) with manual username/password entry only — the login page shows no demo-account quick-login cards — plus sign-out and an honest local-development fallback when `SENTRAVA_AUTH_REQUIRED` is not enabled. A workspace lock screen is also available from the account menu as a local privacy overlay.

### Dashboards and intelligence

- **Global Dashboard** — 8 live KPI cards (safety compliance, workforce inside, active permits, open observations, open NCRs, incidents, inspection completion, pending approvals), 7 analytics views, operational lists and a customizable widget grid (show/hide, reorder, resize and save named layouts to the local browser).
- **Command Centre, Project Overview & Site Map** — interactive zone map with permits, observations, incidents, emergency assembly points and exits for the active project.
- **Analytics & Predictive Risk** — live charts and a leading-indicator risk model derived from the project's records.
- **Biggie Workspace** — grounded chat over the active project's live records with source chips, suggested actions and report previews; previous conversations and saved prompts persisted by the API; provider status from `GET /api/ai/status` (DeepSeek Flash via the secure server proxy when `DEEPSEEK_API_KEY` is set, otherwise the local deterministic engine); optional voice input/output (Web Speech API where available) and file/image attachment analysis; English, Tamil and Tanglish replies.
- **Biggie 3D companion (Three.js)** — Biggie is a real-time WebGL robot rendered with Three.js (`src/components/ai/Biggie3D.tsx`), not a 2D icon, built procedurally to the proportions of the SENTRAVA reference art: a chibi safety robot whose head and hard hat make up nearly half his height. Glossy yellow hard hat printed with the black SENTRAVA mark, rounded white head with a wrap-around black glass visor, blue neon ring eyes and a pink smile drawn live behind the visor, large black headphones with glowing yellow rings, a hi-vis V-neck vest with black binding, reflective bands, a zip and the SENTRAVA chest print, yellow cape, black sleeves, white gauntlets and big white gloves, a SENTRAVA tablet in his hand, short white armoured legs with glowing trim, chunky white safety boots, and a black display platform ringed in yellow light (on the Biggie page). Studio reflections (RoomEnvironment / PMREM) give the plastics and visor their gloss. One official colour scheme; there is no mood or colour picker.
  - **Face** (`biggie-face.ts`): neon ring eyes that blink, glance and follow what he looks at, a winking wave, and a pink smile that moves while he talks. The chat drives a small set of calm, professional states (`biggie-mood.ts`): listening, thinking, talking and a short salute when something is done.
  - **Corner companion** (`BiggieCompanion.tsx`): Biggie stands in the bottom corner of every page except the Biggie workspace and the lock screen (above the mobile navigation on phones). He powers up once his first frame is ready, waves, and greets you once per session with the topics he can help with (safety queries, permit status, reports & analytics, workforce info, site support). His eyes follow your cursor, and he **turns to look wherever you tap or click** on the page; keyboard focus gets a glance too. He can be dragged along the bottom of the screen, and clicking him opens the chat.
  - **Asks about the page you are on** (`biggie-tips.ts`): opening a page makes him look over at it and ask a question about it, using live numbers where they help (for example permits waiting for approval or expiring on *Permit to Work*). Tapping a named section — a dashboard card, a table, a labelled panel — gets a question about that section (at most one every 30 seconds), pointing at it with one-tap answers that open the chat. Every few minutes he may raise an insight from live project data. *Not now* closes a question, Esc works too, and *Quiet today* mutes them for 24 hours.
  - Performance and accessibility: 60 fps cap (30 fps for small bust views), capped pixel ratio, paused when hidden/offscreen/tab-hidden, no entrance animation, typewriter or section questions under `prefers-reduced-motion`, keyboard-operable, and an honest 2D badge fallback if WebGL is unavailable. A supplied official GLB/GLTF with named clips can be loaded through `VITE_BIGGIE_MODEL_URL` (load failure falls back to the procedural model and says so in the workspace). The procedural build is an original asset, not passed off as an official vendor model.
- **PPE & material requests** — the existing `purchase_request` register is presented as **PPE & Material Request** (module "PPE & Materials", prefix `PUR`, initial status `Draft`). Safety managers, safety officers and supervisors can view and raise requests (request type PPE/Material/Equipment/Consumable/Service/Other, items, size/specification, quantity, delivery location, optional budget, approver) from the dashboard, command centre, quick-create and the register workspace; restricted roles get no dead-end action.
- **Register focus for AI** — when a register workspace or a record sheet is open the assistant is focused on that register (its own fields, codes and statuses). An explicitly named register in the message ("show me open permits") overrides the focus for that answer, while follow-up questions keep the focused register. Answers are built only from records the signed-in role and project scope may view; the API rejects a focus register the role cannot see.
- **Biggie approval cards** — when asked to create a record, the assistant only proposes a draft. Nothing is saved until you confirm the card, which then creates the record through the normal validated `POST /api/records` endpoint as a Draft / Open record.
- **Reports & Exports** — five branded report templates (executive, safety performance, workforce & induction, gate & access, permit register) built from live data. Print-ready previews with a dedicated print stylesheet ("Print / Save PDF"), Excel (`.xls`) and CSV downloads, and an optional session-only evidence image. Reports only request registers the signed-in role may view: anything outside the role's scope is omitted with an honest access notice instead of a failed request.
- **Digital ID Cards** — print-ready branded worker cards with portrait, trade, project, status and QR code; only eligible/approved workers verify as valid.

### Gate control and workforce onboarding

- **Gate Control Room** — occupancy, entries/exits today, denied attempts, pending visitor approvals, workers/visitors/vehicles inside, movement register and a link to the terminal.
- **Gate Terminal** — fast scan/entry screen with QR area, manual credential entry, worker photo/ID card, induction and authorization checks, entry/exit action, clear pass/deny result and manual fallback with logged denials. All scans and actions call the API and are written to the gate register and audit log.
- **Worker Registration** — 8-step onboarding wizard (personal, contractor, government ID, document verification, eligibility, induction scheduling, induction completion, digital ID). Drafts are saved to SQLite and resumed; submitted records lock and move into verification. Identity documents and uploaded files are validated in the browser and **not** stored or uploaded.
- **Approval separation** — a user who submitted a permit or verification cannot approve it themselves; the server enforces required evidence, reasons, versions and role permissions.

### Workforce controls, legal vault and downloads

- **Staff Directory** (`#staff-directory`) — employees and contractors in one register with live IN / OUT status, timestamped check-in / check-out movements and notes, add / edit / activate / delete, and sorting / filtering by type, status, order (newest, oldest, name, code), joined date, month and year, or latest movement. All roles can browse the directory read-only for their projects; administrators and the Workforce / HR Admin add people and record movements (specific project required — portfolio scope is read-only).
- **Security Team** (`#security-team`) — roster of security officers, supervisors and guards with code (`SEC-###`), designation, gate assignment, shift, phone, ID / PSARA reference and duty status (`On duty`, `Off duty`, `On leave`). Administrators and the Safety Manager manage the roster and quick-toggle duty status; Safety Officers and gate operators have read-only access; other roles do not see the page.
- **ID Card Control** (`#id-card-control`) — worker ID card register with states `Active` (automatic clearance), `Approved` (manual), `Pending` (onboarding not complete) and `Rejected`. Administrators and the safety team (Safety Manager, Safety Officer) can approve, reject with a reason, or reset to automatic. A rejected card is enforced immediately at the Gate Terminal: scans resolve `eligible: false` with the rejection reason shown to the operator and `POST /api/gate/action` refuses entry / exit. The HR / Workforce Admin and gate operators can view the register read-only with honest read-only notes.
- **Legal Document Vault** (`#legal-documents`) — searchable register of statutory licences, labour licences, insurance policies, management-system certificates, agreements and returns with document number, category, issuing authority, issue / expiry dates, confidentiality, status (`Active` / `Archived`), version, tags and notes. Each document stores multiple attached copies (SQLite BLOB by default, or free cloud object storage when configured — up to 10 MB each, JSON base64 upload) with uploader name, role and timestamp; an existing copy can be reused on another document (`Copy from another document` / `Copy to…`) without re-uploading; copies can be previewed in a new tab (PDF / image / text) or downloaded with the session token. Expiry badges flag expired and expiring-within-60-days documents. Administrators and the safety team manage documents; only administrators and the Safety Manager may delete.
- **Induction Documents** (`#induction-documents`) — contractors and the workforce / safety team upload worker induction records (ID proof, police verification, medical fitness, safety training certificate, skill certificate, insurance / WC policy, induction acknowledgement, other) against a worker with title, induction reference, notes and file. Every upload is stamped with the uploader's name, role and time and the document timeline; HR / safety reviewers verify, reject with a required reason, reset to pending, or delete. Contractors get an honest "screening is done by HR / safety" note and cannot screen or delete.
- **Downloads** (`#downloads-*`) — add-only library of SENTRAVA safety forms in six sections (Work Permits, Site Inspection Checklists, Rapid Safety Audit Reports, Worker Fitness, Hazardous Substances (COSHH), Monthly Reporting) with title search, form-number sorting, file-type badges, exact file sizes, inline PDF preview in a new tab and direct download; see `src/lib/downloads.ts` for the catalogue and `public/downloads/` for the files.

#### Free cloud document storage and database backups

Document copies (legal vault copies + induction uploads) and SQLite database backups can live in any S3-compatible bucket with a free tier. **Cloudflare R2** is the recommended default: 10 GB storage with no egress fees. Backblaze B2, Supabase Storage (S3 endpoint) and MinIO work the same way. No new npm package or SDK is needed — the server signs requests itself (AWS Signature Version 4) and talks to the bucket with Node's built-in `fetch` and `crypto`.

1. Create a bucket in Cloudflare R2 (or your provider) and an API token with **Object Read & Write** for that bucket.
2. Add the values to `.env` (or your host's environment variables) — see `.env.example`:
   `SENTRAVA_STORAGE_DRIVER=s3`, `SENTRAVA_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, `SENTRAVA_S3_REGION=auto`, `SENTRAVA_S3_BUCKET=<bucket>`, `SENTRAVA_S3_ACCESS_KEY_ID=<key id>`, `SENTRAVA_S3_SECRET_ACCESS_KEY=<secret>`.
3. *(Optional)* Move copies that are already stored in SQLite into the bucket: `npm run storage:migrate` (use `-- --dry-run` first). Existing SQLite copies remain downloadable even if you skip this step.
4. Restart the API. `GET /api/system` reports the active driver, bucket and counts per driver, and **System Health → Storage and memory** shows *Cloud document storage*.
5. Administrators can use **System Health → Database backups → Back up to cloud** (or `npm run backup:db`) to take a consistent `VACUUM INTO` snapshot, upload it to `<prefix>/backups/`, download it again, and restore it with `npm run restore:db`. The newest 14 snapshots are kept locally and in the bucket.

How it behaves:

- **SQLite stays the default and the fallback.** With `SENTRAVA_STORAGE_DRIVER` unset/empty/`sqlite`, nothing changes: uploads are stored as SQLite BLOBs exactly as before. With `s3`/`r2`, new legal-vault copies, copies made with *Copy from another document* (each copy gets its own cloud object, so deleting one copy never removes another) and induction uploads go to the bucket; old SQLite rows stay readable. Deleting a copy, legal document or induction document also removes its cloud object(s).
- **The browser never sees storage credentials.** Uploads still arrive through the authenticated SENTRAVA API (10 MB limit), and downloads/previews are still streamed by the API after its normal role check. Bucket keys and secrets exist only in server environment variables.
- **Honest failures.** If the bucket is unreachable, rejects the credentials or times out, uploads return `502` with a clear message and leave no broken rows; a download whose cloud object has gone missing returns `502` instead of an empty file; failed backup uploads keep the local snapshot and report the upload error. An explicit `s3`/`r2` driver with missing `SENTRAVA_S3_*` variables stops the API at startup with the list of missing names.
- **Backups while hosted.** On a host with a temporary disk (like Render's free plan) the SQLite file is recreated on sleep/redeploy, so upload snapshots to the bucket (or keep running on a machine with a persistent disk) if the data matters. `POST /api/system/backup`, `GET /api/system/backups` and `GET /api/system/backups/:fileName/download` are limited to Organization / Project Administrators and recorded in the audit trail; the System Health backup controls are hidden from other roles.

### Records, governance and administration

- **76 register types across departments**, defined once in `shared/registers.json` (Safety 25, HR 8, Engineering 8, MEP 6, Quality 6, Administration 8, Security 5, Procurement 4, plus Operations 4, Intelligence 1 and Communication 1). Each register declares its own label, module, reference prefix, initial status and field list; the server validates required fields, types, dates, enums and selects per register, assigns the next reference when `code` is omitted (an explicitly empty `code` is rejected) and persists the record in SQLite.
- Every register (permits, observations, NCR/CAPA, incidents, inspections, risk assessments, JSA/HIRA, PPE, equipment, audits, lifting, scaffolding, emergency, environment, visitors, vehicles, material gate passes, access passes, inductions, training, attendance, contractors, activities, DPRs, documents, HR, engineering, MEP, quality, procurement, …) uses the same high-performance `DataTable`: search, sort, filter chips, column visibility, pagination, bulk export, row actions and responsive mobile cards. The create/edit form is generated from that register's own field definitions.
- Record detail sheet with Overview, Workflow and History tabs; workflow dialogs collect the reason/evidence the state machine requires and show only actions your role may perform. Registers without a bespoke workflow use a shared lifecycle restricted to non-worker roles.
- **Multi-department access** — roles are tied to departments (Safety, HR, Engineering + MEP, Quality, Administration, Security, Procurement) and a project scope. The token stored in SQLite only identifies the user; on every request the server resolves the user's current role, department, project scope and allowed register types from its own policy tables. Department dashboards (`GET /api/departments/summary`) show only the departments, registers and activity the user may access. Sidebar, quick-create, AI, reports and dashboards all use the same visibility rules, and destructive/administrative actions (user management, organisation settings, gate actions, WhatsApp sending) are role-gated on the server.
- **Users & activity** — user administration (create/edit, role, department, project scope, phone, password reset, activate/deactivate) is available to administrators only and audited. Sign-in, failed logins, user changes, WhatsApp outbound/inbound and denied WhatsApp actions are written to the activity log; record creation, edits and workflow transitions are written to the append-only workflow history. The Audit Logs page merges both trails, scoped to the caller's permitted projects and registers.
- **Notifications**, **Audit Logs** (workflow trail and gate register with filters and CSV export), **System Health** (runtime checks, SQLite file size, document storage driver/usage and, for administrators, cloud database backups), **Organization Settings** (persisted via `PATCH /api/settings`, admin-only editing), **Departments** directory, **Permissions** policy reference and **Users** administration.
- **Projects** portfolio with scope badges and one-click project switching.

### WhatsApp Business integration

- **Outbound notifications** use the Meta WhatsApp Business Cloud API (`POST /api/whatsapp/send`) for record share messages and alerts. Credentials are read only from environment variables; when they are missing the API reports the honest `unconfigured` status (`missing` lists the absent variables) and returns `503 WHATSAPP_NOT_CONFIGURED` instead of pretending to send. The WhatsApp Centre shows this state clearly and marks sending as read-only for roles that are not allowed to send.
- **Inbound questions and register submissions** arrive on `GET/POST /api/whatsapp/webhook`. The GET endpoint performs the Meta verify-token handshake. POST requests require `WHATSAPP_APP_SECRET` to be configured and a valid `X-Hub-Signature-256` HMAC (503 if the secret is missing, 401 if the signature is invalid), are de-duplicated by WhatsApp message id, and are matched to an authorized sender from `WHATSAPP_AUTHORIZED_USERS` (with that sender's role and project scope). Unknown or unauthorized senders are denied, logged and receive no register data.
- A sender can ask questions about the registers and project they are authorized for — answers come from the same grounded AI engine and the same authorized SQLite records as the web app, and never include data outside that sender's role, department or projects. Senders can also submit new register entries or switch project; submissions run through the same validation, permission and workflow rules and are audited.
- **AI agent on WhatsApp.** With `OLLAMA_MODEL` (free, runs on this machine) or `DEEPSEEK_API_KEY` (cloud) set, staff just talk to Biggie in English, Tamil or Tanglish — no command syntax. The model plans and calls permission-checked tools (project overview, record search, record details, register fields, project switch) and answers only from what those tools return, with a live snapshot of the active project in its instructions; a reply that mentions a record reference no tool returned, or claims to have saved something nobody confirmed, is replaced by the rule-based answer. It remembers the last 10 turns for 12 hours (`reset` clears them).
- **Fast paths for small local models.** Workflow steps named with a record code ("start work on NCR-2026-018", "complete NCR-2026-014") are matched to the record's allowed actions without calling the model at all; if the step needs a reason, Biggie asks for it and uses the next message. Problem reports ("scaffold guardrail missing at Deck 4") are turned into a draft with one schema-constrained extraction call (Ollama `format` / forced tool call), and Biggie asks only for the required fields that are still missing.
- **Actions need the sender's YES.** The agent can draft a new record or a workflow step the sender's role allows; SENTRAVA then shows a draft card built from server data and saves or applies it only when the sender replies YES (NO cancels; drafts expire after 30 minutes). The confirmation is checked by the server, not the model, and permissions and record versions are checked again at that moment. Steps that need checklist evidence stay in the app.
- **Responsive.** Meta's webhook gets its 200 immediately; replies are produced in the background, one at a time per sender, with blue ticks and a typing indicator while Biggie works. If the model is slow or down, the sender still gets the rule-based reply. The explicit `create <register>: <title> | field=value` and `project PR-2026-014` commands keep working.
- **WhatsApp Centre** page shows channel configuration state, the AI agent in use, the public callback URL while the tunnel runs, registered phone users, message log (scoped so non-admins only see their own/authorized messages), a record-share composer and role-gated sending.

#### Going live with WhatsApp (free up to 1,000 replies a month)

1. In `.env`: set `WHATSAPP_ACCESS_TOKEN` (use a **System User** token with no expiry — Meta Business Settings → Users → System users → Generate new token, with `whatsapp_business_messaging` and `whatsapp_business_management`; the token on the API Setup page expires after about 24 hours), `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN` (any random string), `WHATSAPP_APP_SECRET` (Meta app → App settings → Basic → App secret), `WHATSAPP_WEBHOOK_PORT=3002`, `WHATSAPP_TUNNEL=cloudflared` and `OLLAMA_MODEL`.
2. Authorise each sender: add their phone number (with country code) to their account in **Users & Access**, or list it in `WHATSAPP_AUTHORIZED_USERS`.
3. Run `npm run dev:full` and copy the printed `https://…trycloudflare.com/api/whatsapp/webhook` URL.
4. **First time only**, in the Meta app: WhatsApp → Configuration → Webhook → Edit, paste the URL and the verify token, then subscribe to the `messages` field.
5. From then on SENTRAVA keeps it working by itself: on every start it gives Meta the new tunnel URL (a phone-number webhook override — look for the `[meta] ✓` line), restarts the tunnel if it stops, and replaces it if the public URL stops answering. The **Free & always-on check** in the WhatsApp Centre shows whether Meta accepts the token, whether Meta delivers to this PC and how many of the month's free replies are used.

**Cost (Meta pricing since 1 October 2026):** messages your staff send are never charged. Biggie's replies inside the 24-hour window after a staff message are "service messages": each business phone number gets 1,000 delivered free per month, then Meta charges per message at its published rates. Without a payment method on the WhatsApp Business Account, Meta keeps delivering within the free 1,000 and simply stops delivering service messages for the rest of that month — no bill. Messages that SENTRAVA starts outside that window (for example alerts from `POST /api/whatsapp/send` to someone who has not written recently) need an approved message template and are charged per message; plain-text sends outside the window are rejected by Meta. See Meta's [pricing page](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) for current rates.

---

## API overview

All endpoints except `/api/health`, `/api/auth/me`, `/api/auth/login`, `/api/auth/demo-accounts` and `/api/whatsapp/webhook` require a signed-in session when `SENTRAVA_AUTH_REQUIRED=true`; otherwise they fall back to the local `SENTRAVA_DEV_*` identity. Requests operate on the permitted project scope. The active project is chosen with the `x-project-id` header; requesting a project outside your permitted list returns `403`, and mutating while the scope is "all projects" is read-only (`409`).

| Method & path | Purpose |
| --- | --- |
| `GET /api/health` | API and database status |
| `GET /api/auth/me` | Current session user (or `null`) plus `authMode` and `authRequired` — never 401 |
| `POST /api/auth/login`, `POST /api/auth/logout` | Start / end a session (HttpOnly cookie and bearer token) |
| `GET /api/auth/demo-accounts` | Demo accounts when credential display is enabled |
| `GET /api/context` | Resolved role, actor, department, capabilities, permitted projects and active project |
| `GET /api/projects` | Permitted projects only |
| `GET /api/registers` | Register catalog from `shared/registers.json` (fields, prefixes, modules) |
| `GET /api/roles`, `GET /api/departments` | Role and department reference catalogs |
| `GET /api/departments/summary` | Role-scoped department dashboard totals, registers and activity |
| `GET/POST /api/users`, `PATCH /api/users/:id` | User administration (administrators only) |
| `GET /api/dashboard` | Project-scoped KPIs and chart aggregates, limited to registers the role may view |
| `GET /api/overview` | Site-map zones, markers and emergency infrastructure |
| `GET /api/records`, `GET /api/search` | Search / filter / paginate records in scope, with permitted workflow actions |
| `POST /api/records` | Create a record in the selected project (server validates the register's own fields and assigns the next reference when `code` is omitted) |
| `GET /api/records/:id` | Fetch a single record |
| `PATCH /api/records/:id` | Edit editable fields (status changes are rejected here) |
| `GET /api/records/:id/history` | Append-only transition history |
| `POST /api/records/:id/transitions` | Perform a validated workflow transition |
| `GET /api/gate` | Gate control-room state and register; non-gate roles receive only aggregate occupancy, gate list and rosters for registers they may view |
| `POST /api/gate/scan` | Resolve a credential QR / code for the gate terminal (gate roles only) |
| `POST /api/gate/action` | Record an entry/exit for an eligible worker, visitor or vehicle (gate roles only) |
| `GET/POST /api/staff`, `PATCH/DELETE /api/staff/:id`, `POST /api/staff/:id/movements` | Staff directory (employees / contractors), edits, deletion and timestamped IN / OUT movements |
| `GET/POST /api/security-team`, `PATCH/DELETE /api/security-team/:id` | Security team roster, duty status and postings |
| `GET /api/id-card-control`, `POST /api/id-card-control/:workerId` | ID card register and approve / reject / reset decisions (rejections enforced at the gate) |
| `GET/POST /api/legal-documents`, `PATCH/DELETE /api/legal-documents/:id` | Legal document vault register entries |
| `POST /api/legal-documents/:id/attachments`, `/attachments/copy`, `DELETE /api/legal-documents/:id/attachments/:attachmentId` | Upload, reuse (copy) and remove attached copies on legal documents |
| `GET /api/attachments/:id/download?disposition=inline\|attachment` | Authenticated binary download / inline preview of stored attachments |
| `GET/POST /api/induction-documents`, `PATCH /api/induction-documents/:id/review`, `DELETE /api/induction-documents/:id` | Worker induction document uploads (with uploader stamp) and HR / safety screening |
| `GET/POST /api/ai/conversations`, `GET/DELETE /api/ai/conversations/:id` | Previous Biggie conversations (non-admins only see their own) |
| `GET /api/ai/status` | Biggie provider status (`deepseek` when `DEEPSEEK_API_KEY` is set on the server, otherwise `local`); never returns the API key |
| `POST /api/ai/chat` | Record-grounded Biggie reply with sources, suggestions and optional record proposal; accepts `focusType` (the register currently shown). With a server-side DeepSeek key, DeepSeek only rephrases the verified local answer (proposals always stay local); any failure or unverified record reference falls back to the local answer, and `reply.meta.provider`/`model` say which engine answered |
| `GET/POST /api/whatsapp/status`, `/api/whatsapp/send` | Channel status (including the AI agent, replies in progress and the public tunnel URL), message log and outbound record-share messages |
| `GET/POST /api/whatsapp/webhook` | Meta verification handshake and signed inbound Q&A / register submissions |
| `GET /api/notifications`, `POST /api/notifications/read` | Notifications and read state |
| `GET /api/audit` | Workflow events, activity trail and gate register, scoped to the caller |
| `GET /api/system` | Runtime checks, workspace totals and document storage status (driver, bucket, counts per storage driver) |
| `POST /api/system/backup` | Create a SQLite snapshot (`VACUUM INTO`) and upload it to cloud storage when configured (administrators only) |
| `GET /api/system/backups`, `GET /api/system/backups/:fileName/download` | List cloud + local snapshots and download one (administrators only) |
| `GET/PATCH /api/settings` | Organization settings (admin-only edits) |

The Biggie engine (`server/ai.mjs`) is a local deterministic engine: it interprets requests against live SQLite records, and its answer is the verified context for the optional server-side DeepSeek proxy (`server/deepseek.mjs`). When `DEEPSEEK_API_KEY` is configured on the server, Biggie sends that verified context to DeepSeek Flash (`POST {DEEPSEEK_BASE_URL}/chat/completions`, `thinking: { type: "disabled" }`) purely to rephrase it in the requested language — record creation proposals skip the proxy so confirmation cards stay intact, replies that introduce record references absent from the verified answer are discarded, and any upstream failure keeps the deterministic local answer. The API key is read only from the server environment and is never sent to the browser; without a key no external AI call is made. When a register workspace or record sheet is open, the UI sends that register as `focusType`; the AI resolves the register to answer about as *explicitly named register in the message → `focusType` → default*, and refuses a focus register the role cannot view.

---

## Project structure

```
shared/
  registers.json   Single source of truth for all 76 registers (labels, modules, prefixes, statuses, fields)
server/            Local API and SQLite store
  index.mjs        HTTP server, routes, auth middleware, WhatsApp webhook
  store.mjs        Schema, queries, gate and record logic, sessions, activity and WhatsApp tables
  seed.mjs         Sample dataset
  workflows.mjs    Workflow state machines and transition rules (incl. generic lifecycle)
  access.mjs       Roles, departments, project scope and capability policies
  identity.mjs     Role, department and demo-user definitions; password/token hashing
  registers.mjs    Register catalog loader, reference generator and metadata validation
  validation.mjs   Server-side validation helpers (per-register fields and form policy)
  ai.mjs           Biggie engine with register focus detection
  deepseek.mjs     Server-side DeepSeek Flash proxy for Biggie (key stays on the server; local fallback)
  whatsapp.mjs     WhatsApp Business Cloud API adapter, signature verification, typing indicator and inbound parsing
  agent.mjs        Provider-agnostic tool-calling loop (Ollama local / DeepSeek cloud) with fallback
  whatsapp-agent.mjs  WhatsApp agent tools, system prompt, draft cards and YES-confirmed execution
  object-storage.mjs  Zero-dependency S3-compatible object storage client (SigV4 via node:crypto + fetch)
  backup.mjs       SQLite VACUUM INTO snapshots, cloud upload, retention pruning and local fallback
  *.test.mjs       node:test suites (store, HTTP, agent, cloud storage + backups)
src/
  pages/           Route-level pages (dashboard, command centre, gate, onboarding, AI, reports, departments, users, WhatsApp, admin, record workspaces, …)
  components/      brand, ui, layout, records, ai (Biggie3D, BiggieCompanion, biggie-face, biggie-poses, biggie-tips, biggie-mood, AiDrawer, AiChatPanel, BiggieBadge), analytics
  lib/             API client, types, registers, record-meta, navigation, app context, hooks, theme, utilities
  index.css        Tailwind v4 theme tokens and base styles
public/            Brand icons, manifest, favicon
scripts/dev-all.mjs  Runs API + Vite together
scripts/backup-db.mjs, restore-db.mjs, migrate-attachments-to-cloud.mjs  Backup, restore and storage-migration CLIs
data/sentrava.sqlite Local starter database (sample data)
data/backups/      Local database snapshots (created on demand; Git-ignored)
```

Key libraries: React 19, TypeScript, Tailwind CSS v4, Radix primitives, TanStack Query, TanStack Table, React Hook Form + Zod, Recharts, Three.js (Biggie 3D), Lucide icons, `qrcode-generator`.

---

## Local prototype boundaries

- **Authentication is real but opt-in.** Sessions use hashed passwords (scrypt), hashed tokens with a TTL, HttpOnly cookies and/or bearer tokens, and the server enforces role, department and project policies on every request. Session enforcement is switched on with `SENTRAVA_AUTH_REQUIRED=true`; when it is not set, requests without a session deliberately fall back to the `SENTRAVA_DEV_*` identity so local tools and tests keep working. People can sign in with their username or email; repeated wrong passwords pause sign-in for a few minutes. "Forgot password?" emails a 6-digit code (single use, 10 minutes, 5 tries) when SMTP is set up, and new people activate their own account with an admin-issued access code. Only the organization admin manages users and access codes. There is no SSO or MFA, and demo accounts are seeded from `server/identity.mjs`.
- **Local sample data only.** Do not enter real worker identity documents or personal data. Identity documents and uploaded files are never stored by the app.
- **Grounded AI, local by default.** The deterministic Biggie engine answers from the signed-in user's authorized local records and invents nothing. Only when `DEEPSEEK_API_KEY` is set on the server does the secure proxy let DeepSeek Flash rephrase that verified answer; the key never reaches the browser, proposals never leave the server for the model, and any failure or unverified record reference falls back to the local answer. Biggie's 3D companion is a real Three.js WebGL model built procedurally in-app to match the supplied reference art; no official vendor GLB/GLTF with authored clips was supplied, so the workspace says so and the procedural model is used. Setting `VITE_BIGGIE_MODEL_URL` to a supplied GLB/GLTF with named clips switches the companion to that model (with an honest fallback to procedural if loading fails).
- **WhatsApp needs Meta credentials and a public HTTPS webhook.** The Cloud API adapter reads `WHATSAPP_*` environment variables and does not simulate sends: unconfigured instances report `unconfigured` and return `503`, and inbound webhooks must be signed with `WHATSAPP_APP_SECRET`. Local verification covers configuration state, signature checks, duplicate suppression, sender authorization, Q&A, submissions and the agent's draft/confirm flow (against mock Meta and model servers); actual delivery to phones requires a Meta WhatsApp Business account and a publicly reachable HTTPS webhook URL. The free Cloudflare quick tunnel is meant for development: its URL changes on every restart and it stops when this PC sleeps. For a fixed URL use a named Cloudflare tunnel on your own domain, or host the API on a server.
- **The WhatsApp agent is only as good as its model.** A small local model (for example a 4B model on a laptop GPU) is free and private but slower (often 10–40 s per reply) and misreads complex requests more often than a cloud model. Every action still needs the sender's YES and every record reference is checked against tool results.
- **Local SQLite with optional cloud storage/backups.** The API is a single-process server with no multi-tenant hardening. Document copies and induction files use SQLite BLOBs by default; when `SENTRAVA_STORAGE_DRIVER=s3` (Cloudflare R2 or another S3-compatible free bucket) is configured they are stored in that bucket, and administrators can upload SQLite snapshots there (`POST /api/system/backup` or `npm run backup:db`; restore with `npm run restore:db`). Backups are on-demand snapshots, not a managed point-in-time recovery service; there is no automatic schedule, so run `npm run backup:db` from Task Scheduler/cron if you want regular copies. On Render's free plan the database lives on a temporary disk and is recreated from the sample data after every sleep or deploy — restore from a snapshot there if you need the data back. Cloud storage is verified against a local S3-compatible mock in tests; actual R2/B2/Supabase access requires your own bucket and API token.
- Workflow rules and role policies are fixed defaults, not yet project-configurable policy.

---

## Validate

```powershell
npm run test:api   # store, HTTP API and WhatsApp agent tests (node --test)
npm run lint       # oxlint
npm run build      # tsc -b && vite build
```
