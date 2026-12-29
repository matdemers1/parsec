# The keep-list

Everything the app could do before the redesign, and where it is now (PARSEC-T-38.5). Nothing was meant to go, so nothing here is unticked. `test/keepList.test.ts` holds it to that: a route a page uses must have a row, a row must be for a route a page uses, and each control's words below must still be in the file beside it.

Routes only scripts, relays or Home Assistant use are listed in that test, each with why.

## Settings and controls without a route of their own

| | What | Was on | Now on | Its words | In |
|---|---|---|---|---|---|
| ✓ | Pick which pieces to see: filament, printer, how they print, order | Parts | Project › Pieces | `Only fits some printers` | `pages/project/Pieces.tsx` |
| ✓ | Pieces too big for every printer | Parts | Project › Pieces, Needs a look | `Too big for every printer here` | `pages/project/Pieces.tsx` |
| ✓ | Standard or Strength, and back to the project's own | Parts | Project › Pieces | `prints as the project does` | `pages/project/Pieces.tsx` |
| ✓ | Print without a brim | Parts | Project › Pieces | `label="Brim"` | `pages/project/Pieces.tsx` |
| ✓ | Make holes wider | Parts | Project › Pieces | `Make holes wider by` | `pages/project/pieceWindows.tsx` |
| ✓ | Order plates by filament runs or by the build | Project settings | Project › Settings | `Fewer filament changes` | `pages/project/Settings.tsx` |
| ✓ | Like parts together, big runs on their own | Project settings | Project › Settings | `All of a piece at once` | `pages/project/Settings.tsx` |
| ✓ | Pack by outline | Project settings | Project › Settings | `Tighter` | `pages/project/Settings.tsx` |
| ✓ | Gap between pieces, look ahead, hours per plate, nozzle, scale | Project settings | Project › Settings | `Gap between pieces` | `pages/project/Settings.tsx` |
| ✓ | See the new plates before keeping a change | Project settings | Project › Settings | `See the new plates` | `pages/project/Settings.tsx` |
| ✓ | Download a copy of the project | Project settings | Projects, project menu | `Download a copy` | `pages/Projects.tsx` |
| ✓ | Get a plate's 3MF | Plates | Today, Project › Plates | `Get its 3MF` | `components/plates.tsx` |
| ✓ | Start a plate from here | Plate | Today, Project › Plates | `Start it from here` | `components/plates.tsx` |
| ✓ | Glued and dry fitted counts | Booklet | Project › Booklet | `dry fitted` | `pages/project/Booklet.tsx` |
| ✓ | Plastic so far | Project activity | Project › Activity | `gramsDone` | `pages/project/Activity.tsx` |
| ✓ | Hours: copy a day to others | Account | Settings › When you're around | `Copy to every weekday` | `pages/settings/Hours.tsx` |
| ✓ | Price of electricity | Account | Settings › You | `per kWh` | `pages/settings/You.tsx` |
| ✓ | Light, dark or follow the device | Sidebar | Settings › You | `label="Look"` | `components/Account.tsx` |
| ✓ | Printer error codes, explained | Printers | Printer page | `Look this code up on Bambu's wiki` | `pages/PrinterPage.tsx` |
| ✓ | Wi-Fi strength | Printers | Printer page | `Wi-Fi ${` | `pages/PrinterPage.tsx` |
| ✓ | Hours in the printer's life | Stats | Printer page, Stats | `In its life` | `pages/PrinterPage.tsx` |
| ✓ | Everything the printer sent | Printers | Printer page | `last full report` | `components/printerControls.tsx` |
| ✓ | Longest run of days | Stats | Stats | `Longest run of days` | `pages/stats/About.tsx` |
| ✓ | Estimates against what happened | Stats | Stats | `Against the slicer` | `pages/stats/About.tsx` |
| ✓ | Copy the printer's storage card now | Stats | Printer page | `Copy the card now` | `pages/PrinterPage.tsx` |
| ✓ | Your month in a few lines, to send | New | Stats › Your month | `Share it` | `pages/stats/Month.tsx` |
| ✓ | The settings a print was sliced with | Stats | Stats › One print | `meta?.settings` | `pages/stats/Print.tsx` |
| ✓ | Scan a box, take a photo or type the number | Filament shelf | Filament › Add spools | `Scan or type a barcode` | `components/Scanner.tsx` |
| ✓ | Magnet holes, refined holes, none | Bin maker | Library › Make a bin | `Magnet holes, 6 × 2 mm` | `lib/bins.ts` |
| ✓ | Thin, weighted or open grid floors | Bin maker | Library › Make a bin | `"skeletonized"` | `pages/library/Bin.tsx` |
| ✓ | Split long bins | Bin maker | Library › Kit | `Always in halves` | `pages/library/Kit.tsx` |
| ✓ | Raw message files on disk | Admin, Diagnostics | Admin › Server | `Raw messages on disk` | `pages/admin/Server.tsx` |
| ✓ | Find an action by name | New | Admin, search box | `Find or do anything` | `pages/Admin.tsx` |

Left out on purpose: the falcon page's line about hanging the model from a ceiling joist (its weight is on Activity), and the assembled-model and printer pictures.

