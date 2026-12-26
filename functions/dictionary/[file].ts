import { withAccount, type AccountEnvironment } from '../../server/account-access.ts'

type DictionaryContext = {
  request: Request
  env: AccountEnvironment
  next: () => Promise<Response>
}

export function onRequest(context: DictionaryContext): Promise<Response> {
  const file = new URL(context.request.url).pathname.split('/').at(-1) ?? ''
  if (file !== 'manifest.json' && !/^[a-f0-9]{64}\.gz$/.test(file)) {
    return Promise.resolve(new Response(null, { status: 400 }))
  }
  return withAccount(context.request, context.env, async () => {
    const response = await context.next()
    if (!response.ok) return response
    const headers = new Headers(response.headers)
    headers.set('X-Content-Type-Options', 'nosniff')
    headers.set('Cache-Control', file === 'manifest.json' ? 'no-cache' : 'public, max-age=31536000, immutable')
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  })
}
