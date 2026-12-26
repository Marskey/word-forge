import type { Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import type { DictionaryPart } from '../src/adapters/local-dictionary'

export async function serveDictionary(page: Page, words: Record<string, DictionaryPart[]>) {
  const entries = Object.fromEntries(Object.entries(words).map(([headword, collegiate], id) =>
    [headword, [{ headword, id, collegiate, thesaurus: [] }]]))
  const translatedDefinitions = Object.values(words).flat().filter(([kind, , zh]) => kind === 'dt' && zh).length
  const translatedExamples = Object.values(words).flat().filter(([kind, , zh]) => kind === 'vi' && zh).length
  const body = gzipSync(JSON.stringify({ entries, forms: {} }))
  const hash = createHash('sha256').update(body).digest('hex')
  await page.route('**/api/local-dictionary?**', route => {
    const file = new URL(route.request().url()).searchParams.get('file')
    if (file === 'manifest.json') return route.fulfill({ json: { format: 1, translatedDefinitions, translatedExamples, entries: Object.keys(entries).length, bytes: body.length, shards: [hash] } })
    return file === hash + '.gz' ? route.fulfill({ body }) : route.abort()
  })
}
