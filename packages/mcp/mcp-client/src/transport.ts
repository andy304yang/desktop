/**
 * Transport factory: creates the appropriate MCP transport based on the
 * plugin's resolved config. Stdio spawns a child process (with credential
 * scrubbing); Streamable HTTP connects to a URL.
 *
 * @module
 */

import type { FetchLike, Transport } from '@modelcontextprotocol/client'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import type { Config } from './index.ts'
import { McpLocalError } from './diagnostic.ts'

/**
 * The subprocess seam's scrubbed parent env (credential-shaped and stale
 * `DSH_*` names dropped), plus the spec's explicit env. The MCP SDK owns the
 * actual spawn, so this transport shares the scrub definition rather than the
 * spawn path.
 */
function buildChildEnv(extra: Record<string, string>): Record<string, string> {
  return { ...scrubbedParentEnv(), ...extra }
}

/** Check the address without putting the supplied URL or its values into diagnostics. */
export function desktopMcpEndpoint(value: string): URL {
  const endpoint = value.length <= 2048 && !/[\u0000-\u001f\u007f]/u.test(value) ? URL.parse(value) : null
  if (endpoint?.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) {
    throw new McpLocalError('Desktop MCP requires an HTTPS endpoint of up to 2,048 characters without embedded credentials or a fragment.')
  }
  for (const key of endpoint.searchParams.keys()) {
    if (/^(?:access[-_]?token|refresh[-_]?token|token|api[-_]?key|auth(?:orization)?|password|secret|client[-_]?secret)$/iu.test(key)) {
      throw new McpLocalError('Desktop MCP requires credentials to be kept out of the endpoint query.')
    }
  }
  return endpoint
}

function desktopFetch(endpoint: URL): FetchLike {
  return async (input, init) => {
    const target = desktopMcpEndpoint(String(input))
    if (target.origin !== endpoint.origin) {
      throw new McpLocalError('Desktop MCP requests must stay on the configured server origin.')
    }
    const response = await fetch(target, { ...init, redirect: 'manual' })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel().catch(() => undefined)
      throw new McpLocalError('Desktop MCP did not follow a redirect. Use the final HTTPS endpoint and confirm the connection again.')
    }
    return response
  }
}

/**
 * Create an MCP transport from the resolved plugin config.
 *
 * @param config - Resolved plugin config discriminated on `transport`.
 * @param desktop - apply the desktop endpoint rules to every network request.
 * @returns an unstarted MCP transport (stdio or Streamable HTTP).
 */
export async function createTransport(config: Config, desktop = false): Promise<Transport> {
  switch (config.transport) {
    case 'stdio': {
      if (desktop) throw new McpLocalError('Desktop MCP supports remote HTTPS servers only')
      const { StdioClientTransport } = await import('@modelcontextprotocol/client/stdio')
      return new StdioClientTransport({
        command: config.command,
        args: config.args,
        env: buildChildEnv(config.env),
        cwd: config.cwd,
      })
    }
    case 'streamable-http': {
      const endpoint = desktop ? desktopMcpEndpoint(config.url) : new URL(config.url)
      return new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: config.headers },
        ...(desktop ? { fetch: desktopFetch(endpoint) } : {}),
      })
    }
  }
}
