# Changelog

## 2027-01-02 — One design for the whole portal

- Every page now looks and works like the VM page: names as they are instead of capitals, text that is easy to read, visible borders, and one orange button for the main thing on a page.
- **Overview** shows your VMs, what needs attention and the notices first. Hosts and setup come last.
- **My VMs** shows up to 6 VMs as cards and more as a table you can sort. Select several to start, shut down or restart them from a bar at the bottom.
- **New VM** is one form. What you have used and what the new VM adds stay in view, and nothing has to be typed again after a mistake.
- Tables turn into cards on a phone instead of scrolling sideways, and the menu, buttons and fields are large enough for a finger everywhere.
- Administration: **Members** (before: Users), **Networks** (VLANs), **Network rules** (Policies), **Port forwards**, **Proxmox hosts**. The same words are used in the menu, on the pages and in messages.
- Energy, support payments and the account page have tabs instead of one long page.
- The portal brings its own fonts and loads nothing from Google any more.
- Fixed: a planned maintenance ended an hour or two late. Previewing power rules threw unsaved changes away. Changing the PayPal account cleared the webhook ID. Commas could not be typed in lists of a workflow. A pasted sign-in code with a space was cut off.

![Overview](docs/screenshots/changelog/2027-01-02-design-overview.png)
![My VMs](docs/screenshots/changelog/2027-01-02-design-vms.png)
![New VM](docs/screenshots/changelog/2027-01-02-design-new-vm.png)
![A VM](docs/screenshots/changelog/2027-01-02-design-vm.png)
![Members](docs/screenshots/changelog/2027-01-02-design-members.png)
![Proxmox hosts](docs/screenshots/changelog/2027-01-02-design-hosts.png)
![Network rules](docs/screenshots/changelog/2027-01-02-design-rules.png)
![Energy and budget](docs/screenshots/changelog/2027-01-02-design-energy.png)
![Overview on a phone](docs/screenshots/changelog/2027-01-02-design-overview-phone.png)
![My VMs on a phone](docs/screenshots/changelog/2027-01-02-design-vms-phone.png)

## 2027-01-02 — Full disks: the alert goes when there is room again

- The alert on the page of a VM follows what the VM reports right now, also after **Refresh**. On the overview and in My VMs it goes within a few minutes. Before, it could stay for up to 15 minutes.
- A very large disk no longer counts as full while there is plenty of room: with more than 100 GB free, the alert comes at 95% instead of 85%. Alarms you have set up yourself work as before.

## 2027-01-02 — SSH without detours

- **Create a key** makes an SSH key in one click: on the SSH keys page, in the New VM form and in the console. The console can put it on a VM that does not have it yet, which restarts the VM, or shows a line to paste through VNC.
- **SSH** and **Files** on your VM's page open in your workspace. Minimize, or Back, leads back with the shells connected.
- **Saved commands** go to the prompt, or run, with one tap. On a phone you choose the keys of the key bar.
- The line in a split workspace can be dragged and the sides swapped. **?** lists the new shortcuts.
- The tokens page shows the address of the API, a line to try and what a token may call.

![Putting a new key on a VM](docs/screenshots/changelog/2027-01-02-ssh-key-on-vm.png)
![SSH keys](docs/screenshots/changelog/2027-01-02-ssh-keys.png)
![The key in the New VM form](docs/screenshots/changelog/2027-01-02-new-vm-key.png)
![A VM in the workspace](docs/screenshots/changelog/2027-01-02-ssh-from-vm.png)
![Saved commands](docs/screenshots/changelog/2027-01-02-saved-commands.png)
![Choosing keys](docs/screenshots/changelog/2027-01-02-key-bar.png)
![A moved divider](docs/screenshots/changelog/2027-01-02-split-divider.png)
![Shortcuts](docs/screenshots/changelog/2027-01-02-shortcuts.png)
![API guide](docs/screenshots/changelog/2027-01-02-api-guide.png)

## 2027-01-02 — Ask for what you need, and grow your disks

- New page Requests: ask for a higher limit, a port forward, access to a VM or network, a permission or something else. Places that said "Ask an admin" now have a button with the details filled in.
- Administrators see open requests in the menu and on the overview, can give less than asked for, and approve or decline. Approving makes the change at once.
- News for you on the overview: answers to your requests, and changes to your VMs, networks, role, limits and permissions. Also by mail, if you want.
- Owners can grow a disk of their VM within their storage quota.
- A port forward no longer needs SSH set up on the VM. Starting from the VM, the VM and a free port are filled in. An address saved for one VM that belongs to another is refused.

![Open requests in the menu and on their page](docs/screenshots/changelog/2027-01-02-requests.png)
![Giving less than asked for](docs/screenshots/changelog/2027-01-02-requests-answer.png)
![Asking for a port forward on a phone](docs/screenshots/changelog/2027-01-02-request-form-phone.png)
![Asking from the Networking tab](docs/screenshots/changelog/2027-01-02-ask-for-port-forward.png)
![Reaching a limit offers to ask for more](docs/screenshots/changelog/2027-01-02-limit-reached.png)
![News on the overview](docs/screenshots/changelog/2027-01-02-news-for-you.png)
![Growing a disk](docs/screenshots/changelog/2027-01-02-grow-disk.png)
![A port forward started from its VM](docs/screenshots/changelog/2027-01-02-port-forward-from-vm.png)

## 2027-01-02 — Find anything, and add a member in one go

- **Search the portal** with **Ctrl+K** (Cmd+K on a Mac) or the search button: pages, VMs by name, number, address or owner, and for those who manage them users, networks, forwarded ports, websites and hosts.
- **Whose VM is it?** Administrators see the owner on the VM, its card and port forwards. My VMs also searches by owner and address, and filters for nobody's.
- Users, VMs, networks and port forwards link to each other.
- **Add member** is one form: role, limits, networks (also a new one), VMs and two-factor sign-in. It ends with a link or a password, and a text to send.

![Searching by address](docs/screenshots/changelog/2027-01-02-search.png)
![Searching for a person](docs/screenshots/changelog/2027-01-02-search-owner.png)
![The search on a phone](docs/screenshots/changelog/2027-01-02-search-phone.png)
![Owners in My VMs](docs/screenshots/changelog/2027-01-02-vm-owners.png)
![Members and VMs of a network](docs/screenshots/changelog/2027-01-02-network-usage.png)
![Adding a member](docs/screenshots/changelog/2027-01-02-add-member.png)
![The text to send](docs/screenshots/changelog/2027-01-02-add-member-text.png)

## 2027-01-02 — Automatic backups stay off until you switch them on

- The portal no longer offers backups at set times by itself. An administrator switches them on under Operations. While they are off, it starts and deletes no backups, does not read the lists of backups in the background, and reminds nobody of missing ones. That is right where Proxmox jobs or a Proxmox Backup Server take care of it.
- A schedule that somebody had already set up does not run while it is off, and says so. Backups made by hand work as before.

![The switch under Operations](docs/screenshots/changelog/2027-01-02-backups-switch.png)

## 2027-01-02 — Type a path, edit files and select several in Files

- Click the path, or press `/` or Ctrl+L, to type where you want to go. Names are suggested as you type, Tab completes them, and `~`, `..` and pasted paths work. Recent folders are offered first.
- Click a text file (up to 1 MB) to edit it. Saving keeps its owner, permissions and line endings, and asks first if the file changed on the server. Images open in a preview.
- Sort by name, date or size, filter the folder, and download or delete several files at once. Shift+click selects a range.
- The VM page has a Files button beside SSH and VNC.
- Folders open faster, and keys in the SSH terminal are sent without a delay.

![Typing a path with suggestions](docs/screenshots/changelog/2027-01-02-files-path.png)
![Editing a file on a phone](docs/screenshots/changelog/2027-01-02-files-editor.png)
![Selecting photos on a phone](docs/screenshots/changelog/2027-01-02-files-phone.png)
![The Files button on the VM page](docs/screenshots/changelog/2027-01-02-vm-files-button.png)

## 2027-01-02 — The portal looks after your VMs

- **Needs attention** on the overview lists full disks, missing backups and leases that end soon, without any setup. Each line leads to the tab that solves it, and the cards in My VMs show the same.
- A VM that needs no backup? Choose **No backup needed**. You can switch the reminder on again on its Backups tab.
- **Automatic backups:** choose days, a time, a storage and how many to keep on the Backups tab. Only backups the schedule made are ever deleted.
- You get a message when a scheduled backup fails, when the lease of your VM ends in 3 days, and when it has ended.

![What needs attention, at the top of the overview](docs/screenshots/changelog/2027-01-02-needs-attention.png)
![VM cards marked with a full disk and a missing backup](docs/screenshots/changelog/2027-01-02-needs-attention-cards.png)
![A backup schedule with its next run and last result](docs/screenshots/changelog/2027-01-02-automatic-backups.png)
![Setting up automatic backups](docs/screenshots/changelog/2027-01-02-automatic-backups-setup.png)

## 2027-01-02 — Clearer terminals, first steps and keyboard use

- Scrolled back in tmux, **Jump to the end** brings you back to the prompt. Pasting does it by itself.
- A clock in tmux no longer counts as new output. After a reload, a new shell says that it is one.
- On a phone, the open tab stays in view with its close button.
- New members see what they can do next. The New VM form names the lease and what happens when it ends.
- A maintenance notice names your own VMs on that node. A VM that has just started no longer says that its guest agent is missing.
- Without a mouse: skip the menu, leave a terminal with **Ctrl+Shift+F**, and keep your place in a dialog when saving fails. **Screen reader support** is under Account → SSH console.

![The way back after scrolling in tmux](docs/screenshots/changelog/2027-01-02-tmux-jump-to-end.png)
![The open tab with its close button on a phone](docs/screenshots/changelog/2027-01-02-phone-tab-close.png)
![A new member is led to the first VM](docs/screenshots/changelog/2027-01-02-first-vm.png)
![The lease on the New VM form](docs/screenshots/changelog/2027-01-02-lease-on-form.png)
![Your own VMs in a maintenance notice](docs/screenshots/changelog/2027-01-02-maintenance-own-vms.png)
![How to leave the terminal](docs/screenshots/changelog/2027-01-02-leave-terminal.png)
![Screen reader support in the console settings](docs/screenshots/changelog/2027-01-02-screen-reader-setting.png)

## 2027-01-02 — The VM page says what happened

- **Snapshots** show up right away and say when they are ready, however long Proxmox takes. Deleting one and rolling back ask first, and say what is lost.
- **Reachable from outside** lists the port forwards and websites an admin set up for your VM. Before, the page said that nothing led to it.
- **Reboot** asks first, like Stop, and a message tells you when the VM is back. Renewing a lease is confirmed too.
- **VNC** takes the keyboard as soon as it is connected. Shift+F12 leads out of it again, and Tab reaches the screen.
- Asking for more than your own limit says so, instead of sending you to an admin for room on the host.
- Without mail or a Discord channel, Alarms says what is missing before you fill in the form.
- The buttons on a backup have words on them, and the cloud-init drive no longer counts as a disk.

![A snapshot being made, with the older ones below](docs/screenshots/changelog/2027-01-02-snapshot-progress.png)
![The question before rolling back](docs/screenshots/changelog/2027-01-02-snapshot-question.png)
![A port forward that an admin made](docs/screenshots/changelog/2027-01-02-forwards-to-your-vm.png)
![The question before a reboot](docs/screenshots/changelog/2027-01-02-reboot-question.png)
![A message when the reboot is done](docs/screenshots/changelog/2027-01-02-reboot-done.png)
![Typing into the VNC screen](docs/screenshots/changelog/2027-01-02-vnc-keyboard.png)
![Alarms without a channel](docs/screenshots/changelog/2027-01-02-alarm-without-channel.png)
![Backup buttons with words on a phone](docs/screenshots/changelog/2027-01-02-backup-buttons.png)

## 2027-01-02 — Admin pages on a phone, and a clearer audit log

- **Audit log:** local time, a search by VM or target, and names in any case. Technical entries stay hidden until you ask for them. Changes to a role's limits and to templates are recorded now.
- **On a phone** you can drain a node from PVE Hosts, Policies is a list, the steps of a workflow are readable, and wide tables keep the name in view.
- **Policies can use the firewall's own service objects**, such as `postgres`, instead of "All TCP".
- **Questions before deleting** name what is deleted. Passkeys, published sites and a network on a firewall ask now too.
- **New recovery codes** ask first when unused ones would stop working.
- VM totals include containers everywhere.

![The audit log with its filters](docs/screenshots/changelog/2027-01-02-audit-log.png)
![PVE Hosts on a phone](docs/screenshots/changelog/2027-01-02-pve-hosts-phone.png)
![Policies as a list on a phone](docs/screenshots/changelog/2027-01-02-policies-phone.png)
![Choosing a service object for a policy](docs/screenshots/changelog/2027-01-02-policy-services.png)
![A question that names the user](docs/screenshots/changelog/2027-01-02-delete-question.png)
![The question before replacing recovery codes](docs/screenshots/changelog/2027-01-02-recovery-codes.png)
![Workflow steps on a phone](docs/screenshots/changelog/2027-01-02-workflows-phone.png)
![Users on a phone](docs/screenshots/changelog/2027-01-02-admin-table-phone.png)

## 2027-01-02 — Files you can trust

- Uploading a file that is already in the folder asks first: replace it, keep both, or skip it. Before, it was overwritten without a word.
- You can change a file and upload it again right away. Before, the second upload did nothing.
- New files get the server's usual permissions, so a web or game server that runs as another user can read them. A file you replace keeps its own.
- **Files** stays in the folder you opened when you look at the terminal and come back, and shows what changed meanwhile.
- Rename happens in the row, Delete asks with the file's name, and errors say what is wrong, for example that a folder is not empty.
- Files you take out of a backup keep their names. Folders arrive as a zip.

![A question before two files are replaced](docs/screenshots/changelog/2027-01-02-files-replace.png)
![Renaming a file in its row on a phone](docs/screenshots/changelog/2027-01-02-files-rename.png)

## 2027-01-02 — Shift and links in the phone terminal

- The key bar has a **Shift** key. Tap it, then an arrow, for example to go back a question in Codex. Shift and then Enter starts a new line in Codex and Claude Code. **~** moved behind **···**.
- Tap a link to open it on your phone. Before, the tap went to the program on the server, which then tried to open a browser there.
- Links that a program breaks after a slash open in full, on computers too.

![Shift held in the key bar, below a question and two links](docs/screenshots/changelog/2027-01-02-phone-shift.png)

## 2026-12-30 — Homelabrrr on your phone

- Install the portal as an app. Open the menu on your phone and choose **Install app**, which shows the steps for Firefox or Chrome. It opens without an address bar, so there is more room for a terminal.
- The SSH console now works with fingers. A key bar has Esc, Tab, Ctrl, Alt and the arrows, with more keys behind **···**. Everything you type arrives letter by letter, also with suggestions and swiping.
- Drag to scroll, hold a word to select and copy, and pinch to change the text size. Your phone keeps its own size.
- An SSH workspace has one bar on a phone. Tap the server name to switch servers, **+** for a shell or tmux session, and **⋮** for files, copying and settings. Back minimizes the workspace instead of closing it.
- VNC has the same key bar, and a button for your phone's keyboard.
- Buttons, menus and file actions across the portal are big enough to tap.

![An SSH workspace on a phone with the key bar below the terminal](docs/screenshots/changelog/2026-12-30-phone-ssh.png)
![A word selected by holding it, with grips to extend the selection](docs/screenshots/changelog/2026-12-30-phone-select.png)
![The servers of a workspace, opened from the name at the top](docs/screenshots/changelog/2026-12-30-phone-servers.png)
![Steps to install the portal from Firefox](docs/screenshots/changelog/2026-12-30-phone-install.png)

## 2026-12-30 — SSH shells survive a lost connection

- If your connection drops, your shells keep running on the server for ten minutes. The console comes back by itself and shows the output you missed. This works on computers too, for example after a short sleep or a change of network.
- Closing a console, signing out or losing access to a VM still ends its shells at once. Use tmux for anything that has to run longer.

## 2026-12-30 — Minimize an SSH workspace

- Choose **Minimize** to visit Overview or check a VM while your terminals keep running in the same browser tab.
- Select **Restore SSH** in the sidebar or the workspace name at the top of your phone. A dot marks new output. Your split, selected tabs and scrollback stay in place.
- Restore from a VM page and the next **Minimize** takes you back to that page. Use **← Workspaces** to disconnect and return to the workspace list.

![Minimize in the toolbar above two SSH terminals](docs/screenshots/changelog/2026-12-30-ssh-minimize.png)
![Restore SSH in the Overview sidebar with new output in the Storefront workspace](docs/screenshots/changelog/2026-12-30-ssh-restore.png)

## 2026-12-30 — Side-by-side SSH terminals and quick switching

- Choose **Split view** to work on two servers at once. The orange line marks the focused pane. Switching to a third server replaces that pane and keeps the others connected.
- Use **Quick switch** or **Ctrl+K** to find a server, shell or tmux session. The **?** button lists the shortcuts for switching and reordering.
- Drag servers in the sidebar and tabs within their server. Use the pencil beside a server to set its color and environment label. Layouts and presets remember these choices.
- A dot marks new output on a hidden terminal. It clears when you view that tab.
- Edits to tabs also save while viewing **Files** or after a disconnect. Workspace file operations check that the VM is still assigned to you.

![An API server and a database side by side with labeled environments and activity on the logs tab](docs/screenshots/changelog/2026-12-30-ssh-split.png)
![Quick switch groups shell and tmux tabs by server](docs/screenshots/changelog/2026-12-30-ssh-switch.png)

## 2026-12-30 — Only assigned VMs in SSH Workspaces

- **My servers** shows only VMs assigned to your account, including when you administer or operate the whole fleet. You can still set up SSH on your own VMs here.
- Saved workspaces and presets show a server as unavailable if its assignment changes. **Connect all** skips it. The regular VM console keeps its existing permissions.

![An administrator’s personal SSH server list](docs/screenshots/changelog/2026-12-30-ssh-assignments.png)

## 2026-12-30 — SSH workspaces

- Open **SSH Workspaces** to work on several servers in one browser tab. Each server keeps its shells and tmux tabs together when you switch.
- Create a workspace for each project. **Resume** opens your last layout. **Save preset** keeps a starting layout you can return to after troubleshooting.
- Plain shells start fresh. The console reconnects to named tmux sessions that are still running. You can have it start in tmux on new servers under **Account → SSH console**.

![A workspace with four servers and the active server’s terminal tabs](docs/screenshots/changelog/2026-12-30-ssh-workspace.png)
![Saved projects and the searchable SSH server directory](docs/screenshots/changelog/2026-12-30-ssh-directory.png)

## 2026-12-30 — Email now matches the portal

- Notices, alerts, confirmation codes and test emails use the same dark panels, orange links and labels as the portal. The HTML preview on the Welcome page shows the new design too.
- Long names and messages wrap on narrow screens. Subjects and plain-text email stay the same.

![A notice with the portal colours and links](docs/screenshots/changelog/2026-12-30-email-notice.png)
![A backup alert with a status row](docs/screenshots/changelog/2026-12-30-email-alert.png)

## 2026-12-30 — Preview notices before publishing

- Notices now show headings, bold text, lists and links on the Welcome page and in HTML email. Plain-text email keeps the link addresses and line breaks.
- Administrators can check all three versions before publishing. Previewing a draft or editing a published notice sends no email.

![Power management notice on the Welcome page](docs/screenshots/changelog/2026-12-30-notices.png)
![HTML email preview before publishing a notice](docs/screenshots/changelog/2026-12-30-notice-preview.png)

## 2026-12-30 — Copy more than one screen in the SSH console

- Drag a selection past the top or bottom of the terminal and it keeps scrolling, faster the further you go. This stopped halfway in tmux before.
- A new **Copy** menu copies the last output, the last command with its output, or everything you can still scroll back to. In a tmux tab it reads the whole history from tmux.
- A selection can start at the very edge of the terminal, and "copy on select" also works when you let go outside it.
- Not possible while a full-screen program such as nano or less is open, because only one screen of it exists.

![Copy menu in the SSH console after copying the last output](docs/screenshots/changelog/2026-12-30-ssh-copy.png)

## 2026-12-30 — Alarms for your VMs

- Set alarms on a VM's new **Alarms** tab: a disk that fills up, high memory, a busy processor, or the VM being stopped, started or rebooted. You choose the limits, per VM.
- Alarms come by mail, to you alone, or to Discord. Discord is a shared channel that everyone on the server can read, and the portal says so before you choose it.
- You also hear when a level is back to normal, and when a planned reboot failed or was skipped.
- Each alarm shows its current value, and has a button to send a test.
- Disk alarms need the QEMU guest agent. If it does not answer, the alarm says it is not watching.
- Administrators: to allow Discord, choose "VM alarms that users send to Discord" for a channel under **Notifications**.

![Alarms tab with a disk alarm going off](docs/screenshots/changelog/2026-12-30-vm-alarms.png)
![New alarm with the notice about the shared Discord channel](docs/screenshots/changelog/2026-12-30-vm-alarm-new.png)

## 2026-12-30 — Notifications by mail

- Get notifications by mail: add your address under **Account** → **Notifications** and confirm it with the code you receive.
- Maintenance and critical alerts are on by default. You can switch them off, or also get announcements and finished backups and deployments.
- Mail is private. You only hear about your own VMs, the hosts they run on, your own account and announcements.
- Putting a host in maintenance is now announced by mail and in Discord. Before, it only showed on the overview page.
- Administrators: set up the mail server under **Notifications**. Any SMTP server with encryption works, and Proton Mail can be filled in with one click. If the server is unreachable, mail waits up to a day.

![Your mail address and what you get by mail](docs/screenshots/changelog/2026-12-30-mail-settings.png)
![Mail server settings for administrators](docs/screenshots/changelog/2026-12-30-mail-server.png)

## 2026-12-30 — Open a console directly in its own tab again

- The small buttons beside SSH and VNC on a VM's page are back. They open the console in a new browser tab in one click. They were lost when the page got tabs.
- The **Console** tab has an address for SSH and one for VNC, and stays on the one you chose when you reload or come back to it.

![VM page header with the new-tab buttons beside SSH and VNC](docs/screenshots/changelog/2026-12-30-vm-console-buttons.png)

## 2026-12-30 — Start with the host and scheduled reboots

- Choose whether a VM starts by itself when its host comes back after a shutdown or power cut: **Power** tab → **Start with the host**. It turns off when the VM's lease expires.
- Plan reboots on the **Power** tab, once or on chosen days. The host does it, so nothing has to be set up inside the VM. The list shows how the last one went and updates while the tab is open.
- If the VM does not shut down within 5 minutes, the reboot is reported as failed. You can choose to have the VM reset instead.
- A reboot that comes more than 15 minutes late, for example because the portal was down, is skipped.
- The power schedule is now called **Off hours**.

![Power tab with start with the host, off hours and scheduled reboots](docs/screenshots/changelog/2026-12-30-vm-automation.png)
![Planning a repeating reboot](docs/screenshots/changelog/2026-12-30-vm-reboot.png)

## 2026-12-30 — VM pages with tabs

- A VM's page is split into tabs: Overview, Graphs, Console, Networking, Backups, Power and Settings. Each tab has its own address, so you can bookmark it or send it to someone. Old links to a section still work.
- **Console** shows VNC or SSH inside the page. It stays connected while you look at other tabs. The buttons at the top still open a console as a window.
- **Networking** collects what was spread out: VLAN and address reservation per network card, the addresses the guest reports, and the SSH connection. It also lists your port forwards, websites and public addresses that lead to the VM.
- **Power** and **Settings** explain what each action does. They replace the **Manage** menu.
- Overview shows how full the main disk is when the guest agent runs.

![Overview tab of a VM](docs/screenshots/changelog/2026-12-30-vm-overview.png)
![Networking tab with interface, guest addresses and port forwards](docs/screenshots/changelog/2026-12-30-vm-networking.png)
![Power tab](docs/screenshots/changelog/2026-12-30-vm-power.png)

## 2026-12-30 — A better SSH console

- The console signs in by itself when the VM's details are saved and your key has no passphrase. Otherwise a small form asks only for what is missing. For a new VM it finds the address and server key itself.
- The mouse wheel now scrolls nano, less, vim and other full-screen programs. It used to press the arrow keys one line at a time.
- Links are clickable everywhere, also inside programs that use the mouse, such as Codex, Claude Code and tmux. They open in your browser instead of on the VM.
- If tmux is installed on the VM, a **tmux** button lists your sessions. Open one in its own tab, create new ones, or end them. Sessions keep running when you close the console.
- Open several shells on one connection with **+**. If the connection drops, press Enter to get all tabs back.
- Set the theme, font, scrolling, copy and paste and more under **Account** → **SSH console**, or with the gear in the console. The settings follow your account.
- Also new: search the output with Ctrl+Shift+F, copy and paste with Ctrl+C and Ctrl+V, and programs can copy text to your clipboard.

![SSH console with a shell and a tmux session, and the tmux menu open](docs/screenshots/changelog/2026-12-30-ssh-console.png)
![Compact SSH sign-in form](docs/screenshots/changelog/2026-12-30-ssh-sign-in.png)
![Personal SSH console settings](docs/screenshots/changelog/2026-12-30-ssh-settings.png)

## 2026-12-29 — QEMU guest agent in the portal

- Turn the QEMU guest agent on or off and change its settings from a VM's page, under **Manage** → **Guest agent**. If a change needs a restart, the page says so and offers one.
- When the agent runs, the page shows the guest's operating system, disk space per filesystem, IP addresses, time zone and logged-in users.
- If the agent is on but not answering, the page explains why that can make Shutdown and Reboot time out, and how to install it.
- Administrators: reading agent data needs `VM.GuestAgent.Audit` on the portal's Proxmox token (`VM.Monitor` on Proxmox VE 8).

![Guest agent section with operating system, disk space and addresses](docs/screenshots/changelog/2026-12-29-guest-agent.png)

## 2026-12-29 — VM graphs you can read

- The performance graphs now have a value scale and a time scale, plus the latest, average and peak value.
- Point at a graph, or use the arrow keys, to read the exact value at any moment. All four graphs show the same moment.
- Network in and out share a graph, and so do disk read and write. Time when the VM was off shows as a gap instead of zero.
- There are two new ranges, 30 days and 1 year, and the values can be shown as a table.

![VM graphs with a reading at one moment across CPU, memory, network and disk](docs/screenshots/changelog/2026-12-29-vm-graphs.png)

## 2026-12-29 — Tidier menus

- Admin pages in the sidebar are folded into four groups: VMs & Hosts, Networking, Access and Portal. Click a group to open it. Everyday pages stay visible.
- Some pages moved: Firewalls and Workflows are under Networking, Assignments under VMs & Hosts. The admin page for published sites is now called All Websites.
- On a VM's page, Hardware, VLAN, Power schedule, Reset credentials and Delete are in one **Manage** menu. The small button beside VNC and SSH opens the console in a new tab.

![Sidebar with the Networking group open](docs/screenshots/changelog/2026-12-29-sidebar-groups.png)

## 2026-12-29 — Full-screen programs fill the SSH console

- Programs that take over the whole terminal, such as vim, nano, Codex and Claude, now fill the SSH console. They used to draw in the top-left corner until you resized the window.
- Long commands and column output in the normal shell now also use the full width.

![SSH console with vim filling the whole terminal](docs/screenshots/changelog/2026-12-29-ssh-full-size-terminal.png)

## 2026-12-27 — VM access, restores and saved connections

- On installations with several Proxmox hosts, the dashboard shows a legacy assignment once it can identify a single matching guest. Refresh the dashboard after an offline host comes back.
- Member restores and rollbacks now check disk quotas and reject VLAN trunks. Backups on hidden storage stay hidden.
- Operators can reconnect over SSH or SFTP using a saved hostname without changing the shared destination. Sites can use Caddy response headers ahead of the portal route.
- On shared VLANs, ask an administrator to remove an older port forward if its creator could not be verified.

## 2026-12-26 — Security hardening

- Fixes from a full security review. The most serious let any signed-in user reach other VMs through a crafted address; several others could crash or freeze the portal.
- Dependencies, Node.js and nginx are updated to their current patch releases.
- You are signed out after 14 days even if you use the portal daily. A new password or 2FA reset by an administrator now also ends your API tokens.
- Members: restoring or rolling back to a version on a VLAN you no longer have is refused, an expired lease must be renewed before the VM starts, and saved SSH targets can only be repointed by the VM's assigned user.
- On a VLAN shared with others, members can only remove port forwards they created, and only an administrator can rename, unsync or delete it. Some external ports are reserved on the shared address.
- Members publishing websites are limited to 10 sites and cannot take over a host the web server already serves.

## 2026-12-02 — Published electricity price curve

- Energy & Budget charts today's and tomorrow's electricity price, including hours that are already published but still ahead. The amber line is now. Hours after the last published quarter stay blank; they are not estimated.
![Published electricity price curve with hours already published ahead](docs/screenshots/changelog/2026-12-02-published-price-curve.png)

## 2026-12-02 — Sign-in survives the nightly restart

- Signing in no longer fails after the nightly container restart. The web server kept sending API calls to the backend's old address, so every login got a 502 until it was reloaded. It now looks the backend up again every few seconds.

