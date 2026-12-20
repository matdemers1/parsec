# Group C findings: library, stats, dropoffs, admin (people, requests, roles, signup, audit, diagnostics)

Source checked: `web/src/pages/{Library,Stats,Workspace(DropOffs),Admin,Diagnostics,Settings(DropOffLinks),Account(AdminInvite)}.tsx`, `components/{ui,bits,charts,Layout}.tsx`, `index.css`. Greys are neutral in both themes (surface 18/27/35/42 dark, 245/255/240/232 light); I found no slate or blue-grey tint on these screens.

## library
- [S2] [page] (all) The empty state copy "A library is a purchased archive the admin adds on the server" describes how it works on the server, not what to do next. It has no action and no link. It reads the same to an admin, who can't add a library from the UI either. → Say what a library is for ("Browse a purchased model pack, filter by size, add kits to a project"). For admins, link to the setup doc. For everyone else, say "Ask your admin".
- [S2] [page] (all) The page can only be reached by URL or bookmark with 0 libraries: the sidebar "Library" item goes to `/common` when there are none (`workspaceNav`). Once there, `LibraryTabs` hides itself because it has fewer than 2 tabs, so nothing links on to Common prints. → When there are 0 libraries, redirect `/library` to `/common` for people with `printers.manage`. Or always show the "Model libraries · Common prints" tabs to them.
- [S2] [page] (all) `LibraryIndex` shows `<Spinner/>` until data arrives and has no error branch, so a failed `/api/libraries` call shows "Loading…" forever. → Add an error state like Stats has ("Couldn't load libraries: …" with a Retry).
- [S2] [page] (dark, light) The title is a hand-built `<h1>`, not `PageHead`, so it has no subtitle. The page is `max-w-3xl` (768 px), while Drop-offs, Stats and Admin People use the full ~1090 px. The page jumps narrower than its neighbours. → Use `PageHead` and the shared page width (see cross-screen).
- [S3] [page] (all) The library cards use the old aliases `hover:border-ginger/60` and `text-muted` (ginger is now aliased to teal). → Move them to the token names (`hover:border-accent-teal/60`, `text-fg-muted`).

## stats
- [S1] [page] (all) The empty state says "No printers yet. Add one on the Printers page…" when the install has **two printers** (X1 Carbon, H2S). `known` filters out printers that were never watched, then the copy claims none exist. → Split the cases. With no printers: "No printers yet" plus an "Add a printer" button. With printers that were never watched: "X1 Carbon and H2S aren't being watched yet. Stats start once a printer's live status is set up", with a button to that printer's connection settings.
- [S2] [page] (all) The loading, error and empty returns skip `PrintersTabs` and `PageHead`. In the screenshot the page has no title and no Printers · Stats switch, so the only way back is the sidebar, and the sidebar highlights "Printers" while the page says nothing about Stats. → Always render `PrintersTabs` and `PageHead title="Stats"`, and put the empty, error or loading block under them.
- [S2] [page] (all) With data, the top of the page stacks three different tab-like controls: `PrintersTabs` (pill nav), two `Segmented` filters in the PageHead, and an underline tablist (Overview/Prints/Timing…). They look like peers but do different jobs. → Keep the underline tablist for the sections. Turn the printer filter into a `<select>` or a dropdown chip once there are more than 3 printers, so the eye reads one nav level and one filter row.
- [S2] [page] (phone) The printer `Segmented` (`whitespace-nowrap`, no overflow wrapper) grows one button per printer. With 4 or more printers it is wider than 390 px and pushes the page sideways. → Use a dropdown on small screens, or `overflow-x-auto` with a fade.
- [S2] [shared:charts SERIES] (all) `SERIES` has only 3 colours (`--series-1..3`), and `colourOf` cycles `i % 3`. Printers 1 and 4 get the same colour in every chart and legend, and the hosted Farm plan allows 10 live printers. → Extend to 6–8 categorical tokens, defined for dark and light. Past that, fall back to "Top N + Other".
- [S2] [page] (all) The `JobDrawer` has `role="dialog"` but no `aria-modal`, no Escape-to-close and no focus move or trap, and its "Close" button is a small ghost button. → Use the same drawer/dialog primitive as everywhere else, with Esc, focus trap, focus return and `aria-labelledby` on the h2.
- [S3] [shared:charts] (all) Axis and legend text is `text-[10px]`, below the 12 px floor used everywhere else. On phone, labels such as week dates become hard to read. → Use 11–12 px minimum and fewer ticks on narrow widths.
- [S3] [page] (all) Money is hard-coded as `$` (`money()`, "$/kWh") even though the electricity rate is a user setting. → Format with `Intl.NumberFormat` and a currency setting next to the rate.

