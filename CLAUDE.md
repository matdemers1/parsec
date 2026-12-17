@AGENTS.md

## Claude Code only

- Before starting a task, call `foreman_brief PARSEC` (Foreman MCP) and follow its guidelines (GL-…); read one in
  full with `foreman_get`. Task and requirement IDs from there go in code comments (`PARSEC-T-…`) and commit subjects.
- Parsec exposes its own MCP server at `/mcp` (tools such as `list_projects`, `start_import`, `review_import`,
  `commit_import`; see `docs/API.md`). Those tools act on the live site: never `commit_import` or create a project
  the owner did not ask for.
