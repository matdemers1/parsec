# Changelog

What changed in Parsec, newest first. The app shows this file on its What's new page, and the version at the top must
match `version` in `package.json` (a test checks it). Each version lands on `canary` first and reaches `main` after 48
hours live (see the README's "Branches: canary and main").

Sections: **New** (something you can do that you couldn't before), **Better** (something that already worked, working
better), **Fixed** (a bug), **Behind the scenes** (nothing on screen changes). Write for the person at the printer.

## 1.30.0 — 2026-12-29

### Better

- **Every loaded spool says what plastic it is.** Under its color it now reads Bambu PLA Basic, Bambu PETG HF and so on,
  so two black spools can't be mistaken for each other. It's on the printer's page, Printers, Filament › In the printers,
  and when you pick a spool to print with. A spool without a Bambu tag shows the type set at the printer.
- **What to load next says its plastic too,** on Printers and Filament.
- **A printer watched through Bambu's cloud has a page made for reading.** No empty space for a camera and no controls that
  can't be used: the plate on the bed, what's loaded, and its temperatures, fans and settings on one page. A line at the
  top says it's view only, and how to switch if you want controls and the camera.

## 1.29.0 — 2026-12-29

### New

- **Say when you're away.** Under Printers › Schedule, or Settings › When you're around, add the days you're gone.
  What's printing finishes, nothing new is planned until you're back, and finish dates follow. The last plate before you
  leave is the longest its project has.
- **Take a printer out for maintenance.** Give it a start and an end, or leave the end open until you say it's back, with
  a note such as which shop has it. You're asked each time whether its plates move to your other printers or wait for it.
  Its card says it's down instead of offline.

### Better

- Maintenance can last up to 90 days instead of two weeks.
- When plates wait for a printer nobody knows the return of, the project's finish date says it leaves them out.

## 1.28.0 — 2026-12-29

### New

- **Pressing print again at the printer counts.** When a plate's file runs once more, it's counted for the next plate
  with the same pieces on that printer: that one starts, finishes, comes off your filament and asks how it came out.
- **If no plate like it is waiting, you're asked what the copy was for.** Say you needed more, it replaces a bad one, or
  it's just an extra. The filament it used comes off your shelf either way.

### Better

- **A print you started somewhere else keeps its printer busy.** Today, Schedule and finish dates wait for it to end, and
  the next plate says to clear the bed first. It shows under its own name, not with the next plate's picture.
- **A cloud printer that's switched off says so within moments.** One that goes quiet in the middle of a print is shown
  as offline after five minutes.

### Fixed

- **A plate marked as started no longer blocks its printer when something else is printing there.** It goes back in line
  if it never printed, or is done if it did.
- Prints started from MakerWorld or Bambu Handy were sometimes listed twice in Stats.
- Stats › Prints failed to open when a print was known only from your Bambu account.

## 1.27.2 — 2026-12-29

### Fixed

- **Printer message files no longer hold secrets.** The day-by-day files a printer's owner can download included its
  access code, camera keys and signed file links when the printer sent them. New messages are saved without them;
  everything else in them stays.

### Behind the scenes

- `parsec history scrub` counts the saved messages that still hold a secret, and `--fix` takes them out of the files.

## 1.27.1 — 2026-12-27

### Fixed

- **Checking a finished plate works for parts with long names.** The answer was refused with "send outcome (good or
  some)…", and the plate kept asking. Printing some of its pieces again failed the same way.

## 1.27.0 — 2026-12-27

### New

- **See why a plate waits.** On a project's Plates page, a plate that has other projects' plates ahead of it says how
  many. Pick it to see which projects they're from and why they go first.

### Better

- **Your project order wins over a printer's color.** A printer set to finish a color did all of it before anything from
  your other projects, even ones higher on your list. Now the color only decides the order inside its own project.
- Projects higher on your list also get the filament they need next before a lower one finishes its color with it.

### Fixed

- Schedule no longer says a plate goes first because of a due date when it was only ahead of a guest's plates.

## 1.26.1 — 2026-12-26

### Fixed

- **A plate downloaded for a two-nozzle printer prints from the nozzle its AMS feeds** (H2D, H2D Pro, H2C, X2D). It left
  the choice to Bambu Studio, which took the left nozzle even with the only AMS on the right. With an AMS on each side,
  each color goes to the side that has it loaded; when Parsec can't tell, Bambu Studio still chooses.