## 2026-11-24 — Policy routes respond to the mouse

- Hovering a route line on the Policies mesh shows its card again, and clicking it opens the route popover. The VLAN node layer used to cover the lines.
- Dragging a VLAN node keeps it where you drop it. A drag no longer also counts as a click that selected the node and snapped it back.

![Policies mesh with the mouse over the servers to lab route and its card showing HTTPS and SSH](docs/screenshots/changelog/2026-11-24-policies-route-hover.png)

## 2026-11-24 — Deploy polish

- A failed cloud image or template load now shows a **Retry** button.
- **Start the VM after deployment** is on by default for cloud images.
- The invalid-invite page tells you to contact the administrator who invited you.

![Deploy page after the cloud image list failed to load, with a Retry button under the error](docs/screenshots/changelog/2026-11-24-deploy-retry.png)

## 2026-11-24 — Saved Ko-fi emails need the owner's confirmation

- An email a member saves on the Support page no longer matches payments by itself. The first payment from it waits in the review queue, marked "claimed by", until the owner links it; linking it with "remember this email" confirms the address, and later payments from it match automatically.
- Members can remove their saved Ko-fi emails even while Ko-fi is switched off.
- Cost coverage totals now follow the monthly allocations: support received later no longer counts toward a month the owner already paid for, credit from before the 24-month window is included, and a refund of support that was already spent counts as paid by the owner.
## 2026-11-24 — Security updates

- **A single crafted request can no longer crash the backend.** A compressed request body followed by extra bytes used to kill the backend process, without signing in. The JSON body parser is updated to fix this.
- **The backend runs on a patched Node.js release** with fixes for HTTP and TLS handling.
- **The frontend's web server is updated** to a patched nginx release, along with its XML libraries.
- **Other server libraries are updated** to versions without known security advisories.

## 2026-11-24 — Remove a disk from a VM

- The hardware dialog's **Disks** tab now lists the VM's disks with a **Remove** button. Removing a disk detaches it and permanently deletes its volume, after a confirmation that names the disk. The storage it used is freed and stops counting against your storage quota.
- Only the VM's owner (or an admin) with the edit-hardware permission can remove a disk, and only while the VM is stopped and has no snapshots, because Proxmox keeps a disk that a snapshot still uses. Removal is also blocked during a migration. The boot disk, host-path disks and volumes belonging to another VM cannot be removed: their button is disabled, with a tooltip saying why. CD-ROM and cloud-init drives are not offered.

![Hardware dialog Disks tab with a Remove button per disk, disabled for the boot disk](docs/screenshots/changelog/2026-11-24-remove-vm-disk.png)

## 2026-11-24 — No more deploys you can't log into

- Deploying from a cloud image, or from a cloud-init template, now needs a password or an SSH key. The deploy form says so before you submit, and the API refuses the same request.
- If you really want a VM with no login, tick **I know this VM will have no login** under the warning.
- The username field shows the image's default user, for example `ubuntu` or `debian`. If the image's default user is unknown, the form asks you to set one.

