import { describe, expect, it } from 'vitest'
import { attributeUsageEvent } from './usage-event-attribution'
import { defaultUsageProjectLabel, normalizeComparablePath } from './usage-path-comparison'
import { createUsageWorktreeResolver } from './usage-worktree-resolver'

describe('usage path comparison', () => {
  it('keeps a literal backslash in a POSIX path and project label', () => {
    expect(normalizeComparablePath('/home/u/work\\archive/repo', 'linux')).toBe(
      '/home/u/work\\archive/repo'
    )
    expect(defaultUsageProjectLabel('/home/u/work\\archive/repo')).toBe('work\\archive/repo')
  })

  it.runIf(process.platform === 'win32')(
    'matches WSL aliases without merging Linux folders that differ by case',
    async () => {
      const tree = (path: string) => ({ path, repoId: 'r', worktreeId: path, displayName: path })
      const root = '//wsl.localhost/OrcaTest/home/Repo'
      const child = '//wsl$/OrcaTest/home/Repo/sub'
      const mount = '//wsl$/OrcaTest/mnt/d/Work/demo'
      const resolve = await createUsageWorktreeResolver([tree(root), tree(child), tree(mount)])
      const key = (cwd: string) =>
        attributeUsageEvent({ cwd, timestamp: '2025-01-01T12:00:00Z' }, resolve)?.projectKey
      expect(key('\\\\WSL.localhost\\orcatest\\home\\Repo\\sub\\src')).toBe(`worktree:${child}`)
      expect(key('//wsl$/orcatest/home/repo/sub')).toBe(
        'cwd://wsl.localhost/orcatest/home/repo/sub'
      )
      expect(key('D:\\Work\\Demo\\src')).toBe(`worktree:${mount}`)
    }
  )

  it('folds separators and case for Windows-spelled paths', () => {
    expect(normalizeComparablePath('C:\\Users\\U\\Repo')).toBe('c:/users/u/repo')
    expect(defaultUsageProjectLabel('C:\\Users\\U\\Repo')).toBe('U/Repo')
  })
})
