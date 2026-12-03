/** How this copy of OCC was installed; decides the last step the user takes to delete the app. */
export type OCCUninstallInstallKind =
  | 'mac-app'
  | 'mac-homebrew'
  | 'windows-installer'
  | 'linux-appimage'
  | 'linux-package'
  | 'unknown'

/** One part of the cleanup, run in this order. */
export type OCCUninstallStep =
  | 'agent-hooks'
  | 'cli-command'
  | 'background-service'
  | 'hook-scripts'
  | 'ssh-hosts'
  | 'terminal-daemon'

export const OCC_UNINSTALL_STEPS: readonly OCCUninstallStep[] = [
  'agent-hooks',
  'cli-command',
  'background-service',
  'hook-scripts',
  'ssh-hosts',
  // Last, so no other step depends on it; it ends the user's open terminals.
  'terminal-daemon'
]

/**
 * `kept-shared`: another OCC build still uses it, so it stays.
 * `needs-user`: OCC can't do it from here (an offline SSH host); the entry names what to run.
 */
export type OCCUninstallEntryState = 'present' | 'removed' | 'kept-shared' | 'needs-user' | 'error'

/** A file OCC changes; `occData` is set when it sits in OCC's own data folder. */
export type OCCUninstallPath = {
  /** The full path, with the home folder shown as `~`. */
  path: string
  /** `relative` is the part after the account home or the data folder. */
  occData: { kind: 'codex-account' | 'app-data'; relative: string } | null
}

export type OCCUninstallAgentEntry = {
  agent: string
  /** Every file OCC changes or deletes for this agent. */
  paths: OCCUninstallPath[]
  state: OCCUninstallEntryState
  /** One short line, e.g. "Permission denied". */
  detail: string | null
}

export type OCCUninstallHostEntry = {
  hostId: string
  label: string
  connected: boolean
  state: OCCUninstallEntryState
  detail: string | null
}

export type OCCUninstallSimpleEntry = {
  /** What the row shows on the right: a path, a command name, or a service label. */
  location: string
  state: OCCUninstallEntryState
  detail: string | null
}

/** What would change, and after a step runs, what did. Steps with nothing to do are null or empty. */
export type OCCUninstallPlan = {
  installKind: OCCUninstallInstallKind
  agents: OCCUninstallAgentEntry[]
  cliCommand: (OCCUninstallSimpleEntry & { commandName: string }) | null
  backgroundService: OCCUninstallSimpleEntry | null
  hookScripts: OCCUninstallSimpleEntry | null
  hosts: OCCUninstallHostEntry[]
  /** This machine's terminal daemon, present only while one is running; stopping it ends open terminals. */
  terminalDaemon: OCCUninstallSimpleEntry | null
  /** Set when another OCC build (stable, RC or dev) still uses the shared hooks. */
  otherOCCBuildName: string | null
  /** The app bundle, AppImage or install folder to reveal, when there is one. */
  appPath: string | null
  /** The command that deletes the app when the OS needs one (Homebrew, apt, dnf). */
  removeAppCommand: string | null
}

export type OCCUninstallRunStepArgs = {
  step: OCCUninstallStep
  /** Retry only these agents or hosts. */
  only?: string[]
}

export type OCCUninstallFinishAction = 'quit' | 'reveal-app' | 'open-windows-uninstaller'
