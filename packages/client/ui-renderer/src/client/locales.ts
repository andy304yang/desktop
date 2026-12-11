// The renderer can be waiting before the locale plugin itself has remounted.
const workspaceLoading = {
  en: 'Loading workspace…',
  zh: '正在加载工作区…',
  ja: 'ワークスペースを読み込み中…',
  de: 'Arbeitsbereich wird geladen…',
  es: 'Cargando el espacio de trabajo…',
  fr: 'Chargement de l’espace de travail…',
  pt: 'Carregando o espaço de trabalho…',
  ru: 'Загрузка рабочего пространства…',
}

/**
 * Read the workspace loading label in the document's current language.
 * @returns localized accessible name for the progress indicator.
 */
export function workspaceLoadingLabel(): string {
  const language = document.documentElement.lang.toLowerCase().split('-')[0] ?? ''
  return Object.hasOwn(workspaceLoading, language)
    ? workspaceLoading[language as keyof typeof workspaceLoading]
    : workspaceLoading.en
}