## dropoffs
- [S2] [page] (all) "Light freighter chandelier" is in the sidebar under "Your projects" but is missing from Drop-offs (`p.kind !== "falcon"` filters it out), with no explanation. → List it greyed with "This kind of project doesn't take drop-offs", or add a footnote listing the projects left out.
- [S2] [page] (all) The muted "private" / "public" label at the right of each card header means the project's public progress page, but here it reads as "this drop-off link is private". → Drop it, or say "Progress page: off/on" and link to the setting.
- [S2] [shared:DropOffLinks in Settings.tsx] (all) The name field only has a placeholder ("Who it's for, e.g. Dad"), with no `<label>` or `aria-label`. → Add a visually hidden label: "Name for the new link".
- [S2] [page + shared:DropOffLinks] (all) There's no error state: `projects.error` or a failed `share-links` call leaves a `Spinner` up forever. Each card also mounts its own `py-16` "Loading…", so the page jumps as cards load. → Add an error branch, and use a compact inline loader inside cards.
- [S3] [shared:.btn-primary disabled] (dark) The disabled "Make link" (empty name) is teal at 50% opacity with dark text. On #1b1b1b it still reads as an active, slightly dim button, and its text contrast is about 2.5:1. Light shows a pale teal with white text. → Give disabled buttons a neutral style (`bg-surface-control text-fg-muted`), or keep the button enabled and validate on submit with an inline message.
- [S3] [shared:DropOffLinks] (light) The form strip (`bg-bg2` = 240) holds an input that is also `surface-sunken` 240, so the input is only outlined by a 228 border on 240. That is very low contrast in light. → Put the form on `surface-raised`, or give inputs inside sunken areas a raised background.
- [S3] [page] (phone) The PageHead sub is 3 sentences, which takes 5 lines on phone before the first card. → Cut it to one line ("Links that let people without an account send you files to print") and move the detail into a "How it works" disclosure.
- [S3] [shared:DropOffLinks] (all) "Turn off" uses a native `confirm()`. The links still use the old aliases (`text-teal`, `text-bad`, `divide-line`, `bg-bg2`). → Use a shared confirm dialog and the token classes.

## admin-people
- [S2] [page] (phone) Row layout: the search field is squeezed to about 110 px with its placeholder cut ("Find some"). "Invite a Maker" wraps onto its own right-aligned line. In each row, the Activity button floats right between the role select and the printer chips, which then indent under an empty avatar column. → On small screens, put the search on its own full-width line with the filter segmented beside or under it and Invite as an icon button. Use a card layout per person: name/status, then a role + actions row, then chips with no `pl-12`.
- [S2] [page] (all) Naming collision: the column header says "Activity" (last seen and counts), the button says "Activity" (opens the audit log) and the link says "Their events" (opens Diagnostics). Three similar words for three different things. → Column "Last seen". Button "Audit log". Link "Diagnostics", or put both in the "More" menu.
- [S2] [page] (all) "Invite a Maker" is the only invite. Admins can't pick a role or expiry, there's no list of open invites, and an invite can't be revoked (the link is shown once: "works once, for 14 days"). → "Invite someone" with role + expiry, plus an "Open invites" list with Copy/Revoke (and audit entries for both).
- [S2] [page] (all) The admin's own 2FA state is shown as muted lowercase "no 2FA" in the meta line. For an admin account that is a security risk and should stand out. → Show a warn `Pill` "No 2FA" on any admin without it, and a filter "Without 2FA".
- [S2] [page] (all) Role changes, disabling, plan changes, unlinking Bambu and the Farm printer limit all use native `confirm()`, `prompt()` and `alert()`. These are unstyled, ignore the theme, can't show detail, and `prompt()` for a number is error-prone. → Use a shared `ConfirmDialog` (title, consequences, a danger-styled primary) and a small inline number field for the printer limit.
- [S3] [page] (dark) The own-row role select is `disabled` (with the tooltip "Another admin has to change your role"), but `.input` has no disabled style, so in dark it looks editable. → Give `.input:disabled` reduced opacity and `cursor-not-allowed`, and show a small lock icon or "(you)" helper text.
- [S3] [page] (all) "Their events" is muted text with no underline until hover, so it doesn't read as a link. The printer chips look clickable but aren't. → Style links as links, or make the chips go to the printer.
- [S3] [page] (all) The column header row only appears at `xl`. Below that, nothing labels the Role/Activity cells. → OK on phone, but at md–lg add a small inline label, or show the header from `lg`.

