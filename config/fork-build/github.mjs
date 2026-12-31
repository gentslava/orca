import { execFileSync } from 'node:child_process'
import { withGitHubReadRetry } from './github-read-retry.mjs'

export function api(path, data) {
  const args = ['api', path]
  if (data) {
    args.push('--method', 'PATCH', '--input', '-')
  }
  const run = () =>
    execFileSync('gh', args, {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      input: data ? JSON.stringify(data) : undefined,
      stdio: ['pipe', 'pipe', 'pipe']
    })
  return JSON.parse(data ? run() : withGitHubReadRetry(run))
}

export function readPullRequest(path, read = api) {
  try {
    return read(path)
  } catch (error) {
    if (/^gh: .*\(HTTP 404\)$/m.test(error.stderr?.toString() || '')) {
      return null
    }
    throw error
  }
}

export function searchPullRequests(query, read = api) {
  const path = `search/issues?q=${encodeURIComponent(query)}&per_page=100&sort=created&order=asc`
  const records = new Map()
  let expected
  for (let page = 1; page <= 10; page++) {
    const result = read(`${path}&page=${page}`)
    expected ??= result.total_count
    if (
      result.incomplete_results ||
      result.total_count !== expected ||
      !Number.isSafeInteger(expected) ||
      expected > 1000 ||
      !Array.isArray(result.items)
    ) {
      break
    }
    for (const item of result.items) {
      if (!Number.isSafeInteger(item.number) || records.has(item.number)) {
        throw new Error('PR search changed during pagination; retry the audit')
      }
      records.set(item.number, item)
    }
    if (records.size === expected) {
      return [...records.values()]
    }
    if (result.items.length < 100) {
      break
    }
  }
  throw new Error('Incomplete PR discovery; retry or narrow the author inventory search')
}

export function readLedger(body = '') {
  const match = body.match(/<!-- orca-personal-ledger\n([\s\S]*?)\n-->/)
  return match ? JSON.parse(match[1]) : { tracked: [] }
}

const selectedLabel = (entry) => (entry.feature ? `Feature ${entry.feature}` : `PR ${entry.number}`)

function forkFeatureLine(result, feature) {
  const branch = `\`${feature.repository}:${feature.ref}\` at \`${feature.head.sha}\``
  let state = `not composed from ${branch}`
  if (result.included?.some((entry) => entry.feature === feature.feature)) {
    state = `composed from ${branch}`
  } else if (result.satisfiedFeatures?.includes(feature.feature)) {
    state = `already contained in upstream; skipped ${branch}`
  } else if (result.unchangedSelections?.some((entry) => entry.feature === feature.feature)) {
    state = `already present in the composition; evaluated ${branch}`
  }
  return `- ${feature.feature}: ${state}. ${feature.reason}`
}

