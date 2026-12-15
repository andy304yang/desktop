import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  auth, discoverOAuthServerInfo, OAuthError, refreshAuthorization, type OAuthClientProvider, type OAuthDiscoveryState,
  type OAuthTokens, type StoredOAuthClientInformation,
} from '@modelcontextprotocol/client'
import { McpLocalError, McpOAuthCredentialUnavailableError } from './diagnostic.ts'
import { desktopMcpEndpoint } from './transport.ts'

export type DesktopMcpGrant = {
  token: string
  expiresAt?: number
  refresh?: {
    token: string
    client: StoredOAuthClientInformation
    authorizationServerUrl: string
    metadata?: OAuthDiscoveryState['authorizationServerMetadata']
    resource?: string
  }
}

function oauthFetch(signal: AbortSignal) {
  return (url: string | URL, init?: RequestInit) => fetch(desktopMcpEndpoint(String(url)), {
    ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal, redirect: 'error',
  })
}

function toGrant(tokens: OAuthTokens, refresh?: DesktopMcpGrant['refresh']): DesktopMcpGrant {
  if (tokens.token_type.toLowerCase() !== 'bearer' || !tokens.access_token) {
    throw new McpLocalError('MCP OAuth did not supply a bearer token.')
  }
  return {
    token: tokens.access_token,
    ...(tokens.expires_in !== undefined && Number.isFinite(tokens.expires_in)
      ? { expiresAt: Date.now() + tokens.expires_in * 1000 } : {}),
    ...(refresh ? { refresh } : {}),
  }
}

export async function refreshDesktopMcpOAuth(grant: DesktopMcpGrant, signal: AbortSignal): Promise<DesktopMcpGrant> {
  const refresh = grant.refresh
  if (!refresh) throw new McpOAuthCredentialUnavailableError('Desktop MCP OAuth requires authorization.')
  const { authorizationServerUrl, metadata, client, resource } = refresh
  try {
    const tokens = await refreshAuthorization(desktopMcpEndpoint(authorizationServerUrl), {
      ...(metadata ? { metadata } : {}),
      ...(resource ? { resource: desktopMcpEndpoint(resource) } : {}),
      clientInformation: client,
      refreshToken: refresh.token,
      fetchFn: oauthFetch(signal),
    })
    return toGrant(tokens, { ...refresh, token: tokens.refresh_token || refresh.token })
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof OAuthError && ['invalid_grant', 'invalid_client', 'unauthorized_client', 'unsupported_grant_type'].includes(error.code)) {
      throw new McpOAuthCredentialUnavailableError('Desktop MCP OAuth requires authorization.')
    }
    throw new McpLocalError('Desktop MCP OAuth could not refresh the connection.')
  }
}

