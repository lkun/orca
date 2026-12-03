---
name: orchestration
description: >-
  Run work in separate OCC worker agents and get their results back. Use when
  the user invokes /orchestration, asks for OCC workers or supervision
  (monitor, task DAGs, ask/reply, decision gates), or asks to split,
  parallelize or fan out code changes across agents, worktrees or branches;
  use OCC workers for those. Also use when the work needs a different agent
  (such as Codex from Claude) or its own OCC workspace: "Have Codex (or
  Claude) review this and report back" means an OCC worker of that agent.
  Also use when you are a dispatched worker (a prompt with Task and Dispatch
  IDs: ask, worker_done). Unless the user asks for OCC workers or a named
  agent, searches, reads and research in your workspace stay with your own
  subagents, even in parallel. Use `occ-cli` to hand work off
  with nothing expected back ("hand off", "handover", "give this to another
  agent", "another worktree"), and for terminal control, shell commands,
  worktree management, and reading or waiting on terminals.
---

# OCC Orchestration

This discovery stub loads the version-matched guide from the OCC executable used for this session.

Never substitute a non-OCC subagent tool when the user asked for OCC orchestration.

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
OCC skills get orchestration
```

That prints the compact, version-matched guide for the exact binary that will handle your
next commands. It covers the normal local coordinator loop and dispatched-worker
obligations. For a conditional action gate such as remote placement, uncertain release
recovery, or expanded DAG work, load only the reference that gate names with
`OCC skills get orchestration --reference references/<file>.md`
(`--references` lists the names). If that binary rejects `--reference`, run
`OCC skills get orchestration --full` and read the named bundled reference before acting.

Use the selected executable's `--help` for commands or flags the guide does not cover. A
`runtime_unavailable` error is usually transient while OCC is busy or restarting: wait a few
seconds and retry the command. Before retrying a command that changes something, check whether
it already took effect, and reuse any request ID the error names. `OCC open` can bring OCC's
window to the front over the user's work, so never run it to retry a failed command. Run it only
when the user asks, or when OCC is really not running: `OCC status --json` reports
`result.app.running: false` and no `result.app.restarting`, or every command, `OCC status` included, still cannot connect
after about 30 seconds of retries. If a command fails with `runtime_access_denied`, your
sandbox blocked the connection: re-run it with escalated permissions, and do not run
`OCC open` or restart OCC. If `skills get` is unknown,
explain that updating OCC restores the guide; use `--help` for read-only discovery and do not
guess unsupported commands.
