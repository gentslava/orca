import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { api, readLedger } from './github.mjs'
import { nextRecord } from './status-record.mjs'

const config = JSON.parse(readFileSync(join(import.meta.dirname, 'selection.json'), 'utf8'))
const directory = process.argv[2]
const path = `repos/${process.env.GITHUB_REPOSITORY}/issues/${config.statusIssue}`
const current = readLedger(api(path).body)
const plan = existsSync(join(directory, 'plan.json'))
  ? JSON.parse(readFileSync(join(directory, 'plan.json'), 'utf8'))
  : null
const ledger = nextRecord(current, plan || { tracked: config.seed }, {
  runId: process.env.GITHUB_RUN_ID,
  attempt: process.env.GITHUB_RUN_ATTEMPT,
  publication: process.env.PUBLICATION,
  branchSync: process.env.BRANCH_SYNC
})
if (!ledger) {
  process.exit(0)
}
const { lastGood } = ledger
const report = existsSync(join(directory, 'report.md'))
  ? readFileSync(join(directory, 'report.md'), 'utf8')
  : `Planning failed before a receipt was produced. See [Actions](${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}).`
const promotedMain = process.env.PROMOTED_MAIN
let drift = ''
if (promotedMain) {
  try {
    const currentUpstream = api(`repos/${config.upstream}/git/ref/heads/${config.base}`).object.sha
    if (currentUpstream !== promotedMain) {
      drift = `\n\nThis run used upstream snapshot \`${promotedMain}\`. At reporting, upstream main was \`${currentUpstream}\`. The next run will freeze the latest tip.`
    }
  } catch {
    console.warn('Could not read the current upstream SHA for the status report.')
  }
}
const body = `${report}\n\nPackages: macOS **${process.env.PACKAGE_RESULT}**, Windows **${process.env.WINDOWS_RESULT}**, Linux **${process.env.LINUX_RESULT}**, Android **${process.env.ANDROID_RESULT}**. Independent verification: Windows **${process.env.WINDOWS_VERIFICATION}**, Linux **${process.env.LINUX_VERIFICATION}**, Android **${process.env.ANDROID_VERIFICATION}**. Release draft: **${process.env.DRAFT_STAGE}**. Publication: **${process.env.PUBLICATION}**. Master/main promotion: **${process.env.BRANCH_SYNC}**.${plan?.reuse ? ' Inputs unchanged; reusing last successful release.' : ''}${drift}\n\n${lastGood ? `Last successful release: [${lastGood.tag}](https://github.com/${process.env.GITHUB_REPOSITORY}/releases/tag/${lastGood.tag}).` : 'No successful personal release yet.'}\n\n<!-- orca-personal-ledger\n${JSON.stringify(ledger)}\n-->`
api(path, { body })
writeFileSync(join(directory, 'status-ledger.json'), JSON.stringify(ledger, null, 2))
