import { mwProducts, type LookupResult, type MerriamWebsterProduct, type PronunciationResult } from '../src/domain/content.ts'
import { remoteText, type Fetcher } from './http.ts'
import { kaikkiUrl, parseKaikki } from './providers/kaikki.ts'
import { selectExample, tatoebaUrl } from './providers/tatoeba.ts'
import { parseMwContent, parseMwHeadwords, parseMwWordForms } from './providers/mw-content.ts'
import { handlePronunciation, type PronunciationEnvironment } from './pronunciation.ts'
import { lookupFrequency } from './word-frequency.ts'

export interface LookupEnvironment extends PronunciationEnvironment { MERRIAM_WEBSTER_LEARNERS_API_KEY?: string }

async function mwLookup(lemma: string, env: LookupEnvironment, fetcher: Fetcher, signal: AbortSignal) {
  const learnerKey = env.MERRIAM_WEBSTER_LEARNERS_API_KEY?.trim()
  const key = learnerKey || env.MERRIAM_WEBSTER_API_KEY?.trim()
  if (!key) return { entries: [], wordForms: [], headwords: [] }
  const product = learnerKey ? 'learners' : env.MERRIAM_WEBSTER_DICTIONARY?.trim() || 'collegiate'
  if (!Object.hasOwn(mwProducts, product)) throw new Error('MW 产品配置无效，已尝试免费词典。')
  const url = new URL(`https://www.dictionaryapi.com/api/v3/references/${product}/json/${encodeURIComponent(lemma)}`)
  url.searchParams.set('key', key)
  const body = await remoteText(url, fetcher, signal)
  if (body && !body.trimStart().startsWith('[') && /invalid api key|not subscribed|unauthorized/i.test(body)) throw new Error('MW Key 无效或与所选词典产品不匹配，已尝试免费词典。')
  const raw: unknown = body ? JSON.parse(body) : []
  const entries = parseMwContent(raw, lemma, product as MerriamWebsterProduct)
  return { entries, wordForms: parseMwWordForms(raw, lemma, product as MerriamWebsterProduct), headwords: entries.length ? [] : parseMwHeadwords(raw, lemma, product as MerriamWebsterProduct) }
}

function json(value: object, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
}