## Everything a page asks the server for

The old page that did it, and the screen that does it now. "New" came with the redesign.

### Printers and the day

| | What | Was on | Now on |
|---|---|---|---|
| ✓ | `GET /api/printer-library` | Account, Printers | Add a printer, Settings › Connections, Printer page |
| ✓ | `GET /api/workspace` | Printers, Project overview, Projects, Home | On more than six pages |
| ✓ | `GET /api/today` | New | On more than six pages |
| ✓ | `GET /api/check-ins` | On more than six pages | On more than six pages |
| ✓ | `GET /api/schedule` | Everywhere (menu), Printers, Project overview, Projects, Home | On more than six pages |
| ✓ | `PUT /api/project/printers`: changed the printers {project} prints on | Plate, Project plates, Project settings | Project › Arrange a plate, Project › Plate, Project › Plates, Project › Settings, Look it over (new project, added files) |
| ✓ | `GET /api/printers` | On more than six pages | On more than six pages |
| ✓ | `GET /api/printers/live` | Common prints, Printers, Stats, Home, Account, Plate | On more than six pages |
| ✓ | `GET /api/printers/live/stream` | Common prints, Printers, Stats, Home, Account, Plate | On more than six pages |
| ✓ | `GET /api/printers/:id/camera/frame.jpg` | Printers | Printer page |
| ✓ | `GET /api/printers/:id/camera/stream.mjpeg` | Printers | Printer page |
| ✓ | `GET /api/printers/:id/sends/:sendId` | Common prints, Plate, Printers, Account | On more than six pages |
| ✓ | `GET /api/printers/:id/timelapses` | Common prints, Plate, Printers, Account | On more than six pages |
| ✓ | `GET /api/printers/:id/timelapses/:name` | Common prints, Plate, Printers, Account | On more than six pages |
| ✓ | `GET /api/printers/:id/timelapses/:name/thumbnail` | Common prints, Plate, Printers, Account | On more than six pages |
| ✓ | `GET /api/printers/:id/commands` | Printers | On more than six pages |
| ✓ | `GET /api/printers/:id/report` | Printers | On more than six pages |
| ✓ | `GET /api/printers/:id/lan` | Account, Printers, Common prints, Plate | On more than six pages |
| ✓ | `GET /api/printers/:id/connection/history` | Account, Printers, Common prints, Plate | On more than six pages |
| ✓ | `GET /api/relays` | Account, Printers, Common prints, Plate | On more than six pages |
| ✓ | `GET /api/bambu` | Account | Add a printer, Settings › Connections |
| ✓ | `GET /api/bambu/devices` | Account | Add a printer, Settings › Connections |
| ✓ | `GET /api/printers/:id/shares` | Account, Printers, Project settings | Printer page, Project › Settings |
| ✓ | `POST /api/printers/:id/command`: sent a command to {printer}: {label} | Printers | On more than six pages |
| ✓ | `POST /api/printers`: added the printer {name} | Account | Add a printer |
| ✓ | `PATCH /api/printers/:id`: renamed the printer {printer} | Printers, Account | Add a printer, Printer page |
| ✓ | `DELETE /api/printers/:id`: removed the printer {printer} | Account | Printer page |
| ✓ | `PUT /api/printers/:id/shares`: shared {printer} with {target} | Account, Printers, Project settings | Printer page, Project › Settings |
| ✓ | `PUT /api/printers/:id/groups/:groupId`: shared {printer} with the group {object} | Account, Printers, Project settings | Printer page, Project › Settings |
| ✓ | `DELETE /api/printers/:id/blocks/:blockId`: took back time blocked out on {printer} | New | Printers |
| ✓ | `POST /api/printers/:id/cleans`: cleaned {printer} | New | Printers, Printer page |
| ✓ | `DELETE /api/printers/:id/cleans/:cleanId`: took back a clean of {printer} | New | Printers |
| ✓ | `PUT /api/printers/:id/lan`: saved LAN settings for {printer} | Account | On more than six pages |
| ✓ | `DELETE /api/printers/:id/lan`: removed LAN settings from {printer} | Account | Printer page |
| ✓ | `PUT /api/printers/:id/connection`: switched {printer} from {from} to {to} | Account, Printers, Common prints, Plate | On more than six pages |
| ✓ | `PUT /api/printers/:id/relay`: set {printer} to use a relay | Account, Printers, Common prints, Plate | On more than six pages |
| ✓ | `POST /api/relays/pairing`: made a pairing code for a relay | Account, Printers, Common prints, Plate | On more than six pages |
| ✓ | `DELETE /api/relays/:id`: removed a relay | Account, Printers, Common prints, Plate | On more than six pages |
| ✓ | `POST /api/bambu/signin`: started signing in to Bambu | Account | Add a printer, Settings › Connections |
| ✓ | `POST /api/bambu/signin/code`: started signing in to Bambu | Account | Add a printer, Settings › Connections |
| ✓ | `POST /api/bambu/signin/token`: started signing in to Bambu | Account | Add a printer, Settings › Connections |
| ✓ | `POST /api/bambu/signin/resend` | Account | Add a printer, Settings › Connections |
| ✓ | `POST /api/bambu/signin/cancel` | Account | Add a printer, Settings › Connections |
| ✓ | `POST /api/bambu/check`: checked their Bambu account | Account | Add a printer, Settings › Connections |
| ✓ | `POST /api/bambu/devices/:serial/attach`: linked {printer} to a Bambu printer | Account | Add a printer, Settings › Connections |
| ✓ | `POST /api/bambu/devices/:serial/add`: added the printer {name} | Account | Add a printer, Settings › Connections |
| ✓ | `DELETE /api/bambu/printers/:id`: unlinked {printer} from Bambu | Account | Add a printer, Settings › Connections |
| ✓ | `DELETE /api/bambu`: unlinked a Bambu account | Account | Add a printer, Settings › Connections |
| ✓ | `GET /api/stats/jobs/:id` | Stats | Stats › One print |
| ✓ | `GET /api/stats/printers/:id/series` | Stats | Stats › About a printer or color |
| ✓ | `GET /api/stats/printers/:id/raw` | Stats | Printer page |
| ✓ | `GET /api/stats/printers/:id/raw/:file` | Stats | Printer page |
| ✓ | `POST /api/stats/printers/:id/sync`: copied the storage card of {printer} | Stats | Printer page |