export function renderReport(plan) {
  const lines = [
    '# Orca personal build',
    '',
    '## Install on your Mac',
    '',
    plan.macosTeamId
      ? 'The macOS release targets the signed fork channel. Install its first Developer ID build from the DMG or use the verified installer with the signed tag. Subsequent signed releases are available through Check for Updates in Orca.'
      : plan.previewCertificate
        ? 'Open the DMG, quit Orca and drag Orca into Applications. The preview uses a stable fork certificate for Orca and its helpers. The first transition may prompt for access again. This is not an Apple-notarized release. macOS may block browser downloads.'
        : 'The macOS preview uses ad hoc signatures. Browser downloads may be blocked by macOS quarantine. Use Check for Updates in Orca to download the DMG when available. The installer below also supports ad hoc previews. Keep using Check for Updates if your installed copy is already on the signed fork channel.',
    '',
    'Optional installation with a backup from an updated checkout of `gentslava/orca`',
    '',
    '```sh',
    'node config/fork-build/install.mjs --wait --launch',
    '```',
    '',
    'Quit Orca completely when prompted. The installer verifies the published download digest, embedded source identity, complete app manifest and signature, installs without propagating quarantine, and retains the previous application as a backup. It does not change global Gatekeeper settings.',
    '',
    '## Install on Windows x64',
    '',
    'Download `orca-windows-setup.exe` or extract `orca-windows-x64.zip`. Check the download against `windows-SHA256SUMS` with `Get-FileHash <file> -Algorithm SHA256`. These personal packages are unsigned; Windows may display a SmartScreen warning. Official updates are disabled for fork-preview versions.',
    '',
    '## Install on Android',
    '',
    'Check `orca-android.apk` against `android-SHA256SUMS`, then install it as an APK. It uses the existing Expo debug certificate, not a production signing identity. The embedded receipt binds it to the same source commit as the desktop packages. The in-app updater checks this repository, compares personal build identities even when the mobile version is unchanged, and opens the verified APK download.',
    '',
    '## Install on Linux x64 or ARM64',
    '',
    'Choose the AppImage, DEB or RPM for your architecture. Verify it against `linux-x64-SHA256SUMS` or `linux-arm64-SHA256SUMS`. Both architectures are built natively and all six packages are independently extracted, checked against the same source identity and held to the upstream glibc 2.31 floor. AppImage includes the pinned Node runtime; installed DEB/RPM packages follow the upstream persistent-runtime policy.',
    '',
    'All planned platforms and formats are required. Packaging verification does not establish physical-device, desktop-display or live-provider acceptance.',
    '',
    `Run: ${plan.runUrl || 'local'}`,
    '',
    `Configuration: \`${plan.configuration}\``,
    `Upstream: \`${plan.upstream || 'unresolved'}\``,
    `Version base: \`${plan.upstreamRelease?.baseVersion || 'unresolved'}\` (upstream release \`${plan.upstreamRelease?.tag || 'unresolved'}\`)`,
    `Composition: **${plan.result?.publishable && !plan.error ? 'ready' : 'blocked'}**`,
    `Requested mode: ${plan.auditOnly ? 'audit only' : 'build'}`,
    ''
  ]
  if (plan.error) {
    lines.push(`Planning error: ${plan.error}`, '')
  }
  if (!plan.result && plan.blockers?.length) {
    lines.push('', '## Blockers', '')
    for (const { number, feature, reason } of plan.blockers) {
      lines.push(`- ${number ? `PR ${number}: ` : feature ? `${feature}: ` : ''}${reason}`)
    }
  }
  if (plan.result) {
    lines.push(
      `Source commit: \`${plan.result.commit}\``,
      `Source tree: \`${plan.result.tree}\``,
      '',
      '## Selection',
      '',
      '| PR | State | Frozen head |',
      '| --- | --- | --- |'
    )
    for (const pr of plan.selections) {
      lines.push(
        `| PR ${pr.number} | ${plan.result.mergedAfterBaseline?.includes(pr.number) ? 'merged after the frozen upstream (final head applied)' : pr.merged_at ? 'merged (ancestry checked)' : pr.state === 'closed' ? 'retained closed' : pr.draft ? 'open draft' : 'open'} | \`${pr.head.sha}\` |`
      )
    }
    if (plan.forkFeatures?.length) {
      lines.push('', '## Fork-local features', '')
      for (const feature of plan.forkFeatures) {
        lines.push(forkFeatureLine(plan.result, feature))
      }
    }
    if (plan.result.localeMerges?.length) {
      lines.push('', '## Translation catalog merges', '')
      for (const entry of plan.result.localeMerges) {
        lines.push(
          `- ${selectedLabel(entry)}: independent keys merged in ${entry.paths.map((path) => `\`${path}\``).join(', ')}.`
        )
      }
    }
    const retainedBranches = plan.selections.filter((pr) => pr.retainedHeadSource)
    if (retainedBranches.length) {
      lines.push('', '## Retained fork branch snapshots', '')
      for (const pr of retainedBranches) {
        const source = pr.retainedHeadSource
        lines.push(
          `- PR ${pr.number}: \`${source.repository}:${source.ref}\`; closed head \`${source.closedHeadSha}\`; selected branch head \`${pr.head.sha}\`.`
        )
      }
    }
    const foreignBranches = plan.selections.filter((pr) => pr.foreignHeadSource)
    if (foreignBranches.length) {
      lines.push('', '## Integrated foreign PR snapshots', '')
      for (const pr of foreignBranches) {
        const source = pr.foreignHeadSource
        lines.push(
          `- PR ${pr.number}: original head \`${source.originalHeadSha}\`; \`${source.repository}:${source.ref}\`; selected branch head \`${pr.head.sha}\`.`
        )
      }
    }
    if (plan.localizations?.length) {
      lines.push('', '## Fork Russian translations', '')
      for (const entry of plan.localizations) {
        lines.push(
          `- \`${entry.path}\`: ${entry.keys} fork keys; overlay SHA-256 \`${entry.sha256}\`.`
        )
      }
    }
    if (plan.result.reviewedResolutions?.length) {
      lines.push('', '## Reviewed integration patches', '')
      for (const entry of plan.result.reviewedResolutions) {
        for (const patch of entry.patches) {
          lines.push(
            `- ${selectedLabel(entry)}: \`${patch.path}\`; patch SHA-256 \`${patch.patchSha256}\`. ${patch.reason}`
          )
        }
      }
    }
    if (
      plan.result.retiredFixtures?.length ||
      plan.compatibility?.some((entry) => entry.retiredTestFixtures?.length)
    ) {
      lines.push('', '## Preserved upstream test retirements', '')
      for (const entry of plan.result.retiredFixtures || []) {
        for (const retirement of entry.paths) {
          lines.push(
            `- ${selectedLabel(entry)}: \`${retirement.path}\`; fixture delta SHA-256 \`${retirement.deltaSha256}\`.`
          )
        }
      }
      for (const entry of plan.compatibility || []) {
        for (const retirement of entry.retiredTestFixtures || []) {
          lines.push(
            `- \`${entry.file}\`: \`${retirement.path}\`; removed by \`${retirement.removedBy}\`; correction SHA-256 \`${retirement.patchSha256}\`.`
          )
        }
      }
    }
    lines.push('', '## Conflicts and blockers', '')
    for (const conflict of plan.result.conflicts) {
      lines.push(
        `- ${selectedLabel(conflict)}: **${conflict.kind}** conflict; ${conflict.paths.map((path) => `\`${path}\``).join(', ')}. Prior integrated PRs: ${conflict.preceding.join(', ') || 'none'}.${conflict.precedingFeatures ? ` Prior integrated features: ${conflict.precedingFeatures.join(', ') || 'none'}.` : ''}`
      )
    }
    for (const blocker of [...plan.blockers, ...plan.result.blockers]) {
      lines.push(
        `- ${blocker.number || blocker.feature ? `${selectedLabel(blocker)}: ` : ''}${blocker.reason}`
      )
    }
    if (plan.result.publishable && !plan.error) {
      lines.push(
        'All required selected changes composed successfully. This does not yet establish a successful package build.'
      )
    }
    lines.push(
      '',
      `Already supplied by upstream: ${plan.result.suppliedByUpstream.map((n) => `PR ${n}`).join(', ') || 'none'}.`
    )
  }
  if (plan.result?.unchangedSelections?.length) {
    lines.push(
      '',
      `Selections with no remaining tree change: ${plan.result.unchangedSelections.map(selectedLabel).join(', ')}.`
    )
  }
  if (plan.reviewedSource) {
    lines.push('', `Reviewed master application source: \`${plan.reviewedSource}\`.`)
  }
  if (plan.authorInventory?.length) {
    lines.push('', `Owner PR inventory: ${plan.authorInventory.length}; full records in plan.json.`)
  }
  lines.push('', '## Lifecycle', '')
  for (const entry of plan.lifecycle || []) {
    lines.push(
      `- PR ${entry.number}: ${entry.disposition}${entry.replacement ? ` → PR ${entry.replacement}` : ''}${entry.reason ? ` — ${entry.reason}` : ''}`
    )
  }
  lines.push(
    '',
    'No required conflict is silently skipped for publication. Previous successful release remains available. Reports and artifacts identify the exact source; a clean merge is not runtime acceptance.',
    ''
  )
  return lines.join('\n')
}
