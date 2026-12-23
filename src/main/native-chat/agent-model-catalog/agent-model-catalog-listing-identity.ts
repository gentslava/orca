import {
  agentModelCatalogEntry,
  type AgentModelCatalogListing,
  type AgentModelCatalogEntry
} from './agent-model-catalog-entry'
import {
  configuredDefaultFacts,
  type AgentModelCatalogConfiguredChoice
} from './agent-model-catalog-configured-row'
import { configuredDeclarationModels } from './agent-model-catalog-models'
import { withSeenRows } from './agent-model-catalog-seen-rows'
import * as modelCatalogOwnership from '../../../shared/agent-session/options/model-catalog/agent-model-catalog-ownership'
/** Display observations share listing lifetime but are never durable facts. */
export function serializedAgentModelCatalogListing(
  listing: AgentModelCatalogListing | null
): AgentModelCatalogListing | null {
  return (
    listing && {
      ...listing,
      models: listing.models.map(({ declaredDefaultEffort: _declaration, ...model }) => model)
    }
  )
}

/** Exclude clocks so unchanged catalog facts do not trigger disk writes. */
export function agentModelCatalogListingKey(entry: AgentModelCatalogEntry): string {
  const facts = (listing: AgentModelCatalogListing | null): unknown =>
    listing && [
      listing.origin,
      serializedAgentModelCatalogListing(listing)?.models,
      listing.fastModeSupport ?? null,
      listing.complete ?? null
    ]
  return JSON.stringify([
    facts(entry.discovered),
    facts(entry.live),
    configuredDefaultFacts(entry.configured)
  ])
}

export function entryWithConfiguredDefault(
  entry: AgentModelCatalogEntry,
  choice: AgentModelCatalogConfiguredChoice | null,
  at: number,
  source: AgentModelCatalogListing | null = entry.live
): AgentModelCatalogEntry | null {
  if (modelCatalogOwnership.independentAgentModelCatalog(entry.agent)) {
    return null
  }
  const next = configuredDefaultFacts(choice, entry.configured)
  const { agent, fingerprint, discovered, live } = entry
  const models =
    live && live === source ? configuredDeclarationModels(live.models, choice) : live?.models
  const samePolicy =
    JSON.stringify(next) === JSON.stringify(configuredDefaultFacts(entry.configured))
  if (samePolicy && models === live?.models) {
    return null
  }
  const nextLive = live && models && models !== live.models ? { ...live, models } : live
  const nextConfig = samePolicy ? entry.configured : next && { ...next, at }
  return withSeenRows(
    agentModelCatalogEntry(
      agent,
      fingerprint,
      discovered,
      nextLive,
      nextConfig,
      entry.inputStamp,
      entry.unavailable,
      entry.verifiedAt
    ),
    entry.seen
  )
}
