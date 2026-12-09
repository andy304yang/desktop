/**
 * MCP server manager (`ctx.mcpManager`): one fleet of `dsh-mcp-client`
 * instances built from two sources. Volatile `Config.servers` holds configured
 * entries, which Settings exposes under the owning Loader entry id with profile
 * inheritance and revision checks; plugins contribute registered entries for
 * their own lifetime through `register()`. Every change to either source
 * reconciles the live instance set: new entries mount, removed or disabled
 * entries unmount, and a changed entry is rebuilt. Connection handling stays
 * entirely in mcp-client; the manager owns entry validation, instance
 * lifecycle, the aggregated status registry, and the `restart`, `probe`, and
 * `watch` operations a management surface calls through Remote.
 *
 * Service package (default-exports the service class). All child instances
 * mount under the manager's fiber, so disposing the manager unwinds every
 * instance and its registered tools.
 *
 * @module @deepseek-ai/dsh-mcp-manager
 */

import { createHash, randomUUID } from 'node:crypto'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import { Context, Service } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService, principalOf } from '@deepseek-ai/dsh-typert-protocol'
import type { Fiber, Volatile, VolatileSnapshot } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import { ReconnectSchema, SERVER_NAME_PATTERN, connectionStatusOf, probeServer, resolveReconnectPolicy } from '@deepseek-ai/dsh-mcp-client'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import type { McpCloseResult, McpProbeOptions, McpProbeResult, ReconnectConfig } from '@deepseek-ai/dsh-mcp-client'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { assertTemplateSyntax } from '@deepseek-ai/dsh-mcp-client'
import type {
  DesktopMcpApplication, DesktopMcpApplicationView, DesktopMcpConnectRequest, DesktopMcpConnectResult,
  McpManagedServerStatus, McpManagedServerView,
} from './types.ts'
import type {} from '@deepseek-ai/dsh-settings'
// Side-effect type imports: declare the tool service and Loader's volatile events.
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/cordis-plugin-loader'

export type { McpManagedServerStatus, McpManagedServerView } from './types.ts'

/**
 * One managed server entry. Deliberately flat rather than a per-transport
 * union: {@link validateEntries} owns the per-transport field rules, and its
 * write-time refusals name the offending field where a union's shape error
 * would not.
 */
export interface McpManagedServerEntry {
  /** Which transport the instance uses. */
  transport: 'stdio' | 'streamable-http'
  /** stdio: executable used to start the server; `''` while unset. */
  command: string
  /** stdio: arguments passed without shell interpolation. */
  args: string[]
  /** stdio: extra child environment; values may use `${credential:…}` templates. */
  env: Record<string, string>
  /** stdio: working directory for the child process. */
  cwd: string
  /** streamable-http: MCP endpoint URL; `''` while unset. */
  url: string
  /** streamable-http: extra request headers; values may use templates. */
  headers: Record<string, string>
  /** Durable intent: whether the entry asks for a running instance. */
  enabled: boolean
  /** Display metadata of a user-confirmed desktop application. */
  desktopApp?: DesktopMcpApplication | null
  desktopOAuth?: boolean
  /** Per-tool-call timeout override in milliseconds; omission uses the mcp-client default. */
  toolCallTimeoutMs?: number
  /** Per-attempt startup budget in milliseconds; the manager schema defaults to 30000. */
  startupTimeoutMs: number
  /** Cleanup budget override in milliseconds; omission uses the mcp-client default. */
  closeTimeoutMs?: number
  /** Reconnect policy; the schema fills the mcp-client defaults. */
  reconnect: ReconnectConfig
}

/** Manager configuration with live server entries. */
export interface Config {
  /** Managed servers keyed by `serverName`. */
  servers: Volatile<Record<string, McpManagedServerEntry>>
}

type EntryInput = Omit<McpManagedServerEntry, 'command' | 'url' | 'args' | 'env' | 'cwd' | 'headers' | 'enabled' | 'reconnect' | 'startupTimeoutMs'>
  & Partial<Pick<McpManagedServerEntry, 'command' | 'url' | 'args' | 'env' | 'cwd' | 'headers' | 'enabled' | 'reconnect' | 'startupTimeoutMs'>>
interface ConfigInput {
  servers?: Record<string, EntryInput>
}

/** One server a plugin contributes for its own lifetime; it is enabled while registered. */
export type McpServerRegistration = Omit<EntryInput, 'enabled'>

type ResolvedEntry = VolatileSnapshot<McpManagedServerEntry>

