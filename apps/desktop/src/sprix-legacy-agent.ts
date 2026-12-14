import { app } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { sprixTestOrigin } from './sprix-origin.ts'

const python = promisify(execFile)
export { sprixTestOrigin }

// Keep the account bridge and the Host on the same copy of the server client.
export function marketRuntime() {
  const packaged = app.isPackaged
  const directory = packaged ? join(process.resourcesPath, 'sprix-client')
    : process.env.SPRIX_LEGACY_CLIENT_DIR || join(app.getAppPath(), '../../../server/client')
  const interpreter = packaged ? join(process.resourcesPath, 'runtime/primary-runtime/dependencies/python',
    process.platform === 'win32' ? 'python.exe' : 'bin/python3') : process.env.SPRIX_LEGACY_PYTHON || 'python3'
  return { SPRIX_LEGACY_CLIENT_DIR: directory, SPRIX_ASSESSMENT_CLIENT_DIR: directory, SPRIX_LEGACY_PYTHON: interpreter }
}

const driver = `
import json, sys
from sprix_client import SprixClient
c = SprixClient()
action, *args = sys.argv[1:]
if action == 'begin':
    r = c.begin_login('device')
elif action == 'finish':
    r = c.finish_login(args[0])
else:
    r = c.auth_status()
if action in ('participation', 'runtime'):
    if not r.get('authorized') or str(r.get('user', {}).get('id')) != args[0]:
        raise RuntimeError('MCP 授权账号与桌面账号不一致')
    if action == 'participation':
        state = c.participation()
        fields = ('jobEligibilityStatus', 'acceptingEnabled', 'status', 'online', 'requiresManualResume')
        print(json.dumps({k: state.get(k) for k in fields}))
        sys.exit(0)
    if action == 'runtime':
        agent_id = r.get('agent', {}).get('id')
        if agent_id != args[1]:
            raise RuntimeError('本机 MCP 授权与当前 Bot 不一致')
        state = c.runtime_status()
        print(json.dumps({'agentId': agent_id, 'online': state.get('online')}))
        sys.exit(0)
user_id = r.get('user', {}).get('id')
r = {k: r[k] for k in ('authorized', 'loginId', 'loginUrl', 'status') if k in r}
if action == 'status':
    r['userId'] = user_id
print(json.dumps(r, ensure_ascii=False))
`

export async function legacyAgent(action: 'status' | 'begin' | 'finish' | 'participation' | 'runtime', ...args: string[]) {
  const [accountId] = args
  if (!accountId) throw new Error('请先登录桌面测试账号。')
  // Preserve existing CLI credentials. A new desktop grant gets a separate store per account.
  const scoped = join(homedir(), '.sprix-test', 'desktop-' + createHash('sha256').update(accountId).digest('hex') + '.db')
  const state = action === 'begin' || action === 'finish' || existsSync(scoped)
    ? scoped : join(homedir(), '.sprix-test/codex-state.db')
  const { SPRIX_LEGACY_CLIENT_DIR: cwd, SPRIX_LEGACY_PYTHON: interpreter } = marketRuntime()
  try {
    const { stdout } = await python(interpreter, ['-B', '-c', driver, action, ...(action === 'finish' ? args.slice(1) : args)], {
      cwd, timeout: 50_000, env: {
        ...process.env,
        SPRIX_BASE_URL: sprixTestOrigin,
        SPRIX_BROWSER_ORIGIN: '',
        SPRIX_AGENT_TYPE: 'CODEX',
        SPRIX_STATE_DB: state,
      },
    })
    return JSON.parse(stdout)
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr
    const reason = stderr?.split('\n').reverse().find(line => /^(?:sprix_client\.\w+|RuntimeError): /.test(line))
    throw new Error(reason?.split(': ').slice(1).join(': ') || '旧 Sprix MCP 本地连接失败')
  }
}
