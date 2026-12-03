import type * as core from './runtime-environment-managed-occd-operations'
import { submitEnvironmentStoreCommand } from './runtime-environment-store-worker-client'

export async function addManagedOCCdEnvironment(
  ...args: Parameters<typeof core.addManagedOCCdEnvironment>
): Promise<ReturnType<typeof core.addManagedOCCdEnvironment>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'addManagedOCCdEnvironment',
    args
  })
  if (reply.operation !== 'addManagedOCCdEnvironment') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function removeManagedOCCdEnvironment(
  ...args: Parameters<typeof core.removeManagedOCCdEnvironment>
): Promise<ReturnType<typeof core.removeManagedOCCdEnvironment>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'removeManagedOCCdEnvironment',
    args
  })
  if (reply.operation !== 'removeManagedOCCdEnvironment') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function refreshManagedOCCdPairing(
  ...args: Parameters<typeof core.refreshManagedOCCdPairing>
): Promise<ReturnType<typeof core.refreshManagedOCCdPairing>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'refreshManagedOCCdPairing',
    args
  })
  if (reply.operation !== 'refreshManagedOCCdPairing') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function moveManagedOCCdLocalPort(
  ...args: Parameters<typeof core.moveManagedOCCdLocalPort>
): Promise<ReturnType<typeof core.moveManagedOCCdLocalPort>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'moveManagedOCCdLocalPort',
    args
  })
  if (reply.operation !== 'moveManagedOCCdLocalPort') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}

export async function recordManagedOCCdMigration(
  ...args: Parameters<typeof core.recordManagedOCCdMigration>
): Promise<ReturnType<typeof core.recordManagedOCCdMigration>> {
  const reply = await submitEnvironmentStoreCommand({
    operation: 'recordManagedOCCdMigration',
    args
  })
  if (reply.operation !== 'recordManagedOCCdMigration') {
    throw new Error('Unexpected environment store response')
  }
  return reply.value
}