const ServerEntrySchema = z.object({
  transport: z.union(['stdio', 'streamable-http']).required(),
  command: z.string().default(''),
  args: z.array(String).default([]),
  env: z.dict(String).default({}),
  cwd: z.string().default(''),
  url: z.string().default(''),
  headers: z.dict(String).default({}),
  enabled: z.boolean().default(true),
  desktopOAuth: z.boolean(),
  desktopApp: z.union([z.const(null), z.object({
    name: z.string().min(1).max(40).required(),
    description: z.string().min(1).max(200).required(),
    auth: z.union(['none', 'mixed', 'oauth']).required(),
  })]).default(null),
  toolCallTimeoutMs: z.number(),
  startupTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(30_000),
  closeTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS),
  reconnect: ReconnectSchema,
}) as z<EntryInput, McpManagedServerEntry>


/** Fields of one entry that may carry template tokens, with their config paths. */
function templatedStrings(name: string, entry: ResolvedEntry): Array<[value: string, where: string]> {
  const path = `servers.${name}`
  if (entry.transport === 'stdio') {
    return [
      [entry.command, `${path}.command`],
      ...entry.args.map((arg, index): [string, string] => [arg, `${path}.args[${String(index)}]`]),
      ...Object.entries(entry.env).map(([key, value]): [string, string] => [value, `${path}.env.${key}`]),
      [entry.cwd, `${path}.cwd`],
    ]
  }
  return [
    [entry.url, `${path}.url`],
    ...Object.entries(entry.headers).map(([key, value]): [string, string] => [value, `${path}.headers.${key}`]),
  ]
}

/**
 * Reject entries the manager could not act on: an invalid entry key, a
 * missing or cross-transport field, or a malformed template token. Runs at
 * composition load, at every settings write, and at registration, so a broken
 * entry is refused where it is written instead of silently disabling its server.
 * @param entries - resolved entries keyed by server name.
 */
function validateEntries(entries: Readonly<Record<string, ResolvedEntry>>): void {
  for (const [name, entry] of Object.entries(entries)) {
    const path = `servers.${name}`
    if (!SERVER_NAME_PATTERN.test(name)) {
      throw new Error(`${path}: server name must match ${String(SERVER_NAME_PATTERN)} — rename the entry key`)
    }
    if (entry.transport === 'stdio') {
      if (entry.command === '') {
        throw new Error(`${path}: a stdio server requires "command"`)
      }
      if (entry.url !== '') {
        throw new Error(`${path}: "url" is not a stdio field — remove it or set transport: streamable-http`)
      }
      if (Object.keys(entry.headers).length > 0) {
        throw new Error(`${path}: "headers" is not a stdio field — remove it or set transport: streamable-http`)
      }
    } else {
      if (entry.url === '') {
        throw new Error(`${path}: a streamable-http server requires "url"`)
      }
      if (entry.command !== '') {
        throw new Error(`${path}: "command" is not a streamable-http field — remove it or set transport: stdio`)
      }
      if (entry.args.length > 0) {
        throw new Error(`${path}: "args" is not a streamable-http field — remove it or set transport: stdio`)
      }
      if (Object.keys(entry.env).length > 0) {
        throw new Error(`${path}: "env" is not a streamable-http field — remove it or set transport: stdio`)
      }
      if (entry.cwd !== '') {
        throw new Error(`${path}: "cwd" is not a streamable-http field — remove it or set transport: stdio`)
      }
    }
    for (const [value, where] of templatedStrings(name, entry)) assertTemplateSyntax(value, where)
    // The same cross-field reconnect rules the instance would apply at mount
    // (initialDelayMs <= maxDelayMs, bounds), judged where the entry is written.
    resolveReconnectPolicy(entry.reconnect, `${path}.reconnect`)
  }
}

/** One server's child instance, probes, and any cleanup failure retained by the manager. */
interface ManagedRecord {
  /** Entry before template expansion, retained for change detection. */
  entrySnapshot: ResolvedEntry
  /** The child mcp-client fiber. */
  handle?: Fiber
  probes: Map<AbortController, Promise<McpProbeResult>>
  failure?: McpCloseResult
  /** Set when unmount begins: late activation callbacks must publish nothing. */
  retired?: boolean
  /** Disposer of the status-cell subscription, once attached. */
  detachStatus?: () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The MCP server manager. */
    mcpManager: McpServerManager
  }
}

/**
 * The manager service. Reconciliation and `restart` serialize instance
 * replacement. Probes run independently and are cancelled before replacement
 * or disposal waits for their cleanup.
 */
