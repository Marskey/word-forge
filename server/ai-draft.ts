import { cloudConfig } from '../src/domain/cloud-config.ts'
import { normalizeLemma } from '../src/domain/learning.ts'
import { parseWordJson } from '../src/domain/word-json.ts'
import { AccountAccessError, bearerToken, requireAccount, type AccountEnvironment } from './account-access.ts'
import { object, type Fetcher } from './http.ts'

type Action = 'create' | 'describe' | 'submit' | 'read' | 'cancel'
interface LocalDraft { owner: string; expires: number; lemma: string; draft: Record<string, unknown> | null }
export interface DraftEnvironment extends AccountEnvironment {
  localDrafts?: Map<string, LocalDraft>
}

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: {
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff',
  } })
}

async function body(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json' || !request.body) {
    throw new AccountAccessError(415, 'content-type', 'Use application/json.')
  }
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let size = 0, text = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 32768) {
      void reader.cancel()
      throw new AccountAccessError(413, 'size', 'Limit the JSON body to 32 KiB.')
    }
    text += decoder.decode(value, { stream: true })
  }
  try { return object(JSON.parse(text + decoder.decode())) }
  catch { throw new AccountAccessError(400, 'invalid-json', 'Invalid JSON.') }
}

// Vite runs in one process. Deployed functions use the atomic database operation below.
function localAction(store: Map<string, LocalDraft>, action: Action, token: string, owner: string, lemma: string, draft: Record<string, unknown>) {
  if (action === 'create') {
    for (const [key, row] of store) if (row.expires <= Date.now()) store.delete(key)
    const key = crypto.randomUUID()
    store.set(key, { owner, expires: Date.now() + 600000, lemma, draft: null })
    return { token: key }
  }
  const row = store.get(token)
  if (!row || row.expires <= Date.now()) return null
  if (action === 'describe') return row.draft ? null : { lemma: row.lemma }
  if (action === 'submit') {
    if (row.draft || (row.lemma && row.lemma !== lemma)) return null
    row.draft = draft
    return { submitted: true }
  }
  if (row.owner !== owner) return null
  if (action === 'read') return { draft: row.draft }
  return { cancelled: store.delete(token) }
}

export async function handleAiDraft(request: Request, env: DraftEnvironment, fetcher: Fetcher = fetch) {
  const params = new URL(request.url).searchParams
  const external = params.has('token')
  const token = params.get(external ? 'token' : 'id') ?? ''
  const method = request.method
  const action: Action | undefined = external
    ? method === 'GET' ? 'describe' : method === 'POST' ? 'submit' : undefined
    : method === 'POST' ? 'create' : method === 'GET' ? 'read' : method === 'DELETE' ? 'cancel' : undefined
  if (!action) return reply({ error: 'Method not allowed.' }, 405)
  try {
    const auth = external ? undefined : bearerToken(request)
    if (action !== 'create' && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(token)) return reply({ error: 'Invalid link.' }, 400)
    const data = method === 'POST' ? await body(request) : {}
    const lemma = typeof data.lemma === 'string' ? normalizeLemma(data.lemma) : ''
    if (lemma && (lemma.length > 100 || !/^[a-z][a-z '\-’.]*$/.test(lemma))) return reply({ error: '请输入英文单词或短语。' }, 400)
    if (action === 'submit') {
      if (!lemma) return reply({ error: 'Include a lemma.' }, 400)
      try {
        const word = parseWordJson(JSON.stringify(data), { lemma: '', tags: [], phonetic: '', senses: [] })
        if (!word.senses.some(sense => sense.definition || sense.meaningZh || sense.exampleText) && !word.phonetic && !word.tags.length) {
          return reply({ error: 'Include learning content.' }, 400)
        }
      } catch (error) { return reply({ error: error instanceof Error ? error.message : 'Invalid word.' }, 400) }
      data.lemma = lemma
    }
    let result
    if (env.localDrafts) {
      const owner = external ? '' : (await requireAccount(request, env, fetcher)).id
      result = localAction(env.localDrafts, action, token, owner, lemma, data)
    } else {
      const config = cloudConfig(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY)
      if (!config) return reply({ error: 'AI 接口暂不可用。' }, 503)
      if (action === 'create') await requireAccount(request, env, fetcher)
      const response = await fetcher(config.url + '/rest/v1/rpc/ai_word_draft', {
        method: 'POST', redirect: 'manual', signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
        headers: { apikey: config.key, 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer ' + auth } : {}) },
        body: JSON.stringify({ p_action: action, p_token: token || null, p_lemma: lemma, p_draft: action === 'submit' ? data : null }),
      })
      if (!response.ok) return reply({ error: 'AI 接口暂不可用。' }, response.status === 401 ? 401 : 503)
      result = await response.json()
    }
    if (!result) return reply({ error: 'Link unavailable, already used or wrong lemma.' }, 410)
    if (action === 'describe') return reply({
      instruction: 'POST one English word entry as application/json to this exact URL including its token. Use the given lemma, or ask the user for one if blank. Give common senses, most common first, with simple English definitions, Simplified Chinese meanings, natural English examples and Chinese translations. Omit uncertain phonetics. Only one submission is accepted. The user reviews and saves it.',
      lemma: result.lemma,
      format: { lemma: result.lemma || 'English word or phrase', phonetic: 'IPA', tags: ['tag'], senses: [
        { partOfSpeech: 'part of speech', definition: 'definition', meaningZh: '中文释义', exampleText: 'example', exampleTranslation: '例句译文' },
      ] },
    })
    return reply(result)
  } catch (error) {
    if (error instanceof AccountAccessError) return reply({ error: error.message }, error.status)
    return reply({ error: 'AI 接口暂不可用。' }, 503)
  }
}
