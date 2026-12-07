/** Detect the Sprix desktop bridge exposed by Electron. */
export function isSprixDesktop(): boolean {
  return 'sprixTestMarket' in globalThis
}
