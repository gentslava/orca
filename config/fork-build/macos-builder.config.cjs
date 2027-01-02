const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const base = require(join(process.cwd(), 'config/electron-builder.config.cjs'))
const plan = JSON.parse(readFileSync(join(process.cwd(), 'personal-build/plan.json'), 'utf8'))
const baseVersion = plan.upstreamRelease?.baseVersion
if (!/^\d+\.\d+\.\d+$/.test(baseVersion || '')) {
  throw new Error('Expected a valid upstream release baseVersion in personal-build/plan.json')
}

module.exports = {
  ...base,
  dmg: {
    ...base.dmg,
    // Avoid ${arch}: dmg-builder prefixes it with '-', which would produce '--arm64'.
    title: `${base.productName} ${baseVersion}-arm64`,
    // Preserve HFS+ sparse headroom on intermediate ad-hoc images so preview re-signing can swap in a larger Orca.app before shrinking.
    ...(plan.macosTeamId ? {} : { shrink: false })
  }
}
