import codexIcon from './assets/codex.svg'
import workBuddyIcon from './assets/workbuddy.svg'

/** Shared identity for the external cards and the connection picker. */
export const externalBotHosts = [
  { id: 'codex', type: 'CODEX', name: 'Codex', description: '智能编码与工程执行', icon: codexIcon },
  { id: 'workbuddy', type: 'WORKBUDDY', name: 'WorkBuddy', description: '任务协作与交付执行', icon: workBuddyIcon },
] as const
