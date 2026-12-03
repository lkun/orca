/** The host's own OCC account sign-in, which a phone runs on the host it names; spread into the
 *  execution-host routes. Signing in/out needs the same power as running commands on the host. */
export const MOBILE_OCC_ACCOUNT_RPC_METHODS = [
  'occAccount.selectOrg',
  'occAccount.signIn.cancel',
  'occAccount.signIn.complete',
  'occAccount.signIn.start',
  'occAccount.signIn.wait',
  'occAccount.signOut',
  'occAccount.status',
  'occAccount.subscribe',
  'occAccount.unsubscribe'
] as const
