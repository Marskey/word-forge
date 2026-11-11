import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import type { Connect, Plugin, ViteDevServer } from 'vite'
import { afterEach, expect, it, vi } from 'vitest'
import viteConfig from '../vite.config'

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

it.each([
  { method: 'POST', url: '/api/learning-content', code: 'ai-auth-required' },
  { method: 'GET', url: '/api/dictionary?word=guard', code: 'auth-required' },
  { method: 'GET', url: '/api/pronunciation?word=guard&source=merriam-webster', code: 'auth-required' },
  { method: 'GET', url: '/api/audio-download?capabilities=1', code: 'auth-required' },
  { method: 'GET', url: '/api/learning-content?capabilities=1', code: 'auth-required' },
])('preserves the browser bearer token through Vite $method $url to Supabase verification', async ({ method, url, code }) => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-provider-key')
  vi.stubEnv('SUPABASE_URL', 'https://middleware.supabase.co')
  vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_middleware')
  vi.stubEnv('AI_ALLOWED_EMAILS', 'owner@example.com')
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ message: 'Invalid JWT', code: 'bad_jwt' }, { status: 401 }))
  vi.stubGlobal('fetch', fetcher)
  const config = await viteConfig({ command: 'serve', mode: 'test' })
  const plugin = config.plugins?.find(value => value && typeof value === 'object' && 'name' in value && value.name === 'wordforge-dictionary-api') as Plugin
  const hook = plugin.configureServer
  if (typeof hook !== 'function') throw new Error('Missing API middleware hook')
  let middleware: Connect.NextHandleFunction | undefined
  await hook.call({} as ThisParameterType<typeof hook>, { middlewares: { use: (value: Connect.NextHandleFunction) => { middleware = value } } } as ViteDevServer)
  if (!middleware) throw new Error('Missing API middleware')
  const handle = middleware
  function send(authorization?: string): Promise<{ status: number; body: Record<string, string> }> {
    const request = Object.assign(Readable.from(method === 'POST' ? [Buffer.from(JSON.stringify({ lemma: 'guard', senses: [] }))] : []), {
      method, url, headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
    }) as IncomingMessage
    return new Promise((resolve, reject) => {
      const response = Object.assign(new EventEmitter(), { destroyed: false, writableEnded: false, statusCode: 200,
        setHeader: () => {}, end: (body: Buffer) => { resolve({ status: response.statusCode, body: JSON.parse(body.toString()) }) },
      })
      handle(request, response as unknown as ServerResponse, reject)
    })
  }
  expect((await send('Bearer header.payload.signature')).status).toBe(401)
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(String(fetcher.mock.calls[0]![0])).toBe('https://middleware.supabase.co/auth/v1/user')
  expect(new Headers(fetcher.mock.calls[0]![1]?.headers).get('Authorization')).toBe('Bearer header.payload.signature')
  expect((await send()).body.code).toBe(code)
  expect(fetcher).toHaveBeenCalledTimes(1)
})
