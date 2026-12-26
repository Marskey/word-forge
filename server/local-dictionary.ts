export interface DictionaryEnvironment {
  MW_DICTIONARY?: { get(key: string): Promise<{ body: BodyInit } | null> }
}

export async function handleLocalDictionary(request: Request, env: DictionaryEnvironment): Promise<Response> {
  const url = new URL(request.url)
  const pathFile = url.pathname.startsWith('/dictionary/') ? decodeURIComponent(url.pathname.slice('/dictionary/'.length)) : undefined
  const file = pathFile ?? url.searchParams.get('file')
  if (request.method !== 'GET' || !file || (file !== 'manifest.json' && !/^[a-f0-9]{64}\.gz$/.test(file))) {
    return new Response(null, { status: 400 })
  }
  const object = await env.MW_DICTIONARY?.get(file)
  if (!object) return new Response(null, { status: 404 })
  return new Response(object.body, { headers: {
    'Content-Type': file === 'manifest.json' ? 'application/json' : 'application/gzip',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  } })
}
