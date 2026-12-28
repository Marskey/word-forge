import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import process from 'node:process'
import console from 'node:console'
import { URL } from 'node:url'

// Isolated disposable PostgreSQL; no host ports, local files or cloud credentials.
const name = `wordforge-test-${randomUUID()}`
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 30000 })
let created = false
try {
  docker('run', '-d', '--rm', '--name', name, '-e', `POSTGRES_PASSWORD=${randomUUID()}`, '-e', 'POSTGRES_DB=wordforge', '--tmpfs', '/var/lib/postgresql/data', 'postgres:17-alpine')
  created = true
  let ready = false
  for (let i = 0; i < 100; i++) {
    // The image's temporary bootstrap server only listens on a Unix socket;
    // TCP readiness identifies the final server after database initialization.
    try { docker('exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'wordforge'); ready = true; break } catch { await delay(100) }
  }
  if (!ready) throw new Error('Disposable PostgreSQL did not start.')
  for (const file of ['supabase/tests/bootstrap.sql', 'supabase/migrations/202611050001_initial_schema.sql', 'supabase/migrations/202611050002_open_dictionary_metadata.sql', 'supabase/migrations/202611060001_word_senses.sql', 'supabase/migrations/202611060002_word_forms.sql', 'supabase/tests/rls.sql', 'supabase/migrations/202611070001_cloud_sync.sql', 'supabase/tests/cloud-sync.sql', 'supabase/migrations/202611100001_unlimited_word_senses.sql', 'supabase/tests/word-senses.sql',
    'supabase/migrations/202612280001_ai_word_drafts.sql', 'supabase/tests/ai-drafts.sql']) {
    const input = await readFile(new URL(`../${file}`, import.meta.url), 'utf8')
    const output = execFileSync('docker', ['exec', '-i', name, 'psql', '-X', '-qAt', '-U', 'postgres', '-d', 'wordforge', '-v', 'ON_ERROR_STOP=1'], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 30000 })
    console.log(`${file}: OK`)
    if (file.endsWith('rls.sql') || file.endsWith('cloud-sync.sql')) console.log(output.trim())
  }
} catch (error) {
  console.error(error.stderr?.toString() ?? error.message)
  process.exitCode = 1
} finally {
  if (created) docker('rm', '-f', name)
}
