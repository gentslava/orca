import { realpathSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const mobileDir = fileURLToPath(new URL('../../../../mobile', import.meta.url))

export const ROUTE_ENTRY_NAMESPACE = 'orca-route-entry'

export const isScriptOutput = (path) => path.endsWith('.js')

// Budget entry plus transitive static imports, stopping at dynamic imports; entry-only limits let shared initial chunks grow unseen.
export function entryStaticClosure(metafile, entryOutputPath) {
  const reached = new Set([entryOutputPath])
  for (const current of reached) {
    for (const imported of metafile.outputs[current]?.imports ?? []) {
      if (imported.kind !== 'import-statement' || reached.has(imported.path)) {
        continue
      }
      reached.add(imported.path)
    }
  }
  return reached
}

// esbuild cuts a chunk per set of routes sharing a module; one this small costs more as a request than as code every route loads.
// 18 KiB (was 16): ListGroup's shared chunk outgrew 16 and un-merged 16 chunks; owner approved.
const MERGED_SHARED_CHUNK_MAX_BYTES = 18 * 1024

// A chunk most routes already load merges past the size cap while bytes x (routes not loading it) / routes stays under this;
// a hard cap alone un-merges every chunk importing it once it crosses.
const MERGED_WIDELY_SHARED_UNUSED_MAX_BYTES = 4 * 1024

// Small or widely loaded route-shared chunks whose static imports already load at boot or merge too, so merging adds only their own bytes.
// ESM only: a bare import runs a CommonJS module's body at route load, not where its importer first needs it.
export function sharedModulesToMerge(metafile, entryOutputPath) {
  const { inputs, outputs } = metafile
  const boot = entryStaticClosure(metafile, entryOutputPath)
  const routeEntries = Object.entries(outputs).filter(([, output]) =>
    output.entryPoint?.startsWith(`${ROUTE_ENTRY_NAMESPACE}:`)
  )
  // How many routes statically load each output; merging makes every route load it.
  const routeReach = new Map()
  for (const [routePath] of routeEntries) {
    for (const path of entryStaticClosure(metafile, routePath)) {
      routeReach.set(path, (routeReach.get(path) ?? 0) + 1)
    }
  }
  const costsLittleMerged = (path, bytes) =>
    bytes <= MERGED_SHARED_CHUNK_MAX_BYTES ||
    (bytes * (routeEntries.length - routeReach.get(path))) / routeEntries.length <=
      MERGED_WIDELY_SHARED_UNUSED_MAX_BYTES
  const merged = new Set(
    Object.entries(outputs)
      .filter(
        ([path, output]) =>
          isScriptOutput(path) &&
          !output.entryPoint &&
          !boot.has(path) &&
          routeReach.has(path) &&
          costsLittleMerged(path, output.bytes) &&
          Object.keys(output.inputs).every((input) => inputs[input]?.format === 'esm')
      )
      .map(([path]) => path)
  )
  const importsUnmerged = (path) =>
    outputs[path].imports.some(
      ({ kind, path: imported }) =>
        kind === 'import-statement' && !boot.has(imported) && !merged.has(imported)
    )
  for (let dropped = true; dropped;) {
    dropped = false
    for (const path of merged) {
      if (importsUnmerged(path)) {
        merged.delete(path)
        dropped = true
      }
    }
  }
  return [...merged]
    .flatMap((path) => Object.keys(outputs[path].inputs))
    .sort()
    .map((input) => resolve(mobileDir, input))
}

// A lazy module sharing boot code gives those modules a new importer set, so esbuild would split the boot chunks;
// anchor it like a route. Modules boot imports lazily (routes, catalogs) stay as they are: anchoring them is an output cycle.
// esbuild's runtime helper chunk has no inputs and every chunk imports it, so self-contained engines (pele, KaTeX) keep their bytes.
export function lazyModulesToAnchor(metafile, entryOutputPath) {
  const { outputs } = metafile
  const boot = entryStaticClosure(metafile, entryOutputPath)
  const bootLoadsLazily = new Set(
    [...boot].flatMap((path) =>
      outputs[path].imports
        .filter(({ kind }) => kind === 'dynamic-import')
        .map(({ path: imported }) => imported)
    )
  )
  const sharesBootModules = ({ imports }) =>
    imports.some(
      ({ kind, path }) =>
        kind === 'import-statement' &&
        boot.has(path) &&
        Object.keys(outputs[path].inputs).length > 0
    )
  return new Map(
    Object.entries(outputs)
      .filter(
        ([path, output]) =>
          output.entryPoint &&
          !boot.has(path) &&
          !bootLoadsLazily.has(path) &&
          sharesBootModules(output)
      )
      .map(([, output]) => [realpathSync(resolve(mobileDir, output.entryPoint)), output.exports])
  )
}

// One lazily imported chunk per UI language; the page fetches only the active one after init.
const LOCALE_CATALOG_INPUT = /(^|\/)src\/i18n\/locales\/[^/]+\.json$/

export function localeCatalogOutputs(metafile) {
  return new Set(
    Object.entries(metafile.outputs)
      .filter(([, output]) => {
        const inputs = Object.keys(output.inputs ?? {})
        return inputs.length > 0 && inputs.every((input) => LOCALE_CATALOG_INPUT.test(input))
      })
      .map(([output]) => basename(output))
  )
}

// The entry and its chunks, without locale catalogs: what the chunk fence and its sweep table count.
export function pageScriptCount(metafile) {
  const catalogs = localeCatalogOutputs(metafile)
  return Object.keys(metafile.outputs).filter(
    (output) => isScriptOutput(output) && !catalogs.has(basename(output))
  ).length
}

// esbuild keeps a whole namespace used as a value: `import { z }` or `z.core` ships ~200 KB of zod locale tables.
const ZOD_LOCALE_TABLE_INPUT = /\/zod\/v4\/locales\/(?!en\.js$)[^/]+$/

export function assertNoZodLocaleTables(metafile) {
  const leaked = Object.values(metafile.outputs).flatMap(({ inputs }) =>
    Object.entries(inputs)
      .filter(
        ([input, { bytesInOutput }]) => bytesInOutput > 0 && ZOD_LOCALE_TABLE_INPUT.test(input)
      )
      .map(([input]) => input)
  )
  if (leaked.length > 0) {
    throw new Error(
      `[build-mobile-web-app-bundle] ${String(leaked.length)} zod locale tables reached the page (${leaked[0]}, …); ` +
        "use `import * as z from 'zod'`, and import nested namespaces like `z.core` directly"
    )
  }
}
