import type { WordDraft } from '../../src/domain/models'
import type { DictionaryPronunciation, SourceCredit } from '../../src/domain/content'

const mw: SourceCredit = { name: 'Merriam-Webster Learners Dictionary', url: 'https://dictionaryapi.com/', exportable: false, modified: true }
const ai: SourceCredit = { name: 'DeepSeek AI 生成', url: 'https://www.deepseek.com/', exportable: false, note: 'Derived from the saved definition' }
export const mwPronunciation: DictionaryPronunciation = { source: 'merriam-webster', product: 'learners', entryId: 'meditate', dialect: 'en-US', notation: 'ipa',
  transcription: 'ˈmɛdəˌteɪt', recordingUrl: 'https://media.merriam-webster.com/audio/prons/en/us/mp3/m/medita01.mp3' }
export const mwAudioCredit: SourceCredit = { name: 'Merriam-Webster', author: 'Merriam-Webster', url: 'https://dictionaryapi.com/',
  licenseName: '账户离线存储许可（由服务器配置）', licenseUrl: 'https://dictionaryapi.com/info/terms-of-service' }
export const fullBackupDraft: WordDraft = {
  lemma: 'meditate', partOfSpeech: 'verb', meaningZh: '冥想', definition: 'To spend time in quiet thought.',
  exampleText: 'I meditate every morning.', exampleTranslation: '我每天早晨冥想。', phonetic: mwPronunciation.transcription, tags: ['daily', '自选'],
  enrichment: { lemma: 'meditate', entryId: 'meditate', sources: { definition: mw, meaningZh: ai, exampleText: mw, exampleTranslation: ai, phonetic: mw },
    pronunciation: mwPronunciation, wordForms: [{ lemma: 'meditation', relation: 'derived', label: 'noun', partOfSpeech: 'noun', source: mw }] },
  senses: [
    { id: 'quiet-thought', partOfSpeech: 'verb', definition: 'To spend time in quiet thought.', meaningZh: '冥想', exampleText: 'I meditate every morning.',
      exampleTranslation: '我每天早晨冥想。', sources: { definition: mw, meaningZh: ai, exampleText: mw, exampleTranslation: ai, phonetic: mw }, pronunciation: mwPronunciation },
    { id: 'consider', partOfSpeech: 'verb', definition: 'To think carefully about something.', meaningZh: '仔细考虑', exampleText: 'Meditate on the question.',
      exampleTranslation: '仔细考虑这个问题。', sources: { definition: mw, meaningZh: { ...ai, modified: true }, exampleText: mw, exampleTranslation: ai }, pronunciation: mwPronunciation },
  ],
}