export async function handleLookup(request: Request, fetcher: Fetcher = fetch, env: LookupEnvironment = {}): Promise<Response> {
  if (request.method !== 'GET') return json({ error: '仅支持 GET 查词请求。' }, 405)
  const params = new URL(request.url).searchParams
  const lemma = (params.get('word') ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
  if (!lemma || lemma.length > 100 || !/^[a-z][a-z '\-’.]*$/.test(lemma)) return json({ error: '请输入英文单词或短语（最多 100 个字符）。' }, 400)
  const pronunciationSource = params.get('pronunciationSource') ?? 'wiktionary'
  if (pronunciationSource !== 'wiktionary' && pronunciationSource !== 'merriam-webster') return json({ error: '不支持此发音来源。' }, 400)
  const frequency = lookupFrequency(lemma)
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(14000)])
  const shortSignal = () => AbortSignal.any([signal, AbortSignal.timeout(7000)])
  // Meanings and pronunciation can use the same MW product. Share that GET
  // within this lookup, including failures; never repeat it or persist the key.
  const mwResponses = new Map<string, Promise<Response>>()
  const sharedFetcher: Fetcher = (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    if (new URL(url).hostname !== 'www.dictionaryapi.com') return fetcher(input, init)
    let response = mwResponses.get(url)
    if (!response) { response = fetcher(input, init); mwResponses.set(url, response) }
    return response.then(value => value.clone())
  }
  const mwRequest = mwLookup(lemma, env, sharedFetcher, shortSignal())
  const openLookup = () => remoteText(kaikkiUrl(lemma), fetcher, shortSignal()).then(body => body ? parseKaikki(body, lemma) : [])
  const dictionaryRequest = pronunciationSource === 'wiktionary' ? openLookup()
    : mwRequest.then(value => value.entries.length ? [] : openLookup(), openLookup)
  const pronunciationRequest = pronunciationSource === 'merriam-webster'
    ? handlePronunciation(new Request(`https://lookup.internal/api/pronunciation?${new URLSearchParams({ word: lemma, source: pronunciationSource })}`, { signal }), env, sharedFetcher)
      .then(async response => {
        const result = await response.json() as PronunciationResult & { error?: string }
        return response.ok ? result : { choices: [], warnings: [], error: result.error || '此来源读音获取失败，可重试或手动切换来源。' }
      })
    : Promise.resolve(undefined)
  const [dictionary, sentences, mw, pronunciationResponse] = await Promise.allSettled([
    dictionaryRequest,
    remoteText(tatoebaUrl(lemma), fetcher, shortSignal(), 500_000),
    mwRequest,
    pronunciationRequest,
  ])
  try {
    const warnings: string[] = []
    const openEntries = dictionary.status === 'fulfilled' ? dictionary.value : []
    const mwEntries = mw.status === 'fulfilled' ? mw.value.entries : []
    const wordForms = mw.status === 'fulfilled' ? mw.value.wordForms : []
    const headwords = mw.status === 'fulfilled' ? mw.value.headwords : []
    const entries = mwEntries.length ? mwEntries : openEntries
    const pronunciation: NonNullable<LookupResult['pronunciation']> = {
      source: pronunciationSource,
      ...(pronunciationSource === 'wiktionary' ? {
        choices: openEntries.filter(entry => entry.enrichment.pronunciation).map(entry => ({
          id: entry.id, label: `${entry.partOfSpeech} · ${entry.phonetic || '仅录音'}`,
          pronunciation: entry.enrichment.pronunciation!, credit: entry.enrichment.sources.phonetic ?? entry.enrichment.sources.definition!,
        })),
        warnings: [],
        ...(dictionary.status === 'rejected' ? { error: '此来源读音获取失败，可重试或手动切换来源。' } : {}),
      } : pronunciationResponse.status === 'fulfilled' && pronunciationResponse.value
        ? pronunciationResponse.value : { choices: [], warnings: [], error: '此来源读音获取失败，可重试或手动切换来源。' }),
    }
    const learnerConfigured = Boolean(env.MERRIAM_WEBSTER_LEARNERS_API_KEY?.trim() || (env.MERRIAM_WEBSTER_API_KEY?.trim() && env.MERRIAM_WEBSTER_DICTIONARY?.trim() === 'learners'))
    if (mwEntries.length && !learnerConfigured) warnings.push('尚未配置 Learners Key，暂用当前 MW 产品的释义；配置 MERRIAM_WEBSTER_LEARNERS_API_KEY 后重新查词可获取学习者释义。')
    if (mw.status === 'rejected') {
      // Never return upstream exception messages/URLs: the credential is in the URL.
      warnings.push(`${learnerConfigured ? 'Merriam-Webster Learners' : 'Merriam-Webster'} 释义查询失败（请检查 Key 对应产品、额度或网络），已尝试免费词典；缺少内容可用 DeepSeek 补全。`)
    }
    if (learnerConfigured && mw.status === 'fulfilled' && !mwEntries.length) warnings.push('Learners 未找到此拼写的独立释义，已尝试免费词典；词形关系会保留，缺少内容可用 DeepSeek 补全。')
    if (!entries.length && !wordForms.length && !headwords.length && (dictionary.status === 'rejected' || mw.status === 'rejected')) return json({ error: '词典暂时无法连接或查询超时，请重试；也可以手动填写。音标与发音可单独切换来源。' }, 502)
    if (!entries.length) return json({ entries, frequency, wordForms, headwords, pronunciation, warnings: [...warnings, headwords.length ? 'MW 返回了其他词头，可选择下方候选词重新查询释义及配套读音。' : '没有找到可用的英语释义，请检查拼写，或手动添加。'] } satisfies LookupResult)
    for (const entry of entries) {
      entry.enrichment.frequency = frequency
      if (wordForms.length) entry.enrichment.wordForms = wordForms
    }
    // A definition fallback must never become a pronunciation fallback.
    for (const entry of entries) {
      if (pronunciationSource === 'merriam-webster') {
        const preferred = pronunciation.choices.find(choice => choice.pronunciation.recordingUrl) ?? pronunciation.choices[0]
        entry.phonetic = preferred?.pronunciation.transcription ?? ''
        entry.enrichment.pronunciation = preferred?.pronunciation
        delete entry.enrichment.sources.phonetic
        if (preferred) entry.enrichment.sources.phonetic = preferred.credit
      } else if (mwEntries.length) {
        const open = openEntries.find(e => e.partOfSpeech === entry.partOfSpeech) ?? openEntries[0]
        if (open) {
          entry.phonetic = open.phonetic
          entry.enrichment.pronunciation = open.enrichment.pronunciation
          if (open.enrichment.sources.phonetic) entry.enrichment.sources.phonetic = open.enrichment.sources.phonetic
        }
      }
    }
    let example: ReturnType<typeof selectExample>
    try { example = sentences.status === 'fulfilled' && sentences.value ? selectExample(JSON.parse(sentences.value), lemma) : undefined }
    catch { /* A sentence outage must not discard a usable definition. */ }
    if (example) {
      for (const entry of entries) {
        if (entry.exampleText) continue
        // A corpus sentence is not sense-disambiguated. Never attach the same
        // independent example to several different meanings of one word.
        if (entries.length > 1) continue
        entry.exampleText = example.text
        entry.exampleTranslation = example.translation
        entry.enrichment.sources.exampleText = { ...example.credit, note: '独立语料例句，未按本词义匹配，请核对用法。' }
        if (example.translationCredit) entry.enrichment.sources.exampleTranslation = example.translationCredit
      }
    }
    if (entries.some(entry => !entry.exampleText)) warnings.push('部分词义暂未找到例句，请重试或补充；也可先收藏为待补全单词。')
    // Keep dictionary/corpus translations only. The editor sends missing
    // Chinese fields to DeepSeek together with the word and each sense.
    if (!entries[0]?.phonetic) warnings.push('此词条暂无可确认的音标，保存时可以留空。')
    return json({ entries, frequency, warnings, wordForms, headwords, pronunciation } satisfies LookupResult)
  } catch {
    return json({ error: '词典返回的数据暂时无法解析，请重试或手动填写。' }, 502)
  }
}
