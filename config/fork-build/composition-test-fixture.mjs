import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
}
export function fixture(run) {
  const cwd = mkdtempSync(join(tmpdir(), 'personal-build-test-'))
  try {
    git(cwd, 'init', '-b', 'main')
    git(cwd, 'config', 'user.name', 'Fork build fixture')
    git(cwd, 'config', 'user.email', 'fork-build@example.invalid')
    writeFileSync(join(cwd, 'file'), 'base\n')
    git(cwd, 'add', '.')
    git(cwd, 'commit', '-m', 'base')
    run(cwd)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}
