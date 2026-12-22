# Group B findings: home, projects, new-project, schedule, printers, printer-x1c, filament

I sampled pixels in both themes. Surfaces are true neutral grey (dark 18/27/35/42, light 245/255/240/232), and I found no slate or blue tint on any of these screens. The only tinted fills are intentional: accent-teal callouts, the warm amber 2FA banner, and project-colour tiles.

Screenshot artefact, not a bug: on full-page captures the sidebar stops at 900 px (and the phone tab bar sits mid-page) because they are `sticky h-screen` / `fixed`. I ignored this below.

## Settled in 1.20.0 (T-33.3, first pass: Home, Schedule, Printers and the printer page)

Every finding under `home`, `schedule`, `printers` and `printer-x1c` below is fixed, by 1.16.0, 1.17.0 or 1.20.0, except
these, left as they are on purpose:

- **Needs attention stays folded and last on Home.** That was the owner's choice on 2026-12-06: most of it you know, or it
  can wait. Closed, it now names the most urgent item instead of "What stops a printer first". What has to be answered
  (the check after a print) asks on its own since 1.18.0.
- **Swatches are still small spans in places**, not all `Swatch`. They share `.filament-edge`, so they look the same.
- **No arrows to move the Schedule's dates.** The plan always starts now, so there's nothing before it to go back to, and
  2 weeks is as far as it goes. The dates are plain text, so they no longer look like a button.

`projects`, `new-project` and `filament` are later passes.

## home
- [S2] [page: Workspace.tsx PrinterNow] (all) Printer cards read "X1 Carbon  X1 Carbon" and "H2S  H2S": the name is repeated as the model. The same thing happens on Printers and the printer page → hide the model line when it equals the name, or show the short code (X1C).
- [S1] [shared: Printers.tsx stateOf] (all) Both printers carry an amber **"Free"** pill. These printers are not connected, so "Free" is a guess from the plan, and amber reads as a warning. On Printers it sits right next to "Not watched", which contradicts it → when unwatched say "Ready for next plate (plan)" in muted or teal, and keep amber for things that need action.
- [S2] [page: RankedProjects] (desktop) The progress bars don't line up between rows. "Light freighter chandelier" has its bar at x≈1077–1237, the others at x≈1117–1277. Each row's `<Link>` is its own grid with a trailing `auto` status column, so the wider "Waiting for files" pill pushes the bar left → give the status column a fixed width (e.g. 9rem) or use one shared grid/subgrid.
- [S3] [page] (all) The subtitle under "Light freighter chandelier" says "Light freighter chandelier has no parts yet", which repeats the name (it comes from the attention title) → "No parts yet: add a file".
- [S2] [page] (all) "3 projects in progress" counts the chandelier, which has no parts → count only projects with queued work, or say "3 projects, 1 waiting for files".
- [S2] [page: NeedsAttention] (all) "Needs attention · 3" is collapsed and is the last thing on the page. The helper text "What stops a printer first" is cryptic → put it above Projects, open it by default when anything is `bad`/`warn`, and rename the helper to "Most urgent first".
- [S2] [page: Capacity] (all) The "5 d" figure at the right of each printer row has no label, and on phone it is scrolled off-screen → label it "busy 5 d" or put a column header "Queued".
- [S2] [page: Capacity] (phone) The 14-day strip has `min-w-[560px]` inside `overflow-x-auto`, so the bars run off the card edge and nothing shows the strip scrolls → on narrow screens show 7 days or fit to width; at least add a fade or scroll hint.
- [S2] [page: RankedProjects] (phone) The status pill is `hidden sm:block`, so "On track" and "Waiting for files" disappear on phone. The chandelier row shows a lone "—" on its own line above an empty bar → show the pill under the name on phone, and drop the empty bar when `progress.of === 0`.
- [S3] [page: NextJob] (phone) The "Sat 11:20 PM" time is in monospace, while every other date on Home is sans → use sans with `tabular-nums` (see cross-screen mono note).
- [S3] [page] (desktop) Phone gets a "Next at the printer" card (`lg:hidden`), but desktop has no equivalent. The next hands-on action is only on Schedule → consider a slim one-line version on desktop.
- [S2] [page] (all, from source) There are no error states: `if (!ws.data) return <Spinner />`, so a failed `/api/workspace` request shows "Loading…" forever. Same for `useSchedule`. With no printers, the printer grid simply vanishes and nothing prompts "Add a printer". The projects empty state "No projects yet. Start one from Projects." has no link or button → handle `isError` with a retry, and write empty states that link straight to /printers#manage and /projects/new.

