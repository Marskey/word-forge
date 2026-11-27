import { validateOxfordDataset, type OxfordDataset } from '../domain/oxford'
import { validateOxfordExamples, type OxfordExample } from '../domain/oxford-examples'

interface DiscoverySnapshot {
  dataset: OxfordDataset
  examples: Map<string, OxfordExample[]>
}

// Only public, fully validated data is shared. Decks and account filters stay
// in the view, and each in-flight load has its own cancellation signal.
let cached: DiscoverySnapshot | undefined

export async function loadOxfordDiscovery(signal: AbortSignal, force = false): Promise<DiscoverySnapshot> {
  signal.throwIfAborted()
  if (force) cached = undefined
  if (cached) return cached
  async function read(path: string, message: string): Promise<unknown> {
    const response = await fetch(path, { cache: force ? 'reload' : 'force-cache', signal })
    if (!response.ok) throw new Error(message)
    return response.json()
  }
  const [words, examples] = await Promise.all([
    read('/data/oxford-5000.json', 'Oxford 5000 词表暂时无法读取。'),
    read('/data/oxford-5000-examples.json', '本地例句包暂时无法读取，请重试。'),
  ])
  signal.throwIfAborted()
  const dataset = validateOxfordDataset(words)
  const pack = validateOxfordExamples(examples, dataset)
  cached = { dataset, examples: new Map(pack.words.map(word => [word.lemma, word.examples])) }
  return cached
}
