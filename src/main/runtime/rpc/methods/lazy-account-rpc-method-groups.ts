import { prefixRpcMethodGroup, type LazyRpcMethodGroup } from '../lazy-rpc-method-group'

export const LAZY_ACCOUNT_RPC_METHOD_GROUPS: readonly LazyRpcMethodGroup[] = [
  prefixRpcMethodGroup(
    ['accounts.'],
    async () => {
      const [
        { ACCOUNT_METHODS },
        { ANTIGRAVITY_ACCOUNT_METHODS },
        { ANTIGRAVITY_CLI_QUOTA_METHODS },
        { USAGE_CREDENTIAL_METHODS }
      ] = await Promise.all([
        import('./accounts/accounts'),
        import('./accounts/antigravity-accounts'),
        import('./accounts/antigravity-cli-quota'),
        import('./accounts/usage-credentials')
      ])
      return [
        ...ACCOUNT_METHODS,
        ...ANTIGRAVITY_ACCOUNT_METHODS,
        ...ANTIGRAVITY_CLI_QUOTA_METHODS,
        ...USAGE_CREDENTIAL_METHODS
      ]
    },
    { streamingNames: ['accounts.subscribe', 'accounts.antigravityChatSignInSubscribe'] }
  ),
  prefixRpcMethodGroup(
    ['orcaAccount.'],
    async () => (await import('./orca-account')).ORCA_ACCOUNT_METHODS,
    { streamingNames: ['orcaAccount.subscribe'] }
  )
]
