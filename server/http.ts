export type Fetcher = typeof fetch

export class UpstreamHttpError extends Error {
  constructor(readonly status: number) { super('Upstream HTTP request failed') }
}

export function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function array(value: unknown): unknown[] { return Array.isArray(value) ? value : [] }
export function text(value: unknown): string { return typeof value === 'string' ? value.trim() : '' }

export async function remoteText(url: URL, fetcher: Fetcher, signal: AbortSignal, maxBytes = 2_000_000): Promise<string | null> {
  // Workers supports manual/follow only. Reject 3xx through !ok below so keys
  // and authorization headers are never forwarded to a redirect destination.
  const response = await fetcher(url, { signal, headers: { Accept: 'application/json, text/plain', 'User-Agent': 'WordForge/0.2 (personal vocabulary lookup)' }, redirect: 'manual' })
  if (response.status === 404) return null
  if (!response.ok) throw new UpstreamHttpError(response.status)
  if (!response.body) throw new Error('Empty dictionary response')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let result = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) throw new Error('Dictionary response too large')
      result += decoder.decode(value, { stream: true })
    }
    return result + decoder.decode()
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
