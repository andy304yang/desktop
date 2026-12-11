// This prompt also runs when the renderer and its locale service are unavailable.
const labels = {
  en: ['Loading workspace…', 'The workspace could not load.', 'Retry page sync', 'Retrying…'],
  zh: ['正在加载工作区…', '工作区未能加载。', '重试本页面同步', '正在重试…'],
  ja: ['ワークスペースを読み込み中…', 'ワークスペースを読み込めませんでした。', 'ページの同期を再試行', '再試行中…'],
  de: ['Arbeitsbereich wird geladen…', 'Der Arbeitsbereich konnte nicht geladen werden.', 'Synchronisierung erneut versuchen', 'Erneuter Versuch…'],
  es: ['Cargando el espacio de trabajo…', 'No se pudo cargar el espacio de trabajo.', 'Reintentar la sincronización', 'Reintentando…'],
  fr: ['Chargement de l’espace de travail…', 'Impossible de charger l’espace de travail.', 'Réessayer la synchronisation', 'Nouvelle tentative…'],
  pt: ['Carregando o espaço de trabalho…', 'Não foi possível carregar o espaço de trabalho.', 'Tentar sincronizar novamente', 'Tentando novamente…'],
  ru: ['Загрузка рабочего пространства…', 'Не удалось загрузить рабочее пространство.', 'Повторить синхронизацию', 'Повторная попытка…'],
} as const

/**
 * Read the recovery prompt for the current document.
 * @param lang - Document language tag.
 * @returns Loading, failure, retry and pending labels.
 */
export function workspaceRecoveryLabels(lang: string): readonly [string, string, string, string] {
  const key = lang.toLowerCase().split('-')[0] ?? ''
  return Object.hasOwn(labels, key) ? labels[key as keyof typeof labels] : labels.en
}
