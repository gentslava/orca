import { runProcess } from '@orca/process-host'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import {
  openCodeWslDatabaseProbe,
  openCodeWslProbePaths
} from '../../ai-vault/scanners/opencode/reader-transport/opencode-wsl-database-probe'
import { wslGeminiHomes } from './wsl-sources'

it('admits a custom Gemini root only for a running distro and preserves Linux path case', () => {
  const homes = ['\\\\wsl.localhost\\Ubuntu\\home\\alice']
  const roots = wslGeminiHomes(homes, '//wsl$/UBUNTU/home/alice/Custom Gemini/')
  expect(openCodeWslProbePaths(roots)('ubuntu')).toEqual([
    '/home/alice/.gemini',
    '/home/alice/Custom Gemini'
  ])
  const extended = '//?/UNC/wsl.localhost/Ubuntu/home/alice/Custom Gemini'
  expect(wslGeminiHomes(homes, extended)).toEqual(roots)
  expect(wslGeminiHomes([], extended)).toEqual([])
  expect(wslGeminiHomes(homes, '//wsl$/Debian/elsewhere')).toEqual([
    '\\\\wsl.localhost\\Ubuntu\\home\\alice\\.gemini'
  ])
})

it.skipIf(process.platform === 'win32')(
  'prepares SQLite when the only database is under a custom home',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-agy-wsl-'))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const home = join(root, 'Custom Gemini')
    const directory = join(home, 'antigravity-cli', 'conversations')
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, 'session.db'), '')
    const paths = openCodeWslProbePaths(
      wslGeminiHomes([`//wsl$/Ubuntu${root}`], `//wsl$/Ubuntu${home}`)
    )('ubuntu')
    const probe = openCodeWslDatabaseProbe(paths, false)
    const result = await runProcess({
      program: '/bin/sh',
      args: ['-c', probe.script ?? '', '--', ...(probe.args ?? [])]
    })
    expect(result.code).toBe(0)
    expect(result.stdout).toBe('present')
  }
)
