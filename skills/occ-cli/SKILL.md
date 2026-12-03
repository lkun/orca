---
name: occ-cli
description: >-
  Operate OCC-managed worktrees, folder contexts, terminals, repos, automations, worktree
  comments, and OCC's embedded browser through the `occ` CLI. Use when the user says
  "$occ-cli", "OCC worktree", "child worktree", "spawn codex/claude in a worktree",
  "read/wait/send OCC terminal", "handoff" / "handover" / "give this to another agent",
  "ask/tell/message another agent" (including an agent on a paired OCC server), or
  "OCC browser". Also use for opening, testing, screenshotting, or checking how a local or
  external web page renders while working in OCC, unless the user or project names another
  browser tool; plain HTTP or API calls (curl, fetch) do not need it. Prefer it over raw git
  worktree, ad hoc PTYs, or Computer Use when OCC state is involved. Use Computer Use only
  when a visible window needs GUI control that a CLI, filesystem, or API cannot do.
---

# OCC CLI

This discovery stub loads the version-matched guide from the OCC executable used for this session.

## Resolve the CLI for this session

Choose the executable once and reuse it for every later command:

- If the `OCC_CLI_COMMAND` environment variable is set, use its value. OCC exports it
  in sessions it starts when it knows their executable, such as WSL terminals and agent
  chats.
- Otherwise, in a dev checkout whose session exposes `OCC_DEV_REPO_ROOT`, use `occ-dev`.
- Otherwise, on Linux outside an OCC-managed terminal, use `occ-ide`. Never run bare
  `occ` there — outside OCC's terminals it normally resolves to the
  GNOME OCC screen reader (`/usr/bin/occ`) and starts speech on the user's machine.
- Otherwise, use `occ`.

Below, `OCC` is a placeholder for the executable you resolved. Substitute it before
running anything; do not create a shell variable or run `OCC` literally. This works the
same way in POSIX shells, PowerShell, and cmd.exe.

If the selected executable cannot run, report its exact error and stop. Do not fall through
to another executable, which could silently target a different OCC build. Exception: on
Windows, when `OCC_CLI_COMMAND` or `OCC_TERMINAL_HANDLE` is set (OCC supplied the
executable), a sandboxed shell that reports it as not recognized or access denied before
OCC itself runs cannot read OCC's install. Re-run that command, and later OCC commands,
with escalated permissions before giving up.

## Load the version-matched guide before running OCC commands

```text
OCC skills get occ-cli
```

Run `skills get` as shown, without `--json`: `--json` packs the guide into one escaped line.
If your tool cuts the middle out of the guide, read only the missing line range rather than
loading the whole guide again. Prefer `--json` for other commands. Use the selected
executable's `--help` for commands or flags the guide does not cover. A
`runtime_unavailable` error is usually transient while OCC is busy or restarting: wait a
few seconds and retry the command. Before retrying a command that changes something, check
whether it already took effect, and reuse any request ID the error names. `OCC open` can
bring OCC's window to the front over the user's work, so never run it to retry a failed
command. Run it only when the user asks, or when OCC is really not running:
`OCC status --json` reports `result.app.running: false` and no `result.app.restarting`, or every command, `OCC status`
included, still cannot connect after about 30 seconds of retries. If a command fails with
`runtime_access_denied`, your sandbox blocked the connection: re-run it with escalated
permissions, and do not run `OCC open` or restart OCC. If `skills get` is unknown, explain
that updating OCC restores the guide; use `--help` for read-only discovery and do not guess
unsupported commands.
