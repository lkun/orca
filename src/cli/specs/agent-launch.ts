import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const AGENT_LAUNCH_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['agent', 'launch'],
    summary: 'Start an agent in an existing workspace, as a chat or a terminal',
    usage:
      'occ agent launch --agent <id> [--worktree <selector>] [--prompt <text>] [--model <id>] [--effort <level>] [--surface chat|terminal] [--focus] [--retry-launch <operationId>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'agent',
      'worktree',
      'prompt',
      'model',
      'effort',
      'surface',
      'focus',
      'retry-launch'
    ],
    notes: [
      'Starts the agent the way a new agent tab does: as a chat when your Chat | CLI choice for the agent is Chat and the agent and host support it, otherwise as a terminal. The result says which (`outcome.kind`) and why (`receipt.detail`).',
      '--surface chat|terminal picks for this launch instead of your setting. --surface terminal always runs the agent CLI; --surface chat is refused when OCC can establish before starting anything that this agent cannot open as a chat there. If support cannot be checked, the launch can fall back to a terminal. If chat becomes unavailable after creating a workspace, OCC keeps the workspace, setup and default tabs, then opens a terminal; the receipt explains the fallback.',
      '--worktree defaults to the native folder workspace or worktree containing the current directory. For a new checkout with its agent, use `occ worktree create --agent`.',
      '--model takes a provider model id (OMP also takes its model roles and selectors) and --effort a reasoning effort for that model; --effort requires --model. Pi takes a `provider/id` model and maps --effort to `--thinking` (off, minimal, low, medium, high, xhigh, max). They apply to either surface.',
      'The tab opens without switching focus; pass --focus to switch to it.',
      'If the launch reply is lost, re-issue the same command from the same directory on the same host with --retry-launch <operationId> from the error. Never retry as a fresh launch; older hosts require inspecting the workspace first.'
    ],
    examples: [
      'occ agent launch --agent codex --json',
      'occ agent launch --agent codex --model gpt-6-astra --effort high --prompt "Write the design doc" --json',
      'occ agent launch --agent claude --worktree path:/projects/myapp --focus'
    ]
  },
  {
    path: ['agent', 'installed'],
    summary: 'List the agent CLIs installed on this host, with the IDs --agent takes',
    usage: 'occ agent installed [--worktree <selector>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree'],
    notes: [
      "Lists the agents OCC detects on the host that can start: ones turned off in Settings → Agents are left out, and ones set up there with a custom command are included. Each `id` is what `occ agent launch --agent` and `occ worktree create --agent` take; `default` marks the user's default agent.",
      'This lists installed agent CLIs, not running agents; use `occ agent list` for those.',
      '--worktree checks where that workspace runs agents, such as its SSH host or WSL distro. A stopped WSL distro is not started to check.'
    ],
    examples: ['occ agent installed --json', 'occ agent installed --worktree active']
  },
  {
    path: ['agent', 'models'],
    summary: 'List the provider model IDs an agent can use at launch',
    usage: 'occ agent models --agent <id> [--worktree <selector>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'agent', 'worktree'],
    notes: [
      'Use a listed model ID with --model in `occ agent launch` or `occ orchestration worker-start`. Find agent IDs with `occ agent installed`.',
      'Pass --worktree to read the catalog where that workspace runs agents. An OCC terminal uses its caller workspace by default. Other shells and explicitly selected remote servers use the connected host catalog.',
      'On the first query, OCC waits for the provider to list models. Some providers open a temporary discovery session. JSON includes result.models[].id, the catalog origin and its timestamp.'
    ],
    examples: [
      'occ agent models --agent antigravity --json',
      'occ agent models --agent pi --worktree current'
    ]
  }
]
