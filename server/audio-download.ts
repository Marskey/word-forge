import { commonsFilename, maxAudioBytes, recordingUrl } from '../src/domain/audio-cache.ts'
import type { SourceCredit } from '../src/domain/content.ts'
import { array, object, remoteText, text, type Fetcher } from './http.ts'

export interface AudioDownloadEnvironment { MERRIAM_WEBSTER_AUDIO_CACHE_LICENSED?: string }
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

function plain(value: unknown): string {
  return text(value).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').trim()
}

export function commonsCredit(info: Record<string, unknown>): SourceCredit | undefined {
  const meta = object(info.extmetadata)
  const value = (key: string) => object(meta[key]).value
  const license = text(value('LicenseUrl')).replace(/^http:/, 'https:')
  if (!/^https:\/\/creativecommons\.org\/(?:licenses\/(?:by|by-sa)\/(?:1\.0|2\.0|2\.5|3\.0|4\.0)|publicdomain\/(?:zero|mark)\/1\.0)\/$/.test(license) || text(value('Restrictions'))) return
  const author = plain(value('Attribution')) || plain(value('Artist'))
  if (license.includes('/licenses/') && !author) return
  const url = text(info.descriptionurl)
  if (!commonsFilename(url)) return
  return { name: 'Wikimedia Commons', url, author, licenseName: text(value('LicenseShortName')) || 'Creative Commons', licenseUrl: license, note: plain(value('Credit')) }
}

export async function handleAudioDownload(request: Request, env: AudioDownloadEnvironment = {}, fetcher: Fetcher = fetch): Promise<Response> {
  const json = (error: string, status: number) => Response.json({ error }, { status, headers })
  if (request.method !== 'GET') return json('仅支持 GET。', 405)
  const params = new URL(request.url).searchParams
  const licensed = env.MERRIAM_WEBSTER_AUDIO_CACHE_LICENSED === 'true'
  if (params.get('capabilities') === '1') return Response.json({ merriamWebster: licensed }, { headers })
  const source = params.get('source')
  if (source !== 'wiktionary' && source !== 'merriam-webster') return json('不支持此录音来源。', 400)
  const playback = source === 'merriam-webster' && params.get('playback') === '1'
  const url = recordingUrl({ source, entryId: '', dialect: 'en-US', notation: 'ipa', transcription: '', recordingUrl: params.get('url') ?? '' })
  if (!url) return json('录音地址无效。', 400)
  if (source === 'merriam-webster' && !licensed && !playback) return json('MW 尚未启用离线下载。取得离线存储许可后可由服务器启用；也可在编辑单词时选择带开放许可的 Wiktionary 配套读音。', 403)
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(playback ? 8000 : 18000)])
  try {
    let credit: SourceCredit
    if (source === 'wiktionary') {
      const file = params.get('file') ?? ''
      if (!commonsFilename(`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}`)) return json('缺少可核验的录音文件来源。', 400)
      const metadataUrl = new URL('https://commons.wikimedia.org/w/api.php')
      metadataUrl.search = new URLSearchParams({ action: 'query', format: 'json', prop: 'videoinfo', titles: `File:${file}`, viprop: 'url|derivatives|extmetadata' }).toString()
      const body = await remoteText(metadataUrl, fetcher, signal, 300_000)
      const query = object(object(JSON.parse(body ?? '{}')).query)
      // MediaWiki normalizes spaces/underscores and the initial letter. Follow
      // only official normalization records originating at our requested title.
      const titles = new Set([`File:${file}`])
      for (const normalized of array(query.normalized).map(object)) if (titles.has(text(normalized.from))) titles.add(text(normalized.to))
      const page = Object.values(object(query.pages)).map(object).find(p => titles.has(text(p.title)))
      const info = object(array(page?.videoinfo)[0])
      const verified = commonsCredit(info)
      if (!verified) return json('暂时无法确认此录音的下载许可或作者，请稍后重试；仍可在线播放。', 403)
      const urls = array(info.derivatives).map(object).filter(d => text(d.type) === 'audio/mpeg').map(d => text(d.src))
      // Commons original-file URLs can include tracking parameters.
      const original = text(info.url)
      if (/\.mp3(?:\?|$)/i.test(original)) { const u = new URL(original); u.search = ''; urls.push(u.href) }
      if (!urls.includes(url)) return json('录音地址与来源文件不匹配，请重新查词后下载。', 400)
      credit = verified
    } else {
      if (!/^https:\/\/media\.merriam-webster\.com\/audio\/prons\/en\/us\/mp3\/(?:bix|gg|number|[a-z])\/[a-z0-9_-]+\.mp3$/i.test(url)) return json('MW 录音路径无效。', 400)
      credit = { name: 'Merriam-Webster', author: 'Merriam-Webster', url: 'https://dictionaryapi.com/', licenseName: licensed ? '账户离线存储许可（由服务器配置）' : '仅本次在线播放', licenseUrl: 'https://dictionaryapi.com/info/terms-of-service' }
    }
    const encodedCredit = encodeURIComponent(JSON.stringify(credit))
    if (encodedCredit.length > 6000) return json('录音署名信息过长，暂时无法下载。', 502)
    const response = await fetcher(new URL(url), { signal, redirect: 'manual', credentials: 'omit', headers: { Accept: 'audio/mpeg' } })
    if (!response.ok || !response.body) return json('录音下载失败，请稍后重试。', 502)
    if (!response.headers.get('content-type')?.split(';')[0]?.trim().match(/^audio\/(?:mpeg|mp3)$/i)) return json('服务器返回的不是 MP3 录音。', 502)
    if (Number(response.headers.get('content-length')) > maxAudioBytes) { await response.body.cancel(); return json('录音超过 2 MB，未保存。', 413) }
    const chunks: Uint8Array<ArrayBuffer>[] = []
    const reader = response.body.getReader()
    let size = 0
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > maxAudioBytes) return json('录音超过 2 MB，未保存。', 413)
        chunks.push(new Uint8Array(value))
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock() }
    if (!size) return json('录音为空，未保存。', 502)
    return new Response(new Blob(chunks, { type: 'audio/mpeg' }), { headers: { ...headers, 'Content-Type': 'audio/mpeg', 'X-WordForge-Audio-Credit': encodedCredit,
      'X-WordForge-Audio-Cache': source === 'merriam-webster' && !licensed ? '0' : '1', 'Content-Length': String(size) } })
  } catch {
    // Do not echo upstream URLs, metadata markup or credentials.
    return json('录音下载或许可查询失败，请检查网络后重试。', 502)
  }
}
