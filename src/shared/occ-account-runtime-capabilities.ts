// Host-advertised: occAccount.* lets a client sign this host's OCC account in and out.
export const OCC_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY =
  'occ-account.server-sign-in.v1' as const

// Host-advertised: `occAccount.signIn.start` takes `approveInBrowser`, so nothing is pasted back.
export const OCC_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY =
  'occ-account.server-sign-in.approve-in-browser.v1' as const