### Projects

| | What | Was on | Now on |
|---|---|---|---|
| ✓ | `GET /api/project` | On more than six pages | On more than six pages |
| ✓ | `GET /api/overview` | Public page, Project activity | Project › Activity, Project › Filament, Project › Public page |
| ✓ | `GET /api/road` | New | On more than six pages |
| ✓ | `GET /api/parts` | Everywhere (menu), Materials, Parts, Plate, Project overview | On more than six pages |
| ✓ | `GET /api/queues` | Everywhere (menu), Plate, Import review, Project overview, Public page, Project plates | On more than six pages |
| ✓ | `GET /api/plates/:id` | On more than six pages | On more than six pages |
| ✓ | `GET /api/plates/:id/preview.bin` | Plate, Home | Project › Plate |
| ✓ | `GET /api/plates/:id/picture.png` | New | On more than six pages |
| ✓ | `GET /api/plates/:id/spots` | New | On more than six pages |
| ✓ | `GET /api/colours` | Colors, Import review, Materials, New project | Project › Filament, Project › Pieces, Add files, Project › Settings, Look it over (new project, added files) |
| ✓ | `GET /api/progress/pages` | New | Project › Booklet |
| ✓ | `GET /api/activity` | New | Project › Activity |
| ✓ | `GET /api/settings` | Everywhere (menu), Project plates, Project settings | Everywhere (sidebar), Project › Arrange a plate, Project › Plate, Project › Plates, Project › Settings |
| ✓ | `GET /api/renders/:file` | On more than six pages | On more than six pages |
| ✓ | `GET /api/stock` | Everywhere (menu), Project filament | Everywhere (sidebar), Project › Pieces, Project › Plate, Project › Plates, Project › Public page, Project › Filament |
| ✓ | `GET /api/posts` | Project activity | Project › Activity |
| ✓ | `GET /api/timeline` | Public page, Project activity | Project › Activity, Project › Public page |
| ✓ | `GET /api/photos/:file` | Project activity | Project › Activity |
| ✓ | `GET /api/steps` | Booklet, Project overview, Public page, Project activity | Everywhere (sidebar), Project › Activity, Project › Booklet, Project › Public page |
| ✓ | `GET /api/kits` | Steps board | Project › Kits |
| ✓ | `GET /api/hardware` | Steps board | Project › Kits |
| ✓ | `GET /api/sources` | Project settings | Project › Settings |
| ✓ | `GET /api/board` | Steps board, Project overview | Project › Booklet, Project › Steps |
| ✓ | `GET /api/stages` | Steps board | Project › Steps |
| ✓ | `GET /api/projects` | On more than six pages | On more than six pages |
| ✓ | `GET /api/materials` | On more than six pages | On more than six pages |
| ✓ | `GET /api/invites/:token` | Invite, Project settings | Invite, Project › Settings |
| ✓ | `GET /api/plates/:id/3mf` | Plate, Project plates, Project settings, Account, Printers, Common prints | On more than six pages |
| ✓ | `GET /api/uploads/:id` | Import, New project, Projects, Drop-off page | On more than six pages |
| ✓ | `GET /api/imports` | Import, New project | Add files, New project, Library › Add a print, Library › Inserts, Look it over (new project, added files) |
| ✓ | `GET /api/imports/:id` | Import review, New project | Add files, Project › Settings, Look it over (new project, added files) |
| ✓ | `GET /api/imports/:id/plan` | New project | Add files, Project › Settings, Look it over (new project, added files) |
| ✓ | `GET /api/members` | Project settings | Project › Settings |
| ✓ | `GET /api/share-links` | Project settings | Drop-off links, Project › Settings |
| ✓ | `GET /files/stl/:name` | Parts | Project › Pieces |
| ✓ | `GET /files/thumbs/:name` | Parts | Project › Pieces |
| ✓ | `GET /files/booklet` | Project settings | Project › Settings |
| ✓ | `GET /files/booklet/page/:file` | Booklet | Project › Booklet |
| ✓ | `GET /files/print-order` | Project settings | Project › Settings |
| ✓ | `GET /api/projects/setup` | Projects | New project, Projects |
| ✓ | `GET /api/dropoffs` | Everywhere (menu) | Everywhere (sidebar), Drop-off links, Project › Settings |
| ✓ | `GET /api/people` | Account, Printers, Project settings | Printer page, Project › Settings |
| ✓ | `POST /api/projects`: started the project {name} | Invite, New project | Invite, New project |
| ✓ | `PUT /api/projects/order`: changed the order of their projects | Projects | Projects |
| ✓ | `PATCH /api/project`: changed {project} | Projects, Project settings | Projects, Project › Settings, Look it over (new project, added files) |
| ✓ | `DELETE /api/project`: deleted the project {object} | Project settings | Project › Settings |
| ✓ | `GET /api/project/export`: downloaded an export of {project} | Project settings | Projects, Project › Settings |
| ✓ | `PATCH /api/settings`: changed the settings of {project} | Project settings | Project › Arrange a plate, Project › Plate, Project › Plates, Project › Settings |
| ✓ | `PUT /api/materials`: changed the filament of {project} | Materials, New project | Project › Filament, Project › Pieces |
| ✓ | `PUT /api/stages`: changed the stages of {project} | Steps board | Project › Steps |
| ✓ | `POST /api/setup/finish`: finished setting up {project} | New project | New project |
| ✓ | `DELETE /api/setup`: threw away a project they were setting up | New project, Projects | New project, Projects |
| ✓ | `POST /api/members`: added {target} to {project} | Project settings | Project › Settings |
| ✓ | `PATCH /api/members/:userId`: made {target} {role} in {project} | Project settings | Project › Settings |
| ✓ | `PUT /api/groups/:groupId`: shared {project} with the group {object} | Project settings | Project › Settings |
| ✓ | `DELETE /api/groups/:groupId`: stopped sharing {project} with the group {object} | Project settings | Project › Settings |
| ✓ | `DELETE /api/invites/:id`: revoked an invite link | Project settings | Project › Settings |
| ✓ | `POST /api/share-links`: made a drop-off link for {project} | Project settings | Drop-off links |
| ✓ | `PATCH /api/share-links/:id`: changed a drop-off link for {project} | New | Drop-off links |
| ✓ | `DELETE /api/share-links/:id`: turned off a drop-off link for {project} | Project settings | Drop-off links |
| ✓ | `POST /api/plan`: re-planned {project} | Plate, Project plates, Project settings | Project › Arrange a plate, Project › Plate, Project › Plates, Project › Settings |
| ✓ | `POST /api/plates/:id/:action{start|done|failed}`: marked a plate of {project}: {action} | Plate, Project plates, Project settings, Account, Printers, Common prints | On more than six pages |
| ✓ | `POST /api/plates/:id/send`: sent a plate of {project} to the printer | Common prints, Plate, Printers, Account | On more than six pages |
| ✓ | `POST /api/plates/:id/reprint`: asked for pieces of {project} to print again | Plate | Project › Plate |
| ✓ | `POST /api/plates/:id/check-in`: said how a plate of {project} went | On more than six pages | On more than six pages |
| ✓ | `POST /api/runs/:id/answer`: said what another print of a plate of {project} was for | New | Today, Printers |
| ✓ | `POST /api/plates/:id/hold`: changed a plate of {project} | New | Today |
| ✓ | `POST /api/plates/:id/dismiss`: changed a plate of {project} | Plate, Project plates, Project settings | Project › Plates |
| ✓ | `PUT /api/plates/:id/layout`: changed a plate of {project} | Plate | Project › Arrange a plate |
| ✓ | `POST /api/plates/:id/move`: changed a plate of {project} | Plate | Project › Arrange a plate |
| ✓ | `POST /api/plates/:id/printer`: changed a plate of {project} | Plate, Project plates, Project settings | Project › Arrange a plate, Project › Plate, Project › Plates, Project › Settings, Project › Booklet |
| ✓ | `POST /api/plates/:id/pin`: changed a plate of {project} | Plate | Project › Arrange a plate, Project › Plate, Project › Plates, Project › Settings |
| ✓ | `POST /api/events/:id/undo`: undid a change in {project} | Plate, Project plates, Project settings | On more than six pages |
| ✓ | `PATCH /api/parts/:elem`: changed a part of {project} | Parts, Plate | Project › Plate, Project › Pieces |
| ✓ | `PUT /api/parts/:elem/palette`: changed a part of {project} | Materials | Project › Filament, Project › Pieces |
| ✓ | `DELETE /api/parts/:elem`: deleted a part of {project} | Parts | Project › Pieces |
| ✓ | `PUT /api/colours/:lego`: changed the settings of {project} | Colors | Project › Filament, Project › Pieces |
| ✓ | `POST /api/colours/confirm`: changed the settings of {project} | Colors | Project › Filament |
| ✓ | `POST /api/posts`: posted an update in {project} | Project activity | Project › Activity |
| ✓ | `DELETE /api/posts/:id`: deleted an update in {project} | Project activity | Project › Activity |
| ✓ | `POST /api/steps/:n/:action{dryfit|glued|clear}`: marked progress in {project} | Booklet | Project › Booklet |
| ✓ | `POST /api/uploads`: added files to {project} | Import, New project, Projects, Drop-off page | On more than six pages |
| ✓ | `PUT /api/uploads/:id` | Import, New project, Projects, Drop-off page | On more than six pages |
| ✓ | `POST /api/uploads/:id/complete`: added files to {project} | Import, New project, Projects, Drop-off page | On more than six pages |
| ✓ | `POST /api/imports`: added files to {project} | Import, New project | Add files, New project, Library › Add a print, Library › Inserts, Look it over (new project, added files) |
| ✓ | `PATCH /api/imports/:id`: changed an import into {project} | New | Add files, Project › Settings, Look it over (new project, added files) |
| ✓ | `POST /api/imports/:id/picture` | New | Look it over (new project, added files) |
| ✓ | `PATCH /api/imports/:id/parts/:elem`: changed an import into {project} | Import review | Add files, Project › Settings, Look it over (new project, added files) |
| ✓ | `POST /api/imports/:id/drop`: changed an import into {project} | Import review | Add files, Project › Settings, Look it over (new project, added files) |
| ✓ | `POST /api/imports/:id/commit`: added an import to {project} | Import review | Add files |
| ✓ | `POST /api/imports/:id/discard`: threw away an import into {project} | Import review, New project | Add files, New project, Library › Add a print, Library › Inserts, Look it over (new project, added files) |
| ✓ | `POST /api/kits/print`: changed the kits printing in {project} | Kits | Library › Kit |
| ✓ | `DELETE /api/kits/:id`: changed the kits printing in {project} | Steps board | Project › Kits |
| ✓ | `POST /api/board/sections`: changed the board of {project} | Steps board | Project › Steps |
| ✓ | `PATCH /api/board/sections/:id`: changed the board of {project} | Steps board | Project › Steps |
| ✓ | `DELETE /api/board/sections/:id`: changed the board of {project} | Steps board | Project › Steps |
| ✓ | `POST /api/board/sections/:id/steps`: changed the board of {project} | Steps board | Project › Steps |
| ✓ | `PATCH /api/board/steps/:id`: changed the board of {project} | Steps board | Project › Steps |
| ✓ | `DELETE /api/board/steps/:id`: changed the board of {project} | Steps board | Project › Steps |
| ✓ | `PUT /api/board/arrange`: changed the board of {project} | Steps board | Project › Steps |
| ✓ | `POST /api/board/move`: changed the board of {project} | Steps board | Project › Steps |
| ✓ | `DELETE /api/board/unassigned/:elem`: changed the board of {project} | Steps board | Project › Steps |
| ✓ | `POST /api/board/steps/:id/mark`: marked progress in {project} | Steps board | Project › Steps |
| ✓ | `POST /api/progress/advance`: marked progress in {project} | Steps board | Project › Steps |
| ✓ | `PUT /api/progress`: marked progress in {project} | Steps board | Project › Steps |
| ✓ | `POST /api/invites/:token/accept`: used an invite link | Invite | Invite |
| ✓ | `GET /api/filament-colours` | Materials | Filament › Add spools, Project › Filament, Project › Pieces, Filament › First count |
| ✓ | `POST /api/filament-colours`: changed their filament colors | Materials | Filament › Add spools, Project › Filament, Project › Pieces |
| ✓ | `PATCH /api/filament-colours/:code`: changed their filament colors | New | Filament › Add spools, Project › Filament, Project › Pieces |
| ✓ | `DELETE /api/filament-colours/:code`: changed their filament colors | Materials | Filament › Add spools |
| ✓ | `POST /api/printer-blocks`: blocked out time for maintenance | New | Printers |
| ✓ | `GET /api/groups` | Account, Printers, Project settings | Printer page, Project › Settings |
| ✓ | `POST /api/projects/import`: brought in the project {object} from an export | Projects | New project, Projects |
| ✓ | `POST /api/diag/client` | Everywhere (menu) | Everywhere (sidebar) |
| ✓ | `POST /api/diag/report`: reported a problem | Everywhere (menu) | Everywhere (sidebar) |
| ✓ | `GET /api/share/:token` | Drop-off page | Drop-off page |
| ✓ | `GET /api/share/:token/pieces/:file` | New | Drop-off page |
| ✓ | `POST /api/invites`: made an invite link | Project settings, Admin, People | Admin › To do, Project › Settings |

