import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { handleApi, type ApiEnvironment } from './server/api.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { cloudConfig } from './src/domain/cloud-config.ts'

function dictionaryApi(env: ApiEnvironment): Plugin {
  function install(server: { middlewares: { use: (handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void } }) {
    server.middlewares.use((req, res, next) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (!['/api/dictionary', '/api/pronunciation', '/api/audio-download', '/api/learning-content'].includes(url.pathname)) { next(); return }
      const controller = new AbortController()
      res.on('close', () => { if (!res.writableEnded) controller.abort() })
      void (async () => {
        const chunks: Buffer[] = []
        let size = 0
        if (req.method === 'POST' && url.pathname === '/api/learning-content') for await (const chunk of req) {
          const data = Buffer.from(chunk)
          size += data.byteLength
          if (size > 32000) return Response.json({ error: '生成请求过大。' }, { status: 413 })
          chunks.push(data)
        }
        const request = new Request(url, { method: req.method, signal: controller.signal,
          headers: { ...(req.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
            ...(req.headers.authorization ? { Authorization: req.headers.authorization } : {}) },
          ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) })
        return handleApi(request, env)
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
    plugins: [vue(), tailwindcss(), dictionaryApi({ ...loadEnv(mode, process.cwd(), 'MERRIAM_WEBSTER_'), ...loadEnv(mode, process.cwd(), 'DEEPSEEK_'),
      SUPABASE_URL: serverCloud.SUPABASE_URL?.trim() || cloud.VITE_SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY: serverCloud.SUPABASE_PUBLISHABLE_KEY?.trim() || cloud.VITE_SUPABASE_PUBLISHABLE_KEY,
      AI_ALLOWED_EMAILS: loadEnv(mode, process.cwd(), 'AI_').AI_ALLOWED_EMAILS })],
    build: { target: 'es2022' },
  }
})
