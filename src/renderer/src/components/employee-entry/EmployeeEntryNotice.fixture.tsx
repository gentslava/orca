import { defineFixture } from '../../component-fixtures/component-fixture'
import { EmployeeEntryNotice } from './EmployeeEntryNotice'
import { CompanyServerOnboarding } from './CompanyServerOnboarding'

export const preparing = defineFixture({
  width: 680,
  render: () => (
    <div className="h-64">
      <EmployeeEntryNotice
        serverName="Company server"
        busy
        pending
        onRetry={() => {}}
        onDismiss={() => {}}
      />
    </div>
  )
})

export const unavailable = defineFixture({
  width: 680,
  render: () => (
    <div className="h-64">
      <EmployeeEntryNotice
        serverName="Company server"
        busy={false}
        pending={false}
        onRetry={() => {}}
        onDismiss={() => {}}
      />
    </div>
  )
})

export const companyConnection = defineFixture({
  width: 760,
  render: () => (
    <div className="h-[600px]">
      <CompanyServerOnboarding onBack={() => {}} onOpened={async () => {}} />
    </div>
  )
})
