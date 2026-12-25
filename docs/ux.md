# UX principles

> Status: VX-96, the bar every screen of `apps/web` and every component of `packages/ui` is built and reviewed against. The shell, the command palette and the project screens predate it; gaps are listed in [Not yet](#not-yet).

Vectora OS is used all day by developers who also run coding agents. The interface has to be fast to read, fast to drive from the keyboard, and honest about what agents did. The reference for speed and calm is Linear; the reasons and the competitor review live in the product notes in Notion, not here.

Order of precedence when rules disagree: [accessibility](#accessibility) → this document → the `ui-design` skill → taste.

## 1. Keyboard first

- Every action a page offers can be done without a pointer: through a shortcut, or through the [command palette](glossary.md) (`Ctrl K` / `⌘ K`). Opened on an issue or a document, on its page or with its row or card in focus, the palette names it and puts its actions first; `Backspace` in the empty field lets it go. From two letters on it also finds issues and documents, by words of the title or by key, below the commands.
- Shortcuts are matched by physical key (`KeyboardEvent.code`), so they work on any layout, including Cyrillic. They never fire while focus is in a text field, except `Esc` and the palette shortcut.
- A shortcut is discoverable: shown in the tooltip of its button and next to its command in the palette. A button that shows only an icon names itself with `vecTooltip` of `packages/ui`, not with `title`: it also shows on keyboard focus, and `Esc` puts it away (WCAG 1.4.13). `?` opens the list of all shortcuts beside the page, those of the page first, with a search; `Esc` or `?` closes it. A new shortcut goes into that list (`apps/web/src/app/shortcuts/shortcuts.ts`) together with its handler.
- `[` puts the sidebar away and brings it back, as does the button in the top bar; the browser remembers it.
- Sequences follow one pattern: `g` + letter to go somewhere (`g p` — projects, `g i` — issues), a single letter to act on the focused item (`c` — create, `e` — edit, `a` — assign), `n` + letter to create from any page (`n i` — issue, `n d` — document, `n p` — project, `n t` — department; the "+" menu of the sidebar shows them).
- Focus is always visible and never lost: closing a dialog or panel returns focus to the element that opened it.

## 2. Instant response

- A user's change appears at once. The request carries an `Idempotency-Key` created on the client and the record's `expectedVersion` ([Projects](projects.md#changing-data-safely)).
- On a network error the change rolls back visibly, and retrying reuses the same key, so nothing is created twice.
- On `409 VERSION_CONFLICT` nothing is overwritten silently: the user sees that someone else changed the record and chooses — reload theirs, or reapply their change on top of the latest version.
- Nothing blocks the whole page while saving; only the control being saved shows progress.
- Nothing a user wrote is lost silently. An unfinished new issue stays a draft in the browser tab (sessionStorage, never sent anywhere) across pages and reloads, until it is created or discarded; the dialog says when it brings a draft back. A document works the same way: a new one stays a draft until it is created, and a change to an existing one becomes a new version with `Ctrl` / `⌘` + `Enter` or on leaving the page, and is a draft until then. Every sign-in and sign-out clears the drafts.
- Lists and pages load with skeletons in the shape of the content, not with a centred spinner. A request that takes longer than ~10 seconds says so and offers to retry.

## 3. Density and calm

- Show more rows, less chrome: compact rows in lists, secondary data in muted text, no cards inside cards.
- Colour carries meaning (status, priority, danger, agent activity), not decoration. The accent is used for the one primary action per section and for focus.
- One type family (system UI fonts, [VX-74](../apps/web/src/styles.less)), few type levels. Numbers that are compared line up (tabular figures).
- Light and dark themes are equal; neither is an afterthought. Values come only from design tokens in `packages/ui` (VX-97), never from raw hex or pixel values in a page.
- Motion is short (≤ 200 ms), only shows where something came from or went, and stops under `prefers-reduced-motion`.

## 4. Lists, peek and detail

- A list is navigable with arrows and `j` / `k`; `Enter` opens the item; `x` selects it, `Shift` extends the selection, and a bar with bulk actions appears while anything is selected.
- `Space` opens a [peek panel](glossary.md) with the focused item beside the list; `Esc` closes it. The open item is in the URL, so the view can be shared and reloaded.
- Filters and sorting are part of the URL too.
- A list whose order matters is dragged by a handle, and also moved with `Alt` + `↑` / `↓` on a focused row and with "Move up" / "Move down" in the row's menu: dragging and keys alone leave out people who press but cannot drag (WCAG 2.5.7).
- A list to choose from that is longer than ten has a search field, which takes focus when it opens; `↓` goes to the options. Whatever links to an issue or a document finds it by words of its title or by its key.

## The editor

Descriptions and documents are written in one editor (VX-ADR-45). It shows the text formatted and keeps it as Markdown, which agents, search and versions read.

- Markdown typed turns into formatting as you type: `#`…`####` and a space for headings, `-` or `*` for a list, `1.` for numbers, `[]` for a checklist, `>` for a quote, `**bold**`, `*italic*`, `~strike~`, `` `code` ``. Markdown pasted as text is formatted too; raw HTML stays text.
- Keys as in Linear: `Ctrl` / `⌘` + `B`, `I`, `E` (code), `Shift` + `X` (strike), `Shift` + `8` (list), `Shift` + `9` (numbers), `Shift` + `7` (checklist), `Shift` + `\` (code block). `Ctrl` / `⌘` + `K` with text selected links it, otherwise it opens the palette. `Ctrl` / `⌘` + `Enter` ticks a checklist item or leaves a code block, otherwise it saves.
- A bar over the selection formats it; `Alt` + `F10` goes there, arrows move along it, `Esc` goes back. `Tab` leaves the editor outside a list and indents inside one.
- Links lead only to the web, mail or pages of this instance; images are shown as links and never loaded.

## 5. Empty, loading and error states

- An empty state says what belongs here and offers the next step (a button and its shortcut), not just "No data".
- An error says what failed and what the user can do; it never shows a stack trace, an internal id or document content. Codes from the API map to plain sentences.
- A page the user has no access to reads like a page that does not exist (the API answers `404`); the UI does not hint otherwise.

## 6. Humans and agents

- Who did what is always visible: every change shows its author, and an agent is labelled as an agent, with the human it works for.
- An agent never owns work. A task's assignee is a human; an agent is its [delegate](glossary.md) and works on their behalf.
- Work created by an agent (issues, documents, decision proposals) first lands in [triage](glossary.md), where a human accepts, edits or rejects it.
- Content written by agents or taken from indexed documents is rendered as data: Markdown is sanitised, links show their destination, nothing in it can run code or trigger an action.
- An approval button is never shown to an agent principal, and is never pre-focused, so it cannot be hit by accident.

## Accessibility

WCAG 2.2 AA is the floor, not a goal:

- semantic HTML first, ARIA only where HTML has no element for it; every control has an accessible name;
- text contrast ≥ 4.5:1, non-text contrast (borders of fields, focus rings, icons that carry meaning) ≥ 3:1, in both themes;
- colour is never the only cue: status also has an icon or a word;
- pointer targets ≥ 24 × 24 px; content reflows at 320 px width and 200 % zoom;
- live updates (agent activity, saved changes) use a polite live region and do not move focus.

Every screen is checked with the keyboard alone and with axe before review.

## Languages

The interface is in English, Ukrainian and Russian (VX-151). The language is the one picked in the sidebar or on the sign-in screen (kept in the browser), else the browser's, else English; it changes without a reload.

- Texts live in [`packages/i18n`](../packages/i18n/README.md), never in a template or a contract; screens call `t('key')`. Lint fails on a text written in a template (`i18n/no-hardcoded-text`).
- The server answers a refused request with a `code` and a `message` in the language of `Accept-Language`.
- What people write stays as written, the names of a project's statuses included. Logs and everything agents get over MCP are English.

## Checklist for a UI change

- [ ] Every new action has a shortcut or a palette command, shown in the UI.
- [ ] Mutations are optimistic, carry an idempotency key and `expectedVersion`, and handle `409 VERSION_CONFLICT`.
- [ ] Loading uses a skeleton; the empty state offers the next step; errors are plain sentences.
- [ ] Every text is in all three languages and fits at 320 px in the longest one.
- [ ] Only design tokens, no raw colours or sizes.
- [ ] Works in light and dark themes, with the keyboard alone, at 320 px and 200 % zoom.
- [ ] Agent-authored content is rendered as data and labelled with its author.

## Not yet

- Design tokens in `packages/ui` — VX-97; until then pages use Taiga UI variables directly.
- `g` + letter to go somewhere: until then the palette (`Go to …`) does it.
- The list component with `j` / `k` and selection — VX-99; the project list is a plain list.
- Optimistic updates — VX-101; the project page waits for the server and offers a reload on a version conflict.
- Skeletons; the project screens still show a loader.