## admin-requests
- [S3] [page] (all) The empty state "Anyone can ask at `/signup`. You'll get a push here and on the channels set up under Settings → Alerts." has neither `/signup` nor "Settings → Alerts" as a link, and "a push here" is vague. → Make "/signup" a copyable full URL, link "Settings → Alerts", and add "Invite someone instead" as a button.
- [S3] [page] (all) The empty card is `max-w-2xl` while the tab above it and the People tab are wider. See the cross-screen note on widths.
- Good: when requests exist, each card has the requester's note, a "Let in as" select with the role's blurb and Decline/Approve. That works well. Decline still uses `confirm()`.

## admin-roles
- [S2] [page] (phone) The matrix is `min-w-[560px]` inside `overflow-x-auto`. At 390 px only "What they can do" and the **Admin** column are visible. Maker, Member and Viewer are off-screen with no scroll cue, so it looks as if only Admin exists. → On phone, switch to one card per role (name, count, a list of what it can do), or add a sticky first column plus an edge fade.
- [S2] [page] (all) For screen readers the check icons carry no text, and the "–" is a `<span aria-label="no">` with no role, so the label is ignored. A screen reader announces an empty grid. → Put `<span className="sr-only">Yes</span>` / `No` in each cell, and `scope="col"` / `scope="row"` on the headers.
- [S3] [page] (all) The people counts under each role count only active accounts. Pending and disabled accounts are hidden, so the counts don't match the People list under "All". → Say "1 active", or count everyone.
- [S3] [page] (all) The "Roles are fixed" note is true today but closes off the RBAC roadmap. See "what's missing".

## admin-signup
- [S2] [page] (all) The "Human check (Cloudflare Turnstile)" tile is a green square with a check, which looks exactly like a ticked checkbox, but you can't click it. When Turnstile isn't set up the copy lists `TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY`. That is operator text with no next step. → Show status as a `Pill` ("On" / "Not set up"), not a checkbox-like tile. When it's off, link to setup docs or offer a field for the keys.
- [S2] [page] (all) Clicking a mode card saves instantly ("Saved" toast), including switching to "Anyone, then you approve", which opens the instance to the public, with no confirmation. → Confirm when opening sign-ups, or add an explicit Save for this section.
- [S3] [page] (dark, light) The two radio cards align differently: the selected one is top-aligned with a two-line sub, while "Invite links only" is vertically centred because a `<button>` centres its content. → Add `flex flex-col justify-start` to both.
- [S3] [page] (all) The sign-up URL (`localhost:5283/signup`) is plain text inside the description. → Show it as a copyable field with an Open link.
- [S3] [page] (all) The radio cards are buttons with `role="radio"` but have no arrow-key navigation or roving tabindex. → Use real `<input type="radio">` elements styled as cards.
- [S3] [page] (phone) "unless you pick another when approving." wraps under the select as an orphan line. → Put it on its own helper-text line under the label on all sizes.

