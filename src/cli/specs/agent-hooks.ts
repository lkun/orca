import { AGENT_HOOK_CONSENT_ACTIVE } from '../../shared/agent-hook-listener/configuration/agent-hook-consent'
import type { CommandSpec } from '../discovery/command-spec'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'

const AGENT_HOOK_BASE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['agent', 'hooks', 'prepare-codex'],
    summary: "Prepare a WSL pane's OCC-managed Codex home before a shell launch",
    usage: 'occ agent hooks prepare-codex',
    allowedFlags: [...LOCAL_COMMAND_FLAGS]
  },
  {
    path: ['agent', 'hooks', 'status'],
    summary: 'Show whether OCC-managed agent status hooks are enabled',
    usage: 'occ agent hooks status [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['occ agent hooks status', 'occ agent hooks status --json']
  },
  {
    path: ['agent', 'hooks', 'off'],
    summary: 'Disable OCC-managed agent status hooks and remove local hook entries',
    usage: 'occ agent hooks off [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['occ agent hooks off']
  },
  {
    path: ['agent', 'hooks', 'on'],
    summary: 'Enable OCC-managed agent status hooks',
    usage: 'occ agent hooks on [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['occ agent hooks on']
  }
]

const AGENT_HOOK_CONSENT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['agent', 'hooks', 'question'],
    // Never listed: the question's own output names the answer command, so help stays as it was.
    hidden: true,
    summary: 'Show the hook install question OCC has to ask, for one agent or for whole hosts',
    usage:
      'occ agent hooks question (--agent <id> | [--environment <name> | --hosts all]) [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'agent', 'hosts'],
    notes: [
      'Without --agent it reads the one question a host holds for all its agents: this computer, a paired server with --environment, or all of them with `--hosts all`. The output names the exact answer command for each choice.',
      'Exit codes: 0 means there is nothing to ask, or the question was just answered at the terminal; 10 means a question is open and unanswered. With --json, or without a terminal, it never asks, so 0 and 10 match the `open` field (false and true).',
      'At a terminal the question is asked there and no answer means Not now. Not now leaves the question open although that run exits 0; read `open` with --json to check.'
    ],
    examples: [
      'occ agent hooks question --agent claude --json',
      'occ agent hooks question --hosts all --json'
    ]
  },
  {
    path: ['agent', 'hooks', 'answer'],
    hidden: true,
    summary: "Record the user's answer to the hook install question",
    usage:
      'occ agent hooks answer --choice install|install-all|not-now|dont-ask-again [--agent <id>] [--environment <name> | --hosts all] [--question <id>] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'agent', 'choice', 'hosts', 'question'],
    notes: [
      'Run only with the choice the user gave; never choose for them.',
      'Use the command the question printed: its --question ids limit the answer to the questions that were shown.',
      'Safe to repeat: a host that already has an answer keeps it and says so. It exits 0 and reports each host as answered, already answered, no question, or unreachable.'
    ],
    examples: [
      'occ agent hooks answer --agent claude --choice install',
      'occ agent hooks answer --hosts all --choice not-now --question <ids>'
    ]
  }
]

export const AGENT_HOOK_COMMAND_SPECS: CommandSpec[] = [
  ...AGENT_HOOK_BASE_COMMAND_SPECS,
  ...(AGENT_HOOK_CONSENT_ACTIVE ? AGENT_HOOK_CONSENT_COMMAND_SPECS : [])
]
