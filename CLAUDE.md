# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Homelabrrr is a self-service portal that puts a guardrail layer between users and raw Proxmox/FortiGate access. A React SPA (frontend) talks to an Express API (backend) that proxies to one or more Proxmox VE clusters and FortiGate firewalls. State lives in **PostgreSQL**, accessed through **Drizzle ORM** over **node-postgres (`pg`)** with a shared connection pool. Three Docker services: `postgres` (`postgres:17-alpine`), `backend` (Node/TypeScript), and `frontend` (Vite build served by nginx, which also reverse-proxies `/api/*` and websocket upgrades to the backend).

## Commands

The backend has a full test/lint/type-check surface (about 1,800 tests via `node --test`, `eslint`, and a strict type-check of the db layer), and GitHub Actions (`.github/workflows/ci.yml`) runs CI on every PR — see the README's "Tests and Build Checks". Day-to-day development is still done by running the two processes and exercising the UI.

Backend npm scripts: `npm start` (`node src/index.ts`), `npm run dev` (`node --watch src/index.ts`), `npm test` (`node --test`), `npm run lint` (`eslint src`), `npm run typecheck` (strict `tsc --noEmit` of the db layer), `npm run db:generate` (drizzle-kit), `npm run import-sqlite`, `npm run restore-backup`. The backend is **TypeScript run directly** — Node's native type stripping means there is no build step; `.ts` files are executed as-is.

The backend needs a reachable **PostgreSQL** and a `DATABASE_URL`. A throwaway local database:

```bash
docker run -d -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17-alpine
```

**Local dev (PowerShell — env vars in the shell before starting):**
```powershell
# Backend — needs env vars set in the shell before starting
cd backend
npm install
$env:DATABASE_URL="postgres://postgres:postgres@127.0.0.1:5432/postgres"
$env:SESSION_SECRET="dev-session-secret"
$env:SECRET_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef"   # exactly 32 bytes
$env:INITIAL_ADMIN_USERNAME="admin"
$env:INITIAL_ADMIN_PASSWORD="change-this-before-first-start"
npm run dev                  # backend on :3000 (node --watch src/index.ts)

# Frontend — separate shell
cd frontend
npm install
npm run dev                  # Vite on :5173, proxies /api + ws to :3000
```

The backend requires `DATABASE_URL`, `SESSION_SECRET`, and `SECRET_ENCRYPTION_KEY` or it throws on startup. On an empty DB it also requires `INITIAL_ADMIN_USERNAME`/`INITIAL_ADMIN_PASSWORD` to bootstrap the first admin. The test suite reads `TEST_DATABASE_URL` (defaults to `postgres://postgres:postgres@127.0.0.1:5432/postgres`) and also needs a reachable PostgreSQL.

**Production build:** `docker compose up -d --build` (needs a populated `.env`; frontend published on host `:8181`). It starts the `postgres` service and the backend waits for it to be healthy before migrating. Frontend build alone: `cd frontend && npm run build`.

## Backend architecture

