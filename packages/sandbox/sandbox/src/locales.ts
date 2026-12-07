/** Locale-owned sandbox approval text; audit inputs remain verbatim. */
import type { EscalationTarget } from './escalation.ts'

/** English escalation messages. */
export const en = {
  escalation: (mode: string, justification: string): string => `Allow this operation with ${mode} permissions: ${justification}`,
}

/** Chinese escalation messages. */
export const zh = {
  escalation: (mode: string, justification: string): string => mode === 'danger-full-access'
    ? `本次操作将解除工作区沙箱限制，仍受系统权限限制。申请原因：${justification}`
    : `允许本次操作使用 ${mode} 权限：${justification}`,
} satisfies typeof en

/** Japanese escalation messages. */
export const ja = {
  escalation: (mode: string, justification: string): string => `${mode} 権限でこの操作を許可します：${justification}`,
} satisfies typeof en

/** Spanish dictionary, checked against the English keys. */
export const es = {
  escalation: (mode: string, justification: string): string => `Permitir esta operación con permisos ${mode}: ${justification}`,
} satisfies typeof en

/** French dictionary, checked against the English keys. */
export const fr = {
  escalation: (mode: string, justification: string): string => `Autoriser cette opération avec les permissions ${mode} : ${justification}`,
} satisfies typeof en

/** German dictionary, checked against the English keys. */
export const de = {
  escalation: (mode: string, justification: string): string => `Diesen Vorgang mit ${mode}-Berechtigungen zulassen: ${justification}`,
} satisfies typeof en

/** Russian dictionary, checked against the English keys. */
export const ru = {
  escalation: (mode: string, justification: string): string => `Разрешить эту операцию с правами ${mode}: ${justification}`,
} satisfies typeof en

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  escalation: (mode: string, justification: string): string => `Permitir esta operação com permissões ${mode}: ${justification}`,
} satisfies typeof en

/**
 * Build translations for the existing Client localized-text resolver.
 * @param mode - requested sandbox mode.
 * @param justification - raw model justification, preserved in every translation.
 * @param targets - exact file operations confirmed for the execution.
 * @returns localized approval text.
 */
export function escalationDisplayReason(mode: string, justification: string, targets?: readonly EscalationTarget[]): Record<'en' | 'zh' | 'ja' | 'es' | 'fr' | 'de' | 'ru' | 'pt', string> {
  const englishTargets = renderEscalationTargets(targets, 'en')
  return {
    en: en.escalation(mode, justification) + englishTargets,
    zh: zh.escalation(mode, justification) + renderEscalationTargets(targets, 'zh'),
    ja: ja.escalation(mode, justification) + englishTargets,
    es: es.escalation(mode, justification) + englishTargets,
    fr: fr.escalation(mode, justification) + englishTargets,
    de: de.escalation(mode, justification) + englishTargets,
    ru: ru.escalation(mode, justification) + englishTargets,
    pt: pt.escalation(mode, justification) + englishTargets,
  }
}

const effectNames = {
  en: { write: 'Write or replace', edit: 'Edit', add: 'Create or replace', update: 'Edit', delete: 'Delete', move: 'Move and edit' },
  zh: { write: '写入或覆盖', edit: '编辑', add: '创建或覆盖', update: '编辑', delete: '删除', move: '移动并编辑' },
}

/** Append the approved effects in order, showing both paths for each move. */
export function renderEscalationTargets(targets: readonly EscalationTarget[] | undefined, locale: keyof typeof effectNames): string {
  if (targets === undefined || targets.length === 0) return ''
  return '\n' + targets.map(target => {
    const path = JSON.stringify(target.path)
    const effect = `${effectNames[locale][target.kind]} ${path}`
    return target.kind === 'move' ? `${effect} → ${JSON.stringify(target.destination)}` : effect
  }).join('\n')
}
