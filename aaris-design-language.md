# AARIS design language

How Homelabrrr looks and speaks. The VM page is the reference: when this document and a page disagree, compare the page with `pages/VMPage.jsx` and `pages/vm/*` first.

**In one sentence:** a calm, dark instrument panel where the text does the work, lines give structure, and orange marks the one thing to do.

Values live in `aaris-tokens.css` and nowhere else. `frontend/tailwind.config.js` maps the class names onto them. Shared parts live in `frontend/src/components/`. If a page needs something that is not there, add it there and describe it here.

## 1. Principles

1. **Text first.** Sentence case everywhere. Names are written as they are: `api-01` is never `API-01`, because Linux names are case-sensitive.
2. **Lines, not boxes in boxes.** One level of panel on the page. Inside it, rows with a line between them. No shadow, except under something that floats.
3. **One primary action per view.** It is the only filled orange. Everything else is outlined.
4. **Typewriter text is for data.** Addresses, IDs, sizes, versions, commands, keys. Never for labels, menus or buttons.
5. **Square.** No rounded corners. Only a spinner and a switch's knob are round.
6. **Say it once.** A title, one short explanation if it is needed, then the thing itself.

## 2. Colours

| Token | Value | For |
| --- | --- | --- |
| `--bg` | `#0e1014` | the page, the terminal |
| `--surface` | `#15181e` | panels, the menu, dialogs |
| `--raised` | `#1c2027` | fields, menus that float, a selected row |
| `--hover` | `#242a33` | the row or button under the pointer |
| `--line` | `#2b313b` | borders of panels, lines between rows |
| `--line-strong` | `#434b58` | borders of things you can press or type in |
| `--ink` | `#e9ecef` | titles, values, what people came for |
| `--ink-2` | `#a9b0bb` | explanations, labels, the menu |
| `--ink-3` | `#8b939f` | times, counts, placeholders; the darkest text there is |
| `--accent` | `#ff5a1f` | the primary button, focus, the selected tab |
| `--accent-text` | `#ff8a55` | links and orange text on dark |
| `--ok` `--warning` `--danger` | `#3fd97f` `#ffb224` `#e5484d` | states, and nothing else |
| `--danger-text` | `#f2777b` | red text; the plain red is too dark to read on raised surfaces |

- Every text colour reaches a contrast of 4.5 on `--bg`, `--surface`, `--raised` and `--hover`. A test checks it.
- Text on a filled orange, green or amber button is `--bg`, never white.
- Orange is for what you can do. Numbers, bars and icons that only inform are `--ink-2`; a bar turns amber at 75% and red at 90%.
- Green means it runs, amber means look at this, red means broken or about to destroy something. A VM that is switched off is grey: nothing is wrong with it.
- A state is never told by colour alone. There is always a word next to it.

## 3. Type

Archivo for everything people read, IBM Plex Mono for data. Both are served by the portal itself.

| Role | Size | Weight | Colour |
| --- | --- | --- | --- |
| Page title (`h1`) | 20 px | 700 | ink |
| Section title (`h2`) | 15 px | 600 | ink |
| Panel title (`h3`) | 14 px | 500 | ink |
| Body, rows, buttons, tabs, menu | 14 px (13 px in tables and small buttons) | 400 or 500 | ink or ink-2 |
| Explanations, labels, hints | 12 px | 400 | ink-2 |
| Big value in a tile | 20 px mono | 600 | ink |

Nothing is smaller than 12 px. No capitals by style, no letter spacing.

## 4. Space and width

Steps of 4: 4, 8, 12, 16, 24, 32. Panels have 16 px inside, rows 12 px above and below, sections 24 px between them.

Every page is `<Page>`: a header with the title, one line of explanation and the actions on the right, then the content. It comes in three widths and always starts at the same left edge.

| Width | For |
| --- | --- |
| `form` (48 rem) | one form or a settings page |
| `page` (76 rem) | everything else |
| `wide` (no limit) | maps and terminals |

## 5. Parts

All in `frontend/src/components/`, each explained at the top of its file. Do not write their classes by hand: `src/designRules.test.js` looks for raw buttons, fields and tables, capitals by style, tiny text, rounded corners, other colours and dates written another way.