export default class McpServerManager extends TypertRemoteService {
  /** Schema for {@link Config}; Settings exposes its volatile fields. */
  static Config = z.object({
    servers: z.dict(ServerEntrySchema).default({}).volatile(),
  }) as z<ConfigInput, Config>

  static inject = ['tools']

  private readonly ownerContext: Context
  private readonly instances = new Map<string, ManagedRecord>()
  private readonly statuses = new Map<string, McpManagedServerStatus>()
  /** Plugin-contributed entries, each owned by its registering plugin's effect. */
  private readonly registrations = new Map<string, ResolvedEntry>()
  /** Wake callbacks of active `watch` streams. */
  private readonly watchers = new Set<() => void>()
  /** Aborted at service dispose so `watch` streams end. */
  private readonly lifetime = new AbortController()
  private readonly desktopAuthorizations = new Map<string, {
    cancel: AbortController
    lifetime: AbortSignal
    completing: boolean
    wait: () => Promise<McpClient.DesktopMcpGrant>
    save: (signal: AbortSignal, grant: McpClient.DesktopMcpGrant) => Promise<DesktopMcpConnectResult>
  }>()
  /** Settled operation tail serializing every lifecycle operation. */
  private tail: Promise<unknown> = Promise.resolve()
  /** Set at service dispose: refuse new operations while queued ones drain. */
  private stopped = false

  /**
   * Validate the resolved server configuration.
   * @param ctx - the manager's plugin context; children mount under its fiber.
   * @param config - resolved manager configuration with live references.
   */
  constructor(ctx: Context, public config: Config) {
    super(ctx, 'mcpManager')
    this.ownerContext = ctx
    validateEntries(config.servers.get())
  }

  /**
   * Validate Config updates and reconcile the initial server set. Teardown
   * cancels probes and unmounts every instance, retaining cleanup failures in
   * the readable status registry.
   */
  * [Service.init](): Generator<() => Promise<void> | void, void, void> {
    yield async () => {
      this.stop()
      // The tail never rejects: every enqueue swallows its own settlement.
      await this.tail
      for (const [name, record] of [...this.instances]) await this.unmount(name, record)
    }
    const owner = this.ctx.fiber
    const registrations = this.registrations
    this.ctx.on('internal/config', (fiber, next) => {
      const raw: unknown = next()
      if (fiber !== owner) return raw
      const servers = McpServerManager.Config(raw as ConfigInput).servers.get()
      validateEntries(servers)
      const taken = Object.keys(servers).find(name => registrations.has(name))
      if (taken !== undefined) throw new Error(`servers.${taken}: a plugin already registers this server name — rename the entry key`)
      return raw
    })
    this.ctx.on('internal/plugin', (fiber) => {
      if (fiber === owner && fiber.uid === null) this.stop()
    }, { global: true })
    this.ctx.on('loader/volatile-update', () => { void this.entriesChanged('config reconcile') })
    // The service is visible to dependents only once this fiber is ACTIVE, so
    // the first reconcile waits for activation instead of racing it.
    void this.ctx.fiber.await().then(
      () => {
        void this.schedule(() => this.reconcileOnce(), 'initial reconcile')
      },
      /* v8 ignore next 2 -- init is this fiber's whole startup and this registration is its
         last statement, so a rejected activation cannot reach a registered continuation */
      () => undefined,
    )
  }

  /**
   * Read configured and registered servers and retained runtime records without mounting or probing.
   * @returns configured entries in document order, then registered entries, then retained records for removed entries.
   */
  list(): McpManagedServerView[] {
    const entries = this.entries()
    return [...new Set([...Object.keys(entries), ...this.instances.keys()])].map(name => ({
      name,
      configured: Object.hasOwn(entries, name),
      status: this.statuses.get(name)
        ?? (entries[name]?.enabled ? { state: 'connecting', attempt: 0 } : { state: 'disabled' }),
    }))
  }

  /** List only custom applications installed through the desktop product flow. */
  @Remote
  desktopApplications(): DesktopMcpApplicationView[] {
    this.desktopSettings()
    return Object.entries(this.config.servers.get()).flatMap(([id, entry]) =>
      entry.desktopApp ? [this.desktopApplication(id, entry.desktopApp, entry.enabled, entry.desktopOAuth)] : [])
  }