## projects
- [S1] [page: ActiveList] (phone) The ranked table is `min-w-[840px]` in a horizontal scroller. At 390 px the Status pill is clipped mid-word ("Wa", "On"), and Progress, Due, Finish and Archive are entirely off-screen with no hint to scroll → on phone use a card/list layout like Home's RankedProjects (name + status + bar + due), with the drag handle kept.
- [S2] [page: Row] (all) Identity, dates and numbers are styled differently from Home. Here projects show a small `ProjectDot`; Home uses a `ProjectTile`. Finish dates are mono ("Dec 21"); Home says "Est. Dec 21" in sans. Percentages are mono ("0%") → use the same tile and sans `tabular-nums` on both screens.
- [S2] [page: Row] (all) The Progress column is a 55 px bar with "0%" squeezed against "Set date" from the next column. The chandelier shows "—" next to an empty bar → widen the column or drop the bar when `of === 0`, and add more gap before Due.
- [S2] [shared: projectFields DueDateInput] (all) "Set date" is muted text-xs with no border, so it reads as placeholder text, not a control, and repeats on every row → use a small ghost button with a calendar icon, or show "—" with an edit icon on hover.
- [S2] [page: Row] (all) The Archive icon button archives in one click, with no confirm, toast or undo. It is a 28 px target next to nothing else → toast "Archived · Undo", and enlarge the target to 32–36 px.
- [S3] [page] (all) The pill tabs "Active 3 / Archived 0" are a third tab style. Printers uses a segmented "Printers | Stats", and other pages use `Segmented` → pick one tab component. The counts are mono here too.
- [S3] [page] (all) The empty Active tab says "No projects here.", which gives no next step → "No active projects. Start one with New project, or drop a 3MF here."
- [S3] [page] (desktop) There is a large dead gap between Project and Status (Project column is `1fr`) → reorder so Status sits next to the name, or let the subtitle use the space (e.g. next plate).

## new-project
- [S2] [shared: ui.tsx Segmented] (dark) In the "Material" and "Who can see it" segments, the selected option ("PLA Basic", "Only members") is *darker* than the track: selected uses `bg-surface-raised` (27) on `bg-surface-control` (42). It reads as sunken or unselected, while light mode (255 on 232) reads correctly → in dark give the selected segment a lighter surface (e.g. 55–60 grey or `bg-fg/10`) plus text-fg. This same component appears on Schedule, Printers and Filament.
- [S2] [page: Steps] (phone) The step indicator wraps after "Plates", so the second line starts with a dangling connector line before "4 Materials" → hide the connectors when wrapped, or show "Step 1 of 4 · Name" on phone.
- [S2] [page] (all) "Next: add a file" is disabled until a name is typed, with no hint why. In light it is white text on pale teal (135,186,182), about 2:1. It also stays enabled when every printer chip is deselected → add a note "Give it a name to continue", and block or warn on zero printers.
- [S2] [page] (all) "Public page" has no explanation of what becomes public or where the link lives → add one line of helper text (Settings already has "Anyone with the link can follow progress…").
- [S3] [page] (all) One small form uses three different selector styles: the Material `Segmented`, check chips for "Prints on", and a native date input in mono → fine functionally, but make the chips the same height and radius as Segmented options, and drop the mono date.
- [S3] [page] (all, a11y) The "Prints on" chips have no group label, because the `<span>` label isn't tied to them → wrap them in `fieldset`/`legend` or add `role="group" aria-label`. While printers load the area is blank, and a printers fetch error is silent.
- [S3] [shared: Steps vs ui.tsx ImportSteps] Two near-identical step components exist → merge them into one.
- [S3] [page] (desktop) The form column is centred (`mx-auto max-w-2xl`, title at x=504) while every other page's title is left-aligned at x=296, so the heading jumps when you arrive from Projects → left-align it with a max width.

