# Group A findings: public-home, signin, signup, public-progress, not-found, changes, account, common

Source paths are relative to `web/src`.
The surface tokens are neutral grey in both themes: dark 18/27/35/42, light 245/255/240/232 (index.css), with no slate or blue tint. The only tints come from project identity colours and the warning callout, and both are intended.

## public-home
(Signed out, `/` renders the sign-in page. The screenshots match signin pixel for pixel, so the sign-in findings below apply here too.)
- [S2] [page: SignIn ProductPanel] (phone) The product panel is `hidden lg:flex`, so anything narrower than 1024 px (phones and tablets) gets a bare sign-in form. Nothing on the page says what Parsec is, and the hero, demo schedule and three feature points disappear → below lg, show a short version above the form: the headline, one line of copy and the demo schedule strip.
- [S2] [page: SignIn ProductPanel] (all) Footer text "A dormice.ai resident." is hard-coded for every self-hosted install. The repo is public and AGPL, so other people's installs show the owner's domain → use `BRAND.domain` or a configurable footer, and hide it when unset.
- [S3] [page: SignIn POINTS] (all) "One schedule for both printers" assumes exactly two printers → "One schedule for all your printers".
- [S3] [page: SignIn] (phone) "Following Light freighter chandelier? See how far it has come →" is full teal on phone and sits right under the teal "Ask for an account" link. Two accent links compete, while desktop shows it muted in the footer → use muted text with hover teal on phone too, or move it to the bottom of the screen.

## signin
- [S2] [page: SignIn] (all) "Sign in with D3 Auth" shows as a disabled ghost button on any non-hosted install where OIDC isn't configured. Its tooltip, "Not set up yet: the D3 Auth client still has to be registered", is internal setup text. The button does nothing, and at 50 % opacity it is nearly invisible in light mode → hide the button and the "or" divider unless `session.oidcAvailable`, and show the setup hint only to admins in Settings.
- [S2] [shared: .input] (light) Light inputs are `surface-sunken` 240 on `surface-canvas` 245 with a 228 border, so the Email and Password fields barely separate from the page (well under 3:1 for the field boundary) → in light, use a white (raised) fill with `border-strong` (204) for inputs, or darken the input border token.
- [S2] [page: SignIn] (all) There is no "Forgot password?" link. Resets exist only as admin-made links (Admin → People), and the page never says so → add a muted line under Password: "Forgot it? Ask an admin for a reset link" (or the supportLine).
- [S3] [page: SignIn] (all) Password has no show/hide toggle, and neither does the TOTP code step → add an eye toggle; the code step is already well done (big mono field).
- [S3] [page: SignIn] (all) The fine print ("New here? Ask for an account") is 12 px muted. On phone it's the only way to sign up and it reads as a footnote → use 14 px (`text-sm`).

