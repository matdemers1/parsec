# Contributing to Parsec

Thanks for wanting to help. Parsec is a small project run by one person, so a short message before a big change
saves us both time: open an issue first and say what you have in mind.

## Before you start

- **Read [AGENTS.md](AGENTS.md).** It is the briefing for anyone (person or coding agent) changing Parsec: setup, the
  commands, the definition of done, and the rules that keep accounts, printers and secrets safe.
- **Work against `canary`, not `main`.** Every change lands on `canary` and runs on the maintainer's own server for
  48 hours before it reaches `main`, which is what other installs pull. Open your pull request against `canary`.
- **Keep it small.** One change per pull request, with tests for what you changed. CI runs the same checks as
  `npm ci && npm run typecheck && npm run lint && npm test && npm run build`.
- **A user could notice it? Add it to the changelog.** A new version at the top of `CHANGELOG.md` and the same
  version in `package.json`, written for the person at the printer (AGENTS.md has the rules).
- **No personal details.** This repository is public. Leave out serial numbers, access codes, addresses, emails and
  anyone's real name; use made-up values in tests and examples.
- **Never test against a real printer by accident.** Run with no printers configured, or `PARSEC_WATCH=off`.

## The contributor agreement

Before your first pull request is merged you sign the [Contributor License Agreement](CLA.md) by leaving a comment;
a bot asks you to and records it. You keep your copyright. The agreement lets the maintainer offer Parsec as a hosted
service and, if ever needed, under other licences, and it promises that Parsec stays free to self-host (below).

## The self-hosting promise

Parsec may be offered as a paid hosted service. Whatever happens with that, the maintainer promises:

1. **Parsec stays free software.** The code in this repository stays under the AGPL v3 (or later), and every release
   of the hosted service is built from code that is published here.
2. **Self-hosted Parsec stays complete.** Planning, slicing, printer watching and control, sharing, libraries, stats
   and everything else in the app work on your own server, with no account, licence key or call home. Features are
   not moved into the hosted service only. The only things self-hosted Parsec lacks are the hosting itself (someone
   else running your server, backups and email) and what only makes sense on a shared server, such as billing.
3. **Your data is yours.** A hosted account can be exported and imported into a self-hosted Parsec at any time.
4. **No phoning home.** A self-hosted install sends nothing to the maintainer unless you turn on the optional install
   count (off by default; the README shows exactly what it sends).

If the promise ever has to change, the change is announced in this file and the changelog first, and code released
before it keeps the promise it was released under.