### Filament and stats

| | What | Was on | Now on |
|---|---|---|---|
| ✓ | `GET /api/filaments` | Common prints, Bin maker, Kits, Filament shelf | On more than six pages |
| ✓ | `GET /api/shelf` | Filament shelf | On more than six pages |
| ✓ | `POST /api/shelf/start`: changed the filament shelf | Filament shelf | On more than six pages |
| ✓ | `POST /api/shelf/spools`: changed the filament shelf | Filament shelf | On more than six pages |
| ✓ | `PATCH /api/shelf/spools/:id`: changed the filament shelf | Filament shelf | On more than six pages |
| ✓ | `DELETE /api/shelf/spools/:id`: changed the filament shelf | Filament shelf | On more than six pages |
| ✓ | `POST /api/shelf/orders`: changed the filament shelf | New | On more than six pages |
| ✓ | `PUT /api/shelf/orders/:code`: changed the filament shelf | New | On more than six pages |
| ✓ | `POST /api/shelf/orders/arrived`: changed the filament shelf | New | On more than six pages |
| ✓ | `POST /api/shelf/scan` | Filament shelf | Filament › Add spools |
| ✓ | `POST /api/shelf/barcodes`: changed the filament shelf | Filament shelf | On more than six pages |
| ✓ | `DELETE /api/shelf/barcodes`: changed the filament shelf | Filament shelf | On more than six pages |
| ✓ | `GET /api/stats` | Everywhere (menu), Stats | Everywhere (sidebar), Printer page, Stats › About a printer or color, Stats |
| ✓ | `GET /api/stats/files/:id/thumb` | Stats | Stats › One print |
| ✓ | `GET /api/stats/files/:id/download` | Stats | Stats › One print |