## admin-audit
- [S1] [page] (all) There is no error branch: if `/api/admin/audit` fails, `!q.isLoading && entries.length === 0` shows "Nothing recorded yet." An audit log that says "nothing happened" when it actually failed to load is misleading. → Add an `isError` state ("Couldn't load the audit log: …" with Retry).
- [S2] [page] (all) The server writes actions the UI doesn't describe, so they show as raw keys: `user.reset_link_made`, `user.password_reset`, `relay.pairing`, `relay.removed`, `printer.relay_saved`, `printer.relay_removed`, `printer.nozzle`. → Add `describe` cases. Make the fallback a human label from a map, and add a CI test that every server action has one.
- [S2] [page] (all) There are no filters (actor, action type, target, date range), no search and no export. The only filter is `?user=` reached from People. Times are relative only ("3 h ago"), with the absolute time in a hover `title`, which you can't see on touch. → Add a filter bar (Who / What / When), an absolute timestamp column with time zone, and CSV/JSON export.
- [S2] [page] (all) Entries name printers by ID ("removed printer #12", "saved LAN settings for printer #3"). After deletion that's all that's left. → Store and show the printer name at the time of the event.
- [S3] [page] (all) The empty state "Nothing recorded yet." doesn't say what will be recorded. → "Role changes, sign-ups, account and printer changes show up here."
- [S3] [page] (all) This empty state is left-aligned `p` text inside a card. Library and Stats centre theirs with `Empty`, and Requests uses a card with a heading. → Use one empty-state component (see cross-screen).

## admin-diagnostics
- [S1] [shared:Panel (ui.tsx)] (phone) In the "Printer connections" header, the title and the right-hand note overlap: the h2 is `min-w-0 flex-1`, so it shrinks below its words, and "From the change log; uptime counts only while Parsec watched it" is drawn on top of "Printer connections". The same will happen to any Panel with a long `right`. → In `Panel`, use `flex-wrap`, make the h2 `shrink-0` (or give it a min width), let `right` wrap to its own line under `sm`, and hide long notes on phone or move them into a tooltip.
- [S2] [page] (all) The Events filters are given `className="input w-auto"`, but `.input`'s `w-full` wins, so the 3 selects and the Problem ID field stack as four full-width rows on desktop (screenshot: 1050 px wide selects). Other pages use `!w-auto`. → Use `!w-auto` (or a `.input-inline` variant) to get one filter row. The selects also render at 16 px against 14 px elsewhere: add `text-sm`.
- [S2] [page] (all) No section has an error state. Figures stay at "…" forever. A failed health call shows "No printers yet." (wrong, since 2 exist). Reports shows "Nothing open." and Events shows "Nothing matches." → Handle `isError` in each Panel with a one-line error and Retry.
- [S2] [page] (phone) The Connections table is `min-w-[640px]`, so on phone only Printer, Connection and "Up, 24 h" show. "Up, 7 d", Drops, Errors and Last report are cut off with no scroll cue. → On phone, one row per printer with a 2×3 grid of figures, or a sticky first column plus a fade.
- [S3] [page] (all) The Storage panel shows raw Postgres internals (`printer_samples`, `diag_events`, `WAL (pg_wal)`). That's fine for an operator, but WAL at 224 MB next to an 11.1 MB database has no explanation. Raw archive rows say "Printer 3", not the name. "Nothing archived yet." floats in the middle of the right half because the grid stretches the table. → Add friendly names with the table name as secondary mono text, a short note on WAL, printer names, and `align-top` on the archive table.
- [S3] [page] (all) The summary figures are a local `Figure` component (px-4 py-3) that duplicates `bits.Stat` (p-4) and sits in a `sm:max-w-xl` strip that doesn't line up with the full-width panels below. → Reuse `Stat`, and either use the full width or match the panel grid.
- [S3] [page] (all) "Last report" cells are `text-xs`, top-aligned and right-aligned, while the numbers are `text-sm`, so the row baselines don't match. → Use `align-middle` or the same size.
- [S3] [page] (all) The Connections header copy "From the change log; uptime counts only while Parsec watched it" reads like an internal note. → Use "Uptime counts only time Parsec was watching", or move it into a header tooltip.

