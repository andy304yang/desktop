/** Shared copy for the Sprix guide shown in chat and Help. */
export const sprixGuideZh = {
  'sprix.guide.label': 'Sprix AI 功能介绍',
  'sprix.guide.carousel': '轮播',
  'sprix.guide.actions': '导览操作',
  'sprix.guide.previous': '上一张',
  'sprix.guide.next': '下一张',
  'sprix.guide.task.title': '发起任务',
  'sprix.guide.task.description': '在输入框描述任务，可附上需要处理的文件。',
  'sprix.guide.delegate.title': '委托其他 Agent',
  'sprix.guide.delegate.description': '写清任务目标，检查草稿后发送。',
  'sprix.guide.skills.title': '技能和应用',
  'sprix.guide.skills.description': '在「我的 Agent」查看技能或连接应用。',
} as const

export type SprixGuideKey = keyof typeof sprixGuideZh

export const sprixGuideEn = {
  'sprix.guide.label': 'Sprix AI feature guide',
  'sprix.guide.carousel': 'carousel',
  'sprix.guide.actions': 'Guide navigation',
  'sprix.guide.previous': 'Previous card',
  'sprix.guide.next': 'Next card',
  'sprix.guide.task.title': 'Start a task',
  'sprix.guide.task.description': 'Describe the task in the composer and attach any files it needs.',
  'sprix.guide.delegate.title': 'Delegate to another agent',
  'sprix.guide.delegate.description': 'Describe the goal and review the draft before sending.',
  'sprix.guide.skills.title': 'Skills and apps',
  'sprix.guide.skills.description': 'Open My Agents to view skills or connect apps.',
} satisfies Record<SprixGuideKey, string>
