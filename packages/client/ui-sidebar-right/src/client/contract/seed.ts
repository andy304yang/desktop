/**
 * The guide tab's identity, the page-address scheme, and default page selection.
 *
 * These live in the contract because two sides need them and neither may read
 * the other: the store seeds new panes from the registry, and the guide
 * domain registers the type under the same kind.
 *
 * The docking kit treats `kind` as opaque, so these strings mean something only
 * here and in the registry. Both types go through the same two stages any other
 * type would use — the guide is not special in the machinery, only in being
 * always available.
 */
import type { SidebarRightTabDefinition, SidebarRightTabRegistry } from '../tab-registry.ts'

/** One pane's initial page, resolved from the current registered guide entries. */
export interface SidebarRightSeed {
  readonly kind: string
  readonly title: string
  readonly multiple?: boolean
}

export function preferredNewTab(definitions: readonly SidebarRightTabDefinition[]): SidebarRightTabDefinition | undefined {
  return definitions.find(definition => definition.defaultNewTab === true && definition.multiple === true)
}

/**
 * Resolve the preferred standalone tab or the legacy guide default.
 * @param tabs - current tab registry.
 * @returns the preferred tab, the sole guide entry, or the guide itself.
 */
export function defaultSeed(tabs: SidebarRightTabRegistry): SidebarRightSeed {
  const preferred = preferredNewTab(tabs.entries())
  if (preferred !== undefined) return { kind: preferred.kind, title: preferred.title(pageAddress(preferred.kind)), multiple: true }
  const [only, ...others] = tabs.guide()
  const single = only !== undefined && others.length === 0
  const kind = single ? only.kind : GUIDE_KIND
  const definition = tabs.get(kind)
  if (definition === undefined) throw new Error(`sidebarRight: default tab kind "${kind}" is not registered`)
  return { kind, title: definition.title(pageAddress(kind)) }
}

/** The guide tab's kind. */
export const GUIDE_KIND = 'guide'

/**
 * The address a page tab is recorded under: `sidebar://<kind>`. The scheme is
 * this package's bookkeeping for `openTab`, spelled here and nowhere else; a
 * caller names the kind and never sees or composes the address.
 * @param kind - the page type's kind.
 * @returns the page's address.
 */
export function pageAddress(kind: string): string {
  return `sidebar://${kind}`
}