### Library

| | What | Was on | Now on |
|---|---|---|---|
| ✓ | `PUT /api/project/libraries`: changed the libraries {project} uses | Project settings | Project › Settings |
| ✓ | `POST /api/parts/:elem/common`: changed the common prints | New | Library › Add a print |
| ✓ | `GET /api/common` | Everywhere (menu), Common prints | Filament › On the printers, Library › Add a print, Library, Library › One set, Library › Make a bin |
| ✓ | `GET /api/common/items/:id/download` | Common prints | Library › One set |
| ✓ | `GET /api/common/items/:id/picture.png` | New | Library |
| ✓ | `GET /api/common/items/:id/when` | New | Library › One set |
| ✓ | `GET /api/library/kits` | New | On more than six pages |
| ✓ | `POST /api/common/items`: changed the common prints | Common prints | Filament › On the printers, Library › Add a print, Library, Library › One set, Library › Make a bin |
| ✓ | `POST /api/common/items/:id/files`: changed the common prints | Common prints | Filament › On the printers, Library › Add a print, Library, Library › One set |
| ✓ | `PATCH /api/common/items/:id`: changed the common prints | Common prints | Filament › On the printers, Library › Add a print, Library, Library › One set |
| ✓ | `DELETE /api/common/items/:id`: changed the common prints | Common prints | Filament › On the printers, Library › Add a print, Library, Library › One set |
| ✓ | `POST /api/common/print`: printed a common print | Common prints | Filament › On the printers, Library › Add a print, Library, Library › One set |
| ✓ | `POST /api/common/items/:id/project`: added files to {project} | New | Library › One set |
| ✓ | `DELETE /api/common/plates/:id`: printed a common print | Common prints | Filament › On the printers, Library › Add a print, Library, Library › One set |
| ✓ | `GET /api/libraries` | Everywhere (menu), Bin maker, Model library, Project settings | On more than six pages |
| ✓ | `GET /api/libraries/:lib` | Kits, Model library | On more than six pages |
| ✓ | `GET /api/libraries/:lib/files/:id/thumb.png` | Add-ons, Bin maker, Kits, Model library | On more than six pages |
| ✓ | `GET /api/libraries/:lib/files/:id/preview.bin` | Add-ons, Bin maker, Kits, Model library, Plate, Home | Library › Fit a drawer, Library › One model |
| ✓ | `GET /api/libraries/:lib/files/:id/raw` | Add-ons, Bin maker, Kits, Model library, Plate, Home | On more than six pages |
| ✓ | `GET /api/libraries/:lib/zip` | Kits, Model library | On more than six pages |
| ✓ | `GET /api/libraries/:lib/kits` | Drawer planner, Bin maker, Kits | On more than six pages |
| ✓ | `GET /api/libraries/:lib/kits/:id` | Drawer planner, Kits | On more than six pages |
| ✓ | `POST /api/libraries/:lib/generate`: changed a model library | Bin maker | Library › Make a bin |
| ✓ | `POST /api/libraries/:lib/fill` | Bin maker | Library › Fit a drawer |
| ✓ | `POST /api/libraries/:lib/plan`: changed a model library | Drawer planner | Library › Fit a drawer |
| ✓ | `POST /api/libraries/:lib/addons`: changed a model library | Add-ons | Library › Inserts |
| ✓ | `PATCH /api/libraries/:lib/addons/:id`: changed a model library | Add-ons | Library › Inserts |
| ✓ | `DELETE /api/libraries/:lib/addons/:id`: changed a model library | Add-ons | Library › Inserts |
| ✓ | `PUT /api/libraries/:lib/colours`: changed a model library | Kits | On more than six pages |
| ✓ | `POST /api/libraries/:lib/recipe` | Kits | Library › Kit |
| ✓ | `POST /api/libraries/:lib/kits`: changed a kit | Drawer planner, Bin maker, Kits | On more than six pages |
| ✓ | `PUT /api/libraries/:lib/kits/:id`: changed a kit | Drawer planner, Kits | On more than six pages |
| ✓ | `DELETE /api/libraries/:lib/kits/:id`: changed a kit | Kits | On more than six pages |
| ✓ | `POST /api/libraries/:lib/kits/:id/new-project`: started the project {name} | Kits | Library › Kit |

