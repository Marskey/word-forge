import type { LookupResult } from '../../src/domain/content'

export const rawMeditate = {
  word: 'meditate', lang_code: 'en', pos: 'verb',
  senses: [{ glosses: ['To think quietly and deeply.'] }],
  translations: [{ lang_code: 'cmn', word: '冥想' }, { lang_code: 'cmn', word: '沉思' }],
  sounds: [{ ipa: '/ˈmɛ.dɪˌteɪt/' }, { tags: ['US'], audio: 'En-us-meditate.ogg', mp3_url: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/c/cb/En-us-meditate.ogg/En-us-meditate.ogg.mp3' }],
}

export const rawSentences = { data: [
  { id: 11, text: 'Meditation helps me.', lang: 'eng', owner: 'Example author', license: 'CC BY 2.0 FR', is_unapproved: false, translations: [] },
  { id: 12, text: 'I meditate every morning.', lang: 'eng', owner: 'Example author', license: 'CC BY 2.0 FR', is_unapproved: false,
    translations: [{ id: 13, text: '我每天早晨冥想。', lang: 'cmn', script: 'Hans', owner: 'Translation author', license: 'CC BY 2.0 FR', is_unapproved: false, is_direct: true }] },
] }

export const lookupFixture: LookupResult = {
  entries: [{
    id: 'wiktionary:meditate:verb:0', lemma: 'meditate', partOfSpeech: 'verb', meaningZh: '冥想；沉思', definition: 'To think quietly and deeply.', phonetic: '/ˈmɛ.dɪˌteɪt/', exampleText: 'I meditate every morning.', exampleTranslation: '我每天早晨冥想。',
    enrichment: {
      lemma: 'meditate', entryId: 'wiktionary:meditate:verb:0',
      sources: {
        meaningZh: { name: 'Wiktionary（经 Kaikki）', author: 'Wiktionary contributors', url: 'https://en.wiktionary.org/wiki/meditate', licenseName: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' },
        phonetic: { name: 'Wiktionary（经 Kaikki）', url: 'https://en.wiktionary.org/wiki/meditate', licenseName: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' },
        definition: { name: 'Wiktionary（经 Kaikki）', url: 'https://en.wiktionary.org/wiki/meditate', licenseName: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' },
        exampleText: { name: 'Tatoeba', url: 'https://tatoeba.org/en/sentences/show/12', author: 'Example author', licenseName: 'CC BY 2.0 FR', licenseUrl: 'https://creativecommons.org/licenses/by/2.0/fr/' },
        exampleTranslation: { name: 'Tatoeba', url: 'https://tatoeba.org/en/sentences/show/13', author: 'Translation author', licenseName: 'CC BY 2.0 FR', licenseUrl: 'https://creativecommons.org/licenses/by/2.0/fr/' },
      },
      pronunciation: { source: 'wiktionary', entryId: 'wiktionary:meditate:verb:0', dialect: 'en-US', notation: 'ipa', transcription: '/ˈmɛ.dɪˌteɪt/', recordingUrl: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/c/cb/En-us-meditate.ogg/En-us-meditate.ogg.mp3', recordingSourceUrl: 'https://commons.wikimedia.org/wiki/File:En-us-meditate.ogg' },
    },
  }], warnings: [],
}
