import { translate } from '../i18n/mobile-i18n'
export class AccountsSnapshotError extends Error {
  constructor() {
    super(
      translate(
        'components.accountsSnapshot.invalidSnapshot',
        'Invalid accounts snapshot from host'
      )
    )
    this.name = 'AccountsSnapshotError'
  }
}
