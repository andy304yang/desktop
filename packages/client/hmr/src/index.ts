/**
 * Host transport for Web client graph changes and rebuilt bundles. One interval
 * stat-polls every graph row's client bundle (polling by design: network mounts
 * deliver no inotify events), reports changes through
 * `clientModules.rebuilt(id)`, and serves the `/plugins/events` SSE channel
 * broadcasting graph/rebuilt frames to the browser half (src/client/).
 * The Web composition mounts this transport for live graph updates;
 * a development rebuild watcher also supplies bundle changes.
 */
import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
// Type imports carry the clientModules/webServer Context merges.
import type { ClientArtifactBaseline, ClientGraphChange } from '@deepseek-ai/dsh-client-modules'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { PluginsEventFrame } from './events.ts'
import { EVENTS_ENDPOINT } from './events.ts'

export type { PluginsEventFrame } from './events.ts'
export { EVENTS_ENDPOINT } from './events.ts'

/** Cordis plugin name. */
export const name = 'client-hmr'

/** Required services: the client graph and Web route registry. */
export const inject = ['clientModules', 'webServer']

/** Plugin config, validated by the same-named schemastery schema. */
export interface Config {
  /** Bundle stat-poll interval in milliseconds (default 500, the build-side watcher's polling default). */
  pollIntervalMs?: number
  /** Apply on-disk rebuilds to already open pages; new pages always load the latest graph. */
  reloadOpenPagesOnRebuild?: boolean
}

export const Config: z<Config> = z.object({
  pollIntervalMs: z.number().step(1).min(1).default(500),
  reloadOpenPagesOnRebuild: z.boolean().default(true),
})

/** Serialize one frame as an SSE data line. */
function sseData(frame: PluginsEventFrame): string {
  return `data: ${JSON.stringify(frame)}\n\n`
}

type WatchedBundleStat = Omit<ClientArtifactBaseline, 'path'>

type WatchedBundle = {
  -readonly [K in keyof ClientArtifactBaseline]: ClientArtifactBaseline[K]
} & { dirty: boolean }

/** Snapshot the executable bundle metadata that drives reloads. */
function bundleStat(path: string): WatchedBundleStat {
  const bundle = statSync(path)
  return { mtimeMs: bundle.mtimeMs, ctimeMs: bundle.ctimeMs, size: bundle.size }
}

/** Whether the executable bundle metadata is unchanged since its last publication. */
function sameBundleStat(left: WatchedBundleStat, right: WatchedBundleStat): boolean {
  return left.mtimeMs === right.mtimeMs
    && left.ctimeMs === right.ctimeMs
    && left.size === right.size
}

/**
 * Mount bundle watches and graph/rebuilt SSE delivery.
 * @param ctx - host plugin context carrying clientModules and webServer.
 * @param config - validated {@link Config}.
 */