![Deploy form warning that the VM would have no login, with the image's default user shown](docs/screenshots/changelog/2026-11-24-deploy-login-guard.jpg)
## 2026-11-24 — Policies and charts use the shared colour tokens

- **The Policies mesh drops its leftover stock blue, cyan and green glows.** Panels, the canvas grid and the VLAN cards now use the AARIS surfaces, orange accent and status colours, with no drop shadows.
- **Service badges and routes keep their colours, now read from the shared tokens.** Web traffic is orange, SSH/RDP amber, all traffic green and deny red, as before.
- **The VM performance charts take their colours from the same tokens.** The Memory chart is a slightly deeper orange than before.
- **The frontend and `aaris.css` now share one token file, `aaris-tokens.css`.** A colour changed there applies everywhere.

![Policies mesh with routes and badges drawn from the AARIS tokens](docs/screenshots/changelog/2026-11-24-policies-design-tokens.png)
## 2026-11-04 — Clearer VM hardware dialog

- The **Hardware** button on a VM page is now always shown. Without the edit-hardware permission it is disabled, with a tooltip saying why.
- Disks in the hardware dialog show a readable label (for example `SCSI 0 · local-lvm · 32G`) with the raw Proxmox id underneath.
## 2026-11-24 — VM IP on the dashboard cards

- Each VM card on the dashboard now shows the VM's IP address under its ID, so you no longer have to open the VM to find it.
- The card shows the address the VM page last found. That covers DHCP reservations and leases, static cloud-init addresses and the guest agent. A VM you have never opened shows no IP until you open its page once; after that the dashboard remembers it.

![Dashboard VM cards with each VM's IP address under its ID](docs/screenshots/changelog/2026-11-24-dashboard-vm-ip.png)

## 2026-11-24 — Port forwarding no longer needs an SSH config

- **A VM no longer needs browser SSH set up before it can be published.** When no SSH Host/IP is recorded, the Target VM list now uses the address the firewall's own DHCP server holds for the VM: its reservation, or else its current lease on the VM's VLAN. The form shows where the internal IP came from
- **Port forwards follow the same address rules as browser SSH.** A user with *Manage port forwards* can only publish an address inside a VLAN assigned to them or one an admin assigned to that VM. Addresses reported from inside the guest never count. A VM with any other address is listed as *IP outside your networks* and cannot be selected. Admins and users with firewall-wide rights are unchanged

![Port forwarding form with a VM whose internal IP comes from a DHCP reservation](docs/screenshots/changelog/2026-11-24-port-forward-dhcp-targets.png)

## 2026-11-24 — SSH host key filled in for new VMs

- Opening SSH on a VM with no saved connection now also reads the VM's host key fingerprint after it finds the IP, so a freshly deployed VM is ready to connect with no extra clicks. Check the fingerprint before you click Connect, the same as after a manual scan.
- The automatic scan never replaces a fingerprint you typed, skips if you changed the host, and stays quiet if the VM isn't answering yet. "Scan fingerprint" still works as before.
- Changing the host or port now clears the fingerprint, so a key scanned for one address is never saved for another.

![SSH connect form for a new VM with the IP, cloud-init user and host key fingerprint already filled in](docs/screenshots/changelog/2026-11-24-ssh-prefilled-after-deploy.png)

## 2026-11-24 — Screenshots in the changelog

- Changelog entries that change the UI now come with a screenshot. Entries with one show an Example button next to the date; click it to see the picture in a popup instead of having it inlined in the list, so the changelog stays short to scroll
- The screenshot below is a stand-in to show the feature. Real entries will show the changed screen

![Example popup: this is where a screenshot of the changed screen appears](docs/screenshots/changelog/2026-11-24-changelog-example.jpg)

## 2026-11-10 — VLAN tag preview for delegated VLAN managers

- When a non-admin VLAN manager creates a VLAN, the form now shows the tag and subnet that will really be assigned. It used to guess from only the VLANs that user could see, so the preview could show a tag that was already taken by someone else.

## 2026-11-10 — Save your own Ko-fi email

- Members can save the email they pay with on Ko-fi, on the Support page. Payments from that email are then matched to their account automatically, so the owner no longer has to link the first one by hand.
- The address is self-declared, not verified. The owner sees it under linked emails as "Entered by the member" and can unlink it; an address that is already linked to someone cannot be claimed. Linking by hand from the review queue works as before.

## 2026-11-10 — Changelog formatting

- The changelog panel now shows **bold**, *emphasis* and `code` as formatting instead of printing the raw `**` and backtick characters.

## 2026-11-10 — Support payments: method switches and cost coverage

- **Payment methods.** The Support payments admin page has one switch each for PayPal, Ko-fi and bank transfer. Members only see the methods that are on. Bank transfer reports can now be switched off; you can still record a transfer yourself.
- With every method off, "Support the Lab" disappears from members' menu and from the Energy page. A member with a running PayPal subscription still sees it, so they can cancel.
- **Cost coverage for everyone.** The Support page and the Energy & Budget page now show members the projected cost for this month, what the lab's electricity has cost in total, how much of it member support has covered, and what the owner paid. The admin page shows the same with a month-by-month table. Totals only; no member is named.
- PayPal credentials are folded away behind "Change credentials" once PayPal is set up.

## 2026-11-10 — Identity prompt on user, role and power changes

- Creating or changing users, roles, invites and admin-revoked tokens, and changing live power policy, now opens the **Confirm your identity** dialog when a recent password and 2FA check is needed, then finishes the action. These pages previously showed only the error "Please confirm your password and second factor before continuing", with no way to confirm.

## 2026-11-09 — Ko-fi support

- Members can support the lab through the owner's Ko-fi page without the owner needing a business account. Ko-fi posts each payment to the portal, which records donations and membership payments as support receipts in the existing ledger. Support never changes access, quotas or priority.
- Payments in DKK are recorded straight away and count toward the budget once the owner has entered the actual processor fee. Payments in another currency (the owner's page charges EUR) wait in the review queue until the owner records the DKK amount actually received and the fee. Nothing is converted or estimated, and a missing fee is never treated as zero.
- Payers are matched to members by a Ko-fi email the owner has verified; the portal stores only a keyed hash and a masked hint. A first payment from an unknown email waits for the owner to link it, which also remembers the email.
- New Ko-fi section on the admin page now called **Support payments** (formerly PayPal): webhook URL to paste into Ko-fi, page URL, write-only verification token, enable/disable, delivery status, review queue (link, record in DKK, retry, dismiss), receipts (fee, void, reverse) and linked emails. `/support` links to the Ko-fi page when enabled and lists the member's own Ko-fi payments.
- The only new public endpoint is `POST /api/payments/kofi/webhook`. It checks the verification token in constant time before storing anything, limits body size and rate, ignores replays, and never stores the token or shipping details. See `backend/docs/kofi-support.md` for setup, exposure and the live checklist. Ko-fi's webhook format could not be verified against Ko-fi's own documentation during development; confirm it with a small real payment.

## 2026-11-09 — Month estimate, interactive power history, real server names

- **Estimated month total.** The Energy page now gives a best guess for the whole month's lab electricity cost, with a likely range, from the first day of readings. It shows what is measured, what is filled in for time without readings, and what is projected for the rest of the month. The calculated cost itself is unchanged.
- The guess learns each server's typical draw per hour of day, weekdays and weekends apart, with recent days counting more. Hours without a published spot price use the real tariffs plus a spot price estimated the same way from recent days. It replaces the "Month-end forecast" row, which only worked once all remaining prices were published.
- **Power history** charts are interactive: move the pointer, tap, or use the arrow keys to read the exact value, interval, coverage and any mode change. They now have value and time axes, energy per interval is drawn as bars, and intervals with partial coverage are dimmed.
- Administrators see the real node name on server cards and previews. Members still see only "Server 01", "Server 02".

## 2026-11-09 — Saved meter stays selected, tariff import finds its own codes

- The Energy data page now shows the saved meter and scope after a reload, instead of empty dropdowns that looked like the choice was lost. The selection itself was always saved.
- `npm run import-datahub-tariffs -- --contract <id> --auto` finds the meter's grid company and tariff codes from its ElOverblik charges, so they no longer need looking up by hand. Rates still come from Datahub, it stays a dry run until `--apply`, and retailer margin stays manual.

## 2026-11-04 — Branding and label size cleanup

- The sidebar header now reads "Homelabrrr" instead of "VM Manager", and the unmanaged-VIP delete error uses the same name.
- Remaining 10px labels on the Websites, Policies, Welcome, Hardware, VM card and other pages are now 11px; two empty-state messages use the standard muted grey.

## 2026-11-04 — Readable metadata text

- Help text, field hints, empty-state messages, table metadata and the sidebar section labels were drawn in a dark grey that was hard to read on the panels. They now use the standard muted grey.
- Small uppercase labels, table headers and metadata are now at least 11px (the sidebar section labels were 9px). Compact status chips and badges stay at 10px.
## 2026-11-03 — Energy admin pages tidied up

- The Energy data page (meter, electricity contract and cost, household bills, extra lab loads) and the Energy & Budget admin panel now use the same cards, spacing, buttons, form fields and tables as the other admin pages, with clearer headings, grouped actions and a proper layout on narrow screens.
- Bill corrections (record payment, revise, void) open in their own row under the bill instead of squeezed into the actions cell.
- Values no longer read "Unknown" or "Unavailable" while data is still loading: the page now shows placeholders until the answer arrives, and "Unknown" only appears when a value is genuinely missing. Success and error messages are now styled differently.
## 2026-10-28 — Styled confirmations, notices and dialogs

- Browser confirm and alert pop-ups are replaced by in-app dialogs and notices. Destructive actions (delete, remove, revoke, discard) use a red confirm button, and focus starts on **Cancel**. **Escape** cancels.
- Errors appear as notices in the bottom-right corner and stay until you dismiss them. Other notices close on their own.
- The firewall, Proxmox host, drain-node, policy, Caddy server, site-import, hardware, changelog and identity-check dialogs now close with **Escape**. Keyboard focus stays inside them and returns to the button that opened them.
- **Stop** on a VM page now asks for confirmation before the hard power-off. Start, Reboot, Shutdown and Stop show their progress (for example "Starting…") until the VM status refreshes.
- The VM page hides **Delete** from users who can see a VM but do not own it.
- The hardware dialog takes memory in **GB**, matching the deploy forms.
- If cloud images, templates, nodes or websites fail to load, the error is shown. Previously the page claimed none were available.
- An empty dashboard offers **Create your first VM** to users who may provision. Website upstream chips show VM names, and an invalid invite link explains how to get a new one.
## 2026-10-28 — Keyboard-friendly VM cards, movable console windows, clearer deploy forms

- **VM cards** can now be opened with the keyboard (the VM name is a real link), and the select box shows up when focused and is announced to screen readers.
- **Console windows** can be dragged with touch or a pen, moved with the arrow keys on the title bar (Shift for bigger steps), and resized from the bottom-right corner.
- **Deploy**: if your account has no VLAN yet, the deploy forms say so up front ("Ask an admin to assign you a VLAN") and the deploy button stays disabled. With exactly one VLAN it is preselected.
- The cloud-init **Username** field no longer suggests "operator"; leaving it blank keeps the image's default user.
- The 2FA step on the login page now tells you what to do if you lost your device.
## 2026-10-28 — Pin Proxmox host certificates and test connections before saving

- **Admin → PVE Hosts** can now pin a host's TLS certificate: **Fetch certificate** shows the fingerprint the host presents (handshake only, no token sent), you confirm it, and from then on only that certificate is trusted. Self-signed Proxmox hosts work this way without `ALLOW_INSECURE_UPSTREAM_TLS`.
- The pin covers every Proxmox connection: API calls, backup file downloads, the VNC console and cross-cluster migration. If the host presents a different certificate, the connection stops before the API token is sent, with a clear "certificate changed" error.
- Setting, replacing or removing a pin requires re-entering the API token secret, and pin changes are recorded in the audit log.
- A **Test connection** button tries the host, port, token and trust settings in the form without saving them, and reports whether the certificate is untrusted or changed, the token was rejected, the host is unreachable, or it timed out.
- Hosts with a certificate from an internal CA can keep TLS verification on by trusting that CA via `NODE_EXTRA_CA_CERTS` (see README).
## 2026-10-28 — Concurrent deploys can't overbook a node
## 2026-10-31 — SSH targets and website upstreams no longer trust guest-reported addresses

- Browser SSH/SFTP now reaches only addresses in your assigned VLANs and addresses an admin assigned to your VM. Addresses a guest reports itself (guest agent, cloud-init) no longer grant access.
- Website upstreams for non-admins are limited to the same set. Existing sites whose upstream no longer qualifies are unpublished by the periodic maintenance pass (not deleted); re-save them with an address in your VLAN.
- Legacy admin-assigned address rows that store only a node name now count only for the Proxmox host they were recorded on, so a same-named node on another cluster no longer inherits them.
## 2026-11-03 — Warning when the proxy drops X-Forwarded-Proto

- If a request arrives over plain HTTP while secure cookies are on, the backend now logs a one-time warning explaining the cause of the silent login loop. The README's reverse-proxy notes spell out the requirement.
## 2026-11-03 — 2FA backup codes at enrollment, lockout covers recovery codes

- Enabling 2FA now shows 10 single-use backup codes once. The 2FA login step reminds you that a backup code (or an admin) can get you back in.
- Wrong backup codes now count against the same 2FA lockout as wrong authenticator codes.
- An admin 2FA reset also deletes the user's backup codes.
## 2026-11-04 — PayPal admin page tidy-up

- The PayPal administration page now follows the same layout as the other admin pages: centred page width, consistent card padding, one set of button sizes, labelled form fields in a two-column grid, and an environment switcher with a "Live · real charges" badge in the page header.
- Review queue, manual transfers, subscriptions, offered amounts and configuration history are proper scrollable tables with status badges instead of tightly packed rows. Setup actions are grouped into four labelled steps.
- Figures show loading placeholders instead of "Unknown" or empty text while data loads, lists say "Unavailable" (with a retry) if loading fails, and error and success messages stay visible while you work further down the page.
## 2026-11-04 — Energy & Budget page: loading states and tidier layout

- Figures no longer show "Unknown" while the page is still loading. Each tile, row and chart shows a pulsing placeholder until its data arrives, and "Unknown" appears only when a finished fetch genuinely has no value. Switching month or history range shows placeholders instead of the previous selection's numbers; background refreshes stay silent.
- If a fetch fails, the affected section shows a dash and a clear "unavailable" message instead of "Unknown" everywhere, and a late response from an older month can no longer overwrite a newer one.
- The page now matches the rest of the portal: standard panel padding and borders, even spacing between sections, a smaller page heading, consistent button styles for the month picker, range toggle and CSV download, and a two-column-then-four-column tile grid that no longer cramps values on laptop widths.
## 2026-11-04 — Support page polish

- The Support the lab page now uses the same card, input and button styling as the rest of the portal, with more breathing room between boxes, a consistent two-column layout that stacks on small screens, and bigger, evenly spaced buttons aligned at the bottom of each card.
- Amounts, subscriptions and history show loading placeholders until your data has arrived, instead of briefly flashing empty or "No ... recorded" text.
- Clearer states: PayPal buttons say "Opening PayPal…" while busy, returning from PayPal shows a verifying message, and success, pending/cancelled and error messages have distinct colours.

## 2026-11-03 — Roomier, consistent iLO power panels

- The Hardware / iLO, Power telemetry and Power policy panels on PVE Hosts and in Edit Host now use the same spacing, panels, buttons, inputs and tables as the other admin pages: grouped controls (live control, automation), labelled fields, a proper window editor and history tables.
- Panels show a loading skeleton instead of briefly reading "not configured" or "unknown", a failed load shows an error with Retry, and empty schedules or history show an empty state.
- Behaviour and confirmations are unchanged.

## 2026-10-28 — Fixed price plus tariffs contracts

## 2026-11-03 — Time-of-day grid tariffs from Datahub

- Network tariffs like Cerius "Nettarif C time" are now stored at their real local-hour rates (night 00–06, day 06–17 and 21–24, peak 17–21) instead of one daily figure, so both the lab cost and price-based power control see the correct price for the exact hour.
- New `npm run import-datahub-tariffs` reads published charges from Energi Data Service (DatahubPricelist) and stores them as contiguous Europe/Copenhagen hour blocks on a contract, with DST and season changes handled and gaps rejected. Dry run by default; `--apply` writes. Transmission + system tariff and elafgift stay separate components, rates are stored excluding VAT (applied once by the contract), and fixed subscriptions stay in the contract's monthly fee.
- The contract tariff list shows the most recent 500 intervals, so current and future rates stay visible.

## 2026-11-03 — Energy data forms ask for identity confirmation

- Saving an ElOverblik token, selecting a meter, disconnecting, and adding electricity contracts or tariffs now open the password + authenticator dialog when a recent confirmation is required, and retry the save afterwards. Before, they only showed "Please confirm your password and second factor before continuing" with no way to confirm.

## 2026-10-28 — Fixed price plus tariffs contracts

- Electricity contracts have a new agreement kind, **Fixed energy + charges**: a fixed energy price (excluding VAT) plus separately applied network, system, tax and retailer tariffs.
- Tariffs and VAT are applied exactly as for spot contracts: VAT is added once, tariffs already marked VAT-included are not taxed again, and a missing or overlapping tariff leaves the price incomplete instead of guessing. The retailer margin is optional.

## 2026-10-28 — Concurrent deploys can't overbook a node

- A deploy now holds its memory and disk on the target node until it finishes. Two deploys submitted at the same moment can no longer both pass a storage check that only one of them fits.
- When a deploy is refused for space, the message says how much is held by other deploys still in progress.

## 2026-10-28 — Louder startup warnings for key and bootstrap mistakes

- The backend now logs `secrets_undecryptable` at startup when stored secrets can't be decrypted with the configured `SECRET_ENCRYPTION_KEY`, instead of failing later on upstream calls and 2FA logins.
- A warning is logged when `INITIAL_ADMIN_PASSWORD` is still set after the first admin exists.
- The backend container runs with an init process, so child processes are reaped and shutdown signals are forwarded.
- The README backup section now says the encryption keyring must be kept alongside database backups.

## 2026-10-28 — Upstream calls can no longer hang or balloon

- Proxmox and FortiGate API calls now have a 60-second total deadline and a 32 MB response limit, on top of the 15-second idle timeout. A slow-drip or oversized response fails the request instead of tying it up indefinitely.
- Waiting for a Proxmox task (clones, migrations) still rides out short outages, but gives up with the real error after 5 minutes of failed status checks instead of silently retrying for up to 4 hours.
- VMID allocation and node lookups query all Proxmox hosts in parallel, so one dead host costs one timeout instead of one per host. Unreachable hosts are logged as `pve_host_unreachable` with the host name, so "node not found" has a visible cause.

## 2026-10-28 — Phone and tablet layout

- Below laptop width the sidebar moves into a slide-in drawer opened from a **menu** button in a new top bar. It traps focus, closes on Escape, a tap outside or navigation, and returns focus to the button. Desktop layout is unchanged.
- Data tables (users, roles, VLANs, templates, assignments, audit log, snapshots, SSH keys, websites, recent provisions) scroll sideways inside their panel instead of being cut off.
- The **My VMs** header and summary bar wrap on narrow screens.
- Console windows are shrunk and moved to fit the screen when opened, tiled or when the window is resized.

## 2026-10-28 — Audit log filters and CSV export

- The **Audit Log** action filter now lists every action that has actually been recorded, instead of a fixed list of about 25.
- New filters for **user** and a **date range** (the end date counts in full). They combine with the action and target filters.
- **Export CSV** downloads the filtered log (newest first, up to 50,000 rows). Spreadsheet formulas in exported text are neutralised, and each export is recorded in the audit log.

## 2026-10-28 — Failed background deploy steps no longer leave a VM stuck "in progress"

- If background work after a deploy fails unexpectedly (for example recording ownership or tagging), the VM moves to **needs review** with the cause shown, instead of staying in "creating" indefinitely with the error only in the server log. A more specific status already recorded by a deploy step is kept.
- Deploy failures, VLAN-tag failures and auto-placement skips are now structured log events (`provision_*_background_failed`, `provision_vlan_tag_failed`, `placement_node_skipped`) with the provision ID and VMID.

## 2026-10-28 — VM page sticky header, section nav and IP

- The **VM page** identity header (name and status) and section nav (Overview, Performance, Snapshots, Backups, IP, SSH) stay pinned while you scroll. Power and connect actions scroll away to keep the sticky area compact on small screens.
- The VM's IP address is shown next to the VMID, taken from cloud-init, DHCP or the guest agent, with a **copy** button.
- The app is now called **Homelabrrr** everywhere in the UI (browser tab, sidebar, sign-in screen).
- Firewall policy service colours use the design-language accent and status colours instead of a rainbow palette.

## 2026-10-28 — Readable primary buttons and labelled form fields

- Primary (orange) buttons and active tabs now use dark text instead of white, so their labels meet contrast guidelines. They also show a clear focus ring when reached by keyboard.
- Form labels in the SSH key, SSH connect and user management forms are now linked to their inputs: screen readers announce them, and clicking a label focuses its field.

## 2026-10-28 — Frontend container runs without root

- The frontend container now runs nginx as its unprivileged `nginx` user and listens on port 8080 inside the container. The published host port (8181) is unchanged. If you have a compose override that targets the container's port 80, change it to 8080.
- The frontend container has its own health check.

## 2026-10-28 — Switching a Caddy server to API-only mode removes its old routes

- Clearing a Caddy server's SSH host (switching from Caddyfile sync to API-only mode) now empties the Homelabrrr snippet and reloads Caddy first, then re-publishes the sites through the admin API. Before, the old Caddyfile routes stayed live and came back on every reload, out of reach of API-mode unpublish and delete.
- If the snippet can't be cleared (SSH unreachable, validation fails), the switch is refused and the server stays in Caddyfile mode, with the reason shown.

## 2026-10-28 — SSH works with fewer steps after deploy

- The SSH connect form now suggests the cloud-init user the VM was deployed with instead of `root`, and fills in the VM's detected IP the first time it's opened.
- SSH connection failures now say what to check (wrong username or key, VM still booting, SSH not running) instead of showing the raw error.

## 2026-10-28 — Revoking a session closes its open consoles

- Signing out, revoking a session under Account (one or all others), signing in again, or an admin deleting the user now also closes every SSH and VNC console that session had open. Before, consoles opened earlier kept running after their session was revoked.

## 2026-10-28 — VLAN access follows the subnets firewalls actually provisioned

- Browser SSH targets, website upstreams and public-IP targets now check your VLANs against the subnet each firewall sync recorded, so deployments that don't use the `10.x` scheme no longer refuse addresses in your own VLAN — and no longer accept the unused `10.x` range.
- A VLAN synced to several firewalls covers each firewall's recorded subnet. Firewalls synced before subnets were recorded keep the previous behaviour (configured subnet or default scheme) until re-synced.

## 2026-10-28 — A slow iLO no longer delays its neighbours

- Hardware telemetry now polls each node independently (still at most two at a time), so one slow or unresponsive iLO no longer holds back the next node's power reading for up to a minute.

## 2026-10-28 — Search and filter on the Websites page

- The **Websites** page now has a search box that matches domain, upstream host/port, site kind and owner.
- Status chips with counts (live, error, blocked, publishing, …) narrow the list to one status. All in-progress pipeline steps count as **publishing**.
- When nothing matches, a **Clear filters** button resets the view.

## 2026-10-24 — Upstream host fields reject non-canonical IP spellings

- Proxmox, FortiGate, Caddy SSH and iLO host fields now accept only a canonical IPv4/IPv6 address or a DNS hostname. Spellings such as `0127.0.0.1`, `0x7f.0.0.1` or `127.1` are rejected with a clear error, closing the TLS hostname-verification gap from the Node.js October 2026 security release regardless of the runtime version.

## 2026-10-15 — Cloud-image deployment no longer requires host SSH

- **Virtual disk size is verified through the Proxmox API instead of root SSH.** Cloud-image deployments work on API-only hosts while capacity checks, quota reservations, and disk resizing still account for the image's full virtual size, not its smaller downloaded file size.
- **Unverifiable images still block deployment.** Missing or invalid volume metadata and failed API requests stop the import before a VM is submitted.

## 2026-10-11 — Pin the iLO certificate

- iLO connections can now **pin the iLO's own certificate**, and this is the default for new connections. In Edit Host → Hardware / iLO, click **Fetch certificate**, compare the fingerprint with the iLO web interface and confirm it. This works with the self-signed certificates iLOs ship with and needs no `ALLOW_INSECURE_UPSTREAM_TLS`.
- Before the password is sent, every connection checks that the iLO still presents the pinned certificate. If the certificate changes, collection, tests and power control stop with a "certificate changed" message until you confirm the new certificate. Re-pinning requires re-entering the iLO password.
- Fetching the certificate only completes a TLS handshake. It sends no credentials and no HTTP request.

## 2026-10-11 — iLO settings in Edit Host and clearer connection failures

- iLO connections are now set up in the **Edit Host** dialog, with one Hardware / iLO section per node. The node row keeps the status, the read-only test, telemetry and the power policy.
- A saved iLO connection stays editable: the form keeps the saved values and shows a confirmation instead of collapsing.
- A failed iLO test now says why: connection refused, no route to the host, a TCP timeout, a TLS handshake failure (with the error code) or the HTTP status and Redfish path the iLO answered with. TLS handshake errors are no longer reported as "unreachable".
- iLO reads wait up to 10 seconds for a silent connection instead of 5, because iLO 4 can be slow to answer some Redfish resources. The 15-second limit per request is unchanged.

## 2026-10-11 — Power & Energy: iLO power modes, electricity costs and private PayPal support

A private, optional Power & Energy area: measure what the lab's physical servers draw, steer their HPE Power Regulator mode by schedule and electricity price, see what that costs, and let invited members chip in. Everything starts disabled. Operators: see `backend/docs/power-energy-runbook.md` for the rollout order.

### Hardware & telemetry
- Each physical Proxmox node can get its own HPE iLO 4/5 connection under PVE Hosts → Hardware. Setup and connection tests only read the Redfish API, never change server settings, and report generation, firmware, regulator mode, chassis watts, trust problems and privilege problems.
- iLO passwords are encrypted and never sent back to the browser. TLS verification stays on, with support for a private CA. Edits and node rebinds keep the server's physical identity and require a fresh test, and a different server needs a new connection.
- Opt-in power telemetry records input watts and regulator mode about once a minute without an open browser. Readings are integrated into 15-minute energy buckets and Copenhagen-local daily totals that handle daylight-saving changes. Missing readings stay as gaps and are never counted as zero.
- iLO reads have hard deadlines. Repeated credential rejections pause collection to avoid locking the account, and failed connection tests are remembered.
- Optional temperature, fan and power-supply health is collected where the iLO supports it.
- The Hardware panel charts power over time, with gaps and markers where the regulator mode changed.
- Retention of server energy data is configurable. Decommissioned iLO connections no longer block deleting a PVE host.

### Power modes & price rules
- A weekly Copenhagen schedule sets Low, Dynamic or High per window. The preset is High on Mon–Fri 16:00–02:00 and Sat–Sun 12:00–22:00 and Low otherwise, and daylight-saving gaps and repeated hours are handled.
- Optional price rules in DKK/kWh cap the mode when power is expensive and boost it when power is cheap, with hysteresis and a minimum interval between automatic upshifts. Missing prices fall back to the schedule.
- Manual overrides run for a fixed number of minutes (three hours by default), until the next schedule boundary, or until cleared.
- Automation can be paused per node or for all nodes at once. A mode changed outside the portal puts the node on hold. The hold lifts at the next weekly boundary, or on Resume, which adopts a fresh reading.
- A seven-day preview shows upcoming decisions and their reasons. An "if enabled" preview shows the same before you turn control on.
- Only the runtime Power Regulator setting is ever written: never a reboot, BIOS setting, power cap or VM action. Hosts that are off or booting are never touched.
- Live control needs a capability test, recent reauthentication and explicit enablement. Every mode change is claimed, recorded before it is sent and verified by reading it back.
- Failed or unverified changes back off and are re-read before any retry, with one notification per failure streak. An interrupted action no longer blocks later edits.
- An operation history records each change with the revisions, price and thresholds behind it.

### Electricity data & costs
- An ElOverblik Customer API import covers one explicitly selected meter, which defaults to whole-household scope and is never counted as server use. It backfills 13 months, refreshes every six hours, and records skipped ranges.
- The import honours `Retry-After` and backs off on errors. It pauses with one notification when the token or meter needs attention, restarts its backfill when you change meters, and supports period resyncs and an explicit history purge.
- You can record dated spot or fixed all-in contracts, tariffs, VAT treatment and fixed monthly charges. Nothing is prefilled.
- Contracts can be ended or superseded with an audited reason. A month that spans contracts is priced per contract, with fixed fees pro rata.
- Energi Data Service day-ahead prices are cached per area, and gaps from outages are backfilled.
- Tariff observation history is kept, including when a tariff returns to an earlier version.
- Optional extra-load estimates cover switch or UPS overhead outside the measured server power. Monthly previews keep server cost, fixed-fee share, household bills and forecasts separate.
- Completed months finalize as immutable, revisioned statements. A month with incomplete data finalizes only with an explicit acknowledgement, and closed months always show their finalized figures.
- Bills can be voided or revised, record partial payments, and show an estimated lab share.
- Energy history is kept for five years.

### Private support (PayPal)
- Members can optionally support the lab with PayPal-hosted one-off payments or monthly subscriptions at offered amounts, change or cancel their own subscription, and review their own verified payments. Support never changes access or quotas.
- Sandbox and live are configured separately, and checkout starts disabled. Setup is versioned, with idempotent product, plan and webhook creation and a read-only connection test.
- Payments count only after a verified webhook or provider readback, using PayPal's actual fees. Unknown fees, pending payments, denials and disputes are never estimated or subtracted.
- Refunds and partial refunds are covered before income is finalized. Non-DKK amounts are kept as separate records.
- Reconciliation is isolated per subscription and recovers missed webhooks. Checkout, capture and webhook traffic are rate-limited.
- Admins get reconciliation health, a subscription list with cancellation, a review queue (retry, or dismiss with reauthentication) and a formula-safe CSV export.
- A manual bank-transfer fallback needs admin confirmation with evidence and protects against duplicating a PayPal payment.
- Monthly allocation credits net support against finalized electricity cost. A refund that leaves a month negative stays visible in that month as an owner-funded adjustment. Only positive credit carries forward, so later contributions never repay a loss.

### Energy & Budget dashboard
- The new Energy & Budget page for signed-in members shows current server power, integrated kWh and coverage, 24-hour and 7-day history, and per-server status under generated aliases.
- The page also shows the current price with its validity, the calculated cost (live estimate or finalized statement) and aggregate funding figures.
- Values without a verified source are shown as unknown. Hardware addresses, meter IDs, household readings and contributor identities never reach the page.
- Funding progress is measured against the finalized lab cost, or a clearly labeled estimate for the current month, and never shows a misleading 100%.
- Each part of the page loads on its own, so one failing source no longer blanks the whole page. Figures come from one consistent set of revisions, or the page says they don't.
- Cost breakdown with component status, a separate forecast and provenance. Credit carried in is kept apart from new receipts; pending and disputed payments are shown but not counted.
- Plain-language mode reasons, weekly baseline, next known change and a 24-hour schedule/price preview; periods after the last published price are marked unknown.
- Monthly history, mode-change markers on the power chart and a member CSV export.
- Retired servers keep their past energy, and server aliases no longer shift.
- Optional sharing of the monthly household invoice or paid total, off by default.
- Admin panel with setup links, source and payment health, and a reauthenticated export of budget records; a new admin screen records payments on, voids and revises household bills.
- Payment pages are never cached.

### Safety & defaults
- Every integration stays off until configured. iLO, ElOverblik and PayPal secrets are encrypted at rest and included in key rotation.
- The only public endpoint is the signature-verified PayPal webhook.
- Everything was verified only with fixtures, fakes and disposable databases, never against a live iLO, ElOverblik account or PayPal account. The runbook's live verification checklist lists what the owner must confirm first.

## 2026-10-03 — Reliability fixes for file transfers, backups, and dialogs

- **SFTP uploads no longer truncate the destination before the transfer succeeds.** Uploads stream into a unique temporary file in the destination directory, then commit by rename after transfer and metadata checks. Symlink destinations are rejected; overwrites preserve the existing owner, group, and mode, and new files stay owner-only (`0600`)
- **SFTP tokens stay bound to the portal session that created them.** Each operation requires that same live interactive session and current VM permissions; logout, session revocation, or lost access blocks subsequent operations. The 30-minute idle timeout is capped by an eight-hour absolute lifetime
- **A portal database backup is verified only after a full restore.** The off-host archive is restored into a disposable PostgreSQL database and checked against migration and critical-table row counts from the dump's snapshot before cleanup. Operations shows the last successful full-restore verification time, even after a later failure; verification requires `CREATEDB` and disk space for a full database copy
- **An expired Files tab reconnects instead of signing you out.** All SFTP operations, including uploads and Blob downloads, recognise `410` / `SFTP_SESSION_EXPIRED` and offer Reconnect with the same credentials and directory. A genuinely expired portal session still redirects to sign-in
- **Console pop-out is safe under React StrictMode.** A click opens only one window, isolates its opener, and removes only the selected dock session after the popup opens. A blocked popup leaves the console mounted and shows an accessible error with retry guidance
- **Late SFTP responses no longer overwrite the directory you just opened.** Superseded listings are cancelled, mutation refreshes stay tied to their confirmed directory, and expiry or reconnect invalidates old-token completions and stops remaining uploads in the old batch
- **Website polling stops when its page or card is replaced or unmounted.** Cleanup cancels timers and requests; late successes or failures cannot update state, call completion handlers, or schedule another poll
- **Shared dialogs now support keyboard and assistive-technology navigation.** Modals have an accessible title and Close control, focus the content on opening or content transitions, trap focus in the topmost dialog, restore the trigger on close, and keep background scrolling locked safely across nested dialogs

## 2026-10-02 — User edits are staged and applied together after a review

- **Clicking a toggle in Manage User no longer changes the account instantly.** Role, permissions, Enforce 2FA, quotas, and VM/VLAN assignments are now staged locally; changed controls are marked as pending and a sticky "N pending changes — Discard / Review & Apply" bar appears. Closing the dialog with pending edits asks first
- **A review step lists every change before it is saved.** Grants, revocations, field and quota changes are shown as a diff; high-impact changes (granting `Operate all VMs`, a role that grants it, or turning off Enforce 2FA) require typing the username to confirm
- **All staged changes apply in one transaction.** The new `PATCH /api/admin/users/:id` validates the whole batch first, keeps each change behind its own permission check (assignment managers can still stage VM/VLAN changes but nothing privileged), audits every applied change, and rolls everything back if any part fails
- **Two admins can no longer silently overwrite each other.** The dialog loads a version of the user's state; if someone else changed the user meanwhile, applying answers `409` and the dialog reloads the latest state

## 2026-10-02 — Role management: clone, holders, safer delete, and review before save

- **Clone a role in one click.** Every role (built-ins included) has a Clone action that copies its permissions, quotas and description into a new editable role, named `<role> (copy)` unless you pick a name. Holders are not moved
- **See who holds a role and assign it in bulk.** The Users count opens the holder list, and admins can tick several users to assign the role in one go
- **Deleting a held role can move its users instead of stranding them.** The delete dialog shows how many users hold the role and lets you reassign them to another role; the move and the delete now run in one transaction
- **Role edits are reviewed before they apply.** Saving a role shows a diff of granted/revoked permissions and quota changes, plus how many users it affects, and `Operate all VMs` is flagged as high blast radius. Closing the editor with unsaved edits asks first
- **Quality-of-life extras.** Expand a row to see its granted permissions, filter roles by name or permission, select/clear a whole permission group, compare two roles side by side, export/import a role as JSON (permissions unknown to this instance are dropped after asking), and jump to a role's audit history
- **Role history survives renames.** New audit entries carry a stable `target_ref` (e.g. `role:12`, migration `0002`), so a role's History link keeps its rename and later entries without picking up another role that reused its name. Pre-upgrade events were recorded by name only; a separate **Legacy** link shows name-matched entries with a warning that they may belong to a former role. Renames are recorded in the new entry detail

## 2026-09-18 — Malformed workflow links no longer crash with a server error

- **Opening a workflow, run, or firewall-scoped workflow link with a non-numeric id answered `500`.** The workflow routes and run-listing filter passed the raw parameter into an integer column, which PostgreSQL rejects — the same class as the website and template routes fixed just before
- **Non-numeric workflow ids now resolve to "not found".** All six id routes answer their existing `404`, and a malformed run-list filter returns an empty list instead of crashing. A regression test covers all eight endpoints

## 2026-09-18 — Malformed template links no longer crash with a server error

- **Editing or deleting a provisioning template with a non-numeric id answered `500`.** The admin template routes passed the raw route parameter into an integer column, which PostgreSQL rejects — the same class as the website routes fixed just before
- **Non-numeric template ids now answer `404`.** Both routes parse the id first and return "Template not found" for anything that isn't an integer. A regression test covers both endpoints

## 2026-09-18 — Malformed website links no longer crash with a server error

- **Opening a website or server link with a non-numeric id answered `500`.** The lookup helpers passed the raw route parameter into an integer column, which PostgreSQL rejects — while the notifications, portal, and image routes already answered `404` for the same input
- **Non-numeric ids now resolve to "not found".** The shared site/server lookups and the two admin site routes parse ids defensively, so `/sites/abc` and friends answer `404` like a numeric miss. A regression test covers all six affected endpoints

## 2026-09-18 — Double-submitted VM migrations no longer run twice

- **Starting the same migration twice launched two competing transfers.** The already-running check and the migration insert were separate steps with seconds of Proxmox calls between them, so a double-click, retry, or script could pass the check twice and run duplicate cross-host copies with conflicting source rewrites
- **One VM can now have only one running migration at the database level.** A partial unique index enforces a single `running` row per VMID while leaving finished history untouched, and the loser gets the existing "already running" response. A regression test races two inserts and asserts exactly one wins

## 2026-09-18 — Concurrent Proxmox host deletes can no longer remove the last host

- **Two simultaneous host deletions could wipe out every Proxmox host.** The last-host guard and the dependency check both ran outside the delete transaction, so two racing deletes each observed two hosts and each removed one — leaving zero hosts and no way to manage the cluster from the portal
- **Host deletion now locks the host rows before counting.** The count, dependency check, and delete run in one transaction on locked rows, so the loser gets the existing "Cannot delete the last host" response. The route also handles that code directly instead of surfacing a server error. A concurrency regression test races two deletes and asserts exactly one wins

## 2026-09-18 — Account pages no longer crash for sessions of deleted users

- **Changing the password, starting 2FA setup, or registering a passkey with a deleted account's session crashed with a server error.** Deleting a user leaves their session rows live, and the per-request session re-hydration races the handler, so these routes could look up a user row that no longer exists and dereference it — answering `500` instead of treating the caller as signed out
- **A missing user row is now answered as an expired session.** `change-password`, `2fa/setup`, and `passkeys/register/options` return `401` when their account no longer exists, matching `GET /api/auth/me`, so the browser redirects to sign-in. A regression test deletes the account mid-session and asserts all three routes answer `401`

## 2026-09-18 — An expired file-browser session no longer signs you out

- **Leaving the SSH Files tab open past its session timeout threw the user back to the sign-in page.** Every SFTP operation answered `401` when its short-lived file-browser token had expired, even with a perfectly valid portal session. The single axios instance treats any `401` outside the signed-out routes as an expired session, so an idle Files tab discarded its state and forced a fresh login instead of reporting the timeout
- **A stale file-browser token is now a reconnect prompt, not a session expiry.** The SFTP routes answer `403` with the machine-readable code `SFTP_SESSION_EXPIRED`, keeping `401` reserved for "not signed in". The Files tab stays put, shows an inline "session expired" notice with a Reconnect button, and mints a fresh token with the same key and passphrase. A regression test covers all six token paths, and genuinely signed-out callers still get `401` from `requireAuth`

## 2026-09-18 — Assigned LXC containers no longer show as errors in the VM list

- **The dashboard showed every assigned LXC container as an error entry with a placeholder name.** `GET /api/vms` only queried the qemu status endpoint when building the user's VM list; for an assigned container that call fails, and the route fell straight through to the `status: 'error'` / `VM <id>` shape instead of trying the LXC endpoint
- **The VM list now falls back to the LXC status endpoint, matching every other VM route.** If the qemu lookup fails the route retries through LXC (marked `type: 'lxc'`, qemu entries get `type: 'qemu'`), and only reports the error shape when both lookups fail. A regression test drives the fallback against a fake PVE API

## 2026-09-18 — Mistyping a confirmation password no longer signs you out

- **Entering the wrong current password or authenticator code threw the user back to the sign-in page.** `PUT /api/auth/change-password` and `POST /api/auth/reauthenticate` answered `401` when the supplied confirmation credentials were wrong. The single axios instance treats any `401` outside the signed-out routes as an expired session and sends the browser to `/login`, so one typo in the Password card — or in the "Confirm your identity" dialog on the account and Operations pages — discarded the half-filled form and the pending action instead of reporting the mistake
- **Wrong confirmation credentials are now a validation failure, not a session expiry.** Both endpoints return `403` with the machine-readable code `CONFIRMATION_FAILED`, so the page stays put and renders the existing "Current password is incorrect", "Password confirmation failed", or "Second-factor confirmation failed" message. `401` keeps its single meaning of "not signed in" — a genuinely expired session on these endpoints still redirects to the sign-in page

## 2026-09-18 — Invite links can only be redeemed once

- **Simultaneous registrations could redeem the same invite more than once.** Redemption now locks the invite row inside the account-creation transaction before checking its status, so only one registration succeeds and competing requests receive the existing already-used response.
- **Failed registrations leave the invite available for retry.** PostgreSQL regression tests cover concurrent redemption and rollback after a duplicate username.

## 2026-09-15 — SSH Files tab now preserves selected key and passphrase

- **Opening the Files tab in browser SSH sessions ignored the key and passphrase the user selected during connection.** When a user chose a non-default SSH key, or entered a passphrase for an encrypted key, the terminal would authenticate successfully but subsequent attempts to open the Files tab would silently use the first key from the list with an empty passphrase, causing authentication failures without any user-facing indication that the wrong credentials were used
- **Files tab now uses the same credentials that authenticated the SSH terminal.** The form state—key selection and passphrase—is captured when the user connects and passed through to `/api/sftp/connect`; the Files tab respects this context instead of fetching available keys and defaulting to the first one
- **Reconnecting the SSH terminal correctly re-initializes SFTP with the right key and passphrase.** A dropped shell or reconnect now restores the full authentication context, so the Files tab continues to function with the credentials the user originally provided

## 2026-09-15 — SSH terminal input encoding preserves UTF-8 characters

- **Typing or pasting non-ASCII characters into the SSH terminal dropped or corrupted the input.** When sending input from the terminal to the backend, the frontend used `btoa()` directly on the JavaScript string. Characters outside Latin-1 (> 0xFF, such as CJK, Cyrillic, Arabic, or emojis) threw an `InvalidCharacterError` and were silently dropped, while characters between 0x80 and 0xFF (such as accented letters `é`, `ü`, `ñ`) were encoded as single bytes rather than standard UTF-8 byte sequences, corrupting the input sent to the SSH stream
- **SSH terminal input now converts characters to UTF-8 bytes before base64 encoding.** A dedicated helper encodes the input string into a UTF-8 `Uint8Array` via `TextEncoder` before converting to base64, ensuring accented letters, non-Latin scripts, and emojis are transmitted accurately to the remote shell

## 2026-09-15 — Lease sweep race condition resolved for renewed and exempt VMs

- **The background lease sweep could shut down VMs and mark renewed or exempted leases as expired.** When running the periodic lease sweep, an initial query captured expired leases, followed by a cluster-wide enumeration of virtual machines across Proxmox hosts. If a user renewed their lease or an administrator marked it exempt during that enumeration window, the sweep continued with stale lease data: it shut down the newly renewed or exempt guest and updated its database status to expired, corrupting the lease record with a future expiry date and an expired status
- **The lease sweep now verifies current lease state before stopping any guest and guards the database update.** Before shutting down a virtual machine, the sweep re-reads the lease record from the database to confirm it is still un-exempt, un-expired, and past its expiration timestamp. The post-shutdown database transition is further protected inside an exclusive transaction that ensures `expires_at` matches what was verified and remains un-exempt, skipping any lease renewed or modified in flight

## 2026-09-15 — Port forward and VLAN tracking records are preserved when firewall teardown fails

- **Deleting a port forward or unsyncing a VLAN from a firewall used to delete the database tracking record even when the firewall failed to tear down the artifacts.** The workflow teardown engine caught upstream FortiGate errors (such as timeouts, connection refusals, or permission failures) and returned them in an error list rather than throwing. The deletion and unsync routes ignored this error list, deleted the `managed_vips` or `firewall_vlan_sync` records from the database, and returned `{ ok: true }`. Because the tracking records were deleted, subsequent retries failed with "Cannot delete unmanaged VIPs" or 404, leaving orphaned policies and VIPs on the firewall
- **The routes now inspect teardown results and preserve tracking records if any errors occur.** If FortiGate artifact deletion fails, the tracking row remains intact in the database, a failure audit event is logged, and a 502 response is returned with sanitized failure details so the operation can be safely retried once the firewall is reachable

## 2026-09-15 — Restoring LXC backups uses the correct Proxmox container restore parameters

- **Restoring an LXC container backup was sending VM-style restore parameters to Proxmox, causing validation failures.** The restore endpoint correctly routed requests to `/nodes/{node}/lxc` for containers, but supplied `{ vmid, archive, force: 1 }` in the request body. Proxmox's LXC creation API requires `ostemplate: <archive>` and `restore: 1` (along with `force: 1` when overwriting an existing container), and rejects `archive` as an unrecognised parameter. Container restores from both classic vzdump archives and Proxmox Backup Server snapshots failed validation upstream as a result
- **Container restores now pass `ostemplate`, `restore: 1`, and `force: 1` to the LXC endpoint.** Restoring QEMU virtual machines is unchanged and continues to send `archive` and `force: 1` to `/nodes/{node}/qemu`. Optional target storage parameters continue to be forwarded for both guest types

## 2026-09-14 — Ordinary file-manager mistakes no longer take the portal down with them

- **Opening a folder that is not there, downloading a file that has been moved, creating a folder that already exists, or deleting something already gone used to hang the request — and could take the backend with it.** Four of the SFTP browser's operations reported upstream failures through a callback that had no way to report anything: the error handler referred to a variable that was never passed in, so instead of a "path not found" the request simply never answered, and the fault escaped every safety net the route had around it. Any signed-in user with a live SFTP session could trigger it by accident, on the first typo
- **Those four now answer the way the rest of the file manager already did.** A missing path comes back as *The remote path was not found*, a folder that exists as *The remote path already exists*, a refusal from the remote host as *The remote server denied this file operation*, and anything else as a plain *The SFTP operation failed* — each with a request ID for the log, and none of them carrying the remote host, the path, or key material into the browser. The SSH connection behind the failed operation is closed either way, and the portal keeps serving

## 2026-09-14 — A VLAN change can only set a VLAN

- **Changing a VM's VLAN now accepts a VLAN number and nothing else.** A Proxmox network card is configured as a comma-separated list of properties — `virtio=…,bridge=vmbr0,tag=100` — and the tag you submit was pasted into that list as-is while only its leading digits were checked against the VLANs assigned to you. A value written as `100,trunks=200` therefore passed the check as plain VLAN 100 and then went upstream carrying a second network property of its own choosing. The tag is now read as a whole number between 1 and 4094, and it is that number — never the text you typed — that is written to the network card, so what gets authorised and what gets configured can no longer differ
- **Anything that is not a plain VLAN number is refused before the portal talks to Proxmox**, with *"Invalid VLAN tag"*: values carrying a comma or a second property, trailing characters, fractions, and tags outside the 802.1Q range. The interface being changed is likewise checked against the real network-card names (`net0`–`net31`). Administrators are held to the same parsing — being an admin lets you pick any VLAN, including the untagged native network, but not smuggle extra settings through the VLAN field
- **Valid VLAN changes are unaffected.** A VLAN assigned to you still applies exactly as before, one not assigned to you is still refused, and clearing the tag to return a VM to the untagged network remains administrator-only

## 2026-09-14 — A rejected role edit no longer half-applies

- **Saving a role with a bad quota used to change its permissions anyway.** Edit a role, tick a different set of permissions, and type something a quota will not accept — a negative core count, say — and the save came back refused with *"Quota values must be non-negative integers"*, as it should. What it did not say is that the permission list had already been replaced before the quota was ever looked at, so every holder of that role silently gained or lost access while the screen reported a failed save. Renaming a role and changing its description had the same problem: they landed one at a time, and whatever was checked later could still reject the save on top of them. The refused save was also missing from the audit log, so there was no record of the change it had actually made
- **The whole edit is now all-or-nothing.** Every field is checked before anything is written, and the name, description, permissions, and quotas are then applied together in a single database transaction. A rejected save leaves the role exactly as it was, and a database failure partway through rolls the rest of it back rather than leaving a role half-updated. Successful saves are unchanged — same fields, same audit entry
- **Creating a role is atomic too**, for the same reason: a new role and its permission set now commit together instead of as two separate writes

## 2026-08-24 — Three more settings that stopped taking effect in the PostgreSQL move

- **A VM's power schedule showed itself as switched off even while it was running.** Open the schedule on a VM that sleeps overnight and the *Enabled* toggle came up unchecked, the **Skip tonight** button was missing entirely, and the "sleeps 23:00–08:00" badge never appeared on any VM card. The schedule itself was working the whole time — VMs were still being stopped and started on time — but everything that reported it read a true/false flag as if it were still the old numeric `1`, and `true` never equals `1`. The real risk was the toggle: anyone who reopened a working schedule saw it off, and saving from there genuinely switched it off. All of it reads correctly again
- **Disabling a public IP pool did nothing.** A pool switched off was still handing out addresses and still accepting new port forwards onto them — the same flag comparison, so the check that should have refused with *"Public IP pool … is disabled"* could never fire. Turning a pool off now takes it out of service for both assignments and published ports, as it was meant to
- **Per-host default storage on a cloud image was ignored at deploy time.** Setting a target pool per Proxmox host saved correctly and displayed correctly, but the deploy form never pre-selected it and automatic host placement never used it — the setting is stored as structured JSON now and the code reading it was still unpacking it as text, failing quietly and falling back to picking storage on its own. The pool you configured is used again
- **The admin user list reports its counts as numbers again.** VM count and recent-failure counts were coming back as text (`"3"` rather than `3`) since the move. Nothing on screen looked wrong, but it was a change nobody asked for in what the API returns

## 2026-08-24 — The "Verify TLS certificate" switch on a firewall works again

- **Unchecking *Verify TLS certificate* on a FortiGate had no effect at all.** Pushing a VLAN to a firewall that still presents an untrusted self-signed certificate failed with *"FortiGate connection error: unable to verify the first certificate"* — the exact error the checkbox exists to avoid — because the portal went on verifying whatever the box said. The setting became a real true/false value in the PostgreSQL move, and the code that reads it was still comparing it against the old numeric `0`; `false` never equals `0`, so every firewall came out on the verifying side and the switch was decorative
- **The Caddy admin API had the same dead switch**, in the same line of code, and is fixed with it
- **Turning verification off now tells you what it needs.** Insecure upstream TLS is deliberately gated behind `ALLOW_INSECURE_UPSTREAM_TLS=true` — a guard that until now was unreachable, since nothing ever reached the off state. With the switch off and the variable unset, the portal answers *"FortiGate TLS verification is disabled. Re-enable TLS verification or set ALLOW_INSECURE_UPSTREAM_TLS=true as a temporary exception"* instead of a certificate error that pointed at the wrong problem. The right fix for a homelab FortiGate is still to trust its certificate rather than to stop checking
- **The secure default is unchanged.** Only an explicit *off* is insecure — a firewall or Caddy server with no setting recorded verifies, exactly as before

## 2026-08-18 — Moved the database to PostgreSQL

- **Homelabrrr now stores everything in PostgreSQL instead of SQLite.** The whole backend was rebuilt on Drizzle ORM and TypeScript, and `docker compose up` now brings up a bundled `postgres` service alongside the app. This lifts the single-file database ceiling — real concurrency, proper types (true/false flags, timezone-aware timestamps, native JSON), and room to grow — while every feature works exactly as before
- **Existing installs upgrade without losing anything.** A one-time import tool copies a live `db.sqlite` into PostgreSQL, preserving users, hosts, keys, assignments, leases, audit history, and every encrypted secret byte-for-byte, and prints a table verifying the row counts on both sides before you cut over. The old data volume is kept as a rollback path until the first PostgreSQL backup is verified — see **Migrating from SQLite** in the README
- **Backups are now PostgreSQL dumps.** The nightly encrypted backup produces a `pg_dump` archive (`.dump.enc`) instead of a SQLite copy, verifies it by reading the archive's table of contents, and restores through `pg_restore` into a fresh database; the encryption, off-host copy, and retention behaviour are unchanged

## 2026-08-08 — Each disk can go to its own storage when migrating a VM

- **The migrate window now asks per disk, not once for the whole VM.** Every disk in the **Disk plan** carries its own target-storage dropdown, so a boot disk can land on the SSD pool while a 2 TB data disk goes to the spinning pool. The **Target storage** select above still sets all of them at once — it is the default, and a per-disk dropdown overrides it
- **Shared-storage migrations honour it disk by disk.** In adopt mode each previously-local disk is moved to the storage picked for it after the VM is created on the target, and a disk left on *keep on shared storage* now really stays there instead of being dragged onto the single target storage
- **Disks that share a source storage are handled honestly.** Proxmox copies a *storage* to one target during a cross-host migration, not a disk, so two disks sitting on the same pool cannot be split by the copy itself. The portal sends the bulk of the data straight to the right place and moves the leftovers into position on the target once the copy finishes — shown as its own **Moving … to the requested storage** step. If that follow-up move fails, the migration still counts as done: the VM is up on the target host, and the message says which disk is still in the wrong pool. Containers cannot do that second move at all, so for an LXC the split is refused before anything is stopped, with the reason
- **Free space is checked per pool.** The pre-flight used to compare only the boot-disk size against the single target storage; it now asks each pool for exactly what is going to land on it. A migration whose data disk will not fit is refused up front instead of failing partway through the copy — and the storage-format pre-check likewise now runs for every pool involved, not just the default one

## 2026-08-07 — Dependency and runtime maintenance

- **New two-factor enrollments get a stronger secret.** A secret issued from now on is 20 bytes rather than 10, which is what the standard asks for. Nothing changes for anyone already enrolled — existing secrets keep working and there is no need to re-scan a QR code
- **Six icons on the Account page are the size they were meant to be.** The tiles for Username, password, sessions, passkeys and two-factor asked for an 18px icon — a size the previous toolchain had no class for, so the request was silently dropped and the browser sized each icon itself, overflowing its tile. They render as written now
- **Updated runtime and libraries**: Node 26, React 19, Tailwind 4, xterm 6, Express rate limiting 8 and bcryptjs 3. Stored password hashes and TOTP secrets are unaffected — existing sign-ins, two-factor codes and consoles keep working exactly as before

## 2026-08-07 — The backup list on a VM page starts folded

- **Backups no longer push the rest of the VM page down by default.** A VM with a long archive history turned the section into most of the page, even though the list is rarely why anyone opened the VM. The section now starts collapsed and shows how many backups exist and what they take up in total on its header — click it to fold the full list out. **New Backup** still works from the folded state; it opens the section along with the form
- A running backup and a failed one still report themselves whether the section is folded or not, so neither an in-progress dump nor the warning about the incomplete archive it left behind can be hidden by the fold

## 2026-08-06 — A website can be published without spending an SSL inspection slot

- **Publishing a site no longer forces its certificate onto the FortiGate inspection profile.** A profile holds ten inbound server certificates and no more, and every published site took one. A domain the inspection bundle can't cover — its zone has no DNS-01 credentials, so `caddy-forticertsync` can't issue a wildcard for it — spent a whole slot on a single hostname. Ten of those and the profile is full: every later publish stops at **Attach cert to FortiGate SSL inspection** and stays blocked until someone frees a slot on the firewall by hand
- **Admins get a per-site switch, at publish time and afterwards.** Unchecking *Attach the certificate to FortiGate SSL inspection* publishes the route to Caddy and leaves the firewall alone. The site still gets its Let's Encrypt certificate and still serves over HTTPS — it just isn't part of inbound deep inspection, and holds none of the profile's slots
- **Turning it off on a live site gives the slot back.** The certificate is detached from the profile as part of saving, which is also what finally lets `caddy-forticertsync` clean the old certificate out of the FortiGate's store — FortiOS refuses to delete a certificate anything still references. Previously the only way to release a slot was to delete the site outright
- **A site that opted out says so.** It carries a **no inspection** badge, and its skipped steps distinguish "this server has no inspection profile" from "inspection is off for this site" — the answer to why a profile isn't filling up

## 2026-08-06 — Browser SSH to a VM in your own VLAN works again

- **SSH and SFTP no longer reject a VM sitting inside a VLAN assigned to you.** The target check introduced with the SSH hardening read each VLAN's subnet straight from the `subnet_cidr` column — but an ordinary managed VLAN never stores one, because its network is derived from the tag (1010 → `10.10.10.0/24`). Every non-admin therefore ended up with an empty list of allowed networks, and **Connect** and **Scan fingerprint** answered *"SSH/SFTP target is outside the VM addresses or networks assigned to you"* for a perfectly legitimate address. Admins never saw it, so it only ever hit the people it was meant to protect
- **The address the portal suggests is now the address it accepts.** *Detect IP* offers the VM's DHCP reservation or lease, which for a VM on the automatic scheme is by definition inside its VLAN — so the two agree again instead of the form contradicting its own suggestion
- **How a VLAN's network is determined lives in one place.** Browser SSH, public IP assignment and website publishing each had their own reading of the same question; the two that already fell back to the tag stay unchanged, and the derivation is now shared and unit-tested. A tagged-only VLAN, which the portal does not address, still grants nothing until an explicit subnet CIDR is set on it
- Targets outside every assigned VLAN are refused exactly as before, and a host name whose addresses do not *all* pass still fails closed

## 2026-08-04 — Security, recovery, and operations hardening

- **Browser and API authentication now have explicit security boundaries.** Cookie-authenticated mutations enforce same-origin/CSRF checks, personal API tokens carry least-privilege scopes and can never perform interactive identity operations, and sensitive account or administrator actions require a recent password plus TOTP confirmation. Token revocation and permission changes take effect immediately
- **Account recovery no longer depends on one fragile second factor.** Users can register multiple named passkeys, generate hashed single-use recovery codes, inspect active sessions, revoke an individual session, or sign out every other device. Forced 2FA enrollment remains able to reauthenticate even if the confirmation window expires
- **SSH and SFTP access is constrained to the selected VM.** Non-admin destinations must resolve entirely to an address assigned to the VM or one of the user's VLANs; ports are validated, attempts are durably rate-limited, host keys remain pinned, and unusual administrator overrides are explicit and audited. SSH/SFTP failures no longer expose remote hosts, paths, usernames, or fingerprints, and the file browser now supports audited rename operations
- **Interrupted Proxmox work is recoverable instead of guessed failed.** Provisioning and migration rows retain their upstream task ID, phase, actor, and request ID. A restart moves unfinished work to **Admin → Operations**, where an operator can inspect the latest upstream result, manually verify the resource, mark the established final state, and remove only terminal portal tracking without deleting anything in Proxmox
- **Portal database backups are now online, encrypted, off-host, and restore-tested.** Each scheduled or manual run takes a SQLite-consistent snapshot, encrypts it with a separate backup key, copies it to the disaster-recovery destination, decrypts that copy into isolation, and verifies integrity/schema before reporting success. A restore CLI and rollback runbook are included, and destination failures remain visible in Operations
- **Operational health is visible and shutdown is bounded.** Separate liveness/readiness probes, Prometheus metrics, structured redacted JSON logs, request IDs, actor correlation, and outcome-aware mutation auditing cover normal and denied work. SIGTERM stops new HTTP/background admission, closes consoles, drains schedulers and long-running jobs for a bounded period, checkpoints WAL, and leaves durable unfinished jobs for restart reconciliation
- **Database growth and secret rotation have runbooks rather than surprises.** Incremental retention removes only bounded batches of old terminal history, performs safe WAL maintenance without an online full vacuum, and reports database/WAL/reclaimable size. Stored secrets use versioned key IDs with a dry-run plan, one-transaction rotation, legacy-key rollback window, and tests proving a bad value rolls the whole rotation back
- **Host deletion and infrastructure errors now fail safely.** Removing a Proxmox host lists and blocks dependent resources, refuses to delete the final host, and can remove a clean unreachable host without requiring a successful upstream probe. VNC response capture is bounded/redacted, SSH/SFTP error taxonomies are stable, and broad audit events omit request bodies and credential-shaped data
- **Frontend authorization is enforced before protected pages load.** Direct URLs use the same permission map as navigation, refreshes apply live permission changes before page data is requested, and browser tests cover sign-in, delegated access, denial, and permission revocation. Account security and operations were split into focused components, while backend host, backup, maintenance, reconciliation, and SSH policy logic moved behind service boundaries
- **The supported runtime and delivery pipeline were modernized.** The project now targets Node 24, Express 5, Vite 8, current WebAuthn/noVNC dependencies, and refreshed Node/nginx container bases. CI runs backend lint/tests, frontend lint/unit/browser tests and production builds, plus both container builds; Dependabot tracks npm, Docker, and GitHub Actions updates
- **Existing installations upgrade in place.** Ordered transactional schema migrations adopt the legacy database without losing users, abort startup on corruption or unexpected DDL failures, and are idempotent on restart. The container corrects ownership of an existing `db_data` volume before dropping to the unprivileged Node user. The README now documents backup, restore, key rotation, retention, observability, shutdown, API-token scopes, module boundaries, and upgrade constraints

## 2026-08-04 — A published website is only "live" once it actually serves

- **A site that never serves is no longer reported as live.** Publishing marked the site live as soon as Caddy's admin API accepted the route. If the Caddy host's hand-written Caddyfile already had a block for the same hostname, that block always won — Caddy takes the first matching route and stops — so the portal's route was dead config from the moment it was created, and visitors got a 502 while every step in the stepper stayed green
- **Conflicting routes are now detected and named.** After pushing, the live route array is read back; a route that matches the same domain and is reached first puts the site into a new **conflict** state, naming the upstream it proxies to instead and pointing at the Caddyfile. That route is never deleted or rewritten — Homelabrrr only ever touches routes it created — so clearing the block and hitting **Retry** is the fix
- **Every publish ends with a real HTTPS request to the domain.** It goes straight to the Caddy host with the domain as SNI and `Host` (no public DNS, so hairpin NAT can't break it), and only a site that answers becomes live. The failure modes stay separate: a 502 is your own upstream being down, an untrusted certificate is Let's Encrypt still working, a refused connection is the Caddy host
- **Published sites are re-checked in the background**, so a site that breaks later drops to a warning on its own and returns to live when it recovers — no user has to report it first
- **Sites can no longer be published to a plaintext-only Caddy server.** Picking which Caddy http server to attach to accepted `:443` or `:80` with no preference; a `:80`-only server sorting first meant every site landed on the plaintext listener with no certificate and no HTTPS, and still reported success. `:443` now wins outright, the chosen server is named in the stepper, and a `:80`-only situation is reported instead of published
- **The self-heal loop is now conflict-aware and configurable.** Re-pushing a route dropped by a `caddy reload` re-runs the same conflict check, so a route can't be silently restored into a shadowed position. Its interval is the new `WEBSITE_RECONCILE_INTERVAL_MS` (default 5 min), and the README now documents that admin-API routes live only in Caddy's running config, what the reconcile loop does and doesn't cover, and Caddyfile snippet sync as the durable alternative

## 2026-08-02 — A role that grants firewall management now actually grants it

- **Firewall permissions handed out through a role work everywhere again.** A user whose `can_manage_firewalls` came from a role — including the built-in **Administrator** role — was treated as not having it in two places, with no error to explain why. The Firewalls admin page loaded with **host, port, VDOM, WAN interface and TLS verification blank**, and port forwarding quietly dropped to the restricted path: forwards could only be created for VLANs assigned to that user personally, and deleting a forward on any other VLAN was refused. Both now honour the role
- Permissions granted directly on the user account were never affected — only role-granted ones

## 2026-08-02 — Restoring a container backup from Proxmox Backup Server works

- **A PBS container snapshot now restores.** Homelabrrr worked out whether a backup held a container or a VM by looking for `vzdump-lxc-` in the file name — a marker that only exists on classic vzdump archives. PBS snapshots don't have it, so every container restore from a PBS datastore was sent to Proxmox's VM endpoint and rejected with a raw upstream error. Both naming schemes are now understood
- **The guest at the restore target decides the endpoint.** If the backup and the target disagree — a container backup aimed at a VM, or the reverse — the restore is refused up front with a message saying so, instead of failing halfway through Proxmox
- A backup in a format Homelabrrr doesn't recognise is now reported as such rather than being quietly treated as a VM

## 2026-08-02 — Delegated permissions always come with a sidebar link

- **Fixes a Port Forwarding page that could not be reached.** Granting someone only *Manage port forwards* — the intended grant for scoped self-service port forwarding — left them with no **Networking** heading in the sidebar and therefore no link to the page they had just been given. The only way in was for someone to send them the URL
- The sidebar's section headings are now derived from the links inside them: a section appears exactly when the user can follow at least one of its links, so a granted page can no longer be hidden behind a heading that never renders

## 2026-08-02 — Port forwarding says why a VM can't be published

- **The "Target VM" dropdown no longer hides VMs.** A VM had to clear four separate checks — a recorded IP, a VLAN tag on its network interface, that VLAN synced to the firewall, and (for non-admins) that VLAN assigned to you — and failing any one of them silently removed it from the list. The dropdown could end up empty with nothing but an eleven-pixel grey line to explain it
- **Every VM you can see is now listed.** The ones that aren't ready appear greyed out with the reason next to the name — `web-01 — no IP recorded`, `db-02 — VLAN not synced to this firewall` — so you can tell at a glance that your VM exists and what it's waiting on
- **When nothing is publishable, the empty dropdown is replaced by a callout** naming the missing prerequisite and linking to where you fix it: the VM page for a missing IP or VLAN tag, Networking → VLANs for an unsynced VLAN, and "ask an admin" when the VLAN simply isn't yours
- **Creating a port forward reports the actual blocker.** Two catch-all messages ("You can only create port forwards for your own VMs on VLANs assigned to you" / "This VM is not on a VLAN you can publish through this firewall") covered all four causes; the specific reason and its fix are now returned instead

## 2026-08-02 — VM names are checked before provisioning starts, and previewed as you type

- **A VM name Proxmox would reject is now caught immediately.** Creating a VM from scratch or cloning a template with a name like `my_test_vm` used to sail through the portal, reserve a VMID, pass the capacity and quota checks, and only then fail with a raw Proxmox error. All three provisioning flows now validate the name first and answer straight away
- **Every provisioning form shows the name that will actually be created.** Proxmox VM names must be DNS-style — lowercase, hyphenated, 63 characters at most — so `My Test VM` becomes `my-test-vm`. That result is now shown live under the VM Name field in the deploy-from-image, clone-template and create-from-scratch forms instead of appearing as a surprise afterwards
- A name made entirely of spaces or punctuation is flagged in the form rather than accepted and rejected later

## 2026-08-02 — Stop hand-typing your VM's IP address

- **The SSH connect form can now find the address for you.** A **Detect IP** button next to *Host / IP* asks the portal what it already knows — the VM's DHCP reservation, its current DHCP lease, the static address cloud-init was given, and what qemu-guest-agent reports from inside the guest. The best candidate fills the field, and every candidate is offered as a chip showing where it came from, so you can pick a different one
- **Detection degrades instead of failing.** A VM with no guest agent, a VLAN with no managed DHCP scope, or an unreachable firewall simply contributes nothing; whatever the other sources found is still offered. Loopback and link-local addresses are never suggested
- **The field now says what it actually controls.** A hint under *Host / IP* spells out that this same address is what port forwarding and website publishing use — previously nothing in either feature explained why they were blocked on a form buried in the SSH panel
- **A VM that only ever had a DHCP lease no longer stays address-less.** Opening the VM's IP management panel records the observed lease as the VM's address when none was set, instead of waiting for someone to create a static reservation. Any change the portal makes to a recorded address is written to the audit log

## 2026-08-02 — Two people can deploy at the same time without clashing

- **Simultaneous deployments no longer get handed the same VM ID.** The next free ID was picked from a snapshot of what Proxmox reported and nothing held it, so two people clicking Deploy at once — or one person double-clicking — could both be given ID 105. The second deployment then failed with a raw *"VM 105 already exists"* from Proxmox. An ID is now held for the deployment that was given it, so the next request skips it. A deployment that fails hands its ID straight back
- **If an ID is taken behind the portal's back** (someone creating a VM directly in Proxmox, for instance), the deployment now quietly picks a new one and carries on instead of failing
- **A failed deployment no longer leaves the VM assigned to you.** Ownership and the lease clock used to be recorded the moment the deployment was submitted, so a clone or cloud-image deploy that failed part-way left your account holding a VM that was never created — sometimes an ID that later belonged to someone else. Both are now recorded once the VM actually exists

## 2026-08-02 — A deployed VM always has a way to log in

- **Selecting an SSH key that can't be installed no longer fails silently.** A stored key without its public half — an encrypted private key added without its passphrase, for instance — was quietly dropped during provisioning, and the deploy finished green with no authorized key on the VM. The deploy is now refused up front, naming the key and how to fix it
- **A cloud-init deploy with no password and no SSH key is refused.** Cloud images ship with no default password and a locked default user, so those VMs booted, reported ready, and could not be logged into by anyone — not over SSH, not on the VNC console. Deploying from a cloud image, or cloning a cloud-init template, now needs a password, an SSH key, or both
- **The deploy form says so before you deploy, not after.** Keys that can't be installed are listed but greyed out with the reason next to them, and the Deploy button stays disabled until there's a way in
- **The SSH Keys page marks keys with no public key.** The warning used to appear once when the key was added and was never seen again

## 2026-08-02 — Deploying to an overcommitted node works again

- **A node with no free RAM no longer refuses new VMs.** The pre-flight check compared the request against the node's *momentarily free* memory, which on a healthy host is near zero — ZFS ARC, page cache and ballooning guests use it all. Deployments are now sized against **physical RAM × an overcommit ratio** (default 1.5), which is how a homelab actually runs
- **The memory check is advisory by default.** A tight node produces a warning on the deployment's progress steps instead of a rejection. Admins can set it to *off*, *warn* or *block* and tune the overcommit ratio under **Admin → PVE Hosts → Capacity policy**
- **Automatic placement explains itself.** When no host can take a cloud-image deploy, the message now lists every host and why it was skipped — out of memory budget, in maintenance, unreachable, no storage exposed — instead of a flat "contact your admin"
- Disk space is unchanged and still a hard block: free space on a storage pool is a real limit

## 2026-08-02 — See the address the portal has for you, and catch a wrong TRUST_PROXY

- **Account → Connection** now shows the address the portal sees you coming from, how many `X-Forwarded-For` hops arrived, and whether that matches the configured `TRUST_PROXY`. If the address shown is not your real public IP, the value is wrong — and the panel says so
- A wrong `TRUST_PROXY` used to fail completely silently while making every client look like the reverse proxy: the audit log recorded the proxy's address for every action, and the per-account login lockout collapsed into a global one that anyone could trip for everyone. The backend now logs a **one-time warning** when the hop count that actually arrives disagrees with the configured value
- The README gained a **"Counting your proxies"** table next to the deployment steps, mapping each common topology (direct, one external proxy, Cloudflare in front) to the right number

## 2026-08-02 — Missing setup is now visible before anyone hits a wall

- **A new "Setup status" card on the Overview page** (admins only) checks the whole prerequisite chain in one place: hosts registered and reachable, API tokens accepted, storage actually exposed to users, a deployable template or cloud image, firewall external IP and synced VLANs, the reverse proxy's WAN IP, and the environment variables that quietly weaken things when unset. Only the rows that need attention are shown; the rest collapse behind a toggle. A single unreachable Proxmox host degrades its own rows instead of blanking the card
- **Empty states now say what to do next and who can do it.** The Websites page, the New VM page and the browser SSH panel used to end at "no items found"; they now name the missing prerequisite and either link straight to the fix or tell you exactly what to ask an admin for
- The Websites page also warns up front when the reverse proxy has no WAN IP — previously the first sign was a DNS check that could not say where to point the A record

## 2026-08-02 — Settings you put in `.env` now actually reach the backend

- **Four documented settings were being thrown away.** `PORTAL_BASE_URL`, `NODE_HEALTH_POLL_MS`, `LEASE_CHECK_INTERVAL_MS` and `VM_SCHEDULE_SHUTDOWN_TIMEOUT_MS` are all read by the backend, but `docker-compose.yml` never passed them into the container — so setting one and restarting did exactly nothing, with no error to explain why. The most visible symptom: Discord embeds shipped without their "open in portal" links, and slow-shutting-down VMs on a schedule got force-stopped after two minutes with no way to extend the window. All four now reach the backend, and the last two are documented in `.env.example`
- **The backend lists its configuration at startup.** Every optional setting it recognises is printed with its value, or with what happens because it is unset — so "I set it and nothing happened" is now something you can see in `docker compose logs backend`
- **The UI no longer comes up before the API is ready.** Docker now waits for the backend's health check instead of just for its container to exist, so the first page load after a restart can't land on a backend still running database migrations
- **The backend no longer runs as root.** It drops to an unprivileged user before starting the API — the process holding decrypted Proxmox tokens and SSH keys in memory has no need for root. Existing installations upgrade in place; the database volume's ownership is corrected automatically on first start
- **The README now explains how to back up the database volume**, which holds every registered host, user, key and encrypted secret, along with what to restore it with and why the encryption key has to be backed up separately

## 2026-08-02 — Cross-host migrations stop failing on attached ISOs and unusable target storage

- **A VM with an ISO in its CD-ROM drive migrates again.** Proxmox refuses to move a guest that has a local ISO attached and aborted the migration before it copied a single byte — while the portal cheerfully promised the ISO would simply be "detached on the target". The drive is now emptied on the source host before the migration starts, and the migration plan says exactly which ISOs will be ejected so it is no chance discovery. An ISO on storage the target host also mounts is left attached
- **A container is no longer shut down for a migration that cannot succeed.** Moving a container to a storage that cannot accept its disk format (a raw root filesystem onto a ZFS pool, for example) failed deep in the transfer — after Proxmox had already stopped the container — and Proxmox then restarted it on the source, so the downtime bought nothing. The target storage is now checked up front: an incompatible one is named in the migration window with the reason, and the migration cannot be started at all
- The check only refuses combinations it can prove will fail. If a storage type is unfamiliar it lets the migration proceed rather than standing in the way

## 2026-08-02 — "Access all VMs" is now two permissions: view, and operate

- **"View all VMs" is finally read-only.** The old `see_all_vms` flag was documented as VM *visibility*, but it also handed out power actions, snapshots, VLAN and hardware edits, backups, DHCP reservations, and VNC/SSH/SFTP console access on every VM in the lab. It now grants exactly what its name says: status, config, RRD graphs, and backup listings
- **A new "Operate all VMs" permission carries the rest.** Grant it to a fleet operator who genuinely needs console, SSH and power control across every VM — the role editor and the per-user permission editor now flag it as high blast radius and spell out what it includes
- **Nothing changes on upgrade.** Every account and every role that already held "Access all VMs" is granted "Operate all VMs" automatically, so existing setups keep working exactly as before. Revoking it afterwards sticks
- **Rolling back a snapshot now requires the VM to be assigned to you.** It throws away the VM's current disks — exactly as destructive as a restore, which already required ownership
- **Backup deletion now matches backup creation.** Whoever can start a dump can also remove it, so a fleet operator can no longer fill a backup storage with archives they aren't allowed to clean up

## 2026-08-02 — Groundwork for dedicated public IPs: port 443 is no longer first-come, first-served

- **External ports are now claimed per public address, not per firewall.** Until now the first person to publish TCP 443 owned it for the whole firewall and everybody else had to pick an odd port. A port forward is now checked against `firewall + public endpoint + protocol + port range`, so two people can each publish 443, 25565 or 19132 as long as they sit on different public addresses. Overlapping *ranges* are caught too — `4000-5000` and `4500` collide, `4000-4999` and `5000-6000` do not
- **Nothing about existing port forwards changes.** A forward with no public address keeps meaning "the firewall's default WAN address", existing rules are untouched and un-renamed, and two legacy forwards still collide on the same port exactly as before
- **An administrator can register a routed public IP pool**, import or enumerate its addresses, mark the provider's own addresses as reserved, and assign an address to a user and one of their VMs. The first and last address of a prefix are offered like any other — routed transit prefixes and `/31`s have provider-specific rules, so the portal no longer assumes they are unusable
- **Users only ever see their own addresses.** A public IP can only be used by the user it was assigned to, only for the VM/private address it was assigned to, and the firewall interface and external address are always resolved server-side — never accepted from the browser
- New **Manage Public IPs** permission, assignable per user or per role
- **Not yet live:** assigning an address records it as *pending* and configures nothing on the FortiGate. The egress path (SNAT pool, policy route, kill switch) and the admin UI are still to come, and every response says so

## 2026-08-02 — Proxmox and FortiGate failures now say what actually went wrong

- **Raw upstream errors are translated instead of forwarded.** Starting a VM whose disk is missing used to answer with the whole Proxmox reply — `Proxmox POST /nodes/…/status/start → 500: {"data":null,"errors":{"":"volume 'local-lvm:vm-105-disk-0' does not exist"}}`. It now reads *"The disk is missing — Proxmox cannot find this guest's disk on storage local-lvm."* The same goes for a VM or container locked by a running backup, a storage that isn't enabled on the node, a rejected API token, an untrusted TLS certificate, a host that can't be reached, and FortiGate's `-5` / `-3` rejections
- **Every translated failure now says what to do about it, and links to the page that fixes it** — Admin → PVE Hosts for a token or certificate problem, Admin → Firewalls for a FortiGate one
- **A translated failure never quotes the upstream text.** Host and storage names come from the portal's own configuration, so internal addresses can't ride along in the new wording. Anything the portal doesn't recognise is still scrubbed exactly as before, and the raw upstream string always stays in the server log for operators
- **The file browser reports failures like the rest of the portal.** SFTP listing, upload, download, mkdir and delete used to return the raw SSH error with no filtering at all

## 2026-08-02 — Validation mistakes stop looking like server crashes

- **"The IP page throws a 500" is fixed.** Picking a network interface that isn't VLAN-tagged, or one whose VLAN the portal doesn't manage, is an ordinary mistake — but saving or removing a DHCP reservation reported it as HTTP 500, so it read as an outage rather than a correction to make
- **The explanation is no longer mangled.** Messages that named an address ("No DHCP server was found on …") had it replaced with `[internal-host]` on the way out, because the redaction meant for leaked upstream details was being applied to the portal's own wording. Portal-written messages now arrive intact, while genuine upstream failures are still redacted
- The same mix-up affected quota, node-capacity, node-maintenance and storage-visibility refusals across VM hardware edits, provisioning and migration — those now come back with the right status code and their original wording too

- **Homelabrrr now understands `caddy-forticertsync`'s inspection-bundle mode.** In that mode the firewall holds a *single* multi-SAN certificate covering every published domain, instead of one certificate per site competing for the profile's 10 slots. Set the bundle's base name (e.g. `homelabrrr_inspection`) on the Caddy server under **Admin → Websites**
- **With a bundle configured, publishing a site touches the FortiGate not at all.** The pipeline stops waiting for a per-site certificate to sync and stops writing to the inspection profile — the new hostname is already inside the bundle's `*.parent-domain` SAN, so the certificate and inspection steps complete immediately. A new site costs **zero** of the ten slots
- If the bundle name is set but the certificate is not on the firewall yet, publishing falls back to the old per-domain discovery instead of failing, so a half-finished migration still works
- **Deleting a site never detaches the bundle.** The shared certificate serves every site, so the slot-freeing cleanup added below correctly leaves it alone

## 2026-07-30 — Publish new sites without spending a FortiGate certificate slot

## 2026-07-30 — Renewed certificates stop filling up the SSL inspection profile

- **A renewed certificate now replaces the one it supersedes.** `caddy-forticertsync` names every synced certificate `<domain>_<DDMMYYYY>`, so each renewal arrives under a new name — and Homelabrrr appended it next to last year's, which stayed attached. FortiOS allows only **10 server certificates per inspection profile**, and it refuses to delete a certificate that a profile still references, so the profile silently filled up until publishing any new site failed. Attaching a certificate now matches on the domain in the name and swaps the predecessor out in place, so a renewal costs no slot
- **A full profile is now reported as blocked, not as something to retry.** The failure used to surface as *"…attaching the certificate to SSL inspection failed. You can retry."* — advice that could never work, since the cap does not clear on its own. Publishing now checks the slot count *before* calling the firewall and reports which profile is full and exactly which certificates hold its 10 slots, so it's clear what to free
- **A site covered by a wildcard certificate no longer takes a slot of its own.** If a wildcard already attached to the profile covers the hostname, the step completes without touching the firewall at all
- **Deleting a site frees its slot.** The certificate is detached from the inspection profile when no other site uses it — which is also what finally lets `caddy-forticertsync` delete the superseded certificate. It is never removed from the firewall's certificate store; that store belongs to the sync tool
- **FortiGate error messages read as text again.** FortiOS HTML-escapes its CLI errors, so they arrived showing `&#40;` and `&#41;` instead of brackets

## 2026-07-30 — The file browser's 100 MB upload limit is gone

- **Uploads are no longer capped.** The file browser refused anything over 100 MB, and a file past that was rejected by the web server before the portal ever saw it — so the browser could only show a bare "Upload failed" with no hint that a limit existed at all. The limit is removed; free space on the target VM is now the only thing that bounds an upload
- The cap was really a memory ceiling in disguise: every upload was held in the backend's RAM in full before a single byte was written to the VM. Uploads now **stream straight through** to the VM's disk, so the backend's memory use is flat whether the file is 1 MB or 100 GB, and several people can upload large files at once without starving each other
- **Uploads show progress** — the file name, a percentage, and a position in the batch when several files are selected at once. Previously a multi-gigabyte transfer was an indefinite "Uploading..." with nothing behind it
- **A transfer that dies part-way no longer leaves a corrupt file behind.** If the connection drops or the tab is closed mid-upload, the half-written file is removed from the VM rather than left sitting there at the right name with the wrong contents
- Long uploads no longer expire out from under themselves. A file browser session times out after 30 minutes idle, which a large transfer could outlast — the session is now kept alive while the transfer runs, so the next file in a batch isn't rejected

## 2026-07-28 — A dropped console no longer takes the whole backend down with it

- **Fixes a crash that logged everyone out.** When a Proxmox VNC console ended without a clean close — the guest rebooting, the node dropping the connection, a network blip — the backend forwarded that closure to the browser verbatim and the websocket library rejected it, killing the entire Node process. Every other user's session went down with it, and Docker restarted the container
- The close codes involved (`1005`, `1006`) are ones a websocket only ever *reports* locally; the spec forbids sending them on the wire. They are now filtered to a plain no-status close, and no close frame can take the process down regardless

## 2026-07-28 — A backup in progress no longer looks like a finished one

- **Manual backups now show that they are still running.** Proxmox lists the archive it is writing the moment it creates the file, so a fresh backup appeared in the list within seconds — complete with a size, and with Restore and Delete live on it — while vzdump was still filling it in. There was nothing to tell a finished backup from a half-written one
- The Backups section now shows a **progress panel** with the real percentage scraped from the Proxmox task log, and the archive being written is badged **Backing up** with Restore, Delete and Browse held back until it finishes. Its size, encryption and verification tags stay hidden while they would be meaningless
- **Progress survives a page reload and a backend restart**, because the task is tracked in the portal database rather than in the open tab — backups routinely outlive the tab that started them
- **A dump that fails after it was submitted now says so.** Previously the failure was silent: the leftover partial archive just sat in the list looking like a normal backup. The section now reports the failure and warns that the archive it left behind is incomplete
- The **Backup failed** notification fires when the dump itself fails, not only when submitting it fails. **Backup created** now fires on completion instead of at submission, so it means the backup actually exists
- Containers back up with rsync, which reports no percentage — those show a running indicator instead of a bar, as does the first moment of any backup before Proxmox prints its first progress line

## 2026-07-28 — Reconnect a dropped SSH or VNC console without closing it

- **A console that loses its connection can now be reconnected in place.** Previously a dropped SSH shell or VNC session was a dead panel — the only way back was to close the console and open a new one from the VM page
- A **Reconnect** button appears in the console toolbar as soon as the connection drops, errors out, or fails to come up at all. It's hidden while connected and while a connection is still being attempted
- **SSH** reconnects with the key, host and passphrase you originally connected with, so you don't go back through the connect form. Scrollback from the dead session is not carried over — it's a new shell
- **VNC** requests a fresh console ticket and re-attaches. The connection-lost overlay now carries its own Reconnect button, and the popped-out VNC window no longer has to reload the whole page to retry
- Applies to both the docked consoles and the popped-out `/ssh` and `/vnc` windows

## 2026-07-28 — Edit a published website instead of deleting and republishing it

- **Published websites now have an Edit button.** Pointing a site at a different VM or port meant deleting it and publishing it again from scratch; the card now opens an inline form for the upstream host and port and re-pushes the route to Caddy when you save
- Your assigned VMs are one click away in the form, same as when publishing, and Save stays disabled until something actually changes — so a live site is never sent back through the publish steps for nothing
- The domain itself is still fixed (it is the certificate's subject), and the button is hidden while a site is mid-publish

## 2026-07-27 — Invite links no longer bounce to the sign-in page

- **Following an invite link works again.** The invite page dropped straight to the sign-in form instead of the "Claim Invite" panel — an invitee has no account yet, so there was nothing they could do from there
- The app checks who you are on every page load; on the invite page that check correctly says "not signed in", but the response handler treated it as an expired session and redirected. Public pages (invite redemption, sign-in) now stay put, while a real session timeout anywhere else still returns you to sign-in as before

## 2026-07-26 — Migration shows real transfer progress

- **Cross-host migration now has a progress bar.** A long disk copy used to look identical at minute 1 and minute 90 — a pulsing dot and "Migration running…". The portal now reads the Proxmox task log and shows the actual percentage plus the current *transferred X of Y* line, so it's obvious whether the transfer is moving and roughly how much is left
- **Full-copy (`remote_migrate`) migrations get a step list too** — prepare / transfer / finalize — instead of a blank panel; the bar sits on the transfer step
- **Shared-storage (adopt) migrations** show the same bar on the two long steps ("Moving local disks to shared storage" and "Moving boot disks to target storage"), which previously sat on "active" for the whole copy
- Progress is stored with the migration, so **closing the tab, reloading the page or restarting the backend picks the bar back up mid-transfer**
- The Assignments banner shows the percentage next to *migrating…*
- Containers copy with rsync, which reports no percentage — those keep the running indicator, as does the early phase of any migration before the first progress line appears

## 2026-07-25 — One-click resolution for the stale-boot-order migration block

- When a **running** VM can't be migrated because its boot order names a device that no longer exists, the migrate dialog no longer just explains and stops — it offers two **one-click** choices: **Reboot to apply the fix** (a short blip, then start a live migration) or **Stop & migrate offline now** (down during the copy, but no reboot)
- Stop & migrate handles the whole sequence: it stops the VM, waits for it, and starts the migration — the backend corrects the boot order automatically once the VM is off, then moves it
- The dialog shows the exact bad boot order and the correction, so it's clear what's happening. Nothing changes for VMs with a valid boot order

- **Fixes the raw `machineid=…;hostname=…;exit=success;type=shell` spam in the noVNC console.** systemd v257+ images (e.g. Ubuntu 26.04) ship an OSC 3008 "terminal context" shell drop-in that prints control sequences around every command. SSH terminals parse them silently, but the Proxmox VT console can't, so it shows them raw
- New **Patch console** button on each cloud image (Admin → Templates → Cloud Images). It runs `virt-customize` on the image's host to disable that drop-in (via a `dpkg` diversion, so a package update can't reinstate it) — **every VM deployed from the image afterward has a clean console**; already-deployed VMs are unaffected. The image is badged **✓ console patched**
- Safe on any image: it's a no-op on images without the drop-in (older systemd) or without `dpkg` (non-Debian) — so patching Debian/Rocky just reports "not needed"
- Requires the image's host to have **SSH configured** (Admin → PVE Hosts — the same SSH used for migration cleanup) and **libguestfs-tools** installed on that host; the button explains if either is missing
- Existing VMs can still be fixed in place: `sudo dpkg-divert --local --rename --add /usr/lib/systemd/profile.d/80-systemd-osc-context.sh` then re-login

- **A cloud image's default VM storage can now be set per host.** A shared-storage image deploys from several hosts whose local pool names differ (e.g. `bank-ssd` on one, `ssdpool` on another), so a single default couldn't fit them all — the disk just fell back to auto-pick on the other hosts
- The image's **Default storage** button (Admin → Templates → Cloud Images) now shows **one pool selector per host** the image can deploy to, each listing that host's own storages. The download host's pick is set on the add-image form; the rest are set here
- When deploying, the disk target is pre-selected from the **chosen host's** default (then the legacy single default, then auto); non-admin auto-placement uses each host's default too
- Images on local storage are unchanged — a single host, a single default

- **A cloud image on shared storage (NFS/CIFS) can now be deployed from any host that mounts that storage — not just the one it was downloaded on.** The image is downloaded once, but because the same disk is reachable by the same path from every host on that share, the portal now treats all of them as valid deploy targets
- **Admins** get a **Deploy host** selector on the Create VM → Cloud Image form whenever the image sits on shared storage; storage and network options follow the chosen host. Images on local storage still deploy only where they live
- **Non-admin auto-placement** now considers those shared-storage hosts too, so a deploy lands on whichever mounts-the-share host is least busy and has room — previously it could only pick the download host
- Host reachability is decided by the storage's real backend (NFS server+export / CIFS server+share), and the disk volume is addressed with the storage id as named on the target host, so it works even if the shared storage has a different id there

- **A VM whose boot order lists a device that no longer exists no longer breaks migration.** Proxmox aborted in phase 1 with `invalid bootorder: device 'sata0' does not exist` — the VM's boot list still named a disk that had been removed or moved to another bus (e.g. `sata0` after the disk became `scsi0`). The running source node tolerates the dangling entry; the target host validates the boot order strictly and refuses the config
- The check runs against the **active** (on-disk) config — the exact config Proxmox ships to the target — not the pending-merged view, so a change that has only been *staged* on a running VM no longer masks the problem
- **Stopped VM (offline / shared-storage migration):** the stale boot entry is dropped automatically before the config is handed over — a genuine fix that stands even if you keep the source, and it's recorded in the audit entry
- **Running VM (live migration):** Proxmox defers boot-order edits to the next start, so they can't be corrected live. The migration is now **refused up-front with a clear message** — *reboot the VM once to apply the fix then migrate live, or stop it and migrate offline* — instead of letting Proxmox abort a few seconds in
- No effect on VMs with a valid boot order

## 2026-07-25 — Shared-storage migrations can now clean up after themselves

- **The leftover source VM after a shared-storage migration can now be removed automatically.** Proxmox's API can only delete a VM *together with its disks* — fatal here, since the migrated VM keeps using the same shared volumes — so the only safe removal is taking the `.conf` file off `/etc/pve`, which needs a root shell
- Each PVE host (Admin → PVE Hosts) can therefore get an **optional root SSH config** (key or password, encrypted at rest, host key pinned on first use). With SSH configured, an adopt-mode migration ends with a new **"Removing leftover source config"** step: the source VM must be verified stopped, then the config file is **archived to `/root/homelabrrr-migrated-<vmid>-<timestamp>.conf`** on the node (moved, not deleted — recoverable), and the migration reports the source as fully removed
- Without SSH the behavior is unchanged: leftover kept stopped + protected, manual one-liner shown — plus a hint that configuring SSH automates it next time
- SSH is used for nothing else; volumes are never touched over SSH

## 2026-07-25 — Fix: policy grouping now renders as real FortiGate sections

- **The sequence groups from this morning's grouping feature now actually merge in the FortiGate GUI.** The first pass stamped the group's `global-label` on *every* policy — but FortiGate treats a non-empty label as the *start of a new section* (a section is one labeled anchor policy followed by unlabeled ones), so each policy rendered as its own `(#2) (#3)` fragment even though the ordering was perfectly contiguous
- Grouping now follows FortiGate's real section semantics: **only the first policy of a group carries the label**, members below it have theirs cleared. **Run "Regroup policies" once** (Admin → Firewalls) to repair the fragments from the first pass
- New policies joining an existing group are parked at the section's true tail (including any unlabeled manual policies inside it) with their label cleared; the first policy of a brand-new group becomes the labeled anchor
- Heads-up: if the *anchor* policy of a group is deleted, the group's name disappears and its remaining members visually merge into the section above — the Regroup button repairs that too (the next member becomes the anchor)

## 2026-07-25 — Firewall policy sequence grouping that actually groups

- **Port forwards are now grouped per user** on the FortiGate: each root-VDOM policy gets a `Port Forwarding - <username>` sequence label (owner resolved from the target VM's assignment), so you can see at a glance who has what open — instead of one long "Port Forwarding (VM Manager)" list
- **Lab VDOM policies group by their source VLAN**: every policy coming from `vlanX` sits in that VLAN's sequence group; port-forward legs group per destination VLAN
- New policies are **inserted next to their group** instead of appended at the bottom — that append behavior is what caused the endless `(#2) (#3) (#4)` fragments in the FortiGate GUI (same label but not adjacent = new visual group)
- New **"Regroup policies"** button on each firewall (Admin → Firewalls) fixes the current mess in one click: rewrites the labels to the new scheme and moves every group together. Order inside a group is preserved; if you hand-placed custom deny rules between portal policies, review them after running
- Regroup runs are audit-logged with a change summary

## 2026-07-25 — Shared-storage migrations, smarter VM placement, host visibility

- **Migrations now understand shared storage** (admin): when both hosts mount the same NFS/CIFS share (e.g. `vdisks-nfs` from a TrueNAS box), disks on it are **never copied** — the migration dialog shows a per-disk plan where those disks are *remounted* on the target and only local disks (like an SSD boot disk) actually move. Boot disks travel via the shared storage and can land on the target's local SSD storage afterwards. Runs offline (stop the VM first); a "force full copy" escape hatch remains
- Proxmox cannot forget a VM without destroying its disks, so after a shared-storage migration the **source config stays behind, stopped and protected** — the portal shows the one-line cleanup command (`rm /etc/pve/qemu-server/<vmid>.conf`) and refuses to delete that leftover through the UI, so the shared disks can never be destroyed by accident
- **Cloud-image deploys pick the host per deploy**: admins choose the host via the image card (one card per host that has the image, labeled); **non-admin deploys are placed automatically** on the least-busy host that actually has room — a host at 96% storage / 98% memory is skipped even if it has fewer VMs. When no host has capacity, the deploy is refused with a clear "contact your admin on Discord" message
- **Everyone can now see which Proxmox host a VM runs on** — on the dashboard cards and the VM detail page. Moving VMs stays admin-only

## 2026-07-25 — Migrate VMs between separate Proxmox hosts

- Admins can now **move a VM or container to a different Proxmox host** — even hosts that are not clustered together (uses Proxmox `remote_migrate`, PVE 7.3+). Find the new **Migrate** button on each row of the Assignments page (shown when 2+ hosts are registered)
- Pick the target host, storage and network bridge in the dialog; the NIC's **VLAN tag is kept**, only the bridge is remapped. Running VMs can **live-migrate** (needs reasonably similar CPUs on both hosts — uncheck it and stop the VM first when moving between very different hardware); running containers are stopped, moved and restarted
- By default the source VM is **deleted after a successful migration**; untick "Delete source" to keep a stopped copy on the old host
- The portal follows the move automatically: user assignment, SSH settings and template registrations all point at the new host when the migration finishes. The VMID never changes
- Migrations run in the background — a progress banner on the Assignments page keeps tracking them even if you close the dialog or restart the portal, and every migration is audit-logged
- Pre-flight checks refuse migrations that clearly don't fit the target (free RAM / storage space), same as VM provisioning

## 2026-07-21 — Fix: port forwards for VMs with long names

- **Creating a port forward for a VM with a long name no longer fails** with `string value name is too long ... the limit is 35`. FortiGate caps object names at 35 characters, and the rule name derived from the VM name plus its service/port label (e.g. `minecraft-fi-lille-ven - Custom 25565/tcp`) routinely exceeded that
- Rule names are now **shortened deterministically**: short names are left untouched, long names keep a recognizable head and the trailing `Custom <port>/<proto>` label and gain a short `~<hash>` suffix so two long names that only differ after the truncated prefix still map to **distinct** FortiGate objects. The name shown in the form matches what is persisted on the firewall
- The bound accounts for the `PF: ` prefix on the auto-created firewall policy (also 35-char limited), so the fix covers both the VIP and its policy. The backend re-applies the limit as a hard guard even if a client submits an overlong name

## 2026-07-21 — Security: non-admins can no longer place VMs on the untagged/native network

- **Closed an authorization gap** where a non-admin could assign a VM to **untagged** (no VLAN) and land it on the native network where core infrastructure lives. VLAN access was only checked when a tag was present, so choosing "No VLAN (untagged)" / "Untagged (remove VLAN)" skipped the check entirely
- Non-admins must now place every VM on a **VLAN explicitly assigned to them** — for provisioning (clone, from-image, from-scratch) and for changing an existing VM's VLAN. The untagged/native network is **admin-only**; the backend refuses it with a clear error even if a client submits it directly. All four routes now share a single decision point (`utils/vlanAccess.js`)
- The untagged option is **hidden from non-admins** in the provisioning forms and the Change-VLAN modal. Admins are unaffected — untagged and any VLAN remain available

## 2026-07-21 — Cloud images can define a default target storage

- **Each cloud image can now carry an admin-defined default VM storage** — the pool a VM's disk lands on when you deploy directly from that image. Set it when adding an image, or later via the new **Default storage** button on each image row (**Admin → Templates → Cloud Images**). This mirrors how templates already carry a `default_storage`
- The **Create VM → Cloud Image** form pre-selects that default when you pick an image (falling back to `local-lvm`, then the first exposed pool, as before). The backend also falls back to it when no storage is submitted, so the default is authoritative — storage-exposure and identifier checks still apply
- Images with no default set keep the previous auto-pick behavior; existing images are unaffected (the column defaults to empty). Note: `default_storage` is the *target* pool for new VM disks, distinct from the image's download pool

## 2026-07-10 — Admins can publish ahead of DNS + publish shortcut on the admin page

- **Admins are no longer hard-blocked by the DNS pre-check** when publishing a site. Setups that legitimately fail it — a brand-new subdomain whose record isn't created yet, Cloudflare-proxied records (they resolve to CF edge IPs, never the homelab WAN IP), split-horizon DNS — now publish anyway for admins; the DNS step is recorded as *skipped* with the check's result attached. Non-admins still need the domain to point at the WAN IP first
- The DNS check hint in the publish form tells admins the failing check won't block them
- The admin **Websites** page now has a **Publish site** button — publishing has always lived on the user-facing Websites page, which was easy to miss when working from the admin section. Domains already imported from the Caddyfile still refuse re-publishing (edit those in the Caddyfile instead)

## 2026-07-10 — Published sites survive Caddy reloads: Caddyfile sync + auto re-push

- **The reload problem is fixed.** Until now, sites published from the portal lived only in Caddy's admin API — any `caddy reload` from the Caddyfile (or a service restart) silently dropped them. Two complementary fixes:
- **Caddyfile sync (recommended):** configure an SSH target on the Caddy server (host, user, key or password) and Homelabrrr maintains a **snippet file on the Caddy host** (default `/etc/caddy/homelabrrr.caddy`). Every publish/update/delete regenerates the file over SFTP, runs `caddy validate`, and reloads — a failed validation **rolls the snippet back and never touches the running config**. One-time setup: add `import /etc/caddy/homelabrrr.caddy` at the end (top level) of your Caddyfile — Homelabrrr creates the file (even empty) the moment you save the SSH settings, so the import line never breaks a reload. From then on **your own reloads and restarts include the portal's sites by construction**
- Snippet sites under a wildcard block (e.g. `new.aaris.tech` with `*.aaris.tech {}` present) are written as plain site blocks: Caddy sorts exact hosts above wildcards and **reuses the managed wildcard certificate** instead of attempting per-domain issuance
- SSH host keys are **pinned on first use** (mismatch aborts the sync); the SSH credential is encrypted at rest like every other secret
- **API-only mode self-heals:** servers without SSH keep the admin-API push, but a background reconcile now **re-pushes any managed route missing from the live config every 5 minutes**, and the server card shows dropped routes with a **Sync now** button for an immediate repair
- Server cards show the active mode (**Caddyfile sync** / **API only**); syncs and repairs are audit-logged

## 2026-07-10 — Import existing Caddy sites + wildcard certificate support

- Registering a Caddy server now lets you **pull in the sites that already exist in its Caddyfile**: an **Import sites** button on each server card (and automatically right after adding a new server) reads the running config through the admin API, lists every discovered site with its upstream, and imports the ones you select
- **Wildcard site blocks are fully understood**: hostnames handled inside a block like `*.aaris.tech { @app host app.aaris.tech; handle @app { ... } }` are discovered individually and tagged with the covering wildcard. Access-restricted sites (IP allowlists / basic auth) get a **restricted** badge; `file_server`/static sites are recognized too
- Imported sites are **tracked read-only** (badged *imported*): they occupy their domain so nobody can publish over them, but Homelabrrr **never edits or deletes routes it didn't create** — the Caddyfile stays the source of truth. Deleting an imported site only removes it from the portal
- **Publishing new sites under a wildcard now works with wildcard certs**: when the domain is covered by an existing wildcard block (e.g. `new.aaris.tech` under `*.aaris.tech`), the route is nested **inside that block** before its catch-all — so the existing DNS-challenge wildcard certificate serves the site and no doomed per-domain issuance is attempted
- FortiGate SSL-inspection cert matching is now **wildcard-aware**: for sites under a wildcard it also looks for the synced wildcard certificate (e.g. `wildcard_aaris_tech` as created by caddy-forticertsync), not just per-domain names
- Custom Caddy plugins and global `events` handlers (like the forticertsync cert-sync hook) are ignored safely during import — only `apps.http` is inspected

## 2026-07-10 — Fix: VLAN deletion through the workflow engine

- Deleting a VLAN synced by the new workflow engine no longer fails with a partial-cleanup error. The artifact teardown now removes the **switch-controller VLAN registration last** (FortiLink ties it to the VLAN interface, so it can only go once the interface is gone — the same order the pre-engine code used) and treats a refusal there as a warning, not a blocker
- Teardown is now **idempotent**: objects that are already gone on the FortiGate (e.g. removed by an earlier partial attempt) count as cleaned up, so retrying a failed delete completes instead of erroring forever

## 2026-07-10 — Users can build VMs from scratch with the Create VMs permission

- The **Create VMs** permission (`can_create_vms`) is now wired up: a user who holds it (directly, or via a role) can build a VM **from scratch / from an available ISO** on the **From Scratch** tab of the New VM page — no admin rights needed
- Non-admin builders are constrained the same way as the cloud-image flow: the **network bridge is pinned to the default (vmbr0)** — the bridge picker is hidden — the **VM is self-assigned to the creator** (the Assign-to field stays admin-only), only VLANs the user has access to can be tagged, and owner/VLAN PVE tags are stamped as usual. Node capacity and per-user quota checks still apply, and the deployment progress stepper works exactly as it does for the other flows
- Admins can grant **Create VMs** per user on the Users page (next to Provision VMs) or on a role — the toggle now takes effect everywhere
- Users without the permission are unchanged: the From Scratch tab stays hidden and both the create route and the ISO listing return 403

## 2026-07-10 — ISO catalog: download and manage installer ISOs

- New **ISO Catalog** on the Templates admin page (alongside Cloud Images): paste a name + URL + node + storage (and optional SHA256 checksum) and Proxmox downloads the ISO onto the storage as `iso` content, with live downloading / ready / error status polling — the same UX as the cloud-image catalog
- List all catalogued ISOs with size and status; **Remove** deletes both the PVE volume and the catalog row
- Download URLs are validated against internal/reserved addresses (same SSRF guard and `ALLOW_INTERNAL_IMAGE_URLS` opt-out as cloud images); actions are audit-logged
- Gated behind the same **Manage Templates** permission cloud images use. (The from-scratch create-VM ISO picker that consumes this catalog ships with #20.)

## 2026-07-10 — Admin-controlled storage pool exposure

- Admins can now choose **which Proxmox storage pools users may deploy onto**. Each PVE host on the **PVE Hosts** page lists its discovered pools with an **exposed to users** toggle.
- Hidden pools disappear from the storage dropdowns for non-admins (clone, from-image, from-scratch create) **and are rejected server-side** if named directly in a request — the dropdown is never trusted.
- **No behavior change until you restrict a pool:** every existing pool is exposed by default, so current deployments are unaffected until an admin hides one.
- Admins always see and can use every pool. Every exposure toggle is written to the **audit log**.

## 2026-07-10 — Node maintenance mode (soft drain)

- Admins can now put a **Proxmox node into maintenance** from the **PVE Hosts** page: each node has a **Drain** button that opens a small dialog for an optional reason and expected end time. While a node is draining, its node card turns **amber** with a `Maintenance` badge
- **Effects while active:** all provisioning paths (clone from template, deploy from cloud image, create from scratch) **reject the node** with a clear error — `Node pve1 is in maintenance until ~18:00 (Kernel upgrade)…`; the node is **greyed out in the New VM node picker** with its reason; and an **Overview notice is auto-published** so every user sees it at login
- **Overview health** treats a drained node as **amber "maintenance"**, never a red "down"/"Degraded" state — the host is still reachable, so there's no false outage
- **Running VMs are untouched** — this is a soft drain, not an evacuation
- **Auto-expire:** if you set an end time, maintenance **lifts itself** on a background tick and the notice closes automatically. Ending it manually does the same immediately
- The auto-published notice is system-managed (it can't be edited or deleted by hand — end maintenance to close it). Entering and exiting maintenance is **audit-logged**

## 2026-07-10 — Background PVE tag auto-sync

- The portal now **re-stamps owner + VLAN tags automatically in the background** on a schedule (default every **6 hours**), correcting drift caused by tags edited in the raw Proxmox UI, renamed VLANs, VM migrations/restores, or assignment writes that missed an unreachable node — no one has to remember to press a button
- New **auto-sync status card** on the Assignments page: shows whether auto-sync is armed / paused / running, the interval, and a summary of the last run (time, duration, checked / updated / failed counts) with an expandable list of per-VM failures
- **Pause / Resume** switch for auto-sync (e.g. during migrations or manual tag surgery). The paused state **survives backend restarts** and records who paused it and when
- The interval is admin-configurable from the same card
- The existing **Sync now** button now streams live progress (checked / updated / failed) and refuses to start a second run while one is already in flight (scheduled or manual)
- Manual tags outside the portal's `<username>` and `vlan-*` namespaces are still left untouched. Scheduled runs, manual runs, and pause/resume are audit-logged as summary lines

## 2026-07-10 — Invite links for one-click onboarding

- Admins can now **generate one-time invite links** from the Users page. Pick a role or individual permissions, resource quotas, VLAN access, an expiry, and whether the new account must enroll in 2FA — then copy a single-use URL to share (e.g. paste into Discord). Users with **Manage Users** (but not full admin) can also generate invites, but — exactly as when they create an account by hand — those invites produce a **basic account only**; attaching a role, permissions, quotas, or VLAN access stays admin-only.
- The invitee opens the link, sees exactly what access they'll get, **picks their own username and password**, and — if the invite requires it — is dropped straight into 2FA enrollment before anything else. On success they land on the Overview page already signed in, with the preset's permissions, quotas, and VLAN access applied.
- Open invites are listed on the Users page with their preset, creator, expiry, and status; unused ones can be **revoked**. Used, expired, or revoked links show a clear error and can't be redeemed twice.
- Security: invite tokens are **stored hashed** (only a SHA-256 hash is kept — the raw token is shown once and never persisted), redemption runs inside a single transaction, the public endpoints are **rate-limited like login**, and every generate/consume/revoke is **audit-logged**.

## 2026-07-10 — VM leases: expiry with auto-stop and one-click renewal

- Every provisioned VM now gets a **lease** — a TTL that starts at provisioning. VM cards and the VM page show a countdown badge (e.g. **"Expires in 12 days"**) that turns amber near expiry and red once expired
- Owners can **renew** in one click from the VM page — it resets the clock and bumps a renewal count that admins can see
- On expiry a background checker **gracefully stops** the VM (never deletes it) and flags it. After an admin-configurable **grace period** it appears in a new admin **VM Leases** reclaimable list for manual deletion
- Owners get an **Overview notice** on their dashboard when a VM has expired (and been stopped) or is expiring soon, with one-click links to renew
- New admin **VM Leases** page (Infrastructure section): set the **default lease duration** and **grace period**, see the whole roster with owner + live status, **renew / adjust / extend** any lease, **exempt** infra VMs so they never expire, run the sweep on demand, and **backfill** leases onto VMs that predate the feature
- All lease actions (auto-stop, renew, adjust, sweep) are audit-logged; the sweep runs `system` audit entries. Discord expiry warnings remain a separate feature (#22)

## 2026-07-10 — Discord webhook notifications

- New **Notifications** admin page (Access section of the sidebar): add one or more **Discord webhooks**, tick which event types each one receives, and hit **Send test** to confirm the wiring end-to-end
- Events sent as compact Discord embeds (event, VM/resource, owner, status, and a link back to the portal page): **VM deployment finished / failed**, **backup created / failed**, **node unreachable / recovered**, **new notice published**, and **account locked out** (security)
- Webhook outages can never break a flow — sends are **fire-and-forget** and rate-limited per webhook to stay under Discord's ~30 requests/minute
- Webhook URLs are **encrypted at rest** and only ever shown masked; every webhook config change is audit-logged
- Users can **opt out** of notifications about their own resources from the Account page
- New env knobs: `PORTAL_BASE_URL` (link-back base for embeds, falls back to `ALLOWED_ORIGIN`) and `NODE_HEALTH_POLL_MS` (health-monitor interval; `0` disables it)

## 2026-07-10 — Personal API tokens for scripting

- You can now create **personal API tokens** from the Account page and use them to script against the portal — `curl`, cron jobs, CI, Terraform-style tooling — without your session cookie or juggling 2FA. Send the token as `Authorization: Bearer <token>`.
- A token acts as **you**: it carries exactly your permissions, VM ownership, and quotas, resolved live on every request, so a token is never more powerful than its owner and any role change takes effect immediately.
- The plaintext secret is shown **once** at creation and never again — only a SHA-256 hash is stored. Give each token a name, an optional expiry (7/30/90/365 days or never), see when it was last used, and **revoke** it instantly.
- Sensitive account operations — managing tokens, changing your password, and anything touching 2FA — are **interactive-session only** and are rejected over token auth. VNC/SSH consoles also stay session-only.
- Every token-authenticated action is attributed in the **audit log** as `username (token: <name>)`; creation and revocation are logged too. Failed token attempts are rate-limited like logins.
- Admins can **list and revoke** any user's tokens from the new API Tokens tab in the Users → Manage dialog.

## 2026-07-10 — Per-VM power schedules

- VMs can now sleep on a schedule: open a VM and hit **Schedule** to set an automatic **stop time, start time, active days, and timezone** (e.g. stop 23:00, start 08:00 on weekdays) so idle dev VMs stop holding cluster memory overnight
- The backend enforces it every minute: a **graceful shutdown** is tried first, with a **hard-stop fallback** after a timeout, and the VM is started again at the configured time — all evaluated in the schedule's IANA timezone (DST-aware) on the chosen days
- **Manual overrides always win** — manually starting a VM inside its off-window keeps it running until the *next* scheduled stop, and a **Skip tonight** button skips just the next shutdown before normal enforcement resumes
- Schedule state is visible at a glance: a **"sleeps 23:00–08:00"** badge shows on the VM card and the VM page header
- Owners edit their own VM's schedule (**admins can edit any**); every automatic stop/start (and its outcome) is written to the **audit log**

## 2026-07-10 — Self-service website publishing (Caddy + FortiGate SSL inspection)

- New **Websites** page: publish a domain through the homelab reverse proxy without an admin hand-editing Caddy. Enter a domain, pick an upstream target, and Homelabrrr validates DNS, pushes the reverse-proxy route to the external **Caddy** admin API, waits for the Let's Encrypt certificate, and attaches the synced cert to the **FortiGate SSL/SSH inspection profile** — shown as a live step-progress flow like the VM deploy stepper
- **DNS guardrail**: a domain is rejected with a clear message unless its A record (CNAMEs followed) points at the homelab WAN IP — the error tells you exactly what to point where
- **Ownership guardrails**: users only ever see their own sites; a non-admin can only proxy to targets they own (an assigned VM's IP or an address inside their own VLAN subnet); a domain already published by someone else can't be claimed. Homelabrrr only ever touches the Caddy routes it created (each tagged `@id homelabrrr-<site-id>`) and never accepts raw Caddyfile/JSON — the route JSON is built server-side from validated fields
- **Admin Websites page**: register the external Caddy server once (admin API URL, optional auth, TLS verify), configure the homelab WAN IP (manual or auto-read from the linked FortiGate), pick the SSL/SSH inspection profile, see **every** published site with its owner, and reassign site ownership
- New **Manage Websites** permission (grantable per-user or via a role); Caddy admin-API credentials are **encrypted at rest**; every site create/update/delete/assign is **audit-logged**; DNS-validation checks are rate-limited
- **Security note**: the Caddy admin API is unauthenticated by default — keep it on a management VLAN Homelabrrr can reach, or front it with mTLS / a token-checking proxy. Never expose `:2019` to untrusted networks (see README)

## 2026-07-10 — Configurable FortiGate provisioning workflows

The hardcoded FortiGate provisioning sequences are now a **configurable workflow engine**. Each flow — provision a VLAN, create a port forward, create an inter-VLAN policy, and their teardowns — is an ordered list of whitelisted steps you can reorder, enable/disable, parametrize, and extend, per firewall. Homelabrrr no longer assumes one specific vdom-link topology, naming scheme, or subnet formula.

### What you get
- New admin **Workflows** page (under Infrastructure, gated on *manage firewalls*): step cards with **drag-to-reorder**, per-action parameter forms, a **variable picker** (`{{tag}}`, `{{subnet.network}}`, `{{externalPort}}`, `{{steps.iface.interfaceName}}`, firewall fields, …), enable/disable and continue-on-error toggles, and per-step run conditions.
- A **code-defined step catalog** (create VLAN interface, address/service objects, policy, static route, DHCP server, VIP, switch-port assignment, switch-controller VLAN) plus a power-user **custom API call** escape hatch (path must start with `/api/v2/`, size-limited body). The database only stores which steps run with which params — never arbitrary code.
- **Dry-run preview**: render the exact API calls a run would make against a sample VLAN / port forward without touching the firewall.
- **Run log** per execution — every step, request summary, result/error, and rollback — viewable in the UI.
- **Subnet derivation** (previously a hardcoded `10.x.y.0/24`) is now a workflow setting (first-octet), defaulting to the original formula.

### Safety
- On upgrade, built-in **default workflows are seeded that reproduce every previous hardcoded sequence exactly** — a VLAN sync and a port forward behave byte-for-byte as before until you edit the flow.
- Runs record every created object; **deprovision deletes those recorded artifacts in reverse order** rather than re-deriving from the current definition, so editing a workflow never orphans objects. Rows created before the upgrade keep working through the original teardown path.
- A failed run **rolls back everything it created**, in reverse. Every workflow edit, reset, dry-run, and run is written to the audit log.

## 2026-07-10 — Self-service cloud-init credential reset

- Cloud-init VMs now have a **Reset credentials** action on the VM page: set a new password and/or replace the injected SSH public key without asking an admin.
- The SSH public key can be **picked from your stored SSH keys** or pasted directly — the portal never stores the password.
- Because cloud-init only re-applies credentials on boot, the dialog explains a **reboot is required** and offers to reboot (or start) the VM inline so the change takes effect right away.
- The action only appears for VMs you **strictly own** that actually have a cloud-init drive; it stays hidden for everyone else (including view-only `see all VMs` users), and the reset event is written to the audit log **without** any secret.

## 2026-07-09 — Roles can carry default quotas

- Roles now have their own **CPU / memory / storage quota fields** — set them once on the role and every holder gets those limits. A per-user quota set on the Users page **overrides the role's value per metric** (leave a field empty to inherit); the Quotas tab shows the inherited value as the input placeholder
- The Roles table lists each role's quota next to its permission count

## 2026-07-09 — Per-user resource quotas

- Admins can now set **quotas per user** — max CPU cores, max memory (GB), max storage (GB) — on the new **Quotas** tab of the Users page Manage dialog. Empty = unlimited, so nothing changes for existing users until you set a limit
- Quotas count the **allocated** resources of the VMs assigned to the user and are enforced when creating a VM (cloud image, template clone, from-scratch) and when **raising** CPU/memory/disk on an existing VM — shrinking always works, and admins bypass quotas entirely
- Rejections say exactly what's wrong: `Memory quota exceeded: 6/8 GB allocated, request needs 4 GB more`
- The Users table shows each user's current allocation (red when a metric is at its limit), and users with a quota see **usage meters** at the top of the New VM page
- Quota changes are audit-logged

## 2026-07-09 — Roles: reusable permission sets you assign to users

- New **Roles** page (Access section of the sidebar): create a role, tick the permissions it grants, and assign it to users from the Users page — instead of clicking through ~14 checkboxes per account. **Editing a role instantly updates everyone who holds it**
- A user **with a role** gets exactly the role's permissions — the per-user toggles disappear from the Manage dialog while a role is assigned. A user **without a role** keeps their per-user toggles, so existing accounts behave exactly as before until you start using roles
- Two built-in roles ship out of the box: **Administrator** (every portal permission — note this does not make the account an admin) and **User** (no extra permissions). Built-ins can't be renamed or deleted, but their permissions are editable
- The Users page now shows each user's role, and the Manage dialog has a role dropdown above the permission toggles
- Role changes (create/edit/delete/assign) are audit-logged

## 2026-07-09 — Security: login lockout can no longer be weaponized to lock other users out

- Fixed a **targeted account-lockout denial of service**: the login lockout (10 failed attempts / 10 minutes) was keyed on the username alone, so anyone who knew a username — including `admin` — could lock that account from anywhere with ten bad passwords, and keep renewing the lock forever. Lockout is now keyed on **username + source IP**: an attacker only ever locks the account from their own address, while the real user logs in unaffected
- Depends on `TRUST_PROXY` matching your topology (see the earlier fix) so the recorded source IP is the real client and not the reverse proxy
- The admin Users page still shows a user as locked when any single address has hit the limit, and **Unlock** still clears all attempts for the account

## 2026-07-09 — Policy Mesh: zoom, route inspection, search, and keyboard control

- **Scroll to zoom** the mesh (40%–250%), anchored on the cursor — plus a **zoom control** with +/− buttons and the current percentage in the bottom-right corner. Recenter now also resets zoom
- **Click a route line** to open a small inspector: source → destination, service badges, allow/deny state, and a **Delete this policy** button — no more scrolling down to hunt for the row in the table
- **Find VLAN…** search box in the top-left corner of the mesh highlights matching nodes (by name or tag) and fades the rest — handy once the mesh grows past a dozen VLANs
- **Esc steps back out**: closes the create-policy modal, then the route inspector, then clears the selected source VLAN
- The service **legend now dims services that no current policy uses**, and shows a red **Deny** chip when deny rules exist
- Route tooltips **no longer clip** at the top or side edges of the canvas — they clamp inside and flip below the cursor near the top
- Fixed the mesh canvas not tracking container resizes (the resize observer attached before the canvas existed)

## 2026-07-09 — Audit log now records the real client IP behind a reverse proxy

- With an external reverse proxy (Caddy, Nginx Proxy Manager, …) in front, the audit log recorded the **proxy's IP** for every action instead of the actual client's. Cause: the request passes **two** proxies (external proxy + the bundled frontend nginx) but `TRUST_PROXY` defaulted to `1`, so Express stopped one hop short when walking `X-Forwarded-For`. The default is now `2`, matching the recommended topology. If clients reach port `8181` directly with no external proxy, set `TRUST_PROXY=1` in `.env` — otherwise a client could spoof its logged IP via a forged `X-Forwarded-For` header

## 2026-07-09 — Security: low-severity hardening round (L1–L9)

- **Login timing**: unknown usernames now take as long to reject as wrong passwords (dummy bcrypt compare), closing a user-enumeration side channel
- **`SESSION_SECRET` is validated at startup** — the backend refuses to boot with a missing or short secret instead of silently signing sessions with a weak one
- **Cloud-image downloads reject internal targets**: download URLs that resolve to loopback, RFC1918, link-local (`169.254.169.254`), or other reserved ranges are refused (blind-SSRF hardening). Homelabs with an internal image mirror can opt out with `ALLOW_INTERNAL_IMAGE_URLS=true`
- **SSH fingerprint scans are rate-limited** (10/min per user) and written to the audit log, so the scan endpoint can't be quietly used as an internal port probe
- The admin-only **full VM create** endpoint now validates `name`/`storage`/`bridge`/`ostype`/`bios`/`scsihw`/`iso` with the same strict identifier rules as the other provisioning routes
- **SFTP download filenames are sanitized** in the `Content-Disposition` header (quotes/control characters stripped, full name carried RFC5987-encoded)
- The frontend now sends a **Content-Security-Policy** header
- **`FRONTEND_BIND_ADDRESS` now defaults to `127.0.0.1`** in docker-compose, matching `.env.example` — set `0.0.0.0` explicitly if the UI must be reachable from other hosts. **Heads-up:** if you relied on the old default to expose port 8181 beyond localhost, add `FRONTEND_BIND_ADDRESS=0.0.0.0` to your `.env`
- Startup PPK key migration now uses `uuidv4()` temp filenames instead of `Math.random()`

## 2026-07-07 — Cluster CPU and memory meters on the Overview page

- The **System status** panel on the Overview page now shows **cluster-wide CPU and memory usage** — visible to every user, not just admins. CPU is core-weighted across all reachable nodes; memory shows used / total. The bars shift green → amber → red at 70% and 90% load, with the exact percentage always printed next to them

## 2026-07-07 — New welcome page after login

- Logging in now lands you on a new **Overview** page instead of the VM list — a quick glance at how the lab is doing before you dive in
- **System status** shows whether the platform is healthy (`All systems operational` / `Degraded` / `Major outage`) based on hypervisor reachability. Admins additionally see a per-host breakdown with PVE version, running VM counts, and fleet totals — regular users only see the overall state
- **Your VMs** summarizes your own machines (total / running / stopped) with quick links to each one and to the full VM list
- **Notices** let admins publish maintenance windows, warnings, and info messages that every user sees on login — create, edit, deactivate, and delete right on the page
- **Uplinks** is an admin-curated list of useful links (wiki, monitoring, Discord, …) shown to everyone
- The Overview page is also available from the top of the sidebar at any time

## 2026-07-07 — Security: session cookies are now Secure by default

- The session cookie's `Secure` attribute is now **on by default** — previously it was only applied when the operator explicitly set `COOKIE_SECURE=true`, so a deployment that forgot the variable shipped session cookies that browsers would also send over plain HTTP, exposing them to interception on any TLS-stripping hop. `COOKIE_SECURE` is now opt-**out**: set it to `false` only for plain-HTTP local development.

## 2026-07-07 — Security: reject malformed node names before they reach Proxmox

- Fixed a **path-injection / SSRF** weakness: a node identifier is interpolated into the Proxmox API path, and several endpoints did so without validation or URL-encoding. A crafted node name containing `/`, `..`, or `?` (e.g. `1~..%2F..%2F..%2Fversion%3F`) could steer a request made with the **privileged PVE API token** outside the intended `/nodes/<node>/…` path. Node names are now validated against a strict DNS-label pattern and rejected before any upstream request, and **every** node/storage segment is URL-encoded at the point of interpolation.
- The `GET /provision/nodes/:node/storages` endpoint was reachable by any logged-in user; it now requires provisioning or template-management permission, matching its sibling routes.

## 2026-07-07 — Security: restoring a backup now requires owning the VM

- Restoring a backup into a VM now requires the VM to be **assigned to you** (or being an admin), the same rule as VM deletion and backup deletion. Restore overwrites the VM's disks, so the "see all VMs" permission is no longer enough to trigger it on VMs you don't own.

## 2026-07-07 — Claim VMs and a grouped view on the Assignments page

- The admin **VM Assignments** page now lets you **claim** unassigned VMs — a per-VM **Claim** button assigns it to your own account, and a **Claim all unassigned** button grabs everything at once (handy for VMs that predate the portal)
- The assignments table is now **grouped for readability**: unassigned VMs at the top (amber header), then one section per user, each sorted by VMID with a per-group count

## 2026-07-07 — Security: deleting a backup now requires owning the VM

- Deleting a VM backup now requires the VM to be **assigned to you** (or being an admin), matching the rule that already applied to VM deletion. Previously the "see all VMs" permission was enough — users with read-everything visibility could delete backups of VMs they didn't own.

## 2026-07-07 — Security: backup operations now verify the backup belongs to the VM

- Fixed a **high-severity access-control gap**: the backup browse, download, restore, and delete endpoints checked that you had access to the VM in the URL, but not that the backup volume you named actually belonged to that VM — so access to any one VM was enough to read, restore, or delete **any** VM's backups. The backend now requires the VMID embedded in the backup volume ID (both vzdump archives and PBS snapshots) to match the VM in the URL, and rejects anything it can't parse.

## 2026-07-07 — Backups grouped by storage, with encryption and verification status

- The VM **Backups** panel now groups backups **by the storage they live on** instead of one flat list — each storage gets its own collapsible section with the storage type (PBS, NFS, directory, …), backup count, combined size, and how full that storage is
- PBS backups now show their **encryption status** (`Encrypted` / `Not encrypted`) and **verification state** (`Verified` / `Verify failed` / `Not verified`) as status tags on each backup
- **Protected** backups are flagged, and backup **notes** are shown inline

## 2026-07-06 — SSH keys auto-derive their public key (and warn when they can't)

- Adding an SSH key now **derives the public key from the private key** automatically when you don't paste one — so the key is immediately usable for cloud-init provisioning (which injects the public key into the guest). Works for OpenSSH, PEM, and PuTTY PPK keys, including encrypted keys when you supply the passphrase.
- If a public key still can't be produced (e.g. an encrypted key added without its passphrase), the **Add Key** dialog now clearly warns that the key won't work for deploying VMs, instead of failing silently later.
- The SSH Keys list flags any key with **No public key** so incomplete keys are obvious at a glance.
- Existing keys missing a public key are **backfilled** automatically (for unencrypted keys) the next time the list loads — no need to re-add them.

## 2026-07-06 — Deploy VMs directly from cloud images, with live progress

### Cloud image as the provisioning source
- New **Cloud Image** tab on the New VM page: pick a downloaded cloud image (Ubuntu, Debian, Rocky, or any custom qcow2/raw) and deploy a brand-new VM straight from it — no static Proxmox template needed
- The backend builds the VM directly with `import-from`: creates the VM shell, imports the image as the boot disk, grows the disk, attaches a cloud-init drive and serial console, applies the cloud-init user/password/SSH keys/network, stamps owner + VLAN tags, and can start the VM when it's done
- The cloud image catalog is now the source of truth for provisioning — updating a base image means re-downloading it, not rebuilding a template
- Cloud-init settings (guest user, password, your stored SSH keys, DHCP/static network) work in the direct flow just like the template clone flow; capacity (node memory + storage space) and CPU-topology checks run before anything is created
- Available to any user with provisioning permission; admins additionally pick the target network bridge and can assign the VM to another user
- Template cloning and create-from-scratch are unchanged and still available — templates become an optional fast-clone path rather than the only way to use a cloud image

### Live deployment progress
- Every deploy (cloud image, template clone, or from scratch) now shows a **step-by-step progress stepper** with a progress bar instead of a blank "creating…" wait: reserving VMID, checking capacity, creating/importing, resizing, applying cloud-init, tagging, and starting
- Failed Proxmox tasks surface the error inline, and partial issues (e.g. a disk resize that couldn't run) show as a warning with detail
- The Recent Provisions table now shows the source image or template per job
- New audit action `vm_from_image` for direct cloud-image deployments

## 2026-07-06 — Cloud image provisioning with cloud-init

### Cloud image catalog (admins)
- New **Cloud Images** section on the Templates page: download official cloud images (Ubuntu, Debian, Rocky, or any custom qcow2/raw URL) straight onto a PVE storage via the Proxmox API — presets included, optional SHA256 verification
- Images are stored as **import content**, so the download-target storage needs the "Import" content type enabled (Datacenter → Storage → local → Content); PVE 9 rejects the old ISO-storage import trick
- **Create Template** turns a downloaded image into a ready-to-clone cloud-init template in one click: imports the image as the boot disk (`import-from`), attaches a cloud-init drive and serial console, grows the disk to a chosen base size, converts the VM to a Proxmox template, and registers it in the portal's template list
- Download and template builds run in the background with live status in the table; actions are audit-logged (`cloud_image_download`, `cloud_image_template`, `cloud_image_delete`)

### Cloud-init provisioning (users)
- Cloning a cloud-init template now offers a **Cloud-Init Setup** section: guest username, optional password, your stored SSH public keys (checkbox per key), and network mode — DHCP or static IP/gateway
- Settings are applied on the VM's first boot via cloud-init; no ISO installer, no manual account setup
- Server-side validation of username/password/IP formats; SSH keys are read from your own stored keys only

## 2026-07-06 — Proxmox owner/VLAN tags on VMs, provisioning capacity rails

### Owner + VLAN tags in the Proxmox UI
- VMs are now tagged in Proxmox with the assigned owner's username and the VLAN of each tagged network interface (`vlan-<name>`, or `vlan-<number>` for VLANs the portal doesn't know), so ownership and network placement are visible as tag pills directly in the PVE UI
- Tags update automatically when a VM is assigned or unassigned, when a user is renamed or deleted (the old username tag is stripped), and when provisioning completes
- New "Sync PVE Tags" button on the Assignments page re-stamps every VM at once — use it once after deploying to tag the existing fleet, or after changing NIC VLANs outside the portal (audit-logged as `vm_tags_sync`)
- The portal only manages its own tag namespaces (portal usernames and `vlan-*`); any other manually set PVE tags are left untouched

### Provisioning capacity rails
- Cloning and creating a VM now checks the target node's **free memory** and the target storage's **available disk space** before any Proxmox task starts; requests that don't fit are rejected with a clear message (e.g. "requested 16.0 GB, only 12.3 GB free")
- The checks fail open if the Proxmox API can't be queried, so a monitoring hiccup never blocks provisioning — real API failures still surface from the clone/create call itself

## 2026-07-06 — VNC clipboard paste, grid-lines-over-buttons fix, 2FA safety rails

### Paste into VNC consoles
- Both VNC surfaces (pop-out console tab and floating console windows) now have a **Paste** button that types your clipboard into the VM as keystrokes
- Works on any guest with no agent installed — including login prompts, TTYs, and installers — because it replays the text as key events instead of relying on a guest clipboard channel (which QEMU only supports with spice-vdagent)
- Reads the browser clipboard where permitted (asks once); browsers that block clipboard access fall back to a paste-in prompt
- Newlines and tabs are sent as Enter/Tab; typing is paced (~100 chars/s) so slow guests don't drop keys; pastes over 2,000 characters ask for confirmation first
- SSH consoles are unaffected — they already support native browser paste via the terminal

### Background grid fix
- The AARIS background grid no longer draws on top of buttons and other content — it was rendering at `z-index: 0`, which paints over non-positioned elements, slicing dark 48px grid lines across the orange action buttons
- The grid now sits behind all content (`z-index: -1`); opaque panels mask it and it shows through open page space as intended
- Same fix applied to the reusable `aaris.css` base and the code sample in `aaris-design-language.md`

### Two-factor authentication safety rails
- `POST /auth/2fa/setup` now refuses to run while 2FA is already enabled — previously a single call silently disabled the active second factor even if the new enrollment was never completed
- The admin "Disable 2FA for this user" button now asks for confirmation before firing (it was the only destructive action without one)
- Self-service 2FA changes are now audit-logged (`2fa_setup_started`, `2fa_enabled`, `2fa_disabled`) so silent state flips are traceable in the audit log

## 2026-07-05 — Discord status uplink in the sidebar

### Discord community link
- Added a "Discord / Status" uplink row to the sidebar footer for all signed-in users
- Join the Discord to get status updates and be notified about maintenance windows and breakdowns
- Styled as an AARIS uplink row (mono uppercase, bordered, orange hover) with the Discord mark; opens in a new tab

## 2026-07-05 — Changelog visible to all users

### Changelog access
- The changelog panel in the sidebar is now visible to every signed-in user, not just admins
- Renamed the component from `AdminChangelogPanel` to `ChangelogPanel` and dropped the "Admin Changelog" labelling
- Restyled the panel to the AARIS design language (square panels, mono uppercase labels, orange markers)

## 2026-07-05 — VM deletion, human console tab names, and AARIS design language

### VM deletion with backup purge
- Added a "Delete" button to the VM detail page action bar with a type-the-VM-name confirmation modal
- Admins can delete any VM; regular users can only delete VMs assigned to them — the `see_all_vms` flag deliberately does **not** grant deletion rights (new strict `userOwnsVm` ownership check, separate from the view-access check)
- Deletion force-stops a running guest, waits for it to stop, destroys the VM/LXC with `purge=1` and `destroy-unreferenced-disks=1`, and waits for the Proxmox task to finish before reporting success
- **All backups of the deleted VMID are purged across every backup-capable storage on the host**, so a future VM that reuses the ID no longer inherits the old VM's backups (fixes the reported issue of new VMs seeing restore points from previously deleted VMs)
- Portal records tied to the VM (`vm_assignments`, `vm_ssh_configs`, `vm_ssh_user_configs`, `provisioned_vms`) are cleaned up in the same operation
- Backups that fail to delete are reported back to the UI and logged; deletions are audit-logged as `vm_delete` with the backup count
- New backend endpoint: `DELETE /vms/:node/:vmid`

### Human-readable console tab names
- Popped-out VNC/SSH browser tabs are now titled with the VM name (e.g. `SSH - webserver01`) instead of the Proxmox VMID
- The opener passes the name via a `?name=` query param for an instant title; the page then confirms it from the status API, so direct URL navigation also resolves the real name (new `useVmName` hook)
- The VNC/SSH page toolbars now lead with the VM name, with node/VMID as secondary mono metadata

### AARIS design language (2026 frontend refresh)
- The frontend now follows the AARIS operator-console design language documented in `aaris-design-language.md` / `aaris.css`: dark near-black surfaces, square machined corners, thin borders instead of shadows, orange as the single action accent, Archivo headings + IBM Plex Mono labels
- Tailwind theme remap: all stock color families fold onto the AARIS palette (neutrals → cool near-black ramp, all action hues → orange accent, green/amber/red reserved for status), every border radius flattened to 0 (except `rounded-full` for genuinely round elements), all box shadows disabled
- Global styles: background technical grid, orange selection/focus-visible states, AARIS scrollbars, square LED helpers (`aaris-led`), heavy uppercase display headings (`aaris-display`), `prefers-reduced-motion` support
- Login rebuilt as an identity-plate + numbered-section console form; sidebar nav converted to mono uppercase labels with an orange active rail and LED user status
- Status badges are now square bordered mono tags with square LEDs; VM cards use a solid status strip (no gradients), square meter bars, and mono metadata
- Floating console windows and the console dock are solid machined panels (no glassmorphism/translucency)
- Page and section headings across the app (Dashboard, VM detail, admin pages) use the uppercase display style, with the numbered-section pattern on the dashboard
- Performance charts and the SSH terminal recolored to AARIS tokens (orange/amber/green/neutrals); terminal theme uses the near-black input surface with an orange cursor
- Removed remaining gradient strips, backdrop-blur glass, decorative shadows, and hard-coded off-palette hex colors (the network topology diagram on the Policies page keeps its categorical service colors, since those are data-bearing)

### Custom port-forward naming
- New custom port forwards now include the internal service port and protocol in the generated VIP/policy name, for example `Minecraft - Custom 25565/tcp`
- Root and lab VDOM firewall policies inherit that generated name through the existing `PF: ...` policy naming pattern
- This allows multiple custom forwards for the same VM as long as they target different internal ports/protocols

### Duplicate protection
- The backend now rejects duplicate managed forwards for the same firewall, internal IP, internal port, and protocol
- The existing external port/protocol conflict check remains in place, so the same WAN port cannot be reused on the firewall
- Port/protocol values are normalized and validated server-side before FortiGate objects are created

### Compatibility
- Existing managed VIPs and policies keep their old names; no migration or FortiGate rename is performed
- Old records such as `VM - Custom` continue to be matched, listed, deleted, and VLAN-cleaned by their stored `vip_name` and `service_name`
- New duplicate checks include old database rows, so an old `VM - Custom` rule still prevents creating another managed forward to the same internal IP/port/protocol

## 2026-04-15 — VNC reliability and SSH UTF-8 fixes

### VNC console connection reliability
- Fixed frequent "Connection lost" errors when opening VNC consoles, especially on cold page loads
- Root cause: `await import('@novnc/novnc/lib/rfb.js')` was issued **after** the VNC ticket was obtained from Proxmox, so the 308 KB noVNC bundle download/parse delay (up to 10+ seconds on first load) often exceeded the Proxmox VNC proxy's short-lived listener window, leaving the server-side proxy to time out before the WebSocket was opened
- Fix: the noVNC RFB module is now preloaded at module evaluation time and the dynamic `import()` is awaited **before** the VNC ticket is requested, so the Proxmox VNC proxy is only started when we're ready to connect to it immediately
- Applies to both the docked `VNCSessionPanel` and the standalone `/vnc/:node/:vmid` page
- Added backend logging around VNC ticket creation and the Proxmox websocket upgrade (`[VNC-ticket]`, `[VNC-ws]`, `[WS-upgrade]`) including Proxmox's HTTP response body on rejection, to aid future troubleshooting

### SSH terminal UTF-8 rendering
- Fixed garbled output in the SSH terminal for any command that emits multi-byte UTF-8 (Docker Compose progress spinners, checkmarks, box-drawing chars, non-ASCII paths, etc.) — previously showed sequences like `â` and stray control chars
- Root cause: the frontend decoded base64 shell data with `atob(...)` and passed the resulting binary string straight to xterm's `term.write`, which interprets each character as a Unicode code point instead of a UTF-8 byte, shredding any byte above 0x7F
- Fix: the frontend now materializes the decoded base64 into a `Uint8Array` before calling `term.write`, so xterm parses the stream as UTF-8 and renders spinners/progress updates correctly

## 2026-04-02 — VM hardware editing with permission control

### CPU, memory, and disk editing
- Added "Hardware" button on the VM detail page action bar that opens a two-tab modal for editing CPU cores, memory, and disk size
- CPU & Memory tab: number inputs for cores (1–128) and memory (128 MB–1 TB), quick memory presets (512M–32G), running-VM warning banner
- Disk Resize tab: disk selector dropdown with current size/storage info, incremental expand-by-GB input
- CPU core changes use the same topology computation as VM provisioning — requested cores are validated against physical host core count and mapped to an optimal sockets×cores layout

### Permission gating
- Added `can_edit_vm_hardware` per-user permission flag (toggleable in admin Users page under "Edit VM Hardware")
- Hardware button only appears for admins or users with the permission enabled
- Backend endpoints (`PUT /vms/:node/:vmid/hardware` and `PUT /vms/:node/:vmid/resize-disk`) enforce the permission via `requirePermission` middleware
- All hardware changes are audit-logged with details of what was changed

### Backend changes
- Extracted `computeCpuTopology(node, requestedCores)` into shared `backend/src/utils/cpuTopology.js` utility, used by both provisioning and hardware editing
- Added `resizeVMDisk` Proxmox API wrapper for the `PUT /nodes/:node/qemu/:vmid/resize` endpoint

## 2026-04-01 — Console tiling, pop-out tabs, and SFTP file browser

### Console window tiling
- Added tiling layout controls to the console dock that appear when 2+ console windows are open
- Three tiling modes: Auto Grid (columns/rows based on window count), Side by Side (horizontal), and Stacked (vertical)
- Tiling is a one-shot rearrangement — windows remain freely draggable after tiling
- Layout respects sidebar offset, top bar, and dock reserve area

### Pop-out to new tab
- Added a pop-out button to every floating console window title bar (between minimize and close)
- VNC sessions pop out to the existing standalone `/vnc/:node/:vmid` page
- SSH sessions pop out to a new standalone `/ssh/:node/:vmid` page with fullscreen support
- Added "SSH Tab" button on the VM detail page alongside the existing "VNC Tab" button
- Pop-out opens a fresh session in the new tab and closes the floating window

### SFTP file browser
- Added in-browser file upload and download via SFTP, accessible from the "Files" tab in any connected SSH session
- Backend SFTP routes use the ssh2 library's SFTP subsystem with the same SSH credentials and host key verification as terminal sessions
- File browser features: breadcrumb navigation, directory listing with sort (folders first), file download, file upload (button or drag-and-drop), new folder creation, and file/folder deletion with confirmation
- SFTP sessions use REST endpoints (not WebSocket) — each operation opens a fresh authenticated SSH+SFTP connection
- Upload limit: 100 MB per file; SFTP tokens auto-extend on activity (30-minute idle expiry)
- Extracted SSH connection form into reusable `SSHConnectForm` component shared between terminal and SFTP flows
- Added shared `sshConnect.js` backend utility for creating authenticated SSH connections with host key verification

## 2026-03-28 — Provisioned VMs now use CPU type host

### Provisioning CPU model default
- New VMs created through the admin create-from-scratch flow now explicitly set the Proxmox CPU type to `host`
- Cloned VMs now also enforce `cpu=host` during the post-clone configuration pass, alongside the existing CPU topology updates
- This keeps newly provisioned VMs aligned with the physical host CPU model regardless of whether they were cloned from a template or created directly

## 2026-03-26 — VM IP management and DHCP reservations

### VM-side IP visibility
- Added VM IP management to the VM details page so each network interface now shows the detected MAC address, VLAN tag, firewall DHCP scope, current lease, and current reserved IP
- The backend now matches VM NICs to FortiGate DHCP data by combining the VM's MAC address with the VLAN-backed firewall interface, instead of relying on a separately maintained IP field
- Tagged-only or unsynced VLANs now explain why managed DHCP/IP control is unavailable for that interface

### DHCP reservation management
- Added FortiGate-backed DHCP reservation create, update, and delete support for VM interfaces on managed VLANs
- Reservation edits now work directly against the synced FortiGate DHCP server's `reserved-address` table and also read the live lease table from `monitor/system/dhcp`
- Saving a reservation automatically updates the VM's SSH host target in the portal when an SSH config already exists, so changing the reserved IP also updates the expected SSH destination

## 2026-03-25 — VNC proxy nodeRef compatibility fix

### Host-aware VNC proxying
- Fixed the backend VNC websocket proxy so host-aware `nodeRef` values like `2~pve02` are translated back to the real Proxmox node name before opening the upstream `/vncwebsocket` connection
- This restores VNC console connectivity for the docked multi-session console flow after the multi-host `nodeRef` rollout

## 2026-03-25 — Multi-session SSH and VNC console dock

### Shared console manager
- SSH and VNC consoles now open through a shared app-level session manager instead of one-page-only modals
- Multiple SSH and VNC sessions can stay open at the same time, each with its own live websocket or RFB connection
- Console sessions persist while you move around the UI and can be restored without reconnecting after being minimized

### Docked console workflow
- Console windows can now be minimized into a bottom-left `Console Dock` and restored individually later
- Each console window gets its own floating header with minimize and close controls, so you can keep several sessions running side by side
- SSH and VNC modal wrappers now reuse the same panel components as the docked session windows, so console behavior stays consistent everywhere

## 2026-03-24 — Dedicated port forwarding permission

### New user permission
- Added a dedicated `can_manage_port_forwards` user permission so admins can grant scoped port-forward access without also granting full firewall-management rights
- The new permission is exposed through `/auth/me`, the admin user list, and the user permission editor in the UI
- Admin routing and sidebar navigation now recognize the dedicated port-forward permission as its own admin-area capability

## 2026-03-24 — Scoped port forwarding access

### Policy-style access scoping for port forwarding
- Users who reach the port forwarding page through delegated networking permissions are now scoped the same way as the policy manager instead of getting full firewall-wide visibility
- Scoped users only see port-forward target VMs that they already have VM access to **and** that sit on VLANs assigned to them through `user_vlans`
- Scoped users only see managed port forwards that belong to their own VLAN interfaces; unmanaged/external VIPs and other users' managed forwards are hidden
- Scoped users can only create port forwards for their own VM targets on their own synced VLANs, and the backend now derives the allowed internal IP/interface from the selected VM instead of trusting freeform client input
- Scoped users can only delete managed port forwards tied to VLAN interfaces they own; firewall admins and full admins keep unrestricted visibility/edit access

### UI alignment
- The Port Forwarding page now works for policy-scoped users without requesting root-interface data they are not allowed to manage
- WAN config editing remains reserved for firewall admins, while scoped users get a read-only view and a clearer message when WAN configuration is missing
- The sidebar now shows `Port Forwarding` for users with either firewall-management or policy-management access

## 2026-03-24 — Multi-host VM identity and provisioning correctness pass

### Host-aware VM identity across the UI and API
- Added a canonical host-aware `nodeRef` format (`{hostId}~{node}`) so VM actions, assignments, SSH config, VNC, VLAN changes, template selection, and port-forward target selection no longer rely on plain node names alone
- Proxmox wrappers now resolve nodes by host-aware reference and stop falling back to the first configured host when a node name is ambiguous across multiple Proxmox endpoints
- Dashboard, VM details, admin assignments, user VM assignment management, provisioning forms, template registration, and port forwarding now route requests with the stable `nodeRef` while still showing the human-readable node name in the UI
- Legacy plain-node rows remain readable for compatibility, but exact host-aware matches are now preferred everywhere

### Provisioning correctness improvements
- CPU topology calculation now preserves the requested vCPU count instead of over-allocating cores when the requested total does not divide cleanly into the old fixed socket layout
- Global VMID allocation now refuses to hand out a “globally unique” VMID while any configured Proxmox host is unreachable, instead of silently skipping failed hosts and risking a duplicate VMID
- Clone/create tracking now records `status_detail`, and post-clone configuration failures no longer lie with a `ready` state when disk resize, VLAN tagging, or later config steps fail
- Provisioning status responses now carry both display node names and `nodeRef`, and the Recent Provisions UI now highlights warning states and shows the backend warning detail directly

### Admin session + lookup cleanup
- Admin role state is refreshed from the database on each authenticated request, so demoting an admin takes effect on active sessions without waiting for logout
- Port-forward VM target discovery now reuses the normal Proxmox config helper instead of dynamic per-row imports, and it only falls back to legacy plain-node SSH configs when the VM identity is unambiguous
- Added a short-lived VM config cache in the Proxmox client so hot admin screens do not repeatedly hammer the same VM config endpoints

## 2026-03-24 — Port forwarding policy specificity fix

### Correct service and destination matching
- Managed port forward service objects now use the mapped internal port instead of the external WAN-facing port, so a forward like `2222 -> 22` generates `TCP/22` policy objects instead of `TCP/2222`
- The lab VDOM policy for a managed port forward is no longer created as broad `all -> all / ALL`
- Lab-side rules now target a managed host address object for the mapped internal IP and use the same exact per-forward service object as the root VDOM policy

### Cleanup updates
- Deleting a managed port forward now also removes the lab VDOM service object and the managed lab-side destination address object
- VLAN deletion cleanup now removes both root and lab port-forward objects before deprovisioning the VLAN itself

## 2026-03-24 — Object-based port forwarding

### VLAN deletion now cleans up port forwards
- Deleting a VLAN now first removes all port forwards targeting that VLAN's interface before deprovisioning the VLAN itself
- For each port forward: root VDOM policy, VIP, and service object are deleted; the lab VDOM policy is swept by `deprovisionVlan`'s policy search
- `managed_vips` DB records are removed so no orphaned entries remain
- Port forward cleanup is best-effort per item — if one fails, the rest still proceed and the DB record is still removed
- Order: port forwards first → VLAN deprovision (interface, address object, DHCP, routes, policies, switch) → DB delete (CASCADE removes `user_vlans` and `firewall_vlan_sync`)

### Dual-VDOM port forwarding with sequence grouping
- Port forwards now create **two** firewall policies: one in the root VDOM (WAN → inter-VDOM link) and one in the lab VDOM (inter-VDOM link → VLAN interface)
- The lab VDOM policy is placed in the correct sequence group using `global-label: Port Forwarding (vlanXXXX)` and moved next to existing policies in that group
- Destination interface for the root VDOM policy uses `root_vdom_link` (e.g. `lab-root1`) instead of the VLAN interface name, which only exists in the lab VDOM
- Lab VDOM policy source interface uses `lab_vdom_link` (e.g. `lab-root0`)
- Both policy IDs are tracked in `managed_vips` (`policy_id` + `lab_policy_id`) for clean deletion
- Delete cleans up both VDOM policies, the VIP, and the service object
- New `movePolicy` method in FortiGate API wrapper for policy reordering
- Rollback on creation failure also cleans up the lab VDOM policy

### Port forwarding redesign
- The create form is now VM-centric: pick a target VM, pick a service, set the external port — everything else is auto-resolved
- VM dropdown is populated from VMs that have SSH configs (which means they have a known internal IP)
- Service presets (SSH, HTTP, HTTPS, RDP) auto-fill internal port and protocol; "Custom" allows free entry of port and protocol
- Internal IP is auto-filled from the VM's SSH config; destination interface is auto-resolved from the VM's VLAN tag via the `firewall_vlan_sync` table
- Rule name is auto-generated as `{VM name} - {Service}` but remains editable
- If the VLAN→interface mapping can't be resolved (VM not on a synced VLAN), a manual interface picker falls back
- New backend endpoint `GET /admin/firewalls/:id/vm-targets` returns all VMs with SSH IPs and VLAN-to-interface mappings
- Removed source address restriction from the create form (always `all`) — this was rarely used and added complexity
- VIP table, WAN config, managed/external badges, port conflict detection, and delete flow are unchanged

## 2026-03-23 — Scoped VLAN management for delegated users

### Rebuilt template registration form
- The "Add Template" modal now lists all qemu VMs on the selected node — both Proxmox templates and regular VMs — fixing the bug where the source VM picker was empty (the old code fetched from a non-existent `/admin/vms` endpoint)
- Selecting a source VM auto-populates defaults (cores, memory, disk, storage, cloud-init) by reading the VM's actual Proxmox config — no more guessing at values
- New backend routes: `GET /provision/admin/pve-vms/:node` lists all qemu VMs, `GET /provision/admin/pve-vms/:node/:vmid/config` returns parsed VM config with computed defaults
- VMs in the dropdown are grouped into "Proxmox Templates" and "Regular VMs" with status shown for stopped VMs
- Memory field now uses GB (matching the provisioning forms) and converts to MB for storage
- Edit mode also uses GB for the memory field

### Memory input in GB
- Provisioning forms (clone and create) now accept memory in GB instead of MB — e.g. entering `32` gives the VM 32768 MiB
- Backend converts GB → MiB (`Math.round(gb * 1024)`) before passing to the Proxmox API
- Template defaults are stored in MB in the database and auto-converted to GB for display
- Supports half-GB increments (0.5 GB step) for fine-grained sizing

### Globally unique VMIDs across all hosts
- `getNextVmid()` now collects all used VMIDs from every connected Proxmox host before picking the next free ID
- Previously it asked a single host for `/cluster/nextid`, which only checked within that host's cluster — causing VMID collisions when provisioning across independent hosts (e.g. VM 101 on pve01 → pve02 also tries 101)
- The new logic scans all hosts' `/cluster/resources?type=vm`, builds a global set of used IDs, and picks the lowest free VMID starting at 100

### Automatic CPU topology matching
- VMs are now created with 2 sockets and cores spread evenly across them, matching the physical host's socket layout
- The max cores per socket is capped at the host's actual cores-per-socket (fetched from `/nodes/{node}/status` at provision time)
- This is fully transparent — users/admins still just pick a total core count, and the backend computes the optimal `sockets × cores` split
- Example: requesting 8 cores on a 2×12 host → VM gets `sockets=2, cores=4`
- Clone route validates the CPU count against the target node *before* starting the clone, returning an immediate 400 error if the request exceeds physical cores
- Applies to both clone and create-from-scratch provisioning

### VLAN picker in VM provisioning
- Both clone and create-from-scratch forms now include a VLAN dropdown so the VM's network can be tagged at creation time
- Admins see all VLANs; non-admin users only see VLANs assigned to them via `user_vlans`
- Backend validates non-admin VLAN access before applying the tag
- Clone applies the VLAN tag after the post-clone configuration step; create sets it directly on `net0`

### VLAN ownership enforcement
- Non-admin users with `can_manage_vlans` can now only see and manage VLANs assigned to them via `user_vlans`, matching the existing policy-manager scoping model
- All VLAN mutation routes (edit, delete, sync, unsync) now verify the non-admin user owns the VLAN before proceeding
- New VLANs created by non-admin users are automatically assigned to the creating user so they can immediately manage them
- Non-admin users still cannot pick a VLAN tag (auto-assigned from the next available in firewall pools) or create tagged-only VLANs

### Frontend fixes
- VLANs page no longer fails for non-admin VLAN managers who lack `can_manage_firewalls` — firewall ranges are extracted from the VLAN response as a fallback
- Empty state messaging is now role-aware

## 2026-03-22 — Performance, provisioning, and SSH improvements

### API response caching
- `getAllVMs()` now has a 5-second TTL cache so concurrent/frequent polls from multiple browser tabs don't hammer the Proxmox API on every request
- VM detail page now fetches only the single VM it needs (`/vms/:node/:vmid/status`) instead of the entire VM list, reducing backend load and improving page responsiveness

### Provisioning assignment fix
- Admin users no longer get auto-assigned to VMs they create or clone — admins already see all VMs, and the spurious assignment (combined with the one-user-per-VM unique constraint) was blocking subsequent assignment to the intended user
- Clone form now includes an "Assign to User" dropdown for admins, matching the create form
- Both forms default to "No assignment" for admins with a hint that admins see all VMs without one

### SSH fingerprint scanner cleanup
- Host key fingerprint scanning no longer sends fake credentials to the target server — it rejects the host key immediately after capturing the fingerprint, so no authentication attempt reaches the server's auth log

## 2026-03-20 — Secrets-at-rest and upstream trust hardening

### Encrypted secret storage
- Sensitive values stored in SQLite are now encrypted at rest with an application master key instead of being left in plaintext
- This covers stored SSH private keys, Proxmox API token secrets, FortiGate API keys, and TOTP secrets
- Existing plaintext values are migrated in place automatically on startup once `SECRET_ENCRYPTION_KEY` is configured

### Upstream TLS enforcement
- Proxmox and FortiGate management connections now reject saved records with TLS verification disabled unless an explicit break-glass override is enabled
- New host and firewall records still default to TLS verification enabled, and admin forms now block disabling it unless `ALLOW_INSECURE_UPSTREAM_TLS=true` is set
- Legacy Proxmox host records created before the secure-default change are migrated toward verified TLS by default

### Console websocket tightening
- Browser VNC and SSH console tokens are no longer sent in URL query strings during normal operation
- Console websocket authentication now uses websocket subprotocols, keeping tokens out of common URL logging paths while preserving the existing single-use/session-bound checks

### Permission and inventory scoping
- Full manual VM creation is now admin-only; delegated users can continue using the template provisioning flow without getting unrestricted infrastructure placement controls
- Delegated VLAN and policy managers no longer receive full firewall management-plane inventory details when loading the shared firewall list

### Deployment note
- Deployments now require `SECRET_ENCRYPTION_KEY` to be set for the backend to start
- `ALLOW_INSECURE_UPSTREAM_TLS` is available as a temporary exception for environments that still depend on self-signed or otherwise untrusted upstream management certificates

## 2026-03-14 — Port forwarding stabilization

### Page load fix
- Fixed the port forwarding page API calls so they use the shared frontend API client correctly instead of requesting `/api/api/...`
- This resolves the immediate `Failed to load firewalls` error on the new port forwarding page

### Exact per-forward policy services
- Managed port forwards no longer create broad root-VDOM policies using `ALL_TCP` or `ALL_UDP`
- Each UI-created port forward now creates or uses a dedicated custom FortiGate service object tied to that specific forwarded port and protocol
- The root-VDOM firewall policy for a managed port forward now references that exact service object, making the rule explicit and easier to audit
- Managed port forward cleanup now removes the associated custom service object along with the VIP and policy

## 2026-03-14 — Port Forwarding / WAN VIP management (WIP)

### Port forwarding admin page
- New admin page at `/admin/port-forwarding` for managing FortiGate VIPs (port forwards) on the root VDOM
- Displays all existing VIPs from the FortiGate with managed/external badges — external (pre-existing) VIPs are read-only, managed ones can be deleted
- Create form with live port conflict checking: warns immediately if an external port + protocol combo is already in use by another VIP
- Source address restriction dropdown populated from root VDOM address objects and groups
- Destination zone dropdown populated from root VDOM interfaces (filtered to exclude WAN, tunnel, loopback, management)

### Backend: FortiGate VIP API
- Added VIP CRUD methods to `fortigate.js`: `getVips()`, `getVip()`, `createVip()`, `deleteVip()` — all accept `vdomOverride` for cross-VDOM access
- Added `getAddressGroups()` for source restriction dropdown
- Updated `getInterfaces()` and `getAddressObjects()` to accept optional `vdomOverride` parameter
- New admin routes: `GET/POST/DELETE /admin/firewalls/:id/vips`, `GET /admin/firewalls/:id/root-interfaces`, `GET /admin/firewalls/:id/root-addresses`
- `PUT /admin/firewalls/:id/wan-config` for setting external IP and WAN zone from the port forwarding page

### Backend: VIP creation flow
- Creates VIP in root VDOM with port forwarding enabled (extip → mappedip:mappedport)
- Auto-creates matching firewall policy in root VDOM (srcintf=WAN zone, dstintf=selected destination zone, dstaddr=VIP)
- Validates against all existing VIPs for port+protocol conflicts before creation
- Rolls back VIP if policy creation fails
- Tracks managed VIPs in `managed_vips` DB table for safe deletion (policy + VIP cleanup)

### Database changes
- New `managed_vips` table: tracks VIPs created through the UI with their associated policy IDs for cleanup
- New `firewalls` columns: `external_ip` (public IP for VIPs), `root_wan_zone` (WAN interface name in root VDOM, default 'underlay')
- Firewall CRUD routes updated to read/write the new fields

### Frontend wiring
- New `PortForwardingPage.jsx` component with firewall selector, WAN config panel, VIP table, and create form
- Sidebar link under Networking section (requires `canManageFirewalls` permission)
- Route added at `/admin/port-forwarding`

### Status: WIP
- Core implementation complete but not yet tested end-to-end against live FortiGate
- Needs debugging in next session — page loads but functionality not verified against the API yet

## 2026-03-12 — VM SSH config panel fix

### Inline SSH config updates
- Fixed the VM page and VM detail modal SSH save panels so they now load and submit the pinned SSH host fingerprint required by the hardened backend
- Added fingerprint scanning directly in those inline SSH config panels, not just the dedicated SSH modal
- Save errors now surface in the panel instead of failing silently when the SSH fingerprint is missing or invalid

## 2026-03-12 — Tagged-only VLANs for custom prod networks

### Flexible VLAN modes
- Added a tagged-only VLAN mode for admin-created VLANs that stay local to the portal and are never pushed to FortiGate
- Tagged-only VLANs support arbitrary VLAN IDs like `11`, `12`, and `13` instead of being tied to the lab firewall pool ranges
- Tagged-only VLANs now store and display a custom subnet CIDR instead of forcing the derived `10.xx.xx.0/24` lab subnet scheme

### VLAN UI and guardrails
- The VLAN modal now lets admins choose between managed VLANs and tagged-only VLANs with mode-specific guidance
- Tagged-only VLANs now show clearly in the VLAN list and no longer offer firewall sync actions
- Non-admin VLAN managers remain restricted to managed VLAN creation with the next available pooled tag assigned automatically by the backend

## 2026-03-12 — Admin-only manual VLAN tag selection

### VLAN creation permissions
- Non-admin users with VLAN management permissions can no longer choose arbitrary VLAN tags
- The backend now assigns the next available tag from the configured firewall pools for non-admin VLAN creation
- Only admins can manually choose a specific VLAN tag or change an existing VLAN tag
- The VLAN modal now shows auto-assigned tag behavior clearly for non-admin users

## 2026-03-12 — Safer VLAN deletion cleanup

### VLAN delete behavior
- Deleting a VLAN now keeps the VLAN in the portal if cleanup fails on any synced firewall
- Successful firewall deprovision steps now remove their sync record immediately, while failed firewalls remain attached for retry
- This prevents the app from dropping the VLAN locally while referenced firewall policies or interfaces still exist remotely

## 2026-03-12 — VLAN tag autofill from firewall ranges

### VLAN creation workflow
- The `New VLAN` modal now pre-populates the tag field with the next available VLAN tag from the configured firewall ranges
- If no firewall ranges exist, the form falls back to the first free tag in the default recommended range
- Added inline messaging so it is clear when the suggested tag came from the firewall pool or when no free pooled tags remain

## 2026-03-12 — TLS defaults and SSH host verification

### Secure-by-default management transport
- New Proxmox and FortiGate entries now default to TLS certificate verification enabled
- Existing saved hosts and firewalls keep their current `verify_tls` values during update instead of silently falling back to disabled
- Fresh databases now create firewall and PVE host records with secure TLS defaults

### SSH host key pinning
- VM SSH configs now store a pinned SSH host fingerprint alongside host and port
- Browser SSH access now refuses to connect unless a fingerprint is configured for the VM
- Added SSH fingerprint scanning to the SSH modal so users can fetch and save the presented host key before connecting
- Backend SSH connections now verify the presented host key against the stored fingerprint and reject mismatches

## 2026-03-12 — Authentication and websocket hardening

### Session and 2FA protection
- Login and 2FA completion now regenerate the session ID before elevating the session, reducing session fixation risk
- Added dedicated failed-attempt tracking for `/auth/verify-2fa` with lockout behavior after repeated invalid TOTP codes
- Added extra rate limiting on 2FA verification attempts

### Websocket token tightening
- VNC and SSH websocket upgrades now validate the browser `Origin` before accepting the connection
- Console websocket tokens are now bound to the authenticated session that created them
- VNC and SSH tokens are now single-use during websocket upgrade instead of remaining replayable after first connect

### Proxy and audit trust cleanup
- Audit logging now relies on Express-resolved client IPs instead of manually trusting raw `X-Forwarded-For`
- Added configurable `TRUST_PROXY` runtime support so reverse-proxy hop trust is not hardcoded in the backend

## 2026-03-11 — README polish for GitHub

### Repository presentation
- Added a proper root `README.md` for the project
- Reworked the documentation into a more GitHub-friendly landing page with a stronger intro, badges, highlights, and clearer section structure

### Setup and operations docs
- Documented the reverse-proxy deployment model more clearly
- Added cleaner quick-start, environment, security, and rollback guidance so the repo is easier to understand when landing on it for the first time

## 2026-03-11 — Admin changelog viewer

### Admin sidebar access
- Added a compact admin-only `Changelog` button in the bottom-left sidebar area above logout
- Clicking it opens a centered release-notes modal without being constrained by the sidebar layout

### Single source of truth
- The admin changelog UI now reads directly from the root `CHANGELOG.md` file
- New changelog entries automatically appear in the UI after rebuild/redeploy without maintaining a separate frontend data file

## 2026-03-11 — Policy mesh redesign and flow visualization

### Policy mesh redesign
- Reworked the Networking > Policies UI from a tile-and-pipe view into a relationship mesh
- Selecting a source VLAN now pulls it into the center, brings directly connected VLANs inward, and leaves other VLANs on an outer ring as available targets
- Policy paths now use multi-color gradients based on the services allowed on that policy, making mixed-service rules easier to read at a glance
- Added right-side guidance panels so the page explains what the mesh is showing without needing prior context

### Rule creation clarity
- The policy modal now includes a plain-English preview of exactly what will be created before submitting
- Added service-aware summaries and a rule count preview so one-way vs bidirectional policy creation is clearer

### Mesh animation and readability
- Node movement now animates through live position updates, so connection paths redraw continuously while VLANs move
- Restored directional traffic visualization with animated flow packets and moving current lines along allowed paths
- VLAN nodes were reshaped into square cards with an opaque inner panel so route lines do not bleed through the content area
- Node labels and badges were tightened to keep VLAN names, route counts, peer counts, and status chips readable inside the card body

## 2026-03-11 — Security hardening for internet exposure

### SSH access bound to assigned VMs
- `GET/PUT /ssh/config/:node/:vmid` and `POST /ssh/connect` now enforce the same VM access rules as the VM/VNC routes
- SSH connections no longer accept arbitrary host/port/user targets from the client
- The backend now resolves the SSH destination from the stored VM SSH config after authorization, preventing authenticated users from using the portal as a generic SSH pivot into the internal network

### Real 2FA enforcement
- Users with `require_2fa = 1` but no enrolled TOTP no longer receive a full unrestricted session after password login
- These users now receive a restricted session that only allows account management, password change, 2FA setup, and logout until 2FA is enabled
- Self-service 2FA disable is blocked when an account is configured to require 2FA

### Bootstrap and privilege hardening
- Removed the hardcoded `admin / admin` first-run bootstrap account
- Empty databases now require `INITIAL_ADMIN_USERNAME` and `INITIAL_ADMIN_PASSWORD` to create the first admin account
- Non-admin users with `can_manage_users` can no longer create admin accounts, grant granular permissions, or modify existing admin accounts

### Policy object hardening
- Firewall address/service object management routes are now admin-only
- Delegated policy managers remain scoped to policy creation/deletion for their assigned VLANs, but can no longer modify firewall-global objects

### Deployment defaults
- Removed global `NODE_TLS_REJECT_UNAUTHORIZED=0`
- Frontend bind address now defaults to `127.0.0.1` in Compose so the app does not bypass the reverse proxy by default
- `COOKIE_SECURE` now defaults to `true` in Compose for TLS-terminated deployments
- Proxmox TLS verification is now configurable per host instead of hardcoded off globally

## 2026-03-10 — VLAN-scoped access for non-admin policy managers

### VLAN scoping for delegated users
- Non-admin users with `can_manage_policies` (or `can_manage_vlans`, `can_manage_assignments`) now only see VLANs assigned to them via `user_vlans` — admins continue to see all VLANs
- `GET /admin/vlans` filters results through `user_vlans` join for non-admins
- `GET /admin/policies` only returns policies involving the user's assigned VLANs (syncs query joins through `user_vlans`)
- `POST /admin/policies` validates non-admins have both source and destination VLANs assigned before creating a policy
- `DELETE /admin/policies/:policyId` fetches the policy from FortiGate, checks its interfaces against the user's assigned VLAN interfaces, and blocks deletion if no match
- New `getPolicy(policyId)` method on `FortiGateAPI` class for single-policy lookup

### Workflow for delegated policy management
1. Admin assigns VLANs to a user on the "VLAN Access" tab in user management
2. Admin grants `can_manage_policies` permission on the "Permissions" tab
3. User opens Policy Engine — only sees VLAN cards for their assigned VLANs
4. User can create/delete policies only between their own VLANs

### Files modified
- `backend/src/routes/admin.js` — VLAN/policy GET endpoints filter by `user_vlans` for non-admins, policy create/delete validates VLAN access
- `backend/src/fortigate.js` — `getPolicy()` method for single policy fetch

---

## 2026-03-10 — Granular permissions system

### Per-feature permission flags
- Replaced the binary admin/user model with granular permission flags that can be toggled per-user
- `isAdmin` remains as superadmin — bypasses all permission checks and has full access
- New permission columns on users table:
  - `can_manage_hosts` — PVE host CRUD
  - `can_manage_firewalls` — Firewall CRUD, switch discovery
  - `can_manage_vlans` — VLAN CRUD, firewall sync/deprovision
  - `can_manage_policies` — Policy engine, address/service objects
  - `can_manage_templates` — VM template CRUD
  - `can_manage_users` — User CRUD, permission management
  - `can_manage_assignments` — VM/VLAN assignment management
  - `can_view_audit_log` — Read-only audit log access
- Existing flags (`can_provision`, `see_all_vms`) remain unchanged

### Backend permission middleware
- New `requirePermission(...columns)` middleware factory in `backend/src/middleware/auth.js`
- Checks: admin bypasses all, otherwise user must have at least one of the listed permission columns set to 1
- Every admin route now has per-route permission middleware instead of blanket `requireAdmin`
- Cross-feature read access: VLANs/firewalls GET endpoints also allow `can_manage_policies` and `can_manage_assignments` users (needed by policies and assignments pages)
- New endpoint `PUT /admin/users/:id/permission` — toggle any granular permission flag

### Frontend permission-aware UI
- `/auth/me` now returns `permissions` object with all 8 flags
- `AdminRoute` component allows access if user has any management permission (not just isAdmin)
- `AdminIndexRedirect` sends users to the first admin page they have access to
- Sidebar navigation shows only sections/links the user has permission for
- Each section (Infrastructure, Networking, Access) only appears if the user has at least one permission in that group

### User management — Permissions tab
- New "Permissions" tab in the ManageUserModal (default tab)
- Visual toggle switches for every permission: VM Access (see all VMs, provision), Admin Features (8 granular permissions), Security (enforce 2FA)
- Admin users show an info banner ("Admins bypass all permission checks")
- User table now shows a "Permissions" column: "Full access" for admins, "N granted" count for users, "None" for users with no permissions
- Permission toggles removed from Account tab (moved to Permissions tab)
- VMs tab shows info banner when "Access all VMs" is enabled (points to Permissions tab)

### Provision routes updated
- Template admin endpoints (`/provision/admin/templates/*`) now use `requirePermission('can_manage_templates')` instead of `requireAdmin`

### Files modified
- `backend/src/db.js` — 8 new permission column migrations
- `backend/src/middleware/auth.js` — `requirePermission()` factory, DB import
- `backend/src/routes/admin.js` — per-route permission middleware on all routes, new `/users/:id/permission` endpoint, users GET returns all permission fields
- `backend/src/routes/auth.js` — `/me` returns permissions object
- `backend/src/routes/provision.js` — template admin routes use `requirePermission`
- `frontend/src/contexts/AuthContext.jsx` — permissions passed through (no code change needed, data flows through)
- `frontend/src/components/Layout.jsx` — permission-aware sidebar rendering
- `frontend/src/App.jsx` — `AdminRoute` allows any permission, `AdminIndexRedirect` component
- `frontend/src/pages/admin/UsersPage.jsx` — Permissions tab, `PermToggle` component, permission count column

---

## 2026-03-10 — Policy Engine, sidebar reorganization, VLAN provisioning fixes

### Policy Engine (visual firewall policy builder)
- New admin page at `/admin/policies` — visual click-to-connect VLAN policy creation
- VLAN cards displayed in a grid; click source, then destination to create a policy
- SVG bezier connection lines between VLAN cards showing active policies with animated "pipe flow" effect — dashes flow along the path to visualize traffic direction
- Service picker modal: ALL, HTTP, HTTPS, SSH, RDP, DNS, PING, ALL_TCP, ALL_UDP
- Bidirectional toggle: creates policies in both directions
- Policies grouped by source interface in bottom panel with inline delete
- Backend endpoints: `GET/POST /admin/policies`, `DELETE /admin/policies/:policyId`
- Policies created on FortiGate with `global-label` grouping for sequence organization

### Address & Service Objects panel
- New tabs in Policy Engine bottom panel: Address Objects, Service Objects
- Lists all firewall address/service objects from FortiGate with inline delete
- Inline create forms for both object types
- Backend endpoints: `GET/POST/DELETE /admin/objects/addresses`, `GET/POST/DELETE /admin/objects/services`

### Admin sidebar reorganization
- Grouped admin navigation into logical sections: Infrastructure, Networking, Access
- Infrastructure: PVE Hosts, Firewalls, Templates
- Networking: VLANs, Policies, Assignments
- Access: Users, Audit Log
- New `NavSection` component for section headers

### Animated connection lines (pipe flow style)
- Policy connection lines now render as multi-layer SVG paths: dim background pipe, outer glow, animated flowing dashes, and a bright inner core
- Dashes animate along the path direction using SVG `<animate>` on `stroke-dashoffset`
- Animation speed scales with line length for consistent visual feel
- Green for accept policies, red for deny policies

---

## 2026-03-10 — FortiGate VLAN provisioning fixes (switch port + address objects)

### Root cause: tagged VLAN traffic not reaching FortiGate
- Discovered that the `PVE02-TRUNK` LAG (ports 41-43) connecting the Proxmox hypervisor to the FortiSwitch had `allowed-vlans "quarantine"` — only the quarantine VLAN was permitted as tagged traffic
- The `allowed-vlans-all` flag does not apply to VLANs assigned to a non-root VDOM (e.g. lab), so even ports with `allowed-vlans-all enable` (ports 49-51) won't automatically pass lab VDOM VLANs
- VMs sending tagged frames (e.g. VLAN 1004) were being dropped at the switch before reaching the FortiGate
- Internet policy path (lab VDOM → VDOM link → root VDOM → WAN with NAT) was confirmed correct — the issue was purely at the switch layer

### Trunk switch port auto-configuration
- VLAN provisioning now adds the new VLAN interface to the configured switch port's `allowed-vlans` list
- VLAN deprovisioning removes it from `allowed-vlans`
- New `removeManagedSwitchPortVlan()` method on `FortiGateAPI` class
- Configurable per-firewall: switch serial + port name stored in `firewalls` table (`trunk_switch_serial`, `trunk_switch_port`)

### Managed switch discovery UI
- New backend endpoint `GET /admin/firewalls/:id/switches` — fetches managed switches and their ports live from the FortiGate
- Firewall edit form now shows dropdown selectors for switch and port instead of free-text inputs
- Switch dropdown shows switch name and serial number
- Port dropdown shows port name, native VLAN, and `[LAG: members]` for trunk aggregates
- Refresh button to re-fetch switch data; falls back to text input for unsaved firewalls

### Address objects in firewall policies
- Provisioning now creates a firewall address object `NET-{network}_24` (e.g. `NET-10.10.4.0_24`) for each VLAN subnet
- The internet policy uses this address object as `srcaddr` instead of `all`, for proper source scoping
- New `getAddressObject()` method for idempotent existence checks
- Deprovisioning deletes the address object after removing referencing policies

### Provisioning step order (updated)
1. VLAN interface at global scope, assigned to lab VDOM, `allowaccess ping` enabled
2. Address object `NET-x.x.x.0_24` in lab VDOM
3. Firewall policy: srcintf=vlan, dstintf=lab-root0, srcaddr=address object
4. Static route in root VDOM
5. DHCP server (optional)
6. Add VLAN to trunk switch port's allowed-vlans
7. Switch-controller VLAN registration in root

### Database schema additions
- `firewalls.trunk_switch_serial` — managed switch name/serial for the hypervisor trunk port
- `firewalls.trunk_switch_port` — port name on the managed switch (e.g. `port49`)

### Interface ping access
- VLAN interfaces now created with `allowaccess: ping` so the gateway IP is pingable from VMs (useful for troubleshooting connectivity)

### Deprovision robustness
- Address object deletion now checks existence first and treats failures as warnings instead of errors
- Handles VLANs provisioned before address objects were added (no address object to delete)

### FortiGate API gotcha: managed-switch field names
- Switch identifier is `switch-id`, not `name` (which is undefined in API responses)
- Port identifier is `port-name`

### Files modified
- `backend/src/fortigate.js` — `getAddressObject()`, `removeManagedSwitchPortVlan()`, address object in provision/deprovision, switch port in provision/deprovision
- `backend/src/routes/admin.js` — `/firewalls/:id/switches` endpoint, trunk fields in firewall CRUD, trunk opts passed to provision/deprovision
- `backend/src/db.js` — `trunk_switch_serial` and `trunk_switch_port` column migrations
- `frontend/src/pages/admin/FirewallsPage.jsx` — switch/port dropdown selectors with live discovery

---

## 2026-03-09 — FortiGate switch-controller discovery

### Switch-controller VLAN registration
- Discovered that FortiLink **automatically creates internal switch-controller VLAN entries** when a VLAN interface is created under the `fortilink` parent interface
- These implicit entries do NOT appear in `GET cmdb/switch-controller/vlan` responses, but the switch controller tracks them internally
- Attempting to create an explicit entry via `POST cmdb/switch-controller/vlan` returns `-15 duplicate switch-vlan interface` for these auto-created entries
- Provisioning step 5 now attempts to create the entry, treats `-15`/`duplicate` as success (confirms FortiLink is already tracking the VLAN), and logs a warning for any other error
- This means no manual switch-controller registration is needed — FortiLink handles it when the interface parent is `fortilink`

### FortiGate API helpers added
- `getSwitchControllerVlans(vdomOverride)` — list all switch-controller VLAN entries
- `getSwitchControllerVlan(name, vdomOverride)` — get a specific entry by name
- `createSwitchControllerVlan(name, vlanId, description, vdomOverride)` — create explicit entry
- `deleteSwitchControllerVlan(name, vdomOverride)` — remove entry

### Files modified
- `backend/src/fortigate.js` — switch-controller VLAN getter/create/delete methods, provisioning step 5 handles duplicate gracefully

---

## 2026-03-09 — FortiGate Guide v2, VNC Fix

### FortiGate provisioning rewrite (updated guide)
- **Interface creation** now uses `scope=global` (`?global=1` API parameter) with `vdom` set in body to assign to lab VDOM
- Interface `role` changed from `'lan'` to `'undefined'` per FortiGate guide
- Removed `allowaccess: 'ping'` and `device-identification: 'enable'` from interface creation
- **Removed address object** (`NET-x.x.x.x_24`) from provisioning — not in updated guide
- **Removed switch-controller/vlan** entries from provisioning — replaced by managed-switch approach
- **Interface deletion** now also uses global scope for consistency
- Deprovision updated to match: no more address object or switch-controller/vlan cleanup
- Reordered provisioning steps: interface → policy → static route → DHCP (optional)

### FortiGate managed-switch support (new)
- Added `getManagedSwitches(vdomOverride)` — list all managed FortiSwitches in root VDOM
- Added `getManagedSwitch(serial, vdomOverride)` — get specific switch by serial
- Added `updateManagedSwitchPort(serial, portName, vlanName, trunk, vdomOverride)` — update a port's VLAN config (access or trunk mode, sets `export-to: root`)
- These are helper methods for future per-port VLAN assignment UI; not wired into auto-provisioning since switch/port selection is deployment-specific

### Sequence grouping fix
- Per-VLAN `global-label` on firewall policies (e.g. `"TestNet (vlan1126)"`) creates individual sequence groups in FortiGate GUI
- Each VLAN gets its own group so future VLAN-to-VLAN policies can be placed alongside

### Static route fix
- Fixed `seq-num` property access — FortiGate API returns hyphenated field names (`seq-num`), code was using underscore (`seq_num`)
- Both provision (existing route detection) and deprovision (route deletion) now use `match['seq-num'] || match.seq_num` for compatibility

### VNC blank screen fix
- Added `forceFullRefresh()` — sends a non-incremental `FramebufferUpdateRequest` to the VNC server via noVNC internal API (`_sendFramebufferUpdateRequest`)
- Auto-triggers 500ms after `connect` event to handle cases where the canvas wasn't properly sized when the initial full framebuffer arrived (modal animation, flex layout not settled)
- Added **Refresh** button to both VNC modal and full-page VNC toolbars for manual re-fetch
- Fallback: if internal API unavailable, dispatches resize event on the container element

### Files modified
- `backend/src/fortigate.js` — Full rewrite: global scope for interfaces, removed address object/switch-controller/vlan steps, added managed-switch helpers, fixed seq-num property access
- `frontend/src/components/VNCModal.jsx` — forceFullRefresh on connect + Refresh button
- `frontend/src/pages/VNCPage.jsx` — forceFullRefresh on connect + Refresh button

---

## 2026-03-09 — FortiGate Firewall Integration

### FortiGate firewall management (admin)
- New admin page `/admin/firewalls` to add, edit, and delete FortiGate firewalls
- Card-based layout matching PVE Hosts style with orange accent
- Per-firewall configuration: name, host, port, API key, lab VDOM, parent interface (FortiLink), WAN interface, VLAN ID range, VDOM link interfaces, route gateway, TLS verification
- Live status check showing FortiOS version, serial number, active VDOM, and synced VLAN count
- Firewalls stored in `firewalls` table in SQLite
- Nav link added with shield icon in admin sidebar

### FortiGate VLAN provisioning (6-step)
- Creating a VLAN with a firewall selected auto-provisions it on the FortiGate:
  1. VLAN interface in lab VDOM (parent: FortiLink, IP: gateway of /24 subnet)
  2. Address object `NET-{gateway_ip}_24` (e.g. `NET-10.11.26.1_24`)
  3. Firewall policy: vlan interface → lab VDOM link (`lab-root0`), log all traffic
  4. DHCP server on the VLAN interface with full /24 pool (excludes gateway)
  5. Static route in root VDOM: subnet via `lab-root1` with gateway `10.255.254.2`
  6. Switch-controller VLAN entry (sequence grouping for FortiLink managed switches)
- IP scheme: VLAN tag `1XXX` → `10.XX.XX.0/24` (e.g. VLAN 1126 → 10.11.26.0/24)
- Internet access and DHCP are individually toggleable per sync operation
- All provisioning steps are idempotent (check existence before creating — handles partial failures gracefully)

### VLAN range restriction per firewall
- Each firewall has a configurable VLAN ID range (default 1001–1999)
- Sync is blocked with a clear error if VLAN tag falls outside the allowed range
- VLANs page shows in-range/out-of-range status per firewall in sync modal

### FortiGate VLAN cleanup on delete
- Deleting a VLAN first deprovisions it from all synced firewalls:
  - Queries FortiGate live for all policies and DHCP servers referencing the interface (not just stored IDs)
  - Removes: firewall policies, DHCP server, static route (root VDOM), VLAN interface, address object, switch-controller VLAN entry
- VLAN is removed from the database regardless of cleanup outcome
- Partial failures are surfaced with details so admins know what may remain on the firewall

### VLANs page enhancements
- Table now shows Subnet column (e.g. 10.11.26.0/24) and Firewall sync status column
- Subnet preview shown live in create/edit form based on VLAN tag input
- Firewall sync checkboxes in create form with in-range validation and internet/DHCP toggles
- SyncModal for managing per-firewall sync state on existing VLANs
- Sync errors surfaced in the UI (modal stays open on failure, shows FortiGate error message)
- Delete confirmation lists firewall names that will be cleaned up

### Audit log action filter fix
- Backend `GET /admin/audit-log` now correctly filters by the `action` query parameter
- Both the count query and the rows query use the `WHERE action = ?` clause when filtering
- Frontend action filter dropdown updated with new firewall audit actions

### New audit log action types
- `admin_create_firewall` — firewall added
- `admin_update_firewall` — firewall edited
- `admin_delete_firewall` — firewall removed
- `admin_sync_vlan_firewall` — VLAN provisioned on firewall
- `admin_unsync_vlan_firewall` — VLAN deprovisioned from firewall
- `admin_delete_vlan` — VLAN deleted (with firewall cleanup details)

### Database schema additions
- `firewalls` table: id, name, type, host, port, api_key, vdom, parent_interface, wan_interface, vlan_range_start, vlan_range_end, lab_vdom_link, root_vdom, root_vdom_link, route_gateway, verify_tls, created_at
- `firewall_vlan_sync` table: id, firewall_id, vlan_id, interface_name, policy_ids (JSON array), dhcp_server_id, synced_at
- All schema additions use try/catch migration pattern (safe on existing databases)

### Implementation notes

**Cross-VDOM API calls:**
- FortiGate requires `vdom` field in the POST/PUT body for interface creation (not just query string)
- Static routes are created in the root VDOM using `vdomOverride` parameter on API requests
- VDOM link interfaces (`lab-root0` in lab, `lab-root1` in root) bridge inter-VDOM routing

**Idempotent provisioning:**
- `getInterface()` checked before creating VLAN interface — skips if exists
- `getPolicies()` checked before creating firewall policy — skips if srcintf already has a policy
- `getDhcpServers()` checked before creating DHCP server — skips if interface already has one
- Handles partial provision failures from previous attempts cleanly

**Live-query deprovision:**
- Rather than relying only on stored policy/DHCP IDs, cleanup queries FortiGate for ALL policies and DHCP servers referencing the interface name
- Prevents "entry is used by other entries" errors when stored IDs are stale or incomplete

### Files added
- `backend/src/fortigate.js` — FortiGate REST API wrapper: `FortiGateAPI` class, `provisionVlan()`, `deprovisionVlan()`, `createClient()`, `vlanTagToSubnet()`

### Files modified
- `backend/src/db.js` — `firewalls` and `firewall_vlan_sync` tables + migration columns
- `backend/src/routes/admin.js` — Firewall CRUD routes, VLAN sync routes, subnet preview route, enhanced VLAN delete, audit-log action filter fix
- `frontend/src/pages/admin/FirewallsPage.jsx` — NEW: firewall management UI
- `frontend/src/pages/admin/VLANsPage.jsx` — Subnet column, sync controls, SyncModal, enhanced delete confirm
- `frontend/src/pages/admin/AuditLogPage.jsx` — Added firewall action types to filter dropdown
- `frontend/src/App.jsx` — Added `/admin/firewalls` route
- `frontend/src/components/Layout.jsx` — Added Firewalls nav link

---

## 2026-03-07 — Major Feature Update: LXC, Snapshots, Audit Log, Dashboard Overhaul

### LXC container support
- `getAllVMs()` now returns both qemu VMs and LXC containers from Proxmox
- All VM routes (status, actions, config, VNC, RRD) try qemu first, fall back to LXC automatically
- New backend functions: `getLXCStatus`, `lxcAction`, `getLXCConfig`, `updateLXCConfig`, `getLXCRRD`, `getLXCVNCTicket`
- VMCard shows "LXC" badge for containers, offline text says "Container is offline"
- Dashboard type filter: All / VM / LXC

### VM snapshots
- Browse, create, rollback, and delete snapshots from the VM detail page
- New SnapshotsSection component on VMPage with create form (name, description, include RAM state)
- Inline rollback confirmation before executing
- Backend: `getSnapshots`, `createSnapshot`, `deleteSnapshot`, `rollbackSnapshot` in proxmox.js
- Routes: `GET/POST /:node/:vmid/snapshots`, `DELETE /:node/:vmid/snapshots/:snapname`, `POST /:node/:vmid/snapshots/:snapname/rollback`
- All snapshot actions are audit-logged

### Audit logging
- New `audit_log` table tracks all significant actions with user, IP, timestamp
- Logged events: login, login_failed, vm_action, backup_create, backup_delete, vm_restore, vlan_change, vm_clone, vm_create, snapshot_create, snapshot_delete, snapshot_rollback, admin_create_user, admin_delete_user, admin_reset_2fa, admin_unlock_user, admin_reset_password
- `backend/src/utils/audit.js` — `logAudit(req, action, target, detail)` helper
- Admin page: `/admin/audit-log` with paginated table, action type filter, color-coded badges
- Captures IP from `X-Forwarded-For` header (works behind Nginx Proxy Manager)

### Dashboard overhaul
- **Search**: filter VMs by name or VMID with live text search
- **Status filter**: pill buttons for All / Running / Stopped
- **Type filter**: pill buttons for All / VM / LXC
- **Sort**: dropdown to sort by Name, VMID, Status, CPU usage, or Memory usage
- **Summary stats bar**: shows average CPU, total RAM usage, and running VM count across all running VMs
- **Bulk actions**: checkbox selection on VM cards, "Select All", bulk Start / Shutdown / Force Stop with confirmation dialog
- **Empty filter state**: "No VMs match your filters" with clear-all button

### Persistent session store
- Replaced Express MemoryStore with `better-sqlite3-session-store`
- Sessions now persist across backend restarts and don't leak memory
- Auto-cleanup of expired sessions every 15 minutes

### Files added
- `backend/src/utils/audit.js` — audit logging helper
- `frontend/src/pages/admin/AuditLogPage.jsx` — admin audit log viewer

### Files modified
- `backend/package.json` — added `better-sqlite3-session-store`
- `backend/src/index.js` — SQLite session store, moved db import to top
- `backend/src/db.js` — audit_log table migration
- `backend/src/proxmox.js` — LXC functions, snapshot functions, getAllVMs includes LXC
- `backend/src/routes/vms.js` — LXC fallbacks on all routes, snapshot CRUD routes, audit logging
- `backend/src/routes/auth.js` — audit log on login/login_failed
- `backend/src/routes/admin.js` — audit log on user management actions, audit-log endpoint
- `backend/src/routes/provision.js` — audit log on clone/create
- `frontend/src/pages/Dashboard.jsx` — search, filter, sort, bulk actions, stats bar
- `frontend/src/components/VMCard.jsx` — selection checkbox, LXC badge
- `frontend/src/pages/VMPage.jsx` — SnapshotsSection component
- `frontend/src/App.jsx` — audit-log route
- `frontend/src/components/Layout.jsx` — audit-log nav link

---

## 2026-03-07 — Security Hardening for Internet Exposure

### Session security
- Removed hardcoded fallback session secret (`'change-me'`) from backend; `SESSION_SECRET` is now required via env
- Generated a strong 256-bit random secret in `.env`
- `COOKIE_SECURE` is now configurable via env; set to `true` for HTTPS (lab.aaris.tech)

### CORS lockdown
- When `ALLOWED_ORIGIN` is set (e.g. `https://lab.aaris.tech`), only that exact origin is allowed
- When unset, the requesting origin is reflected (for local/dev access)
- Previously all origins were accepted by default — any website could make authenticated API calls

### Proxmox credentials cleanup
- Removed hardcoded Proxmox API token and host from `docker-compose.yml`
- Removed env-var seeding logic from `db.js` — PVE hosts are managed entirely via the admin UI
- Credentials now only live in the SQLite database (never in version-controlled files)

### HTTP security headers (nginx)
- `X-Frame-Options: DENY` — prevents clickjacking
- `X-Content-Type-Options: nosniff` — prevents MIME-type sniffing
- `X-XSS-Protection: 1; mode=block`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `server_tokens off` — hides nginx version

### Error message sanitization
- Created `backend/src/utils/sanitize.js` with `sanitizeError()` utility
- All 500 error responses now strip internal IP addresses and Proxmox API paths before reaching the client
- Global Express error handler added in `index.js` as a catch-all
- Applied across `vms.js`, `provision.js`, and `admin.js` routes

### Content-Disposition header injection fix
- Backup download filenames are now sanitized (strips quotes, newlines, backslashes, non-ASCII)
- Prevents HTTP response header injection via crafted Proxmox backup paths

### Password policy
- Minimum password length raised from 4 to 8 characters

### Environment / config
- Created `.env` file with `SESSION_SECRET`, `ALLOWED_ORIGIN`, `COOKIE_SECURE`
- Created `.gitignore` to prevent `.env` from being committed
- `docker-compose.yml` now uses `${SESSION_SECRET:?...}` to fail fast if secret is missing

### Files added
- `.env` — environment secrets (gitignored)
- `.gitignore`
- `backend/src/utils/sanitize.js` — error message sanitizer

### Files modified
- `docker-compose.yml` — removed hardcoded Proxmox creds, added `COOKIE_SECURE` env
- `backend/src/index.js` — strict CORS, removed secret fallback, global error handler, sanitizeError import
- `backend/src/db.js` — removed Proxmox env-var host seeding
- `backend/src/routes/vms.js` — sanitized error responses, sanitized Content-Disposition filename
- `backend/src/routes/provision.js` — sanitized error responses
- `backend/src/routes/admin.js` — sanitized error responses
- `backend/src/routes/auth.js` — minimum password length 4→8
- `frontend/nginx.conf` — security headers, server_tokens off

---

## 2026-03-06 — Backup Management & File-Level Restore

### Backup management on VM detail page
- Added backup section to `VMPage.jsx` with list of all backups across all backup-capable storages
- Create new backups with configurable storage, mode (snapshot/suspend/stop), compression (zstd/lzo/gzip/none), and optional notes
- Delete backups with confirmation dialog

### Full VM restore
- Restore a VM entirely from any backup with a single click
- Confirmation panel with warning, optional target storage selector
- Backend route: `POST /api/vms/:node/:vmid/restore` calls `restoreVMBackup()` in proxmox.js
- Uses Proxmox `POST /nodes/{node}/qemu` with `archive` and `force: 1`

### File-level restore (browse & download)
- Browse backup contents via Proxmox file-restore API
- Navigable file browser: volumes (disk images) -> directories -> files
- Breadcrumb navigation with path stack (not string-based, since Proxmox uses base64-encoded opaque filepath tokens)
- Download individual files or entire folders (folders download as `.tar.zst` archives)
- Backend proxies downloads via Node `https.request` (not `fetch`, which doesn't support custom TLS agents)

### Key implementation details

**Proxmox file-restore API quirks:**
- `GET /nodes/{node}/storage/{storage}/file-restore/list?volume={volid}&filepath={path}` returns entries with:
  - `type`: `'v'` (volume/disk), `'d'` (directory), `'f'` (file)
  - `filepath`: base64-encoded opaque token — must be passed back as-is to navigate deeper
  - `text`: human-readable display name
  - `leaf`: `0` = navigable, `1` = leaf
- Root listing (`filepath=/`) returns disk volumes, not filesystem directories
- Must click into a volume first to see the actual filesystem

**Route patterns for volids with slashes:**
- Proxmox backup volids contain slashes (e.g. `pbs-01:backup/vm/119/2026-03-06T20:10:38Z`)
- Express `/:volid` only captures up to the first slash — use `/*` wildcard and read `req.params[0]` instead
- Frontend must NOT `encodeURIComponent()` the volid in URLs — let the slashes pass through naturally

**Download proxy:**
- Node `fetch()` does not support the `agent` option for TLS — must use `https.request()` with the existing `rejectUnauthorized: false` agent
- Filenames from Proxmox are base64-encoded paths — decode with `Buffer.from(filepath, 'base64').toString('utf-8')` and extract last segment
- Directories are returned as tar archives — append `.tar.zst` to filename when content-type indicates archive and name has no extension

### Files modified
- `backend/src/proxmox.js` — Added `getVMBackups`, `createVMBackup`, `restoreVMBackup`, `deleteVMBackup`, `getBackupStorages`, `listBackupFiles`, `downloadBackupFile`
- `backend/src/routes/vms.js` — Added backup CRUD routes, restore route, file-browse and download routes (all with `/*` wildcard for volid)
- `frontend/src/pages/VMPage.jsx` — Added `BackupsSection` component with create/list/delete/restore/file-browser UI

---

## 2026-03-06 — VM Provisioning System

### Hybrid provisioning (template clone + full create)
- Users with `can_provision` permission can clone from admin-registered templates
- Admins can also create VMs from scratch with full config (CPU, RAM, disk, ISO, network, etc.)
- Provisioned VMs are auto-assigned to the requesting user

### Template management (admin)
- Admin page to register Proxmox VMs as clonable templates
- Auto-discover templates from Proxmox (VMs with `template: 1`)
- Configure defaults: cores, memory, disk size, storage, cloud-init flag
- Node/VM/storage dropdowns fetched live from Proxmox API

### Background task polling
- Clone/create operations return a Proxmox UPID
- `pollAndConfigure()` polls task status every 5 seconds, then applies post-clone config (cores, memory, disk resize)
- Frontend polls provisioning status for live updates

### Database schema additions
- `vm_templates` table — registered templates with defaults
- `provisioned_vms` table — provisioning job tracking
- `can_provision` column on `users` table

### Files added/modified
- `backend/src/routes/provision.js` — NEW: template CRUD, clone/create endpoints, resource listing, task polling
- `backend/src/proxmox.js` — Added `getNextVmid`, `cloneVM`, `createVM`, `resizeVMDisk`, `getStorages`, `getISOImages`, `getNetworks`, `getNodes`, `getTaskStatus`
- `backend/src/db.js` — Added `vm_templates`, `provisioned_vms` tables, `can_provision` migration
- `backend/src/index.js` — Mounted `/api/provision` routes
- `frontend/src/pages/ProvisionPage.jsx` — NEW: clone/create UI with live Proxmox resource dropdowns
- `frontend/src/pages/admin/TemplatesPage.jsx` — NEW: template management with auto-discovery
- `frontend/src/pages/admin/UsersPage.jsx` — Added `canProvision` toggle
- `frontend/src/App.jsx` — Added `/provision` and `/admin/templates` routes
- `frontend/src/components/Layout.jsx` — Added nav links for provisioning and templates

---

## 2026-03-06 — UI Polish: Icons, Favicon, Page Titles

### Favicon
- `frontend/public/favicon.svg` — Blue rounded square with monitor icon
- `frontend/index.html` — Added favicon link, meta description, theme-color

### Dynamic page titles
- `frontend/src/hooks/useDocumentTitle.js` — Custom hook: `useDocumentTitle('Page Name')` sets `<title>` to "Page Name - VM Manager"
- Applied to all pages: Dashboard, Login, Account, SSH Keys, VM detail, VNC, and all admin pages

---

## Architecture Reference

### Project structure
```
Proxmox-frontend/
  docker-compose.yml
  backend/
    src/
      index.js          — Express server + WebSocket VNC proxy
      db.js             — SQLite schema + migrations
      proxmox.js        — All Proxmox API wrappers
      middleware/auth.js — Session auth middleware
      routes/
        auth.js         — Login/logout/me
        vms.js          — VM status, actions, VNC, VLAN, backups
        admin.js        — User/VLAN/host/firewall management, audit log
        provision.js    — Template clone + full VM creation
        ssh.js          — SSH config + key management
      fortigate.js      — FortiGate REST API wrapper + VLAN provisioning
  frontend/
    src/
      api.js            — Axios instance
      App.jsx           — React Router setup
      components/
        Layout.jsx      — Sidebar nav
        VNCModal.jsx    — Embedded noVNC
        VLANModal.jsx   — VLAN tag editor
        SSHModal.jsx    — Web SSH terminal
        StatusBadge.jsx — VM status pill
      pages/
        Dashboard.jsx   — VM list
        VMPage.jsx      — VM detail + backups + file restore
        VNCPage.jsx     — Full-screen VNC
        ProvisionPage.jsx — Clone/create VMs
        LoginPage.jsx
        AccountPage.jsx
        SSHKeysPage.jsx
        admin/
          UsersPage.jsx
          VLANsPage.jsx
          AssignmentsPage.jsx
          PVEHostsPage.jsx
          TemplatesPage.jsx
          FirewallsPage.jsx
          AuditLogPage.jsx
      hooks/
        useAuth.js
        useDocumentTitle.js
```

### Proxmox API patterns
- All API calls go through `makeRequest()` in proxmox.js which handles auth headers and TLS
- Multi-host support: `hostForNode(nodeName)` finds which PVE host owns a node
- `makeRequest` does NOT send body on DELETE requests (`if (body && method !== 'DELETE')`)
- Download proxy uses `https.request()` not `fetch()` for TLS agent support
- Express routes use `/*` wildcard for Proxmox volids that contain slashes