- **Large pieces are moved to where that nozzle reaches**, in the file you download and in plates sent from Parsec. A
  piece wider than 300 mm could sit where only the other nozzle reached its edge.

## 1.26.0 — 2026-12-26

### New

- **See how much of each filament color is printed** (a project's Filament tab, Printed so far). Every color it prints in
  has its percent, weight and pieces, the furthest along first. Finished colors stay on the list, and picking one that
  isn't finished shows its plates.

## 1.25.1 — 2026-12-26

### Fixed

- **The STL of a piece comes at the size it prints** (Pieces, Get the STL, and STL file on a piece). On a build printed
  bigger than its files, like the light freighter, it came at the original size, so a piece too big for the printers was
  cut at the wrong size. It now has the project's scale and the piece's own fit in it, ready to cut in Bambu Studio.
- An STL whose file name differs from its piece's, such as one ending in .STL, downloads instead of saying not found.
- **The light freighter's 63 doubtful booklet pages are checked.** 48 were right; the other 15 pieces moved to the page
  that first calls for them. How far you can build counts them there at once, and the plates follow at the next re-plan.
- Loading the light freighter's print order into a new install works again; it stopped with a database error.
- The light freighter no longer lists 33 pieces with no file. They're the figures, what they hold and the brick
  separator, and the ship uses none of them.

## 1.25.0 — 2026-12-26

### New

- **Choose each printer's color in the project** (Project settings, Printers): beside each printer, pick a color for it
  to print until it's finished. It prints all of that color first, ahead of your other projects, and the project's other
  printers leave the color to it.
- **Pause or resume a printer from Project settings**, on the same line. Its waiting plates go to the others.

### Better

- Color per printer is now set for each project instead of once for the whole printer. Colors you had already chosen
  carry over to the projects printing them, and the Color per printer button on Printers is gone. The color shown on a
  printer names its project and takes you there to change it.

## 1.24.0 — 2026-12-26

### Better

- **Pages open faster.** Today, Projects, Printers, Schedule, Filament and a project's own pages ask the database about
  a tenth as many questions as before, most of all when you have several projects.
- **A plate's 3MF downloads sooner.** It's made while you look at the plate, in about half the time, so Download usually
  has it ready.
- **One slow job doesn't hold up everything else.** Planning, drawing plates and making 3MFs used to stop every page for
  everyone until they were done. They now run beside the pages.
- **Plate pictures survive a new plan.** A plate that comes out the same keeps its picture and 3D view, where each new
  plan used to draw them all again.

### Behind the scenes

- On a busy server, Parsec's app, database and tunnel get the processor ahead of other containers, and
  the app may use up to 1.5 GB of memory, since more now happens at once.

## 1.23.2 — 2026-12-25

### Fixed

- **Plates for the H2D, H2D Pro, H2C and X2D open in Bambu Studio without a range error.** Each nozzle on these printers
  misses a strip at one side of the bed: on an H2D, one reaches 325 of its 350 mm. Plates are now planned inside what one
  nozzle reaches, and multi-color plates inside what both reach. A piece too wide for that shows as too big, and
  baseplates are cut to fit. Plates already in a queue stay as they are until you plan again; pinned ones stay as you
  made them.
- **Rearranging a plate says when its pieces are spread too wide for one nozzle,** and which to move, before you save.
  Sending a plate says when the tray you picked feeds the nozzle that can't reach all of it.

## 1.23.1 — 2026-12-23

### Fixed

- **Pages hold still on a slow connection too.** A page now waits as long as its answers keep coming in, where it used
  to show after about a second whatever was still missing, and a project's progress bar could then push the rest down.

## 1.23.0 — 2026-12-23

### New

- **Most Bambu boxes scan without asking.** 345 barcodes, for 244 of Bambu's colors, are built in: scan the box and the
  right spool, in the right size, is on your shelf. Barcodes you've named yourself always go first. If the list has one
  wrong, press Wrong filament, say what it is, and it goes by you from then on. Gradient and two-color spools are
  recognized by name, and you say which color to count them as. The list comes from the Open Filament Database.

## 1.22.1 — 2026-12-23

### Fixed

- **Pages hold still when you refresh.** Cards no longer jump around while a page loads: gray shapes stand where
  everything was the last time you had that page open, and the finished page takes their place in one go. That goes for
  the sidebar's printers and the notices at the top too, on a computer and on a phone. The first time you open a page in
  a browser it still shows a plain placeholder.

## 1.22.0 — 2026-12-23

The whole app, redrawn. Everything you could do before is still here, and old links and bookmarks lead to where
things are now.

### New

- **Today** is the first page. One big card says what to do at the printer right now, step by step, and moves to the
  next as you finish. Under it are the days ahead as visits: when to come by, what to clear, what to load, and when
  you're free. It also says which spools to have ready by when, and when waiting a little would save you a trip.
- **How you print** (Settings): from Bambu Studio, or straight from Parsec. From Bambu Studio is where everyone starts:
  every print button gives you the plate's 3MF to check and print, and Parsec sees it start. The other way stays in each
  plate's menu.
- **The schedule** looks one or two weeks ahead on the Printers page, with each printer's free time. Block out a time for
  maintenance or for a print of your own, and plates go around it.
- **Checking a plate** shows the plate itself: tap the pieces that failed, and go straight on to the next plate.
- **A project's bar** shows how far along it is and when each coming plate is done, however many plates there are.
- **Plan before you keep it**: changing how a project's plates are planned shows the new plates next to the old ones, and
  nothing changes until you say so.
- **Library** searches everything you can print again in one place, plans a drawer flat or in 3D with up to three colors
  of bin, and only makes a bin's file when you want it.
- **Stats answers questions**: are prints coming out right, what do they cost, which printer fails most, could you print
  more. Each answer opens its charts. Every print is in one table you can search and filter, and Your month sums a month
  up to share.
- **Finish times learn**: after eight prints, Parsec goes by how long each printer really takes.
- **Quiet hours** (Settings, Messages): messages wait while you sleep and come as one when the hours end. A failed print
  can still wake you. Off until you turn it on. Each phone and browser also picks what it hears about.
- **Drop-off links can end by themselves**, after a week, 30 or 90 days. One you turned off can be turned back on. Links you
  already made keep working.
- **"Forgot your password?" and "Lost your phone?"** on the sign-in page ask an admin for help.
- **Admin opens on what's waiting**, each with its answer on the row: people asking for an account, people who can't sign
  in, and things to check. Pick several people and change them in one go, export the list, and see what's taking up room
  on the server.

### Better

- **Printers** has a column for each printer: what it's doing, what's loaded, what's next and when it's free.
- **Projects** show what they look like, when they're done and what they wait for. A project's plates, pieces, filament,
  build steps and activity are tabs with search and filters where the lists get long.
- **New project** starts from your Bambu Studio 3MF: drop it, look it over, create it.
- **Filament** groups your shelf by kind, maker or color, with search and filters, and a bar for what you have against what
  you need. To buy lists spools by the day you need them.
- **The page people see when you share a project** shows every piece printed and still to come, what's on the printers and
  when it's done. Its link shows a preview in a chat. Your first name is on it only if you turn that on.
- **A friend's drop-off page** shows pictures and sizes before anything is sent, warns when a file is too big for your
  printers, and lists how what they've sent is doing.
- **Settings** is three short pages of rows, and says whether Home Assistant is connected.
- **Admin** is tables made for getting things done, and Command-K (Control-K) does admin things too: "reset dana",
  "invite", "back up now". Diagnostics is now Reports. Rules warns you before a change would lock someone out.
- Plates are called "Plate 4" everywhere, not #0004.
- Pages open faster: the first one sends a third as much to your browser, and the rest load as you go.
- Everything can be reached with a keyboard and read by a screen reader, and pages fit narrow windows and small phones.
- What's new can show only what's new, better or fixed.

### Fixed

- On a printer someone shared with you, the job history and live status gave away the name of a project you can't see,
  through the name of the file it printed. They no longer do.
- A shared project's page told visitors how much of each filament you own and what your other projects need, along with
  notes on failed plates and your own color list. It no longer does.
- A project's finish date now counts the plates that wait for filament you don't have yet.
- The sign-in page only goes on to an address inside the app.
- The activity log says which API token was made or revoked, where it used to say [redacted].

### Behind the scenes

- Browser tests go through a day of printing, a new project, a new spool, sharing and admin on every change, and pictures
  of every page are compared with the version before.
- A list of everything the old pages could do, with where it is now, is checked by a test.
- Ten database changes (057 to 061 and 063 to 067) run by themselves on the first start. They only add to what's there.
  Take a backup first, as always.

## 1.21.1 — 2026-12-23

### Better

- Parsec uses American spelling everywhere: color, gray, organize.

## 1.21.0 — 2026-12-23

### New

- **Color per printer** (Printers): give a printer one color to print until it's finished. It prints that color first,
  from every project, and your other printers leave the color to it, so you can fill an AMS with rolls of one filament
  and let it run from one to the next. Two printers can share a color. When a printer has no plates left in its
  color, it goes back to your usual order.

### Better

- A printer set to a color keeps printing it while the filament you have left covers the next plate, so part-used rolls
  get finished instead of waiting for more.

## 1.19.1 — 2026-12-22

### Fixed

- The shopping list and the filament shelf no longer count archived projects. Before, an archived project's unprinted
  plates still added spools to buy, and could hold back another project's plates by claiming the filament first.

## 1.19.0 — 2026-12-21

### New

- Every Bambu filament now comes with Bambu's own colors: PLA Matte, Silk, Silk+, Tough+, Translucent, PETG Basic,
  PETG Matte, ABS, ASA, TPU and the rest, about 320 colors across 48 filaments, named as Bambu sells them. Pick them
  in a part's color list, and a model you import matches its colors to them. Before, only PLA Basic and PETG HF had
  Bambu's colors and every other filament needed its colors added by hand. Gradient and multi-color spools aren't
  in the list yet; add those as your own colors.

### Fixed

- PLA Silk+ and PLA Tough+ are now their own filaments. Before, picking one printed with PLA Silk's or PLA Tough's
  profile.

## 1.18.0 — 2026-12-20

### Better

- **You can't miss the check after a print.** When a plate comes off the bed, a window opens wherever you are in the
  app and asks whether every piece came out right. It lists the pieces with their pictures: set how many failed and
  they print again, or say they all came out fine. With several plates waiting it goes through them one by one, for
  every project. Not at the printer? "Ask me in an hour" puts it off, and a banner stays at the top until it's done.
- **Print pieces again** is a button now, on every finished plate and under Recently done on Plates, instead of a small
  menu on each part.
- Saying a plate is all good after queuing a reprint by mistake takes the reprint back.

## 1.17.1 — 2026-12-20

### Fixed

- A server without a default project (a new install, or one whose first project was deleted) no longer asks for one
  on every page.

### Behind the scenes

- **Demo data**: `parsec demo` fills a fresh install with made-up people, printers, projects and two months of
  history in a couple of seconds, so every page has something to show, including the empty, busy and broken cases.
  For checking screens and for browser tests.

## 1.17.0 — 2026-12-20

### New

- Admin is rebuilt for running a server for a team, in four parts: People, Access, Activity and Instance.
- **Roles you make yourself.** Pick exactly what a role may do from a list of permissions, grouped by Projects,
  Printers, Workshop and Admin, and see every role side by side. The four built-in roles stay as they were, except that
  a Viewer who owns printers can now only watch them.
- **Groups.** Put people in a group, share a project or a printer with the whole group, and have the group give its
  members a role on top of their own.
- **Who can.** Pick a person, a printer or a project and see who can do what with it, and why.
- **A full audit log.** Every change anyone makes is written down: who, what, when, from where and on which project
  or printer. Search and filter it, open an entry for the details, export it as CSV or JSON, and choose how long it's
  kept. Nobody can edit or delete entries, not even in the database.
- **Alerts for admins**, for sign-up requests, repeated failed sign-ins, locked accounts, new admins, printer-capable
  API tokens and new printers. Mute the ones you don't want.
- **Security rules**: require two-step sign-in for admins or everyone (with time to set it up), a minimum password
  length, signing out after days unused, a longest session, a longest API token life, and locking an account after
  too many wrong passwords. Admins can unlock an account or reset someone's two-step sign-in.
- **Sessions and tokens** for everyone in one place, to end any of them, or all at once.
- **Offboarding**: see what someone owns, hand it to someone else, export their data, then remove the account. The
  audit log keeps what they did, without their email.
- **Health**: database, disk, backups, slicing, errors, imports and printers at a glance.
- **Backups you can see**: the backup service now runs from the app's own image, encrypts with a password if you set
  `BACKUP_PASSWORD`, reports in, and can be asked for a backup now. docs/RESTORE.md walks through putting one back.
- **Maintenance mode**: a banner for everyone and no changes except by admins, for before a restore or a move.
- **Export and import a project** as one file, to move it between servers or keep a copy, and **delete a project**
  from its Settings. Download everything of yours from Account → Your data.
- Invite links can give a role, and you can see and stop the site's open invite links.

### Better

- Account → Sign-in & security shows your role, where you're signed in (sign any of them out), and lets you change your
  name.

- Questions like "Delete this part?" are Parsec's own windows now, in your theme, and say what will happen. Esc closes
  them, and the keyboard goes back to where you were.
- If something doesn't load, the page says what and offers another try, instead of loading forever. Pages with nothing
  in them yet say what goes there and how to start.
- A part's actions (preset, fit, brim, supports, STL, delete) are in one Change menu on its card.
- On a phone, tables are lists you can read without scrolling sideways, small buttons are big enough to tap, and tapping
  a field no longer zooms the page.
- Times read one way everywhere, like "7h 57m" or "2d 4h", and plates have one number, like #0042.
- Black filament shows on the dark theme, and white on the light one: swatches, parts and the 3D view have an edge or a
  lighter background.
- It's clear which option is picked in a row of choices, which buttons are off, and what the keyboard is on.
- Switches take effect at once; checkboxes are choices you save. Both follow your theme.
- Tabs, headings and page widths match from page to page. A project's Queues tab is headed Plates, and its Build log
  Activity, like their tabs.
- Marking a spool empty doesn't ask first, as you can undo it.

### Behind the scenes

- Dialogs, menus, tables, tabs, empty and error states are shared pieces, and the old color names are gone.
- Every route's permission and audit entry come from one table, checked by a test. Migrations 054–056.
- New commands: `parsec backup run|loop|list|restore`, `parsec 2fa reset <email>` and `parsec unlock <email>`.

## 1.16.0 — 2026-12-20

### Better

- On a phone, a project opens on its name, status and "Print next plate", with the rest under Details, so each tab's
  content starts on the first screen. The tab you're on is always in view, and the strip fades where there's more.
- On a phone, Projects is a list of cards with status, progress, finish and due date, instead of a table that ran off
  the screen. The Schedule's jobs and the Materials list show full names too.
- The shopping list includes colors you have none of, with a link to add spools if they're already on your shelf.
- "Start" on a plate is now "Mark started": it never started the printer, it only notes that you did. Send is still the
  button that prints.
- A plate's pieces are listed by name, not by their internal id.
- Share on a project opens its people and invite links. Drop-off links stay on the Drop-offs page.
- A printer Parsec isn't watching says "Ready for next plate" instead of an amber "Free".
- An address that goes nowhere gets a proper page, with a way back.

### Fixed

- Filament: a color with no spools on the shelf now turns red when the next plates need it. Before, it was the one
  case the page didn't warn about. Plates are only held back for colors you keep on the shelf, as before.
- Schedule: the hands-on jobs give the time a plate is planned to start, the same as the timeline. They used to say
  "now" for plates planned for the morning.
- A link to a plate that was re-planned or removed says so, instead of loading forever.
- Stats no longer says there are no printers when there are some that aren't watched yet.
- Admin: an audit log that fails to load says so and offers another try, instead of "Nothing recorded yet".
- Panel titles and their notes no longer print over each other on a phone.

## 1.15.1 — 2026-12-20

### Better

- Home Assistant: the status-light blueprint can light several WLED segments at once, so a printer's part of a strip
  can be in pieces (say along the back of a shelf and again along the front). Automations made with one light keep
  working.

### Fixed

- Home Assistant: a printer that keeps printing with a warning showing (a loose belt, a dirty lidar) is `printing`,
  not `error`, so its status light no longer blinks red through a good print. The warning still shows in Needs
  attention and Error; `error` is now a print paused by a serious problem.

## 1.15.0 — 2026-12-19

### Better

- A big upload doesn't slow the app down for everyone else on parsecprint.com: reading files and laying out plates
  happen in a separate worker, and three slicers take one part each. If the work takes more than a minute and a half,
  the page waits for it rather than timing out.
- Uploads that are bigger than they say once unpacked (a "zip bomb"), or far bigger than any real model, are refused
  with a plain message instead of filling the server. Self-hosted installs keep much higher limits.
- Claude's upload command sends big files in 8 MB pieces, so they get through on parsecprint.com too.

### Fixed

- A restart in the middle of sending a plate used to leave it stuck on "sending". It now waits up to two minutes for
  sends to finish, and any send it still cuts off is marked failed, so you can send it again.

### Behind the scenes

- Everything to run the hosted edition on one box (`deploy/hosted/`): web and worker containers, slicers with no
  network and no privileges, Postgres ready for continuous backups (off until a bucket is set), a restore drill, and
  `parsec files reconcile` for after a restore. Hosted releases are built only from a build that's been live on nebula
  for 48 hours.
- Visitors' addresses (for sign-in limits and the audit log) are taken from Cloudflare's header only when the
  connection comes from the tunnel.
- Starting two copies at once can't run a migration twice.

## 1.14.0 — 2026-12-19

### New

- Home Assistant: an integration that brings your printers into Home Assistant through Parsec (status, progress, time
  left, temperatures, filament, errors, the chamber light), and a blueprint that shows a printer's status on a WLED
  light strip. See `integrations/home-assistant/`.

## 1.13.0 — 2026-12-19

### New

- After each print, Parsec asks how it came out. When a plate comes off the bed (the printer says it finished, or you
  mark it done), its page, Queues and Home say well done and ask: all good, or some pieces failed? Pick how many of
  each part failed and they go back in the queue to print again, in one go; the plate keeps them as printed. The
  finished-print notification opens the question. Turn it off per project in Settings → After each print.
- Claude can answer it too (`check_in_plate`).

## 1.12.0 — 2026-12-19

### New

- Admin → Diagnostics → Storage: how much space printer readings, logs and the raw message archive take, per printer
  per day.

### Fixed

- Adding a model library under a name someone else already uses is refused, instead of taking over their library.
- Hosted Parsec now has Bambu's filament colors from its first start.

### Behind the scenes

- Links that carry a secret (drop-off links, password resets, invites) are no longer written into the server's logs
  in full.
- Hosted Parsec's page security policy no longer allows Bambu's robot-check scripts, which it never uses.
- Stored secrets (printer access codes, two-step sign-in keys, Bambu sign-ins, drop-off links) now note which server
  key sealed them, so that key can be changed: set the new one, keep the old one in `PARSEC_SECRET_KEY_OLD`, run
  `parsec secrets reseal`.
- Weekly dependency update checks.
- The product's name, domain, support address and icon can be set in the server's settings, and every page, the
  installed app, notifications and messages use them. Unset, it's Parsec as before.
- An install count you can turn on (`PARSEC_INSTALL_PING=on`): once a day, a random id, the version, how many
  printers and the platform. Off unless you turn it on; the README shows exactly what's sent.
- A contributing guide, a contributor agreement for pull requests, and the self-hosting promise: Parsec stays free
  software and complete to run on your own server.
- Hosted Parsec carries none of this install's own build: a new hosted server starts with no projects or printers,
  its image leaves out the freighter's parts list, booklet map and slice tables, printer errors show their code and a
  link to Bambu's wiki, and the VAULT library reader is self-hosted only. Self-hosted Parsec is unchanged.

## 1.11.0 — 2026-12-18

### New

- The relay app. Run it on a Raspberry Pi or any computer at home (one install command, or Docker), open its setup
  page, pair it with the code from Settings → Relays, and add your printers: it finds them on the network, and you
  type each one's access code. Parsec then watches, controls and sends plates to them through it. The access codes
  and your printers' addresses stay on the relay.

## 1.10.0 — 2026-12-18

### New

- Relays: a small program on a computer at home that talks to your printers over your own network and keeps one
  connection out to Parsec, so Parsec can watch, control and send plates to printers it can't reach itself (hosted
  Parsec, or a server away from home). Pair one in Settings → Relays with a one-time code, then pick it in a
  printer's connection settings. Your printers' access codes stay on the relay. The relay app itself comes next.

