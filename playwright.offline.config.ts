import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './offline-tests',
  timeout: 60_000,
  use: { baseURL: 'http://127.0.0.1:4173', channel: 'chromium' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
  webServer: {
    command: 'node scripts/preview-offline.mjs',
    url: 'http://127.0.0.1:4173',
    env: { VITE_SUPABASE_URL: 'http://127.0.0.1:54321', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_wordforge_browser_test' },
  },
})
