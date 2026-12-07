/** Runtime template resolution and secret redaction for one MCP instance. */

import type { Context } from '@deepseek-ai/cordis'
import { credentialKey, type CredentialRecord, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import { assertTemplateSyntax, credentialRefsIn, resolveTemplateString } from './templates.ts'
import { describeError, McpLocalError, McpOAuthCredentialUnavailableError, redactSecrets } from './diagnostic.ts'
import type { Config } from './index.ts'
import { desktopMcpEndpoint } from './transport.ts'
import { refreshDesktopMcpOAuth, type DesktopMcpGrant } from './desktop-oauth.ts'

function desktopGrant(record: CredentialRecord | undefined, url: string) {
  const grant = record?.kind === 'grant' ? record.payload as (DesktopMcpGrant & { url: string }) | null : null
  if (grant?.url !== url || typeof grant.token !== 'string' || !grant.token) {
    throw new McpOAuthCredentialUnavailableError('Desktop MCP OAuth credentials are unavailable.')
  }
  return grant
}

/** Resolves raw configuration through the current credential provider and redacts every value it resolved. */
export class McpTemplateBinding {
  /** Enabled credential references from raw configuration, including currently unconfigured references. */
  readonly refs: ReadonlySet<string>
  /** Resolved values and their URL-encoded forms, retained for the instance lifetime. */
  private readonly secrets = new Set<string>()
  readonly desktop: boolean

  constructor(private readonly ctx: Context, private readonly config: Config) {
    const profile: unknown = ctx.root.get('profileContext')
    this.desktop = typeof profile === 'object' && profile !== null && 'name' in profile && profile.name === 'desktop'
    const strings = config.transport === 'stdio'
      ? [config.command, ...config.args, ...Object.values(config.env), config.cwd]
      : [config.url, ...Object.values(config.headers)]
    this.refs = new Set(config.expandTemplates ? strings.flatMap(credentialRefsIn) : [])
    if (config.expandTemplates) {
      for (const value of strings) assertTemplateSyntax(value, `mcp-client(${config.serverName})`)
      if (this.refs.size > 0 && ctx.get('credentials') === undefined) {
        throw new McpLocalError('MCP credential templates require a credentials provider')
      }
    }
  }

  /**
   * Replace every value this binding resolved, including earlier rotations.
   * @param text - diagnostic or upstream text.
   * @returns the text with resolved values replaced by `[redacted]`.
   */
  redact(text: string): string {
    return redactSecrets(text, this.secrets)
  }

  /**
   * Format a failure, naming the operation and redacting resolved values when templates are enabled.
   * @param error - caught operation failure.
   * @param operation - local operation name for the diagnostic.
   * @returns diagnostic text safe for the configured template mode.
   */
  diagnostic(error: unknown, operation: string): string {
    if (!this.config.expandTemplates) return this.redact(describeError(error))
    return `mcp-client(${this.config.serverName}): ${operation}: ${this.redact(describeError(error))}`
  }

  /**
   * Resolve transport strings without changing the plugin's raw configuration.
   * @param signal - cancellation checked before and after template resolution.
   * @returns resolved transport configuration, or the raw configuration when expansion is disabled.
   * @throws when a credential or the credentials provider is unavailable.
   */
  async resolve(signal: AbortSignal, rejectedAuthorization?: string): Promise<Config> {
    signal.throwIfAborted()
    const config = this.config
    if (this.desktop && config.transport === 'stdio') {
      throw new McpLocalError('Desktop MCP supports remote HTTPS servers only')
    }
    if (config.transport === 'streamable-http' && config.desktopOAuth) {
      const endpoint = desktopMcpEndpoint(config.url)
      if (!this.desktop) throw new McpLocalError('Desktop MCP OAuth is unavailable.')
      const credentials = this.ctx.get('credentials')
      const key = credentialKey('mcp-desktop', config.serverName)
      const needsRefresh = (grant: DesktopMcpGrant) =>
        `Bearer ${grant.token}` === rejectedAuthorization || (grant.expiresAt !== undefined && grant.expiresAt <= Date.now())
      let grant = desktopGrant(await credentials?.readRecord(key), endpoint.href)
      if (needsRefresh(grant)) {
        const refreshed = await credentials?.modifyRecord(key, async current => {
          signal.throwIfAborted()
          const effective = desktopGrant(current, endpoint.href)
          if (!needsRefresh(effective)) return undefined
          const next = await refreshDesktopMcpOAuth(effective, signal)
          return { kind: 'grant', payload: { url: endpoint.href, ...next } }
        })
        grant = desktopGrant(refreshed, endpoint.href)
      }
      this.secrets.add(grant.token)
      signal.throwIfAborted()
      return { ...config, headers: { Authorization: `Bearer ${grant.token}` } }
    }
    if (!config.expandTemplates) return this.validateEndpoint(config)
    const values = new Map<string, Promise<string | undefined>>()
    const credential = (ref: string): Promise<string | undefined> => {
      let value = values.get(ref)
      if (value === undefined) {
        const provider = this.ctx.get('credentials')
        if (provider === undefined) throw new McpLocalError('MCP credential templates require a credentials provider')
        value = provider.resolve(ref as CredentialRef).then((result) => {
          if (result !== undefined && result.value !== '') this.secrets.add(result.value).add(encodeURIComponent(result.value))
          return result?.value
        })
        values.set(ref, value)
      }
      return value
    }
    const resolve = async (value: string, path: string): Promise<string> => {
      const result = await resolveTemplateString(value, path, credential)
      signal.throwIfAborted()
      return result
    }
    const record = async (value: Record<string, string>, path: string): Promise<Record<string, string>> => {
      const resolved: Array<[string, string]> = []
      for (const [key, entry] of Object.entries(value)) resolved.push([key, await resolve(entry, `${path}.${key}`)])
      return Object.fromEntries(resolved)
    }
    if (config.transport === 'stdio') {
      const args: string[] = []
      for (const [index, arg] of config.args.entries()) args.push(await resolve(arg, `args[${index}]`))
      return {
        ...config,
        command: await resolve(config.command, 'command'),
        args,
        env: await record(config.env, 'env'),
        cwd: await resolve(config.cwd, 'cwd'),
      }
    }
    const remote = this.validateEndpoint({ ...config, url: await resolve(config.url, 'url') })
    return { ...remote, headers: await record(config.headers, 'headers') }
  }

  private validateEndpoint<T extends Config>(config: T): T {
    if (this.desktop && config.transport === 'streamable-http') {
      desktopMcpEndpoint(config.url)
    }
    return config
  }
}