## schedule
- [S1] [page vs server: domain/workspace.ts jobs()] (all) The timeline and the job list disagree. The "Now" line is Sat 23:17 and the first plates on both printers start Sun ~08:00, yet "Hands-on jobs" says "11:17 PM — Start Desk organiser #1". The cause: the first job's `at` is `t.freeAt` (printer free) rather than the slot's planned `s.start`. People can't tell whether to start it tonight or in the morning → use `s.start` for start jobs, or label it "Can start now · planned 8:00 AM", and make the bar agree.
- [S1] [page: Schedule hands-on list] (phone) Rows have fixed `w-24` time + `w-20` printer + icon + "Plate" button, which squeezes the title/detail column to 0 px. The job text ("Start Desk organiser #1", "Clear the bed") is invisible on phone → stack it as time · printer on line 1 and the title on line 2, with the button on the right. Or hide the printer column below `sm`.
- [S2] [page: Timeline] (phone) The `min-w-[900px]` timeline plus a `w-40` label column shows about 1.5 days, the plates are cut off at the edge, and the legend is clipped ("M…") → on phone use a vertical per-printer list (time → plate), or shrink the label column and default to Day.
- [S2] [page: Timeline] (all) Narrow plates show no label at all: the first pink blocks on both rows are blank, and "#2 Bla" is cut. `wide` is computed against a hard-coded 900 px, not the real width → measure the container (ResizeObserver), and show at least "#1" with a tooltip.
- [S2] [page: Timeline] (all) "Hover a plate to see why it's there" can't work on touch, and the "why" lives only in a `title` attribute (no keyboard or screen-reader access) → open a small popover on click or tap.
- [S2] [page] (all) The "Dec 19 – Dec 25" range sits in a bordered box that looks like a button but does nothing, and there is no previous/next → make it plain text, or add arrows.
- [S3] [page: Timeline] (all) The orange "Now" tag repeats on every printer row → show it once in the date header.
- [S3] [page] (all) Each job row's "Plate" button is a vague label repeated four times → "Open plate", or make the whole row the link.
- [S2] [page] (all, from source) No error or empty states: a failed fetch spins forever, and with zero printers the panel renders only a header row and legend → "No printers yet: add one" with a link.

## printers
- [S2] [page] (all) The full Bambu sign-in form (email, password, region, two disclaimers, "Email me a code") is always open at the bottom of the page, even with printers already set up. "Add a printer" looks like part of "Manage printers" → collapse "Add a printer" behind a button or disclosure, opened by the "Set up live status" and "Manage printers" anchors.
- [S2] [page] (all) The printer state is said three ways that contradict each other: amber "Free" pill, grey "Not watched" pill, and the teal "Live status is off" banner → one status line per card, e.g. a muted pill "Plan only (not watched)", with "Free" dropped as above.
- [S2] [page] (all) Model naming is inconsistent on one page: the cards say "X1 Carbon  X1 Carbon", Manage printers says "X1 Carbon X1C" → use one format everywhere.
- [S2] [shared: swatch dots `border-black/20`, bits Swatch] (dark) The "Black" filament dots (and the queue dots on the printer page) are black on a #1b1b1b card with a black/20 border, which is almost invisible. In light the same dots are heavy blobs → use a theme-aware ring (`ring-1 ring-fg/25`) on every swatch. The ad-hoc `<span className="… border-black/20">` swatches in Printers.tsx and Workspace.tsx should use `Swatch`.
- [S2] [page] (phone) "Next on the shared queue" truncates the plate names to "Desk organiser …" twice, which hides the #1/#2 that tells them apart. The `w-24` filament and `w-14` time columns take the space → truncate the project name but always keep "#n" (render it separately), or drop the filament text on phone (the dot is enough).
- [S2] [page: Manage printers rows] (all) Rename / Connection / Share are text-xs teal links about 16 px tall, packed together. On phone they squeeze the description into a three-line column and "Not watched" wraps under the name → use ghost buttons (min 32 px) in an overflow menu on phone, and put the description on its own line.
- [S3] [page] (all) The "Printers | Stats" switcher sits above the H1 as a tiny segmented control, a fourth tab style → use the same tab component as Projects, under the title.
- [S3] [page] (all) The banner copy is long and technical ("LAN Only with Developer Mode … set it up below", "Settings → Bambu account"), and it names two places while the button goes to a third → "Live status is off for both printers. Parsec is showing the plan. [Set up live status]", with details behind a link.
- [S3] [page] (all) The type scale inside "Manage printers" wobbles: the section title is base/semibold, sub-heads "Add a printer" and "Your Bambu account" are sm/semibold, the choice cards are xs, and the password placeholder is larger than its label → follow the Panel title + label pattern.

