import { defineConfig } from '@playwright/test'
import base from './playwright.config'

export default defineConfig({
  ...base,
  testMatch: ['**/audio-preview.spec.ts', '**/audio-cache.spec.ts'],
  use: { ...base.use, channel: undefined },
  projects: [{ name: 'webkit', use: { browserName: 'webkit' } }],
})
