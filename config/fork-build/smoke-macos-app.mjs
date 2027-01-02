import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const scriptRequire = createRequire(import.meta.url)
const cwdRequire = createRequire(join(process.cwd(), 'package.json'))

const { values } = parseArgs({
  options: {
    app: { type: 'string' },
    entry: { type: 'string' },
    modes: { type: 'string', default: 'main,backend' },
    screenshot: { type: 'string' },
    timeout: { type: 'string', default: '45000' }
  }
})

if (!values.app && !values.entry) {
  throw new Error('Pass --app <Orca.app> or --entry <out/main/index.js>')
}

const timeoutMs = Number(values.timeout)
if (!Number.isFinite(timeoutMs) || timeoutMs < 5000) {
  throw new Error(`Invalid --timeout value: ${values.timeout}`)
}

const modes = values.modes
  .split(',')
  .map((entry) => entry.trim())
  .filter(Boolean)
for (const mode of modes) {
  if (mode !== 'main' && mode !== 'backend') {
    throw new Error(`Unsupported core-owner mode: ${mode}`)
  }
}

function loadPlaywrightCore() {
  try {
    return cwdRequire('playwright-core')
  } catch {
    return scriptRequire('playwright-core')
  }
}

const { _electron: electron } = loadPlaywrightCore()

async function smokeMode(mode, screenshotPath) {
  const userDataDir = mkdtempSync(join(tmpdir(), `orca-smoke-${mode}-`))
  let app
  let child = null
  let exitInfo = null
  try {
    const launchArgs = [
      ...(values.entry ? [resolve(values.entry)] : []),
      `--user-data-dir=${userDataDir}`,
      ...(process.platform === 'darwin' ? ['--password-store=basic', '--use-mock-keychain'] : [])
    ]
    const launchOptions = {
      ...(values.app ? { executablePath: join(resolve(values.app), 'Contents/MacOS/Orca') } : {}),
      args: launchArgs,
      timeout: timeoutMs,
      env: {
        ...process.env,
        ORCA_BACKGROUND_LAUNCH: '1',
        ORCA_DESKTOP_CORE_OWNER: mode,
        ORCA_USER_DATA_PATH: userDataDir,
        ORCA_USER_DATA: join(userDataDir, 'server')
      }
    }
    app = await electron.launch(launchOptions)
    child = app.process()
    const stderrChunks = []
    child.stderr?.on('data', (chunk) => stderrChunks.push(String(chunk)))
    child.once('exit', (code, signal) => {
      exitInfo = { code, signal, stderr: stderrChunks.join('').trim() }
    })

    const page = await app.firstWindow({ timeout: timeoutMs })
    await page.waitForLoadState('domcontentloaded', { timeout: timeoutMs })
    await page.waitForFunction(() => typeof window.api === 'object' && window.api !== null, {
      timeout: timeoutMs
    })

    // Ensure background launch never surfaced or focused a window on the desktop.
    const windowStates = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((win) => ({
        visible: win.isVisible(),
        focused: win.isFocused()
      }))
    )
    assert.ok(windowStates.length > 0, `[smoke:${mode}] Expected at least one BrowserWindow`)
    for (const state of windowStates) {
      assert.equal(
        state.visible,
        false,
        `[smoke:${mode}] Window must stay hidden under ORCA_BACKGROUND_LAUNCH=1`
      )
      assert.equal(
        state.focused,
        false,
        `[smoke:${mode}] Window must stay unfocused under ORCA_BACKGROUND_LAUNCH=1`
      )
    }

    // Exercise real preload IPC round-trips for settings and usage backend after runtime wiring completes.
    const probe = await page.evaluate(async () => {
      const apiKeys = Object.keys(window.api ?? {})
      const hasSettings = typeof window.api?.settings?.get === 'function'
      const hasUsage = typeof window.api?.claudeUsage?.getScanState === 'function'
      if (hasSettings) {
        await window.api.settings.get()
      }
      if (hasUsage) {
        await window.api.claudeUsage.getScanState()
      }
      return { apiCount: apiKeys.length, hasSettings, hasUsage, href: window.location.href }
    })
    assert.ok(probe.apiCount > 0, `[smoke:${mode}] window.api exposed no namespaces`)
    assert.equal(probe.hasSettings, true, `[smoke:${mode}] window.api.settings.get missing`)
    assert.equal(
      probe.hasUsage,
      true,
      `[smoke:${mode}] window.api.claudeUsage.getScanState missing`
    )
    if (exitInfo) {
      throw new Error(`[smoke:${mode}] App exited early: ${JSON.stringify(exitInfo)}`)
    }

    if (screenshotPath) {
      await page.waitForTimeout(1000)
      await page.screenshot({ path: screenshotPath })
    }
    console.log(
      `[smoke:${mode}] PASS — windows=${windowStates.length} hidden, api=${probe.apiCount}, settings=${probe.hasSettings}, usage=${probe.hasUsage}`
    )
  } catch (error) {
    if (exitInfo) {
      throw new Error(
        `[smoke:${mode}] Startup failed (exit=${exitInfo.code}, signal=${exitInfo.signal}): ${exitInfo.stderr || error.message}`,
        { cause: error }
      )
    }
    throw error
  } finally {
    if (app) {
      try {
        await app.close()
      } catch {
        child?.kill('SIGKILL')
      }
    }
    child?.stdout?.destroy()
    child?.stderr?.destroy()
    if (process.platform !== 'win32') {
      spawnSync('/usr/bin/pkill', ['-TERM', '-f', userDataDir], { stdio: 'ignore' })
      await new Promise((r) => setTimeout(r, 200))
      spawnSync('/usr/bin/pkill', ['-KILL', '-f', userDataDir], { stdio: 'ignore' })
    }
    rmSync(userDataDir, { recursive: true, force: true })
  }
}

for (const mode of modes) {
  await smokeMode(mode, mode === modes[0] ? values.screenshot : undefined)
}
