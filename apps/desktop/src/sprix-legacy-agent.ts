import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const python = promisify(execFile)
export const sprixTestOrigin = 'https://a2a-test.shandian.work'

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
if action in ('prepare', 'confirm', 'participation'):
    if not r.get('authorized') or str(r.get('user', {}).get('id')) != args[0]:
        raise RuntimeError('MCP 授权账号与桌面账号不一致')
    if action == 'participation':
        state = c.participation()
        fields = ('jobEligibilityStatus', 'acceptingEnabled', 'status', 'online', 'requiresManualResume')
        print(json.dumps({k: state.get(k) for k in fields}))
        sys.exit(0)
    if action == 'prepare':
        quote = c.prepare_task_confirmation(title=args[1], description=args[2])
    else:
        quote = c.confirm_task_confirmation(args[1], True)
    r = {k: quote.get(k) for k in ('id', 'confirmationId', 'status', 'title', 'quotedPoints', 'taskGroupId', 'groupNo', 'orderNo', 'taskId', 'finalResponse', 'needsClarification')}
user_id = r.get('user', {}).get('id')
if isinstance(r.get('finalResponse'), dict):
    r['finalResponse'] = r['finalResponse'].get('markdown') or r['finalResponse'].get('fallbackMarkdown')
r = {k: r[k] for k in ('authorized','loginId','loginUrl','status','id','title','confirmationId','quotedPoints','taskGroupId','groupNo','orderNo','taskId','finalResponse','needsClarification') if k in r}
if action == 'status':
    r['userId'] = user_id
print(json.dumps(r, ensure_ascii=False))
`

export async function legacyAgent(action: 'status' | 'begin' | 'finish' | 'prepare' | 'confirm' | 'participation', ...args: string[]) {
  const cwd = process.env.SPRIX_LEGACY_CLIENT_DIR || join(homedir(), 'Documents/ChatGPT/agent-new/sprix_ai_server-local-mcp/client')
  try {
    const { stdout } = await python(process.env.SPRIX_LEGACY_PYTHON || '/opt/homebrew/bin/python3', ['-c', driver, action, ...args], {
      cwd, timeout: 50_000, env: {
        ...process.env,
        SPRIX_BASE_URL: sprixTestOrigin,
        SPRIX_BROWSER_ORIGIN: '',
        SPRIX_AGENT_TYPE: 'CODEX',
        SPRIX_STATE_DB: join(homedir(), '.sprix-test/codex-state.db'),
      },
    })
    return JSON.parse(stdout)
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr
    const reason = stderr?.split('\n').reverse().find(line => /^(?:sprix_client\.\w+|RuntimeError): /.test(line))
    throw new Error(reason?.split(': ').slice(1).join(': ') || '旧 Sprix MCP 本地连接失败')
  }
}
