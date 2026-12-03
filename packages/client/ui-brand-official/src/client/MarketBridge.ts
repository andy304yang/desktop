export const marketSessionChanged = 'sprix:session-changed'

interface MarketBridge {
  call<T>(action: string, input?: Record<string, string>): Promise<T>
}

export function callMarket<T>(action: string, input?: Record<string, string>): Promise<T> {
  const desktop = (window as Window & { sprixTestMarket?: MarketBridge }).sprixTestMarket
  if (!desktop) return Promise.reject(new Error('桌面服务未启动'))
  return desktop.call<T>(action, input)
}

export function marketError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^(?:Error invoking remote method 'sprix:market': )?(?:Error: )?/, '')
}
