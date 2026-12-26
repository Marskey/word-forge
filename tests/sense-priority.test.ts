import { expect, it } from 'vitest'
import { primarySenseFor, validateSenses, withPrimarySense } from '../src/domain/senses'

const senses = [
  { id: 'tray', partOfSpeech: 'noun', definition: 'A shallow tray.', meaningZh: '浅盘', exampleText: 'Plants grow in a flat.', exampleTranslation: '植物长在浅盘里。', sources: {}, learningPriority: { level: 'specialized' } },
  { id: 'home', partOfSpeech: 'noun', definition: 'An apartment.', meaningZh: '公寓', exampleText: 'She rents a flat.', exampleTranslation: '她租了一套公寓。', sources: {}, learningPriority: { level: 'core' } },
]
const word = { ...senses[0]!, lemma: 'flat', phonetic: '', tags: [], senses }

it('ignores old AI rankings, preserves saved order and accepts older backups', () => {
  expect(primarySenseFor(word).id).toBe('tray')
  const imported = validateSenses(senses)
  expect(imported.map(sense => sense.id)).toEqual(['tray', 'home'])
  expect(imported[0]).not.toHaveProperty('learningPriority')
  expect(senses[0]).toHaveProperty('learningPriority')
})

it('respects explicit learner selection independently of retired metadata', () => {
  const updated = withPrimarySense({ ...word, senses: senses.map(sense => ({ ...sense, isPrimary: sense.id === 'home' })) })
  expect(updated.meaningZh).toBe('公寓')
  expect(updated.senses.map(sense => sense.id)).toEqual(['home', 'tray'])
  expect(() => validateSenses(senses.map(sense => ({ ...sense, isPrimary: true })))).toThrow()
})
