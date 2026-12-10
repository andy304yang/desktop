import { en, zh, type TaskFlowTranslate } from '../src/client/locales.ts'

function translate(dictionary: typeof en): TaskFlowTranslate {
  return (key, params) => dictionary[key].replace(/\{(\w+)\}/g,
    (match, name: string) => params && name in params ? String(params[name]) : match)
}

export const taskFlowZh = translate(zh)
export const taskFlowEn = translate(en)
