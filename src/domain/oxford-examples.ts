import type { SourceCredit } from './content'
import type { OxfordDataset } from './oxford'
import { sentenceParts, type DiscoverySentence } from './discovery-sentence'

export interface OxfordExample {
  text: string
  forms: string[]
  partOfSpeech: string
  definition: string
  source: SourceCredit
}
export interface OxfordExamples {
  version: 1
  generatedAt: string
  oxfordSourceSha256: string
  source: { url: string; sha256: string; dumpDate: string; entryCount: number }
  wordCount: number
  coveredWordCount: number
  exampleCount: number
  words: { lemma: string; examples: OxfordExample[] }[]
  missingLemmas: string[]
}

function validSource(lemma: string, source?: SourceCredit): boolean {
  if (!source || typeof source.author !== 'string' || !source.author.trim() || source.author.length > 200) return false
  if (source.name === 'WordForge 自编例句（AI 生成）') return source.url === '/data/oxford-example-supplement.json' && source.author === 'WordForge'
  if (source.name === 'Tatoeba') return /^https:\/\/tatoeba\.org\/en\/sentences\/show\/[1-9]\d*$/.test(source.url)
    && ((source.licenseName === 'CC BY 2.0 FR' && source.licenseUrl === 'https://creativecommons.org/licenses/by/2.0/fr/')
      || (source.licenseName === 'CC0 1.0' && source.licenseUrl === 'https://creativecommons.org/publicdomain/zero/1.0/'))
  return ['Wiktionary（经 Kaikki）', 'Wiktionary（经 Wiktextract）'].includes(source.name)
    && source.url === `https://en.wiktionary.org/wiki/${lemma.replaceAll(' ', '_')}#English`
    && ['Wiktionary contributors', 'Wiktionary contributors / Jake Anto'].includes(source.author)
    && source.licenseName === 'CC BY-SA 4.0' && source.licenseUrl === 'https://creativecommons.org/licenses/by-sa/4.0/'
}

export function validateOxfordExamples(value: unknown, pool: OxfordDataset): OxfordExamples {
  const data = value as OxfordExamples | null
  const invalid = () => new Error('本地例句包无效或与词表版本不匹配，请重新读取。')
  if (!data || data.version !== 1 || !Number.isFinite(Date.parse(data.generatedAt))
    || data.oxfordSourceSha256 !== pool.sourceSha256 || data.wordCount !== pool.words.length
    || !data.source || typeof data.source.url !== 'string'
    || !(data.source.url.startsWith('https://kaikki.org/') || data.source.url.startsWith('https://huggingface.co/datasets/jake-anto/wiktionary/'))
    || !/^[a-f0-9]{64}$/.test(data.source.sha256) || !Number.isSafeInteger(data.source.entryCount) || data.source.entryCount < 1
    || !Array.isArray(data.words) || !data.words.length || !Array.isArray(data.missingLemmas)) throw invalid()
  const remaining = new Set(pool.words.map(word => word.lemma))
  let count = 0
  for (const word of data.words) {
    if (!word || !remaining.delete(word.lemma) || !Array.isArray(word.examples) || word.examples.length < 1 || word.examples.length > 3) throw invalid()
    const sentences = new Set<string>()
    for (const example of word.examples) {
      if (!example || typeof example.text !== 'string' || !example.text.trim() || example.text.length > 250
        || typeof example.definition !== 'string' || example.definition.length > 1000 || typeof example.partOfSpeech !== 'string'
        || !Array.isArray(example.forms) || example.forms.length > 50 || example.forms.some(form => typeof form !== 'string' || !form.trim() || form.length > 100)
        || !validSource(word.lemma, example.source)
        || sentences.has(example.text) || !sentenceParts(example.text, word.lemma, example.forms).some(part => part.target)) throw invalid()
      sentences.add(example.text)
      count++
    }
  }
  for (const lemma of data.missingLemmas) if (!remaining.delete(lemma)) throw invalid()
  if (remaining.size || count !== data.exampleCount || data.coveredWordCount !== data.words.length) throw invalid()
  return data
}

export function bundledSentence(lemma: string, example: OxfordExample): DiscoverySentence {
  return { text: example.text, translation: '', source: example.source, parts: sentenceParts(example.text, lemma, example.forms) }
}
