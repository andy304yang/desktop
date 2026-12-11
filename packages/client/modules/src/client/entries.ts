/** Page-owned Loader entries; transport-independent reconciliation, retries and code replacement. */
import type { Fiber, FiberState } from '@deepseek-ai/cordis'
import type { Entry, Loader } from '@deepseek-ai/cordis-plugin-loader'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { parseBootManifest, readRelease } from './manifest.ts'
import type { BootManifest, ClientModuleLoader } from './manifest.ts'
import { ReleaseChangeGate, type ClientReleaseChange } from './release-change.ts'
import { notifySubscribers } from './notify.ts'
import { removeOwnedStyles, tearDownEntryFiber } from './entry-lifecycle.ts'

/** Page-local failures do not change the Host's bundle enablement. */
export interface ClientEntryState {
  /** True while a snapshot, retry or code replacement is being applied. */
  readonly syncing: boolean
  /** Unresolved page failures, retained while the next synchronization is in progress. */
  readonly failures: readonly { readonly id: string; readonly message: string }[]
}

/** Module-table capabilities used within serialized entry operations. */
interface ModuleIndex {
  update(manifest: BootManifest, managed: Iterable<string>): void
  prepareReplacement(id: string, rev: string): Promise<() => void>
  prune(roots: Iterable<string>): void
}

/** Numeric values mirror Cordis's const enum, which bundle loaders cannot import as a runtime object. */
const PENDING = 0 as FiberState.PENDING
const ACTIVE = 2 as FiberState.ACTIVE
const FAILED = 3 as FiberState.FAILED

/** Revisions and requests identify desired code; URLs only select its immutable delivery resource. */
function entryTargets(manifest: BootManifest): string {
  return JSON.stringify(manifest.modules.map(row => [row.id, row.rev, row.inject, row.external]))
}

/** Manages only entries created from the Host manifest; other Loader contributors retain ownership. */
export class ClientEntries {
  /** Stable observable consumed by page diagnostics through the renderer's injected hook. */
  readonly state: ObservableSnapshot<ClientEntryState> = {
    getSnapshot: () => this.snapshot,
    subscribe: (listener) => {
      this.listeners.add(listener)
      return () => { this.listeners.delete(listener) }
    },
  }
  // The modules bootstrap factory cannot request platform libraries before the shell supplies its seed.
  private snapshot: ClientEntryState = { syncing: false, failures: [] }
  // Activation diagnostics follow the fiber. Transport and replacement errors
  // must survive even when an older revision of that entry is still active.
  private readonly activationFailures = new WeakMap<Fiber, string>()
  private operationFailures = new Map<string, string>()
  private readonly listeners = new Set<() => void>()
  /** Admits only Host graphs of the page's boot release. */
  private readonly release: ReleaseChangeGate
  private readonly managed = new Map<string, Entry>()
  private readonly revisions = new Map<string, string>()
  private loader: Loader | undefined
  private queue: Promise<void> = Promise.resolve()
  private desired: BootManifest
  private generation = 0
  private stopped = false
  private workspaceRendered = true

  /**
   * Construct the page controller before Cordis boot.
   * @param modules - Module arrival and materialization owner.
   * @param index - Private descriptor replacement and unused-module cleanup.
   */
  constructor(private readonly modules: ClientModuleLoader, private readonly index: ModuleIndex) {
    this.desired = modules.manifest
    this.release = new ReleaseChangeGate(modules.manifest.release)
  }

  /** Host release change to announce; undefined while the Host serves the page's boot release or a dismissed one. */
  get releaseChange(): ObservableSnapshot<ClientReleaseChange | undefined> {
    return this.release.change
  }

  /**
   * Report whether the web shell has committed a usable workspace for graph confirmation.
   * @param rendered - whether the current workspace has rendered successfully.
   */
  setWorkspaceRendered(rendered: boolean): void {
    if (this.workspaceRendered === rendered) return
    this.workspaceRendered = rendered
    notifySubscribers(this.listeners, 'workspace commit')
  }

  /** Fully reconciled graph whose old executable chunks the Host may release. */
  get appliedGraphRevision(): string | undefined {
    if (!this.workspaceRendered || !this.release.matches || this.stopped) return undefined
    if (this.snapshot.syncing || this.snapshot.failures.length) return undefined
    return this.desired.modules.every(row => this.revisions.get(row.id) === row.rev) ? this.desired.rev : undefined
  }

  /** Stop announcing the connected Host's release; updates stay paused until the Host returns to the boot release or the page reloads. */
  dismissRelease(): void {
    this.release.dismiss()
  }