### You and signing in

| | What | Was on | Now on |
|---|---|---|---|
| ✓ | `GET /api/auth/session` | Everywhere (menu) | Everywhere (sidebar) |
| ✓ | `GET /api/auth/reset/:token` | Reset password | Forgot password |
| ✓ | `POST /api/auth/login`: signed in | Sign in | Forgot password, Sign in |
| ✓ | `POST /api/auth/logout`: signed out | Everywhere (menu) | Everywhere (sidebar) |
| ✓ | `POST /api/auth/signup`: asked for an account | Invite, Sign up | Invite, Ask for an account |
| ✓ | `POST /api/auth/help`: someone asked for help signing in as {target} | New | Sign in |
| ✓ | `POST /api/auth/reset/:token`: set a new password from a reset link | Reset password | Forgot password |
| ✓ | `POST /api/auth/password`: changed their password | Account | Settings › Sign-in |
| ✓ | `POST /api/auth/totp/enrol`: started setting up an authenticator | Account | Set up two-step, Settings › Sign-in |
| ✓ | `POST /api/auth/totp/confirm`: set up an authenticator | Account | Set up two-step, Settings › Sign-in |
| ✓ | `GET /api/me/storage` | Account | Settings › Sign-in |
| ✓ | `GET /api/me/alerts` | Account | On more than six pages |
| ✓ | `GET /api/me/hands-on` | Account | Settings › When you're around, Settings › You |
| ✓ | `GET /api/me/power-rate` | Account | Settings › You |
| ✓ | `GET /api/me/tokens` | Account | Settings › Connections |
| ✓ | `GET /api/me/sessions` | Account | Settings › Sign-in |
| ✓ | `PATCH /api/me`: changed their own settings | Account | Settings › Sign-in, Settings › You |
| ✓ | `DELETE /api/me/sessions/:id`: signed out a session of {target} | Account | Settings › Sign-in |
| ✓ | `POST /api/me/sessions/end-others`: signed out their other sessions | Account | Settings › Sign-in |
| ✓ | `PUT /api/me/alerts`: changed their own settings | Account | Settings › Messages, Settings › Sign-in, Settings › You |
| ✓ | `POST /api/me/alerts/devices`: changed their own settings | Account | Settings › Messages, Settings › Sign-in, Settings › You |
| ✓ | `PATCH /api/me/alerts/devices/:id`: changed their own settings | New | Settings › Messages, Settings › Sign-in, Settings › You |
| ✓ | `DELETE /api/me/alerts/devices/:id`: changed their own settings | Account | Settings › Messages, Settings › Sign-in, Settings › You |
| ✓ | `POST /api/me/alerts/test` | Account | Settings › Messages, Settings › Sign-in, Settings › You |
| ✓ | `GET /api/me/away` | New | Printers › Schedule |
| ✓ | `POST /api/me/away`: said when they're away | New | Printers › Schedule |
| ✓ | `DELETE /api/me/away/:id`: took back a time away | New | Printers › Schedule |
| ✓ | `PUT /api/me/hands-on`: changed their own settings | Account | Settings › When you're around |
| ✓ | `PUT /api/me/power-rate`: changed their own settings | Account | Settings › You |
| ✓ | `POST /api/me/tokens`: made the API token {name} | Account | Settings › Connections |
| ✓ | `DELETE /api/me/tokens/:id`: revoked the API token {name} | Account | Settings › Connections |
| ✓ | `GET /api/me/export`: downloaded an export of {target}'s projects | Account | Settings › Sign-in |
| ✓ | `GET /api/admin/sessions` | Admin, Activity | Admin › One person, Admin › Sign-ins |
| ✓ | `GET /api/admin/tokens` | Admin, Activity | Admin › Activity, Admin › Sign-ins |
| ✓ | `GET /api/admin/alerts` | Admin, Activity | Admin › To do |
| ✓ | `DELETE /api/admin/sessions/:id`: signed out a session of {target} | Admin, Activity | Admin › Sign-ins |
| ✓ | `POST /api/admin/sessions/end-all`: signed everyone out | Admin, Activity | Admin › Sign-ins |
| ✓ | `DELETE /api/admin/tokens/:id`: revoked the API token {name} | Admin, Activity | Admin › Activity, Admin › Sign-ins, Admin › To do |
| ✓ | `POST /api/admin/tokens/revoke-all`: revoked every API token | Admin, Activity | Admin › Sign-ins |
| ✓ | `POST /api/admin/alerts/seen` | Admin, Activity | Admin › To do |
| ✓ | `PUT /api/admin/alerts/settings` | Admin, Activity | Admin › To do |

