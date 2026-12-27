import { defineConfig, devices } from '@playwright/test'
import base from './playwright.config'

export default defineConfig({
  ...base,
  testMatch: ['**/audio-preview.spec.ts', '**/merriam-webster.spec.ts', '**/dialog-scroll.spec.ts', '**/editor-layout.spec.ts', '**/word-detail.spec.ts'],
  use: { ...base.use, channel: undefined },
  projects: [
    { name: 'webkit', use: { browserName: 'webkit' } },
    // Mobile WebKit exposes no wheel/swipe input in Playwright. Check its mobile
    // layout with wheel input; Chromium's mobile project covers real gestures.
    { name: 'webkit-mobile', testMatch: ['**/dialog-scroll.spec.ts', '**/editor-layout.spec.ts', '**/word-detail.spec.ts'],
      use: { browserName: 'webkit', viewport: devices['iPhone 13'].viewport } },
  ],
})