- **ESM + TypeScript everywhere** (`"type": "module"`). Node 26 (`engines: >=26.0.0 <27`), run via native type stripping — no build step. Files are `.ts` and import specifiers carry the explicit `.ts` extension (e.g. `import { db } from './db/client.ts'`). Keep to erasable syntax only: no `enum`, `namespace`, or constructor parameter properties.
- **`src/index.ts`** is the entrypoint: `await initDatabase()` runs first (before any middleware is wired), then it wires Express routes, mounts the session middleware, and hosts the two **raw WebSocket proxies** (`/api/vnc` → Proxmox noVNC websocket, `/api/ssh` → `ssh2` shell). WS upgrades are authenticated by (a) origin check, (b) replaying the session cookie through the session middleware manually, and (c) a **single-use short-lived token** minted by the REST route and stored in an in-memory `Map` (`vncSessions`/`sshSessions`, exported from the route files). Tokens are marked `_consumed` on upgrade to block replay. On startup it also migrates any stored PuTTY `.ppk` SSH keys to OpenSSH format via the `puttygen` binary (installed in the backend Docker image).
- **`src/db/`** is the database package (it replaces the old `src/db.js`):
  - **`schema/*.ts`** — Drizzle table definitions, one file per area (`auth`, `infra`, `vms`, `network`, `web`, `workflows`, `ops`, `requests`, `energy`, `payments`, `powerControl`). Columns are snake_case (property keys match column names, so rows serialize straight into API JSON), booleans are real booleans, timestamps are `timestamptz`, structured data is `jsonb`, and binary is `bytea`. Table export names are camelCase.
  - **`client.ts`** — the shared `pg.Pool` and `drizzle` instance. Import `{ db }` from here everywhere; don't construct pools elsewhere.
  - **`migrate.ts`** — a tiny runner that applies the numbered SQL files in `backend/drizzle/*.sql` in order, inside one advisory-locked transaction, recording each in `schema_migrations`.
  - **`init.ts`** — `initDatabase()`: runs migrations, asserts the secret-encryption key, seeds the built-in roles, adopts legacy plaintext/`v1` secrets, reconciles interrupted operations, and bootstraps the first admin. Called once from `index.ts`.
  - **`sessionStore.ts`** — the Drizzle-backed express-session store (it replaced `better-sqlite3-session-store`; the prune timer is owned here so it stops cleanly on shutdown).
  - **`errors.ts`** — `isUniqueViolation(err)` / `isForeignKeyViolation(err)` branch on the PG SQLSTATE codes `23505`/`23503`, never on message text.
  - **`settings.ts`** — the sanctioned `getSetting`/`setSetting` upsert for the key/value `settings` table.