### Admin

| | What | Was on | Now on |
|---|---|---|---|
| ✓ | `GET /api/admin/users` | Admin, People | On more than six pages |
| ✓ | `GET /api/admin/invites` | Admin, People | Admin › To do |
| ✓ | `GET /api/admin/signin-help` | New | Admin › To do |
| ✓ | `GET /api/admin/users/:id/holdings` | Admin, People | Admin › One person |
| ✓ | `GET /api/admin/roles` | Admin, Access, Admin | Admin › Access, Admin |
| ✓ | `GET /api/admin/groups` | Admin, Access, Admin, People | Admin › Access, Admin › People |
| ✓ | `GET /api/admin/access` | Admin, Access | On more than six pages |
| ✓ | `GET /api/admin/directory` | Admin, Access | Admin › Access |
| ✓ | `GET /api/admin/security` | Admin, Instance, Admin, People | Admin › Rules |
| ✓ | `GET /api/admin/settings` | Admin, Instance, Admin, People | Admin › Rules, Admin › To do |
| ✓ | `GET /api/admin/audit` | Admin, Activity, Admin, People | Admin › Activity, Admin › One person |
| ✓ | `GET /api/admin/audit/filters` | Admin, Activity | Admin › Activity |
| ✓ | `GET /api/admin/diag/events` | Admin, Diagnostics | Admin › Reports |
| ✓ | `GET /api/admin/diag/health` | Admin, Diagnostics | Admin › Reports |
| ✓ | `GET /api/admin/diag/reports` | Admin, Diagnostics | Admin › Reports |
| ✓ | `GET /api/admin/diag/reports/:id` | Admin, Diagnostics | Admin › Reports |
| ✓ | `GET /api/admin/diag/summary` | Admin, Diagnostics | Admin, Admin › Reports |
| ✓ | `GET /api/admin/health` | Admin, Instance | Admin, Admin › Server |
| ✓ | `GET /api/admin/storage` | New | Admin › Server |
| ✓ | `GET /api/admin/backups` | Admin, Instance | Admin › Server |
| ✓ | `PATCH /api/admin/users/:id` | Admin, People | Admin › People, Admin › One person |
| ✓ | `POST /api/admin/users/:id/approve`: let {target} in as {role} | Admin, People | Admin › To do |
| ✓ | `POST /api/admin/users/:id/decline`: declined {email}'s request | Admin, People | Admin › To do |
| ✓ | `POST /api/admin/users/:id/sign-out`: signed {target} out everywhere | Admin, People | Admin › People, Admin › One person |
| ✓ | `POST /api/admin/users/:id/reset-link`: made a password reset link for {target} | Admin, People | Admin › One person |
| ✓ | `DELETE /api/admin/users/:id/totp`: removed {target}'s two-factor | Admin, People | Admin › One person |
| ✓ | `POST /api/admin/users/:id/unlock`: unlocked {target}'s sign-in | Admin, People | Admin › To do, Admin › One person |
| ✓ | `DELETE /api/admin/users/:id/bambu`: unlinked a Bambu account | Admin, People | Admin › One person |
| ✓ | `POST /api/admin/users/:id/hand-over`: handed {target}'s projects and printers to {to} | Admin, People | Admin › One person |
| ✓ | `DELETE /api/admin/users/:id`: deleted an account, with {projects} projects and {printers} printers | Admin, People | Admin › One person |
| ✓ | `GET /api/admin/users/:id/export`: downloaded an export of {target}'s projects | Admin, People | Admin › One person |
| ✓ | `GET /api/admin/users/export`: downloaded the list of {people} people | New | Admin › People |
| ✓ | `DELETE /api/admin/signin-help/:id`: closed {target}'s request for help signing in | New | Admin › To do |
| ✓ | `DELETE /api/admin/invites/:id`: revoked an invite link | Admin, People | Admin › To do |
| ✓ | `POST /api/admin/roles`: made the role {object} | Admin, Access | Admin › Access |
| ✓ | `PUT /api/admin/roles/:id`: changed the role {object} | Admin, Access | Admin › Access |
| ✓ | `DELETE /api/admin/roles/:id`: deleted the role {object} | Admin, Access | Admin › Access |
| ✓ | `POST /api/admin/groups`: made the group {object} | Admin, Access | Admin › Access |
| ✓ | `PATCH /api/admin/groups/:id`: changed the group {object} | Admin, Access | Admin › Access |
| ✓ | `DELETE /api/admin/groups/:id`: deleted the group {object} | Admin, Access | Admin › Access |
| ✓ | `PUT /api/admin/groups/:id/members/:userId`: added {target} to the group {object} | Admin, Access | Admin › Access, Admin › People |
| ✓ | `DELETE /api/admin/groups/:id/members/:userId`: took {target} out of the group {object} | Admin, Access | Admin › Access |
| ✓ | `PUT /api/admin/settings`: changed the sign-up settings | Admin, Instance | Admin › Rules |
| ✓ | `PUT /api/admin/security`: changed the security settings | Admin, Instance | Admin › Rules |
| ✓ | `GET /api/admin/audit/export`: exported the audit log | Admin, Activity | Admin › Activity |
| ✓ | `PUT /api/admin/audit/settings`: changed how long the audit log is kept | Admin, Activity | Admin › Activity |
| ✓ | `PATCH /api/admin/diag/reports/:id`: answered a problem report | Admin, Diagnostics | Admin › Reports |
| ✓ | `PUT /api/admin/maintenance`: turned on maintenance mode | Admin, Instance | Admin › Server |
| ✓ | `POST /api/admin/backups`: asked for a backup | Admin, Instance | Admin › Server |
| ✓ | `PUT /api/admin/backups/settings`: changed the backup settings | Admin, Instance | Admin › Server |
