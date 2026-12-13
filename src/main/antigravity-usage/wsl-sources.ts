import { posix, win32 } from 'node:path'
import {
  normalizeWindowsTranscriptPath,
  parseWslUncPath,
  toWindowsWslUncPath
} from '../../shared/file-access/wsl-paths'
import type { AntigravityWslRequest, AntigravityWslSources } from '../usage/usage-store-host'

/** Only resolved, running distros may contribute a custom root or start a reader. */
export function wslGeminiHomes(homes: readonly string[], configured: string | undefined): string[] {
  const extra =
    configured &&
    parseWslUncPath(win32.normalize(normalizeWindowsTranscriptPath(configured, 'win32')))
  const roots = new Set<string>()
  for (const home of homes) {
    const wsl = parseWslUncPath(home)
    if (!wsl) {
      continue
    }
    roots.add(toWindowsWslUncPath(posix.join(wsl.linuxPath, '.gemini'), wsl.distro))
    if (extra && extra.distro.toLowerCase() === wsl.distro.toLowerCase()) {
      roots.add(toWindowsWslUncPath(posix.resolve('/', extra.linuxPath), wsl.distro))
    }
  }
  return [...roots]
}

export async function readAntigravityWslSources(
  request: AntigravityWslRequest,
  signal: AbortSignal
): Promise<AntigravityWslSources> {
  signal.throwIfAborted()
  if (process.platform !== 'win32') {
    return { confirmed: true, geminiHomes: [], readers: [] }
  }
  const { readRunningWslHomeDirsUnlessStopped } =
    await import('../wsl/discovery/wsl-home-unless-stopped')
  const { homes, confirmed: listed, missingHomes } = await readRunningWslHomeDirsUnlessStopped()
  signal.throwIfAborted()
  const confirmed = listed && !missingHomes
  const geminiHomes = wslGeminiHomes(homes, process.env.GEMINI_HOME)
  const unregisteredDistros: string[] = []
  if (confirmed && request.retryDistros?.length) {
    const running = new Set(geminiHomes.map((home) => parseWslUncPath(home)?.distro.toLowerCase()))
    const missing = request.retryDistros.filter((name) => !running.has(name.toLowerCase()))
    if (missing.length) {
      const { isWslDistroKnownUnregistered, readWslDistroRegistrationsShared } =
        await import('../wsl/discovery/wsl-distro-registration-check')
      const fresh = readWslDistroRegistrationsShared(Date.now, undefined, 0)
      for (const name of missing) {
        if (await isWslDistroKnownUnregistered(name, () => fresh)) {
          unregisteredDistros.push(name.toLowerCase())
        }
      }
      signal.throwIfAborted()
    }
  }
  if (!geminiHomes.length) {
    return { confirmed, geminiHomes, readers: [], unregisteredDistros }
  }
  const { prepareOpenCodeWslReaders } =
    await import('../ai-vault/scanners/opencode/reader-transport/opencode-wsl-runtime-preparation')
  const readers = await prepareOpenCodeWslReaders(homes, geminiHomes, { ...request, signal })
  return { confirmed, geminiHomes, readers, unregisteredDistros }
}