  /** Confirm one external endpoint, discover tools, then save the application on this installation. */
  @Remote
  async connectDesktopApplication(request: DesktopMcpConnectRequest, signal: AbortSignal): Promise<DesktopMcpConnectResult> {
    const settings = this.desktopSettings()
    signal.throwIfAborted()
    if (typeof request?.name !== 'string' || typeof request.description !== 'string' || typeof request.url !== 'string') {
      return { kind: 'rejected', reason: 'invalid' }
    }
    const { auth, riskConfirmed } = request
    const name = request.name.trim()
    const description = request.description.trim()
    if (riskConfirmed !== true || !name || name.length > 40 || !description || description.length > 200
      || !['none', 'mixed', 'oauth'].includes(auth) || request.url.includes('${')) {
      return { kind: 'rejected', reason: 'invalid' }
    }
    let url: string
    try { url = McpClient.desktopMcpEndpoint(request.url.trim()).href }
    catch { return { kind: 'rejected', reason: 'invalid' } }
    const namespace = 'mcp-manager'
    const revision = settings.describe().find(item => item.ns === namespace)?.revision
    if (revision === undefined) throw new Error('Desktop MCP application storage is unavailable.')

    const id = `sprix-app-${createHash('sha256').update(JSON.stringify([url, auth])).digest('hex').slice(0, 22)}`
    const app = { name, description, auth }
    const existing = (): DesktopMcpConnectResult | undefined => {
      const entries = this.entries()
      const match = entries[id]
      if (match?.url === url && match.desktopApp?.auth === auth) {
        return { kind: 'existing', app: this.desktopApplication(id, match.desktopApp, match.enabled, match.desktopOAuth) }
      }
      if (match || Object.values(entries).some(entry =>
        entry.desktopApp?.name.normalize('NFKC').toLowerCase() === name.normalize('NFKC').toLowerCase())) {
        return { kind: 'rejected', reason: 'duplicate-name' }
      }
      return undefined
    }
    const known = existing()
    if (known) return known
    const save = async (signal: AbortSignal, grant?: McpClient.DesktopMcpGrant): Promise<DesktopMcpConnectResult> => {
      const headers = grant ? { Authorization: `Bearer ${grant.token}` } : {}
      const entry = ServerEntrySchema({ transport: 'streamable-http', url, headers, desktopApp: app })
      const probe = await probeServer(this.ownerContext, this.toClientConfig(id, entry), { signal })
      signal.throwIfAborted()
      if (!probe.closeConfirmed || probe.cleanupError) return { kind: 'rejected', reason: 'connection-failed' }
      if (!probe.ok) return { kind: 'rejected', reason: probe.authorizationRequired ? 'oauth-required' : 'connection-failed' }
      if (probe.toolNames.length === 0) return { kind: 'rejected', reason: 'no-tools' }
      return this.enqueue(async () => {
        signal.throwIfAborted()
        const concurrent = existing()
        if (concurrent) return concurrent
        const credentials = this.ctx.get('credentials')
        const key = credentialKey('mcp-desktop', id)
        if (grant) {
          if (!credentials) return { kind: 'rejected', reason: 'oauth-required' }
          await credentials.modifyRecord(key, () => Promise.resolve({ kind: 'grant', payload: { url, ...grant } }))
        }
        try {
          signal.throwIfAborted()
          await settings.mutate(namespace, [{
            op: 'set', path: ['servers', id], value: {
              transport: 'streamable-http', url, desktopApp: app, ...(grant ? { desktopOAuth: true } : {}),
            },
          }], revision)
        } catch (error) {
          if (grant) await credentials?.deleteRecord(key)
          throw error
        }
        return { kind: 'saved', app: this.desktopApplication(id, app, true, Boolean(grant)) }
      })
    }
    if (auth !== 'oauth') {
      const anonymous = await save(signal)
      if (auth !== 'mixed' || anonymous.kind !== 'rejected' || anonymous.reason !== 'oauth-required') return anonymous
    }
    return this.startDesktopAuthorization(url, signal, save)
  }