/** One isolated browser authorization; the code and token stay in the Host. */
export async function beginDesktopMcpOAuth(serverUrl: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const state = randomBytes(32).toString('base64url')
  const callback = Promise.withResolvers<{ code: string; issuer?: string }>()
  void callback.promise.catch(() => undefined)
  let completed = false
  let redirectUrl = ''
  let authorizeUrl: URL | undefined
  let verifier = ''
  let grant: DesktopMcpGrant | undefined
  let discovery: OAuthDiscoveryState | undefined
  let resource: string | undefined
  const registrations = new Map<string | undefined, StoredOAuthClientInformation>()
  const server = createServer((request, response) => {
    const url = URL.parse(request.url ?? '/', 'http://127.0.0.1')
    if (!url || !redirectUrl || request.headers.host !== new URL(redirectUrl).host) {
      response.writeHead(400).end(); return
    }
    const incoming = Buffer.from(url.searchParams.get('state') ?? '')
    const expected = Buffer.from(state)
    if (request.method !== 'GET' || url.pathname !== '/callback'
      || url.searchParams.getAll('state').length !== 1
      || incoming.length !== expected.length || !timingSafeEqual(incoming, expected)) {
      response.writeHead(400, { 'cache-control': 'no-store' }).end()
      return
    }
    if (completed || signal.aborted) { response.writeHead(410).end(); return }
    const code = url.searchParams.get('code')
    completed = true
    if (!code || url.searchParams.getAll('code').length !== 1 || url.searchParams.has('error')) {
      callback.reject(new McpLocalError('MCP OAuth was declined or the callback was incomplete.'))
      response.writeHead(400, { 'cache-control': 'no-store' }).end('授权未完成，请返回闪电 AI。')
      return
    }
    const issuer = url.searchParams.get('iss')
    callback.resolve({ code, ...(issuer === null ? {} : { issuer }) })
    response.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' })
      .end('已收到授权回调。请返回闪电 AI 查看连接结果。')
  })
  const abort = () => callback.reject(signal.reason)
  const cleanup = () => {
    signal.removeEventListener('abort', abort)
    server.close()
  }
  signal.addEventListener('abort', abort, { once: true })
  try {
    const fetchFn = oauthFetch(signal)
    discovery = await discoverOAuthServerInfo(serverUrl, { fetchFn })
    signal.throwIfAborted()
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen({ host: '127.0.0.1', port: 0, signal }, resolve)
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    signal.throwIfAborted()
    redirectUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`
    const provider: OAuthClientProvider = {
      redirectUrl,
      get clientMetadata() {
        const supportsRefresh = discovery?.authorizationServerMetadata?.grant_types_supported?.includes('refresh_token')
        return {
          client_name: '闪电AI Desktop',
          redirect_uris: [redirectUrl],
          token_endpoint_auth_method: 'none',
          grant_types: supportsRefresh ? ['authorization_code', 'refresh_token'] : ['authorization_code'],
          response_types: ['code'],
        }
      },
      state: () => state,
      clientInformation: context => registrations.get(context?.issuer),
      saveClientInformation: (information, context) => { registrations.set(context?.issuer, information) },
      tokens: () => undefined,
      discoveryState: () => discovery,
      saveDiscoveryState: (value) => { discovery = value },
      saveResourceUrl: (value) => { resource = value },
      saveTokens: (tokens, context) => {
        const client = registrations.get(context?.issuer)
        let refresh: DesktopMcpGrant['refresh']
        if (tokens.refresh_token && client && discovery) {
          const metadata = discovery.authorizationServerMetadata
          refresh = {
            token: tokens.refresh_token,
            client: {
              client_id: client.client_id,
              ...('client_secret' in client && client.client_secret ? { client_secret: client.client_secret } : {}),
            },
            authorizationServerUrl: discovery.authorizationServerUrl,
            ...(resource ? { resource } : {}),
            ...(metadata ? { metadata: {
              issuer: metadata.issuer,
              authorization_endpoint: metadata.authorization_endpoint,
              token_endpoint: metadata.token_endpoint,
              response_types_supported: metadata.response_types_supported,
              ...(metadata.token_endpoint_auth_methods_supported
                ? { token_endpoint_auth_methods_supported: metadata.token_endpoint_auth_methods_supported } : {}),
            } } : {}),
          }
        }
        grant = toGrant(tokens, refresh)
      },
      redirectToAuthorization: (url) => {
        if (url.protocol !== 'https:' || url.username || url.password) {
          throw new McpLocalError('MCP OAuth requires a secure browser authorization URL.')
        }
        authorizeUrl = url
      },
      saveCodeVerifier: (value) => { verifier = value },
      codeVerifier: () => verifier,
    }
    if (await auth(provider, { serverUrl, fetchFn }) !== 'REDIRECT' || !authorizeUrl) {
      throw new McpLocalError('The MCP server did not start a browser authorization.')
    }
    const wait = async (): Promise<DesktopMcpGrant> => {
      try {
        const { code, issuer } = await callback.promise
        signal.throwIfAborted()
        const result = await auth(provider, {
          serverUrl, authorizationCode: code, fetchFn, ...(issuer === undefined ? {} : { iss: issuer }),
        })
        if (result !== 'AUTHORIZED' || !grant) throw new McpLocalError('MCP OAuth token exchange did not finish.')
        return grant
      } finally { cleanup() }
    }
    return { authorizeUrl: authorizeUrl.href, wait, cleanup }
  } catch (error) {
    cleanup()
    throw error
  }
}
