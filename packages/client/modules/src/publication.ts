/** A browser build is committed as one file so its entry and chunks always travel together. */
export interface ClientPublication {
  entry: string
  chunks: Record<string, string>
}

/**
 * Path atomically replaced when a complete browser build is ready.
 * @param entryPath - filesystem path of the browser entry.
 * @returns the sibling publication file path.
 */
export function publicationPath(entryPath: string): string {
  return entryPath + '.publication.json'
}

/** Published package-local client chunk names accepted by the on-demand route. */
const CLIENT_CHUNK = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/

/**
 * Whether the Host serves this sibling as a browser chunk.
 * @param name - sibling file name.
 * @returns whether the name identifies a browser chunk.
 */
export function isBrowserChunk(name: string): boolean {
  return CLIENT_CHUNK.test(name) && name !== 'client.node.js' && !name.startsWith('client.node.')
}