### Fixed

- A second printer of the same model (an "A1-2") now starts and finishes its plates by itself when it prints them,
  like the first one always did.

## 1.9.0 — 2026-12-18

### New

- Hosted Parsec keeps many customers apart on one server: new project addresses get a short random ending, nobody
  sees a list of anyone else's projects, and the site's root has no project of its own.

### Fixed

- Colors you add are yours and your projects': nobody else's project, drop-off page or spool matching picks them
  up, and their codes don't work on anyone else's shelf.
- A public project's queues say a printer is busy with "another project" unless you can open that project.

## 1.8.0 — 2026-12-18

### New

- Plans on hosted Parsec. Basic plans, slices and tracks prints; Farm adds live printers, up to an allowance (10
  unless the admin sets another). A printer goes by its owner's plan, so someone it's shared with gets the owner's.
  Admins set each person's plan in Admin → People, and Settings → Plan shows yours. Moving someone to a smaller
  plan switches their newest live printers off to fit. Self-hosted Parsec has no plans and nothing changes there.

## 1.7.0 — 2026-12-18

### New

- A hosted edition, for running Parsec as a service. It plans, slices and tracks plates like any Parsec, but never
  connects to printers itself and never signs in to Bambu: printers are added by model, and plates are downloaded and
  printed from Bambu Studio or Handy. Printers will connect through a small relay on your own network. Self-hosted
  Parsec, the default, is unchanged and keeps everything.

