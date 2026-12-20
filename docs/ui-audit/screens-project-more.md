# Group E findings: project-import, project-log, project-materials, project-colours, project-stock, project-build, project-settings

Screens are for desk-organiser (an ordinary, non-LEGO project). Source: web/src/pages/{Import,Timeline,Materials,Colours,Stock,Build,Settings}.tsx plus components/ProjectFrame.tsx, bits.tsx, index.css.
Capture note: in the phone captures the fixed bottom tab bar is drawn mid-page, and on desktop the sidebar stops at 900 px. Both are artefacts of full-page screenshots, not bugs (Layout has `pb-24` for the bar).

## Shared project header (ProjectFrame), seen on every screen below
- [S1] [shared:ProjectFrame tabs] (phone) The tab strip scrolls sideways (`overflow-x-auto`) with no fade or arrow. At 390 px it cuts off at "Filam", so Activity and Settings can't be seen. The active tab isn't scrolled into view either: on /log and /settings no tab looks selected on phone. → Call `scrollIntoView({inline:"center"})` on the active NavLink, add an edge fade or chevron, or use a "More ▾" overflow / select on small screens.
- [S1] [shared:ProjectFrame] (all) For an ordinary project, the header "Share" button links to `/dropoffs#slug`. That page is about *receiving* files from people without an account. Sharing with people is in Settings → People (falcon projects do go to /settings). → Point Share at Settings → People, or open a share dialog with people, the public link and drop-off links together.
- [S2] [shared:ProjectFrame Properties / DueDateInput] (desktop dark+light) "Due: Set date" wraps onto two lines and sits centred and indented (`-ml-1`, `max-w-32`, `text-xs`, muted). Every other value is left-aligned `text-sm font-medium`, so it looks broken. → Keep it on one line (`whitespace-nowrap`), left-align it with no negative margin, and match the other values' size, with an affordance such as a muted "Set date" plus a calendar icon.
- [S2] [shared:ProjectFrame] (phone) The header stack (breadcrumb, title, 3 buttons on 2 rows, 7 properties in a 2-column grid) is about 570 pt tall before any tab content, on every tab. On Colours and Build the only content is one sentence far below. → On phone, collapse the properties behind "Details ▾" (or show only Status and Est. finish) on sub-tabs, and put Share / Import / Print in one row (primary first, the others as icon buttons or an overflow menu).
- [S2] [shared:ProjectFrame] (all) On /import no tab is highlighted, so you lose your place. → Mark Parts as active for /import and /import/:id (Import feeds Parts), or add a breadcrumb crumb "Desk organiser › Import".
- [S3] [shared:ProjectFrame] (all) Est. finish shows "Dec 21", but the Activity page ETA shows "Dec 21, 2026" with "1 days". → Use one date format for the same fact (dayMonth everywhere, with the year only when it isn't this year).

## project-import
- [S2] [page] (light) The drop-zone's dashed border is `border-edge` (228 grey) on a white card, about 1.2:1, so the zone is nearly invisible in light mode. In dark it reads fine. → Use `border-edge-strong` for the dashed outline, maybe with a faint `bg-surface-sunken` fill, in both themes.
- [S2] [page] (all) The content column is `mx-auto max-w-3xl`, so the H1 starts at x≈456 while the header, tabs, Materials and Filament start at x≈296. → Use the same column as the other tabs: left-aligned, with a max width on the text block only.
- [S3] [page] (all) The intro is one dense line of syntax (`wall_x12.stl means 12 of wall; … a CSV with columns like file, qty, name, section, filament, preset …`). It's useful, but it reads as developer docs. → Lead with one plain sentence ("Drop STLs, a zip or a Bambu 3MF; you'll review before anything is queued") and move the naming / CSV rules into a "File naming tips" disclosure.
- [S3] [page] (all) The "Waiting for review" draft links read `Import #12: 6 parts (importer) →`. They show the internal importer id and a database number. → Show "6 parts from desk-organiser.zip · 2 h ago", and give it the same card/row style as other lists.
- [S3] [page] (all) The non-editor and falcon messages are bare muted `<p>` text ("The v1 build imports from its Print Order.md on the server." is internal). → Use the shared `Empty` card with a link back to Parts, and drop the Print Order.md wording.
- [S3] [shared:ImportSteps] (all) The step indicator has no `aria-current="step"`, and screen readers hear "1 Upload 2 Review…" with no state. → Add aria-current and visually hidden "completed" / "current" text.
- Phone: the layout itself is fine. The buttons wrap and stay reachable.

## project-log ("Activity" tab, page titled "Build log")
- [S2] [page] (all) The tab says "Activity", the H1 says "Build log", and Settings has a different "Activity" card with the event list. Three names for two things. → Title the page "Activity" (or rename the tab "Build log"), and rename the Settings card "History" / "Change log", or move it here.
- [S2] [page] (all) "New post" is a full-width, bright-teal primary button. It's the loudest thing on the page and on a fresh project it outranks the content. "Post" is the LEGO build-diary idea and isn't explained. → Make it a normal-width ghost button, top-right next to the H1 ("Add update / photos"), with a one-line hint.
- [S2] [page] (all) The ETA sub-line reads "1 days" (`${Math.round(o.eta.days)} days`, no plural). → Pluralise it ("1 day", "in 1 day"), and show "today" for 0.
- [S2] [page] (dark) The per-colour bar uses the filament hex as the fill. Bambu Black (#000000) on the `bg2` track (#232323) will be invisible once progress starts. Only the LEGO black #05131D is special-cased. → Give Bar fills a 1 px `ring-edge-strong` / outline, or fall back to a neutral when the contrast with the track is low (reuse `inkOn`-style luminance logic).
- [S3] [page] (all) "0.0%" on an empty project (pct defaults to 1 decimal). → Show "0%" with whole numbers under 10% steps, or 1 decimal only when it is not an integer.
- [S3] [page] (all) The `steps` query runs for every project but is only used for falcon's "Glued" figure. → `enabled: falcon`.
- [S3] [page] (all) The empty state "Nothing printed yet. The first plate will show up here." is good, but it has no next step. → Add a link "See the plates →" (/queues).
- [S3] [page] (all) Column width is `max-w-3xl` centred, a different left edge from the tabs (see Cross-screen).
- Phone: the stats grid wraps to 2+1 and the big ETA date wraps awkwardly. Fine otherwise.

## project-materials
- [S1] [page] (phone) Every part row truncates its name to 3–4 letters ("draw…", "pen …", "cabl…", "moni…") because the `!w-auto` select holding "PLA Basic Black" takes the row. You can't tell which part you're changing. → Below `sm`, stack the row (thumb + full name on line 1, full-width select on line 2), or cap the select width and drop the material prefix from the option labels.
- [S2] [page] (dark) The part thumbnails are black renders on `bg-bg2` (#232323), so the shapes almost vanish in dark. In light they read well. → Light the renders (rim light / edge outline) or give PartThumb a lighter neutral backdrop in dark (`surface-control` plus an inner border). This is a shared PartThumb fix, so Parts and Plates get it too.
- [S2] [page] (all) The section header shows the raw slug "desk-organiser · 6 pieces" (section = folder name). The intro talks about "a whole section (as arranged on the Steps board)", which is LEGO-era jargon for an ordinary project. → Show the section label humanised, or "All parts" when there is only one section. Reword the intro: "Pick a filament colour for all parts at once, or for each part. Plates re-plan automatically."
- [S2] [page] (all) Every option repeats the material ("PLA Basic Black" ×7) although the card above says "PLA Basic colours". The section-level select looks identical to the per-part ones, so it isn't clear it sets all six. → Option text = colour name plus a swatch. Label the section control "Set all to…" (or a ghost button that opens a picker).
- [S2] [page] (all) In the "Add colour" form, the `$ per kg (optional)` field's placeholder "19.99" looks like a real prefilled value. The colour input is `h-9` (36 px) next to 40 px inputs, so its label sits 4 px lower than "Name" (visible at y≈582 vs 578). `bg-surface` isn't a defined token, so the picker has no background. → Placeholder "e.g. 19.99" or a `$` prefix with an empty field; make the colour input `h-10` with `bg-surface-sunken`.
- [S3] [page] (all) The top card is one "Black 1.7 kg" chip in a full-width card with no label, so its meaning has to be guessed. → Label it ("Filament needed") or merge it into the section header as a right-aligned total.
- [S3] [page] (all) "30 of Bambu's" (top right of the colours card) is cryptic. → "30 Bambu colours · 0 of yours".
- [S3] [page] (all) The FilamentTag black pill on the dark card has no outline. → Add a 1 px border (`ring-1 ring-edge-strong`) for very dark or very light hexes.
- [S2] [page] (all) Empty / error states: with no parts the page shows an empty totals card and the colour form, with no "Import parts first" message. On any API error `!parts.data || !fil.data` shows "Loading…" forever. → `Empty` with an "Import files" button, plus an error state.

## project-colours (LEGO leftover)
- [S2] [page] (all) For a normal project the page is one muted sentence: "This project picks filament per part, not by LEGO colour." It's a dead end with LEGO jargon. It isn't in the tab bar (falcon-only), so it's reached only by old links or the LEGACY redirect list. → For non-falcon projects `<Navigate to={to("/materials")} replace />` instead of a message (in the page, or in main.tsx via a small guard).
- [S3] [page] (falcon only, from source) The CIEDE2000 explanation, "kg as planned, spools with 15% spare", product codes, and "Mapping confirmed" are expert copy. Fine for the owner's own LEGO build, but no part of it should leak into generic projects.

## project-stock ("Filament" tab)
- [S1] [page] (all) The intro promises "A colour turns red when the next 8 queued plates … need more than is on hand". Black has no spools (0 on hand) and needs 1.7 kg, yet the card isn't red: `short` is false when `tracked` is false, and the bar is hidden. That is the exact case people need warned about. → Treat untracked as 0 on hand: red border, the "Running short" banner, and a "Add a spool on your shelf" link in the card.
- [S2] [page] (all) "#10101" (top right of the card) is Bambu's product code with no label. → Drop it or show "Bambu code 10101" in a tooltip.
- [S2] [page] (all) "On the shelf" shows a giant em-dash "—" as a 2xl figure, with "No spools of it on the shelf." in small text below. → Show "0 kg" or "None" in the figure, and make the sentence an action: "No spools on your shelf · Add one".
- [S3] [page] (all) "next 4 plates need 1.7 kg / the rest of this project needs 1.7 kg / other projects need 6.0 kg": when the next plates are the whole project, the first two lines repeat each other. "Next 4 plates" vs the intro's "next 8" is confusing. → Collapse to one line when equal. Explain 4 vs 8 or use one horizon.
- [S3] [page] (all) The "Running short" banner uses `rounded-2xl` and `bg-bad/10`, while cards are `rounded-xl` and the app has `callout-*` tokens. → Use one shared Callout component (tone=bad).
- [S2] [page] (all) No empty state (no parts → empty grid, only the intro) and no error state (`!q.data` → "Loading…" forever). → `Empty` plus error.
- [S3] [page] (all) The tab label "Filament" is the same as the global sidebar page "Filament" (the shelf). Two places with one name, and the button "Open your filament shelf" goes from one to the other. → Rename the tab "Filament needed" / "Stock", or the global page "Filament shelf".
- Phone: fine, apart from the shared header issues.

## project-build (LEGO leftover)
- [S2] [page] (all) "This project has no booklet steps." is a dead end with LEGO jargon, reachable from old links and the LEGACY routes. Non-falcon projects use /steps (Board). → Redirect non-falcon projects to `/steps` (`<Navigate replace>`), like Colours → Materials.
- [S3] [page] (falcon only) The page title is "Assembly" while the tab says "Build". Pick one.

## project-settings
- [S2] [page] (dark+light+phone) The printer checkboxes (and Model libraries, from source) are native checkboxes with no `accent-color`, so they render system blue (#0a6cff-ish, light blue on phone dark). That's off-brand next to teal and against the neutral-grey brief. The "Public progress page" checkbox is a native grey box in dark. → Globally `input[type=checkbox],input[type=radio]{accent-color:rgb(var(--accent-teal))}` in index.css, or a shared Checkbox component.
- [S2] [page] (all) The page mixes three save models. Public page and printers save on click; the name needs "Rename"; Material saves via a native `confirm()`; Planner fields need "Save and re-plan", with no unsaved-changes cue; the "Ask how each print went" switch saves instantly. → Instant-save toggles and selects everywhere with a toast. For the Planner draft, show a sticky "Unsaved changes · Save and re-plan / Discard" bar only when it's dirty. Replace `confirm()` with the app's dialog.
- [S2] [page] (all) "Public progress page" is a checkbox, while "Ask how each print went" is a Switch. Same kind of on/off setting, two controls. → Use the shared `Switch` for both.
- [S2] [page] (all) Developer / ops copy shown to users:
  - "More filaments appear once the slicer service is running."
  - "Printer busy share for the ETA" with a raw 0.6.
  - "Scale (1 = 100%)" with a raw 1.
  - "Look-ahead (steps)" (LEGO).
  - Plate contents: the option says "next steps" but the helper says "…the next **pages** need" (hard-coded falcon wording at Settings.tsx ~L504).

  → Hide the slicer line unless the user is an admin, or put it in Diagnostics. Make ratios percentage inputs with a `%` suffix ("Expected printer availability: 60%"). Fix "pages" → "steps". Rename "Look-ahead" to "Pull pieces from up to N steps ahead".
- [S2] [page] (all) In the Activity card, raw action names are shown with underscores replaced ("replan", "replan", "import", "project created"). Duplicates aren't grouped, there's no loading or empty state, and the name clashes with the Activity tab. → Human verbs ("Re-planned the plates", "Imported 6 parts"), collapse repeats ("Re-planned ×2"), rename the card "History", and add `Empty` / loading.
- [S2] [page] (all) The People row shows your own role as an editable "owner" select. The roles are lowercase ("owner", "can edit", "can view"). The helper text uses `edit: runs the build: plates, parts, steps, posts.` colon syntax. → Show owner as static text "Owner (you)". Sentence-case the role names ("Can edit"). Rewrite the help as "Editors can change plates, parts and steps."
- [S2] [page] (all) The column is `max-w-2xl` centred (x≈504–1176): a third content width in this tab set, after full width (Materials/Filament) and max-w-3xl (Import/Activity). → See Cross-screen.
- [S3] [page] (all) The H1 "Settings" repeats the active tab directly above it. The same is true for Materials and Filament, but there the H1 carries the intro. → Drop the H1 on Settings, or make the section cards the only headings.
- [S3] [page] (all) The "Drop-off links" card reads like a changelog note ("…now live on the Drop-offs page…"). → Either "Let people without an account send you files · Manage drop-off links →" or remove the card (the header Share button should cover it).
- [S3] [page] (all) "finish dates on your own printers follow your hands-on hours (Settings)": "(Settings)" means *account* settings while you're already on a page called Settings. The command palette also lists both "Settings" (account) and project "Settings". → Link it as "Account → Hands-on hours", and label the palette entries "Account settings" / "Project settings".
- [S3] [page] (all) The planner number inputs have no min/max/units validation (e.g. nozzle 0, scale −1 or busy share 3 are accepted until the server answers). → Add min/max/step and inline errors.
- [S3] [page] (phone) The page is about 4,200 pt tall with 8 cards and no way to jump around. The Planner alone is about 1,500 pt. → Collapse the Planner behind "Advanced planner settings", or add an in-page section index at the top.
- [S3] [shared:btn disabled] (dark+phone) Disabled primary buttons ("Add" in People, "Add colour" in Materials) are teal at 50% opacity, a dark teal that reads as a different, enabled colour rather than disabled, especially as a full-width phone button. → Disabled = `bg-surface-control text-fg-muted` (neutral), not faded accent.
- Good: in light mode the card / input / border greys are truly neutral, and the Rename / Make link button pair lines up cleanly.

## Cross-screen patterns
1. **Three different content widths and left edges under one tab bar.** Full width, left-aligned (Materials, Filament, Colours, Build messages); `mx-auto max-w-3xl` (Import, Activity); `mx-auto max-w-2xl` (Settings). The H1 jumps between x=296, 456 and 504 as you switch tabs. → Pick one rule for project sub-pages (e.g. left-aligned at the tab edge, `max-w-4xl` for form-heavy pages) and apply it in ProjectFrame's `<Outlet>` wrapper rather than per page.
2. **"Loading…" forever on error.** Stock, Timeline, Materials, Colours, Settings' People / Planner / Activity all use `if (!q.data) return <Spinner/>` with no `isError` branch. → A shared `<QueryState q={…}>` that renders Spinner / an error card with Retry / Empty.
3. **Missing or weak empty states.** Plain muted `<p>` sentences (Colours, Build, Import guard), or no empty state at all (Stock, Materials, Settings Activity), even though `Empty` exists in bits.tsx. → Always use `Empty`, with one action link.
4. **LEGO-era leftovers on ordinary projects.** /colours and /build are dead ends (redirect them). "Steps board", "booklet", "pages", "posts" and "Build log" appear in Materials, Activity and Settings copy; "Look-ahead (steps)" and "Plate contents … next pages" are in the Planner. → Split falcon-only wording behind `falcon` everywhere, and give generic projects plain print-planning language.
5. **Native form controls not themed.** Checkboxes are system blue (no `accent-color`), checkbox vs Switch is used for the same kind of setting, `confirm()` dialogs are used for material change and post delete, and the native `<input type=color>` has an undefined `bg-surface`. → Global accent-color plus shared Checkbox / Switch / ConfirmDialog.
6. **Two token vocabularies in page code.** Legacy aliases (`text-muted`, `text-ink`, `bg-bg2`, `border-line`, `border-ginger`, `text-bad`) sit next to the new tokens (`text-fg-muted`, `border-edge`, `accent-teal`) in ProjectFrame. `border-ginger` now means teal, a trap for the next person. → Migrate these pages to the token names and delete the aliases (index.css says this is the plan).
7. **Very dark filament colours vanish in dark mode.** Black part renders, the black FilamentTag pill, and black progress fills. → One helper that adds an outline / ring when the swatch contrast against the surface is under about 1.5:1, used by FilamentTag, Swatch, Bar and PartThumb.
8. **Internal identifiers shown as content**: project slug as a section name, "#10101" product codes, "Import #12 (importer)", raw event actions, `owner@audit.test` shown in place of names in Activity.
9. **Phone header cost**: about 570 pt of project header and the hidden-active-tab problem affect every project sub-page.

## Worth reusing
- `ImportSteps` (Upload → Review → Add to queue): a clear, compact stepper that looks right in both themes. Reuse it for the New project wizard and similar flows (add aria-current).
- The Settings card layout (`card p-4`, `text-base font-semibold` heading, muted helper under each field, 2-column grid collapsing to 1 on phone) is consistent and reads well in both themes. A good template for Account / Admin settings.
- The Settings → Printers rows (name + model code + bed size + right-aligned "Pause here" text action, on a sunken row) are tidy and scannable.
- The Stock card's figure-plus-explanation layout ("On the shelf" big number, right-aligned need breakdown) is a nice pattern once the untracked case is fixed.
- The Activity / Log stat strip (`Fig` label / value / sub) is the same pattern as `Stat` in bits.tsx. Merge them into one component.
- Both themes' surface, border and text tokens are genuinely neutral grey (no slate tint) on all of these screens. The only off-palette colour was the native blue checkboxes.