## Cross-screen patterns
- [S2] [shared:page width] Content width changes from page to page and from admin tab to admin tab. Library is `max-w-3xl`. Admin tabs: Requests and Sign-up are `max-w-2xl` (968 px edge), Roles and Audit are `max-w-4xl` (1192 px), People and Diagnostics are full width (1384 px). Drop-offs and Stats are full width. On every admin tab switch the content's right edge jumps. → Pick 2 widths, "reading" (≈ 768 px) and "data" (full), and set them per page in the layout, not per tab. All admin tabs should use one width.
- [S2] [shared:tabs] There are three tab styles for the same job. `SectionTabs` (pill `<nav>` with NavLinks) is used for Printers·Stats and Library. `Segmented` (`role="radiogroup"`) is used for the **Admin sections**, which is wrong semantics for navigation; screen readers announce "radio button". Stats uses an underline `role="tablist"`. On phone the Admin segmented clips "Diagnostics" (only a "D" sliver shows) with no scroll cue. → Use one `SectionTabs`/underline-tab component built from links. Keep `Segmented` for filters only. Make it scroll with edge fades on phone, or collapse to a `<select>`.
- [S2] [shared:empty states] There are four empty-state styles. `bits.Empty` is a centred muted card (Library, Stats). Admin and Diagnostics use left-aligned `p` inside a card. Requests uses a card with a bold heading and body. The "You don't own a project" message is centred. Most have no action. → One `EmptyState` component: title, one sentence, optional primary action, left-aligned inside panels and centred for whole pages.
- [S2] [shared:loading/error] `Spinner` is a `py-16` "Loading…" text block, used both for whole pages and inside small panels and cards (Diagnostics, Drop-offs cards), which makes layouts jump. Error states are missing on Library index, Drop-offs, Audit and every Diagnostics panel, and in most of them a failure looks like "empty". → `Spinner` gets a `size="sm"` inline variant or skeleton rows. Add a shared `QueryState` wrapper that renders loading, error (with Retry) or empty consistently.
- [S2] [shared:native dialogs] Native `confirm()`/`alert()`/`prompt()` are used for destructive or important actions across Admin People, Requests, Drop-offs and the plan change. They ignore dark and light themes and can't format consequences. → One themed `ConfirmDialog` (and a `PromptDialog`), with focus trap and Esc.
- [S2] [shared:Panel header] The `Panel` title row doesn't wrap (see Diagnostics S1). Any Panel with a `right` slot is at risk on phone (Stats panels use it too: "N of M days printing").
- [S2] [shared:wide tables on phone] Roles, Diagnostics Connections and the Stats tables all rely on `overflow-x-auto` with a `min-w`. Nothing shows that the table scrolls, and the key columns end up off-screen. → Pick one pattern: a sticky first column plus a right-edge fade, or stacked rows under `sm`.
- [S3] [shared:token migration] `bits.tsx`, `DropOffLinks`, `AdminInvite` and the Library cards still use the old aliases (`text-muted`, `text-teal`, `bg-bg2`, `divide-line`, `hover:border-ginger`). They map correctly, so nothing is broken visually, but "ginger" now means teal. → Finish the move to `fg-*`/`surface-*`/`accent-*` names so future theme edits don't miss them.
- [S3] [shared:.input / .btn disabled + focus] `.input` has no `:disabled` style. `.btn` disabled is just `opacity-50`, which leaves a teal primary looking live in dark. `.input` focus is a border colour change only (`focus:outline-none`), which is weak for keyboard users. → Add disabled tokens, and a `focus-visible:ring-2 ring-accent-teal/50` across inputs, buttons and segmented items.
- [S3] [shared:Layout] Admin is not in the sidebar. It is only in the avatar menu and the ⌘K palette, and while on `/admin` no sidebar item is highlighted. → Add an "Admin" item (with the pending-requests count) at the bottom of the sidebar for admins.
- [S3] [shared:PageHead] Placement of section tabs relative to the title isn't consistent. On Stats, `PrintersTabs` comes before the title. On Library, `LibraryTabs` comes before the title. On Admin the section tabs come after the title and subtitle. → Use one order: title, subtitle, section tabs, filters.