- **Schema changes**: edit `src/db/schema`, run `npm run db:generate` to emit a new numbered SQL file in `backend/drizzle/`, then **hand-trim it** — drizzle-kit output is a draft, not gospel (for example it re-emits the runner-owned `schema_migrations` table, which must be removed). The file applies on the next boot. **Never edit an already-applied migration**; add a new numbered file instead. There is no more inline `CREATE TABLE IF NOT EXISTS` / `try…catch ALTER` pattern.
- **SSH consoles outlive their socket.** `utils/sshConnect.ts` bridges a console, `utils/consoleResume.ts` keeps it for ten minutes when the browser vanishes (close code 1006, or 4000 from our own client). Every other close ends it. `POST /api/ssh/connect` with `resume` runs all access checks again, and the held console stays under `consoleSockets.ts`, so whatever ends an open console ends a held one. Each terminal keeps its last 256 KB of output, and the browser says how many bytes it received.
- **Files (SFTP)**: `routes/sftp.ts`. Every request goes through `resolveSession`, which checks the portal session and the access to the VM again. A short operation leaves its connection on the session for ten seconds (`utils/sftpSessions.ts`), so walking through folders does not sign in each time. Delete a session only through `sftpSessions`, because that also ends the connection. Uploads and the editor's `/save` share `receiveFile`: a temporary file beside the target, the old owner and mode, checks that the target did not change, then a rename. `/read` returns a small file with the hash that `/save` compares. Audit entries never contain a file name (`pathAuditMetadata`).
- **`src/proxmox.ts`** — multi-host Proxmox client. Every request resolves which registered `pve_hosts` row to use. Auth is a PVE API token (`PVEAPIToken=...`). TLS verification is per-host (`verify_tls`); `assertSecureTls` refuses insecure hosts unless `ALLOW_INSECURE_UPSTREAM_TLS=true`.
- **`src/fortigate.ts`** — FortiGate REST client (VLANs, policies, VIPs/port-forwards, DHCP, switch discovery).
- **`src/routes/*`** — one router per domain (`auth`, `admin`, `vms`, `ssh`, `sftp`, `provision`, `cloudimages`). Routers apply `requireAuth` at the top and gate individual handlers.
- **`src/scheduler.ts`** (off hours), **`src/rebootScheduler.ts`** (scheduled reboots), **`src/vmBackupScheduler.ts`** (automatic backups; the rules are pure, in `utils/backupPlan.ts`. It only ever deletes archives listed in the schedule's own `made` column, and follows manual backups too. Off by default: `utils/portalBackups.ts` decides, and while it says no, the portal starts and deletes no backups, reads no lists of backups on its own and reminds nobody, because Proxmox or a Proxmox Backup Server may look after them), **`src/alarmMonitor.ts`** (VM alarms; the rules are pure, in `utils/vmAlarms.ts`) and **`src/healthMonitor.ts`** (what needs attention without an alarm: looks at disks and backups every 15 minutes, at full disks again every 2, and keeps the answer in memory, so page views never ask Proxmox. The guest agent route hands it the disks it has just read (`noteDisks`), so the VM page never contradicts itself; rules in `utils/vmHealth.ts`, words in `frontend/src/utils/attention.js`) — background loops, started and stopped in `index.ts`. Rows that belong to a VM (`node` + `vmid`) must also be handled in `routes/migrate.ts` (repoint), `routes/vms/delete.ts` (clean up), `utils/vmidRetention.ts` (do not reuse the id) and `services/pveHostLifecycle.ts` (a host with such rows cannot be deleted; a test checks this one).
- **Whose address is it**: port forwards (`managed_vips`) and websites (`caddy_sites`) name a target address, not a VM, and a guest can report any address. Before showing somebody entries of others for an address, ask `confirmedAddresses` in `src/utils/vmExposure.ts` (used by `routes/vms/exposure.ts`). Where a new port forward leads is decided in `src/utils/portForwardTargets.ts`: the firewall's DHCP first, the address a member saved last. `createPortForward` in `routes/admin/portForwardCreate.ts` is the one way to make one.
- **Adding a member** (`services/members.ts`): `POST /admin/users` (password) and `POST /admin/invites` (link) take the same fields and both end in `createMember()`, as does the redemption in `routes/auth.ts`. Everything in the database happens in one transaction; the firewall comes after it, from the browser. Invite presets store a VM with its name, and `stillTheSameVms()` checks it again on redemption. Delegates never put VMs or networks in a link: whoever holds it can use it.
- **Notifications**: call `notify(event, payload)` from `src/utils/notify.ts` for anything people should hear about. It posts to the Discord webhooks and queues mail. Mail is private, so `mailAudience` there decides who may get an event; `src/utils/mailTopics.ts` maps events to the choices users have; `src/utils/mail.ts` has the SMTP settings and the outbox. `src/utils/mailTemplate.ts` renders the HTML and plain-text parts for every message, including the notice preview. Its inline styles are checked against `aaris-tokens.css` in `mailTemplate.test.ts`.
- **Requests**: `src/routes/requests.ts` stores what members ask for (`member_requests`), `src/utils/memberRequests.ts` has the kinds and their wording (the frontend's `utils/requests.js` repeats the list; a test keeps them equal), and `src/services/memberRequests.ts` decides who may answer and makes the change. It uses the functions the admin routes use (`src/services/memberGrants.ts`, `createPortForward`), so add a new kind the same way. `tellMember` in `src/utils/notify.ts` puts news for one person on their overview (`user_news`) and into their mail. A route that changes what somebody has calls `watchAccess` (`src/services/accessNews.ts`) first, and they are told what is different a few seconds later.
- **`src/utils/`** — cross-cutting helpers. Notably `secrets.ts` (AES encryption at rest, `enc:v2:<key-id>:` envelope), `audit.ts` (`logAudit`), `capacity.ts` (pre-flight node memory/storage checks), `cpuTopology.ts`, `vmTags.ts` (stamps owner/VLAN as PVE tags), `sshHostKey.ts` (host-key fingerprint verification), `sanitize.ts` (`sanitizeError` scrubs leaked details before returning 500s).

### node references — important
A "node" identifier in this codebase is **not** a bare Proxmox node name. Because VMIDs are globally unique across multiple clusters, nodes are encoded as `"<hostId>~<nodeName>"` (see `utils/nodeRef.js`, present in **both** backend and frontend). Always round-trip node values through `decodeNodeRef` / `encodeNodeRef` / `nodeLookupCandidates` rather than string-splitting by hand. DB lookups that match on `node` must try all `nodeLookupCandidates` (legacy rows may store the bare name).

### authorization model
Administrators bypass both layers except for personal VM assignments in SSH Workspaces.
- **Route middleware** (`middleware/auth.ts`): `requireAuth`, `requireAdmin`, and `requirePermission('can_manage_x', ...)` which passes if the user is admin OR any listed `can_*` column is `true`. The granular permission columns live on the `users` table.
- **VM-level access** (`utils/vmOps.ts` + `utils/vmAccess.ts`) uses `userCanPerformVmOp(userId, node, vmid, isAdmin, op)` with a key from `VM_OP_TIERS` in `utils/vmOps.ts` (tested in `vmOps.test.ts`). The four tiers are `read` (assignment OR `see_all_vms` OR `can_operate_all_vms`), `operate` (assignment OR `can_operate_all_vms` for power, console/SSH/SFTP, snapshots, backups, VLAN/hardware, DHCP), `own` (assignment or admin for delete, restore, snapshot rollback, cloud-init creds, lease renewal, schedule edits), and `assigned` (actual assignment even for admins). Add new operations to the table. `userCanAccessVm`/`userOwnsVm` remain for non-route callers.

- **Who is told whose VM it is** (`utils/vmDirectory.ts`): `ownerTeller` gives `mine` to everyone, owner names to people who see or hand out all VMs, and the account id (which makes the name a link) to user managers. `visibleVms` lists the VMs a person may open with their known addresses. Use these two instead of reading `vm_assignments` in a route; `components/VmOwners.jsx` shows the answer.

### security-sensitive behaviors (preserve these)
Session cookies are httpOnly/sameSite=lax/secure. TOTP 2FA with a `twoFactorEnrollmentOnly` session state that locks the user out of everything except 2FA setup. Login and 2FA attempts are rate-limited via the `login_attempts`/`two_factor_attempts` tables. All upstream secrets (PVE token secrets, FortiGate API keys, SSH private keys, TOTP secrets) are **encrypted at rest** — never store them plaintext; use `encryptSecret`/`decryptSecret`. WS upgrades verify origin against `ALLOWED_ORIGIN`.

## Frontend architecture

- **React 19 + Vite 8 + Tailwind 4 + React Router 7.** Plain JS/JSX, no TypeScript.
- **`src/api.js`** — the single axios instance (`baseURL: '/api'`, `withCredentials`). A response interceptor redirects to `/login` on 401. Import this everywhere; don't call axios directly.
- **Three contexts** wrap the app (`App.jsx`): `AuthContext` (current user + `permissions` map + loading), `ConsoleSettingsContext` (the user's SSH console settings) and `ConsoleSessionsContext` (the global multi-session VNC/SSH **console dock** — sessions that minimize/restore/tile/pop-out). Route guards `PrivateRoute`/`AdminRoute`/`AdminIndexRedirect` read from `AuthContext`; the 2FA-enrollment gate forces users to `/account`.
- **Console access** uses `@novnc/novnc` (VNC over the backend ws proxy) and `@xterm/xterm` (SSH). VNC has a clipboard "Paste" that types the clipboard into the guest as keystrokes (`utils/vncPaste.js`) — no guest agent needed. `hooks/useVncScreen.js` gives the screen the keyboard once it is connected; noVNC swallows every key, so Shift+F12 is the way out. The SSH console lives in `components/ssh/`: one websocket carries several terminals, each message naming its channel (`ch`, default `main`), plus `tmux` requests; `backend/src/utils/sshConnect.ts` is the other end. Scrolled back, tmux takes keys as commands and drops pasted text, and no key tells a command from a word, so the terminal asks tmux (`scrolled`) and offers a way back instead of guessing. Wheel, dragging, clipboard and link logic is pure and tested in `utils/terminalInput.js` and `utils/terminalLinks.js`; `utils/terminalCommands.js` finds the last command by its prompt. Console settings are listed twice, in `utils/consoleSettings.js` and the backend's `utils/consoleSettings.ts`; a test keeps them equal.
- **Files**: `components/SFTPBrowser.jsx` holds the state and the requests; the path field, the list, the editor and the image preview are in `components/files/`. Their logic is pure and tested in `utils/remotePath.js` (paths, suggestions, Tab), `utils/folderCache.js` (each folder is fetched once), `utils/fileList.js` and `utils/fileText.js` (UTF-8, line endings, indentation). It stays mounted while the terminal covers it, so nothing in it may open a dialog or take keys while `active` is false. A console that holds an unsaved file reports it with `onUnsaved`; whatever closes the console asks first (`UNSAVED_FILE`).
- **SSH keys** are uploaded or made by the portal (`createKeyPair`, `ssh_keys.created_here`; only those can be downloaded). `components/ssh/PutKeyOnVm.jsx` gets one onto a VM through `POST /api/vms/:node/:vmid/cloudinit-credentials` with `keepSshKeys`. Cloud-init then runs as if for a new VM: it also makes new server keys, so the saved fingerprint has to be read again, and it sets the password from the portal again.
- **Saved commands** (`saved_commands`, `/api/preferences/commands`, `components/ssh/SavedCommands.jsx`) are typed into shells, so API tokens may not touch them and `utils/savedCommands.ts` refuses control characters.
- **Console shortcuts** are in `utils/consoleShortcuts.js`, with the list behind the "?": Alt+Shift with a letter, because shells and browsers leave those alone. A workspace hears them first and passes on what concerns one server as `tabRequest.action`.
- **Phones** are a first-class target, Firefox for Android before Chrome. `utils/touchDevice.js` has the questions to ask: `useTouch()` (fingers) for input and target sizes, `usePhone()` (too small for windows and sidebars) for layout. In CSS, use `pointer-coarse:` and `max-sm:`. Nothing may depend on hover alone. `Table` turns each row into a card there, so nothing scrolls sideways.
  - xterm.js has no touch support of its own and holds back composed words until they are finished. `components/ssh/touchTerminal.js` replaces both: it compares the hidden text field before and after each edit (`utils/touchTyping.js`) and turns fingers into scrolling, selecting and taps (`utils/touchGestures.js`). `components/ssh/KeyBar.jsx` sends the missing keys (`utils/touchKeys.js`; `utils/keyBar.js` has the list, and the order each device keeps in its own storage), Shift among them because a phone keyboard does not report it, and must never take the focus, or the phone closes its keyboard. `components/VncKeys.jsx` does the same for VNC.
  - Do not focus a terminal from code on a touch screen unless `keyboardOpen()`: that pops up the keyboard.
  - `index.html` asks for `interactive-widget=resizes-content`, so `h-dvh` ends above the keyboard. `useUncovered()` is the fallback for Safari.
- **Without a mouse or a screen**: `Layout.jsx` has the "Skip to content" link and moves the focus to the heading of a page that opens, unless the page has put it somewhere itself. `Modal` keeps the focus in the dialog, and waits for a button that is disabled while it works (`utils/modalFocus.js`), so keep the state of a form in the component that renders the `Modal`. Every field needs a label (`Field`, `htmlFor` or `aria-label`), an error `role="alert"`, and hidden file inputs `sr-only` instead of `hidden`. A terminal swallows Tab and Esc; Ctrl+Shift+F is the way out, and `TerminalView.jsx` shows it when the keyboard brought the focus there.
- **Installable app**: `public/manifest.webmanifest`, `public/icons/`, `public/sw.js` (an offline page only, never cache the portal), `utils/installApp.js` and `components/InstallApp.jsx`. Firefox has no install prompt a page can open, so the steps are written out. `nginx.conf` sets the caching: `/assets/` for a year, the rest always fresh.
- **Pages** split into user pages (`src/pages/*`) and admin pages (`src/pages/admin/*` under `AdminLayout`). Standalone routes exist for popped-out consoles (`/vnc/:node/:vmid`, `/ssh/:node/:vmid`).
- **SSH workspaces** at `/ssh` list the signed-in user's projects and assigned VMs. Use `vm.ssh.workspace` for directory, connection, socket and workspace SFTP checks. `/ssh/:workspaceId` keeps one `SSHSessionPanel` mounted per launched server. The two visible panes in a split share a single keyboard focus. `frontend/src/utils/workspaceLayout.js` handles pane and server order, and the divider (`ratio`, left out for two halves). The API under `/api/ssh/workspaces` stores layouts and optional presets by user with a revision check. Layouts reference SSH configuration IDs so they follow migrations and cannot resolve a newly reused VMID. Keep the saved format in `backend/src/utils/sshWorkspace.ts` and `frontend/src/utils/workspaceTerminals.js` free of credentials, output, activity markers and transient tmux IDs.
- **Minimized SSH workspace** lives in `WorkspaceRoutes` in `App.jsx`, keyed by the signed-in user. It keeps the same workspace mounted beside the route outlet. The hidden workspace still receives output and saves edits. Only the foreground page should capture shortcuts, focus, clipboard writes or the router's navigation blocker. The SSH button of an assigned VM (`assigned` in the VM status) calls `OpenInWorkspace`, which goes to the minimized workspace or `/ssh` with the server in the history state, unless the Console tab has a live console: that one would end with the page, so then it opens a window; `SSHWorkspacesPage` adds it there, asks for the first sign-in, or falls back to `/ssh/:node/:vmid`.
- **Search** (Ctrl+K, `components/search/`): `GET /api/search` (`routes/search.ts`) answers once with everything the person may open, and `utils/portalSearch.js` matches, ranks and marks it in the browser. Each list in that answer must follow the rule of the page it leads to, and `routes/search.test.ts` checks that a member gets nothing that is not theirs. A new page only needs its link in `utils/navSections.js`. Inside an SSH workspace Ctrl+K switches servers, in any other terminal it belongs to the shell. A link to one row of a list (`/admin/vlans?network=12`) is marked with `hooks/useLinkedRow.js`.
- **Where something needs an administrator**, do not write "ask an admin": put an `AskButton` (`components/requests/`) there, with what the page already knows filled in. `ErrorCallout` does it by itself when somebody has reached their own limit.
- **VM page**: `pages/VMPage.jsx` holds the header and the tabs (`/vm/:node/:vmid/:tab?`); each tab is a file in `pages/vm/`, built from the `Section`, `Panel`, `Row`, `Fact` and `Button` pieces in `components/sections.jsx`. Use those for anything new there and on settings pages. The console tab stays mounted so its session survives a tab change. Proxmox only confirms that it has started on something: follow it with `utils/polling.js` and say how it ended (`utils/powerAction.js` watches the VM, `utils/snapshots.js` with `GET …/snapshot-tasks/:upid` the task). Ask with `useConfirm()` before anything that interrupts the VM or cannot be undone.
- **API guide**: the tokens page lists what each scope may call. `backend/src/utils/apiTokenCalls.ts` has the calls, the scope of each comes from `WRITE_RULES` in `apiTokenScopes.ts`, and a test fails when a listed call no longer exists or is for the browser only.
- **Changelog**: the sidebar changelog panel imports the repo-root `CHANGELOG.md` directly via Vite's `?raw` (`import ... from '../../../CHANGELOG.md?raw'`) and parses it client-side (`utils/changelog.js`). The frontend Dockerfile copies `CHANGELOG.md` into the build context. When you ship a user-visible change, add a dated `## YYYY-MM-DD — Title` entry to `CHANGELOG.md`.
- **Screenshots in the changelog**: any changelog entry that touches the UI/UX **must include a screenshot** of the changed screen. Capture it from the running app (the Playwright setup in `frontend/screenshots/` runs the UI against a mocked API, or ask the user for one), save it as `docs/screenshots/changelog/YYYY-MM-DD-<slug>.png`, and add it under the entry's bullets as its own line: `![<what it shows>](docs/screenshots/changelog/YYYY-MM-DD-<slug>.png)`. The parser collects these lines into `entry.images`; the panel shows an **Example** button that opens them in a popup (the images are never inlined in the list). The frontend Dockerfile copies that folder into the build context, so a new image needs no Dockerfile change. Backend-only or invisible changes need no screenshot.

- **Screenshots in pull requests** are a separate rule, with a "before" image as well: see [Pull request description](#pull-request-description).

## Design language

`aaris-design-language.md` says how the portal looks and speaks, and which part in `frontend/src/components/` is for what. Read it before building UI. The values are in `aaris-tokens.css` and nowhere else; `frontend/tailwind.config.js` maps Tailwind's class names onto them, so `gray-400` means something else for text than for a border. `src/designTokens.test.js` measures the contrast, `src/designRules.test.js` finds controls, colours and dates written by hand. The VM page is the reference. `aaris.css` is the same look for projects without Tailwind.

## Conventions

The full contract for converted modules lives in [`backend/docs/postgres-conventions.md`](backend/docs/postgres-conventions.md) — read it before touching the db layer. In short:

- Match existing style: ESM + TypeScript with `.ts` import specifiers, **async Drizzle** calls (always `await`ed), one router per domain, one axios instance, node values always encoded/decoded via `nodeRef`.
- Run multi-statement work in a transaction: `await db.transaction(async (tx) => …)`, and put **every** statement on `tx` (not the outer `db`).
- Detect a duplicate with `isUniqueViolation(err)` from `db/errors.ts` — never string-match the driver message. Use real booleans (not `0`/`1`), `Date` objects for timestamps, and plain objects for `jsonb` columns.
- Change the schema by editing `src/db/schema`, running `npm run db:generate`, hand-trimming the new numbered SQL file under `backend/drizzle/`, and letting it apply on boot. Never edit an applied migration; add a new numbered file.
- Return errors through `sanitizeError` on 500 paths; log meaningful admin actions with `logAudit`. `middleware/mutationAudit.ts` also records every changing request as `api_mutation`, but the audit page leaves those rows out until asked, so a change without its own `logAudit` is easy to miss.
- Local commands are shown in PowerShell; the DB is PostgreSQL (`$env:DATABASE_URL=...`).

## Project workflow

How a change goes from idea to production. These rules apply to every coding agent; `AGENTS.md` points here.

### Issues

- Work that is not done right away gets a GitHub issue: what happens, where (file or screen), how to check it, and the likely fix if known. A change the owner asks for directly needs no issue.
- Label it with its kind (`bug`, `enhancement`, `documentation` or `tech-debt`) and the areas it touches (`security`, `ux`, `accessibility`, `reliability`, `ops`). Security issues start with the severity: `[LOW] Cloning only moves net0 to the chosen VLAN`.
- A problem found along the way that does not belong in the current pull request gets its own issue, mentioned in the pull request.

### Branches and commits

- Branch from an up-to-date `main`. Never push to `main`.
- Name the branch `<kind>/issue-<number>-<slug>`, or `<kind>/<slug>` without an issue. Kinds: `fix`, `feat`, `refactor`, `ui`, `docs`, `test`, `ci`, `chore`. A branch name assigned by the tool (`claude/...`) is fine too.
- One topic per pull request.
- Titles and commit subjects say in plain English what changes, without a `feat:` or `fix:` prefix: "Let VM owners remove a data disk".

### Before opening a pull request

- Run the checks for every package you touched (README, "Tests and Build Checks"). For the frontend that includes `npm run e2e`.
- A bug fix comes with a test that fails without it. New behaviour comes with tests.
- Update what the change makes outdated, in the same pull request: `CHANGELOG.md` for anything a user can notice, `README.md` for features, setup and required privileges, `.env.example` and the README table for environment variables, and this file for commands, architecture and rules.

### Pull request description

`.github/pull_request_template.md` has the layout. Remove sections that do not apply; do not leave them empty.

- **Issues first.** `Fixes #12` closes the issue on merge and needs the keyword for each one: `Fixes #12, fixes #13`. Use `Part of #12` when work remains.
- **What and why**, including behaviour that changes for existing users.
- **Before and after screenshots for every change to the UI.** Same screen, same data, same window size, side by side in a table. Something new only has an "after".
  - Use the mocked API with demo data. This repository is public: no real host names, addresses or user names.
  - "Before" is the UI without your change. Capture it from `main` before you start, or check out the commit your branch started from.
  - "After" is normally the changelog screenshot. Save "before" as `docs/screenshots/pull-requests/YYYY-MM-DD-<slug>-before.png`, not in the `changelog` folder, because everything there is bundled into the app.
  - Link images by commit: `https://raw.githubusercontent.com/jonarihen/Homelabrrr/<commit sha>/docs/screenshots/...`. Relative paths do not load in a description, and branch links break when the branch is deleted. Open the pull request afterwards and check that every image loads.
- **Before deploying:** whatever the owner has to do first, such as a new environment variable, a Proxmox privilege, a migration that takes long, or reinstalling the deploy script.
- **Testing:** what ran and the result, and what was not tested. That is usually a live Proxmox, FortiGate or Caddy host, so say it.

### Merging and deploying

- **Merging deploys to production.** `.github/workflows/deploy.yml` pulls `main` and rebuilds the containers as soon as a pull request is merged. Nobody has to run `git pull` or `docker compose` on the server. A backend restart drops open SSH and VNC sessions.
- The owner merges. An agent does not merge or approve unless the owner asks for that pull request.
- Merge only when CI is green and "Before deploying" is done. `main` has no branch protection, so GitHub does not stop a red merge.
- The work is finished when the "Deploy to production" run has succeeded and the issues are closed. Report a failed deploy right away.