## signup
- [S2] [page: SignUp] (all) With no Turnstile key the form shows "Requests open once the human check is set up.", which is setup text, and the Send button stays disabled for good with no reason given → when signup can't work, show the invite-only state ("Accounts are invite only…"), and tell the admin about the missing key in Admin instead.
- [S3] [page: SignUp] (all) "Send request" stays disabled until Turnstile passes, and nothing near the button says why → add a hint under the button while `!human` ("Waiting for the human check…"), or keep the button enabled and show an error on submit.
- [S3] [shared: Turnstile] (phone) The widget is set to `size: "flexible"` but rendered as a short, half-drawn box about 350 px wide next to the full-width fields. (The red "For testing only" strip is from the audit's test site key, not a bug.) → re-check with the real key at 390 px. If it stays narrow, wrap it in a full-width container so it lines up with the fields.
- [S3] [shared: .input] (all) The textarea placeholder renders at 16 px, while labels are 12 px and the help text 14 px. `.input` has no font size, so it inherits 16 px, and the form jumps between three sizes → set `.input` to `text-sm` from `sm:` up and keep 16 px on mobile (that avoids iOS zoom).
- [S3] [page: SignUp] (all) The password rule is only in the label ("12+ characters"), and there's no live feedback → show a small counter or check under the field once the user starts typing.

## public-progress
- [S2] [page: PublicProgress] (all) `if (!ov.data || !qs.data || !info) return <Spinner />` means a failed request (project went private, server error, offline) shows "Loading…" forever → handle `isError` with "Couldn't load this project. Try again" and a retry button.
- [S2] [shared: ProjectFrame] (all) A visitor to an empty project still sees all seven tabs (Plates, Build, Parts, Colours, Filament, Activity). Each leads to an empty or gated page, and the message the visitor actually needs is in the Overview card → hide the tabs from visitors while `totals.parts === 0`, or show only Overview.
- [S3] [shared: ProjectFrame] (phone) The tab strip overflows: "Filamen" is clipped at the right edge, with no fade or scroll cue, and Activity is off screen → add a right-edge fade mask (or tighter `gap-4`) on overflow-x tab rows. Same component as the signed-in project tabs.
- [S3] [shared: ProjectFrame] (all) The "Public progress page" chip is shown to the public visitor, who is looking at that page, so it tells them nothing → show the visibility chip only to members, and show visitors something useful instead (e.g. "Updated 2 h ago").
- [S3] [shared: ProjectFrame `falcon`] (all) The disclaimer "A personal build log… Not affiliated with any toy company or film studio" is hard-coded for one project. It shows under an empty "No parts yet" card, where it reads oddly → move it to a per-project public note (project settings), or show it only once there are parts.
- [S3] [page: PublicProgress Days] (all) The four-week chart buckets days with a hard-coded `America/New_York` → use the owner's hands-on time zone (`draft.tz`) or the browser's.
- [S3] [page: PublicProgress] (all) Empty copy "Check back once the owner adds some." is fine, but the card is the only thing on a 900 px page → add the project's planned piece count or a "Sign in if you're working on it" link.

## not-found
- [S1] [page: main.tsx route `*`] (all) The 404 is only `<p className="text-muted">Nothing here.</p>`: no heading, no explanation, no way forward. A mistyped or stale link (an old /p/slug, a removed plate) looks like a broken blank page → use a proper empty state: a 28 px "Page not found" heading via PageHead, a line like "The link may be old, or the page was moved.", and buttons for Home and Projects.
- [S3] [shared: Layout phone tab bar] (phone) On the 404 the bottom tab bar highlights "More" as the active tab, though More was never opened → don't highlight any tab on unmatched routes.

## changes
- [S2] [page: Changes / CHANGELOG.md] (all) The "Behind the scenes" sections show operator internals to every user: `deploy/hosted/`, `parsec files reconcile`, `PARSEC_SECRET_KEY_OLD`, `PARSEC_INSTALL_PING=on`, "live on nebula for 48 hours", "the freighter's parts list, booklet map", Cloudflare tunnel headers, migrations → hide "Behind the scenes" for non-admins, or collapse it behind a `<details>` labelled "For people running Parsec". Keep it in CHANGELOG.md.
- [S2] [shared: page header] (all) The h1 here is `text-2xl` (24 px) in a centred `mx-auto max-w-3xl` column, while Settings and Common prints use `PageHead` (28 px), left-aligned. Switching pages makes the title jump size and position → use `PageHead`, and either left-align the 3xl column or centre all reading pages the same way.
- [S3] [page: Changes] (all) This is one very long page: 5,300 px on desktop, 15,500 px on phone, 16 releases fully expanded → show the latest 3 releases expanded, collapse older ones to their version and date rows, and add "Show all".
- [S3] [page: Changes] (all) The section labels "New / Better / Fixed" use `.label` (12 px muted). They're the main scan anchors and read as footnotes → use 13–14 px semibold `text-fg-secondary`, or a small tone Pill (New = teal, Fixed = good).
- [S3] [page: Changes] (all) "See `integrations/home-assistant/`" and other repo paths are plain code spans, not links → link them to the repo, or say what to do in words.

## account (Settings)
- [S2] [page: Account nav] (phone) Below lg the section nav is hidden. The page runs about 10,500 px on phone, and nothing lets you jump to Alerts or API → on mobile, show the sections as a horizontal scrolling chip row (or a select) under the PageHead.
- [S2] [page: Account Security] (all) "Sign in with D3 Auth: not set up yet (the client has to be registered in the D3 Auth console)" is developer setup text shown to every user → show it only to admins, phrased as an action ("Not connected. Set up D3 Auth in Admin"), and hide it for everyone else.
- [S2] [page: Account PasswordForm] (all) The Current password and New password fields have placeholders but no labels. The text disappears as soon as you type, and screen readers get no accessible name → add visible `.label`s, or at least `aria-label`s.
- [S2] [shared: .btn disabled] (all, worst in light) `disabled:opacity-50` turns primary buttons ("Email me a code", Bark "Save", hours "Save", Electricity "Save") into a dark-teal button in dark mode, so they look like a different button style. In light mode they become pale teal with white text, about 2:1 contrast → give disabled buttons their own style (`bg-surface-control text-fg-muted`, no accent), so they clearly read as disabled.
- [S2] [shared: form labels] (all) One page uses four label styles: `.label` (12 px muted, e.g. sign-up), `text-sm font-medium` ("Bambu email"/"Bambu password"), inline `text-fg-secondary` ("Account region"), and placeholder-only (password, token name) → pick one (`.label` above the field) and use it in BambuAccount, PasswordForm, ApiAccess and PowerSettings.
- [S2] [page: Account ApiAccess] (all) The token "Revoke" button calls `revoke.mutate` directly, with no confirmation. A mis-tap kills Claude's token right away → confirm first ("Revoke 'Claude'? Anything using it stops working"), and use `.btn-bad` (it exists) instead of `btn-ghost text-bad`.
- [S2] [shared: small text buttons] (all) "×" (remove hours window) is `px-1` with an 18 px glyph, and "Add hours", "Copy to Tue–Fri", "Change" and "Remove" are bare 12 px text buttons, so the hit targets are well under 24 px → give them at least `min-h-8 px-2` and keep a visible hover/focus background.
- [S2] [page: HandsOnSettings] (phone) Each day wraps into the day name, then the window box, then an "Add hours" link under the box. That link sits right above the next day's name and looks like it belongs to the wrong day → on phone, put "Add hours" inside the day's box or on the same line as the day name, and add more space between days.
- [S3] [page: Account Appearance] (all) The Light card has no subtitle (`sub: ""`), so its content is vertically centred differently: the thumbnail and label sit about 12 px lower than Dark and Auto → give Light a subtitle ("Bright rooms"), or lay the card out as `flex flex-col justify-start`.
- [S3] [page: Account nav] (desktop) The side nav has no current-section state, and its labels don't match the cards it jumps to: "Sign-in & security" → "Sign-in", "API & Claude" → "API and Claude" → use the same strings, and highlight the current section on scroll.
- [S3] [page: Account Security] (all) "Authenticator (TOTP): off" uses jargon, and the banner above calls the same thing "Two-factor sign-in" → "Two-factor sign-in: Off", with an "Authenticator app" sub-line.
- [S3] [page: Account Storage] (all) "0 MB of 10.0 GB" still shows a teal sliver, because `Bar` forces 3 px whenever value > 0. On phone the label and value run together ("…you own 0 MB of 10.0 GB") → round the bar the same way as the text (or drop the min width under 0.5 %), and let the value wrap onto its own line below sm.
- [S3] [page: Account ApiAccess] (phone) The token row wraps as name and scope on one line, then Expires and "Make token" on a second line at uneven widths → below sm, stack all controls full width, with the button last.
- [S3] [page: Account ApiAccess] (all) "The reference is in the repo at docs/API.md" is plain text → link it to the docs.
- [S3] [page: AlertsSettings] (all) The event rows (Printer errors, Failed or stopped, Finished) are indented about 24 px under the Bark and Browser headings, but the Bark URL field and "Turn on for this browser" are not, so there are two left edges in one card → indent the controls to match, or drop the indent. Also, "HMS error" is Bambu jargon → "A printer error (HMS)".
- [S3] [page: PowerSettings] (all) "$" is hard-coded in front of the price field, and the value is set in monospace → use the locale's currency symbol, and tabular sans figures instead of mono.
- [S3] [shared: legacy tokens] (all) Account.tsx still uses the old aliases (`text-muted`, `text-teal`, `text-good`, `text-warn`, `bg-bg2`, `border-line`). In index.css `--ginger` points to teal and `--pink` to orange, a trap for future edits → move these files to the `fg-*`, `accent-*`, `status-*` names and delete the alias block once nothing uses it.

## common
- [S2] [page: Common] (all) `if (!q.data) return <Spinner />` means a failed `/api/common` request shows "Loading…" forever → add an error state with a retry.
- [S3] [page: Common] (all) The empty state is a text-only card saying "Add a .3mf, .stl or .zip…", while the "Add a print" button sits in a separate row above → put the primary button inside the empty card (centred), and drop the extra helper row while the list is empty.
- [S3] [page: Common] (all) The copy contradicts itself: the header says "print one next … in any filament", and the helper says "Each is sliced for PLA and PETG HF" → reconcile, e.g. "sliced for PLA and PETG HF; pick any loaded filament when you send".
- [S3] [page: Common] (all) The tab label "Run-out" is unclear → "Running low" (spools about to run out).
- [S3] [shared: tabs] (all) The tabs here (`px-4 py-2 font-semibold`, `role=tab`) look different from the project tabs (`gap-5`, no padding, medium weight on the active tab only, `NavLink`) and from LibraryTabs → make one Tabs component with one look and proper `tablist` semantics.
- [S3] [shared: Layout] (all) The sidebar highlights "Library", but the page shows no Library context: no LibraryTabs, since the install has no model libraries. Users can't tell how Common prints relates to the Library → always show the "Library · Common prints" header row (or a breadcrumb) on /common.

## Cross-screen patterns
- **Infinite spinner on error**: `if (!q.data) return <Spinner/>` in PublicProgress and Common, and Storage `return null` (it disappears on error). With no `isError` branch, any API failure looks like endless loading → add a shared `<QueryState q>` helper that renders Loading, then Error + Retry, then children.
- **Internal or setup text shown to users**: D3 Auth console and client registration (signin tooltip, Settings), "Requests open once the human check is set up", "Behind the scenes" ops notes on What's new, "docs/API.md", "A dormice.ai resident.", the one-project falcon disclaimer, the hard-coded New_York time zone. Hide these, or show them to admins only.
- **Inputs (`.input`)**: no font size (16 px against a 14 px UI), the field boundary nearly invisible in light (240 fill on 245 page), and `focus:outline-none` relying on a 1 px border colour change for focus. Fix the class once: `sm:text-sm`, a stronger light border or white fill, and a `focus-visible:ring-2 ring-accent-teal/40`.
- **Disabled buttons**: `opacity-50` on teal reads as a different button colour in dark and fails contrast in light. Give disabled buttons a neutral style.
- **Labels**: `.label`, `text-sm font-medium`, inline secondary text, and placeholder-as-label all appear across sign-up, Settings and Bambu. Standardise on `.label` above the field.
- **Page headers**: `PageHead` (28 px, left) vs Changes' own 24 px centred header vs ProjectFrame's 24 px h1. Use one heading scale.
- **Tabs**: three implementations (ProjectFrame NavLink tabs, Common's tablist, LibraryTabs), with different padding and weight. Phone overflow has no scroll affordance.
- **Empty states**: one muted sentence in a card (public progress, common) or a bare line (404), with the action elsewhere or missing. Use one shared `Empty` with a title, a line, and a primary action.
- **Small hit targets**: 12 px text buttons and the "×" glyph in Settings sub-sections.
- **Legacy colour aliases** (`text-muted`, `text-teal`, `bg-bg2`, and `--ginger` meaning teal) still used alongside the new tokens.

## Worth reusing
- The sign-in split layout (ProductPanel): the demo schedule strip built from project tokens re-themes correctly in both modes, and the feature list with tinted icon tiles is clean. It's a good template for the invite, reset and drop-off pages, and for a phone hero.
- `Segmented` (Bambu "Sign in here / Paste a token") is compact, theme-safe and has proper radio semantics. Use it for other either/or choices.
- The Appearance theme cards (live mini-previews, radiogroup) are a good pattern for any visual choice. Fix the alignment issue first.
- The "link card" pattern in Settings (Printers, Admin: title, one line, a ghost "Open X" on the right) keeps Settings short. Reuse it wherever a setting lives on another page.
- The What's new release cards, with a mono version, the date and a "This version" chip, are nicely scannable. The sidebar version + unseen dot is a good touch, though it should get an accessible label in the expanded sidebar too (it's `aria-hidden` there).
- The 2FA banner is consistent in both themes, with a clear single action.
- The TOTP code step on sign-in (large mono, centred, `one-time-code` autocomplete) is a good model for other code inputs.