## printer-x1c
- [S2] [shared: NozzleCard, MaterialPicker] (all) Internal setup text is shown to users: "Other sizes appear once the slicer service is running." (MaterialPicker has "More filaments appear once the slicer service is running.") → hide it from non-admins, or say "Only 0.4 mm is available right now".
- [S3] [shared: NozzleCard] (all) The option label "Not sure (stainless)" is confusing → "Stainless steel (default)".
- [S2] [page: PrinterPage] (all) The hierarchy is upside down. The nozzle settings card is the first block, above live status, current job and queue → move nozzle settings into a lower "Printer settings" panel or the Manage dialog, and lead with Current job.
- [S2] [page] (all) "Live status off" appears three times, as the sub-line, the "Not watched" pill and the banner, and that banner differs from the Printers-page banner (no icon, inline link vs button) → keep one, using the shared callout component.
- [S2] [page] (all) "Printer errors — Shown once the printer reports." is a permanently empty panel for an unwatched printer → hide it when `!l?.watched`, or merge it into the live-status callout.
- [S3] [page] (all) "Up next on X1 Carbon" shows only a filament dot (black on dark, see swatch note), with no project colour. Printers cards show both → use the same row component as the Printers card queue.
- [S3] [page] (all) Plate numbers are formatted "#0001" in Current job (PrinterPage) and in the PrinterNow/PrinterCard printing rows, but "#1" everywhere else → pick one.

## filament
- [S1] [page: ShoppingList] (all) The page contradicts itself. Black shows **"none"** on the shelf with "queued work needs 7.7 kg", yet the Shopping list says "Nothing to buy: the shelf covers the next plates". The reason, "1 colour isn't tracked yet", is in grey 12 px small print. A new user reads that they need to buy nothing → when `untracked > 0` and the shelf is empty, list those colours ("Black PLA Basic · need 7.7 kg · not on your shelf") with an "Add spools" action, rather than "Nothing to buy".
- [S2] [page: StartShelf] (all) "Set up your shelf" is a card with a heading and one sentence but no action, followed by a full-width "Scan a box" primary button with no icon or explanation → merge them into one onboarding card: "Add your spools: [Scan a box barcode] or pick by hand", and explain what box/barcode means.
- [S2] [page: FilamentCard] (all) The big bold "none" as the amount is odd, and "#10101" (the Bambu filament code) looks like an internal ID → show "0 kg · no spools", and label the code "Bambu 10101" or move it into a tooltip.
- [S3] [page: AddSpools] (all) The "1 kg" select and the "1" count input have only aria-labels, with no visible labels. The count could be mistaken for kg → add small visible labels "Size" and "How many", or render it as "× 1".
- [S3] [shared: bits FilamentTag] (dark) The "Black" tag is a black pill on a #1b1b1b card with no border, so its edge disappears → add `ring-1 ring-fg/15` for very dark or very light hex values.
- [S3] [page] (code) Shelf.tsx still uses the legacy alias tokens (`text-muted`, `text-bad`, `border-line`, `bg-bg2`, `text-teal`). Note that `--ginger` is aliased to *teal* while `accent-ginger` is orange, which is a trap for future edits → migrate them to the `fg-*`, `status-*` and `edge` tokens.
- [S3] [page] (all) The page subtitle is two lines of mechanics ("A finished plate takes its grams off an open spool…") → shorten it to one line and move the mechanics into a help disclosure.

