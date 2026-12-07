/** `reference` dictionaries for the unified `@` source and inline file navigation. */

import type {} from '@deepseek-ai/dsh-client-ui-slots'

/** Dictionary namespace owned by this plugin. */
export const NS = 'reference'

/**
 * Simplified Chinese dictionary (the key-set source of truth).
 *
 * The `time.*` bucket words are this namespace's own copy of the session-row
 * vocabulary: locale-owned copy keeps the words per plugin, while the
 * bucketing they name is the one shared {@link relativeTime} in ui-primitives.
 */
export const zh = {
  'section.files': '文件与文件夹',
  'section.subagents': '子智能体',
  'section.sessions': '对话',
  'candidate.noCwd': '（无工作目录）',
  'crumb.root': '工作区',
  'fileOpen.title': '无法打开文件',
  'fileOpen.failed': '无法打开“{path}”，请重试或关闭此提示',
  'fileOpen.missing': '本机找不到“{path}”。如果还需要这个文件，请在本机重新添加。',
  'fileOpen.close': '关闭',
  'fileOpen.retry': '重试',
  'fileOpen.addAgain': '重新添加文件',
  'fileOpen.pickerBlocked': '当前输入框暂时不能添加文件，请稍后再试。',
  'time.now': '刚刚',
  'time.minutes': '{n}分钟',
  'time.hours': '{n}小时',
  'time.days': '{n}天',
  'time.months': '{n}个月',
  'time.years': '{n}年',
} satisfies Record<string, string>