- **Page** (`Page.jsx`) `title`, `about` or `facts`, `status`, `actions`, `tabs`, `back`, `width`, `sticky`. Sets the title of the browser tab. The shell gives the heading the focus when the page opens.
- **Section**, **Panel**, **Rows**, **Row**, **Fact** (`sections.jsx`): a titled part of a page; a bordered surface; settings and choices with the control on the right; a label and its value.
- **Button** `kind` plain, primary, danger, destroy, quiet; `size` normal or small; `busy`; `to` or `href` makes it a link. **IconButton** always has a `label`. **TextButton** is an action inside a line of text, such as Copy or Show more; it looks like a link. Danger is outlined in red; `destroy` is filled and only for the button in the question.
- **BarButton**, **BarIcon** (`ssh/bar.jsx`): the quiet button in the bar over a terminal, the files or a VM's screen, where every line counts: 28 px high, 44 px on a phone.
- **Field** (`Field.jsx`) `label`, `hint`, `error`, `optional` around one **Input**, **Select** or **Textarea** (`mono` for what the machine reads). **Checkbox** and **Radio** wait for Save; **Switch** takes effect at once. **FileButton** chooses files.
- **Status** (`Status.jsx`): a square light and a word, `tone` ok, busy, warning, danger, off. **StatusBadge** does it for VMs and jobs. **Tag**: a short fact in an outlined box (`LXC`, `2FA`, `template`).
- **Tabs** (`Tabs.jsx`): the parts of a page, with an address of their own. **Segmented**: two to four views of the same list, or the days of a week, where several can be on.
- **Table** (`Table.jsx`) `columns`, `rows`, `actions`, `detail`, `sortBy`, `empty`: the first column names the row. On a phone each row becomes a card with the name on top and the actions always there. `scrolls` keeps a long list of values in a box of its own.
- **Stat**, **Meter**: one figure in a tile; how full something is, with its value in words.
- **Steps** (`Steps.jsx`): what a longer job goes through, one line each with its state in a word.
- **Callout** (`Callout.jsx`): something to know before going on. **Empty**: nothing here yet, and how to get the first one. **Loading**: grey shapes of the content. **ErrorCallout**: what happened and what to do. **PrereqCallout**: something is missing first.
- **Modal** `title`, `size`, `actions`, `onSubmit`: on a phone a sheet from the bottom. The buttons stand at the lower right and stay in view, the primary one last.
- **FormDialog** (`FormDialog.jsx`): a Modal with a form, what went wrong, Cancel, and the button named after what it does.
- **Fold** (`Fold.jsx`): a line to press and what unfolds under it, for what most people skip: the numbers behind a chart, rare settings.
- **When** (`When.jsx`): a date, near ones relative with the exact time as a title.

## 6. Behaviour

- **Asking.** Anything that cannot be undone asks in the shared dialog, names the thing, says what is lost, and starts on Cancel. Deleting a VM asks for its name. Things that can be undone do not ask.
- **Answering.** Every action answers within a second: the result itself, or a short message at the lower right. What takes longer shows that it is working and says when it is done, also to a screen reader.
- **Dates.** `utils/dates.js` and nothing else. Near dates are relative ("in 3 days", "5 minutes ago") with the exact time as a title; others are `2 Jan 2027, 13:15` in the person's own time zone.
- **Keyboard.** Everything works without a mouse, the focus is visible, dialogs give it back. Ctrl+K searches.
- **Fingers.** Targets are 44 px. Nothing depends on hovering. The primary action is in reach of a thumb.
- **Motion.** Only to show that something is running. None with `prefers-reduced-motion`.

## 7. Words

Short, plain, specific, about the person's thing. Verbs on buttons: "Create VM", "Delete snapshot". The same word for the same thing everywhere: VM, network, network rule, port forward, snapshot, backup, member, lease. Explain a technical word the first time a beginner meets it. Errors say what happened and what to do next, without blame and without the raw message of another system.

## 8. Before you finish

- Look at it at 390 px and at 1280 px, with a mouse, with fingers and with the keyboard.
- Compare it with the VM page side by side.
- Is there exactly one filled orange thing? Is every name written as it is? Is the smallest text 12 px?