export function apply(ctx: Context, config: Config): void {
  // schemastery's .default() guarantees the field is set after validation.
  const pollIntervalMs = config.pollIntervalMs as number

  // --- bundle watch: one HMR-owned stat poll ------------------------------
  const watched = new Map<string, WatchedBundle>()

  const publish = (id: string, watch: WatchedBundle, current: WatchedBundleStat | undefined): void => {
    try {
      ctx.clientModules.rebuilt(id)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        watch.dirty = true
        return
      }
      ctx.logger.warn(error)
    }
    if (current) Object.assign(watch, current, { dirty: false })
  }

  const checkWatch = (id: string, watch: WatchedBundle): void => {
    let current: WatchedBundleStat | undefined
    try {
      current = bundleStat(watch.path)
      if (!watch.dirty && sameBundleStat(current, watch)) return
    } catch (error) {
      watch.dirty = true
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        ctx.logger.warn(error)
        return
      }
      // A missing loose entry has no alternative. A removed publication may
      // have been replaced by a legacy package; let the registry resolve it.
      if (ctx.clientModules.clientPath(id) === watch.path) return
    }
    publish(id, watch, current)
  }

  const watchRow = (id: string, baseline: ClientArtifactBaseline): void => {
    const watch: WatchedBundle = { ...baseline, dirty: false }
    watched.set(id, watch)
    checkWatch(id, watch)
  }

  const pollWatches = (): void => {
    for (const [id, watch] of watched) checkWatch(id, watch)
  }

  // Diff the watch set against the current graph: drop watches for removed
  // rows (or rows whose bundle path moved), add watches for new rows.
  const syncWatches = (): void => {
    const rows = new Map<string, ClientArtifactBaseline>()
    for (const row of ctx.clientModules.graph().entries) {
      const watch = ctx.clientModules.artifactBaseline(row.id)
      if (watch !== undefined) rows.set(row.id, watch)
    }
    for (const [id, watch] of watched) {
      if (rows.get(id)?.path === watch.path) continue
      watched.delete(id)
    }
    for (const [id, watch] of rows) {
      if (!watched.has(id)) watchRow(id, watch)
    }
  }

  ctx.effect(() => {
    // Initial sync covers rows already in the graph; the subscription covers
    // rows arriving later (boot-window activations, including this plugin's
    // own row; bootstrap revisions also reach page diagnostics).
    syncWatches()
    const unsubscribe = ctx.clientModules.onGraphChanged(syncWatches)
    const timer = setInterval(pollWatches, pollIntervalMs)
    timer.unref()
    return () => {
      unsubscribe()
      clearInterval(timer)
      watched.clear()
    }
  }, 'client-hmr: bundle watches')

  // --- /plugins/events SSE channel ----------------------------------------
  const connections = new Map<ServerResponse, { page: string | null; release?: () => void }>()
  const registry = ctx.clientModules

  ctx.on('webserver/index-inject', (table) => {
    const page = randomUUID().replaceAll('-', '')
    registry.retainDocumentGraph(page)
    table.push({ kind: 'global', name: '__DSH_HMR_DOCUMENT__', value: page })
  })

  const sendGraph = (res: ServerResponse, page: string | null, stream?: AbortSignal): void => {
    const graph = registry.graph()
    if (page === null) {
      res.write(sseData({ type: 'graph', graph }))
      return
    }
    res.write(sseData({ type: 'graph', graph, offer: registry.retainDocumentGraph(page, stream) }))
  }

  const publishGraph = (change: ClientGraphChange): void => {
    if (change === 'bundle-rebuild' && config.reloadOpenPagesOnRebuild === false) return
    for (const [res, { page }] of connections) sendGraph(res, page)
  }

  const connect = (res: ServerResponse, page: string | null): void => {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      'connection': 'keep-alive',
    })
    // Comment line on open so clients/proxies see a live channel even when
    // no rebuild ever happens; EventSource frame parsing skips it naturally.
    res.write(': connected\n\n')
    const controller = page === null ? undefined : new AbortController()
    const release = controller ? () => { controller.abort() }
      : config.reloadOpenPagesOnRebuild === false ? registry.retainPageChunks() : undefined
    connections.set(res, { page, ...(release && { release }) })
    res.on('close', () => { release?.(); connections.delete(res) })
    sendGraph(res, page, controller?.signal)
  }

  ctx.effect(() => {
    const disposeRoute = ctx.webServer.register({
      kind: 'exact',
      path: EVENTS_ENDPOINT,
      handler: (req, res) => {
        const params = new URL(req.url ?? EVENTS_ENDPOINT, 'http://localhost').searchParams
        const page = params.get('page')
        if (page !== null && !/^[a-f0-9]{32}$/u.test(page)) {
          res.writeHead(400).end()
          return
        }
        if (req.method === 'POST' && page !== null) {
          const applied = params.get('applied')
          if (params.has('closed')) {
            for (const [stream, connection] of connections) {
              if (connection.page === page) {
                connections.delete(stream)
                stream.end()
              }
            }
            registry.releaseDocumentGraph(page)
          } else if (applied) {
            registry.releaseDocumentGraph(page, applied)
          }
          res.writeHead(204).end()
          return
        }
        if (req.method === 'HEAD') {
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }).end()
          return
        }
        if (req.method !== 'GET') {
          res.writeHead(405)
          res.end()
          return
        }
        connect(res, page)
      },
    })
    const unsubscribeGraph = ctx.clientModules.onGraphChanged(publishGraph)
    const live = config.reloadOpenPagesOnRebuild !== false
    const unsubscribe = ctx.clientModules.onRebuilt((id, rev) => {
      if (!live) return
      const line = sseData({ type: 'rebuilt', id, rev })
      for (const res of connections.keys()) res.write(line)
    }, live ? true : 'current')
    return () => {
      unsubscribeGraph()
      unsubscribe()
      disposeRoute()
      for (const [res, { release }] of connections) {
        release?.()
        res.destroy()
      }
      connections.clear()
    }
  }, 'client-hmr: /plugins/events channel')
}