/** The reference namespace key union. */
export type ReferenceKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Reference menu and per-file navigation feedback. */
    reference: ReferenceKey
  }
}

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'section.files': 'Files & folders',
  'section.subagents': 'Subagents',
  'section.sessions': 'Sessions',
  'candidate.noCwd': '(no cwd)',
  'crumb.root': 'Workspace',
  'fileOpen.title': 'Couldn’t open file',
  'fileOpen.failed': 'Couldn’t open “{path}”. Try again or close this message.',
  'fileOpen.missing': '“{path}” wasn’t found on this device. Add it again if you still need it.',
  'fileOpen.close': 'Close',
  'fileOpen.retry': 'Retry',
  'fileOpen.addAgain': 'Add file again',
  'fileOpen.pickerBlocked': 'Files can’t be added to this draft right now. Try again shortly.',
  'time.now': 'now',
  'time.minutes': '{n}min',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n}mo',
  'time.years': '{n}y',
} satisfies Record<ReferenceKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'section.files': 'ファイルとフォルダ',
  'section.subagents': 'サブエージェント',
  'section.sessions': 'セッション',
  'candidate.noCwd': '（cwdなし）',
  'crumb.root': 'ワークスペース',
  'fileOpen.title': 'ファイルを開けませんでした',
  'fileOpen.failed': '「{path}」を開けませんでした。再試行するか、このメッセージを閉じてください。',
  'fileOpen.missing': 'この端末に「{path}」が見つかりません。必要な場合は再度追加してください。',
  'fileOpen.close': '閉じる',
  'fileOpen.retry': '再試行',
  'fileOpen.addAgain': 'ファイルを再追加',
  'fileOpen.pickerBlocked': '現在この下書きにファイルを追加できません。しばらくしてからもう一度お試しください。',
  'time.now': '今',
  'time.minutes': '{n}分',
  'time.hours': '{n}時間',
  'time.days': '{n}日',
  'time.months': '{n}か月',
  'time.years': '{n}年',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'section.files': 'Archivos y carpetas',
  'section.subagents': 'Subagentes',
  'section.sessions': 'Sesiones',
  'candidate.noCwd': '(sin cwd)',
  'crumb.root': 'Espacio de trabajo',
  'fileOpen.title': 'No se pudo abrir el archivo',
  'fileOpen.failed': 'No se pudo abrir "{path}". Inténtalo de nuevo o cierra este mensaje.',
  'fileOpen.missing': 'No se encontró «{path}» en este dispositivo. Añádelo de nuevo si lo necesitas.',
  'fileOpen.close': 'Cerrar',
  'fileOpen.retry': 'Reintentar',
  'fileOpen.addAgain': 'Volver a añadir archivo',
  'fileOpen.pickerBlocked': 'Por ahora no se pueden añadir archivos a este borrador. Vuelve a intentarlo en un momento.',
  'time.now': 'ahora',
  'time.minutes': '{n}min',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n}mo',
  'time.years': '{n}y',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'section.files': 'Fichiers et dossiers',
  'section.subagents': 'Sous-agents',
  'section.sessions': 'Séances',
  'candidate.noCwd': '(pas de cwd)',
  'crumb.root': 'Espace de travail',
  'fileOpen.title': "Impossible d'ouvrir le fichier",
  'fileOpen.failed': "Impossible d'ouvrir \"{path}\". Réessayez ou fermez ce message.",
  'fileOpen.missing': '« {path} » est introuvable sur cet appareil. Ajoutez-le à nouveau si nécessaire.',
  'fileOpen.close': 'Fermer',
  'fileOpen.retry': 'Réessayer',
  'fileOpen.addAgain': 'Ajouter à nouveau le fichier',
  'fileOpen.pickerBlocked': 'Impossible d’ajouter des fichiers à ce brouillon pour le moment. Réessayez dans un instant.',
  'time.now': 'maintenant',
  'time.minutes': '{n}min',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n}mo',
  'time.years': '{n}y',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'section.files': 'Dateien und Ordner',
  'section.subagents': 'Subagenten',
  'section.sessions': 'Sitzungen',
  'candidate.noCwd': '(kein CWD)',
  'crumb.root': 'Arbeitsbereich',
  'fileOpen.title': 'Datei konnte nicht geöffnet werden',
  'fileOpen.failed': '„{path}“ konnte nicht geöffnet werden. Versuchen Sie es erneut oder schließen Sie diese Nachricht.',
  'fileOpen.missing': '„{path}“ wurde auf diesem Gerät nicht gefunden. Fügen Sie die Datei bei Bedarf erneut hinzu.',
  'fileOpen.close': 'Schließen',
  'fileOpen.retry': 'Erneut versuchen',
  'fileOpen.addAgain': 'Datei erneut hinzufügen',
  'fileOpen.pickerBlocked': 'Diesem Entwurf können gerade keine Dateien hinzugefügt werden. Versuchen Sie es gleich noch einmal.',
  'time.now': 'jetzt',
  'time.minutes': '{n}min',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n}mo',
  'time.years': '{n}y',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'section.files': 'Файлы и папки',
  'section.subagents': 'Субагенты',
  'section.sessions': 'Сессии',
  'candidate.noCwd': '(без КДВ)',
  'crumb.root': 'Рабочая область',
  'fileOpen.title': 'Не удалось открыть файл',
  'fileOpen.failed': 'Не удалось открыть «{path}». Попробуйте еще раз или закройте это сообщение.',
  'fileOpen.missing': '«{path}» не найден на этом устройстве. Добавьте файл снова, если он нужен.',
  'fileOpen.close': 'Закрыть',
  'fileOpen.retry': 'Повторить',
  'fileOpen.addAgain': 'Добавить файл снова',
  'fileOpen.pickerBlocked': 'Сейчас нельзя добавить файлы в этот черновик. Попробуйте ещё раз чуть позже.',
  'time.now': 'сейчас',
  'time.minutes': '{n}мин',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n}mo',
  'time.years': '{n}y',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'section.files': 'Arquivos e pastas',
  'section.subagents': 'Subagentes',
  'section.sessions': 'Sessões',
  'candidate.noCwd': '(sem cwd)',
  'crumb.root': 'Espaço de trabalho',
  'fileOpen.title': 'Não foi possível abrir o arquivo',
  'fileOpen.failed': 'Não foi possível abrir “{path}”. Tente novamente ou feche esta mensagem.',
  'fileOpen.missing': '“{path}” não foi encontrado neste dispositivo. Se precisar do arquivo, adicione-o novamente.',
  'fileOpen.close': 'Fechar',
  'fileOpen.retry': 'Tentar novamente',
  'fileOpen.addAgain': 'Adicionar arquivo novamente',
  'fileOpen.pickerBlocked': 'Não é possível adicionar arquivos a este rascunho agora. Tente de novo em instantes.',
  'time.now': 'agora',
  'time.minutes': '{n}min',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n} mês',
  'time.years': '{n}s',
} satisfies Record<keyof typeof en, string>