## Admin: what's missing for enterprise use
- **Information architecture.** Six tabs already fill the segmented bar and overflow on phone. Security, Sessions, Tokens, Integrations and Instance settings are coming. → Switch Admin to a left sub-nav (desktop) or a list page (phone), grouped as **People** (People, Requests, Invites), **Access** (Roles, Security), **Activity** (Audit log, Diagnostics) and **Instance** (Sign-up, Integrations, About and updates). Each page keeps its own URL (already true).
- **Audit log.**
  - Filters: actor, action category, target, date range. Free-text search. Absolute timestamps with time zone. CSV/JSON export. A stated retention period, plus a setting for it. IP *and* user agent on each entry.
  - Missing events: sign-in success and failure, lockouts, sign-out, 2FA disabled or reset, API token created, used for the first time and revoked, MCP connections, invite created and revoked, project create, delete, archive and transfer, project member removed, drop-off link made and turned off, admin viewing a person's diagnostics, settings changes beyond sign-up.
  - It should be append-only (no UI delete), ideally with forwarding to syslog or a webhook. Every action key needs a human description (see the raw-key finding).
- **RBAC.**
  - Roles are fixed and `admin.audit` also gates Diagnostics, so there's no read-only "Auditor" or "Support" role. Ideally allow custom roles built from the permission list. At minimum add Auditor (audit and diagnostics, read only) and Support (diagnostics, reset links, no role changes).
  - Group permissions by area (Accounts, Projects, Printers, Integrations).
  - Add a per-person "effective access" view (site role plus each project role plus shared printers).
  - Guard against removing or disabling the last admin, with a visible message.
  - Require a reason or confirmation for privilege escalation.
- **Security settings** (there is no page for these yet):
  - Require 2FA for admins or for everyone, with a grace period.
  - Session lifetime and idle timeout.
  - An active-sessions list per user (device, IP, last seen) with revoke-one, not only "Sign out everywhere".
  - Password policy.
  - An org-wide API token inventory with owner, scope, created and last-used dates, revoke, and a maximum lifetime policy.
  - Allowed email domains for sign-up.
  - Turnstile on/off and its keys.
  - SSO/OIDC configuration (D3 Auth is already shown per user, but there is nowhere to configure or enforce it).
- **People lifecycle.**
  - Invites with role and expiry, plus an open-invites list with revoke.
  - Edit display name.
  - Offboard a person: transfer their projects and printers to someone else, then delete or anonymise the account. Today you can only "turn off".
  - Bulk select (disable, change role).
  - Sort and filter by role, 2FA state and last seen. Export the user list.
- **Notifications.** "Parsec doesn't send email", so invites, reset links and approvals all rely on the admin copying links by hand. An optional SMTP or webhook integration on an Instance page would remove that manual step.
- **Instance health in Diagnostics.**
  - Server components: DB, slicer worker, MQTT/watchers, disk free, backups (last success).
  - Version and update status.
  - A "Download support bundle" button for problem reports.
  - Error states on every panel (see the findings above).

## Worth reusing
- **Roles permission matrix** (Admin → Roles): a plain-language "What they can do" column, a ✓/– grid and people counts per role. Clear and scannable. Reuse it for project roles and printer-share levels (Watch/Use/Control), once the phone layout and screen-reader text are fixed.
- **`RowMenu` / `MenuItem`** (Admin People "More"): each item has a one-line consequence hint, the destructive item is red, and the menu closes on Esc or a click outside. This should become the shared overflow menu.
- **Shown-once secret pattern** (`ResetLink`): read-only mono field, Copy, Done, a warning line with expiry and what happens. Reuse it for API tokens, invite links and relay pairing codes.
- **Request cards** (Admin Requests): the requester's own note in quotes, a role select with a live blurb, Decline (outlined danger) next to Approve (primary). A good approval pattern for any queue.
- **Human-sentence audit entries** (`describe`): "made X a Maker (was Member)" reads far better than raw event rows. Keep the style when adding filters.
- **Problem report detail** (Diagnostics): note, build, browser, failed requests with request IDs, the user's events from the hour before, and a close-out note. Very useful for support. Reuse the `EventList` disclosure rows for any log view.
- **Sign-up radio cards**: a title plus a consequence sentence per option, with a clear selected state in both themes. Good for any either/or setting, once they are real radios.
- **Drop-offs "Make link" auto-copies** and toasts "Link copied". One step fewer for a frequent action.
- **Chart tokens** (`--series-*` and `--seq-*`, defined separately for dark and light) and the charts' hover tooltips. This is the right approach for theme-safe data viz. Only extend the palette.
- **Status `Pill` with dot and tone** reads well in both themes (Active, Not connected, You). It is used consistently across these screens.