  /**
   * Create the initial roster and retain its entry identities for subsequent reconciliation.
   * As the Host Loader group does, a row whose creation rejects (for example a module that exports no
   * plugin) is logged and stays an inactive entry, so one row cannot abort startup before the boot audit.
   * @param loader - Page Loader, already configured with the module system.
   * @param manifest - Initial roster audited by the boot caller.
   * @returns after initial entries and their activation settle; boot owns its activation audit.
   */
  start(loader: Loader, manifest: BootManifest): Promise<void> {
    if (this.loader !== undefined) throw new Error('client-modules: entries already started')
    this.loader = loader
    this.desired = manifest
    loader.ctx.effect(() => () => {
      this.stopped = true
      this.generation++
      return this.queue
    }, 'client-modules: entry reconciliation')
    return this.enqueue(async () => {
      await Promise.all(this.desired.plugins.map(async ({ id }) => {
        await this.create(loader, id).catch((error: unknown) => {
          this.operationFailures.set(id, String(error))
          loader.ctx.logger.error(error)
        })
      }))
      await loader.await()
      loader.ctx.on('internal/status', (fiber, previous) => {
        const id = fiber.entry?.options.name
        if (!id) return
        const owner = this.managed.get(id)?.fiber
        if (!owner || owner.uid !== fiber.uid) return
        if (fiber.state === FAILED) {
          // Cordis exposes the activation exception through the settled fiber.
          void fiber.await().catch((error: unknown) => {
            if (this.stopped || fiber.state !== FAILED || this.managed.get(id)?.fiber?.uid !== fiber.uid) return
            this.activationFailures.set(owner, String(error))
            if (!this.snapshot.syncing) this.publish(false)
          })
        } else {
          const cleared = fiber.state === ACTIVE && this.activationFailures.delete(owner)
          if (!this.snapshot.syncing && (cleared || fiber.state === PENDING || previous === PENDING)) this.publish(false)
        }
      })
      await this.collectActivationFailures(this.operationFailures)
      this.publish(false)
      for (const row of this.modules.manifest.modules) this.revisions.set(row.id, row.rev)
    })
  }

  /**
   * Validate and apply the latest full Host graph. Changed targets cancel obsolete mounts; identical targets share pending loads.
   * The release is compared before the rest of the graph is validated: a graph of another release, including one whose
   * format this page cannot read, is not applied and {@link releaseChange} announces it.
   * @param graph - JSON-decoded graph received from the Host.
   * @returns after the queued reconciliation, or at once for another release; per-package failures remain available in {@link state}.
   */
  sync(graph: unknown): Promise<void> {
    if (!this.release.observe(readRelease(graph))) return Promise.resolve()
    const manifest = parseBootManifest(graph)
    if (entryTargets(manifest) !== entryTargets(this.desired)) this.generation++
    this.desired = manifest
    const generation = this.generation
    return this.enqueue(() => this.reconcile(generation))
  }

  /**
   * Retry failed entries against the latest graph, including an unchanged revision.
   * @returns after retry settlement, with remaining errors in {@link state}.
   */
  retry(): Promise<void> {
    const generation = ++this.generation
    return this.enqueue(() => this.reconcile(generation))
  }

  /**
   * Replace one entry's code in the same queue as graph updates; duplicate revisions are ignored.
   * Entries missing after a failed import are reconciled; bootstrap replacement fails before teardown.
   * Ignored while the connected Host serves another release than the page's boot release.
   * @param id - Package id from a rebuilt frame.
   * @param rev - Opaque revision selecting the rebuilt artifact.
   * @returns after queued work; replacement errors reject, while per-package reconciliation errors remain in {@link state}.
   */
  reload(id: string, rev: string): Promise<void> {
    if (!this.release.matches) return Promise.resolve()
    this.desired = {
      ...this.desired,
      modules: this.desired.modules.map(row => row.id === id ? { ...row, rev } : row),
    }
    return this.enqueue(async () => {
      const desired = this.desired.modules.find(row => row.id === id)
      if (this.stopped || desired === undefined) return
      const entry = this.managed.get(id)
      if (entry === undefined) {
        this.modules.invalidate(id, desired.rev)
        removeOwnedStyles(id)
        await this.reconcile(this.generation)
        return
      }
      if (this.revisions.get(id) === rev && entry.fiber?.state === ACTIVE) {
        if (this.operationFailures.delete(id)) this.publish(false)
        return
      }
      const generation = this.generation
      this.publish(true)
      await this.replace(entry, id, rev, generation)
      if (this.current(generation)) {
        this.operationFailures.delete(id)
        this.publish(false)
      }
    }, id)
  }

