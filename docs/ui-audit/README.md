# UI audit, December 2026 (PARSEC-T-33.1)

Every screen of the self-hosted edition (canary 1.15.1, `e4eaae9`), captured in dark and light at 1440 px and in dark at
390 px (phone): 38 screens, 114 screenshots, with made-up demo data (two projects, two unconnected printers, no print
history). Five reviewers each took a group of screens and read the page source to tell a shared problem from a page
problem. The full per-screen findings are in the `screens-*.md` files next to this one. The screenshots aren't kept in
the repository.

**Scale:** 18 S1 (broken or misleading), about 150 S2 (clearly unpolished or inconsistent), about 120 S3 (polish).

**What's already right:**
- Both themes are true neutral grey on every screen. Pixels were sampled, and there's no slate or blue tint anywhere.
  The only off-palette colour is the browser's blue checkbox.
- There were no console errors on any screen.
- Several patterns are good enough to spread to the rest of the app; see "Worth reusing" at the end.

## The fixes that matter most, in order

Each of these is one fix in a shared place that improves many screens. They make up T-33.2.

**Done in 1.17.0**, except 4 (internal text), which is T-33.6. The pieces are listed in `AGENTS.md`; the per-page
findings in `screens-*.md` that these didn't settle are T-33.3.

1. **Loading, error and empty states (every page).**
   - Pages do `if (!q.data) return <Spinner/>` with no error branch. So a failed or 404 request shows "Loading…"
     forever, or worse, looks empty. The Admin audit log says "Nothing recorded yet" when it failed to load, and an
     old plate link spins forever.
   - Empty states come in four styles, and most don't say what to do next.
   - → A shared `QueryState` (loading skeleton, then an error with Retry, then empty) and one `EmptyState` (title, one
     sentence, one action).
   - → A small inline spinner for panels, so layouts don't jump.
