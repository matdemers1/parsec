# Parsec API and MCP

Parsec's own web app runs on this JSON API. With a personal token, scripts and Claude can use it too (PARSEC-P-12).

## Tokens

Make one on **Account → API and Claude**. It is shown once; Parsec keeps only its SHA-256.

```
Authorization: Bearer pst_…
```

- **A token is you**, through your project roles: it sees what you see and changes what you can change.
- **Read only** tokens can only `GET`. **Read and change** tokens can do everything below.
- **Never, whatever the scope:** signing in, passwords and two-factor (`/api/auth/*`), tokens (`/api/me/tokens`), invites and
  members (`…/invites`, `…/members`), and printers' LAN access codes (`/api/printers/:id/lan`). Those stay in the browser.
- A bad, expired or revoked token is a `401` at once. Revoke from the same page.

Errors are `{ "error": "what went wrong" }` with a 4xx status. A private project you can't see is a `404`, not a `403`.

## Projects and you

| | |
|---|---|
| `GET /api/projects` | Projects you can see: `slug`, `name`, `kind`, `public`, `role` |
| `POST /api/projects` | `{ name, public?, printerIds? }` → `{ id, slug, name }`. Gets all your printers unless you list ids |
| `GET /api/printers` | Your printers: `id`, `code`, `model`, `bed` |
| `GET /api/filaments` | Filament codes and names (Bambu PLA Basic and others) |
| `GET /api/me/storage` | Your upload quota and what's used |

## One project: `/api/p/:slug/…`

Reads work for anyone who can see the project; changes need **edit** (settings need **owner**).

| | |
|---|---|
| `GET overview` | Progress, ETA, per-printer queued/printing/done (`n`, `seconds`, `grams`), grams by filament, parts too big to print |
| `GET queues?limit=N` | `{ printers: [{ code, name, printing[], queued[], recent[], live }] }`; a plate has `seq`, `filament`, `pieces`, `hours`, `grams`, `preset`, `step` |
| `GET parts` | Every part with size, quantity, preset, filament, fit, estimate, printed |
| `GET stock` | Per filament: `onHand`, `needNext`, `needAll` grams, `short` |
| `GET sources` | Models imported from elsewhere: `source { url, title, designer, license }`, `parts`, `committedAt` |
| `POST plates/:id/start` · `done` · `failed` | Check a plate off (the same undo window as the app) |

### Adding models

1. **Upload.** One request, raw bytes, streamed to disk (up to 2 GB, within your quota):

   ```bash
   curl -fsS --data-binary @"Drawer bins.3mf" -H "Authorization: Bearer $PARSEC_TOKEN" \
     "https://parsec.dormice.ai/api/p/office-storage/source-files?name=Drawer%20bins.3mf"
   # → { "path": "Drawer bins.3mf", "duplicate": false, "size": 1830211 }
   ```

   `.3mf`, `.zip`, `.stl` and `.csv` (a manifest of quantities, filaments and sections). The same bytes twice are noticed
   (`duplicate: true`, the existing path). For very large files there's the resumable upload the app uses
   (`POST uploads`, `PUT uploads/:id?offset=`, `POST uploads/:id/complete`).

2. **Start an import.** `POST imports` with `{ paths: [...], source?: { url, title?, designer?, license? } }`. Every part is
   measured, laid on its largest flat face and queued for slicing on Nebula. A Bambu project 3MF's plates become sections.
   Nothing is planned yet: it's a draft.

3. **Review.** `GET imports/:id`: each part's size, quantity, section, filament, preset, which printers fit it, and its
   sliced grams and hours (`slicing: "slicing"` until done, usually a minute or two). Change a part with
   `PATCH imports/:id/parts/:elem` `{ name?, qty?, preset?: "strength"|"standard", filament?, down?, section? }`, or take
   parts out with `POST imports/:id/drop` `{ elems: [...] }`.

4. **Commit** with `POST imports/:id/commit`: the parts join the project and the plates are re-planned. Or
   `POST imports/:id/discard`.

## MCP

`POST /mcp` speaks MCP (Streamable HTTP, stateless, JSON replies) with the same token:

```bash
claude mcp add --transport http parsec https://parsec.dormice.ai/mcp --header "Authorization: Bearer $PARSEC_TOKEN"
```

Tools call the routes above as you, so roles and the token's scope apply the same way. Read-only tokens see the read
tools only.

| Tool | Does |
|---|---|
| `list_projects`, `list_printers`, `list_filaments` | What there is |
| `create_project` | A new project (write) |
| `project_summary` | Progress, finish date, hours and kg left per printer, kg by filament, stock against need |
| `queue` | What each printer is printing and what's next |
| `list_files`, `upload_command` | Uploaded files; the exact `curl` line to upload a local file (token from `$PARSEC_TOKEN`) |
| `start_import`, `review_import`, `edit_import_part`, `drop_import_parts`, `commit_import`, `discard_import` | The import flow above (writes need a write token) |
| `model_sources` | Where a project's models came from |

### MakerWorld

Parsec never downloads from MakerWorld itself, and nobody signs in as you. Give Claude the model's link: it reads the
public page for the title, designer and license; you download the 3MF (one click, signed in); Claude uploads it with
`upload_command`, starts the import with the page as its `source`, and shows you the review (parts, time, filament) before
it commits anything.
