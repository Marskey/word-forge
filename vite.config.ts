import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { handleLookup, type LookupEnvironment } from './server/lookup.ts'
import { handlePronunciation } from './server/pronunciation.ts'
import { handleAudioDownload, type AudioDownloadEnvironment } from './server/audio-download.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'

function dictionaryApi(env: LookupEnvironment & AudioDownloadEnvironment): Plugin {
  function install(server: { middlewares: { use: (handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void } }) {
    server.middlewares.use((req, res, next) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (!['/api/dictionary', '/api/pronunciation', '/api/audio-download'].includes(url.pathname)) { next(); return }
      const controller = new AbortController()
      res.on('close', () => { if (!res.writableEnded) controller.abort() })
      const request = new Request(url, { method: req.method, signal: controller.signal })
      void (url.pathname === '/api/audio-download' ? handleAudioDownload(request, env) : url.pathname === '/api/pronunciation' ? handlePronunciation(request, env) : handleLookup(request, fetch, env)).then(async response => {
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

export default defineConfig(({ mode }) => ({
  plugins: [vue(), tailwindcss(), dictionaryApi(loadEnv(mode, process.cwd(), 'MERRIAM_WEBSTER_'))],
  build: { target: 'es2022' },
}))