2. **Dialogs, confirmations, menus and form controls of our own.**
   - There are 41 native `confirm()`/`alert()`/`prompt()` calls in 16 files, used for deletes, role changes, turning
     accounts off and plan changes. They ignore the theme and can't explain consequences.
   - 9 places build their own modal.
   - Checkboxes are system blue in both themes. Checkbox and switch are mixed for the same kind of setting.
   - "Move to…" is a native select styled as a button.
   - → `Dialog`, `ConfirmDialog`/`PromptDialog` (focus trap, Esc), `Menu` (from Admin's `RowMenu`), `Checkbox`,
     `Switch`.
   - → Prefer Undo toasts over confirms where an action can be undone. The plate actions already do this.
3. **Phone layouts.**
   - The project header is about 1,050 px tall at 390 px wide, so every project tab's content starts below the first
     screen.
   - Tab strips (project, Admin) cut off with no scroll cue, and the active tab is out of view.
   - Wide tables (Projects at 840 px, Schedule, Roles, Diagnostics, Stats) hide key columns behind an invisible scroll.
   - `Panel` headers overlap their right-hand notes.
   - The Schedule job list squeezes its text column to nothing.
   - → On phone, collapse the project header to title + status + tabs, and put the actions in a ⋯ menu.
   - → Tabs scroll the active tab into view and fade at the edge.
   - → Tables become card lists below `sm`, and `Panel` headers wrap.
4. **Internal text shown to people.**
   - Slugs and part ids appear as names: a "desk-organiser" section, "desk-organiser-drawer-bin-2x3" on the plate page,
     and the same ids in toasts and alt text.
   - The raw preset rule text is printed under every part card.
   - Setup and console text shows up: the "D3 Auth client still has to be registered" button on sign-in, "once the
     human check is set up", "slicer service is running", environment variables on What's new, and "A dormice.ai
     resident." on every install.
   - LEGO-only wording ("Steps board", "booklet", "posts", "Build log") appears on ordinary projects, and the Colours
     and Build tabs are dead ends there.
   - → Plate items get a `name` field, the default section gets a readable name, and setup notes become admin-only.
   - → LEGO wording sits behind `falcon`, and Colours and Build redirect for ordinary projects.
5. **One tab component, one choice component.**
   - Four styles do the same job: pill nav, underline tablist, `Segmented`, and check chips. Admin uses radio buttons
     for navigation.
   - `Segmented`'s selected option is darker than its track in dark mode, so it looks unselected. That affects every
     page that uses it.
   - → `SectionTabs` (links) for navigation, `Segmented` only for choices, with its dark selected state fixed once.
6. **Form fields.**
   - `.input` is 16 px against 14 px text.
   - In light mode the input's edge nearly disappears (240 fill on a 245 page).
   - Focus is only a 1 px border colour change.
   - Disabled buttons look like a different teal in dark and fail contrast in light.
   - Labels come in four styles, and some fields use the placeholder as the label.
   - → Fix `.input` and `.btn` once (size, a light-mode edge, a `focus-visible` ring, a neutral disabled style), and
     add a `Field` (label, hint, error).
7. **Page width and headings.**
   - Content width jumps between pages and on every Admin tab: three widths and three left edges under one project
     tab bar.
   - Tab headings (28 px) are bigger than the project title (24 px). What's new is 24 px and centred.
   - → Two widths ("reading" and "data") set by the layout, and one heading scale.
8. **Numbers, times and names.**
   - Durations come in four formats ("7h 57m", "8.0 h", "5 d", "12h 06m").
   - Monospace is used on some screens and not others.
   - Plates are "#1" in one place and "X1C #0001" in another.
   - Printers show "X1 Carbon X1 Carbon".
   - → One duration formatter, sans with `tabular-nums`, and `plateName()` everywhere.
9. **Dark filament colours vanish.**
   - Black swatches, tags, bars, part thumbnails and 3D parts lose their edges on dark surfaces. A white one would do
     the same on light.
   - → One ring helper for any filament colour, used by `Swatch`, `FilamentTag`, `Bar` and `PartThumb`, and a lighter
     viewer surface in dark.
10. **Small text-link actions.** Many actions are 12 px links about 18 px tall (part cards, "Pause here", ×,
    Rename, Connection). → An `IconButton` of 32 px or more, or a ⋯ menu.
11. **Old colour names.** Legacy aliases (`text-muted`, `bg-bg2`, `border-ginger`, which now means teal) are used
    beside the new tokens. → Finish moving to the new token names and delete the aliases.

## S1: broken or misleading (fix first, T-33.7)

All 18 are fixed in 1.16.0. The table stays as the record of what was wrong.

| Screen | Problem | Fix |
| --- | --- | --- |
| Filament (project) | A colour with no spools never turns red, so the warning misses exactly the case it's for | Count untracked as 0 on hand: red, the banner, and an "Add a spool" link |
| Filament (shelf) | "Nothing to buy" while Black is "none" with 7.7 kg needed | List colours that aren't on the shelf, with "Add spools" |
| Schedule | Job list says start at 11:17 PM; the timeline plans the plate for 8 AM | Start jobs use the plate's planned start (`workspace.ts jobs()`) |
| Schedule (phone) | Job titles squeezed to zero width | Two-line rows |
| Projects (phone) | Status, progress, due and finish off-screen | Card list like Home's ranked projects |
| Printers, Home | Amber "Free" pill on unwatched printers, beside "Not watched" | Neutral "Ready for next plate (plan)" when not watched |
| Plates | Teal "Start" on every plate, with no printer connected; it only marks it started | "Mark started" (ghost); primary only for a real Send |
| Plate page | Pieces listed by internal id | `name` on plate items |
| Plate page | A re-planned plate's old link spins forever | "This plate was re-planned or removed" with a link to Plates |
| Parts | Raw preset rule text under every card | Show it in the chip's tooltip only |
| Project header (phone) | About 1,050 px before any content | Collapse on phone |
| Project tabs (phone) | Activity and Settings hidden, and the active tab isn't shown | Scroll into view, edge fade |
| Project header | "Share" opens Drop-offs, not sharing with people | Point it at Settings → People (or one share dialog) |
| Materials (phone) | Part names cut to 3–4 letters | Stack the row |
| Stats | "No printers yet" with two printers | Say which aren't watched, with a link to set it up |
| Admin → Audit | A failed load says "Nothing recorded yet" | Error state with Retry |
| Diagnostics (phone) | Panel title and note drawn on top of each other | `Panel` header wraps |
| Not found | Just "Nothing here." | A real page with Home and Projects |

## Admin, for enterprise use (feeds P-34 and P-35)

The reviewer's list matches P-34/P-35, with these additions:
- **Admin layout.** Six tabs already fill the bar, and Security, Sessions and Tokens are coming. → A left sub-nav
  (a list on phone), grouped as People (People, Requests, Invites), Access (Roles, Security), Activity (Audit log,
  Diagnostics) and Instance (Sign-up, About). Admin also goes in the sidebar, with the pending-requests count.
- **The audit log** needs human descriptions for every action (seven show raw keys such as `user.reset_link_made`),
  absolute times, and the user agent.
- **Roles.** `admin.audit` also gates Diagnostics, so there's no read-only Auditor or Support role. Removing the last
  admin needs a guard and a visible message.
- **People lifecycle.**
  - An invites list with role, expiry and revoke. Invites are Maker-only today.
  - Edit a display name.
  - Offboarding: hand projects and printers to someone else, then delete. Today an account can only be turned off.
  - Bulk actions, and sort and filter by role, two-factor and last seen.
- **Diagnostics** needs instance health (database, slicer, watchers, disk, backups, version) and a support-bundle
  download.
- **Parked:** email (SMTP) for invites and resets needs an outside service.

## Page order for T-33.3

1. Project screens: header, Plates, plate page, Parts, Overview.
2. Home and Schedule.
3. Printers and the printer page.
4. Filament.
5. New project.
6. Admin, which gets its new layout with P-34.
7. Stats.
8. Library and Drop-offs.
9. Settings and Account.
10. Public pages and What's new.

## Worth reusing

- The **sign-in split layout** and its schedule strip. It's a template for the invite, reset and drop-off pages.
- **`Panel`** headers, **`Pill`** with tone and dot, and Home's **ranked project row**, which is the model for
  Projects on phone.
- Home's phone **"Next at the printer"** card: one clear action plus "3 more jobs".
- Overview's **"On the printers"** panel and its **Blockers** callouts: plain reason plus one action.
- The **re-plan dry-run** dialog (Now / After / Change), and **Undo** in plate-action toasts.
- **`ImportSteps`**, the Settings **card layout**, and the Settings **"link card"** for settings that live elsewhere.
- The Admin **Roles matrix**, **`RowMenu`**, the **shown-once secret** pattern (`ResetLink`), **request cards**, and
  **human-sentence audit entries**.
- **Chart tokens** defined separately for each theme, and queue filters kept in the URL.