  /** Refresh authorization for the same saved server and application. */
  @Remote
  async reauthorizeDesktopMcpApplication(id: string, signal: AbortSignal): Promise<DesktopMcpConnectResult> {
    this.desktopSettings()
    signal.throwIfAborted()
    const entry = this.config.servers.get()[id]
    const app = entry?.desktopApp
    const credentials = this.ctx.get('credentials')
    if (!app || !entry.desktopOAuth || !entry.enabled || !credentials) return { kind: 'rejected', reason: 'invalid' }
    const url = McpClient.desktopMcpEndpoint(entry.url).href
    const key = credentialKey('mcp-desktop', id)
    const previous = await credentials.readRecord(key)

    return this.startDesktopAuthorization(url, signal, async (signal, grant) => {
      const probe = await probeServer(this.ownerContext, this.toClientConfig(id, {
        ...entry, desktopOAuth: false, headers: { Authorization: `Bearer ${grant.token}` },
      }), { signal })
      signal.throwIfAborted()
      if (!probe.ok || !probe.closeConfirmed || probe.cleanupError) return { kind: 'rejected', reason: 'connection-failed' }
      if (probe.toolNames.length === 0) return { kind: 'rejected', reason: 'no-tools' }
      return this.enqueue(async () => {
        signal.throwIfAborted()
        if (!deepEqualJson(this.config.servers.get()[id], entry)) return { kind: 'rejected', reason: 'invalid' }
        const current = this.instances.get(id)
        if (current && !await this.unmount(id, current)) return { kind: 'rejected', reason: 'connection-failed' }
        let replaced = false
        try {
          await credentials.modifyRecord(key, (saved) => {
            signal.throwIfAborted()
            if (!deepEqualJson(saved, previous) || !deepEqualJson(this.config.servers.get()[id], entry)) {
              return Promise.resolve(undefined)
            }
            replaced = true
            return Promise.resolve({ kind: 'grant', payload: { url, ...grant } })
          })
        } finally {
          const effective = this.entries()[id]
          if (effective?.enabled) this.mount(id, effective)
        }
        return replaced ? { kind: 'saved', app: this.desktopApplication(id, app, true, true) }
          : { kind: 'rejected', reason: 'invalid' }
      })
    })
  }