### Behind the scenes

- `/healthz` and the session say which edition a server is and what it can do with printers.

## 1.6.0 — 2026-12-18

### New

- A What's new page with this changelog, and the version in the sidebar and the account menu. A dot on the version
  means there are changes you haven't looked at yet.

### Behind the scenes

- `/healthz` reports the version, so you can tell which build a server is running.

## 1.5.0 — 2026-12-18

### New

- Filters on the Plates page: by filament, by weight ("at most 180 g") and "Fits what's loaded", which keeps the
  plates the printer's AMS already has enough filament for (a spool of each filament with 10% to spare). Use it to
  start a plate out of build order without changing spools. The filters are part of the page address, so you can
  bookmark them.
- Each printer on the Plates page lists what it has loaded when a filter is on.

### Behind the scenes

- Two branches: the home server runs `canary`, and `main` (what other installs pull) follows after a build has been
  live for 48 hours with CI passing. Deploys refuse anything but a clean, pushed `canary`, and each one is tagged
  `deployed/<time>`.

## 1.4.0 — 2026-12-18

### New

- Two more choices under Settings → Planner → Plate contents: **Own plates for big runs** (a part with at least N
  pieces never shares a plate; smaller parts still share) and **One part per plate**.

## 1.3.0 — 2026-12-18

