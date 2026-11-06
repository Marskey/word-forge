import { lookupFixture } from './dictionary'

export const pronunciation = lookupFixture.entries[0]!.enrichment.pronunciation!
export const mp3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0])
export const audioCredit = { name: 'Wikimedia Commons', url: pronunciation.recordingSourceUrl!, author: 'Example speaker', licenseName: 'CC BY-SA 3.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/' }
export const commonsInfo = {
  url: 'https://upload.wikimedia.org/wikipedia/commons/c/cb/En-us-meditate.ogg',
  descriptionurl: pronunciation.recordingSourceUrl,
  extmetadata: { Artist: { value: '<a href="/wiki/User:Example">Example speaker</a>' }, LicenseShortName: { value: 'CC BY-SA 3.0' }, LicenseUrl: { value: 'http://creativecommons.org/licenses/by-sa/3.0/' }, Restrictions: { value: '' } },
  derivatives: [{ src: pronunciation.recordingUrl, type: 'audio/mpeg' }],
}
export const commonsMetadata = (info: unknown = commonsInfo) => ({ query: { pages: { '1': { title: 'File:En-us-meditate.ogg', videoinfo: [info] } } } })
