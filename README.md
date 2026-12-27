# SANTRA — Safety Intelligence Platform

**YOUR SITE. YOUR TEAM. YOUR INTELLIGENCE.**

SANTRA is a premium construction safety, security and workforce operations workspace built with React, TypeScript, Tailwind CSS and a local Node.js + SQLite API. Every dashboard figure, table row, chart, notification, audit entry, gate movement and AI answer is read from the local database — there are no static mock charts or placeholder buttons.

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
| `SENTRAVA_DEV_ROLE` | `org_admin` | Development fallback role used when no session is present and auth is not required: `org_admin`, `project_admin`, `safety_manager`, `safety_officer`, `workforce_admin`, `engineering_manager`, `quality_manager`, `procurement_manager`, `supervisor`, `gate_operator` or `worker` |
| `SENTRAVA_DEV_PROJECTS` | `*` | Comma-separated project IDs the development fallback may access (`*` = all sample projects) |
| `SENTRAVA_DEV_ACTOR_ID` | `local-developer` | Actor id for the development fallback on workflow transitions (used for approval separation) |
| `SENTRAVA_AUTH_REQUIRED` | `false` | Set `true` to require a signed-in session on every API route. When `false` (default), requests without a session use the `SENTRAVA_DEV_*` fallback so local tools and tests keep working. |
| `SENTRAVA_SHOW_DEMO_CREDENTIALS` | unset | Controls the `GET /api/auth/demo-accounts` endpoint. When unset, the endpoint reports demo accounts while auth is not required or `SENTRAVA_DEMO_SIGN_IN` is on, except when a workspace file is loaded (a real site never lists them); set `true` to always report them (for local demos/tests) or `false` to hide them everywhere. |
| `SENTRAVA_DEMO_SIGN_IN` | `false` | Set `true` on a public demo (the hosted site does) to list the demo accounts on the sign-in page, so visitors can pick one. Otherwise the sign-in page is manual username/password only. |
| `SENTRAVA_SESSION_HOURS` | `12` | Session lifetime in hours (tokens are stored hashed, sent as an HttpOnly cookie and/or `Authorization: Bearer`). |
| `SENTRAVA_DEMO_PASSWORD` | `Sentrava@2026` | Password for the seeded demo accounts. Change it before sharing a database. |
| `SENTRAVA_ADMIN_PASSWORD` | — | Turns the server into a real site instead of a demo: only the `admin` account is created, with this password (at least 8 characters, with letters and numbers); sample accounts are never created or listed, and any that still use the public sample password are switched off. The server will not start without it when a workspace file is loaded and `SENTRAVA_AUTH_REQUIRED=true`. A password changed inside the app is kept across restarts; changing this setting resets the administrator password, which is how to recover a forgotten one. |
| `SMTP_HOST` | — | Mail server for sign-in emails (forgot-password codes, email checks, access codes). For free Gmail use `smtp.gmail.com`. When unset, emails are not sent: each one is saved as a text file in the outbox folder instead, and the sign-in page tells people to ask their administrator. |
| `SMTP_PORT` | `465` | Mail server port (`465` for Gmail with SSL, `587` for STARTTLS servers). |
| `SMTP_SECURE` | `true` on port 465 | Set `false` for a STARTTLS server on port 587. |
| `SMTP_USER` | — | Mail account user name (for Gmail, the full Gmail address). |
| `SMTP_PASS` | — | Mail account password. For Gmail this must be a 16-character **app password** (Google Account → Security → 2-Step Verification → App passwords), not the normal password; spaces are ignored. |
| `MAIL_FROM` | `SANTRA <SMTP_USER>` | Sender shown on emails, e.g. `SANTRA Safety <safety.site@gmail.com>`. |
| `BREVO_API_KEY` | — | Sends the same emails through [Brevo](https://www.brevo.com)'s HTTPS API instead of SMTP. Use it on hosts that block mail ports, such as Render's free plan. Needs `MAIL_FROM` set to a sender address you verified in Brevo. When both this and `SMTP_HOST` are set, Brevo is used. |
| `BREVO_API_URL` | `https://api.brevo.com/v3/smtp/email` | Override the Brevo address (for a local mock in tests). |
| `SENTRAVA_OUTBOX_DIR` | `data/outbox` | Folder where emails are saved when SMTP is not set up (or a send fails). Git-ignored; it holds sign-in codes, so keep it private. |
| `SENTRAVA_TRUST_PROXY` | `false` | Set `true` behind a reverse proxy (Render does this) so sign-in rate limits use the visitor's address from `X-Forwarded-For` instead of the proxy's. |
| `DEEPSEEK_API_KEY` | — | DeepSeek API key, read **only on the server**. Never put it in frontend code or any `VITE_*` variable. With it, a language model may reword Biggie's checked answers (see "Biggie, the site safety assistant" below). When no model is set, Biggie answers with its built-in engine and `/api/ai/status` reports `provider: "local"`. |
| `DEEPSEEK_MODEL` | `deepseek-flash` | DeepSeek model used by the server proxy (for example `deepseek-flash`, or `deepseek-v4-pro`). |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | DeepSeek API base URL used by the server proxy (override for a local mock in tests). |
| `SENTRAVA_AI_BASE_URL` | — | Address of any OpenAI-compatible model server for Biggie's web chat, up to and including `/v1` (http or https; there is no default). Needs `SENTRAVA_AI_MODEL` too. |
| `SENTRAVA_AI_MODEL` | — | Model name on that server. |
| `SENTRAVA_AI_API_KEY` | — | Optional key for that server, sent as a Bearer token only when set and never shown by any status route. |
| `SENTRAVA_AI_CHAT` | — | `off` keeps the web chat on the built-in engine whatever else is set. `on` also lets the local `OLLAMA_MODEL` answer the web chat through the server; custom and DeepSeek settings still take priority. For a laptop with a 4 GB GPU and 8 GB RAM, the tested local setup is `OLLAMA_MODEL=qwen3:4b-instruct`, `SENTRAVA_AI_CHAT=on`, `OLLAMA_NUM_CTX=8192` and `SENTRAVA_AI_TIMEOUT_MS=180000`. |
| `SENTRAVA_AI_TIMEOUT_MS` | `45000` | How long the web chat waits for the model before it keeps the built-in answer. The local 4B setup in `.env` uses `180000`: with partial GPU offload, 8K context and a multi-step tool reply it can take 60–120 s; the built-in answer is always kept if it still fails or times out. |
| `WHATSAPP_ACCESS_TOKEN` | — | Meta WhatsApp Business Cloud API access token. Required before any outbound message can be sent. |
| `WHATSAPP_PHONE_NUMBER_ID` | — | WhatsApp Business phone number id used for outbound messages. |
| `WHATSAPP_VERIFY_TOKEN` | — | Verify token for the `GET /api/whatsapp/webhook` subscription handshake. |
| `WHATSAPP_APP_SECRET` | — | Meta app secret used to verify `X-Hub-Signature-256` on inbound webhooks. |
| `WHATSAPP_AUTHORIZED_USERS` | — | Optional JSON object mapping authorized sender phone numbers to their identity and permissions, e.g. `{"+919876543210": {"name": "David Raj", "role": "safety_manager", "projects": ["PR-2026-001"], "actorId": "whatsapp:david"}}`. Unknown senders are rejected; the role and project scope given here are enforced on every question and submission. |
| `WHATSAPP_GRAPH_VERSION` | `v21.0` | Meta Graph API version for the Cloud API. |
| `WHATSAPP_API_BASE_URL` | `https://graph.facebook.com` | Override the Graph API base URL (for example a local mock in tests). |
| `OLLAMA_MODEL` | — | Local, free model for the WhatsApp AI agent and, with `SENTRAVA_AI_CHAT=on`, Biggie's web chat, served by [Ollama](https://ollama.com). `qwen3:4b-instruct` is the recommended choice for a 4 GB GPU / 8 GB RAM machine (pull it first with `ollama pull qwen3:4b-instruct`). When neither this nor `DEEPSEEK_API_KEY` is set, WhatsApp uses the rule-based replies. |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | Ollama server address. |
| `OLLAMA_NUM_CTX` | `4096` | Context window requested from Ollama for each call. The local setup in `.env` uses `8192` so the 87-topic knowledge index, grounding and several tool results fit; lower it to `4096` on a very tight machine. |
| `AGENT_PROVIDER` | — | Which configured model goes first. Web chat: `custom` (the `SENTRAVA_AI_*` server), `deepseek` or `ollama`; the default order is custom, DeepSeek, Ollama. WhatsApp agent: `deepseek` (the default when a key is set) or `ollama`, with the other as the fallback. |
| `AGENT_TIMEOUT_MS` | `120000` | Time budget for one agent reply (all model and tool calls). When it runs out the sender gets the rule-based reply instead. The local 4B setup in `.env` uses `180000` so multi-step ultra tools can finish; on this 4 GB GPU / 8 GB RAM laptop a warmed chat reply takes roughly 60–120 s, and a cold first load adds about 14 s. |
| `WHATSAPP_AGENT` | on | Set `off` to keep the rule-based WhatsApp replies even when a model is configured. |
| `WHATSAPP_WEBHOOK_PORT` | — | Starts a second listener that serves **only** `/api/whatsapp/webhook` (for example `3002`). Point a public tunnel at this port so the rest of the API stays private. |
| `WHATSAPP_TUNNEL` | — | Set `cloudflared` and `npm run dev:full` opens a free Cloudflare quick tunnel to `WHATSAPP_WEBHOOK_PORT`, prints the public callback URL (also shown in the WhatsApp Centre) and gives it to Meta automatically. The URL changes on every restart; a stopped or unreachable tunnel is replaced by itself. |
| `WHATSAPP_AUTO_WEBHOOK` | on | With the tunnel running, SANTRA sets Meta's phone-number webhook override to the current URL on every start (needs `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`). Set `off` to manage the callback URL by hand. |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | — | Optional, recommended: the WhatsApp Business Account ID from Meta → WhatsApp → API Setup. When set, SANTRA also makes sure the app is subscribed to that account's webhooks, which the automatic URL update relies on. |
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
| `SENTRAVA_CLOUD_SYNC` | on with cloud storage | Keeps the database safe on a host with a temporary disk. With `SENTRAVA_STORAGE_DRIVER=s3`/`r2`, the server uploads a database snapshot shortly after data changes and once more when it is asked to stop; when it starts and finds no database file, it restores the newest snapshot first. If the snapshots cannot be read at start-up, the server refuses to start instead of starting empty. Set `false` to turn this off. |
| `SENTRAVA_CLOUD_SYNC_SECONDS` | `60` | Shortest gap between two snapshot uploads (minimum 5). |
| `SENTRAVA_CLOUD_SYNC_KEEP` | `14` | How many snapshots to keep in the bucket. |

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

To run SANTRA for your own site instead of the sample projects, put a workspace file at `data/workspace.json` (or point `SENTRAVA_WORKSPACE_FILE` at one). The file is git-ignored, so company data never reaches GitHub.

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

SANTRA can run as a single Node.js web service: `npm start` serves the built app and the API from the same address. The repository includes a [`render.yaml`](render.yaml) Blueprint for Render's free plan:

1. Click **Deploy to Render** above and sign in to Render (a GitHub login works).
2. Review the `sentrava-safety` web service it lists and approve the deploy. The first build takes a few minutes.
3. Open the address Render shows, normally `https://sentrava-safety.onrender.com`. The sign-in page lists the demo accounts.

What to expect on the free plan:

- It sleeps after 15 minutes without visitors, and the next visit wakes it in about a minute.
- Its disk is temporary, so the sample data is created again after every sleep, restart or redeploy. That is fine for a demo. For real records, follow "Run your own site there instead of the demo" below.
- A service made from the public repository link does not redeploy when you push: click **Manual Deploy → Deploy latest commit** in the Render dashboard, or connect GitHub as below so every push to `main` redeploys it.
- Biggie answers from its built-in safety knowledge and your records, at no cost. To let a language model reword its answers, add `DEEPSEEK_API_KEY`, or `SENTRAVA_AI_BASE_URL` and `SENTRAVA_AI_MODEL`, in the Render dashboard. The local Ollama model and the WhatsApp agent stay on your own computer.

To redeploy on every push, connect GitHub to Render once:

1. In Render, open **Account Settings**. Under **Account Security → Git Deployment Credentials**, click **Add credential**, choose **GitHub** and approve it. When GitHub asks which repositories the Render app may use, include this one.
2. Open the `sentrava-safety` service and go to **Settings**. Under **Build → Source**, click **Edit**, choose this GitHub repository and the `main` branch, keep the build and start commands, and save. Render then deploys the latest commit.
3. In the same settings, check that **Auto-Deploy** is **On Commit**.

### Run your own site there instead of the demo

The Blueprint starts a demo: sample projects, sample accounts listed on the sign-in page, and data that disappears whenever the free service sleeps. To run your real site on the same free service, add the settings below in the Render dashboard (open the service, then **Environment**). Enter secrets only there. Never put them in the repository.

1. **A private administrator password.** Add `SENTRAVA_ADMIN_PASSWORD` (at least 8 characters, with letters and numbers). From the next start the only account is `admin` with that password, and the sign-in page no longer lists sample accounts. Add your people in **Users and access**, where each one gets an access code to set up their own account.
2. **Your workspace file.** Under **Secret Files**, add a file named `workspace.json` and paste the contents of your `data/workspace.json`. Then add the variable `SENTRAVA_WORKSPACE_FILE` with the value `/etc/secrets/workspace.json`. The sample projects are replaced by yours, as described in "Your own projects and monthly safety reports" above. Without this step the sample projects stay.
3. **Storage that survives restarts.** Create a free S3-compatible bucket and a key that can read and write it, then add `SENTRAVA_STORAGE_DRIVER` = `s3`, `SENTRAVA_S3_ENDPOINT`, `SENTRAVA_S3_REGION`, `SENTRAVA_S3_BUCKET`, `SENTRAVA_S3_ACCESS_KEY_ID` and `SENTRAVA_S3_SECRET_ACCESS_KEY`. With these set, the server uploads a snapshot of the database within a minute of every change and restores the newest one each time the service wakes up, so records, accounts and uploaded documents are kept.
   - Backblaze B2 gives 10 GB free and, at the time of writing, does not ask for a card when you sign up. Create a **private** bucket and an application key for it. The endpoint is shown on the bucket page (for example `https://s3.us-west-004.backblazeb2.com`), the region is the middle part of it (`us-west-004`), the `keyID` is the access key id and the `applicationKey` is the secret.
   - Cloudflare R2 works the same way but asks for a payment method on the account.
4. **The visitor's real address.** Add `SENTRAVA_TRUST_PROXY` = `true`, so that a few wrong passwords from one visitor cannot lock out everyone else.
5. **Email, if you want forgot-password codes sent.** Render's free plan blocks the ports that normal mail uses, so Gmail's SMTP does not work there. Create a free [Brevo](https://www.brevo.com) account (300 emails a day, no card), verify the address you will send from, create an API key, and add `BREVO_API_KEY` and `MAIL_FROM` (for example `SANTRA Safety <safety.site@example.com>`). Without email, the administrator sets new passwords in **Users and access**.

Then click **Manual Deploy → Deploy latest commit** and sign in as `admin`.

What to know:

- The free service still sleeps after 15 minutes without visitors. The next visit takes about a minute while it wakes up and restores the newest snapshot.
- A normal stop uploads a last snapshot first. If the service is killed without warning, changes from the last minute can be lost.
- If the bucket cannot be reached when the service starts, it refuses to start and says so in the Render log, instead of starting with an empty database and overwriting your snapshots.
- Forgot the administrator password? Change `SENTRAVA_ADMIN_PASSWORD` in the dashboard. The next start sets the `admin` account to the new value.
- ID cards printed from the hosted site carry its own address in the QR code, so any phone can open the card check.

To run the same build on your computer, run `npm run build`, then `npm start`, and open `http://127.0.0.1:3001`. Stop `npm run dev:full` first, because it uses the same port.

---

## What is included

### Brand and design system

SANTRA is a light, quiet web app: a white page, one soft grey side menu, and colour only where it says something. The rules are short, and every screen follows them:

- **White and calm.** The page is white, panels are white with a hairline edge and rounded corners, and nothing has a shadow under it except menus and dialogs, which float. There are no gradients, glows or decorative colours, and nothing moves by itself when a page loads.
- **Colour means something.** It follows the safety-sign code people know from the board at the gate: blue is an action to take (the main button, links, ticked boxes), yellow is the brand, amber is caution, red is stop or overdue, green is safe or done. Black with a yellow dot says "look here", and it is used twice: for the page you are on in the side menu, and for the safety score on the dashboard.
- **Status is a shape as well as a colour**, so it reads in grey print, in bright sun and for people who cannot tell red from green: blue disc = something to do, amber triangle = caution, green square = safe or done, red octagon = stop or overdue, grey ring = nothing yet. The words beside it stay in normal ink.
- **Lettering.** One family for English and Tamil, Anek Tamil, bundled locally through `@fontsource-variable` (Sofia Sans stays only for the printed ID card and the printed permit). Sizes are named (`text-micro` 12px to `text-d1` 64px) and set in rem; body text is 16px. The account menu at the foot of the side menu offers Normal, Large and Larger text, and a Light, Dark or Auto screen.
- **Only what is needed.** A page is its title, one main button at most, up to four figures and its working panel. There are no descriptions under titles, no explaining boxes and no figure shown twice. An empty list is one line and one button, not a toolbar over nothing; sections with nothing in them are left out. Actions that are not needed every time sit in a "⋯" menu.
- **Figures** sit on pale tiles in their sign colour (`KpiStrip` in `src/components/ui/kpi.tsx`), break into even rows on smaller screens, and turn grey at zero, so colour is kept for what needs a look. Registers show their figures once they hold enough records to need them.
- **Charts.** Eight chart colours (`--chart-1` to `--chart-8`), chosen so neighbouring colours stay apart for colour-blind readers and checked against the light and dark page; red, amber and green are kept for status and never used for an ordinary series. Charts have one axis, quiet grid lines, a legend when there are two or more series, and a tooltip on hover. Diagonal hazard stripes appear only where something is overdue or stopped.
- **Plain words.** Sentence case, short sentences, buttons that say what happens, no codes or developer terms on staff pages.

Where it lives: colour and type tokens for both themes in `src/index.css` (the header comment explains them); the shared components in `src/components/ui/` (buttons, the page header, `Panel`, the "⋯" `MoreMenu`, status tags and sign shapes, the figure tiles and their small charts, dialogs, menus, tabs, toasts, tooltips, switches, a generic `DataTable`, chart kit, QR renderer); the logo and ID card artwork in `src/components/brand/` and `public/brand/`. When you add a size or shadow name to `src/index.css`, add it to the class merger in `src/lib/utils.ts` too.

### Application shell

- **One side menu, no top bar.** At the top of the menu: the site, **Search** (`Ctrl + K`) and **+** to add a record. Then eight workspaces: Home, Safety, People, Gate, Departments, Insights, Messages and Admin. One workspace is open at a time and shows its pages (long ones in short sections); every page has exactly one place, and the page you are on is a black tag with a yellow dot. At the foot: **Ask Biggie**, **Notifications** and your account, which holds the screen and text-size choices, "Show me around", help, **Hide screen** and sign-out. The menu folds to a column of icons, where a workspace opens as a flyout. It only lists what your role and projects allow, so nobody meets a link that ends in "not allowed".
- **Search** finds pages, actions and records (a worker's name, a permit number) from anywhere.
- **Phones**: a slim bar at the top with the site, notifications and **+**, and a bar at the bottom with four main pages and **Menu**, which opens every workspace in a drawer. Layouts work down to 390 px wide.
- **Fast first load.** Every page is loaded only when it is first opened (the first download is the shell, not the whole app), and a page's code is fetched early when you point at its menu item. Biggie's 3D companion loads after the page is idle.
- **When something breaks**: the page says "This page hit a problem", the rest of the app keeps working, and "Reload this page" or "Go to the dashboard" get you going again. The technical message is folded away for your administrator. After a new version is deployed, a page whose old code is gone reloads itself once.
- Hash-based routing (`#dashboard`, `#permits`, `#ai`, …) with the last page remembered.
- Sign-in with an HttpOnly `sentrava_session` cookie or `Authorization: Bearer`, sign-out, and an honest local fallback when `SENTRAVA_AUTH_REQUIRED` is off. **Hide screen** in the account menu covers the app so people nearby cannot read it.

### Dashboards and intelligence

- **Dashboard** — opens with the site safety score on one dark tile beside four figures for the month (from the monthly safety report when there is one, otherwise from the live registers). A figure the data does not have is left out, never guessed. Below it: what needs action, then the charts, with a small filter to show one group of them.
- **Command Centre, Project Overview & Site Map** — interactive zone map with permits, observations, incidents, emergency assembly points and exits for the active project.
- **Analytics & Predictive Risk** — live charts and a leading-indicator risk model derived from the project's records.
- **Biggie, the site safety assistant** — answers in English, Tamil or Tanglish from two places only: a built-in safety knowledge base (87 topics: permits and their checklists, confined space and gas testing, work at height, lifting, electrical isolation, excavation, fire, first aid, emergencies, the SANTRA procedures for every register, and how the site figures are worked out), and the live records the person is allowed to see. Company checklist lines are quoted word for word from the permit forms, and every answer says where it came from (company permit form, SANTRA procedure or general good practice, which never overrides your site procedure).
  - **The chat** (`#ai`, or **Ask Biggie** in the side menu) opens with today's briefing for the project: what is overdue, permits that need attention, what changed since yesterday, and questions worth asking. Each answer shows **What I checked**, where it came from, the records it used (they open in one tap), suggested next steps and one-tap follow-up questions. Answers can be copied or read aloud. Conversations are kept, and can be reopened or deleted.
  - **Nothing is saved without you.** Asked to create a record, Biggie gathers the details one question at a time and shows a draft card: **Save record**, **Change** or **Discard**. Saving goes through the normal checked `POST /api/records` endpoint, and only for registers your role may create. Approvals and status changes stay with the people the workflow names.
  - **Uploaded Downloads documents and the built-in form catalogue.** Biggie can search and read extra documents uploaded to any Downloads section for the active project (PDFs, Word, Excel including `.xlsm`, PowerPoint, text and CSV). Ask a question from their contents (for example "What does the uploaded monthly report say about total observations and closed?") and it answers from the extracted text, showing the figures and the document it read. Ask for a report, permit, checklist or a topic ("I need the monthly safety report", "Send me the hot work permit", "I need a document about fire watch") and it finds the file by title, description, section, file name or words inside it — no exact file name needed, and misspellings such as "confindd space" still match — then returns an **Open** / **Download** reference in the chat. The static Downloads forms in `shared/downloads-catalogue.json` (the six catalogue sections, 19 files) are searchable too and handed over with a direct public link, so "show the confined space permit" returns the static `Confined Space Work Permit` PDF even when nothing has been uploaded. Uploaded project documents are preferred over built-in forms when both match; a request that says "uploaded" or "library" (including listings and not-found replies) only shows the project's own uploads and never masquerades built-in forms as uploads. Follow-ups work on the same document ("What about training?", "Send me this document") and on a listed set ("Show me the uploaded documents", then "the second one"). Scans and images with no text layer are named honestly instead of invented, and the file is still handed over. Only documents in the active project are used, and view-only roles can still ask about them. Text is extracted once on upload (or on first use for older files) and cached; built-in forms are extracted once per server process. Record references, live-register/report questions ("Show open permits", "What does the monthly report say?") and safety guidance keep their normal answers.

  - **Optional language model and ultra safety tools.** With a model configured (`SENTRAVA_AI_BASE_URL` + `SENTRAVA_AI_MODEL`, `DEEPSEEK_API_KEY`, or the local `OLLAMA_MODEL` with `SENTRAVA_AI_CHAT=on`; see `.env.example`), the model is given the full safety knowledge outline (all 87 topic titles) beside the checked answer and the Downloads lists, and can reason independently across twelve tools: eleven read-only lookups (`site_overview`, `search_records`, `get_record`, `monthly_report`, `search_guidance`, `lookup_process`, `search_download_documents`, `read_download_document`, `site_risk_intel`, `toolbox_talk`, `review_permit`) plus a draft-only `draft_record` proposal that is never saved without confirmation. The ultra tools in `server/biggie-intel.mjs` add a project risk picture and prioritised watchlist (`site_risk_intel`: overdue and high-risk items, permit exposure pending approval / expiring / past validity, hotspot areas, owner load and a next step for each item), a sourced toolbox talk (`toolbox_talk`: why it matters, before-start checks, controls, stop-work triggers, PPE, permit, company checklist and discussion prompts), and a permit review (`review_permit`: status/date warnings, required company checklist items and safety guidance). Every tool reads only what the role may see and returns checked facts with their sources. The model may reword or expand the checked answer in its own words, but project facts still come only from the checked context and tool results; a reply that names a record or a figure none of them gave, or claims to have saved, approved or sent anything, is thrown away and the built-in answer is used. Without a model setting, Biggie is free and nothing leaves the server.
- **Biggie in the corner** — the same robot as the SANTRA reference art: yellow hard hat with the S mark, white head with a black visor and blue ring eyes, headphones, hi-vis vest, cape, gloves and his tablet.
  - **Light by design.** A still picture (about 10 KB) shows first. The 3D figure (Three.js, in its own chunk) is fetched only on a desktop with hardware graphics, after he has first come into view and the page is idle, and never with reduced motion, data saving or on phones. It draws only while something changes: when he is still, scrolled away or the tab is hidden, nothing is drawn.
  - **Never in the way.** On desktop he stands in the page's own empty space at the bottom right, and fades out at once if a button, text, a chart or a card would be under him; he comes back when the corner is clear. On phones he is a small round button above the bottom menu. He steps aside while a dialog, menu or the phone menu is open, and on the gate terminal and worker registration.
  - **Page-aware.** He turns to look where you tap, and may offer one suggestion about the page you are on (for example permits waiting for approval), only where it fits without covering anything. Clicking him opens the chat. He greets you by first name once you have signed in.
- **PPE & material requests** — the existing `purchase_request` register is presented as **PPE & Material Request** (module "PPE & Materials", prefix `PUR`, initial status `Draft`). Safety managers, safety officers and supervisors can view and raise requests (request type PPE/Material/Equipment/Consumable/Service/Other, items, size/specification, quantity, delivery location, optional budget, approver) from the dashboard, command centre, quick-create and the register workspace; restricted roles get no dead-end action.
- **Register focus for AI** — when a register workspace or a record sheet is open the assistant is focused on that register (its own fields, codes and statuses). An explicitly named register in the message ("show me open permits") overrides the focus for that answer, while follow-up questions keep the focused register. Answers are built only from records the signed-in role and project scope may view; the API rejects a focus register the role cannot see.
- **Reports & Exports** — five branded report templates (executive, safety performance, workforce & induction, gate & access, permit register) built from live data. Print-ready previews with a dedicated print stylesheet ("Print / Save PDF"), Excel (`.xls`) and CSV downloads, and an optional session-only evidence image. Reports only request registers the signed-in role may view: anything outside the role's scope is omitted with an honest access notice instead of a failed request.
- **Digital ID Cards** — real-size (85.6 × 54 mm) worker cards, front and back: a black band with the logo, one yellow rule, the photo, name, trade, company, card number, validity and a QR that any phone camera opens to the live card check. A card that is not cleared yet, or is blocked, is stamped across so it cannot pass for a valid one. Print on A4 with cut marks or on a card printer.

### Gate control and workforce onboarding

- **Gate Control Room** — occupancy, entries/exits today, denied attempts, pending visitor approvals, workers/visitors/vehicles inside, movement register and a link to the terminal.
- **Gate Terminal** — one dark panel for the guard: scan a QR (scanner or phone camera) or type the ID, and the answer is a sign and plain words: "Allowed in" or "Allowed out" (amber when there is a notice, such as a card that runs out soon) or "Not allowed" with the reason. Below it: the photo, the checks, and one large button to record the entry, the exit or the refusal. A refusal is saved in the gate register under the person's own name. All scans and actions go through the API and are written to the gate register and audit log.
- **Worker Registration** — 8-step onboarding wizard (personal, contractor, government ID, document verification, eligibility, induction scheduling, induction completion, digital ID). Drafts are saved to SQLite and resumed; submitted records lock and move into verification. Identity documents and uploaded files are validated in the browser and **not** stored or uploaded.
- **Approval separation** — a user who submitted a permit or verification cannot approve it themselves; the server enforces required evidence, reasons, versions and role permissions.

### Workforce controls, legal vault and downloads

- **Staff Directory** (`#staff-directory`) — employees and contractors in one register with live IN / OUT status, timestamped check-in / check-out movements and notes, add / edit / activate / delete, and sorting / filtering by type, status, order (newest, oldest, name, code), joined date, month and year, or latest movement. All roles can browse the directory read-only for their projects; administrators and the Workforce / HR Admin add people and record movements (specific project required — portfolio scope is read-only).
- **Security Team** (`#security-team`) — roster of security officers, supervisors and guards with code (`SEC-###`), designation, gate assignment, shift, phone, ID / PSARA reference and duty status (`On duty`, `Off duty`, `On leave`). Administrators and the Safety Manager manage the roster and quick-toggle duty status; Safety Officers and gate operators have read-only access; other roles do not see the page.
- **ID Card Control** (`#id-card-control`) — worker ID card register with states `Active` (automatic clearance), `Approved` (manual), `Pending` (onboarding not complete) and `Rejected`. Administrators and the safety team (Safety Manager, Safety Officer) can approve, reject with a reason, or reset to automatic. A rejected card is enforced immediately at the Gate Terminal: scans resolve `eligible: false` with the rejection reason shown to the operator and `POST /api/gate/action` refuses entry / exit. The HR / Workforce Admin and gate operators can view the register read-only with honest read-only notes.
- **Legal Document Vault** (`#legal-documents`) — searchable register of statutory licences, labour licences, insurance policies, management-system certificates, agreements and returns with document number, category, issuing authority, issue / expiry dates, confidentiality, status (`Active` / `Archived`), version, tags and notes. Each document stores multiple attached copies (SQLite BLOB by default, or free cloud object storage when configured — up to 10 MB each, JSON base64 upload) with uploader name, role and timestamp; an existing copy can be reused on another document (`Copy from another document` / `Copy to…`) without re-uploading; copies can be previewed in a new tab (PDF / image / text) or downloaded with the session token. Expiry badges flag expired and expiring-within-60-days documents. Administrators and the safety team manage documents; only administrators and the Safety Manager may delete.
- **Induction Documents** (`#induction-documents`) — contractors and the workforce / safety team upload worker induction records (ID proof, police verification, medical fitness, safety training certificate, skill certificate, insurance / WC policy, induction acknowledgement, other) against a worker with title, induction reference, notes and file. Every upload is stamped with the uploader's name, role and time and the document timeline; HR / safety reviewers verify, reject with a required reason, reset to pending, or delete. Contractors get an honest "screening is done by HR / safety" note and cannot screen or delete.
- **Downloads** (`#downloads-*`) — safety forms in six sections (Work Permits, Site Inspection Checklists, Rapid Safety Audit Reports, Worker Fitness, Hazardous Substances (COSHH), Monthly Reporting) with title search, form-number sorting, file-type badges, exact file sizes, inline PDF preview in a new tab and direct download; see `shared/downloads-catalogue.json` (used by `src/lib/downloads.ts`) for the catalogue and `public/downloads/` for the files. Each section also has its own document upload area: administrators and the safety team upload extra documents (up to 10 MB each, stored in SQLite or cloud object storage like the legal vault) with a title and optional description, and every signed-in role can view or download them from that section. Administrators and the Safety Manager can delete uploaded documents. Readable text is extracted from uploads and the built-in forms (plain text/CSV, PDF including FlateDecode streams, DOCX, XLSX/XLSM, PPTX; scanned/image-only PDFs and legacy binary Office files keep their metadata with a clear note) and cached so Biggie can answer questions from their contents and hand over the right file with an **Open** / **Download** reference.

#### Free cloud document storage and database backups

Document copies (legal vault copies + induction uploads + Downloads library uploads) and SQLite database backups can live in any S3-compatible bucket with a free tier. **Backblaze B2** (10 GB free, no card at sign-up at the time of writing) and **Cloudflare R2** (10 GB free with no egress fees, but it asks for a payment method) both work, and so do Supabase Storage (S3 endpoint) and MinIO. No new npm package or SDK is needed — the server signs requests itself (AWS Signature Version 4) and talks to the bucket with Node's built-in `fetch` and `crypto`.

1. Create a private bucket with your provider and a key (Backblaze B2: an application key; Cloudflare R2: an API token with **Object Read & Write**) for that bucket.
2. Add the values to `.env` (or your host's environment variables) — see `.env.example`:
   `SENTRAVA_STORAGE_DRIVER=s3`, `SENTRAVA_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, `SENTRAVA_S3_REGION=auto`, `SENTRAVA_S3_BUCKET=<bucket>`, `SENTRAVA_S3_ACCESS_KEY_ID=<key id>`, `SENTRAVA_S3_SECRET_ACCESS_KEY=<secret>`.
3. *(Optional)* Move copies that are already stored in SQLite into the bucket: `npm run storage:migrate` (use `-- --dry-run` first). Existing SQLite copies remain downloadable even if you skip this step.
4. Restart the API. `GET /api/system` reports the active driver, bucket and counts per driver, and **System Health → Storage and memory** shows *Cloud document storage*.
5. Administrators can use **System Health → Database backups → Back up to cloud** (or `npm run backup:db`) to take a consistent `VACUUM INTO` snapshot, upload it to `<prefix>/backups/`, download it again, and restore it with `npm run restore:db`. The newest 14 snapshots are kept locally and in the bucket.

How it behaves:

- **SQLite stays the default and the fallback.** With `SENTRAVA_STORAGE_DRIVER` unset/empty/`sqlite`, nothing changes: uploads are stored as SQLite BLOBs exactly as before. With `s3`/`r2`, new legal-vault copies, copies made with *Copy from another document* (each copy gets its own cloud object, so deleting one copy never removes another) and induction uploads go to the bucket; old SQLite rows stay readable. Deleting a copy, legal document or induction document also removes its cloud object(s).
- **The browser never sees storage credentials.** Uploads still arrive through the authenticated SANTRA API (10 MB limit), and downloads/previews are still streamed by the API after its normal role check. Bucket keys and secrets exist only in server environment variables.
- **Honest failures.** If the bucket is unreachable, rejects the credentials or times out, uploads return `502` with a clear message and leave no broken rows; a download whose cloud object has gone missing returns `502` instead of an empty file; failed backup uploads keep the local snapshot and report the upload error. An explicit `s3`/`r2` driver with missing `SENTRAVA_S3_*` variables stops the API at startup with the list of missing names.
- **Backups while hosted.** On a host with a temporary disk (like Render's free plan) the SQLite file is recreated on sleep/redeploy. With cloud storage configured the server looks after this by itself: it uploads a snapshot within a minute of each change and restores the newest one when it starts without a database (`SENTRAVA_CLOUD_SYNC`, on by default). `POST /api/system/backup`, `GET /api/system/backups` and `GET /api/system/backups/:fileName/download` are limited to Organization / Project Administrators and recorded in the audit trail; the System Health backup controls are hidden from other roles.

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
- **AI agent on WhatsApp.** With `OLLAMA_MODEL` (free, runs on this machine; `qwen3:4b-instruct` for a 4 GB GPU / 8 GB RAM laptop) or `DEEPSEEK_API_KEY` (cloud) set, staff just talk to Biggie in English, Tamil or Tanglish — no command syntax. The model is infused with the safety knowledge index (all 87 topics, sent in its instructions) and reasons independently across permission-checked tools: project overview and risk analysis (`site_risk_intel`), record search and details, register fields, safety knowledge and permit-checklist lookup, toolbox talks (`toolbox_talk`), permit review (`review_permit`), project uploaded and built-in Downloads document search/reading (`search_download_documents`, `read_download_document`), project switch, and draft-only preparation (`draft_record`, `draft_status_change`). It answers only from what those tools return, with a live snapshot of the active project in its instructions; a reply that mentions a record reference no tool returned, or claims to have saved something nobody confirmed, is replaced by the rule-based answer. It remembers the last 10 turns for 12 hours (`reset` clears them).
- **Fast paths for small local models.** Workflow steps named with a record code ("start work on NCR-2026-018", "complete NCR-2026-014") are matched to the record's allowed actions without calling the model at all; if the step needs a reason, Biggie asks for it and uses the next message. Problem reports ("scaffold guardrail missing at Deck 4") are turned into a draft with one schema-constrained extraction call (Ollama `format` / forced tool call), and Biggie asks only for the required fields that are still missing.
- **Actions need the sender's YES.** The agent can draft a new record or a workflow step the sender's role allows; SANTRA then shows a draft card built from server data and saves or applies it only when the sender replies YES (NO cancels; drafts expire after 30 minutes). The confirmation is checked by the server, not the model, and permissions and record versions are checked again at that moment. Steps that need checklist evidence stay in the app.
- **Responsive.** Meta's webhook gets its 200 immediately; replies are produced in the background, one at a time per sender, with blue ticks and a typing indicator while Biggie works. If the model is slow or down, the sender still gets the rule-based reply. The explicit `create <register>: <title> | field=value` and `project PR-2026-014` commands keep working.
- **WhatsApp Centre** page shows channel configuration state, the AI agent in use, the public callback URL while the tunnel runs, registered phone users, message log (scoped so non-admins only see their own/authorized messages), a record-share composer and role-gated sending.

#### Going live with WhatsApp (free up to 1,000 replies a month)

1. In `.env`: set `WHATSAPP_ACCESS_TOKEN` (use a **System User** token with no expiry — Meta Business Settings → Users → System users → Generate new token, with `whatsapp_business_messaging` and `whatsapp_business_management`; the token on the API Setup page expires after about 24 hours), `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN` (any random string), `WHATSAPP_APP_SECRET` (Meta app → App settings → Basic → App secret), `WHATSAPP_WEBHOOK_PORT=3002`, `WHATSAPP_TUNNEL=cloudflared` and `OLLAMA_MODEL`.
2. Authorise each sender: add their phone number (with country code) to their account in **Users and access**, or list it in `WHATSAPP_AUTHORIZED_USERS`.
3. Run `npm run dev:full` and copy the printed `https://…trycloudflare.com/api/whatsapp/webhook` URL.
4. **First time only**, in the Meta app: WhatsApp → Configuration → Webhook → Edit, paste the URL and the verify token, then subscribe to the `messages` field.
5. From then on SANTRA keeps it working by itself: on every start it gives Meta the new tunnel URL (a phone-number webhook override — look for the `[meta] ✓` line), restarts the tunnel if it stops, and replaces it if the public URL stops answering. The **Free & always-on check** in the WhatsApp Centre shows whether Meta accepts the token, whether Meta delivers to this PC and how many of the month's free replies are used.

**Cost (Meta pricing since 1 October 2026):** messages your staff send are never charged. Biggie's replies inside the 24-hour window after a staff message are "service messages": each business phone number gets 1,000 delivered free per month, then Meta charges per message at its published rates. Without a payment method on the WhatsApp Business Account, Meta keeps delivering within the free 1,000 and simply stops delivering service messages for the rest of that month — no bill. Messages that SANTRA starts outside that window (for example alerts from `POST /api/whatsapp/send` to someone who has not written recently) need an approved message template and are charged per message; plain-text sends outside the window are rejected by Meta. See Meta's [pricing page](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) for current rates.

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
| `GET/POST /api/download-documents`, `DELETE /api/download-documents/:id`, `GET /api/download-documents/:id/download?disposition=inline\|attachment` | Uploaded documents per Downloads section (permits, checklists, audits, worker fitness, COSHH, monthly), listing, deletion and authenticated download / preview. Uploads extract and cache readable text for Biggie's content search; the list/upload responses omit extracted text and storage keys |
| `GET/POST /api/ai/conversations`, `GET/DELETE /api/ai/conversations/:id` | Previous Biggie conversations (non-admins only see their own) |
| `GET /api/ai/status` | Which engine answers (`engine: "rules"` for the built-in engine, `"model"` when a model is set up), the provider and model, and the number of knowledge topics; never returns a key |
| `GET /api/ai/briefing` | Today's briefing for the selected project from the records the role may see: a headline, up to 6 items (riskiest first, each with an optional action) and 4 suggested questions; `?page=` narrows it to the page the person is on, `?language=ta\|tanglish` |
| `POST /api/ai/chat` | Biggie's reply, built from the records the role may see, the safety knowledge base, the project's uploaded Downloads documents and the built-in Downloads forms; accepts `focusType` (the register on screen), `page` and `language`. `reply.meta` holds the answer's `sources`, `references` (record references, `kind: "document"` uploads with `documentId`, `fileName`, `mimeType`, `sectionId`, and built-in static forms with a public `url` and no `documentId`), `steps` ("What I checked"), suggested actions, an `ask` question with one-tap options, an optional draft `proposal` (saved only when the person confirms it) and `engine` / `provider` / `model` |
| `GET/POST /api/whatsapp/status`, `/api/whatsapp/send` | Channel status (including the AI agent, replies in progress and the public tunnel URL), message log and outbound record-share messages |
| `GET/POST /api/whatsapp/webhook` | Meta verification handshake and signed inbound Q&A / register submissions |
| `GET /api/notifications`, `POST /api/notifications/read` | Notifications and read state |
| `GET /api/audit` | Workflow events, activity trail and gate register, scoped to the caller |
| `GET /api/system` | Runtime checks, workspace totals and document storage status (driver, bucket, counts per storage driver) |
| `POST /api/system/backup` | Create a SQLite snapshot (`VACUUM INTO`) and upload it to cloud storage when configured (administrators only) |
| `GET /api/system/backups`, `GET /api/system/backups/:fileName/download` | List cloud + local snapshots and download one (administrators only) |
| `GET/PATCH /api/settings` | Organization settings (admin-only edits) |

Biggie's built-in engine works in four steps: `server/biggie-planner.mjs` works out what is being asked (and follow-ups such as "show me those" or "who closes it?" from the conversation), `server/biggie-records.mjs` reads only the records the person's role may see, `server/biggie-knowledge.mjs` searches `shared/safety-knowledge.json` (English, Tamil and Tanglish keywords, typo-tolerant), and `server/biggie-answers.mjs` writes the answer with its sources and one next step. Uploaded Downloads documents and the static built-in Downloads forms join at that stage through `server/biggie-documents.mjs` (static forms load through `server/download-catalogue.mjs`): it detects content questions, listing and handover requests, finds the best-matching document in the active project or the built-in catalogue by section, title, description, file name and extracted text (typo-tolerant, uploaded documents preferred, explicit `uploaded`/`library` requests scoped to project uploads), answers with quoted matching lines (with a check against the text, so figures are never invented), and returns an `Open` / `Download` reference (uploaded file id or static `url`) plus follow-up handling; `server/document-text.mjs` extracts readable text with Node's built-in zlib only. A test checks that every checklist line and figure in the knowledge base appears word for word in the repository's own permit forms and procedures. The optional model (`server/biggie-model.mjs`) treats that checked answer as its baseline, is grounded in the safety knowledge index (`knowledgeOutline()` in `server/biggie-knowledge.mjs`, all 87 topics, and `search_guidance` returns sourced guidance, checklists and procedures through `guidanceForModel()`) and reasons independently across twelve tools over the same role-limited records, workflows, safety guidance, project uploads and built-in forms (`search_guidance`, `search_download_documents`, `read_download_document` return sourced results). The ultra tools (`site_risk_intel`, `toolbox_talk`, `review_permit` in `server/biggie-intel.mjs`) compute a prioritised risk watchlist, a sourced toolbox talk and a permit checklist review deterministically from role-visible records, `shared/safety-knowledge.json` and the company permit checklists, so every reference, figure and limit comes from checked data. Its reply is discarded, and the built-in answer kept, if it names a reference or figure none of the context or tools gave it, claims to have saved, approved or sent anything, fails or times out. Without a model setting, no outside AI service is called and nothing leaves the server. When a register workspace or record sheet is open, the UI sends that register as `focusType`; a register named in the message takes priority, and a focus register the role cannot view is refused.

---

## Project structure

```
shared/
  registers.json   Single source of truth for all 76 registers (labels, modules, prefixes, statuses, fields)
  safety-knowledge.json  Biggie's safety knowledge base (87 topics, built from source-checked parts)
  downloads-catalogue.json  Static Downloads forms catalogue (6 sections, 19 available files) shared by the UI and Biggie
server/            Local API and SQLite store
  index.mjs        HTTP server, routes, auth middleware, WhatsApp webhook
  store.mjs        Schema, queries, gate and record logic, sessions, activity and WhatsApp tables
  seed.mjs         Sample dataset
  workflows.mjs    Workflow state machines and transition rules (incl. generic lifecycle)
  access.mjs       Roles, departments, project scope and capability policies
  identity.mjs     Role, department and demo-user definitions; password/token hashing
  registers.mjs    Register catalog loader, reference generator and metadata validation
  validation.mjs   Server-side validation helpers (per-register fields and form policy)
  ai.mjs           Biggie entry point (re-exports the planner and register focus detection)
  biggie-*.mjs     Biggie's engine: planner, records, knowledge search, answers, briefing, languages, document search/handover, risk intelligence/toolbox talks/permit review (`biggie-intel.mjs`), optional model
  download-catalogue.mjs  Built-in Downloads forms loader (public URL + extracted text, cached per process)
  document-text.mjs  Text extraction for download documents (text/CSV, PDF, DOCX, XLSX/XLSM, PPTX) with built-in zlib only
  deepseek.mjs     DeepSeek client and the unknown-reference check used on model replies
  whatsapp.mjs     WhatsApp Business Cloud API adapter, signature verification, typing indicator and inbound parsing
  agent.mjs        Provider-agnostic tool-calling loop (Ollama local / DeepSeek cloud) with fallback
  whatsapp-agent.mjs  WhatsApp agent tools (including safety knowledge lookup), knowledge-infused system prompt, draft cards and YES-confirmed execution
  object-storage.mjs  Zero-dependency S3-compatible object storage client (SigV4 via node:crypto + fetch)
  backup.mjs       SQLite VACUUM INTO snapshots, cloud upload, retention pruning and local fallback
  *.test.mjs       node:test suites (store, HTTP, agent, cloud storage + backups)
src/
  pages/           Route-level pages (dashboard, command centre, gate, onboarding, AI, reports, departments, users, WhatsApp, admin, record workspaces, …)
  components/      brand, ui, layout, records, analytics, ai (BiggieCompanion, Biggie3D and its lazily loaded biggie-scene, AiDrawer, AiChatPanel, BiggieBadge, biggie-tips)
  lib/             API client, types, registers, record-meta, navigation, app context, hooks, theme, utilities
  index.css        Tailwind v4 theme tokens and base styles
public/            Static Downloads files, brand icons, manifest, favicon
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
- **Grounded AI, local by default.** Biggie answers from the signed-in person's authorized records and the checked knowledge base, and invents nothing. A language model is used only when the administrator sets one up on the server; keys never reach the browser, drafts are only saved by a person, and any unverified reply falls back to the built-in answer.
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