### New

- **Like parts together**, a project setting: each plate holds as much of one part as fits, and a part prints in one
  run of plates instead of a few pieces at a time through the build. Spare room fills with other parts of the same
  filament. Build steps are ignored, so use it when you'd rather print everything and assemble later.

## 1.2.0 — 2026-12-18

### New

- Fit zones: shrink only part of a part, such as a connector's male pins, and leave the rest (its hole) as it is. Set
  on the part; the plates re-plan with it.

## 1.1.0 — 2026-12-18

### New

- Any Bambu filament, not just PLA Basic: a filament picker with every line Bambu Studio knows, grouped by maker and
  type.
- Your own colors, with a price per kg, on the Materials page.
- Nozzles per printer (size and type). A printer that can't take a project's filament sits it out, and the Plates page
  says why.
- Multi-color models keep their colors: painted and multi-part 3MFs slice in all their filaments, go on plates with
  the same filaments, send with an AMS tray per filament and charge each spool its own grams.
- Two-nozzle printers with two AMS units: Parsec works out which nozzle each AMS feeds and keeps the prime tower's
  corner free.
- Plates open in 3D, in their colors, on the printer's bed.

### Fixed

- Multi-filament files the slicer refused ("Flush volumes matrix do not match").
- Material totals that counted only a multi-color part's first filament.

## 1.0.0 — 2026-12-16

The first numbered version. Everything before it is in the git history.

### New

- Parsec is open source, under the AGPL-3.0.
- Electricity in each print's cost on Stats, estimated from the heater readings (Settings → Electricity sets your
  price per kWh).

### Fixed

- Plates not showing as printing when the printer reports the job name twice.
