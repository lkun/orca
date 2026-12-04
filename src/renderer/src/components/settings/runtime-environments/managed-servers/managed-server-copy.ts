import type {
  OCCdManagedPendingMigrationRow,
  OCCdManagedRuntimeStatus
} from '../../../../../../shared/remote-runtime/occd-lifecycle/occd-managed-runtime'
import { countOCCdTerminals } from '../../../../../../shared/remote-runtime/occd-lifecycle/occd-terminal-census'
import type { OCCdMigrationBlocker } from '../../../../../../shared/occd-migration/occd-migration-preflight'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import {
  OCCD_HOST_NEWER_DEFERRAL_CODE,
  OCCD_UPDATE_WSL_MOVE_RUNNING_CODE
} from '../../../../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import { dependencyKindLabel } from './managed-server-dependency-kinds'

export function migrationPhaseLabel(
  phase: OCCdManagedPendingMigrationRow['phase'],
  t: Translate = translate
): string {
  switch (phase) {
    case 'source-fenced':
      return t('auto.components.settings.managedServers.phase.fenced', 'Host locked')
    case 'destination-staged':
      return t('auto.components.settings.managedServers.phase.staged', 'Copy staged')
    case 'destination-committed':
      return t('auto.components.settings.managedServers.phase.committed', 'Copy committed')
    case 'source-retired':
      return t('auto.components.settings.managedServers.phase.retired', 'Finished')
  }
}

export function recoveryLabel(
  recovery: NonNullable<OCCdManagedRuntimeStatus['recovery']>,
  t: Translate = translate
): string {
  switch (recovery.operation) {
    case 'activate':
      return t(
        'auto.components.settings.managedServers.recovery.activate',
        'An update was interrupted'
      )
    case 'rollback':
      return t(
        'auto.components.settings.managedServers.recovery.rollback',
        'A rollback was interrupted'
      )
    case 'decommission':
      return t(
        'auto.components.settings.managedServers.recovery.decommission',
        'A stop was interrupted'
      )
  }
}

/** `null` counts are unknown, never zero: the server did not answer. */
export function terminalCensusLabel(
  terminals: OCCdManagedRuntimeStatus['terminals'],
  t: Translate = translate
): string {
  const count = countOCCdTerminals(terminals)
  if (count === null) {
    return t(
      'auto.components.settings.managedServers.terminals.unknown',
      'Running terminals: unknown'
    )
  }
  return t(
    'auto.components.settings.managedServers.terminals.count',
    'Running terminals: {{count}}',
    { count }
  )
}

/** Copy for Update anyway; it states only what the forced update was verified to keep. */
export function forceUpdateMessage(t: Translate = translate, uncounted = false): string {
  if (uncounted) {
    return uncountedForceUpdateMessage(t)
  }
  return t(
    'auto.components.settings.managedServers.row.forceUpdate',
    'Terminals are running on this host. They keep running through the update, and their panes reconnect when OCC’s server restarts.'
  )
}

/** Copy for forcing past a terminal count nobody answered: in-process terminals end with the restart. */
export function uncountedForceUpdateMessage(t: Translate = translate): string {
  return t(
    'auto.components.settings.managedServers.row.forceUpdateUncounted',
    'OCC couldn’t count the terminals on this host. The update goes ahead only if no terminal daemon is running there, and any terminals OCC’s server runs itself will end.'
  )
}

export function conversionBlockerLabel(blocker: OCCdMigrationBlocker): string {
  switch (blocker.code) {
    case 'occd_migration_target_not_found':
      return translate(
        'auto.components.settings.managedServers.blocker.notFound',
        'The SSH host is gone.'
      )
    case 'occd_migration_target_owned':
    case 'occd_migration_owner_unrecorded':
      return translate(
        'auto.components.settings.managedServers.blocker.owned',
        'OCC already runs on this SSH host.'
      )
    case 'occd_migration_direct_ssh_repositories':
    case 'occd_migration_direct_ssh_folder_workspaces':
      return translate(
        'auto.components.settings.managedServers.blocker.catalog',
        'Projects on this host cannot move yet.'
      )
    case 'occd_migration_direct_ssh_terminal_leases':
      return translate(
        'auto.components.settings.managedServers.blocker.terminals',
        'Terminals on this host are still running ({{count}}). Close them first.',
        { count: blocker.terminalLeases.length }
      )
    case 'occd_migration_saved_port_forwards':
      return translate(
        'auto.components.settings.managedServers.blocker.portForwards',
        'Saved port forwards stay with the SSH host.'
      )
    case 'occd_migration_dependent_state':
      return translate(
        'auto.components.settings.managedServers.blocker.dependents',
        'State that cannot move yet: {{kinds}}.',
        {
          kinds: blocker.dependencies
            .map((dependency) => `${dependencyKindLabel(dependency.kind)} (${dependency.count})`)
            .join(', ')
        }
      )
    case 'occd_migration_dependency_unverifiable':
      return translate(
        'auto.components.settings.managedServers.blocker.unverifiable',
        'OCC could not read its saved {{sources}}, so it cannot tell what would move.',
        { sources: blocker.sources.map(dependencyKindLabel).join(', ') }
      )
  }
}

