import { cp, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { handleApi, type ApiEnvironment } from './server/api.ts'
import { handleAiDraft } from './server/ai-draft.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { cloudConfig } from './src/domain/cloud-config.ts'

function offlineShell(): Plugin {
  return {
    name: 'wordforge-offline',
    apply: 'build',
    async writeBundle(options, bundle) {
      const directory = options.dir ?? 'dist'
      // GitHub serves dictionary files directly. Keep them out of the Pages upload.
      const dictionary = resolve('public/dictionary')
      await cp(resolve('public'), directory, { recursive: true, filter: path => path !== dictionary })
      const worker = await readFile('scripts/offline-worker.js', 'utf8')
      const files = [...Object.keys(bundle).filter(path => path.startsWith('assets/')), 'index.html', 'favicon.svg',
        'manifest.webmanifest', 'data/oxford-5000.json', 'data/oxford-5000-examples.json'].sort()
      const hash = createHash('sha256').update(worker)
      for (const path of files) hash.update(path).update(await readFile(join(directory, path)))
      const cacheFiles = files.map(path => path === 'index.html' ? '/' : '/' + path)
      const build = { cacheName: 'wordforge-shell-' + hash.digest('hex').slice(0, 20), files: cacheFiles }
      await writeFile(join(directory, 'sw.js'), worker.replace('= __APP_BUILD__', '= ' + JSON.stringify(build)))
    },
  }
}

function dictionaryApi(env: ApiEnvironment): Plugin {
  const localDrafts = new Map()
  function install(server: { middlewares: { use: (handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void } }) {
    server.middlewares.use((req, res, next) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const localDictionaryFile = url.pathname.startsWith('/dictionary/') ? decodeURIComponent(url.pathname.slice('/dictionary/'.length)) : undefined
      if (!['/api/dictionary', '/api/pronunciation', '/api/local-dictionary', '/api/ai-draft'].includes(url.pathname) && localDictionaryFile === undefined) { next(); return }
      const controller = new AbortController()
      res.on('close', () => { if (!res.writableEnded) controller.abort() })
      void (async () => {
        if (url.pathname === '/api/ai-draft') {
          const headers = new Headers()
          if (req.headers.authorization) headers.set('Authorization', req.headers.authorization)
          if (req.headers['content-type']) headers.set('Content-Type', req.headers['content-type'])
          const init = { method: req.method, headers, signal: controller.signal, duplex: 'half',
            body: req.method === 'POST' ? Readable.toWeb(req) as ReadableStream<Uint8Array> : undefined }
          return handleAiDraft(new Request(url, init), { ...env, localDrafts })
        }
        const target = localDictionaryFile === undefined ? url : new URL(`/api/local-dictionary?file=${encodeURIComponent(localDictionaryFile)}`, url)
        const request = new Request(target, { method: req.method, signal: controller.signal,
          headers: req.headers.authorization ? { Authorization: req.headers.authorization } : {} })
        return handleApi(request, { ...env, MW_DICTIONARY: {
          async get(file) {
            try { return { body: await readFile(`.local-data/merriam-webster/${file}`) } }
            catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
              throw error
            }
          },
        } })
      })().then(async response => {
        if (res.destroyed) return
        res.statusCode = response.status
        response.headers.forEach((value, key) => res.setHeader(key, value))
        res.end(Buffer.from(await response.arrayBuffer()))
      }).catch(() => {
        if (res.destroyed) return
        res.statusCode = 502
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ error: '查词服务暂不可用，请稍后重试。' }))
      })
    })
  }
  return { name: 'wordforge-dictionary-api', configureServer: install, configurePreviewServer: install }
}

export default defineConfig(({ mode }) => {
  const cloud = loadEnv(mode, process.cwd(), 'VITE_SUPABASE_')
  const serverCloud = loadEnv(mode, process.cwd(), 'SUPABASE_')
  cloudConfig(cloud.VITE_SUPABASE_URL, cloud.VITE_SUPABASE_PUBLISHABLE_KEY)
  return {
    plugins: [vue(), tailwindcss(), offlineShell(), dictionaryApi({ ...loadEnv(mode, process.cwd(), 'MERRIAM_WEBSTER_'),
      SUPABASE_URL: serverCloud.SUPABASE_URL?.trim() || cloud.VITE_SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY: serverCloud.SUPABASE_PUBLISHABLE_KEY?.trim() || cloud.VITE_SUPABASE_PUBLISHABLE_KEY })],
    server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.local-data/**'] } },
    build: { target: 'es2022', copyPublicDir: false },
  }
})
