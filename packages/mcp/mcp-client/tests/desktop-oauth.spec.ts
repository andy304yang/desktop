import { expect, it, vi } from 'vitest'
import { beginDesktopMcpOAuth, refreshDesktopMcpOAuth } from '../src/desktop-oauth.ts'
import { McpOAuthCredentialUnavailableError } from '../src/diagnostic.ts'

it('exchanges only a valid loopback callback with PKCE and the discovered issuer', async () => {
  const fetchLoopback = globalThis.fetch
  const original = 'https://fixture.example/mcp'
  const issuer = 'https://login.example'
  const calls: string[] = []
  let tokenBody: URLSearchParams | undefined
  let revokeGrant = false
  vi.stubGlobal('fetch', async (input: URL, init?: RequestInit) => {
    expect(init?.redirect).toBe('error')
    calls.push(input.href)
    if (input.pathname.startsWith('/.well-known/oauth-protected-resource')) {
      return Response.json({ resource: original, authorization_servers: [issuer] })
    }
    if (input.pathname === '/.well-known/oauth-authorization-server') {
      return Response.json({
        issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
        registration_endpoint: issuer + '/register', response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
        authorization_response_iss_parameter_supported: true,
      })
    }
    if (input.href === issuer + '/register') {
      expect(JSON.parse(String(init?.body)).grant_types).toEqual(['authorization_code', 'refresh_token'])
      return Response.json({ client_id: 'fixture-client', ...JSON.parse(String(init?.body)) }, { status: 201 })
    }
    if (input.href === issuer + '/token') {
      tokenBody = new URLSearchParams(String(init?.body))
      if (tokenBody.get('grant_type') === 'refresh_token') {
        if (revokeGrant) return Response.json({ error: 'invalid_grant' }, { status: 400 })
        return Response.json({ access_token: 'renewed-token', refresh_token: 'rotated-refresh', token_type: 'Bearer' })
      }
      return Response.json({ access_token: 'fixture-token', refresh_token: 'first-refresh', token_type: 'Bearer', expires_in: 300 })
    }
    return new Response(null, { status: 404 })
  })
  const lifetime = new AbortController()
  try {
    const attempt = await beginDesktopMcpOAuth(original, lifetime.signal)
    const browser = new URL(attempt.authorizeUrl)
    expect(browser.origin).toBe(issuer)
    expect(browser.searchParams.get('code_challenge_method')).toBe('S256')
    const redirect = new URL(browser.searchParams.get('redirect_uri')!)
    expect(redirect.hostname).toBe('127.0.0.1')
    redirect.searchParams.set('state', 'mismatched')
    redirect.searchParams.set('code', 'fixture-code')
    redirect.searchParams.set('iss', issuer)
    const denied = await fetchLoopback(redirect)
    expect(denied.status).toBe(400)
    await denied.text()
    expect(calls).not.toContain(issuer + '/token')
    redirect.searchParams.set('state', browser.searchParams.get('state')!)
    const received = await fetchLoopback(redirect)
    expect(received.ok).toBe(true)
    await received.text()
    const grant = await attempt.wait()
    expect(grant).toMatchObject({ token: 'fixture-token', refresh: { token: 'first-refresh' } })
    expect(grant.expiresAt).toBeGreaterThan(Date.now())
    expect(tokenBody?.get('code')).toBe('fixture-code')
    expect(tokenBody?.get('code_verifier')?.length).toBeGreaterThan(40)
    expect(tokenBody?.get('redirect_uri')).toBe(browser.searchParams.get('redirect_uri'))
    const renewed = await refreshDesktopMcpOAuth(grant, lifetime.signal)
    expect(renewed).toMatchObject({ token: 'renewed-token', refresh: { token: 'rotated-refresh' } })
    expect(tokenBody?.get('client_id')).toBe('fixture-client')
    expect(tokenBody?.get('resource')).toBe(original)
    expect(tokenBody?.get('refresh_token')).toBe('first-refresh')
    revokeGrant = true
    await expect(refreshDesktopMcpOAuth(renewed, lifetime.signal)).rejects.toBeInstanceOf(McpOAuthCredentialUnavailableError)
    expect(tokenBody?.get('refresh_token')).toBe('rotated-refresh')
  } finally {
    lifetime.abort()
    vi.unstubAllGlobals()
  }
})