// Main's refusal codes, grouped by what the user does next; its English `reason` never reaches UI.
const LIVE_TERMINAL_CODES = new Set([
  'occd_initial_runtime_live',
  'occd_update_strands_live_terminals',
  'occd_update_terminals_running',
  'occd_update_ends_in_process_terminals',
  'occd_rollback_orphans_live_terminals',
  'occd_rollback_strands_live_terminals',
  'occd_recovery_orphans_live_terminals',
  'occd_stop_still_running'
])
const UNVERIFIABLE_CODES = new Set([
  'occd_initial_runtime_unverifiable',
  'occd_update_terminal_census_unavailable',
  'occd_update_daemon_protocol_unverifiable',
  'occd_incumbent_identity_unverifiable',
  'occd_candidate_preflight_unanswered',
  'occd_rollback_active_identity_unverifiable',
  'occd_rollback_census_unavailable',
  'occd_rollback_daemon_protocol_unverifiable',
  'occd_rollback_snapshot_unverifiable',
  'occd_recovery_census_required',
  'occd_recovery_unverifiable',
  'occd_stop_cancel_unverifiable'
])
const MIGRATION_CODES = new Set([
  'occd_rollback_migration_in_progress',
  'occd_rollback_crosses_migration'
])

export function managedServerOutcomeLabel(
  result: {
    outcome: string
    code?: string
    verdict?: string
  },
  t: Translate = translate
): string {
  const code = result.code ?? ''
  if (code === 'occd_stop_active_environment') {
    return t(
      'auto.components.settings.managedServers.outcome.defaultServerRowMenu',
      'Not done: this server is the default host for new projects. Change the default from a server’s ⋯ menu before stopping it.'
    )
  }
  // Checked before verdicts: Stop reports a held host as unverifiable.
  if (code === 'occd_activation_recovery_required') {
    return t(
      'auto.components.settings.managedServers.outcome.recoveryRequired',
      'Not done: an interrupted update or stop holds this host. Use Recover or Cancel stop if OCC offers it, then try again.'
    )
  }
  if (code === 'occd_snapshot_space_insufficient') {
    return t(
      'auto.components.settings.managedServers.outcome.snapshotSpace',
      'Not done: this host has no room for the copy OCC takes before updating. Free space on the host, then try again.'
    )
  }
  if (code === 'occd_activation_policy_refused') {
    return t(
      'auto.components.settings.managedServers.outcome.policyRefused',
      'Not done: OCC won’t activate this build on this host. Check the host and update again, or update OCC first if a newer OCC last ran it.'
    )
  }
  if (code === OCCD_HOST_NEWER_DEFERRAL_CODE) {
    return t(
      'auto.components.settings.managedServers.outcome.hostNewer',
      'Not done: a newer OCC last ran this host’s server. Update OCC, then try again.'
    )
  }
  if (code === 'occd_candidate_preflight_failed') {
    return t(
      'auto.components.settings.managedServers.outcome.preflightFailed',
      'Not done: the new OCC server failed its startup check on this host, so OCC left the host as it was.'
    )
  }
  if (result.verdict === 'live' || LIVE_TERMINAL_CODES.has(code)) {
    return t(
      'auto.components.settings.managedServers.outcome.live',
      'Not done: terminals or kept chats on this server are still active. Close them and try again.'
    )
  }
  if (result.verdict === 'unverifiable' || UNVERIFIABLE_CODES.has(code)) {
    return t(
      'auto.components.settings.managedServers.outcome.unverifiable',
      'Not done: OCC couldn’t confirm what is running on this server. Try again when the host is reachable.'
    )
  }
  if (code === OCCD_UPDATE_WSL_MOVE_RUNNING_CODE) {
    return t(
      'auto.components.settings.managedServers.outcome.wslMoveRunning',
      'Not done: a project is moving onto this server. OCC updates it once the move finishes.'
    )
  }
  if (MIGRATION_CODES.has(code)) {
    return t(
      'auto.components.settings.managedServers.outcome.migration',
      'Not done: a move onto this server is unfinished. Resume it first.'
    )
  }
  if (code === 'occd_outgoing_stop_incomplete') {
    return t(
      'auto.components.settings.managedServers.outcome.stopIncomplete',
      'Not done: OCC couldn’t confirm the current server exited, so it did not start the update. Check occd.log in the server’s install folder under ~/.occ-remote on the host before trying again.'
    )
  }
  if (code === 'occd_rollback_stop_incomplete') {
    return t(
      'auto.components.settings.managedServers.outcome.rollbackStopIncomplete',
      'Not done: OCC couldn’t confirm the current server exited, so it did not roll back. Check occd.log in the server’s install folder under ~/.occ-remote on the host before trying again.'
    )
  }
  if (result.outcome === 'deferred' || result.outcome === 'pending') {
    return t(
      'auto.components.settings.managedServers.outcome.deferred',
      'Not done yet: the server isn’t ready for this. Try again later.'
    )
  }
  return t(
    'auto.components.settings.managedServers.outcome.failed',
    'OCC couldn’t finish this on the server. Try again.'
  )
}
