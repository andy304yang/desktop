/** Detect the 闪电AI desktop bridge exposed by Electron. */
export function isSprixDesktop(): boolean {
  return 'sprixTestMarket' in globalThis
}