## Cross-screen patterns
- **Segmented selected state is inverted in dark** (ui.tsx `Segmented`: raised 27 on control 42). It affects New project, Schedule range, Shopping list, Printers sign-in, and probably every other page that uses Segmented. Fix it once.
- **"Free" amber pill for unwatched printers** (stateOf) on Home, Printers and the printer page, contradicting "Not watched" and "live status off".
- **Name + identical model** ("X1 Carbon X1 Carbon") on Home, Printers and the printer page, while Manage printers uses "X1C".
- **Four tab/switcher styles**: pill tabs (Projects), small segmented above the H1 (Printers/Stats), `Segmented` (forms), check chips (Prints on). Pick one tab component and one choice component.
- **Monospace for data is inconsistent**: times ("11:17 PM", "Sat 11:20 PM"), durations ("12h 06m"), dates ("Dec 21") and counts ("Active 3") are mono on some screens and sans on others. Durations alone have four formats: "7h 57m", "8.0 h", "5 d", "12h 06m" → use sans + `tabular-nums` everywhere, and one duration formatter.
- **Plate number format**: "#0001" on printing/current-job views vs "#1" everywhere else.
- **Swatch edges**: hand-rolled dots with `border-black/20` vanish in dark (Printers, printer page, Schedule, Home). Use `Swatch` / `FilamentTag` with a theme-aware ring.
- **Wide tables and timelines on phone**: Projects (840 px), Schedule (900 px) and Home capacity (560 px) all rely on hidden horizontal scroll, and the Schedule jobs list collapses its text column to zero. Phone needs list/card layouts.
- **No error states**: every screen does `if (!data) return <Spinner />`, so a failed request means "Loading…" forever. Add a shared `<LoadError onRetry>`, or have the Spinner read `isError`.
- **Empty states without a next step**: "No projects here.", "No projects yet. Start one from Projects." (no link), no printers on Home or Schedule (sections just vanish), and the permanently empty "Printer errors" panel.
- **Live-status callout is duplicated with different markup** (Printers banner with icon + button vs printer-page inline link). Make it one `Callout` component.
- **Developer/setup text in the UI**: "slicer service is running", "LAN Only with Developer Mode", "Settings → Bambu account".
- **Small text-link actions** (Rename/Connection/Share, "Set date", 28 px icon buttons) fall below a comfortable touch size on phone.
- **The 2FA banner can't be dismissed** and sits on every page in amber with a teal underlined link. Consider "Remind me later", and use the callout-warn tokens for the link colour.

## Worth reusing
- `Panel` (title row + right-aligned teal link) gives consistent card headers across Home, Schedule and the printer page.
- `Pill` with tone + dot is clear and theme-safe in both modes. Status pills (`On track`, `Waiting for files`) read well in light and dark.
- Home's `RankedProjects` row (number, tile, name + subline, bar, status) is the best project row. Use it on Projects, especially on phone.
- Home's phone "Next at the printer" card (one clear action + "3 more jobs") is a strong pattern. Consider it for Schedule's phone view and for desktop Home.
- The Schedule timeline's tinted plate blocks with a solid left bar in the project colour work well in both themes.
- Token setup in index.css: neutral grey ramps for both themes, and light/dark both verified neutral by pixel sampling.
- The Projects page drag-to-drop-a-3MF overlay and the "Tip:" line are good discoverability.
