/**
 * Internal platform-profile builders for the local sandbox provider.
 *
 * @module @deepseek-ai/dsh-sandbox-local/profiles
 */

import { grantArgs as landlockGrantArgs } from '@deepseek-ai/node-addon-system/landlock-run'
import { canonicalPath, workspaceWritableRoots, writableRoots } from '@deepseek-ai/dsh-sandbox'
import type { SandboxPolicy } from '@deepseek-ai/dsh-sandbox'

/**
 * Build the bwrap profile arguments for one file-effect policy.
 * @param policy - file-effect policy to express as bwrap mounts.
 * @returns profile arguments before the trailing separator and command argv.
 */
export function bwrapProfileArgs(policy: SandboxPolicy): string[] {
  const args = ['--ro-bind', '/', '/', '--dev', '/dev', '--unshare-pid', '--proc', '/proc', '--die-with-parent']
  if (policy.mode === 'workspace-write') {
    args.push('--tmpfs', '/tmp')
    for (const root of workspaceWritableRoots(policy)) args.push('--bind', root, root)
  }
  return args
}

/**
 * Build the Landlock launcher grants for one file-effect policy.
 * @param policy - file-effect policy to express as Landlock allow-list grants.
 * @returns launcher grant arguments before the trailing separator and command argv.
 */
export function landlockProfileArgs(policy: SandboxPolicy): string[] {
  const readWrite = ['/dev/null']
  if (policy.mode === 'workspace-write') {
    readWrite.push('/tmp', ...workspaceWritableRoots(policy))
  }
  return landlockGrantArgs({ readOnly: ['/'], readWrite })
}

/** Quote one path as an SBPL string literal. */
function sbplString(path: string): string {
  return `"${path.replaceAll('\\', String.raw`\\`).replaceAll('"', String.raw`\"`)}"`
}

/**
 * Build the sandbox-exec arguments and SBPL profile for one policy. The
 * workspace-owned writable roots (workspace plus explicit extra directories)
 * come from the shared {@link writableRoots} helper (canonical, deduplicated)
 * so the Seatbelt grant and the in-process fs fence
 * (`@deepseek-ai/dsh-fs-sandbox`) can never drift apart; the helper adds the
 * documented Seatbelt temp areas.
 * @param policy - file-effect policy to express as an SBPL profile.
 * @returns sandbox-exec arguments before the trailing separator and command argv.
 */
export function seatbeltProfileArgs(policy: SandboxPolicy): string[] {
  const forms = ['(version 1)', '(allow default)', '(deny file-write*)', `(allow file-write* (literal ${sbplString('/dev/null')}))`]
  const roots = writableRoots(policy)
  if (roots.length > 0) {
    forms.push(`(allow file-write* ${roots.map(root => `(subpath ${sbplString(root)})`).join(' ')})`)
  }
  return ['-p', forms.join(' ')]
}


/** Read-only macOS and system-wide toolchain files used to launch ordinary shell commands. */
const MAC_TERMINAL_RUNTIME_ROOTS = [
  '/System/Library', '/System/Cryptexes/OS/usr/lib', '/bin', '/usr/bin', '/usr/lib', '/usr/libexec', '/usr/share', '/Library/Apple/System/Library',
  '/Library/Developer/CommandLineTools', '/Library/Frameworks/Python.framework',
  '/opt/homebrew/bin', '/opt/homebrew/Cellar', '/opt/homebrew/opt', '/opt/homebrew/lib', '/opt/homebrew/share',
  '/usr/local/bin', '/usr/local/Cellar', '/usr/local/opt', '/usr/local/lib', '/usr/local/share',
]

/** Enforce file contents and network access on the command and all of its descendants. */
export function desktopSeatbeltProfileArgs(policy: SandboxPolicy, temp: string | undefined): string[] {
  const writable = workspaceWritableRoots(policy)
  const scratch = temp === undefined ? [] : [temp]
  const readable = [...new Set([...MAC_TERMINAL_RUNTIME_ROOTS.map(canonicalPath), policy.workspaceRoot, ...writable, ...scratch])]
  const exactReads = [
    '/', '/dev/null', '/dev/random', '/dev/urandom', '/dev/tty',
    '/etc/ssl/openssl.cnf', '/opt/homebrew/etc/openssl@3/openssl.cnf', '/usr/local/etc/openssl@3/openssl.cnf',
  ].map(path => `(literal ${sbplString(canonicalPath(path))})`)
  const readFilters = [...exactReads, ...readable.map(path => `(subpath ${sbplString(path)})`)]
  const writeFilters = ['(literal "/dev/null")', '(literal "/dev/tty")',
    ...[...writable, ...scratch].map(path => `(subpath ${sbplString(path)})`)]
  return ['-p', [
    '(version 1)', '(allow default)', '(deny file-read-data)', '(deny file-write*)', '(deny network*)',
    `(allow file-read-data ${readFilters.join(' ')})`,
    `(allow file-write* ${writeFilters.join(' ')})`,
  ].join(' ')]
}