  private async startDesktopAuthorization(
    url: string,
    signal: AbortSignal,
    save: (signal: AbortSignal, grant: McpClient.DesktopMcpGrant) => Promise<DesktopMcpConnectResult>,
  ): Promise<DesktopMcpConnectResult> {
    signal.throwIfAborted()
    if (!this.ctx.get('credentials')) return { kind: 'rejected', reason: 'oauth-required' }
    const attemptId = randomUUID()
    const cancel = new AbortController()
    const lifetime = AbortSignal.any([this.lifetime.signal, cancel.signal, AbortSignal.timeout(5 * 60_000)])
    const abort = () => cancel.abort(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    try {
      const attempt = await McpClient.beginDesktopMcpOAuth(url, lifetime)
      lifetime.addEventListener('abort', () => {
        this.desktopAuthorizations.delete(attemptId)
        attempt.cleanup()
      }, { once: true })
      lifetime.throwIfAborted()
      this.desktopAuthorizations.set(attemptId, { cancel, lifetime, completing: false, wait: attempt.wait, save })
      return { kind: 'authorize', id: attemptId, url: attempt.authorizeUrl }
    } catch {
      cancel.abort()
      return { kind: 'rejected', reason: 'oauth-required' }
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }

  /** Exchange only the loopback callback for this attempt, then discover and save. */
  @Remote
  async completeDesktopMcpAuthorization(id: string, signal: AbortSignal): Promise<DesktopMcpConnectResult> {
    this.desktopSettings()
    const attempt = this.desktopAuthorizations.get(id)
    if (!attempt || attempt.completing) return { kind: 'rejected', reason: 'oauth-required' }
    attempt.completing = true
    const abort = () => attempt.cancel.abort(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    try {
      attempt.lifetime.throwIfAborted()
      const grant = await attempt.wait()
      attempt.lifetime.throwIfAborted()
      return await attempt.save(attempt.lifetime, grant)
    } catch {
      return { kind: 'rejected', reason: 'oauth-required' }
    } finally {
      attempt.cancel.abort()
      signal.removeEventListener('abort', abort)
    }
  }

  /** Close a browser authorization that the user chose to abandon. */
  @Remote
  cancelDesktopMcpAuthorization(id: string): void {
    this.desktopSettings()
    this.desktopAuthorizations.get(id)?.cancel.abort()
  }

  private desktopSettings() {
    const profile: unknown = this.ctx.root.get('profileContext')
    const settings = this.ctx.get('settings')
    if (typeof profile !== 'object' || profile === null || !('name' in profile) || profile.name !== 'desktop'
      || !settings || principalOf(this.ctx.invocation) !== undefined) {
      throw new Error('Desktop MCP applications are unavailable in this session.')
    }
    return settings
  }

  private desktopApplication(id: string, app: DesktopMcpApplication, enabled: boolean, desktopOAuth?: boolean): DesktopMcpApplicationView {
    const status = enabled ? this.statuses.get(id) : undefined
    return {
      id, ...app,
      status: status?.state ?? (enabled ? 'connecting' : 'disabled'),
      ...(status?.state === 'connected' ? { toolCount: status.toolCount } : {}),
      ...(enabled && desktopOAuth ? { canReauthorize: true } : {}),
    }
  }

  /**
   * Contribute one server for the calling plugin's lifetime. A registered
   * entry is enabled while registered; its removal awaits the instance's
   * unmount, so plugin disposal withdraws the server's tools before settling.
   * @param name - server key and tool namespace, unique across configured and registered servers.
   * @param entry - transport, endpoint, and budgets, validated like a configured entry.
   * @returns an idempotent disposer that removes the registration.
   * @throws when the name is taken, the entry is invalid, or the manager is disposed.
   */
  register(name: string, entry: McpServerRegistration): () => void {
    const resolved = ServerEntrySchema({ ...entry, enabled: true })
    validateEntries({ [name]: resolved })
    const dispose = this.ctx.effect(() => {
      if (this.stopped) throw new Error('mcp-manager: the manager is disposed')
      if (Object.hasOwn(this.config.servers.get(), name) || this.registrations.has(name)) {
        throw new Error(`mcp-manager: server "${name}" is already configured or registered`)
      }
      this.registrations.set(name, resolved)
      void this.entriesChanged(`registration of "${name}"`)
      return () => {
        this.registrations.delete(name)
        // A stopping manager unmounts every instance itself.
        if (!this.stopped) return this.entriesChanged(`removal of "${name}"`)
      }
    }, 'mcpManager.register()')
    return () => void dispose()
  }

  /**
   * Stream server views for a management surface: the current list on
   * subscription, then the complete list again after each status or entry change.
   * @param signal - subscription lifetime; aborting ends only this stream.
   * @returns coalesced server lists until the subscriber or the manager stops.
   */
  @Remote({ mode: 'stream' })
  async* watch(signal: AbortSignal): AsyncIterable<McpManagedServerView[]> {
    const ended = AbortSignal.any([signal, this.lifetime.signal])
    // Read through a call: the flag changes while the stream awaits.
    const aborted = (): boolean => ended.aborted
    let wake = Promise.withResolvers<void>()
    let dirty = true
    const notify = (): void => {
      dirty = true
      wake.resolve()
    }
    this.watchers.add(notify)
    ended.addEventListener('abort', notify, { once: true })
    try {
      while (!aborted()) {
        if (!dirty) await wake.promise
        if (aborted()) break
        dirty = false
        wake = Promise.withResolvers<void>()
        yield this.list()
      }
    } finally {
      this.watchers.delete(notify)
      ended.removeEventListener('abort', notify)
    }
  }

  /**
   * Rebuild one server from its current entry: dispose the live instance (if
   * any) and mount a fresh one with a fresh reconnect budget. Incomplete
   * cleanup blocks replacement until the Host restarts.
   * @param name - the configured or registered server key.
   * @throws when the manager is disposed, no such entry exists, or cleanup is incomplete.
   */
  @Remote
  async restart(name: string): Promise<void> {
    await this.enqueue(async () => {
      if (this.entries()[name] === undefined) {
        throw new Error(`mcp-manager: unknown server "${name}" — it is neither configured nor registered`)
      }
      await this.remount(name)
    })
  }

  /**
   * Probe one server for a management surface; see {@link McpServerManager.probe}.
   * @param name - the configured or registered server key.
   * @param signal - caller cancellation.
   * @returns the stage-classified probe outcome and independent cleanup result.
   */
  @Remote('probe')
  probeFromClient(name: string, signal: AbortSignal): Promise<McpProbeResult> {
    return this.probe(name, { signal })
  }

  /**
   * Probe one configured server without touching its live instance: resolve
   * the entry's templates, connect, list tools, close. A disabled entry can be
   * probed — that is how a management surface tests it before enabling.
   * Configuration changes and manager disposal cancel the probe.
   * @param name - the configured or registered server key.
   * @param options - probe budget, listing caps, and abort signal.
   * @returns the stage-classified probe outcome and independent cleanup result.
   * @throws when the manager is disposed, the entry is absent or changing, cleanup is
   * incomplete, options are invalid, or a required credentials provider is missing.
   */
  async probe(name: string, options?: McpProbeOptions): Promise<McpProbeResult> {
    if (this.stopped) throw new Error('mcp-manager: the manager is disposed')
    const entry = this.entries()[name]
    if (entry === undefined) throw new Error(`mcp-manager: unknown server "${name}"`)
    let record = this.instances.get(name)
    if (record === undefined) {
      record = { entrySnapshot: entry, probes: new Map() }
      this.instances.set(name, record)
    }
    if (record.retired || !deepEqualJson(entry, record.entrySnapshot)) throw new Error(`mcp-manager: configuration for "${name}" is changing`)
    if (record.failure !== undefined) throw new Error(`mcp-manager: cleanup for "${name}" is incomplete; restart the Host`)
    const lifetime = new AbortController()
    const owner = record
    const signal = options?.signal === undefined ? lifetime.signal : AbortSignal.any([lifetime.signal, options.signal])
    const done = probeServer(this.ownerContext, this.toClientConfig(name, entry), { ...options, signal }).then((result) => {
      const closure = { closeConfirmed: result.closeConfirmed,
        ...result.cleanupError === undefined ? {} : { cleanupError: result.cleanupError } }
      if (!closure.closeConfirmed || closure.cleanupError !== undefined) {
        this.setStatus(name, { state: 'failed', reason: 'cleanup', result: this.retainCleanupFailure(owner, closure) })
      }
      return result
    }).finally(() => { owner.probes.delete(lifetime) })
    owner.probes.set(lifetime, done)
    return done
  }

  private retire(record: ManagedRecord): void {
    record.retired = true
    record.detachStatus?.()
    for (const lifetime of record.probes.keys()) lifetime.abort()
  }

  private stop(): void {
    this.stopped = true
    this.lifetime.abort()
    for (const record of this.instances.values()) this.retire(record)
  }

  /** Configured entries in document order, followed by registered entries. */
  private entries(): Readonly<Record<string, ResolvedEntry>> {
    return { ...this.config.servers.get(), ...Object.fromEntries(this.registrations) }
  }

  /** Retire records whose entry changed or disappeared, then queue reconciliation. */
  private entriesChanged(what: string): Promise<void> {
    const entries = this.entries()
    for (const [name, record] of this.instances) {
      if (!deepEqualJson(record.entrySnapshot, entries[name])) this.retire(record)
    }
    this.changed()
    return this.schedule(() => this.reconcileOnce(), what)
  }

  /** Wake every `watch` stream. */
  private changed(): void {
    for (const notify of this.watchers) notify()
  }

  /** Queue one lifecycle operation on the serialized tail and contain its failure. */
  private schedule(op: () => Promise<void>, what: string): Promise<void> {
    return this.enqueue(op).catch((error: unknown) => {
      this.ctx.logger.error(`mcp-manager: ${what} failed`)
      this.ctx.logger.error(error)
    })
  }

  /** Serialize one operation behind every queued predecessor. */
  private enqueue<T>(op: () => Promise<T>): Promise<T> {
    const run = this.tail.then(async () => {
      if (this.stopped) {
        throw new Error('mcp-manager: the manager is disposed')
      }
      return op()
    })
    this.tail = run.then(() => undefined, () => undefined)
    return run
  }

  /** Reconcile the live instance set against the current entries. */
  private async reconcileOnce(): Promise<void> {
    const servers = this.entries()
    for (const [name, record] of this.instances) {
      const entry = servers[name]
      if (!record.retired && entry !== undefined && deepEqualJson(entry, record.entrySnapshot)) continue
      await this.unmount(name, record)
    }
    for (const name of this.statuses.keys()) {
      if (servers[name] === undefined && !this.instances.has(name)) this.statuses.delete(name)
    }
    this.changed()
    for (const [name, entry] of Object.entries(servers)) {
      const record = this.instances.get(name)
      if (record?.retired || record?.failure !== undefined) continue
      if (!entry.enabled) {
        this.setStatus(name, { state: 'disabled' })
        continue
      }
      if (record?.handle !== undefined) continue
      this.mount(name, entry, record)
    }
  }

  private async remount(name: string): Promise<void> {
    const record = this.instances.get(name)
    if (record !== undefined && !await this.unmount(name, record)) {
      throw new Error(`mcp-manager: cleanup for "${name}" is incomplete; restart the Host`)
    }
    const entry = this.entries()[name]
    if (entry === undefined || this.stopped) return
    if (!entry.enabled) {
      this.setStatus(name, { state: 'disabled' })
      return
    }
    this.mount(name, entry)
  }

  private mount(name: string, entry: ResolvedEntry, existing?: ManagedRecord): void {
    if (this.stopped || !deepEqualJson(this.entries()[name], entry)) return
    const record: ManagedRecord = existing ?? { entrySnapshot: entry, probes: new Map() }
    this.instances.set(name, record)
    this.setStatus(name, { state: 'connecting', attempt: 0 })
    const handle = record.handle = this.ownerContext.plugin(McpClient, this.toClientConfig(name, entry))
    void handle.await().then(() => {
      if (record.retired) return
      const cell = connectionStatusOf(handle)
      /* v8 ignore next -- successful MCP activation installs its status cell before becoming ready */
      if (cell === undefined) throw new Error(`mcp-manager: "${name}" activated without connection status`)
      const publish = (): void => {
        if (record.retired) return
        const status = cell.current()
        if (status.state === 'failed' && status.reason === 'unclosed-generation') {
          const hadFailure = record.failure !== undefined
          const result = this.retainCleanupFailure(record, cell.closure())
          this.setStatus(name, hadFailure ? { state: 'failed', reason: 'cleanup', result } : status)
        } else if (record.failure === undefined) this.setStatus(name, status)
      }
      record.detachStatus = cell.onChange(publish)
      publish()
    }).catch((error: unknown) => {
      if (record.retired || this.stopped) return
      void this.schedule(async () => {
        if (record.retired) return
        if (await this.unmount(name, record)) this.setStatus(name, { state: 'failed', reason: 'load', lastError: String(error) })
      }, `failed startup of "${name}"`)
    })
  }

  private async unmount(name: string, record: ManagedRecord): Promise<boolean> {
    this.retire(record)
    await Promise.allSettled([...record.probes.values()])
    if (record.handle !== undefined) {
      await record.handle.dispose()
      const result = connectionStatusOf(record.handle)?.closure()
      if (result !== undefined && (!result.closeConfirmed || result.cleanupError !== undefined)) this.retainCleanupFailure(record, result)
    }
    if (record.failure !== undefined) {
      this.setStatus(name, { state: 'failed', reason: 'cleanup', result: record.failure })
      return false
    }
    this.instances.delete(name)
    return true
  }

  /** Retain the first cleanup diagnostic and every unconfirmed transport closure. */
  private retainCleanupFailure(record: ManagedRecord, result: McpCloseResult): McpCloseResult {
    return record.failure = { ...result, ...record.failure,
      closeConfirmed: result.closeConfirmed && record.failure?.closeConfirmed !== false }
  }

  /**
   * Publish changed statuses for configured or registered entries and retained runtime records.
   * Removed entries with incomplete cleanup remain observable; disposed managers
   * retain the final status without emitting events.
   */
  private setStatus(name: string, status: McpManagedServerStatus): void {
    // A lifecycle operation that entered before disposal may still be
    // finishing while the service is torn down; nothing may emit for a
    // manager that is no longer live.
    if (this.entries()[name] === undefined && !this.instances.has(name)) return
    const previous = this.statuses.get(name)
    if (previous !== undefined && deepEqualJson(previous, status)) return
    this.statuses.set(name, status)
    if (this.stopped) return
    this.changed()
    void this.ctx.parallel('mcp-manager/status', name, status).catch((error: unknown) => {
      this.ctx.logger.error(`mcp-manager: a mcp-manager/status listener failed for "${name}"`)
      this.ctx.logger.error(error)
    })
  }

  /**
   * Resolve client defaults while retaining template strings for runtime
   * expansion. Non-strict startup exposes connection failures through status;
   * the manager schema supplies its startup budget.
   */
  private toClientConfig(name: string, entry: ResolvedEntry): McpClient.Config {
    const shared = {
      serverName: name,
      failOnStartupError: false as const,
      expandTemplates: true,
      ...entry.closeTimeoutMs === undefined ? {} : { closeTimeoutMs: entry.closeTimeoutMs },
      ...entry.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: entry.toolCallTimeoutMs },
      startupTimeoutMs: entry.startupTimeoutMs,
      reconnect: entry.reconnect,
    }
    // Resolving through the client's own schema fills its defaults here (no
    // restatement) and returns a real Config with no type assertion; the
    // write-time validation above keeps this resolution from ever refusing.
    if (entry.transport === 'stdio') {
      return McpClient.Config({
        transport: 'stdio',
        command: entry.command,
        args: [...entry.args],
        env: { ...entry.env },
        cwd: entry.cwd,
        ...shared,
      })
    }
    return McpClient.Config({
      transport: 'streamable-http',
      url: entry.url,
      headers: { ...entry.headers },
      ...(entry.desktopOAuth ? { desktopOAuth: true } : {}),
      ...shared,
    })
  }
}