  /** Combine desired-code errors with diagnostics from the fibers that still own each entry. */
  private publish(syncing: boolean): void {
    let failures = this.snapshot.failures
    if (!syncing) {
      const current = new Map<string, string>()
      const waiting = new Map<string, string>()
      for (const [id, { fiber }] of this.managed) {
        if (!fiber || fiber.state === ACTIVE) continue
        if (fiber.state === PENDING) {
          const missing = Object.keys(fiber.inject).filter(service => fiber.ctx.get(service) === undefined)
          waiting.set(id, `client-modules: ${id} is waiting for activation (${missing.join(', ')})`)
          continue
        }
        const message = this.activationFailures.get(fiber)
        if (message !== undefined) current.set(id, message)
      }
      for (const [id, message] of this.operationFailures) current.set(id, message)
      for (const [id, message] of waiting) if (!current.has(id)) current.set(id, message)
      failures = Array.from(current, ([id, message]) => ({ id, message }))
    }
    this.snapshot = { syncing, failures }
    notifySubscribers(this.listeners, 'synchronization')
  }

  private enqueue(task: () => Promise<void>, subject = 'graph'): Promise<void> {
    const run = this.queue.then(task)
    // Each operation reports its own failure; later operations must still run.
    this.queue = run.then(() => undefined, (error: unknown) => {
      this.operationFailures.set(subject, String(error))
      this.publish(false)
    })
    return run
  }

  private current(generation: number): boolean {
    return !this.stopped && generation === this.generation
  }

  /** Keep ownership even when Loader rejects a module's plugin exports after inserting its entry. */
  private async create(loader: Loader, id: string): Promise<void> {
    const options = { name: id }
    const entryId = loader.ensureId(options)
    try {
      await loader.create(options)
    } finally {
      this.managed.set(id, loader.resolve(entryId))
    }
  }

  private async replace(entry: Entry, id: string, rev: string, generation: number): Promise<void> {
    const install = await this.index.prepareReplacement(id, rev)
    if (!this.current(generation)) return
    this.revisions.delete(id)
    await tearDownEntryFiber(entry)
    removeOwnedStyles(id)
    if (!this.current(generation)) return
    install()
    await this.modules.import(id, '', {})
    if (!this.current(generation)) return
    await entry.refresh()
    await entry.fiber?.await()
    if (entry.fiber === undefined) throw new Error(`client-modules: ${id} import failed (see console)`)
    this.revisions.set(id, rev)
  }

  private async collectActivationFailures(failures: Map<string, string>): Promise<void> {
    for (const [id, entry] of this.managed) {
      if (failures.has(id)) continue
      const fiber = entry.fiber
      if (!fiber) {
        failures.set(id, `Error: client-modules: ${id} import failed (see console)`)
        continue
      }
      if (fiber.state !== FAILED) continue
      try {
        await fiber.await()
      } catch (error) {
        this.activationFailures.set(fiber, String(error))
      }
    }
  }

  private async reconcile(generation: number): Promise<void> {
    if (!this.current(generation)) return
    const loader = this.loader
    if (loader === undefined) throw new Error('client-modules: entries have not started')
    const manifest = this.desired
    this.publish(true)
    const failures = new Map<string, string>()
    this.index.update(manifest, this.managed.keys())
    const wanted = new Set(manifest.plugins.map(row => row.id))
    for (const [id, entry] of this.managed) {
      if (wanted.has(id)) continue
      const fiber = entry.fiber
      loader.remove(entry.id)
      this.managed.delete(id)
      this.revisions.delete(id)
      // Removed fibers no longer appear in Loader.getTasks().
      while (fiber?.inertia !== undefined) await fiber.inertia
    }
    for (const row of manifest.modules) {
      if (!this.current(generation)) break
      try {
        const entry = this.managed.get(row.id)
        if (entry === undefined) {
          await this.modules.prefetch(row.id)
          if (!this.current(generation)) break
          await this.modules.import(row.id, '', {})
          if (!this.current(generation)) break
          await this.create(loader, row.id)
          this.revisions.set(row.id, row.rev)
        } else if (this.revisions.get(row.id) !== row.rev) {
          await this.replace(entry, row.id, row.rev, generation)
        } else if (entry.fiber === undefined) {
          await this.replace(entry, row.id, row.rev, generation)
        } else if (entry.fiber.state === FAILED) {
          // A retry with unchanged config is not a configuration change to persist.
          await entry.fiber.update(entry.options.config, true)
        }
      } catch (error) {
        failures.set(row.id, String(error))
      }
    }
    await loader.await()
    await this.collectActivationFailures(failures)
    this.index.prune([...loader.entries()].map(entry => entry.options.name))
    if (this.current(generation)) {
      this.operationFailures = failures
      this.publish(false)
    }
  }
}
