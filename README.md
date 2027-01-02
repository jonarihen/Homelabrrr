<div align="center">

# Homelabrrr

**A self-service portal with guardrails for Proxmox and FortiGate.**
Hand your VMs, VLANs and port forwards to other people without handing over the keys.

[![CI](https://img.shields.io/github/actions/workflow/status/jonarihen/Homelabrrr/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/jonarihen/Homelabrrr/actions/workflows/ci.yml)
[![React](https://img.shields.io/badge/frontend-React%20%2B%20Vite-61dafb?style=flat-square&logo=react&logoColor=white)](#stack)
[![Node.js](https://img.shields.io/badge/backend-Node.js%20%2B%20Express-339933?style=flat-square&logo=node.js&logoColor=white)](#stack)
[![PostgreSQL](https://img.shields.io/badge/database-PostgreSQL-4169e1?style=flat-square&logo=postgresql&logoColor=white)](#stack)
[![Proxmox VE](https://img.shields.io/badge/compute-Proxmox%20VE-e57000?style=flat-square&logo=proxmox&logoColor=white)](#stack)
[![FortiGate](https://img.shields.io/badge/network-FortiGate-ee3124?style=flat-square&logo=fortinet&logoColor=white)](#stack)
[![Docker Compose](https://img.shields.io/badge/deploy-Docker%20Compose-2496ed?style=flat-square&logo=docker&logoColor=white)](#quick-start)

[Screenshots](#screenshots) · [Features](#highlights) · [Architecture](#architecture) · [Quick start](#quick-start) · [Security](#security-model) · [Changelog](CHANGELOG.md)

<img src="docs/screenshots/dashboard.png" alt="Homelabrrr dashboard: a user's VMs and containers with live CPU and RAM, lease and power-schedule badges" width="860">

</div>

Homelabrrr is a web portal for running a self-service Proxmox environment with FortiGate-backed networking.
Users get assigned VM/LXC access, browser VNC, browser SSH, SFTP file access, provisioning, and account management.
Admins get a single interface for Proxmox hosts, FortiGate firewalls, VLANs, policies, port forwards, assignments, users, and audit history.

It is built for homelab deployment behind a reverse proxy such as Nginx Proxy Manager.
The frontend serves internal HTTP, and TLS is expected to terminate at the proxy layer.

## The pitch

Raw Proxmox and FortiGate access is all-or-nothing. Homelabrrr sits between your users and those platforms and only exposes what each person is allowed to touch:

- **Users** see their own VMs, pick from approved images and VLANs, and open a console in the browser.
- **Admins** keep Proxmox and FortiGate as the source of truth, with quotas, leases, roles and an audit log on top.
- **Everything is guard-railed**: secrets are encrypted at rest, 2FA and passkeys are supported, and every meaningful action is audit-logged.

## At a glance

| | | |
| --- | --- | --- |
| **Compute**<br>Multi-host Proxmox, VM + LXC, snapshots, backups, power schedules, leases | **Access**<br>Browser VNC and SSH, SFTP, multi-session console dock | **Provisioning**<br>Cloud images, templates, from-scratch ISO builds, quotas, capacity checks |
| **Networking**<br>VLANs, FortiGate sync, port forwards, DHCP and IP reservations, workflows | **Publishing**<br>Caddy reverse-proxy sites with Let's Encrypt certs | **Governance**<br>Roles, invite links, API tokens, Discord notifications, audit log |

## Screenshots

Captured from the real UI against a mocked API with generic demo data (see [Regenerating screenshots](#regenerating-screenshots)).

| My VMs | VM detail |
| --- | --- |
| ![My VMs dashboard](docs/screenshots/dashboard.png) | ![Overview tab of a VM](docs/screenshots/vm-detail.png) |
| **Deploy from a cloud image** | **VLANs (admin)** |
| ![Deploy a VM from a cloud image](docs/screenshots/deploy.png) | ![VLAN management](docs/screenshots/vlans.png) |

<details>
<summary><b>Port forwarding (admin)</b></summary>

![FortiGate port forwarding](docs/screenshots/port-forwarding.png)

</details>

## Why This Exists

Most homelabs end up split across several tools:

- Proxmox for compute
- FortiGate for networking
- spreadsheets or notes for assignments
- ad-hoc access management

This project pulls those into one interface so users can work inside guardrails instead of getting raw platform access.

## Highlights

<details open>
<summary>Full feature table</summary>


| Area | What you get |
| --- | --- |
| VM & LXC access | Assigned VM/container listing, status/actions, browser VNC, snapshots, backups grouped by storage (with PBS encryption/verification status), and file-level backup restore |
| Search | **Ctrl+K** (Cmd+K on a Mac, a button on phones) finds pages, VMs by name, number, address or owner, and for those who may see them users, networks, forwarded ports, websites and hosts. Owners, VMs, networks and forwards link to each other |
| Power schedules | Per-VM automatic stop/start windows (e.g. stop 23:00, start 08:00 on weekdays) enforced by a minute-granularity background loop: graceful shutdown with a hard-stop fallback, timezone- and day-aware evaluation, manual-override-wins semantics, a "skip tonight" one-off, and a "sleeps 23:00–08:00" badge on the card/detail page — every action audit-logged |
| Automatic backups | Off until an administrator switches them on under **Operations**, so they never get in the way of Proxmox backup jobs or a Proxmox Backup Server. Then: one schedule per VM: every day or on chosen days, at a time in any timezone, to a storage the person may use, keeping the newest 1 to 14. Runs on the Proxmox host, two at a time per node, and is made up for when the portal was away for less than 6 hours. Only backups the schedule made are ever deleted, and only after a newer one has worked. The owner hears when one fails. It stops, and says why, when the person who set it up loses the VM or the storage |
| Start with host | Owners decide whether a VM starts when its host boots (Proxmox `onboot`). Switched off when the VM's lease expires |
| Scheduled reboots | One-off or repeating, in any timezone, carried out by the Proxmox host. Optional hard reset when the guest does not shut down in 5 minutes; skipped when more than 15 minutes late |
| Cloud-init recovery | Owners of a cloud-init VM can self-service **reset the cloud-init password and/or SSH public key** (picked from stored keys or pasted), with an inline reboot to apply — no admin round-trip, no secret ever stored |
| On your phone | Installs as an app from Firefox or Chrome, with an SSH client made for touch: key bar, scrolling, selecting and pinch to zoom, and shells that survive putting the phone away |
| Console workflow | Floating multi-session SSH/VNC console dock with minimize/restore, tiling, pop-out tabs, and clipboard paste into VNC (typed into the guest as keystrokes, no agent needed) |
| SSH & SFTP | Browser SSH terminal, uploaded encrypted keys, host-key verification, and a file browser over SFTP with a path field that completes, a text editor, image previews, sorting, filtering and multi-select |
| Provisioning | Deploy straight from a cloud image, clone a template, or build a VM from scratch / from an available ISO — from-scratch is available to admins and to users holding the **Create VMs** permission (non-admins are pinned to the default bridge and self-assigned the VM) — all with CPU topology validation, `cpu=host`, VLAN picker, GB-based memory, pre-flight capacity checks (node free memory + storage space), per-user resource quotas (cores/memory/storage, enforced on creation and hardware upgrades), and a live step-by-step deployment progress stepper |
| Cloud images | Managed cloud image catalog (Ubuntu/Debian/Rocky presets or custom URLs) as the provisioning source: deploy a new VM directly from an image with `import-from` (no static template needed), configuring guest user, SSH keys, and DHCP/static network via cloud-init on first boot; optional one-click conversion to a reusable template remains (requires a storage with the Import content type; PVE 9) |
| ISO catalog | Download installer ISOs by URL — Proxmox fetches them onto a storage as `iso` content with live download-progress polling; list with size/status and remove (deletes the PVE volume and the row). Same SSRF URL guard as cloud images; ready ISOs feed the from-scratch create-VM picker |
| VM leases | Per-VM expiry so the lab doesn't fill with zombie VMs: a lease starts at provisioning, owners see a countdown ("Expires in 12 days") and renew in one click. They get a message when 3 days are left and when the lease has ended. A background sweep gracefully stops (never deletes) expired VMs, then surfaces them in an admin reclaimable list after a grace period. Admins set the default duration/grace, exempt infra VMs, and adjust/extend any lease |
| Networking | VLAN management with user-scoped access, FortiGate sync, managed/tagged-only VLAN modes, DHCP lease visibility, and IP reservations |
| Tag auto-sync | Owner + VLAN tags are re-stamped on every VM automatically in the background on a schedule (default every 6h), correcting drift from raw PVE tag edits, renamed VLANs, or migrations — with an admin pause switch (persists across restarts), a configurable interval, live force-sync progress, and last-run / per-VM-failure visibility |
| Port forwarding | FortiGate WAN/VIP policy creation with scoped access for assigned VMs and VLANs; starts from a VM with that VM and a free outside port filled in |
| Website publishing | Self-service reverse-proxy publishing through an external Caddy server: DNS-validate a domain against the homelab WAN IP, push an `@id`-tagged route via the Caddy admin API, let Caddy obtain a Let's Encrypt cert, and attach the synced cert to the FortiGate SSL/SSH inspection profile — with per-user ownership and upstream-target restrictions |
| Provisioning workflows | Configurable per-firewall workflow engine driving VLAN/port-forward/policy provisioning: reorder, toggle, and parametrize whitelisted steps (or add a raw `/api/v2/` call), preview the exact API calls with a dry-run, and view a per-run log. Defaults reproduce the built-in sequences exactly; deprovision is artifact-based (removes what a run created, in reverse), and failed runs roll back |
| Multi-host | Multiple Proxmox hosts with globally unique VMIDs across all connected clusters |
| Storage exposure | Admins pick which Proxmox storage pools users may deploy onto, per host; hidden pools vanish from the provisioning dropdowns and are rejected server-side. Every pool is exposed by default, so nothing changes until you restrict one |
| Node maintenance | Soft-drain a Proxmox node before a planned reboot/upgrade: new provisioning to it is blocked with a clear reason, the node is greyed out in pickers, an Overview notice is auto-published for every user, and health shows amber "maintenance" (not red "down"). Running VMs are untouched, and maintenance can auto-expire at a set end time |
| Admin delegation | Role-based access control: named roles bundle the granular permission flags (hosts, firewalls, port forwards, VLANs, policies, templates, users, assignments, audit log, VM hardware, provisioning, read-only VM visibility, fleet-wide VM operation). A role fully defines its holder's permissions; users without a role use per-user flags |
| Onboarding | **Add member** is one form: role or permissions, limits, networks (also a new one, set up on the firewall), VMs and required 2FA. It ends with either a one-time **invite link**, where the person chooses their own password, or a generated password, and a text to send that says how to get in, what they have and where to start. The database part is all or nothing |
| Notifications | Discord webhook notifications for deployments, backups, leases, node health, notices, and security events — configured per channel with per-event routing, a send-test button, encrypted webhook URLs, and per-user opt-out |
| Mail | Private notifications through any SMTP server with TLS (Proton Mail preset). Users confirm their address with a code and choose maintenance, critical alerts, announcements and finished work; each user only gets what concerns their own VMs. Undelivered mail is retried for a day. HTML messages share the portal design and include a plain-text alternative. |
| Needs attention | Works without any setup: the overview, the cards in My VMs and the VM page say when a disk is 85% full (95% is urgent; a disk with more than 100 GB free counts from 95% and is never urgent), when there is no backup from the last 14 days (only with automatic backups switched on), when a lease ends within 3 days, and when a VM did not start again after off hours or a planned reboot. Members see their own VMs, administrators all. The portal looks every 15 minutes, every 2 minutes at VMs with a full disk, and whenever the page of a VM reads its disks. It says nothing about what it cannot read |
| Requests | Members ask for higher limits, a port forward, access to a VM or network, a permission or anything else from where they miss it. Whoever could make the change by hand sees the request on the overview and in the menu, can give less than asked for, and approves it with the same checks, or declines with a reason. The answer waits on the overview and is mailed if mail is set up; new requests can go to a Discord channel. People are told in the same place when somebody changes their VMs, networks, role, limits or permissions |
| VM alarms | Personal alarms per VM with own limits: disk (guest agent), memory, processor, stopped, started, rebooted, and planned reboots that failed. Sent by mail or to a shared Discord channel that an administrator opened for them |
| API tokens | Personal `Authorization: Bearer` tokens for scripting (curl, cron, CI) with explicit least-privilege scopes, optional expiry, one-time secret display, live owner permissions, and full audit attribution |
| Security | Session auth, TOTP plus WebAuthn/passkeys and one-time recovery codes, active-session revocation, origin/CSRF checks, login throttling, versioned encryption keys, upstream TLS enforcement, SSH target/host-key checks, and outcome-aware audit logging |

</details>

## Power & Energy (private)

An optional, private feature set for an owner who wants to see and manage what the lab's physical servers cost to run. Every part starts disabled and does nothing until an administrator configures it. No simulated data is ever shown as real.

- **iLO telemetry.** Per physical node (Admin → PVE Hosts → Edit Host → Hardware / iLO), a read-only HPE Redfish connection to iLO 4/5 collects input watts, the Power Regulator mode and bounded health data. Watts are integrated into 15-minute buckets and Copenhagen-local daily totals. Credentials are encrypted, the iLO's self-signed certificate is pinned by its SHA-256 fingerprint after you confirm it (CA verification is also supported), and repeated credential rejections pause collection before the iLO locks the account.
- **Power modes.** A weekly Copenhagen schedule (preset: High Mon–Fri 16:00–02:00 and Sat–Sun 12:00–22:00, Low otherwise), optional DKK/kWh price cap/boost rules with hysteresis, time-bounded manual overrides, per-node and global pause, and an external-change hold. Only the runtime Min/Dynamic/Max regulator setting is ever written. Every change is claimed, audited and verified by read-back, and live control needs a separate capability test, reauthentication and explicit enablement.
- **Electricity data and cost.** An ElOverblik Customer API import of one selected meter (whole-household scope by default; never counted as server use), dated contracts and tariffs, cached Energi Data Service spot prices including the published curve through the end of tomorrow, optional extra-load estimates, monthly previews and forecasts, immutable finalized statements, and private bill records.
- **Private support.** Optional PayPal one-off and monthly support from invited members, recorded only after verified provider readback. It never changes access or quotas. Sandbox and live are kept separate, and manual bank transfer is a confirmed fallback.
- **Energy & Budget dashboard** (`/energy`). An aggregate, alias-only member view of power, cost and funding, with no hardware addresses, meter IDs or contributor identities.

Everything here was verified with fixtures, fakes and throwaway databases only, never against a live iLO, ElOverblik account or PayPal account. Work through the live verification checklist before relying on it.

**Docs:** [Power & Energy operator runbook](backend/docs/power-energy-runbook.md) (rollout order, defaults, rollback, live checklist) · [ElOverblik](backend/docs/eloverblik.md) · [Energy dashboard, contracts and refunds](backend/docs/energy-dashboard.md) · [PayPal support](backend/docs/paypal-support.md) · [Ko-fi support](backend/docs/kofi-support.md)

## UI Overview

<details>
<summary>Every user and admin page</summary>

### User side

- `Overview` — what needs attention on your VMs, each with a link to the tab that solves it, and the notices. Administrators can use **New notice** to write a plain title and a body with Markdown headings, bold, lists and HTTP or HTTPS links. Raw HTML is shown as text. **Preview** shows the portal, HTML email and plain-text email before **Publish** sends to subscribers. Editing an existing notice only updates the portal.
- `My VMs` — assigned VM/LXC inventory with search by name, number or address, filter, sort, selection, and bulk actions. People who see every VM also see whose each one is, search by owner, and filter for theirs and nobody's
- `New VM` — deploy directly from a cloud image (no template needed), template-driven cloning for permitted users, and build-from-scratch (from an available ISO) for admins and users with the **Create VMs** permission, each with a live deployment progress stepper. The form names the lease the VM gets and what happens when it ends
- `Websites` — publish a domain through the homelab reverse proxy: DNS check → route pushed to Caddy → Let's Encrypt cert → cert attached to FortiGate SSL inspection, shown as a live step-progress flow; users see and manage only their own sites
- `Requests` — ask an administrator for something and see the answers; for those who can answer, the open requests of others
- `VM Detail` — tabs for overview (usage, lease, guest agent), graphs, console (VNC and SSH), networking (VLAN, address reservation, guest addresses, port forwards, websites and public addresses that lead to the VM, SSH connection), snapshots and backups, power, alarms, and settings (hardware, guest agent, credentials, delete); owners may grow a disk of their VM within their storage quota, also without the **Edit VM hardware** permission; snapshots and power actions are followed until Proxmox is done with them; backups are grouped per storage location and show encryption, verification, and protection status for PBS-backed stores. The QEMU guest agent can be switched on and configured here, and its data (OS, disk space, addresses, logged-in users) is shown when it runs. Cloud-init VMs you own also get a **Reset credentials** action to set a new password / SSH key (with an inline reboot to apply)
- `Power Schedule` — from a VM's detail page, set an automatic stop/start window (stop time, start time, active days, timezone) so idle VMs sleep overnight; manually starting inside the off-window keeps the VM up until the next scheduled stop, and a "skip tonight" button skips just the next shutdown
- `Console Dock` — multiple VNC/SSH sessions that can be minimized, restored, tiled, or popped out to standalone tabs; VNC consoles take the keyboard as soon as they are connected (Shift+F12 leaves the screen) and have a Paste button that types the clipboard into the guest (SSH terminals take native browser paste)
- `SSH console` — signs in by itself with saved details, several shells per connection, clickable links, a menu that copies the last command or its output, and a browser for the VM's tmux sessions (only tmux itself is needed on the VM). Theme, font, scrolling and clipboard behaviour are personal settings under Account → SSH console
  - **Commands**, or **Alt+Shift+R**, opens your saved commands: search them, and put one at the prompt or run it at once. **Save the last command** takes it out of the terminal. They are kept per person on the server, as plain text, so leave passwords and tokens out. API tokens cannot read or change them.
  - Scrolled back in a tmux session, its keys are tmux commands (`/` searches, `q` ends it). **Jump to the end** over the terminal leads back to the prompt, and pasting does that by itself.
  - Without a mouse: Tab and Esc go to the server, **Ctrl+Shift+F** leaves the terminal for its search field, and Esc comes back. **Screen reader support** in the settings announces the output and makes it readable line by line.
- `SSH Workspaces` — open several servers in one browser tab at `/ssh`. Pick **New workspace**, then open hosts from **My servers**. Selecting a host keeps the others connected. Opening SSH from the directory on the home page uses **Quick access**. Use **Set up SSH** to configure a VM first.
  - Only VMs assigned to you appear in **My servers**, even for administrators and fleet operators. Restoring a minimized workspace checks those assignments again before showing terminals. If that check fails, choose **Retry verification**. After reassignment, a saved server appears as unavailable.
  - **SSH** and **Files** on the page of a VM assigned to you open it here: in the minimized workspace, or else in the last one. **Minimize**, or Back, leads back to the VM with the shells still connected. While the Console tab of that page has a console open, they open in a window instead, so that it goes on, and leaving the page asks before it closes your shells. The arrow beside the button opens the console alone in a new browser tab. For somebody else's VM, an administrator or operator gets that console in a window instead.
  - **Resume** restores the last autosaved layout. **Save preset** keeps a separate starting layout. **From preset** replaces the current layout with that snapshot. Visible panes connect initially. **Connect all** tries the other available servers and respects each sign-in prompt.
  - **Minimize** leads back to the page you came from, or to Overview, and keeps the workspace connected while you browse the portal in this tab. Choose **Restore SSH** in the sidebar or the workspace name in the mobile header to return. A dot marks new output. Minimizing again takes you back to the page you restored from. **← Workspaces** closes the connections and returns to the list. Signing out, reloading or closing the browser tab also disconnects plain shells.
  - On a wide screen, **Split view** opens a second server alongside the first one. Select a pane to focus it, then pick a server to replace it. **Single view** keeps the focused server visible. Drag the line between them, or focus it and use the arrow keys; a double click makes two halves again. **Swap sides** trades their places. On small screens only one pane is shown and the desktop split stays saved.
  - Drag servers or drag tabs within a server to reorder them. The pencil beside the server name sets a workspace-specific color and environment label. A dot marks new output on a hidden tab until you view it.
  - **Ctrl+K** opens **Quick switch** for assigned servers and their tabs. **Search the portal instead** leads from there to the rest of the portal and keeps the workspace connected. This shortcut takes precedence over the shell's Ctrl+K in workspaces. Use **Ctrl+Shift+↑/↓** to change servers and **Ctrl+Shift+←/→** to change tabs. Focus a sidebar entry or tab and use **Alt+Shift** with the corresponding arrows to move it. **Alt+Shift** with a letter does the rest: **N** new shell, **F** Files, **C** copy the last output, **R** saved commands, **S** split view, **X** swap sides. **?** lists the shortcuts.
  - When the connection breaks off, because a phone was put away, a laptop slept or the network changed, the portal keeps your shells running for ten minutes. The console comes back by itself, with the output it missed. Closing a console, signing out, losing access to the VM or restarting the backend ends them at once. Reloading the page also starts plain shells fresh, and each says so in its first line. A tmux tab reattaches by name under the same SSH account and host key. If the session has ended you can start a new one. Closing a tab detaches from tmux. **Account → SSH console → Start in tmux in workspaces** opens or creates a named session on new workspace servers where tmux is installed.
  - Layouts are private to the account and synced through PostgreSQL. They contain no SSH credentials or terminal output. A server added in another browser tab joins a workspace that is open here with its next change. There are up to 32 workspaces per user, 24 servers per workspace and 8 terminals per connection.
- `On a phone` — the portal installs as an app, made for **Firefox for Android** first and for Chrome too. Open the menu in the portal and choose **Install app**; it shows the steps for your browser. In Firefox that is **⋮ → Add app to Home screen**. It needs HTTPS and a normal (not private) tab. On an iPhone, use **Share → Add to Home Screen**.
  - A key bar under the terminal has Esc, Tab, Ctrl, Shift, arrows, the saved commands and more behind **···**. **Console settings → Key bar** changes which keys are on it and in what order, per device. Tap Ctrl, Alt or Shift for the next key, twice to lock it. Hold an arrow to repeat it. Shift and then Enter on your keyboard sends Ctrl+J, a new line in Codex and Claude Code.
  - Drag to scroll, also in less, vim and tmux. Hold a word to select it and drag the grips to extend it. Pinch to change the text size, which is kept per device. Tap to type, or tap a link to open it.
  - The server name at the top switches servers, **+** opens a shell or tmux session, **⋮** has files, copying, search and settings. Android's Back minimizes a workspace instead of closing it.
  - Use **Write or paste text** for long commands or dictation, or when the browser blocks pasting.
- `SSH Keys` — the keys browser SSH and SFTP sign in with: uploaded ones, or Ed25519 keys the portal makes in one click. A new VM gets one by default. The SSH console offers to put a key on a VM that does not have it yet (through cloud-init, with a restart), or shows a line to paste through VNC. The private half of a key made here can be downloaded after confirming the password
- `Account` — password and TOTP management, named passkeys, one-time recovery codes, active-session revocation, scoped personal API tokens, and notifications: your mail address, what you get by mail, and whether Discord may mention your VMs

### Admin side

- `PVE Hosts` — multi-host Proxmox registration with status monitoring, per-host **storage pool exposure** toggles (choose which pools users may deploy onto), and per-node **maintenance mode** (soft drain): a Drain button per node takes an optional reason and expected end time, blocks new provisioning to that node, auto-publishes an Overview notice (which names the reader's own VMs on that node), and shows the node amber; maintenance lifts itself at the end time or when ended manually
- `Templates` — register source VMs with auto-populated defaults from Proxmox config; cloud image catalog with downloads used as the direct provisioning source (deploy VMs straight from an image) plus optional one-click cloud-init template builds; and an ISO catalog to download installer ISOs by URL for from-scratch installs
- `Firewalls` — FortiGate registration, VDOM/link settings, WAN settings, and managed-switch discovery
- `Workflows` — per-firewall, per-trigger provisioning flows (VLAN provision/deprovision, port-forward create/delete, policy create/delete): drag-to-reorder step cards, per-action parameter forms with a variable picker, enable/disable and continue-on-error toggles, subnet-derivation setting, a dry-run preview of the exact API calls, and a run-log viewer
- `VLANs` — managed or tagged-only network definitions, subnet data, the members and VMs on each network, and FortiGate sync
- `Policies` — visual traffic mesh (a plain list on phones) plus address/service object management for admins; a policy can use the common services and every service object of the firewall
- `Port Forwarding` — WAN VIP and firewall policy management, scoped for delegated users; each forward links to the VM it leads to and its owner, for those who may open them
- `Assignments` — VM and VLAN-to-user mapping, grouped per user with unassigned VMs listed first; unassigned VMs can be claimed for your own account (per VM, or all at once — handy for fleets that predate the portal); owner + VLAN are stamped as Proxmox tags on each VM so ownership is visible in the PVE UI too. A **PVE Tag Auto-Sync** card runs the fleet-wide tag sync automatically in the background (default every 6h) and lets an admin pause/resume it, change the interval, and force an on-demand sync with live progress and last-run / failure visibility
- `Users` — **Add member** (see `Invites` for the link), accounts, role assignment (or per-user permissions when no role is set), resource quotas (max cores/memory/storage) with live usage, VM/VLAN assignments, personal API token oversight (list/revoke), lockout unlocks, and enforced 2FA
- `Invites` — the links made with **Add member**: role/permissions, quotas, VLAN access, VMs, expiry, and optional required-2FA. Track open/used/expired/revoked invites, and revoke unused ones. A VM that belongs to somebody else by the time a link is used, or is another VM by then, is not handed over, and the list says so. Links made by delegated user managers give a basic account only. Tokens are stored hashed and every generate/consume/revoke is audit-logged
- `All Websites` — register the external Caddy server (admin API URL, optional auth, TLS verify), set the homelab WAN IP (manual or auto-read from the linked FortiGate), pick the SSL/SSH inspection profile, and see every published site with its owner (with reassignment)
- `Roles` — named permission sets (built-in Administrator/User plus custom roles); editing a role updates every user holding it
- `VM Leases` — set the default lease duration + grace period, review every VM's lease with owner and live status, renew/adjust/extend any lease, exempt infra VMs, run the expiry sweep on demand, and backfill leases onto VMs that predate the feature; expired-past-grace VMs are highlighted as reclaimable
- `Notifications` — set up the mail server and send a test; add Discord webhooks, choose which event types each one receives, and send a test message; webhook URLs are encrypted at rest and all changes are audit-logged
- `Audit Log` — who did what, when and from which address; filter by person, VM or target, action and day, and export the same selection as CSV. The technical entry kept for every changing request is hidden until you ask for it
- `Operations` — interrupted Proxmox task reconciliation, encrypted backup/restore-verification status, PostgreSQL retention/maintenance, and secret-key rotation planning
- `Changelog` — recent platform changes shown from the sidebar for every signed-in user

</details>

## Architecture

```mermaid
flowchart LR
    U[Browser] --> RP[Reverse Proxy / TLS]
    RP --> FE[Frontend<br/>React + Vite + Nginx]
    FE --> BE[Backend<br/>Express + WebSocket proxy]
    BE --> DB[(PostgreSQL)]
    BE --> PVE[Proxmox VE API]
    BE --> FGT[FortiGate API]
```

## Stack

- Frontend: React 19, Vite 8, Tailwind CSS 4, React Router 7
- Backend: Node.js 26 (ESM + TypeScript, run directly via native type stripping — no build step), Express 5, `ws`, `ssh2`, `busboy`
- Database: PostgreSQL 17, accessed through **Drizzle ORM** over **node-postgres (`pg`)** with a shared connection pool (encrypted secrets at rest)
- Auth: Drizzle-backed PostgreSQL session store, rate-limited login/2FA, TOTP, WebAuthn/passkeys, recovery codes, and scoped bearer tokens
- Console access: Proxmox VNC websocket proxy via noVNC, plus browser SSH via `xterm.js`
- File access: SFTP over `ssh2`, sharing the SSH credential and host-key verification flow
- Integrations: Proxmox VE API (multi-host), FortiGate REST API
- Deployment: Docker Compose (three services — `postgres` + backend + frontend/nginx)

## Screens and Flow

The current UI is built around a left navigation shell with focused task pages:

- VM dashboard for daily user operations
- docked/floating VNC and SSH sessions with standalone tab routes
- SFTP file browsing inside connected SSH sessions, or directly with **Files** on the VM page: type or paste a path with Tab completion, edit text files up to 1 MB in place, and download or delete several files at once
- VM detail pages with IP reservation, snapshot, backup, restore, and hardware-edit workflows
- admin pages split into Infrastructure, Networking, and Access sections
- a visual policy mesh for understanding VLAN relationships

See the [screenshots](#screenshots) above.

### Regenerating screenshots

The images in `docs/screenshots/` are produced by a Playwright script with a fully mocked API (no backend or real hosts needed):

```bash
cd frontend
npm ci && npx playwright install chromium
npm run screenshots        # writes docs/screenshots/*.png at 1440x900
```

The script lives in `frontend/screenshots/` and is not part of `npm run e2e`.

## Port Forwarding Notes

A port forward needs no SSH configuration. The address it leads to comes from the firewall's DHCP (the reservation, else the current lease), then from a public address an administrator assigned to the VM, and only then from the address saved for the SSH console, if neither the portal nor the firewall knows that one for another VM. What the guest reports about itself is never used.

Managed custom port forwards are named with the target service port and protocol, for example `Minecraft - Custom 25565/tcp`.
The created FortiGate policies use the same base name through the existing `PF: ...` policy prefix.

Compatibility with existing installs:

- existing managed VIPs and policies are not renamed or migrated
- old names such as `Minecraft - Custom` continue to be listed, deleted, and cleaned up by their stored `vip_name` and `service_name`
- new custom forwards can target the same VM when the internal port/protocol is different
- duplicates are blocked for the same firewall, internal IP, internal port, and protocol
- the WAN external port/protocol must still be unique on the firewall

## API Tokens

Personal API tokens let you script against the portal without a browser session or 2FA prompt. Create one under **Account → API Tokens** (name + optional expiry); the plaintext secret is shown **once** — copy it then. Only its SHA-256 hash is stored. The page also has the address of the API, a `curl` line with the new token to try it, and the usual calls for each scope.

Use it with a standard `Authorization: Bearer` header:

```bash
# List the VMs your account can see
curl -H "Authorization: Bearer hlr_your_token_here" https://portal.example.com/api/vms
```

A token is limited twice: by its selected scopes (`read`, `vm:operate`, `infrastructure:write`, or the deliberately high-risk `admin`) and by its owner's live permissions, VM ownership, and quotas. Infrastructure writes cover cloud images/ISOs, notifications, portal notices/links, public IPs, websites, and workflow configuration; mutations below `/api/admin` always require the `admin` scope as well as the owner's matching permission. Existing pre-scope tokens migrate to `read` only. Revocation or a user permission change takes effect immediately, and every token request is attributed in the audit log as `username (token: <name>)`.

Identity endpoints reject token auth regardless of scope: users, roles, permissions, invites, passwords, passkeys, recovery codes, sessions, and 2FA remain interactive-session only. Sensitive browser mutations ask for the password and current TOTP again when the 15-minute re-authentication window has expired. VNC/SSH console websockets also remain session-only. Admins can list and revoke any user's tokens from **Users → Manage → API Tokens**.
## Website Publishing (Caddy + FortiGate SSL inspection)

Homelabrrr can drive an **external [Caddy](https://caddyserver.com/) reverse proxy** so users publish their own websites without an admin hand-editing the Caddy config. Caddy runs bare-metal on its own VM; Homelabrrr manages it entirely through the **Caddy admin API** (default `:2019`).

### How it works

1. An admin registers the Caddy server once on **Admin → All Websites** (admin API URL, optional auth, TLS-verify), links a FortiGate, and sets the **homelab WAN IP** (typed manually or auto-read from the linked FortiGate's WAN interface / stored external IP). Optionally the admin picks the FortiGate **SSL/SSH inspection profile** to wire certs into.
2. A user opens **Websites**, enters a domain, and picks an upstream target (address + port).
3. Homelabrrr resolves the domain's **A record** (following CNAMEs) and checks it matches the homelab WAN IP. On a mismatch it says exactly what to point where.
4. It builds the reverse-proxy route **JSON server-side** from the validated fields and pushes it to Caddy as an `@id`-tagged route (`homelabrrr-<site-id>`), so each site is created/updated/deleted individually and Homelabrrr **never touches a route it did not create**.
5. Caddy obtains a **Let's Encrypt** certificate for the domain. The Caddy host runs [`caddy-forticertsync`](https://github.com/jonarihen/caddy-forticertsync), which syncs every issued/renewed cert into the FortiGate certificate store automatically.
6. Homelabrrr finds the synced cert and attaches it to the FortiGate **SSL/SSH inspection profile** (`firewall/ssl-ssh-profile`, `server-cert`) so inbound inspection presents the real certificate.

The whole flow is shown as a live step-progress stepper (DNS → route pushed → cert issued → inspection wired → live), and each step's state is persisted so it survives a page refresh.

### What "live" means

A site is marked **live** only after Homelabrrr has made a real HTTPS request to the published domain and seen it answer. Two checks stand between "the admin API accepted the route" and that badge:

- **Conflict detection.** After pushing, the live route array is read back. Caddy evaluates each server's routes in order and a `reverse_proxy` site block is `terminal`, so the *first* route matching a hostname wins — and `POST …/routes` appends. A hand-written Caddyfile block for the same hostname therefore always beats a route pushed later. When one is found, the site is marked **conflict** with the winning route's upstream named in the stepper. That foreign route is never deleted or rewritten (Homelabrrr only ever touches its own `@id`-tagged routes) — remove or rename the block on the Caddy host, reload, and hit **Retry**.
- **Reachability probe.** One HTTPS request is sent straight to the registered Caddy server's address on `:443`, with the TLS SNI and `Host` header set to the published domain — the equivalent of `curl --resolve`. Public DNS is deliberately not used: the record points at the WAN IP, and many homelab routers don't support NAT hairpinning, so a DNS-based probe would fail from inside the network for reasons unrelated to the site. The failure modes stay separate: a 502 is *your upstream* being down, an untrusted certificate is Let's Encrypt issuance still running, a refused connection is the Caddy host. Published sites are re-probed every `WEBSITE_RECONCILE_INTERVAL_MS`, so a site that breaks later drops to **warning** on its own and returns to **live** when it recovers.

### ⚠️ Route durability: admin-API routes are not persistent

Routes pushed through the Caddy admin API live **only in Caddy's running config**. The stock systemd unit

```
ExecStart=/usr/bin/caddy run --environ --config /etc/caddy/Caddyfile
ExecReload=/usr/bin/caddy reload --config /etc/caddy/Caddyfile --force
```

rebuilds the whole config from the Caddyfile on both `systemctl restart caddy` **and** `systemctl reload caddy` — including an unattended package upgrade of Caddy. Every route Homelabrrr pushed is dropped, with no error anywhere.

Two things mitigate this, and it is worth knowing which one you are relying on:

- **Reconcile loop (API mode, automatic).** Every `WEBSITE_RECONCILE_INTERVAL_MS` (default 5 min) Homelabrrr re-pushes any managed route missing from the live config, and the re-push is conflict-checked exactly like a publish. **Admin → All Websites** shows a drift banner, and **Sync** runs it on demand. This means published sites come back by themselves — but there is a window between the reload and the next tick during which they are down.
- **Caddyfile snippet sync (SSH, durable).** Configure an SSH target on the Caddy server and Homelabrrr instead maintains `/etc/caddy/homelabrrr.caddy` on the Caddy host — imported once from the main Caddyfile with `import /etc/caddy/homelabrrr.caddy` — regenerating it on every publish/update/delete, running `caddy validate` (rolling back on failure), then `caddy reload`. The routes then live in a real file and survive restarts outright, so the reconcile loop skips these servers. This is the recommended mode for anything you care about.

Caddy's `--resume` flag is deliberately *not* used: it makes `autosave.json` the source of truth and causes legitimate Caddyfile edits to be silently ignored on restart, which trades one silent failure for another.

### Guardrails

- **Ownership** — users see and manage only their own sites; admins see all sites with the owner shown and can reassign ownership.
- **Upstream restriction** — a non-admin may only proxy to a target they own: the IP of a VM assigned to them, or an address inside one of their VLAN subnets. Admins are exempt.
- **Domain uniqueness** — a domain already published by another user cannot be claimed again.
- **No raw config injection** — users never submit Caddyfile/JSON; the domain is validated against a strict hostname regex and the upstream against IP/host + port validation, and the route JSON is assembled server-side.
- **Rate limiting + audit** — DNS-validation checks are rate-limited, and every site create/update/delete and every ownership assignment is written to the audit log.
- The **`can_manage_websites`** permission (grantable per user or via a role) gates the admin surface (server registration, all-sites view, assignment, WAN-IP config). Any authenticated user can publish their own sites once a Caddy server is registered.

### ⚠️ Secure the Caddy admin API

**The Caddy admin API is unauthenticated by default.** Anyone who can reach `:2019` has full control of Caddy's configuration. Before registering it:

- Bind the admin API to an interface on a **management VLAN** that only Homelabrrr's backend can reach (Caddy's `admin` directive `listen`), **not** `0.0.0.0`.
- Or front it with **mTLS / a token-checking reverse proxy** and register that endpoint (Homelabrrr can send a `Bearer`/`Basic`/raw `Authorization` header — encrypted at rest — for such a fronting proxy).
- **Never** expose `:2019` to the internet or any untrusted network.

Registered Caddy credentials, like all upstream secrets, are encrypted at rest. If the admin API URL is `https://` with a self-signed cert, TLS-verify can only be disabled when `ALLOW_INSECURE_UPSTREAM_TLS=true` is set (same policy as Proxmox/FortiGate).

## Quick Start

### Automatic deployment from GitHub Actions

The workflow in `.github/workflows/deploy.yml` deploys after a pull request is
merged into `main`. It can also be started manually from the Actions tab. A
dedicated self-hosted runner on the production server, labeled
`homelabrrr-production`, receives jobs over an outbound connection to GitHub;
the server does not need to expose SSH or another inbound management port.

The unprivileged runner account may only invoke the root-owned
`/usr/local/sbin/homelabrrr-deploy` command through `sudo`. That command refuses
to overwrite tracked local changes, pulls `origin/main` with `--ff-only`, and
runs `docker compose up -d --build`. Keep the production `.env` on the deployment
host; the workflow does not copy or replace it.
That script also pulls newer PostgreSQL minor releases and base images before building. Reinstall it after it changes:

```bash
sudo install -o root -g root -m 0755 deployment/homelabrrr-deploy /usr/local/sbin/homelabrrr-deploy
```

**Self-hosted runners and public repositories:** CI runs on GitHub-hosted runners, and the production runner should be
the only self-hosted one registered. Under *Settings → Actions → General*, require approval for **all** external
contributors' workflows. Making the repository private, or replacing the runner with a timer on the host that runs the
deploy script, removes the dependency on that setting.

### Prerequisites

- Docker Engine with the Docker Compose plugin
- A Proxmox VE API token and network reachability from the backend container. Guest agent data needs `VM.GuestAgent.Audit` on that token (`VM.Monitor` on Proxmox VE 8), and changing the agent's settings or start with the host needs `VM.Config.Options`
- A DNS name and TLS-terminating reverse proxy for normal production use
- FortiGate, Caddy, Discord, an SMTP server, and Proxmox host SSH access only when using the features that depend on them

### 1. Create your environment file

```bash
cp .env.example .env
```

Then set at least:

- `SESSION_SECRET` to a long random value, for example from `openssl rand -hex 32`
- `SECRET_ENCRYPTION_KEY` to a separate 32-byte base64, hex, or raw text key, for example from another `openssl rand -hex 32` invocation (used to encrypt secrets at rest)
- `ALLOWED_ORIGIN` to your public portal URL
- `COOKIE_SECURE` only if you need to opt out: session cookies are marked `Secure` by default, set `COOKIE_SECURE=false` only for plain-HTTP dev setups

Do not start with any `replace-with-...` or `change-this-...` placeholder still present.

If the database is brand new and empty, also set:

- `INITIAL_ADMIN_USERNAME`
- `INITIAL_ADMIN_PASSWORD`

Those bootstrap values are only used to create the first admin account on first run.
After the first successful sign-in, remove `INITIAL_ADMIN_PASSWORD` from `.env` and recreate the backend container so the bootstrap password is no longer present in its environment. There is no forced first-login password change, so change the admin password from `Account` after signing in.

### 2. Build and start

```bash
docker compose up -d --build
```

The frontend is published on `http://localhost:8181` by default.
The liveness and readiness checks are available through the frontend proxy at `http://localhost:8181/api/health/live` and `http://localhost:8181/api/health/ready`. Container health uses readiness; liveness intentionally checks only that the process can answer HTTP.

That localhost URL is useful for a health check, but login cookies remain `Secure` in the production configuration. If you intentionally access the portal directly over plain HTTP for a local-only test, use `ALLOWED_ORIGIN=http://localhost:8181`, `COOKIE_SECURE=false`, and `TRUST_PROXY=1`; restore the production values before exposing it through a TLS proxy.

### 3. Put it behind a reverse proxy

Recommended model:

- TLS terminates at Nginx Proxy Manager or another reverse proxy
- the proxy forwards traffic to the frontend container
- the frontend nginx container proxies `/api/*` and websocket upgrades to the backend over the internal Docker network

By default, the frontend is published on port `8181` and bound to `127.0.0.1` (loopback only, matching `.env.example`).
Set `FRONTEND_BIND_ADDRESS=0.0.0.0` if the reverse proxy runs on another host and needs to reach the UI directly.
Firewall port `8181` to that proxy when you do: a client that reaches it directly passes only one real proxy, so with
`TRUST_PROXY=2` it can choose the source address the portal records and rate-limits by.

### 4. Counting your proxies (`TRUST_PROXY`)

`TRUST_PROXY` must equal the number of proxies between the client and the backend. Every proxy appends one
entry to `X-Forwarded-For`, and the backend walks back exactly `TRUST_PROXY` entries to decide who the client
is. Count each hop that touches the request — the bundled frontend nginx always counts as one:

| Topology | Hops | `TRUST_PROXY` |
| --- | --- | --- |
| clients → bundled nginx on `:8181` | nginx | `1` |
| clients → external reverse proxy (NPM, Caddy, Traefik) → bundled nginx | proxy + nginx | `2` *(recommended, the default)* |
| clients → Cloudflare → external reverse proxy → bundled nginx | CDN + proxy + nginx | `3` |
| a load balancer added in front of any of the above | +1 per extra proxy | add `1` |

Get it wrong and nothing visibly fails — but the portal records the proxy's address instead of the client's,
which makes the audit log's IP column useless and turns the per-account login lockout into a global one that
anyone can trip for everyone.

**Verify it:** sign in and open **Account → Connection**. It shows the address the portal sees for you, the
hop count that arrived, and whether it matches `TRUST_PROXY`. If the address shown is not your real public
IP, the value is wrong. The same data is available at `GET /api/health/client-ip` (requires authentication),
and the backend logs a one-time warning on startup traffic when the numbers disagree.
### 5. Configure encrypted, verified, off-host backups

Everything Homelabrrr knows lives in the PostgreSQL database inside the `pg_data` volume. `docker compose down` keeps that volume; `docker compose down -v` **deletes it**.

The backend takes an online `pg_dump --format=custom` snapshot, encrypts it with AES-256-GCM into a `homelabrrr-<stamp>.dump.enc` archive, and copies it to a separate destination. Every backup authenticates the staging artifact and fully restores the decrypted off-host copy with `pg_restore --exit-on-error --single-transaction` into a uniquely named disposable database. Applied migration and critical table row counts must match the same exported snapshot used by `pg_dump`; concurrent application writes do not cause false mismatches. Only successful restore, sanity checks, and database cleanup allow a backup to be marked verified. No application downtime is required. (`pg_dump`/`pg_restore` come from the `postgresql17-client` package baked into the backend image.)

The `DATABASE_URL` role needs `CREATEDB` and enough temporary disk space on the PostgreSQL server for a full database copy. Restore verification has a 30-minute timeout. Permission, restore, sanity-check, or cleanup failures mark the run as an error, remove its encrypted artifacts, and do not advance the last full-restore timestamp. If cleanup cannot complete, the run detail identifies the `homelabrrr_verify_<random>` database requiring administrator cleanup; never drop the live database. A hard process/server crash can also leave a disposable database behind.

Set these before enabling backups:

```dotenv
BACKUP_ENCRYPTION_KEY=a-separate-random-secret-at-least-32-characters
BACKUP_RETENTION_DAYS=14
BACKUP_INTERVAL_MS=86400000

# Local staging; this may stay on the Docker host.
BACKUP_HOST_PATH=./backups

# Production: use a NAS/remote-filesystem mount or a directory continuously
# replicated to object storage. Do not leave this on the application host.
BACKUP_OFFSITE_HOST_PATH=/mnt/nas/homelabrrr
```

Keep `BACKUP_ENCRYPTION_KEY` in a password manager or secrets system separate from the database, staging directory, and off-host destination. Scheduled failure/success events use the existing configurable backup notification channels. **Admin → Operations** shows whether backups are configured, the last outcome/failure reason, size, and the last successful full-restore time (even if a later run failed); it can also run one immediately. Historical TOC-only verification runs are labelled `toc_checked`, not full-restore verified.

Keep `SECRET_ENCRYPTION_KEY` (and any `SECRET_ENCRYPTION_PREVIOUS_KEYS`) with the backup key as well: the database stores PVE tokens, FortiGate keys, SSH keys and TOTP secrets encrypted with it, so a restored database is unusable without the matching keyring. The backend logs `secrets_undecryptable` at startup when stored secrets don't match the configured key.

#### Disaster-recovery restore

Restore is a two-step operation: `restore-backup` turns the encrypted archive back into a decrypted, TOC-checked plain `pg_dump` custom-format file (this alone does not verify its data), and then `pg_restore` loads that file into a **new, empty database** — never over a live one.

1. Secure a copy of the encrypted `.dump.enc` artifact and the separate backup key.
2. Decrypt and verify it to a plain `.dump` file. The restore command refuses to overwrite an existing target and reads the archive's table of contents before reporting success.

   ```bash
   docker compose run --rm \
     -e BACKUP_ENCRYPTION_KEY="$BACKUP_ENCRYPTION_KEY" \
     backend npm run restore-backup -- \
     /app/backups-offsite/homelabrrr-YYYY-MM-DDTHH-MM-SS.dump.enc \
     /app/data/db-restored.dump
   ```

3. Create a fresh target database and load the decrypted archive into it with `pg_restore` (drop ownership so it re-owns to the connecting role). Do this against a **new** database, not the live one:

   ```bash
   # e.g. create homelabrrr_restored on the same server, then:
   pg_restore --exit-on-error --single-transaction --no-owner --no-privileges --dbname="postgres://homelabrrr:$POSTGRES_PASSWORD@127.0.0.1:5432/homelabrrr_restored" \
     ./data/db-restored.dump
   ```

4. Point the backend at the restored database (set `DATABASE_URL` to it, or promote it to the primary name once verified), start the backend, then check readiness and sign in:

   ```bash
   docker compose up -d backend
   curl --fail http://127.0.0.1:8181/api/health/ready
   ```

Never discard the original database until users, upstream credentials, and a fresh backup have all been verified against the restored copy.

## Local Development

Docker Compose is the normal deployment path. For local frontend/backend development you need a reachable PostgreSQL — a throwaway one is a single command:

```bash
docker run -d -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17-alpine
```

Then start the backend (TypeScript runs directly — no build step):

```powershell
cd backend
npm install
$env:DATABASE_URL="postgres://postgres:postgres@127.0.0.1:5432/postgres"
$env:SESSION_SECRET="dev-session-secret"
$env:SECRET_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef"
$env:INITIAL_ADMIN_USERNAME="admin"
$env:INITIAL_ADMIN_PASSWORD="change-this-before-first-start"
npm run dev            # node --watch src/index.ts, backend on :3000
```

In another shell:

```powershell
cd frontend
npm install
npm run dev
```

Vite proxies `/api` and websocket traffic to `http://localhost:3000`.

## Tests and Build Checks

The repository has package-level lint/test/type-check/build scripts, Playwright coverage for route authorization, and a GitHub Actions workflow. The backend test suite (about 1,800 tests via `node --test`) talks to a real PostgreSQL: set `TEST_DATABASE_URL` (default `postgres://postgres:postgres@127.0.0.1:5432/postgres`) and have a reachable server — the throwaway `docker run … postgres:17-alpine` from [Local Development](#local-development) is enough.

```bash
cd backend
npm ci
npm run lint
npm run typecheck               # strict type-check of the db layer
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres npm test

cd ../frontend
npm ci
npm run lint
npm test
npm run build
npm run e2e
```

CI (`.github/workflows/ci.yml`) repeats those checks against a `postgres:17-alpine` service container and builds both production images on every pull request. The supported runtime is Node.js 26. Production Docker bases are deliberately pinned to exact patch tags — the `FROM` lines in `backend/Dockerfile` and `frontend/Dockerfile` are the source of truth, and CI runs the same Node.js patch release; Dependabot proposes reviewed updates for npm, Docker, Docker Compose, and GitHub Actions dependencies.

## Environment

Example values live in [`.env.example`](.env.example).

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string the backend uses. In Docker Compose it is assembled from `POSTGRES_*` and points at the bundled `postgres` service; set it directly to use an external database instead |
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | Database name, role, and password for the bundled `postgres` service; `docker-compose.yml` also reads them to build `DATABASE_URL` (a password is required) |
| `PG_POOL_SIZE` | Maximum connections in the backend's shared `pg` pool (default `10`) |
| `SESSION_SECRET` | Session signing secret |
| `SECRET_ENCRYPTION_KEY` | 32-byte master key for encrypting secrets at rest; accepted as base64, 64-char hex, or exactly 32 bytes of raw text |
| `SECRET_ENCRYPTION_KEY_ID` | Stable identifier embedded in new ciphertext (default `primary`); choose a new ID when rotating the key |
| `SECRET_ENCRYPTION_PREVIOUS_KEYS` | JSON object or comma-separated `id=key` keyring used only to decrypt and transactionally rotate legacy ciphertext |
| `ALLOWED_ORIGIN` | Exact public browser origin allowed for CORS and websocket upgrades |
| `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGIN` | Passkey relying-party hostname and exact browser origin (normally derived from `ALLOWED_ORIGIN`) |
| `COOKIE_SECURE` | Marks auth cookies as `Secure` (default `true`; set to `false` only for plain-HTTP local dev) |
| `TRUST_PROXY` | Number of proxy hops in front of the backend (default `2`: external reverse proxy + bundled nginx; set `1` if clients reach port 8181 directly) — see [Counting your proxies](#4-counting-your-proxies-trust_proxy) |
| `ALLOW_INSECURE_UPSTREAM_TLS` | Break-glass override for self-signed Proxmox, FortiGate and mail server certs (default `false`). For a self-signed Proxmox host, prefer pinning its certificate under **Admin → PVE Hosts** (Fetch certificate → confirm): only that host is affected and no flag is needed |
| `NODE_EXTRA_CA_CERTS` | Path to a PEM bundle of private CAs the backend should trust in addition to the public ones (standard Node.js variable, read at start). Use it when your Proxmox/FortiGate/Caddy certificates are issued by an internal CA: mount the bundle into the backend container (e.g. `./certs/lab-ca.pem:/certs/lab-ca.pem:ro` under `volumes:`) and set `NODE_EXTRA_CA_CERTS=/certs/lab-ca.pem` in its `environment:`. Hosts then keep **Verify TLS certificate** on |
| `ALLOW_INTERNAL_IMAGE_URLS` | Allow cloud-image and ISO downloads from internal/reserved addresses, e.g. an internal mirror (default `false`) |
| `PORTAL_BASE_URL` | Absolute portal URL used for "open in portal" links in mail and Discord embeds, and as the HTTPS origin for PayPal return URLs and webhook registration and for the Ko-fi webhook URL shown in the admin panel (falls back to `ALLOWED_ORIGIN`; Discord links omitted if neither is set) |
| `PAYPAL_RECONCILE_INTERVAL_MINUTES` | PayPal reconciliation interval in minutes (default `360`, range 15–1440); a startup pass runs after boot |
| `MAX_SITES_PER_MEMBER` | How many websites a member without website-management rights may publish (default `10`) |
| `PORT_FORWARD_RESERVED_PORTS` | Comma-separated external ports restricted users may not forward on the shared WAN address (default: SSH, mail, web, firewall and Proxmox management ports) |
| `PAYPAL_WEBHOOK_RATE_LIMIT_PER_MINUTE` | Per-client limit on the PayPal webhook ingress (default `120`); throttled events are redelivered by PayPal |
| `PAYPAL_WEBHOOK_GLOBAL_RATE_LIMIT_PER_MINUTE` | Overall limit on the PayPal webhook ingress across all clients (default `600`); protects the PayPal API quota used for checkout and reconciliation |
| `KOFI_WEBHOOK_RATE_LIMIT_PER_MINUTE` | Per-client limit on the Ko-fi webhook ingress (default `60`); an invalid or non-positive value falls back to the default |
| `KOFI_WEBHOOK_GLOBAL_RATE_LIMIT_PER_MINUTE` | Overall limit on the Ko-fi webhook ingress across all clients (default `300`) |
| `HARDWARE_POLL_INTERVAL_MS` | iLO telemetry poll interval for nodes with power telemetry explicitly enabled (default `60000`; minimum `30000`) |
| `HARDWARE_RAW_RETENTION_DAYS` | Days raw iLO watt samples are kept (default `30`; minimum `2`) |
| `HARDWARE_INTERVAL_RETENTION_DAYS` | Days 15-minute server energy buckets are kept after their daily rollup (default `730`; minimum `400`, because buckets feed monthly cost statements) |
| `HARDWARE_DAY_RETENTION_DAYS` | Days Copenhagen-local daily server energy totals are kept (default `1826`; never shorter than the bucket retention) |
| `ENERGY_HISTORY_RETENTION_DAYS` | Days imported ElOverblik meter intervals and cached spot prices are kept (default `1830`) |
| `NODE_HEALTH_POLL_MS` | Interval for the background Proxmox health monitor that emits node unreachable/recovered notifications (default `60000`; `0` disables it) |
| `INITIAL_ADMIN_USERNAME` | First admin username for empty DB bootstrap |
| `INITIAL_ADMIN_PASSWORD` | First admin password for empty DB bootstrap |
| `FRONTEND_BIND_ADDRESS` | Host bind address for frontend publishing (default `127.0.0.1`; set `0.0.0.0` to expose on all interfaces) |
| `LEASE_CHECK_INTERVAL_MS` | How often the background VM-lease sweeper runs to gracefully stop expired VMs (default `900000` = 15 min; minimum `60000`). Default lease duration and grace period are set in-app on the admin VM Leases page |
| `VM_SCHEDULE_SHUTDOWN_TIMEOUT_MS` | How long a scheduled graceful shutdown waits before the hard-stop fallback fires (default `120000`) |
| `WEBSITE_RECONCILE_INTERVAL_MS` | How often published websites are re-checked: admin-API routes dropped by a `caddy reload` are re-pushed, and every published site is re-probed over HTTPS (default `300000` = 5 min; minimum `60000`) — see [Route durability](#️-route-durability-admin-api-routes-are-not-persistent) |
| `AUDIT_RETENTION_DAYS` / `JOB_RETENTION_DAYS` | Retention for audit records (default 365 days) and terminal job history (default 90 days) |
| `BACKUP_DIR` / `BACKUP_OFFSITE_DIR` / `BACKUP_ENCRYPTION_KEY` | Enables scheduled `pg_dump` custom-format, encrypted backups whose separately copied artifact is full-restore verified in a disposable database (requires `CREATEDB`); keep the backup key separate from the database and both destinations |
| `BACKUP_RETENTION_DAYS` / `BACKUP_INTERVAL_MS` | Backup retention (default 14 days) and schedule (default daily) |
| `BACKUP_HOST_PATH` / `BACKUP_OFFSITE_HOST_PATH` | Compose host mounts for local staging and the separately mounted/replicated disaster-recovery destination |
| `DB_PATH` | **Legacy** — path to the old SQLite file, used only by the one-time `import-sqlite` tool (see [Migrating from SQLite](#migrating-from-sqlite)). The running server no longer reads or writes it |

Every variable in this table is passed into the backend container by `docker-compose.yml`, and the backend logs which ones it recognised at startup (`docker compose logs backend | grep '\[config\]'`) — so a setting that is being ignored is visible rather than silent.

Useful implementation defaults:

- backend listens on port `3000` inside Docker
- frontend nginx listens on port `8080` inside Docker and publishes host port `8181`
- PostgreSQL data is stored in the `pg_data` Docker volume; the old `db_data` volume is retained for one release only, as the SQLite import source / rollback artifact, and the running server no longer writes to it
- SFTP uploads stream directly to the guest without an application-level size cap; available space and limits on the remote host are the effective ceiling. Saving a file in the editor takes the same way. It replaces the file in one step with its owner and mode, and only if the file still is what was opened. Other API requests are capped by nginx at 105 MB

## Database Migrations, Retention, and Recovery

Schema changes ship as numbered SQL files in `backend/drizzle/`. Each is produced from the Drizzle schema with `npm run db:generate` (drizzle-kit) and then hand-trimmed — the generator's output is a draft, not gospel — and a small runner applies the unapplied files in order, inside one advisory-locked transaction, recording each in the `schema_migrations` table. Migrations run automatically at startup, before the server begins listening, so any migration failure stops the boot rather than serving on a half-applied schema. Never edit an already-applied migration; add a new numbered file. Take a verified backup before deploying a migration-bearing release and retain the pre-upgrade artifact through the validation window.

Incremental maintenance deletes at most 500 eligible rows per high-growth table per run (batch capped at 5000), then runs `ANALYZE` to refresh planner statistics — the PostgreSQL analogue of the old `PRAGMA optimize`. PostgreSQL's autovacuum reclaims dead-row space on its own, so there is no online `VACUUM` step. Defaults are 365 days for security audit history and 90 days for terminal provisioning, migration, backup-task, and workflow history; running/queued records are protected. Configure `AUDIT_RETENTION_DAYS` and `JOB_RETENTION_DAYS` to meet your policy. **Admin → Operations** reports database size, the reclaimable (dead-tuple) estimate, oldest retained records, and the last cleanup result. (PostgreSQL's WAL is cluster-global rather than per-database, so the panel's WAL figure is always `0`.)

## Migrating from SQLite

Homelabrrr stored its state in SQLite before this release. Upgrading an existing install is automatic — the old `db_data` volume is left completely untouched throughout, so a rollback is always available.

### The easy path — automatic on upgrade

Just pull and rebuild:

```bash
git pull
docker compose up -d --build
```

On the **first boot against an empty PostgreSQL database**, the backend notices the legacy `db.sqlite` still sitting on the `db_data` volume (at `DB_PATH`) and imports it for you — same transforms, same verification, same `--null-orphans` handling as the manual tool below — then records that it has done so and never repeats it. The `postgres` service starts first (Compose waits for it to be healthy), the import runs during startup, and the app comes up on the imported data. Watch it happen:

```bash
docker compose logs -f backend | grep sqlite_auto_import
curl --fail http://127.0.0.1:8181/api/health/ready
```

Then sign in and spot-check **Admin → Operations**. Keep the `db_data` volume until you have taken and verified your first PostgreSQL backup; to roll back, `git checkout` the pre-migration tag and `docker compose up -d --build` (the SQLite data was never touched).

Notes:
- Keep the **same `SECRET_ENCRYPTION_KEY`** across the upgrade — the encrypted columns are copied byte-for-byte and still need that key to decrypt.
- The auto-import only ever runs into an **empty** database and only **once** (guarded by a `sqlite_auto_import` settings flag); it never writes over existing data.
- To opt out and do it by hand instead, set `AUTO_IMPORT_SQLITE=false` and follow the manual runbook below.

### The manual path — explicit control

Prefer to run the copy yourself (e.g. to a database Compose does not manage, or to inspect the verification table before starting the app)? Set `AUTO_IMPORT_SQLITE=false`, then:

1. Stop the backend so nothing writes to the old database while you copy it:

   ```bash
   docker compose stop backend
   ```

2. Bring up only PostgreSQL and wait for it to report healthy:

   ```bash
   docker compose up -d postgres
   docker compose ps postgres        # wait until STATUS shows (healthy)
   ```

3. Run the import from a **throwaway container** that mounts the old `db_data` volume read-only. The import reads SQLite through Node's built-in `node:sqlite`, so no native toolchain is needed — a plain `npm ci --omit=dev` is enough. Verify the actual volume and network names first with `docker volume ls` / `docker network ls` — Compose prefixes them with the project name:

   ```bash
   docker run --rm \
     -v <project>_db_data:/old:ro \
     -v $(pwd)/backend:/app -w /app \
     --network <project>_internal \
     node:26.15.1-alpine3.24 sh -c "npm ci --omit=dev --ignore-scripts && \
       node src/scripts/importSqlite.ts --source /old/db.sqlite \
       --target postgres://homelabrrr:$POSTGRES_PASSWORD@postgres:5432/homelabrrr"
   ```

   The tool copies every table in foreign-key order and translates the SQLite representation to PostgreSQL types along the way: `0`/`1` → real booleans, `TEXT` dates → `timestamptz`, the `''`-empty sentinel → `NULL`, JSON strings → `jsonb`, `BLOB` → `bytea`, and encrypted columns are copied **byte-for-byte** (so the `enc:v2:` envelopes still decrypt with your existing key). It refuses a non-empty target unless you pass `--force`, and it prints a per-table verification table at the end. If it reports orphaned rows (references the new foreign keys would reject), rerun with `--null-orphans` to import them with those references set to `NULL`.

   Flags: `--source`, `--target`, `--force`, `--include-sessions` (also copy the 24h-ephemeral `sessions` table, normally skipped), `--null-orphans`.

4. Check the verification table, then bring the app up on PostgreSQL and confirm it:

   ```bash
   docker compose up -d --build backend frontend
   curl --fail http://127.0.0.1:8181/api/health/ready
   ```

   Sign in and spot-check **Admin → Operations**.

5. **Rollback.** The `db_data` volume was never modified, so reverting is just checking out the pre-migration tag and rebuilding:

   ```bash
   git checkout <pre-migration tag>
   docker compose up -d --build
   ```

   Keep the `db_data` volume until you have taken and verified your first PostgreSQL backup.

## Encryption-Key Rotation Runbook

Encrypted values use `enc:v2:<key-id>:` envelopes. New writes use only `SECRET_ENCRYPTION_KEY_ID`/`SECRET_ENCRYPTION_KEY`; `SECRET_ENCRYPTION_PREVIOUS_KEYS` is a decryption-only JSON object (or comma-separated `id=key` list).

1. Create and verify an off-host database backup. Record the current key ID and keep its key outside the archive.
2. Generate a new 32-byte key, choose a new stable ID, set it as the current key, and put the old ID/key in `SECRET_ENCRYPTION_PREVIOUS_KEYS`.
3. Restart. Open **Admin → Operations** and inspect the dry-run counts. Do not rotate if any record is undecryptable.
4. Select **Rotate now**. Rotation is one database transaction: any bad record rolls every earlier update back. Confirm the remaining count is zero and exercise Proxmox, firewall, SSH, webhook, and 2FA integrations.
5. Keep the old key available through the rollback/backup-retention window. Then remove it from `SECRET_ENCRYPTION_PREVIOUS_KEYS`, restart, and verify readiness plus a new backup.

Rollback means restoring the pre-rotation backup and restoring its keyring, or temporarily re-adding the old key ID when rollback does not require a database restore. Never log, commit, or store key material beside the backup.

## Observability and Shutdown

- `/api/health/live` checks process viability only. `/api/health/ready` checks PostgreSQL connectivity and the applied schema version (it reads the highest `schema_migrations` version) without a destructive probe.
- Authenticated admins can read Prometheus text at `/api/metrics`: request totals/latency, upstream failures, job states, active VNC/SSH WebSockets, and PostgreSQL database size (`homelabrrr_pg_database_bytes`).
- Backend logs are structured JSON for request and lifecycle events, return `X-Request-Id`, and centrally redact credential-shaped fields. Long-running operation rows retain their originating request ID and actor.
- `SIGTERM`/`SIGINT` stop new HTTP and background-job admission, timers, schedulers, and website polling; close WebSockets with code 1001; give scheduler, backup, provisioning, ISO/image, template-build, and console-patch work a bounded 15-second drain; and close the PostgreSQL connection pool. A forced drain is recorded in the shutdown log, and any unfinished durable operation is reconciled on the next start.

An actionable baseline is to alert when readiness fails for two consecutive checks, any encrypted backup is unverified/failed, upstream failure counts rise continuously, `needs_review` jobs remain unresolved, or WAL size grows without returning after maintenance. Route backup failures to an operator-owned notification channel.

## Module Boundaries

HTTP route modules should authenticate/authorize, validate, call a domain service, and format the response. Database/upstream lifecycle logic belongs under `backend/src/services` or a focused utility, while shared error/redaction/audit behavior belongs in middleware/utilities. Large React pages should delegate independent stateful areas to components (for example account security/re-authentication) and use `navSections.js` as the single permission source for both links and route guards. Add behavior tests before moving an existing domain so refactors remain reviewable.

## Security Model

Current hardening in the codebase includes:

- no hardcoded default admin user on fresh install
- optional mandatory 2FA enrollment
- multiple named WebAuthn/passkey credentials, hashed single-use recovery codes, and user-visible active-session revocation; sensitive changes require recent password/TOTP confirmation
- every VM id and node reference is accepted only in its canonical form, and the Proxmox client refuses any path the URL parser would rewrite, so a route parameter cannot steer a request made with the API token
- sign-ins end after 14 days however active; SSH keys are size- and KDF-cost-limited before anything parses them
- `can_manage_users` and `can_manage_assignments` are highly trusted: whoever can create users and assign VMs can reach any guest through another account, so grant them only to people you would trust as administrators
- 2FA lifecycle protection: starting a new enrollment cannot silently disable an active second factor, admin 2FA resets require confirmation, and setup/enable/disable/reset are audit-logged
- login and 2FA attempt throttling, with admin unlock support
- invite links are single-use and rate-limited like login; only a SHA-256 hash of the token is stored (the raw token is shown to the admin once), and redemption creates the account inside a single transaction that applies the preset and marks the invite consumed atomically
- personal API tokens are stored only as SHA-256 hashes (plaintext shown once), default to read-only scopes, resolve the live user on every request, are rate-limited on failure, cannot perform interactive identity/credential operations, do not extend to VNC/SSH websockets, and are attributed by token name in the audit log
- assignment-aware VM access (users only see their own VMs)
- backup browse, download, restore, and delete verify that the named backup volume actually belongs to the VM being operated on (the VMID embedded in the volid must match; unparseable volids are rejected)
- VM reach is split across two flags: **View all VMs** (`see_all_vms`) is strictly read-only — status, config, RRD graphs, backup listings — while **Operate all VMs** (`can_operate_all_vms`) is what grants power actions, snapshots, backups and their schedule, VLAN/hardware edits, DHCP reservations, and VNC/SSH/SFTP console access across the fleet. Console + SSH on every VM is effectively root on the fleet, so it is a separate, deliberately-granted permission
- port forwards and websites are recorded by target address. The owner of a VM sees those that others made for it only when the address is surely that VM's: no other VM has it on record, and an address that only the guest reports lies in one of the owner's VLANs. Entries of unrelated members stay hidden, and the page then says that there may be more
- destructive operations that overwrite a VM's live state (VM deletion, backup restore, snapshot rollback, cloud-init credential reset, lease renewal, schedule edits) require strict VM ownership — neither fleet-wide flag grants them
- the private half of an SSH key never leaves the portal, except that its owner can download one the portal made, after re-authentication and with an audit entry
- cloud-init credential resets, including the SSH console putting a key on a VM, require strict VM ownership too, are only offered for VMs that actually have a cloud-init drive, and never persist or log the new password/SSH key (only the reset event is audited)
- Proxmox node names are validated against a strict DNS-label pattern and URL-encoded before being interpolated into upstream API paths, so a crafted node name can't steer requests made with the privileged PVE API token (path injection / SSRF)
- non-admin SSH/SFTP targets are DNS-pinned and restricted to an address detected for the selected VM, explicitly assigned to it, or inside the user's assigned VLANs; ports are validated, attempts are durably rate-limited, and unusual admin overrides are explicit/audited
- SFTP access reuses the same authenticated SSH session setup and host-key checks as terminal access
- an SSH console that loses its browser is held for ten minutes, at most 12 per user. Picking it up takes the same signed-in session, a new single-use token with every access check run again, and the same VM, address, account and host key. Signing out, revoking the session or taking away the VM ends held consoles like open ones
- secrets encrypted at rest with a versioned current/legacy keyring and transactional dry-run rotation workflow
- upstream TLS enforcement for Proxmox and FortiGate connections (with explicit break-glass override)
- per-host Proxmox TLS verification settings
- granular permissions for delegated administration and fleet access
- user-scoped VLAN, policy, and port-forward management
- storage pool exposure is enforced server-side on every create path (clone, from-image, from-scratch), not just hidden in the UI — a non-admin naming a hidden pool directly is rejected; pools are exposed by default so existing setups are unchanged until an admin restricts one, and every toggle is audit-logged
- members' requests are answered only by somebody who could make the change by hand, never by the person who asked: limits and permissions by administrators, access by assignment managers, port forwards by firewall managers and by delegates for VMs and networks of their own. The words of a member are plain text everywhere, and stay out of Discord and mail subjects
- hardware editing is separately permission-gated and audit-logged; only growing a disk is open to the VM's owner, up to their storage quota and the free storage
- broad audit logging for security and infrastructure actions with actor, target, IP, request ID, outcome, and timestamp; a global mutation event intentionally records denied/failed authenticated writes without recording bodies or secrets
- error message sanitization (strips internal IPs and paths from API responses)
- CORS/websocket origin checks tied to `ALLOWED_ORIGIN` or same-origin access, plus secure cookies and nginx security headers

Admin-assisted recovery policy: verify the person's identity outside the portal before resetting a password or TOTP requirement. Admin resets require recent re-authentication and are explicitly audited; after recovery, revoke exposed tokens/sessions, require TOTP re-enrollment when policy demands it, and have the user regenerate recovery codes. Passkeys are user-managed and should be removed only by the account owner after regaining access.

Operationally important:

- The frontend is plain HTTP inside Docker by design.
  Put TLS at the reverse proxy.
- The PostgreSQL data volume (`pg_data`) contains sensitive operational data, with upstream secrets encrypted at rest.
  Back it up and protect it — see [Configure encrypted, verified, off-host backups](#5-configure-encrypted-verified-off-host-backups).
- The backend image runs as the unprivileged `node` user (uid 1000) from PID 1; it no longer writes an on-disk database, so there is no root-owned db file to chown at startup.
- SSH private keys are stored encrypted in the application database for browser terminal access.
  Treat the DB as sensitive.

## Operational Constraints

- Run exactly **one backend replica**. Console/SFTP handoff tokens, VMID reservations, background-job locks, notification queues, and schedulers keep process-local state. Multiple replicas can lose console handoffs or perform the same scheduled work twice.
- Provisioning and migration rows persist their Proxmox UPID, actor, phase, and request ID. A restart moves every unfinished operation—with or without an upstream task ID—to `needs_review` in **Admin → Operations** instead of guessing that it failed. **Check upstream** records the observed task state without silently changing the portal resource, while **Remove tracking only** is available only after a terminal result and never deletes the Proxmox guest. Verify the resource in Proxmox before resolving, retrying, or removing tracking. ISO/image-specific pollers still require operator review after interruption.
- Keep PostgreSQL on the local `pg_data` volume; this deployment is not designed for horizontally scaled backend writers (the single-replica constraint above is what matters — in-process schedulers, locks, and console-handoff maps assume one backend). Scheduled backups use an online `pg_dump`, so no downtime is needed for them.

## Reverse Proxy Notes

This project is intended to run like this:

1. Internet traffic hits your reverse proxy
2. The reverse proxy handles HTTPS
3. The proxy forwards requests to the frontend container
4. The frontend proxies API and websocket traffic to the backend

That matches a homelab setup where the app itself stays internal and the public edge is handled elsewhere.

Proxy requirements:

- forward normal HTTP requests and websocket upgrades for `/api/*`
- preserve `Host`, `X-Real-IP`, `X-Forwarded-For`, and `X-Forwarded-Proto` — without `X-Forwarded-Proto: https` the backend sees plain HTTP, never sets the `Secure` session cookie, and login silently loops (the backend logs a one-time warning when this happens)
- set `ALLOWED_ORIGIN` to the exact external URL, for example `https://portal.example.com`
- pass `/manifest.webmanifest`, `/sw.js` and `/icons/*` through without a login page of the proxy in front, or browsers cannot install the portal as an app
- keep `COOKIE_SECURE` at its secure default (`true`) — the `Secure` cookie flag must stay on behind the TLS-terminating proxy
- if PayPal support is enabled, expose only `POST /api/payments/paypal/webhook/<environment>` to PayPal over HTTPS and keep everything else private (see the [Power & Energy runbook](backend/docs/power-energy-runbook.md#9-paypal-private-support))
- if Ko-fi support is enabled, let `POST /api/payments/kofi/webhook` through to the internet over HTTPS without an access list, keep everything else private, and do not log request bodies at the proxy, because the verification token is in the body (see [Ko-fi support](backend/docs/kofi-support.md#exposure-and-environment))

## Repo Layout

```text
backend/              Express API, websocket proxies, DB schema, integrations
frontend/             React SPA, admin pages, policy mesh UI, nginx config
CHANGELOG.md          Release notes, also shown inside the admin UI
docker-compose.yml    Main deployment entrypoint
.env.example          Safe environment template
```

## Versioning and Rollback

Git gives you code history and rollback.
It does not roll back:

- the PostgreSQL data volume
- saved credentials inside the DB
- firewall changes already pushed to FortiGate
- Proxmox-side changes already applied

If you want safe rollback in practice, pair Git with database backups and network config backups.
See [Configure encrypted, verified, off-host backups](#5-configure-encrypted-verified-off-host-backups) for the database half.

## Changelog

Recent changes are tracked in [`CHANGELOG.md`](CHANGELOG.md).
Signed-in users can also open the changelog directly from the sidebar in the UI.
