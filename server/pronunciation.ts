import { mwProducts, type MerriamWebsterProduct, type PronunciationResult } from '../src/domain/content.ts'
import { object, remoteText, UpstreamHttpError, type Fetcher } from './http.ts'
import { kaikkiUrl, parseKaikki } from './providers/kaikki.ts'
import { parseMerriamWebster } from './providers/merriam-webster.ts'
import { parseMwHeadwords } from './providers/mw-content.ts'

export interface PronunciationEnvironment { MERRIAM_WEBSTER_API_KEY?: string; MERRIAM_WEBSTER_DICTIONARY?: string }
export async function handlePronunciation(request: Request, env: PronunciationEnvironment = {}, fetcher: Fetcher = fetch): Promise<Response> {
  const json = (value: object, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
  if (request.method !== 'GET') return json({ error: '仅支持 GET。' }, 405)
  const params = new URL(request.url).searchParams
  const lemma = (params.get('word') ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
  const source = params.get('source')
  if (!lemma || lemma.length > 100 || !/^[a-z][a-z '\-’.]*$/.test(lemma)) return json({ error: '请输入有效的英文单词。' }, 400)
  if (source !== 'wiktionary' && source !== 'merriam-webster') return json({ error: '不支持此发音来源。' }, 400)
  if (source === 'merriam-webster' && !env.MERRIAM_WEBSTER_API_KEY?.trim()) return json({ error: 'Merriam-Webster 尚未配置。请在服务器设置 MERRIAM_WEBSTER_API_KEY 后重启服务；API Key 不要填写到浏览器。' }, 503)
  const configured = env.MERRIAM_WEBSTER_DICTIONARY?.trim() || 'collegiate'
  if (source === 'merriam-webster' && !Object.hasOwn(mwProducts, configured)) return json({ code: 'mw-product-invalid', error: 'MERRIAM_WEBSTER_DICTIONARY 只支持 collegiate、learners 或 sd3，须与 Key 所属产品一致。' }, 503)
  const product = (Object.hasOwn(mwProducts, configured) ? configured : 'collegiate') as MerriamWebsterProduct
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)])
  const authFailure = () => json({ code: 'mw-auth-failed', error: `Merriam-Webster 已读取 Key，但官方拒绝访问：Key 无效或未开通 ${mwProducts[product].label}。请确认 MERRIAM_WEBSTER_DICTIONARY 与 Key 所属产品一致，更新 .env.local 后重启。原音标与录音已保留。` }, 502)
  try {
    const url = source === 'wiktionary' ? kaikkiUrl(lemma) : new URL(`https://www.dictionaryapi.com/api/v3/references/${product}/json/${encodeURIComponent(lemma)}`)
    if (source === 'merriam-webster') url.searchParams.set('key', env.MERRIAM_WEBSTER_API_KEY!.trim())
    const body = await remoteText(url, fetcher, signal)
    // MW can reject an invalid/wrong-product key using HTTP 200 plain text.
    // Classify it before JSON parsing; never echo the raw upstream response.
    if (source === 'merriam-webster' && body && /invalid api key|not subscribed|unauthorized/i.test(body) && !body.trimStart().startsWith('[')) return authFailure()
    const raw: unknown = source === 'merriam-webster' && body ? JSON.parse(body) : []
    const choices = !body ? [] : source === 'merriam-webster' ? parseMerriamWebster(raw, lemma, product) : parseKaikki(body, lemma)
      .filter(entry => entry.enrichment.pronunciation)
      .map(entry => ({ id: entry.id, label: `${entry.partOfSpeech} · ${entry.phonetic || '仅录音'}`, pronunciation: entry.enrichment.pronunciation!, credit: entry.enrichment.sources.phonetic ?? entry.enrichment.sources.definition! }))
    const headwords = source === 'merriam-webster' && !choices.length ? parseMwHeadwords(raw, lemma, product) : []
    return json({ choices, headwords, warnings: choices.length ? [] : [headwords.length ? '此拼写未匹配独立读音，MW 返回了其他词头；可改查候选词，原标注未修改。' : '此来源没有找到可用读音；保留原标注，可切换来源或稍后重试。'] } satisfies PronunciationResult)
  } catch (error) {
    // Never include upstream URLs/errors: MW's credential is a query parameter.
    if (error instanceof UpstreamHttpError) {
      if (source === 'merriam-webster' && [401, 403].includes(error.status)) return authFailure()
      if (error.status === 429) return json({ code: 'upstream-rate-limit', error: '词典请求额度已用尽或请求过于频繁，请稍后重试。原音标与录音已保留。' }, 502)
    }
    const causeCode = object(object(error).cause).code
    if (causeCode === 'ENOTFOUND' || causeCode === 'EAI_AGAIN') return json({ code: 'upstream-dns', error: '服务器无法解析词典域名，请检查服务器网络或 DNS 后重试。原音标与录音已保留。' }, 502)
    return json({ error: `${source === 'wiktionary' ? 'Wiktionary（Kaikki）' : 'Merriam-Webster'} 发音查询失败或超时；原音标与录音未修改，可重试或切换来源。` }, 502)
  }
}
