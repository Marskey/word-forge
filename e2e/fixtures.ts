import { test as base, type BrowserContext } from '@playwright/test'
import { cloudFixture } from './cloud/fixtures'
export { expect } from '@playwright/test'

// These feature regressions exercise the real IndexedDB repository behind an
// authenticated session. Cloud tests separately cover the real cloud adapter,
// login/logout, account isolation and server protocol without this replacement.
export async function installStudyFixture(context: BrowserContext) {
  // Online-provider tests must not depend on a developer's private dictionary installation.
  // Page-level routes in local dictionary tests override this fallback.
  await context.route('**/api/local-dictionary?**', route => route.fulfill({ status: 404 }))
  const session = cloudFixture().session('study@example.com')
  await context.addInitScript(({ session }) => {
    if (!localStorage.getItem('wordforge-auth-v1:127.0.0.1:54321')) localStorage.setItem('wordforge-auth-v1:127.0.0.1:54321', JSON.stringify(session))
  }, { session })
  await context.route('**/src/adapters/cloud-repository.ts*', route => route.fulfill({ contentType: 'text/javascript', body:
    'import { LocalRepository } from "/src/adapters/database.ts"; export class CloudRepository extends LocalRepository { constructor() { super("wordforge-v1") } }' }))
  await context.route('http://127.0.0.1:54321/**', route => route.fulfill({ json: session }))
}
export const test = base.extend({
  context: async ({ context }, use) => { await installStudyFixture(context); await use(context) },
})
